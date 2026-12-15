// The memory review (core/memoryReview.mjs): what it reads, and that every change a model proposes is checked first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scratch, FOUNDER } from './helpers.mjs';
import { append } from '../core/store.mjs';
import { recordItems, chatItems, capItems, reviewPrompt, parseReview, applyReview, reviewDue, lastReview, REVIEW_EVERY_MS } from '../core/memoryReview.mjs';
import { lessonsBlock } from '../core/lessons.mjs';

const pick = (snap, dept, level) => snap.roster.agents.find((a) => a.department === dept && a.level === level);
const commit = (s, events) => { for (const e of events) append(e, s.opts); return s.snap(); };

function seed(s) {
  const snap = s.snap(); const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
  const keep = s.put(FOUNDER, 'lesson.recorded', { text: 'Loop in engineering when a customer reports a bug.', scope: 'company', how: 'told' });
  const dup = s.put(FOUNDER, 'lesson.recorded', { text: 'Always tell engineering as soon as a customer reports a bug.', scope: 'department', department: 'harbor', how: 'told' });
  const raw = s.put(FOUNDER, 'lesson.recorded', { text: 'too long, cut it to one screen please', scope: 'department', department: 'harbor', how: 'correction', needsRewrite: true });
  const old = s.put(FOUNDER, 'lesson.recorded', { text: 'Send the weekly update on Fridays.', scope: 'company', how: 'told' });
  const m1 = s.put(FOUNDER, 'message.posted', { channel: 'townhall', text: 'From now on the weekly update goes out on Mondays, not Fridays. Customers read it at the start of the week.' });
  const m2 = s.put(emp.id, 'message.posted', { channel: 'dept:harbor', text: 'Heads up: the Ridgeline account only answers email before noon their time, calls go to voicemail.' });
  s.put(emp.id, 'message.posted', { channel: 'dept:harbor', text: 'ok' });
  const m3 = s.put(emp.id, 'message.posted', { channel: 'dept:harbor', text: 'Reminder: ping engineering whenever a customer reports a bug, it saved us twice this week.' });
  return { emp, keep, dup, raw, old, m1, m2, m3 };
}

test('the review reads conversations, decisions and the founder\'s chat, not bare status lines', () => {
  const s = scratch();
  try {
    seed(s);
    const items = recordItems(s.snap(), null);
    assert.ok(items.length >= 3);
    assert.ok(items.every((x) => x.text !== 'ok'), 'a bare status line is not material');
    assert.ok(items.some((x) => x.where === 'Town Hall' && /Mondays/.test(x.text)));
    assert.ok(items.some((x) => /Harbor channel/.test(x.where) && /Ridgeline/.test(x.text)));
    const chat = chatItems([{ role: 'founder', ts: new Date().toISOString(), text: 'I prefer short bullet summaries with the decision on top, never long essays.' }, { role: 'assistant', ts: new Date().toISOString(), text: 'Noted, I will keep it short from now on for you.' }], null, FOUNDER);
    assert.equal(chat.length, 1, 'only the founder\'s own lines'); assert.equal(chat[0].kind, 'chat');
    const prompt = reviewPrompt(s.snap(), capItems([...items, ...chat]));
    assert.match(prompt, /Current lessons:[\s\S]*RAW/); assert.match(prompt, /Ridgeline/); assert.match(prompt, /bullet summaries/);
  } finally { s.cleanup(); }
});

test('a review merges, rewrites, retires, adds and counts repeats, each new lesson linked to its sources', () => {
  const s = scratch();
  try {
    const x = seed(s);
    const items = recordItems(s.snap(), null);
    const chat = chatItems([{ role: 'founder', ts: new Date().toISOString(), text: 'I prefer short bullet summaries with the decision on top, never long essays.' }], null, FOUNDER);
    const all = [...items, ...chat];
    const answer = parseReview('Here you go:\n```json\n' + JSON.stringify({
      merge: [{ keep: x.keep.id, from: [x.dup.id], text: 'Loop in engineering as soon as a customer reports a bug.' }],
      rewrite: [{ id: x.raw.id, text: 'Keep customer-facing documents to one screen.' }],
      retire: [{ id: x.old.id, why: 'Overruled: the founder moved the weekly update to Mondays.' }],
      add: [
        { text: 'Send the weekly customer update on Mondays.', scope: 'company', how: 'told', sources: [x.m1.id] },
        { text: 'Email the Ridgeline account before noon their time; calls go to voicemail.', scope: 'department', department: 'harbor', how: 'inferred', sources: [x.m2.id] },
        { text: 'Lead summaries for the founder with the decision, in short bullets.', scope: 'person', personId: FOUNDER, how: 'told', sources: [chat[0].ref] },
        { text: 'This one has no source and must be dropped.', scope: 'company', how: 'inferred', sources: ['M-NOPE00'] },
        { text: 'This one names a department that does not exist.', scope: 'department', department: 'nowhere', how: 'inferred', sources: [x.m2.id] },
      ],
      repeats: [{ id: x.keep.id, ref: x.m3.id }],
      note: 'Weekly update moved to Mondays; Ridgeline contact hours; founder wants bullets.',
    }) + '\n```');
    assert.ok(answer);
    const { events, counts } = applyReview(s.snap(), answer, all, { model: 'test' });
    assert.deepEqual({ ...counts }, { added: 3, merged: 1, rewritten: 2, retired: 1, repeats: 1 });
    const snap = commit(s, events);
    const L = (id) => snap.lessons.find((l) => l.id === id);
    assert.equal(L(x.dup.id).status, 'retired'); assert.equal(L(x.dup.id).mergedInto, x.keep.id);
    assert.equal(L(x.keep.id).text, 'Loop in engineering as soon as a customer reports a bug.');
    assert.equal(L(x.keep.id).needsRewrite, false, 'a repeat said in conversation does not flag a clear rule for rewriting');
    assert.equal(L(x.raw.id).text, 'Keep customer-facing documents to one screen.'); assert.equal(L(x.raw.id).needsRewrite, false);
    assert.equal(L(x.old.id).status, 'retired'); assert.match(L(x.old.id).retiredNote, /Mondays/);
    const monday = snap.lessons.find((l) => /Mondays/.test(l.text) && l.status === 'active');
    assert.equal(monday.sources[0].ref, x.m1.id); assert.equal(monday.sources[0].where, 'Town Hall'); assert.equal(monday.createdBy, 'system');
    const pref = snap.lessons.find((l) => l.scope === 'person');
    assert.equal(pref.personId, FOUNDER); assert.equal(pref.sources[0].kind, 'chat');
    assert.ok(!snap.lessons.some((l) => /must be dropped|does not exist/.test(l.text)));
    const r = lastReview(snap);
    assert.equal(r.added, 3); assert.equal(r.items, all.length); assert.equal(r.sources.chat, 1); assert.ok(r.sources.message >= 3);
    assert.equal(reviewDue(snap), false); assert.equal(reviewDue(snap, Date.now() + REVIEW_EVERY_MS + 1000), true);
    // What the work prompt shows: a Harbor agent sees the merged rule, the Ridgeline note and the founder's preference.
    const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
    const block = lessonsBlock(snap, emp, null);
    assert.match(block, /Ridgeline/); assert.match(block, /Mondays/); assert.match(block, /bullets/); assert.doesNotMatch(block, /Fridays/);
  } finally { s.cleanup(); }
});

test('a model answer cannot touch what does not exist, add what is already known, or write without a source', () => {
  const s = scratch();
  try {
    const x = seed(s);
    const items = recordItems(s.snap(), null);
    const { events, counts } = applyReview(s.snap(), {
      merge: [{ keep: 'L-NOPE00', from: [x.keep.id] }, { keep: x.keep.id, from: [x.keep.id] }],
      rewrite: [{ id: 'L-NOPE00', text: 'Nothing to rewrite here at all.' }, { id: x.raw.id, text: 'short' }],
      retire: [{ id: 'L-NOPE00' }],
      add: [{ text: 'Loop in engineering when a customer reports a bug.', scope: 'company', how: 'told', sources: [x.m3.id] }, { text: 'x'.repeat(500), scope: 'company', sources: [x.m1.id] }],
      repeats: [{ id: x.keep.id, ref: 'M-NOPE00' }],
    }, items);
    assert.deepEqual({ ...counts }, { added: 0, merged: 0, rewritten: 0, retired: 0, repeats: 1 }, 'a known lesson becomes a repeat; the rest is dropped');
    const snap = commit(s, events);
    assert.equal(snap.lessons.filter((l) => l.status === 'active').length, 4);
    assert.equal(parseReview('no json here'), null);
  } finally { s.cleanup(); }
});

test('an agent cannot record a memory review; the review is the Switchyard\'s', () => {
  const s = scratch();
  try {
    const emp = pick(s.snap(), 'harbor', 'employee') ?? pick(s.snap(), 'harbor', 'manager');
    assert.throws(() => s.put(emp.id, 'memory.reviewed', { items: 3 }), /Switchyard/);
    const r = append({ actor: 'system', type: 'memory.reviewed', data: { items: 2, added: 1, sources: { message: 2, 'Bad Key!': 9 } } }, s.opts).data;
    assert.deepEqual(r.sources, { message: 2 });
  } finally { s.cleanup(); }
});

test('Review now with nothing new is a tidy pass: the model may merge, rewrite and retire but not add', () => {
  const s = scratch();
  try {
    const a = append({ actor: FOUNDER, type: 'lesson.recorded', data: { text: 'Always ping engineering when a customer reports a bug.', scope: 'company', how: 'told' } }, s.opts).data;
    const b = append({ actor: FOUNDER, type: 'lesson.recorded', data: { text: 'Tell the engineers about every bug a customer reports, the same day.', scope: 'company', how: 'told' } }, s.opts).data;
    const snap = s.snap();
    const prompt = reviewPrompt(snap, [], { tidy: true });
    assert.match(prompt, /TIDY PASS/); assert.match(prompt, /add nothing/);
    assert.doesNotMatch(reviewPrompt(snap, []), /TIDY PASS/);
    const { events, counts } = applyReview(snap, { add: [{ text: 'A brand new rule with no source at all here.', scope: 'company', how: 'told', sources: ['M-NOPE00'] }], merge: [{ keep: a.id, from: [b.id], text: 'Tell engineering the same day whenever a customer reports a bug.' }] }, []);
    assert.equal(counts.added, 0); assert.equal(counts.merged, 1);
    for (const e of events) append(e, s.opts);
    const live = s.snap().lessons.filter((l) => l.status === 'active');
    assert.equal(live.length, 1); assert.match(live[0].text, /same day/);
  } finally { s.cleanup(); }
});
