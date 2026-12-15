// The memory review: once a day (or when the founder asks) a model reads everything said and done since the last review
// and keeps company memory (core/lessons.mjs) true and short. It learns from more than reviews: the team's channels and
// task threads (including what was never addressed to anyone in particular), decisions and their reasons, how blockers were
// cleared, what good work looked like, work that failed, the founder's own conversation with their assistant, and the feeds
// the founder points it at in connected apps. It merges lessons that say the same thing, turns raw corrections into rules
// anyone could follow, retires what is wrong or out of date, settles conflicts (the more explicit and newer wins, or each is
// narrowed to where it is right) and adds what is new, each entry linked to the items it came from.
// This file is pure: electron/memory.cjs gathers the app-only sources, calls the model and appends the events.
import { LESSON_HOW, LESSON_MAX, LESSON_SCOPES, active, sameLesson, words, overlap } from './lessons.mjs';

export const REVIEW_EVERY_MS = 22 * 3_600_000;
export const FIRST_LOOKBACK_MS = 14 * 86_400_000;
const MAX_ITEMS = 180, ITEM_CHARS = 500, MAX_LESSONS = 320, MAX_ADD = 24;

const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : `${s.slice(0, n - 1)}…`; };
const NOISE = /^(working on|started|starting|on it|done\b|ok\b|okay\b|thanks|thank you|ack\b|noted\b|picked up|looking into|\+1)/i;
/** Worth a look: long enough to hold a lesson and not a bare status line. The model filters the rest. */
export const worthReading = (text) => { const t = String(text ?? '').trim(); return t.length >= 30 && !NOISE.test(t); };

/** The last memory review on the record, or null. */
export const lastReview = (snap) => (snap.memoryReviews ?? []).at(-1) ?? null;
/** Whether a review is due now: none yet, or the last one is older than REVIEW_EVERY_MS. */
export function reviewDue(snap, now = Date.now()) {
  const last = lastReview(snap);
  return !last || now - Date.parse(last.until) >= REVIEW_EVERY_MS;
}

/**
 * What happened on the record since `since` (ISO): items { ref, kind, at, who, where, text }, newest last.
 * Corrections are not here: they already became lessons (core/lessons.mjs lessonEvents).
 */
export function recordItems(snap, since) {
  const t0 = since ? Date.parse(since) : 0;
  const o = snap.roster; const name = (id) => (id === snap.founderId ? `${o.ceo?.name ?? 'the founder'} (founder)` : (() => { const a = snap.byId.agents.get(id); return a ? `${a.name} (${a.title})` : id; })());
  const dname = (id) => snap.byId.departments.get(id)?.name ?? id;
  const where = (ch) => (ch === 'townhall' ? 'Town Hall' : ch === 'hub' ? 'Coordination Hub' : ch === 'review' ? 'Review Room' : ch?.startsWith('dept:') ? `${dname(ch.slice(5))} channel` : /^T-/.test(ch ?? '') ? `thread of "${snap.byId.tasks.get(ch)?.title ?? ch}"` : ch ?? '');
  const out = [];
  for (const e of snap.events ?? []) {
    if (Date.parse(e.ts) <= t0) continue;
    const d = e.data ?? {};
    let item = null;
    if (e.type === 'message.posted') item = { ref: d.id, kind: 'message', who: e.actor, where: where(d.channel), text: d.text };
    else if (e.type === 'directive.issued') item = { ref: d.id, kind: 'directive', who: e.actor, where: 'a directive to the company', text: d.text };
    else if (e.type === 'decision.made') { const q = snap.byId.decisions.get(d.id); if (q && q.source !== 'connection') item = { ref: d.id, kind: 'decision', who: e.actor, where: `decision "${q.title}"`, text: `Chose: ${d.choice}.${d.rationale ? ` Why: ${d.rationale}` : ''}` }; }
    else if (e.type === 'blocker.resolved') { const b = snap.byId.blockers.get(d.id); if (b) item = { ref: d.id, kind: 'resolution', who: e.actor, where: `blocker "${clip(b.summary, 80)}"`, text: `Needed: ${clip(b.needs, 160)}. Cleared: ${d.note ?? d.resolution ?? ''}` }; }
    else if (e.type === 'deliverable.reviewed' && d.verdict === 'approved' && worthReading(d.note)) { const dl = snap.byId.deliverables.get(d.id); item = { ref: e.id, kind: 'approval', who: e.actor, where: `approval of "${dl?.title ?? d.id}"`, text: d.note }; }
    else if (e.type === 'run.finished') { const r = snap.byId.runs.get(d.id); if (r && (d.exitCode !== 0 || worthReading(d.summary)) && d.summary) item = { ref: d.id, kind: 'outcome', who: r.agentId, where: `${d.exitCode === 0 ? 'finished' : 'failed'} run${r.taskId ? ` on "${snap.byId.tasks.get(r.taskId)?.title ?? r.taskId}"` : ''}`, text: d.summary }; }
    if (item && (item.kind === 'outcome' || item.kind === 'decision' || item.kind === 'resolution' || worthReading(item.text))) out.push({ ...item, at: e.ts, whoName: name(item.who), text: clip(item.text, ITEM_CHARS) });
  }
  return out;
}

/** The founder's own lines of their assistant chat since `since` (lines = core/assistant.mjs chat.jsonl entries). */
export function chatItems(lines, since, founderId) {
  const t0 = since ? Date.parse(since) : 0;
  return (lines ?? []).filter((m) => m && m.role === 'founder' && Date.parse(m.ts ?? 0) > t0 && worthReading(m.text))
    .map((m, i) => ({ ref: `chat:${Date.parse(m.ts)}:${i}`, kind: 'chat', at: m.ts, who: founderId, whoName: 'the founder (to their assistant)', where: 'the founder\'s assistant chat', text: clip(m.text, ITEM_CHARS) }));
}

/** Newest items first up to the cap, then back in time order. */
export function capItems(items, max = MAX_ITEMS) { return [...items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-max); }

/** The model's instructions and material. */
export function reviewPrompt(snap, items, { tidy = false } = {}) {
  const r = snap.roster;
  const lessons = active(snap).slice(-MAX_LESSONS);
  const depts = r.departments.map((d) => `- ${d.id}: ${d.name}${d.mission ? ` — ${clip(d.mission, 120)}` : ''}`).join('\n');
  const people = [`- ${snap.founderId}: ${r.ceo?.name ?? 'Founder'}, founder (a person)`, ...r.agents.slice(0, 160).map((a) => `- ${a.id}: ${a.name}, ${a.title}, ${a.department}`)].join('\n');
  const L = lessons.map((l) => `${l.id} [${l.scope}${l.department ? ` ${l.department}` : ''}${l.agentId ? ` @${l.agentId}` : ''}${l.personId ? ` about ${l.personId}` : ''}] (${l.how}${l.repeats ? `, came up ${l.repeats + 1}x` : ''}${l.needsRewrite ? ', RAW' : ''}) ${l.text}`).join('\n') || '(none yet)';
  const I = items.map((x) => `${x.ref} | ${x.at.slice(0, 16)} | ${x.whoName} | ${x.where}: ${x.text}`).join('\n') || '(nothing new)';
  return `You keep the company memory for ${r.company || 'this company'}: a company whose work is done by AI agents organised in departments, led by its founder. Memory is a short list of lessons. A lesson is one sentence, an instruction a colleague doing this kind of work should follow. Every agent reads the lessons that apply to it before it works.

${tidy ? 'Nothing new has been said or decided since the last review. The founder asked for a review anyway, so this is a TIDY PASS over the current lessons: add nothing, and do steps 2 to 5 carefully. Read every lesson against every other. Leave a lesson alone when it is already clear, true and unique; only change what is worth changing. Say in the note what you looked at and what (if anything) you changed.\n\n' : ''}Your job in this review:
1. ADD lessons from the new items, only for knowledge that will matter again: how work is done here, mistakes to avoid, facts about internal systems, tools, customers or projects that cannot be guessed, and what a particular person wants. Most items hold nothing worth keeping (one-off requests, status updates, chit-chat, what any capable employee would do anyway): expect to skip about five in six. Never invent anything that is not in the items or lessons.
2. MERGE existing lessons that say the same thing into one (keep the older id; give the merged wording).
3. REWRITE lessons marked RAW (a reviewer's own words on one piece of work) into a general rule anyone could follow, keeping the meaning. Rewrite any lesson that is unclear.
4. RETIRE lessons that are wrong, out of date, or overruled by a newer, more explicit instruction.
5. CONFLICTS: two lessons pulling different ways are usually both right in their own place. Narrow each to where it applies (rewrite it, e.g. "In Sales, …"), or retire the less explicit one (told beats correction beats outcome beats inferred; newer beats older).
6. REPEATS: when a new item says what a lesson already says, do not add; list it as a repeat.

Each new lesson:
- text: one imperative sentence, at most 300 characters, concrete, no ids.
- scope: "company" (every agent), "department" (give its id), "agent" (give its id; only about how that one agent should conduct itself), or "person" (give the person's id; how to work with them, whatever the task; preferences follow the person).
- how: "told" (someone said it as an instruction), "outcome" (learned from what happened in the work), or "inferred" (read between the lines of conversations).
- sources: the refs of the items it came from (at least one).

Departments:
${depts}

People:
${people}

Current lessons:
${L}

New since the last review:
${I}

Answer with JSON only, no prose, exactly this shape (empty lists are fine):
{"add":[{"text":"","scope":"company","department":null,"agentId":null,"personId":null,"how":"inferred","sources":["M-XXXXXX"]}],"merge":[{"keep":"L-XXXXXX","from":["L-YYYYYY"],"text":""}],"rewrite":[{"id":"L-XXXXXX","text":""}],"retire":[{"id":"L-XXXXXX","why":""}],"repeats":[{"id":"L-XXXXXX","ref":"M-XXXXXX"}],"note":"one plain sentence on what changed"}`;
}

/** The first JSON object in a model's answer (it may wrap it in a code fence or a sentence), or null. */
export function parseReview(text) {
  const s = String(text ?? ''); const start = s.indexOf('{');
  if (start < 0) return null;
  for (let end = s.lastIndexOf('}'); end > start; end = s.lastIndexOf('}', end - 1)) {
    try { const j = JSON.parse(s.slice(start, end + 1)); return j && typeof j === 'object' ? j : null; } catch { /* try a shorter span */ }
  }
  return null;
}

const arr = (v) => (Array.isArray(v) ? v : []);
const okText = (t) => typeof t === 'string' && t.trim().length >= 8 && t.trim().length <= LESSON_MAX;

/**
 * The events a review answer calls for, every one checked against the record: unknown or retired ids, bad scopes and
 * sources that are not among the items are dropped. A new lesson that matches one already held becomes a repeat.
 * Returns { events, counts } (events as { actor: 'system', type, data }).
 */
export function applyReview(snap, answer, items, { since, until = new Date().toISOString(), model = null } = {}) {
  const live = new Map(active(snap).map((l) => [l.id, l]));
  const byRef = new Map(items.map((x) => [x.ref, x]));
  const gone = new Set(); const touched = new Set();
  const events = []; const counts = { added: 0, merged: 0, rewritten: 0, retired: 0, repeats: 0 };
  const sourceOf = (x) => ({ kind: x.kind, ref: x.ref, by: x.who ?? null, at: x.at, where: clip(x.where, 120) });

  for (const m of arr(answer?.merge)) {
    const keep = live.get(m?.keep); if (!keep || gone.has(keep.id)) continue;
    let n = 0;
    for (const f of arr(m.from)) { const from = live.get(f); if (!from || from.id === keep.id || gone.has(from.id)) continue; events.push({ actor: 'system', type: 'lesson.merged', data: { id: keep.id, from: from.id } }); gone.add(from.id); n++; }
    if (!n) continue;
    counts.merged += n;
    if (okText(m.text) && m.text.trim() !== keep.text) { events.push({ actor: 'system', type: 'lesson.rewritten', data: { id: keep.id, text: m.text.trim() } }); touched.add(keep.id); counts.rewritten++; }
  }
  for (const w of arr(answer?.rewrite)) {
    const l = live.get(w?.id); if (!l || gone.has(l.id) || touched.has(l.id) || !okText(w.text) || w.text.trim() === l.text) continue;
    events.push({ actor: 'system', type: 'lesson.rewritten', data: { id: l.id, text: w.text.trim() } }); touched.add(l.id); counts.rewritten++;
  }
  for (const x of arr(answer?.retire)) {
    const l = live.get(x?.id); if (!l || gone.has(l.id)) continue;
    events.push({ actor: 'system', type: 'lesson.retired', data: { id: l.id, note: clip(x.why || 'retired in the memory review', 300) } }); gone.add(l.id); counts.retired++;
  }
  const repeated = new Set();
  const repeat = (l, x) => { const k = `${l.id}|${x.ref}`; if (repeated.has(k)) return; repeated.add(k); events.push({ actor: 'system', type: 'lesson.repeated', data: { id: l.id, soft: true, source: sourceOf(x) } }); counts.repeats++; };
  for (const p of arr(answer?.repeats)) { const l = live.get(p?.id); const x = byRef.get(p?.ref); if (l && x && !gone.has(l.id)) repeat(l, x); }
  const added = [];
  for (const a of arr(answer?.add).slice(0, MAX_ADD)) {
    if (!okText(a?.text)) continue;
    const scope = LESSON_SCOPES.includes(a.scope) ? a.scope : 'company';
    const how = ['told', 'outcome', 'inferred'].includes(a.how) ? a.how : 'inferred';
    const srcs = arr(a.sources).map((r) => byRef.get(r)).filter(Boolean);
    if (!srcs.length) continue;   // every entry is linked to what it came from
    const data = { text: a.text.trim(), scope, how, source: sourceOf(srcs[0]), extraSources: srcs.slice(1).map(sourceOf) };
    if (scope === 'department') { if (!snap.byId.departments.has(a.department)) continue; data.department = a.department; }
    if (scope === 'agent') { if (!snap.byId.agents.has(a.agentId)) continue; data.agentId = a.agentId; }
    if (scope === 'person') { const p = a.personId ?? snap.founderId; if (!(p === snap.founderId || snap.byId.agents.has(p))) continue; data.personId = p; }
    const want = { scope, department: data.department ?? (scope === 'agent' ? snap.byId.agents.get(data.agentId).department : null), agentId: data.agentId ?? null, personId: data.personId ?? null, text: data.text };
    const known = sameLesson(snap, want);
    if (known && !gone.has(known.id)) { for (const x of srcs) repeat(known, x); continue; }
    if (added.some((b) => b.scope === scope && overlap(words(b.text), words(data.text)) >= 0.5)) continue;
    added.push(data); events.push({ actor: 'system', type: 'lesson.recorded', data }); counts.added++;
  }
  events.push({ actor: 'system', type: 'memory.reviewed', data: { since: since ?? null, until, items: items.length, ...counts, note: clip(answer?.note ?? '', 300), model, sources: summarize(items) } });
  return { events, counts };
}

/** How many items of each kind a review read: { message: 12, decision: 3, … }. */
export function summarize(items) { const o = {}; for (const x of items) o[x.kind] = (o[x.kind] ?? 0) + 1; return o; }

/** Fold memory.reviewed into snap.memoryReviews (the last 30). */
export function foldMemoryReview(list, e) {
  if (e.type !== 'memory.reviewed') return false;
  list.push({ ...e.data, id: e.id, ts: e.ts, actor: e.actor });
  if (list.length > 30) list.shift();
  return true;
}

/** The rule for memory.reviewed: written by the Switchyard (or the founder's own review), numbers only. */
export function memoryReviewRules({ fail }) {
  const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  return {
    'memory.reviewed'(c) {
      if (!(c.isSys || c.isFounder)) fail('memory reviews are recorded by the Switchyard');
      const d = c.d; const src = d.sources && typeof d.sources === 'object' ? Object.fromEntries(Object.entries(d.sources).filter(([k, v]) => /^[a-z]{2,20}$/.test(k)).map(([k, v]) => [k, n(v)])) : {};
      return { since: typeof d.since === 'string' ? d.since : null, until: typeof d.until === 'string' ? d.until : new Date().toISOString(), items: n(d.items), added: n(d.added), merged: n(d.merged), rewritten: n(d.rewritten), retired: n(d.retired), repeats: n(d.repeats), note: typeof d.note === 'string' ? d.note.slice(0, 300) : '', model: typeof d.model === 'string' ? d.model.slice(0, 80) : null, sources: src, error: typeof d.error === 'string' ? d.error.slice(0, 300) : null };
    },
  };
}
export { LESSON_HOW };
