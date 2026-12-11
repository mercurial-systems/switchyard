// core/handoff.mjs: forwarded text within a token budget (a brief + a reference read on demand), and a burst of events
// sharing one char budget (ids and summaries always kept, bodies shortened first, the oldest folded last).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { scratch } from './helpers.mjs';
import { BATCH_CHARS, BRIEF_TOKENS, budgetBatch, estimateTokens, forwardBrief, readHandoff } from '../core/handoff.mjs';

const homes = [];
after(() => homes.forEach((s) => s.cleanup()));
const dir = () => { const s = scratch(); homes.push(s); return s.stateDir; };
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

test('under budget: the text goes as is, no reference, nothing written', () => {
  const stateDir = dir();
  const r = forwardBrief({ stateDir, text: 'Please review D-ABC123 by Friday.' });
  assert.deepEqual(r, { text: 'Please review D-ABC123 by Friday.', ref: null, tokens: estimateTokens('Please review D-ABC123 by Friday.'), truncated: false });
  assert.equal(existsSync(join(stateDir, 'handoffs')), false, 'handoffs/ is created only when needed');
  assert.equal(estimateTokens('abcd'), 1); assert.equal(estimateTokens('abcde'), 2); assert.equal(estimateTokens(null), 0);
  assert.equal(BRIEF_TOKENS, 300); assert.equal(BATCH_CHARS, 12000);
});

test('over budget: a brief within budget that starts the text, cut on a word, and a reference to the whole', () => {
  const stateDir = dir();
  const text = `Ask: ship the margin fix for T-7QX2M9.\n${words(400)}`;
  const r = forwardBrief({ stateDir, text, label: 'review note' });
  assert.equal(r.truncated, true);
  assert.match(r.ref, /^H-[0-9a-f]{10}$/);
  assert.ok(r.text.length <= BRIEF_TOKENS * 4, `${r.text.length} chars`);
  assert.equal(r.tokens, estimateTokens(r.text));
  assert.ok(r.text.startsWith('Ask: ship the margin fix for T-7QX2M9.'));
  assert.ok(r.text.endsWith(`\n[full text: switchyard handoff read ${r.ref}]`));
  assert.match(r.text, /word\d+…\n\[full text/, 'cut on a word boundary');
  assert.equal(readFileSync(join(stateDir, 'handoffs', `${r.ref}.txt`), 'utf8'), text);
  assert.deepEqual(readdirSync(join(stateDir, 'handoffs')), [`${r.ref}.txt`], 'no temp files left behind');
});

test('the same text gets the same reference; the file is written once and never rewritten', async () => {
  const stateDir = dir();
  const text = words(500);
  const a = forwardBrief({ stateDir, text });
  const f = join(stateDir, 'handoffs', `${a.ref}.txt`); const m = statSync(f).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  const b = forwardBrief({ stateDir, text });
  assert.equal(b.ref, a.ref); assert.equal(b.text, a.text);
  assert.equal(statSync(f).mtimeMs, m, 'not rewritten');
  assert.notEqual(forwardBrief({ stateDir, text: `${text} more` }).ref, a.ref);
  assert.equal(forwardBrief({ stateDir, text, budget: 50 }).text.length <= 200, true, 'a smaller budget, a smaller brief');
});

test('an object: the brief keeps the short scalar fields (ids, names, dates, the ask), names lists and nested records', () => {
  const stateDir = dir();
  const packet = { notes: 'x'.repeat(3000), rows: Array.from({ length: 50 }, (_, i) => ({ i, v: 'y'.repeat(40) })), id: 'T-7QX2M9', title: 'Margin fix', due: '2026-12-05', ask: 'approve the new maintenance margin', nested: { a: { b: { c: 1 } } } };
  const r = forwardBrief({ stateDir, text: packet });
  assert.ok(r.truncated && r.text.length <= BRIEF_TOKENS * 4, `${r.text.length} chars`);
  for (const s of ['"id":"T-7QX2M9"', '"title":"Margin fix"', '"due":"2026-12-05"', '"ask":"approve the new maintenance margin"', '"rows":"[50 items]"']) assert.ok(r.text.includes(s), `${s} in ${r.text}`);
  assert.doesNotMatch(r.text, /x{200}|y{40}/);
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'handoffs', `${r.ref}.txt`), 'utf8')), packet);
});

test('readHandoff pages the full text; an unknown ref or page is a clear error', () => {
  const stateDir = dir();
  const text = 'abcdefghij'.repeat(1300);   // 13,000 chars
  const { ref } = forwardBrief({ stateDir, text });
  const p1 = readHandoff({ stateDir, ref });
  assert.equal(p1.page, 1); assert.equal(p1.pages, 3); assert.equal(p1.text.length, 6000);
  const all = [1, 2, 3].map((page) => readHandoff({ stateDir, ref, page }).text).join('');
  assert.equal(all, text);
  assert.equal(readHandoff({ stateDir, ref, pageChars: 20000 }).pages, 1);
  assert.throws(() => readHandoff({ stateDir, ref: 'H-0000000000' }), /no handoff H-0000000000/);
  assert.throws(() => readHandoff({ stateDir, ref: '../events' }), /not a handoff reference/);
  assert.throws(() => readHandoff({ stateDir, ref, page: 4 }), /has 3 pages; there is no page 4/);
});

test('SWITCHYARD_DEBUG_PROMPTS=1 logs one line to stderr when a text goes by reference; silent otherwise', () => {
  const stateDir = dir();
  const lines = []; const orig = console.error; console.error = (m) => lines.push(m);
  try {
    forwardBrief({ stateDir, text: words(400), label: 'quiet' });
    process.env.SWITCHYARD_DEBUG_PROMPTS = '1';
    forwardBrief({ stateDir, text: words(400), label: 'loud' });
  } finally { delete process.env.SWITCHYARD_DEBUG_PROMPTS; console.error = orig; }
  assert.equal(lines.length, 1); assert.match(lines[0], /forwarded loud over budget: \d+ chars .* H-[0-9a-f]{10}/);
});

const event = (i) => ({ id: `E-${1000 + i}`, summary: `Blocker cleared on T-${i}`, body: `${'detail '.repeat(150)}end${i}` });

test('budgetBatch: within budget as is; a 20-event burst keeps every id and summary and shortens the bodies', () => {
  assert.equal(budgetBatch([event(1)]), `- E-1001 Blocker cleared on T-1\n  ${event(1).body}`);
  const burst = Array.from({ length: 20 }, (_, i) => event(i));
  const raw = budgetBatch(burst, { totalChars: 1e9 });
  const out = budgetBatch(burst, { totalChars: 4000 });
  assert.ok(raw.length > 20000 && out.length <= 4000, `${raw.length} → ${out.length}`);
  for (let i = 0; i < 20; i++) assert.ok(out.includes(`- E-${1000 + i} Blocker cleared on T-${i}`));
  assert.match(out, /detail…/, 'bodies kept in part, cut on a word');
  assert.doesNotMatch(out, /earlier items/);
});

test('budgetBatch: when the summaries alone do not fit, the oldest fold into a count; a render function shapes items', () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ n: i, what: `request ${i} from @wendell-ashby about the funding rate page` }));
  const out = budgetBatch(many, { totalChars: 2000, render: (x) => ({ head: `R-${x.n} ${x.what}`, body: 'long body '.repeat(20) }) });
  assert.ok(out.length <= 2000, `${out.length}`);
  const m = /^(\d+) earlier items: switchyard inbox --all\n/.exec(out);
  assert.ok(m, out.slice(0, 80));
  const kept = out.split('\n').slice(1);
  assert.equal(Number(m[1]) + kept.length, 200, 'every item is either shown or counted');
  assert.ok(out.endsWith('R-199 request 199 from @wendell-ashby about the funding rate page'), 'the newest kept');
  assert.doesNotMatch(out, /long body/);
  assert.equal(budgetBatch(['A-1 one line\nits body'], { totalChars: 100 }), '- A-1 one line\n  its body', 'a string item: head line + body');
  assert.equal(budgetBatch([]), '');
});
