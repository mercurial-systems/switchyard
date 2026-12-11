// No double work: what the record already holds for a task, from the snapshot (core/store.mjs), so a run starts from it
// instead of finding it again. knownLine is the one [Known] line of a run's starting prompt; priorJobs is the list
// behind `switchyard prior`. Pure functions over a snapshot, no I/O.

const STOP = new Set(('a an and are as at be by for from has have in into is it its of on or our out the this that to up '
  + 'with we via vs new add fix make set get use run all any not no do does done task tasks work page pages app api v1 v2 '
  + 'update updates first one two more less per it\'s').split(' '));
/** A title's significant words: lower case, 3+ chars (or a digit-bearing token like m3), stopwords dropped. */
export const sigWords = (s) => new Set(String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w) && (w.length >= 3 || /\d/.test(w))));
const overlap = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const SHOWN = ['approved', 'submitted'];

/** The deliverables worth naming for a task: approved and awaiting review, newest first. */
const dlsOf = (snap, taskId) => snap.deliverables.filter((d) => d.taskId === taskId && SHOWN.includes(d.status)).reverse();
const finishedAt = (snap, t) => dlsOf(snap, t.id).find((d) => d.status === 'approved')?.reviewedAt ?? (t.status === 'done' ? t.updatedAt : null);
/** Departments a task has been in (its handoffs move it). */
const deptsOf = (t) => new Set([t.department, ...(t.handoffs ?? []).map((h) => h.fromDepartment)]);

/** How strongly `c` relates to the base (task and/or words); 0 when it does not. */
function relation(base, words, dept, c) {
  let score = 0;
  if (base) {
    if (base.dependsOn?.includes(c.id) || c.dependsOn?.includes(base.id)) score += 4;           // the chain of work
    const sameReq = base.request && c.request && base.request.by === c.request.by && base.request.fromDepartment === c.request.fromDepartment;
    if ((base.repos ?? []).some((r) => (c.repos ?? []).includes(r))) score += 3;
    if (sameReq && overlap(words, sigWords(c.title))) score += 2;                               // the same requester asking again
  }
  const shared = overlap(words, sigWords(c.title));
  const need = Math.min(2, words.size);
  if (shared >= need && need > 0 && (!dept || deptsOf(c).has(dept) || !base)) score += shared;
  return score;
}

/**
 * Earlier related work: tasks done or delivered (not cancelled) that share the task's chain (dependsOn), its repos, its
 * requester, or significant title words in the same department. With `query` and no task: title words across the
 * company (or `department`). Most related first, then newest. → [{ taskId, title, status, deliverables: [{ id, title,
 * links }], finishedAt }]
 */
export function priorJobs(snap, { taskId = null, query = '', department = null, limit = 10 } = {}) {
  const base = taskId ? snap.tasks.find((t) => t.id === taskId) ?? null : null;
  const words = sigWords(query || base?.title || '');
  const dept = department ?? base?.department ?? null;
  if (!base && !words.size) return [];
  const out = [];
  for (const c of snap.tasks) {
    if (c.id === taskId || c.status === 'cancelled') continue;
    const dls = dlsOf(snap, c.id);
    if (c.status !== 'done' && !dls.length) continue;
    if (department && !base && !deptsOf(c).has(department)) continue;
    const score = relation(base, words, dept, c);
    if (score > 0) out.push({ score, at: finishedAt(snap, c) ?? c.updatedAt ?? '', job: { taskId: c.id, title: c.title, status: c.status, deliverables: dls.map((d) => ({ id: d.id, title: d.title, links: d.links ?? [] })), finishedAt: finishedAt(snap, c) } });
  }
  return out.sort((a, b) => b.score - a.score || String(b.at).localeCompare(String(a.at))).slice(0, Math.max(0, limit)).map((x) => x.job);
}

const dlText = (d) => `${d.id} ${d.status} "${clip(d.title, 60)}"${d.links?.[0] ? ` ${clip(d.links[0], 80)}` : ''}`;

/**
 * One line for a run's starting prompt saying what the record already holds for `task`: its deliverables (approved or
 * awaiting review, with a link), its open blockers and decisions, and earlier related work that is done. Capped at
 * maxChars; '' when there is nothing useful.
 */
export function knownLine(snap, task, { maxChars = 400 } = {}) {
  if (!task) return '';
  const t = typeof task === 'string' ? snap.tasks.find((x) => x.id === task) : task;
  if (!t) return '';
  const parts = [];
  const own = dlsOf(snap, t.id).slice(0, 2);
  if (own.length) parts.push(`${t.id}: ${own.map(dlText).join(', ')}`);
  const bl = snap.blockers.filter((b) => b.taskId === t.id && b.status === 'open').map((b) => `${b.id} open (${clip(b.summary, 60)})`);
  const qs = snap.decisions.filter((q) => q.refs?.taskId === t.id && q.status === 'open').map((q) => `${q.id} open (${clip(q.title, 60)})`);
  if (bl.length || qs.length) parts.push([...bl, ...qs].slice(0, 3).join(', '));
  const prior = priorJobs(snap, { taskId: t.id, limit: 4 });
  if (prior.length) {
    const shown = prior.slice(0, 2).map((j) => `${j.taskId} ${j.status} "${clip(j.title, 50)}"${j.deliverables[0] ? ` (${j.deliverables[0].id}${j.deliverables[0].links[0] ? ` ${clip(j.deliverables[0].links[0], 60)}` : ''})` : ''}`);
    parts.push(`earlier: ${shown.join(', ')}${prior.length > 2 ? `; more: switchyard prior ${t.id}` : ''}`);
  }
  if (!parts.length) return '';
  const line = `[Known] ${parts.join('; ')}`;
  return line.length > maxChars ? `${line.slice(0, Math.max(9, maxChars) - 1)}…` : line;
}
