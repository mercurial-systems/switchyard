// Company memory: lessons. A lesson is one short instruction a colleague doing this kind of work should follow, kept on
// the record with where it came from. Corrections become lessons by themselves: every "changes requested" review is saved
// (or, when the company already knew it, counted as a repeat and flagged for a rewrite, because the existing lesson did not
// work). Agents add what they learn from doing the work; the founder adds what they want. Near-duplicates are merged on
// every pump pass, so memory stays short as it grows.
//
// Scopes, from widest to narrowest: company (every agent), department (one department's agents), agent (one agent's own
// conduct: never shown to anyone else) and person (how to work with one person, the founder by default: shown to every agent).
// How a lesson was learned, most explicit first: told (someone said it), correction (a review sent work back), outcome (an
// agent learned it doing the work), inferred (read between the lines). When two lessons pull different ways the more explicit wins.
// Node built-ins only.

export const LESSON_SCOPES = ['company', 'department', 'agent', 'person'];
export const LESSON_HOW = ['told', 'correction', 'outcome', 'inferred'];
const HOW_RANK = { told: 4, correction: 3, outcome: 2, inferred: 1 };
export const LESSON_MAX = 400;

const STOP = new Set(('a an and are as at be been but by can do does done for from had has have i if in into is it its just more most ' +
  'must need needs no not of on once only or our out please so some than that the their them then there these they this those to ' +
  'too up us use very was we were what when where which while who why will with would you your yours next time always never every ' +
  'make sure should could also again here than each any all').split(' '));

/** The content words of a text, for overlap checks: lower case, no stop words, crude plural folding. */
export function words(text) {
  const out = new Set();
  for (const w of String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return out;
}
/** Jaccard overlap of two texts' content words (0..1). */
export function overlap(a, b) {
  const A = a instanceof Set ? a : words(a), B = b instanceof Set ? b : words(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

/** A raw review note made into a lesson's text: one line, no leading "please", capped. */
export function lessonText(note, max = 300) {
  let s = String(note ?? '').replace(/\s+/g, ' ').trim().replace(/^(please|pls|kindly)[,:]?\s+/i, '');
  if (s.length > max) { const t = s.slice(0, max - 1); s = `${t.slice(0, Math.max(t.lastIndexOf(' '), max * 0.7) | 0).replace(/[\s,;:.]+$/, '')}…`; }
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Same audience: two lessons that would be shown to the same agents. */
const sameAudience = (a, b) => a.scope === b.scope && (a.department ?? null) === (b.department ?? null) && (a.agentId ?? null) === (b.agentId ?? null) && (a.personId ?? null) === (b.personId ?? null);
export const active = (snap) => (snap.lessons ?? []).filter((l) => l.status === 'active');

/** The lesson the company already holds that says the same thing, or null. */
export function sameLesson(snap, { scope, department = null, agentId = null, personId = null, text }, min = 0.5) {
  const W = words(text); let best = null, score = min;
  for (const l of active(snap)) {
    if (!sameAudience(l, { scope, department, agentId, personId })) continue;
    const s = overlap(W, l.words ?? words(l.text));
    if (s >= score) { best = l; score = s; }
  }
  return best;
}

// ---------------------------------------------------------------- the record (events), checked by core/rules.mjs
/** Fold one lesson event into the lessons map (store.mjs). */
export function foldLesson(M, e, make, hist) {
  const d = e.data ?? {};
  const l = M.lessons.get(d.id);
  switch (e.type) {
    case 'lesson.recorded':
      make('lessons', e, { id: d.id, text: d.text, scope: d.scope, department: d.department ?? null, agentId: d.agentId ?? null, personId: d.personId ?? null,
        how: d.how ?? 'told', sources: [...(d.source ? [d.source] : []), ...(d.extraSources ?? [])], repeats: 0, needsRewrite: Boolean(d.needsRewrite), status: 'active', mergedInto: null, retiredNote: null }, d.text);
      return true;
    case 'lesson.repeated':
      if (!l) return true;
      l.repeats += 1; if (!d.soft) l.needsRewrite = true; if (d.source) l.sources.push(d.source);   // soft: the same thing said again in conversation, already a rule
      hist(l, e, `repeated${d.note ? `: ${d.note}` : ''}`);
      return true;
    case 'lesson.rewritten':
      if (!l) return true;
      hist(l, e, `was: ${l.text}`); l.text = d.text; l.needsRewrite = false; if (d.how) l.how = d.how;
      return true;
    case 'lesson.merged': {
      const from = M.lessons.get(d.from);
      if (!l || !from) return true;
      l.sources.push(...from.sources); l.repeats += from.repeats + 1;
      if ((HOW_RANK[from.how] ?? 0) > (HOW_RANK[l.how] ?? 0)) l.how = from.how;
      from.status = 'retired'; from.mergedInto = l.id; from.retiredNote = `merged into ${l.id}`;
      hist(l, e, `merged ${from.id}`); hist(from, e, `merged into ${l.id}`);
      return true;
    }
    case 'lesson.retired':
      if (!l) return true;
      l.status = 'retired'; l.retiredNote = d.note ?? '';
      hist(l, e, d.note || 'retired');
      return true;
    default: return false;
  }
}

/** The rules for lesson events: `c` is core/rules.mjs's check context (need, oneOf, fail are passed in). */
export function lessonRules({ need, oneOf, fail, str }) {
  const textOf = (d) => { const t = need(d, 'text').replace(/\s+/g, ' '); if (t.length < 8) fail('a lesson is a sentence someone could follow (8 characters or more)'); if (t.length > LESSON_MAX) fail(`keep a lesson under ${LESSON_MAX} characters: one instruction, not a report`); return t; };
  const own = (c, l, what) => {
    const { o, actor } = c;
    if (c.isFounder || c.isSys) return;
    if (l.scope === 'agent' && l.agentId === actor) return;
    if (l.scope === 'department' && (o.deptOf(actor) === l.department)) return;
    if (l.scope === 'company' || l.scope === 'person') { if (o.levelOf(actor) !== 'employee') return; }
    fail(`only the founder, or someone the lesson applies to, may ${what} ${l.id}`);
  };
  return {
    'lesson.recorded'(c) {
      const { d, o, actor } = c;
      const text = textOf(d);
      const scope = oneOf(d.scope ?? (c.isAgent ? 'department' : 'company'), LESSON_SCOPES, 'scope');
      const how = oneOf(d.how ?? (c.isSys ? 'correction' : 'told'), LESSON_HOW, 'how');
      let department = null, agentId = null, personId = null;
      if (scope === 'department') department = c.dept(d.department ?? o.deptOf(actor) ?? fail('say which department the lesson is for'));
      if (scope === 'agent') { agentId = c.agent(d.agentId ?? (c.isAgent ? actor : null) ?? fail('say which agent the lesson is for')); department = o.deptOf(agentId); }
      if (scope === 'person') personId = c.person(d.personId ?? o.founder);
      if (c.isAgent && scope === 'agent' && agentId !== actor && !o.chain(agentId).includes(actor)) fail('a lesson about one agent\'s own conduct comes from that agent, their managers or the founder');
      if (c.isAgent && scope === 'department' && department !== o.deptOf(actor)) fail(`you record lessons for your own department (${o.deptOf(actor)}) or the whole company`);
      const source = d.source && typeof d.source === 'object' ? d.source : null;
      const extraSources = Array.isArray(d.extraSources) ? d.extraSources.filter((x) => x && typeof x === 'object').slice(0, 12) : [];
      return { id: d.id, text, scope, department, agentId, personId, how, source, ...(extraSources.length ? { extraSources } : {}), needsRewrite: Boolean(d.needsRewrite) };
    },
    'lesson.repeated'(c) {
      const l = c.ent('lessons', c.d.id, 'lesson');
      if (l.status !== 'active') fail(`${l.id} is retired`);
      return { id: l.id, note: str(c.d.note) ? c.d.note.trim().slice(0, 300) : '', source: c.d.source && typeof c.d.source === 'object' ? c.d.source : null, ...(c.d.soft ? { soft: true } : {}) };
    },
    'lesson.rewritten'(c) {
      const l = c.ent('lessons', c.d.id, 'lesson');
      if (l.status !== 'active') fail(`${l.id} is retired`);
      own(c, l, 'rewrite');
      return { id: l.id, text: textOf(c.d), how: c.d.how == null ? null : oneOf(c.d.how, LESSON_HOW, 'how') };
    },
    'lesson.merged'(c) {
      const l = c.ent('lessons', c.d.id, 'lesson'), from = c.ent('lessons', c.d.from, 'lesson');
      if (l.id === from.id) fail('a lesson cannot be merged into itself');
      if (l.status !== 'active' || from.status !== 'active') fail('merge two active lessons');
      if (!(c.isFounder || c.isSys)) fail('lessons are merged by the Switchyard or the founder');
      return { id: l.id, from: from.id };
    },
    'lesson.retired'(c) {
      const l = c.ent('lessons', c.d.id, 'lesson');
      if (l.status !== 'active') fail(`${l.id} is already retired`);
      own(c, l, 'retire');
      return { id: l.id, note: str(c.d.note) ? c.d.note.trim().slice(0, 300) : '' };
    },
  };
}

// ---------------------------------------------------------------- learning by itself (the pump)
/** Lesson events the record calls for now: each "changes requested" review becomes a lesson (or a repeat of one the company
 * already holds), and near-duplicates are merged. Runs whether or not the STOP is on: it only writes to the record. */
export function lessonEvents(snap, { mergeAt = 0.62 } = {}) {
  const out = [];
  const seen = new Set();
  for (const l of snap.lessons ?? []) for (const s of l.sources ?? []) if (s?.event) seen.add(s.event);
  const pending = [];   // lessons this pass will create, so two reviews saying the same thing in one pass count as a repeat
  for (const e of snap.events ?? []) {
    if (e.type !== 'deliverable.reviewed' || e.data?.verdict !== 'changes_requested' || seen.has(e.id)) continue;
    const dl = snap.byId.deliverables.get(e.data.id); const t = dl ? snap.byId.tasks.get(dl.taskId) : null;
    const text = lessonText(e.data.note);
    if (!t || text.length < 8) continue;
    const source = { kind: 'review', event: e.id, deliverableId: dl.id, taskId: t.id, by: e.actor, agentId: dl.submittedBy ?? null, at: e.ts };
    const want = { scope: 'department', department: t.department, text };
    const known = sameLesson(snap, want);
    if (known) { out.push({ actor: 'system', type: 'lesson.repeated', data: { id: known.id, note: text, source } }); continue; }
    const twin = pending.find((p) => p.department === t.department && overlap(p.text, text) >= 0.5);
    if (twin) continue;   // picked up as a repeat on the next pass, once its twin is on the record
    pending.push({ department: t.department, text });
    out.push({ actor: 'system', type: 'lesson.recorded', data: { text, scope: 'department', department: t.department, how: 'correction', source, needsRewrite: true } });
  }
  // Merge: the newer of two near-identical lessons with the same audience goes into the older (its sources and repeats move over).
  const act = active(snap).map((l) => ({ l, w: words(l.text) }));
  const gone = new Set();
  for (let i = 0; i < act.length; i++) {
    if (gone.has(act[i].l.id)) continue;
    for (let j = i + 1; j < act.length; j++) {
      if (gone.has(act[j].l.id) || !sameAudience(act[i].l, act[j].l)) continue;
      if (overlap(act[i].w, act[j].w) < mergeAt) continue;
      out.push({ actor: 'system', type: 'lesson.merged', data: { id: act[i].l.id, from: act[j].l.id } });
      gone.add(act[j].l.id);
    }
  }
  return out;
}

// ---------------------------------------------------------------- recall (the prompt)
/** The lessons one agent should see for a task, best first: their own conduct, their department's, the company's and the
 * founder's profile; ranked by how explicit, how often repeated and how close to the task's words. */
export function lessonsFor(snap, agent, task = null, { max = 6 } = {}) {
  if (!snap?.lessons?.length || !agent) return [];
  const founder = snap.founderId;
  const depts = new Set([agent.department, task?.department, ...(task?.collaborators ?? [])].filter(Boolean));
  const T = words(task ? `${task.title} ${task.outcome ?? ''} ${(task.doneCriteria ?? []).join(' ')}` : `${agent.title} ${agent.focus ?? ''}`);
  const scored = [];
  for (const l of active(snap)) {
    let base;
    if (l.scope === 'agent') { if (l.agentId !== agent.id) continue; base = 3; }
    else if (l.scope === 'department') { if (!depts.has(l.department)) continue; base = l.department === agent.department ? 2 : 1.5; }
    else if (l.scope === 'person') { if (l.personId !== founder && l.personId !== task?.createdBy) continue; base = 1.2; }
    else base = 1;
    const fit = overlap(T, l.words ?? words(l.text));
    const fromThis = task && l.sources.some((s) => s?.taskId === task.id);
    scored.push({ l, score: base + fit * 6 + Math.min(l.repeats, 4) * 0.6 + (HOW_RANK[l.how] ?? 0) * 0.25 + (fromThis ? 5 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score || a.l.seq - b.l.seq).slice(0, max).map((x) => x.l);
}

/** The [Lessons] block of a work prompt, or '' when the company has learned nothing relevant yet. */
export function lessonsBlock(snap, agent, task = null, { max = 6, chars = 1100 } = {}) {
  const ls = lessonsFor(snap, agent, task, { max });
  if (!ls.length) return '';
  const lines = ['[Lessons] What this company has learned. Follow these; when two disagree, the more explicit wins (told > correction > outcome).'];
  let used = lines[0].length;
  for (const l of ls) {
    const where = l.scope === 'agent' ? 'you' : l.scope === 'person' ? 'the founder' : l.scope === 'department' ? l.department : 'company';
    const line = `- ${l.id} (${where}${l.repeats ? `, repeated ${l.repeats}×` : ''}): ${l.text}${l.needsRewrite && task && l.sources.some((s) => s?.taskId === task.id) ? ` [raw correction on this task: once fixed, make it a rule anyone could follow: \`switchyard lesson rewrite ${l.id} "..."\`]` : ''}`;
    if (used + line.length > chars) break;
    lines.push(line); used += line.length;
  }
  return lines.length > 1 ? lines.join('\n') : '';
}

/** The line that tells an agent how to add to memory. */
export const LESSON_OUT = 'Learned something a colleague doing this kind of work should know (a mistake to avoid, how a system really behaves, what someone wants)? Save it in one sentence: `switchyard lesson add "..." [--scope company|department|me]`.';
