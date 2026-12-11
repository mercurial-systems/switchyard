/**
 * The work plan: how to deploy the workforce so nothing is started before what it depends on, the tasks that unblock
 * the most go first, and every slot the run limits allow is used. Pure and deterministic (the assistant reasons over
 * it; it never guesses the dependency order itself).
 *
 * planWork(snap) -> {
 *   caps: { total, perDept },              settings.maxConcurrentRuns / maxRunsPerDepartment
 *   ready[]:   open tasks workable right now, best first (unlocks most, then priority, then oldest)
 *   waiting[]: open tasks waiting on open dependencies ({ waitsOn })
 *   held[]:    open tasks held by something else (no owner, blocker, the founder owns it, run already queued/running, in review)
 *   cycles[]:  dependency loops (each a list of task ids) — none of them can ever start until one link is cut
 *   missing[]: dependencies naming a task that does not exist
 *   critical:  the longest chain of open tasks (ids, first to last): the floor on how long the whole set takes
 *   steps[]:   a simulated schedule under the run limits: { label, runs: [{ taskId, agentId, department }] }
 *   unowned[]: open tasks without an owner, with the least-loaded agents of their department as candidates
 *   load[]:    per department: agents, open tasks, live runs, queued runs
 * }
 */
import { founderOf } from './setup.mjs';

const PRI = { P0: 0, P1: 1, P2: 2, P3: 3 };
const OPEN = new Set(['todo', 'in_progress', 'changes_requested', 'blocked', 'in_review']);
const STEP_LABELS = ['Now', 'Next', 'Then', 'After that'];
export const stepLabel = (i) => STEP_LABELS[i] ?? `Later (+${i - STEP_LABELS.length + 1})`;

export function planWork(snap, { maxSteps = 200 } = {}) {
  const founder = founderOf(snap.roster);
  const tasks = snap.tasks.filter((t) => OPEN.has(t.status));
  const byId = new Map(snap.tasks.map((t) => [t.id, t]));
  const openIds = new Set(tasks.map((t) => t.id));
  const caps = { total: Math.max(1, snap.settings?.maxConcurrentRuns ?? 2), perDept: Math.max(1, snap.settings?.maxRunsPerDepartment ?? 1) };
  const agents = snap.roster.agents;
  const deptOf = new Map(agents.map((a) => [a.id, a.department]));

  // dependencies that still matter: the open ones; missing ones are reported
  const missing = [];
  const deps = new Map(tasks.map((t) => [t.id, (t.dependsOn ?? []).filter((d) => {
    if (!byId.has(d)) { missing.push({ taskId: t.id, dep: d }); return false; }
    return openIds.has(d);
  })]));
  const dependents = new Map(tasks.map((t) => [t.id, []]));
  for (const [id, ds] of deps) for (const d of ds) dependents.get(d)?.push(id);

  const cycles = findCycles(tasks.map((t) => t.id), deps);
  const inCycle = new Set(cycles.flat());

  // unlocks: how many open tasks transitively wait on this one
  const unlocks = new Map();
  const reach = (id, seen) => { for (const n of dependents.get(id) ?? []) if (!seen.has(n)) { seen.add(n); reach(n, seen); } return seen; };
  for (const t of tasks) unlocks.set(t.id, reach(t.id, new Set()).size);

  // longest chain (critical path) over the acyclic part
  const memo = new Map();
  const chain = (id, stack = new Set()) => {
    if (memo.has(id)) return memo.get(id);
    if (stack.has(id) || inCycle.has(id)) return [id];
    stack.add(id);
    let best = [];
    for (const d of deps.get(id) ?? []) { const c = chain(d, stack); if (c.length > best.length) best = c; }
    stack.delete(id);
    const r = [...best, id]; memo.set(id, r); return r;
  };
  let critical = [];
  for (const t of tasks) { const c = chain(t.id); if (c.length > critical.length) critical = c; }
  if (critical.length < 2) critical = [];

  const runFor = (id) => snap.runs.find((r) => r.taskId === id && (r.status === 'requested' || r.live));
  const blockerFor = (id) => snap.blockers.find((b) => b.taskId === id && b.status === 'open');
  const holdReason = (t) => {
    if (inCycle.has(t.id)) return 'in a dependency loop';
    if (!t.ownerId) return 'no owner';
    if (t.ownerId === founder) return 'you own it';
    const b = blockerFor(t.id); if (b) return `blocked by ${b.id}`;
    if (t.status === 'blocked') return 'marked blocked';
    if (t.status === 'in_review') return 'in review';
    const r = runFor(t.id); if (r) return r.live ? `running (${r.id})` : `queued (${r.id})`;
    return null;
  };
  const rank = (a, b) => (unlocks.get(b.id) - unlocks.get(a.id)) || ((PRI[a.priority] ?? 9) - (PRI[b.priority] ?? 9)) || String(a.createdAt).localeCompare(String(b.createdAt));
  const row = (t) => ({ taskId: t.id, title: t.title, department: t.department, ownerId: t.ownerId ?? null, priority: t.priority, unlocks: unlocks.get(t.id), repos: t.repos ?? [] });

  const ready = [], waiting = [], held = [];
  for (const t of [...tasks].sort(rank)) {
    const why = holdReason(t);
    const open = deps.get(t.id);
    if (why) held.push({ ...row(t), reason: why, waitsOn: open });
    else if (open.length) waiting.push({ ...row(t), waitsOn: open });
    else ready.push(row(t));
  }

  // simulated schedule: each step fills the free slots with the best tasks whose dependencies are done or finished
  // in an earlier step; one task per agent, one per repo, per-department and total caps.
  const liveRuns = snap.runs.filter((r) => r.live);
  const schedulable = tasks.filter((t) => !inCycle.has(t.id) && t.ownerId && t.ownerId !== founder && !blockerFor(t.id) && t.status !== 'blocked' && t.status !== 'in_review');
  const doneBy = new Set(snap.tasks.filter((t) => !OPEN.has(t.status)).map((t) => t.id));
  const pending = new Set(schedulable.map((t) => t.id));
  // a task already running counts as finishing in the first step
  for (const r of liveRuns) if (r.taskId && pending.has(r.taskId)) pending.delete(r.taskId);
  const finishedAfterFirst = new Set(liveRuns.map((r) => r.taskId).filter(Boolean));
  const steps = [];
  for (let i = 0; i < maxSteps && pending.size; i++) {
    const usedDept = new Map(), usedAgent = new Set(), usedRepo = new Set();
    let total = 0;
    if (i === 0) for (const r of liveRuns) { const d = deptOf.get(r.agentId); usedDept.set(d, (usedDept.get(d) ?? 0) + 1); usedAgent.add(r.agentId); total++; }
    // doneBy: closed tasks, tasks scheduled in an earlier step, and (from the second step) tasks running now
    const can = [...pending].map((id) => byId.get(id)).filter((t) => deps.get(t.id).every((d) => doneBy.has(d)));
    const runs = [];
    for (const t of can.sort(rank)) {
      if (total >= caps.total) break;
      const d = t.department;
      if ((usedDept.get(d) ?? 0) >= caps.perDept || usedAgent.has(t.ownerId) || (t.repos ?? []).some((r) => usedRepo.has(r))) continue;
      runs.push({ taskId: t.id, agentId: t.ownerId, department: d });
      usedDept.set(d, (usedDept.get(d) ?? 0) + 1); usedAgent.add(t.ownerId); (t.repos ?? []).forEach((r) => usedRepo.add(r)); total++;
    }
    if (!runs.length) break;
    for (const r of runs) pending.delete(r.taskId);
    steps.push({ label: stepLabel(i), runs });
    for (const r of runs) doneBy.add(r.taskId);
    for (const id of finishedAfterFirst) doneBy.add(id);
  }
  const unscheduled = [...pending];

  // owners for unowned tasks: least-loaded agents of the department (managers last)
  const loadOf = (id) => snap.tasks.filter((t) => t.ownerId === id && OPEN.has(t.status)).length;
  const unowned = tasks.filter((t) => !t.ownerId).map((t) => ({
    taskId: t.id, title: t.title, department: t.department,
    candidates: agents.filter((a) => a.department === t.department).map((a) => ({ id: a.id, name: a.name, level: a.level, load: loadOf(a.id) }))
      .sort((a, b) => a.load - b.load || (a.level === 'manager') - (b.level === 'manager')).slice(0, 3),
  }));

  const load = snap.roster.departments.map((d) => ({
    department: d.id, name: d.name,
    agents: agents.filter((a) => a.department === d.id).length,
    openTasks: tasks.filter((t) => t.department === d.id).length,
    live: liveRuns.filter((r) => deptOf.get(r.agentId) === d.id).length,
    queued: snap.runs.filter((r) => r.status === 'requested' && deptOf.get(r.agentId) === d.id).length,
  })).filter((x) => x.openTasks || x.live || x.queued);

  return { caps, ready, waiting, held, cycles, missing, critical, steps, unscheduled, unowned, load, stopped: Boolean(snap.settings?.autonomyPaused) };
}

/** Every dependency loop among `ids` (Tarjan's strongly connected components of size > 1, or a self-loop). */
export function findCycles(ids, deps) {
  let index = 0; const idx = new Map(), low = new Map(), on = new Set(), stack = [], out = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of deps.get(v) ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = []; let w;
      do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1 || (deps.get(v) ?? []).includes(v)) out.push(comp.reverse());
    }
  };
  for (const v of ids) if (!idx.has(v)) visit(v);
  return out;
}

/** Would setting `taskId`'s dependencies to `dependsOn` create a loop? Returns the loop (ids) or null. */
export function wouldLoop(snap, taskId, dependsOn) {
  const deps = new Map(snap.tasks.map((t) => [t.id, t.id === taskId ? dependsOn : (t.dependsOn ?? [])]));
  return findCycles([...deps.keys()], deps).find((c) => c.includes(taskId)) ?? null;
}

/** The plan as plain text for the assistant's briefing and `switchyard plan`. */
export function planText(p, nameOf = (id) => id, { limit = 25 } = {}) {
  const L = [];
  const t = (r) => `${r.taskId} ${r.priority ?? ''} ${r.department}${r.ownerId ? ` · ${nameOf(r.ownerId)}` : ''}${r.unlocks ? ` · unlocks ${r.unlocks}` : ''}${r.repos?.length ? ` · repos ${r.repos.join(',')}` : ''} — ${r.title}`;
  L.push(`Run limits: ${p.caps.total} at once, ${p.caps.perDept} per department${p.stopped ? ' · STOP is on (nothing starts until the founder presses Resume)' : ''}`);
  L.push('', `Ready now (${p.ready.length}), best first:`, ...p.ready.slice(0, limit).map((r) => `  ${t(r)}`), ...(p.ready.length > limit ? [`  … ${p.ready.length - limit} more`] : []));
  if (p.steps.length) {
    const shown = p.steps.slice(0, 8);
    L.push('', `Schedule under the run limits: ${p.steps.length} rounds of runs for ${p.steps.reduce((n, s) => n + s.runs.length, 0)} tasks${p.unscheduled.length ? ` (${p.unscheduled.length} can't be scheduled: held or waiting on held work)` : ''}:`);
    for (const s of shown) L.push(`  ${s.label}: ${s.runs.map((r) => `${r.taskId} (${r.agentId})`).join(', ')}`);
    if (p.steps.length > shown.length) L.push(`  … ${p.steps.length - shown.length} more rounds`);
  }
  if (p.critical.length) L.push('', `Longest dependency chain (${p.critical.length}): ${p.critical.join(' → ')}`);
  if (p.waiting.length) L.push('', `Waiting on dependencies (${p.waiting.length}):`, ...p.waiting.slice(0, limit).map((r) => `  ${r.taskId} waits on ${r.waitsOn.join(', ')} — ${r.title}`));
  if (p.held.length) L.push('', `Held (${p.held.length}):`, ...p.held.slice(0, limit).map((r) => `  ${r.taskId} ${r.reason}${r.waitsOn?.length ? `; also waits on ${r.waitsOn.join(', ')}` : ''} — ${r.title}`));
  if (p.unowned.length) L.push('', `No owner (${p.unowned.length}):`, ...p.unowned.slice(0, limit).map((u) => `  ${u.taskId} ${u.department} — ${u.title}; least loaded: ${u.candidates.map((c) => `${c.id} (${c.load})`).join(', ') || 'nobody in the department'}`));
  if (p.cycles.length) L.push('', 'Dependency loops (cut one link each):', ...p.cycles.map((c) => `  ${c.join(' → ')} → ${c[0]}`));
  if (p.missing.length) L.push('', 'Dependencies on tasks that do not exist:', ...p.missing.map((m) => `  ${m.taskId} → ${m.dep}`));
  return L.join('\n');
}
