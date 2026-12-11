// Plain-text briefs: the CEO brief (what is routed to the founder) and a department brief.
import { org } from './rules.mjs';
import { ceoItems } from './store.mjs';

const day = () => new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';
const n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
const section = (title, rows, empty = 'none') => [title, ...(rows.length ? rows.map((r) => '  ' + r) : ['  ' + empty]), ''];

export function ceoBrief(snap) {
  const o = org(snap.roster);
  const c = snap.ceo ?? ceoItems(snap);
  const src = (x) => (x.source ? ` (source: ${x.source})` : '');
  const lines = [
    `Founder brief — ${day()}`,
    `Needs you: ${n(c.decisions.length, 'decision')}, ${n(c.blockers.length, 'blocker')}, ${n(c.reviews.length, 'review')}`,
    '',
    ...section('Decisions awaiting you', c.decisions.map((q) => `${q.id} [${q.severity}] ${q.title} — from ${o.who(q.requestedBy)}${src(q)}${q.recommendation ? `\n      recommends: ${q.recommendation}` : ''}`)),
    ...section('Blockers routed to you', c.blockers.map((b) => `${b.id} [${b.severity}] ${b.kind}: ${b.summary} — needs: ${b.needs} — from ${o.who(b.raisedBy)}${b.taskId ? ` on ${b.taskId}` : ''}`)),
    ...section('Reviews awaiting you', c.reviews.map((d) => `${d.id} "${d.title}" for ${d.taskId} by ${o.who(d.submittedBy)}`)),
    ...section('Company goals', c.goals.map((g) => `${g.id} ${g.title} [${g.status}] — ${g.objectives.length} objectives; tasks ${g.tasks.done}/${g.tasks.total} done, ${g.tasks.blocked} blocked, ${g.tasks.inReview} in review`)),
    ...section('Department pulse', c.pulse.map((p) => `${p.name.padEnd(17)} ${(p.statedHealth ?? p.health).padEnd(5)} ${p.report ? `report ${p.report.ts.slice(0, 10)}: ${p.report.text.split('\n')[0].slice(0, 90)}` : 'no report yet'}`)),
    ...section('Recently approved', c.recentlyApproved.map((d) => `${d.id} "${d.title}" (${d.taskId}) ${d.links.map((l) => l.target).join(', ')}`)),
    ...section('Directives', c.directives.slice(-5).map((x) => `${x.id} ${x.ts.slice(0, 10)} ${x.text.split('\n')[0]}`)),
  ];
  if (snap.corruptLines) lines.push(`Warning: ${snap.corruptLines} unreadable line(s) in the event log were skipped.`);
  return lines.join('\n').trimEnd();
}

export function deptBrief(snap, deptId) {
  const o = org(snap.roster);
  const d = o.depts.get(deptId);
  if (!d) return `Unknown department "${deptId}".`;
  const s = snap.byDepartment[deptId];
  const tasks = snap.tasks.filter((t) => t.department === deptId);
  const open = (x) => x.status === 'open' && x.department === deptId;
  const own = (t) => (t.ownerId ? '@' + t.ownerId : 'unassigned');
  return [
    `${d.name} brief — ${day()}`,
    `Executive: ${o.who(d.executive)} · health ${s.health} · ${s.agents} people, ${s.working} working`,
    `Mission: ${d.mission}`,
    '',
    ...section('Goals', snap.goals.filter((g) => g.departments.includes(deptId)).map((g) => `${g.id} ${g.title} [${g.status}]`)),
    `Tasks: ${['todo', 'in_progress', 'blocked', 'in_review', 'done'].map((k) => `${k} ${s.byStatus[k] ?? 0}`).join(' · ')} · unassigned ${s.unassigned}`,
    '',
    ...section('Unassigned queue', tasks.filter((t) => !t.ownerId && !['done', 'cancelled'].includes(t.status)).map((t) => `${t.id} ${t.priority} ${t.title}${t.request ? ` (request from ${t.request.fromDepartment})` : ''}`)),
    ...section('Blocked', tasks.filter((t) => t.status === 'blocked').map((t) => `${t.id} ${own(t)} ${t.title}`)),
    ...section('Open blockers', snap.blockers.filter(open).map((b) => `${b.id} [${b.severity}] ${b.summary} — with @${b.routedTo}`)),
    ...section('Decisions in flight', snap.decisions.filter(open).map((q) => `${q.id} [${q.severity}] ${q.title} — with @${q.routedTo}`)),
    ...section('Reviews pending', snap.deliverables.filter((x) => x.status === 'submitted' && tasks.some((t) => t.id === x.taskId)).map((x) => `${x.id} "${x.title}" (${x.taskId}) — reviewer @${x.reviewer}`)),
    ...section(`Latest in dept:${deptId}`, snap.messages.filter((m) => m.channel === `dept:${deptId}`).slice(-5).map((m) => `${m.ts.slice(0, 16)} @${m.actor}: ${m.text.split('\n')[0].slice(0, 100)}`)),
  ].join('\n').trimEnd();
}

/** The founder gets the CEO brief; everyone else gets their department's brief. */
export function brief(snap, actor, deptId) {
  if (deptId) return deptBrief(snap, deptId);
  if (actor === org(snap.roster).founder) return ceoBrief(snap);
  return deptBrief(snap, org(snap.roster).deptOf(actor));
}
