// Switchyard rules. validate(snapshot, event) returns the event with its data
// normalised (defaults filled, routing stamped) or throws SwitchyardRuleError with a plain reason.
// Node built-ins only; shared by the CLI and Electron main.
import { NOT_REVIEW, REVIEW, reviewCategory, reviewOf } from './review.mjs';
import { FOUNDER_VIA, STOPPED, SYSTEM_VIA, activeQueue, eligibleTasks, hardLineHit, isAutonomousDept, staleReason, whyNotWorkable } from './queue.mjs';
import { modelSettingProblem, isFable } from './modelPolicy.mjs';
import { wouldLoop } from './plan.mjs';
import { founderOf } from './setup.mjs';
import { lessonRules } from './lessons.mjs';
import { roundRules } from './rounds.mjs';
import { memoryReviewRules } from './memoryReview.mjs';

export class SwitchyardRuleError extends Error {
  constructor(message) { super(message); this.name = 'SwitchyardRuleError'; }
}
const fail = (msg) => { throw new SwitchyardRuleError(msg); };

export const ENUMS = {
  goalLevel: ['company', 'department', 'project'],
  goalStatus: ['active', 'achieved', 'dropped'],
  taskStatus: ['todo', 'in_progress', 'blocked', 'in_review', 'done', 'cancelled'],
  priority: ['P0', 'P1', 'P2', 'P3'],
  severity: ['S1', 'S2', 'S3', 'S4'],
  blockerKind: ['resource', 'access', 'dependency', 'decision', 'technical', 'other'],
  agentState: ['idle', 'working', 'blocked', 'off'],
  verdict: ['approved', 'changes_requested'],
  messageKind: ['message', 'report', 'directive'],
  runtime: ['harness', 'claude-cli'],
  provider: ['claude', 'codex'],
  runVia: [...FOUNDER_VIA, ...SYSTEM_VIA],
  authority: ['supervised', 'autonomous'],
  hardLine: REVIEW,   // the review categories (core/review.mjs); the older names funds/secrets still map in
  autonomyActionKind: ['code', 'merge', 'deploy', 'server', 'grant', 'decision'],
};

// Event types that create an entity, and the id prefix of that entity.
export const ID_PREFIX = {
  'lesson.recorded': 'L',
  'goal.created': 'G', 'task.created': 'T', 'message.posted': 'M', 'deliverable.submitted': 'D',
  'decision.requested': 'Q', 'blocker.raised': 'B', 'run.requested': 'R', 'run.started': 'R',
  'directive.issued': 'X', 'queue.started': 'W',
};

// What the Switchyard itself ("system": seeding and the runtime) may write. It never decides, reviews,
// grants access or issues directives.
const SYSTEM_OK = new Set(['task.status', 'goal.created', 'task.created', 'message.posted', 'run.requested', 'run.started',
  'run.finished', 'run.cancelled', 'agent.state', 'decision.requested', 'blocker.raised', 'blocker.resolved', 'autonomy.action',
  'lesson.recorded', 'lesson.repeated', 'lesson.merged', 'lesson.rewritten', 'lesson.retired', 'memory.reviewed']);

const TERMINAL = ['done', 'cancelled'];

// ---------- org chart helpers ----------

/** The founder's id in this company's record: roster.ceo.id, else FOUNDER_ID (core/setup.mjs). */
export { founderOf };

const cache = new WeakMap();
export function org(roster) {
  let o = cache.get(roster);
  if (o) return o;
  const founder = founderOf(roster);
  const agents = new Map(roster.agents.map((a) => [a.id, a]));
  const depts = new Map(roster.departments.map((d) => [d.id, d]));
  const up = (id) => (id === founder ? null : agents.get(id)?.reportsTo ?? null);
  const chain = (id) => { const out = []; for (let x = up(id); x && out.length < 16; x = up(x)) out.push(x); return out; };
  o = {
    roster, founder, agents, depts, up, chain,
    deptOf: (id) => agents.get(id)?.department ?? null,
    execOf: (deptId) => depts.get(deptId)?.executive ?? null,
    levelOf: (id) => (id === founder ? 'ceo' : agents.get(id)?.level ?? null),
    reportsOf: (id) => roster.agents.filter((a) => a.reportsTo === id),
    name: (id) => (id === founder ? roster.ceo?.name ?? 'The founder' : id === 'system' ? 'Switchyard' : agents.get(id)?.name ?? id),
    who: (id) => (id == null ? 'nobody' : id === 'system' ? 'the Switchyard' : `${o.name(id)} (@${id})`),
  };
  cache.set(roster, o);
  return o;
}

/** reportsTo of an agent; null for the founder (the top) and unknown ids. */
export const up = (roster, id) => org(roster).up(id);
/** Where a decision, blocker or review raised by `actor` goes first: the actor's reportsTo (the founder at the top). */
export const routedTo = (roster, actor) => org(roster).up(actor) ?? founderOf(roster);
/** Where an item held by `holder` goes when escalated; null when it is already with the founder. */
export const escalate = (roster, holder) => org(roster).up(holder);

/** Owner, the owner's manager chain, or the founder; an unassigned task belongs to its department executive. */
export function canManage(roster, actor, task) {
  const o = org(roster);
  if (actor === o.founder) return true;
  if (task.ownerId) return actor === task.ownerId || o.chain(task.ownerId).includes(actor);
  return o.execOf(task.department) === actor;
}

/** The founder anywhere; executive within own department; manager to self or own employees. */
export function canAssign(roster, actor, department, ownerId) {
  const o = org(roster);
  if (actor === o.founder || actor === 'system') return true;
  const a = o.agents.get(actor);
  if (!a || a.department !== department) return false;
  if (a.level === 'executive') return true;
  return a.level === 'manager' && (ownerId === actor || o.up(ownerId) === actor);
}

// ---------- validation ----------

const str = (v) => typeof v === 'string' && v.trim() !== '';
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const need = (d, k, what = k) => (str(d[k]) ? d[k].trim() : fail(`${what} is required`));
const provider = (v) => (typeof v === 'string' && /^[a-z][a-z0-9_]{1,30}$/.test(v) ? v : fail(`a provider is claude, codex, or a model source turned on in Models (got "${v ?? ''}")`));
const oneOf = (v, xs, what) => (xs.includes(v) ? v : fail(`${what} must be one of ${xs.join(', ')} (got "${v ?? ''}")`));
/** A repo a task changes: a folder name directly under the company code root (core/workdir.mjs). */
export const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** One settings.autonomyNetwork entry: a host (github.com), a *.suffix (never a bare *), an IPv4 or [IPv6] literal,
 * each optionally :port (a raw TCP port, core/harness.mjs autonomyNetworkPolicy). */
const NET_ENTRY = /^(?:(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::([1-9]\d{0,4}))?$/i;
const netEntryOk = (x) => { if (x === '*') return true; const m = typeof x === 'string' && x.length <= 255 ? NET_ENTRY.exec(x) : null; return Boolean(m) && (!m[1] || Number(m[1]) <= 65535); };
const repoList = (v) => {
  const xs = [...new Set(list(v).map((x) => String(x ?? '').trim()).filter(Boolean))];
  for (const x of xs) if (!REPO_RE.test(x)) fail(`"${x}" is not a repo name: name the folder under the company code root (e.g. web-app), no path`);
  if (xs.length > 8) fail('a task names at most 8 repos');
  return xs;
};
const notStopped = (c, what) => { if (c.snap.settings?.autonomyPaused) fail(`${STOPPED} (${what})`); };

export function validate(snap, ev) {
  const roster = snap.roster;
  const o = org(roster);
  const { actor, type } = ev;
  if (!(actor === o.founder || actor === 'system' || o.agents.has(actor))) {
    fail(`unknown actor "${actor ?? ''}": must be ${o.founder} (the founder), system, or a roster agent id`);
  }
  const rule = RULES[type] ?? fail(`unknown event type "${type ?? ''}"`);
  if (actor === 'system' && !SYSTEM_OK.has(type) && !(type === 'queue.started' && snap.settings?.allHands)) {
    fail(`the Switchyard (system) may not write ${type}: it never decides, reviews, assigns, grants access or issues directives`);
  }
  const ent = (kind, id, label) => (str(id) && snap.byId[kind].get(id)) || fail(`${label} ${id ?? '(missing id)'} not found`);
  const c = {
    snap, roster, o, actor, d: ev.data ?? {}, ent,
    isFounder: actor === o.founder, isSys: actor === 'system', isAgent: o.agents.has(actor),
    dept: (id) => (o.depts.has(id) ? id : fail(`unknown department "${id ?? ''}" (ids: ${[...o.depts.keys()].join(', ')})`)),
    person: (id) => (id === o.founder || o.agents.has(id) ? id : fail(`unknown agent "${id ?? ''}"`)),
    agent: (id) => (o.agents.has(id) ? id : fail(`unknown agent "${id ?? ''}" (the founder has no agent state, runs or grants)`)),
    onlyFounder: (what) => { if (actor !== o.founder) fail(`only the founder may ${what}`); },
  };
  if (ID_PREFIX[type] && c.d.id != null) {
    const p = ID_PREFIX[type];
    if (!new RegExp(`^${p}-[0-9A-Z]{6}$`).test(c.d.id)) fail(`bad ${type} id "${c.d.id}" (want ${p}-XXXXXX)`);
  }
  return { ...ev, data: rule(c) };
}

function checkAssign(c, department, ownerId) {
  const { o, actor } = c;
  c.person(ownerId);
  if (ownerId === o.founder) { if (!c.isFounder) fail('only the founder assigns work to the founder'); return; }
  if (o.deptOf(ownerId) !== department) {
    fail(`${o.who(ownerId)} is in ${o.deptOf(ownerId)}, not ${department}; hand the task off first (switchyard task handoff)`);
  }
  if (!canAssign(c.roster, actor, department, ownerId)) {
    fail(`${o.who(actor)} may not assign this to ${o.who(ownerId)}: the founder assigns anywhere, an executive within their own department, a manager to themselves or their own employees`);
  }
}

function checkManage(c, t) {
  if (canManage(c.roster, c.actor, t)) return;
  const by = t.ownerId ? `the owner ${c.o.who(t.ownerId)}, their manager chain` : `the ${t.department} executive ${c.o.who(c.o.execOf(t.department))}`;
  fail(`only ${by} or the founder may change ${t.id}`);
}

function checkOpenTask(c, t) {
  if (TERMINAL.includes(t.status) && !c.isFounder) fail(`${t.id} is ${t.status}; only the founder reopens it`);
}

function checkRefs(c, refs) {
  const kinds = { taskId: 'tasks', goalId: 'goals', deliverableId: 'deliverables', decisionId: 'decisions', blockerId: 'blockers' };
  const out = {};
  for (const [k, v] of Object.entries(refs ?? {})) {
    if (v == null || v === '') continue;
    if (!kinds[k]) fail(`unknown ref "${k}" (use ${Object.keys(kinds).join(', ')})`);
    c.ent(kinds[k], v, k.replace('Id', ''));
    out[k] = v;
  }
  return out;
}

/** A review category from the record's hardLine field (or null): payments, personal, keys, authority (older names mapped). */
function reviewField(v) {
  if (v == null || v === '') return null;
  return reviewCategory(v) ?? fail(`--review is one of ${REVIEW.join(', ')} (${NOT_REVIEW.split('.')[0]})`);
}

// Decisions and blockers: an agent's item goes to its reportsTo; the Switchyard names routedTo and source.
function route(c) {
  const { d, o, actor } = c;
  if (c.isSys) {
    if (!str(d.routedTo)) fail('a system decision or blocker names data.routedTo');
    c.person(d.routedTo);
    if (!str(d.source)) fail('a system decision or blocker names data.source (where it came from)');
    return d.routedTo;
  }
  // A hard line stays with the founder even in an autonomous department (funds, destructive, secrets, who-can-access). Otherwise an
  // autonomous department's items go straight to its executive, who decides them in a 'decide' or 'unblock' run; in a
  // department the founder leads, items keep reportsTo and its managers decide within scope.
  const dept = o.deptOf(actor), exec = o.execOf(dept);
  const toExec = exec && exec !== o.founder && exec !== actor && o.agents.has(exec) && isAutonomousDept(c.snap.settings, dept);
  const target = hardLineHit(c.snap.settings, d) ? o.founder : toExec ? exec : routedTo(c.roster, actor);
  // An agent who reports to the founder decides its own calls: only a review category reaches the founder.
  if (target === o.founder && c.isAgent && !hardLineHit(c.snap.settings, d)) fail(`you report to the founder, so this is yours to decide. ${NOT_REVIEW}`);
  if (d.routedTo != null && d.routedTo !== target) {
    fail(`this goes to ${o.who(target)} first; nobody skips a level, the holder escalates it`);
  }
  return target;
}

// run.requested with a via: Start work (the founder), a queue run (the founder, its batch), or a run the Switchyard chains (review, rework,
// resume). The agent must be the owner (the reviewer for a review), the task workable, and no other run queued or live.
function workRun(c, agentId) {
  const { d, o } = c;
  const via = oneOf(d.via, ENUMS.runVia, 'via');
  const allHandsQueue = via === 'queue' && c.isSys && c.snap.settings?.allHands;
  if (!allHandsQueue && (SYSTEM_VIA.includes(via) ? !c.isSys : !c.isFounder)) fail(SYSTEM_VIA.includes(via) ? `${via} runs are chained by the Switchyard itself` : `only the founder starts ${via} runs`);
  if (FOUNDER_VIA.includes(via)) notStopped(c, 'Start work');
  const t = c.ent('tasks', d.taskId, 'task');
  if (TERMINAL.includes(t.status)) fail(`${t.id} is ${t.status}`);
  if (c.snap.runs.some((r) => r.taskId === t.id && (r.status === 'requested' || r.live))) fail(`a run is already queued or running for ${t.id}`);
  let deliverableId = null;
  if (via === 'review') {
    const dl = c.ent('deliverables', d.deliverableId, 'deliverable');
    if (dl.taskId !== t.id || dl.status !== 'submitted') fail(`${dl.id} is not awaiting review on ${t.id}`);
    if (dl.reviewer !== agentId) fail(`${dl.id} is reviewed by ${o.who(dl.reviewer)}, not ${o.who(agentId)}`);
    deliverableId = dl.id;
  } else {
    if (t.ownerId !== agentId) fail(`${o.who(agentId)} does not own ${t.id} (${t.ownerId ? `${o.who(t.ownerId)} does` : 'nobody does'})`);
    if (FOUNDER_VIA.includes(via)) { const why = whyNotWorkable(c.snap, t); if (why) fail(`cannot start work: ${why}`); }
    else if (t.status === 'blocked' || t.status === 'in_review') fail(`${t.id} is ${t.status.replace('_', ' ')}`);
  }
  let batchId = null;
  if (d.batchId != null) {
    const q = c.ent('queues', d.batchId, 'queue');
    if (q.status === 'stopped') fail(`queue ${q.id} is stopped`);
    if (!q.taskIds.includes(t.id)) fail(`${t.id} is not in queue ${q.id}`);
    batchId = q.id;
  } else if (via !== 'start-work') fail(`a ${via} run names its queue (batchId)`);
  return { taskId: t.id, via, batchId, ...(deliverableId ? { deliverableId } : {}) };
}

// An automatic executive run (actor system, autonomous department): decide an open decision ('decide') or clear an open
// blocker ('unblock') routed to that executive. No task-workable checks; one run at a time per item.
function decideRun(c, agentId) {
  const { d, o } = c;
  if (!c.isSys) fail(`${d.via} runs are chained by the Switchyard itself`);
  if (d.via === 'decide') {
    const q = c.ent('decisions', d.decisionId, 'decision');
    if (q.status !== 'open') fail(`${q.id} is ${q.status}`);
    if (q.routedTo !== agentId) fail(`${q.id} is with ${o.who(q.routedTo)}, not ${o.who(agentId)}`);
    if (c.snap.runs.some((r) => r.decisionId === q.id && (r.status === 'requested' || r.live))) fail(`a run is already deciding ${q.id}`);
    return { via: 'decide', decisionId: q.id, taskId: d.taskId ?? null };
  }
  const b = c.ent('blockers', d.blockerId, 'blocker');
  if (b.status !== 'open') fail(`${b.id} is ${b.status}`);
  if (b.routedTo !== agentId) fail(`${b.id} is with ${o.who(b.routedTo)}, not ${o.who(agentId)}`);
  if (c.snap.runs.some((r) => r.blockerId === b.id && (r.status === 'requested' || r.live))) fail(`a run is already clearing ${b.id}`);
  return { via: 'unblock', blockerId: b.id, taskId: d.taskId ?? null };
}

function queueMove(c, from, verb) {
  c.onlyFounder(`${verb} a work queue`);
  const q = c.ent('queues', c.d.id, 'queue');
  if (!from.includes(q.status)) fail(`queue ${q.id} is ${q.status}; it cannot ${verb}`);
  return { id: q.id, note: c.d.note ?? '' };
}

function checkHolder(c, item, label) {
  if (item.status !== 'open') fail(`${item.id} is already ${item.status}`);
  if (!c.isFounder && c.actor !== item.routedTo) fail(`${item.id} is with ${c.o.who(item.routedTo)}; only they (or the founder) may ${label} it`);
}

function escalation(c, kind) {
  const item = c.ent(kind, c.d.id, kind === 'decisions' ? 'decision' : 'blocker');
  checkHolder(c, item, 'escalate');
  const to = escalate(c.roster, item.routedTo) ?? fail(`${item.id} is already with the founder; there is no level above`);
  // Only a review item reaches the founder; everything else is decided by the agents (the top agent decides).
  if (to === c.o.founder && c.isAgent && !reviewOf(item)) fail(`${item.id} is yours to decide: ${NOT_REVIEW}`);
  return { id: item.id, note: c.d.note ?? '', from: item.routedTo, to };
}

const RULES = {
  'goal.created'(c) {
    const { d, o, actor } = c;
    const title = need(d, 'title'), outcome = need(d, 'outcome');
    const level = oneOf(d.level, ENUMS.goalLevel, 'level');
    let departments = list(d.departments).map(c.dept);
    if (level === 'company') {
      if (!c.isFounder) fail('only the founder sets company goals; propose one as a decision request');
    } else if (c.isAgent) {
      if (o.levelOf(actor) !== 'executive') fail(`only an executive (or the founder) sets ${level} goals; propose it to ${o.who(routedTo(c.roster, actor))}`);
      const own = o.deptOf(actor);
      if (!departments.length) departments = [own];
      if (departments.some((x) => x !== own)) fail(`an executive sets goals for their own department (${own}) only`);
    } else if (!departments.length) fail(`a ${level} goal names its department (departments)`);
    if (d.parentId != null) c.ent('goals', d.parentId, 'parent goal');
    const ownerId = c.person(d.ownerId ?? (c.isSys ? o.execOf(departments[0]) ?? o.founder : actor));
    return { ...d, title, outcome, level, departments, parentId: d.parentId ?? null, ownerId, successCriteria: list(d.successCriteria).filter(str) };
  },

  'goal.updated'(c) {
    const { d, o, actor } = c;
    const g = c.ent('goals', d.id, 'goal');
    if (d.status != null) oneOf(d.status, ENUMS.goalStatus, 'status');
    if (d.status == null && !str(d.note)) fail('give a status or a note');
    const execOk = g.level !== 'company' && g.departments.some((x) => o.execOf(x) === actor);
    if (!(c.isFounder || actor === g.ownerId || execOk)) fail(`only the goal owner ${o.who(g.ownerId)}, its department executive, or the founder may update ${g.id}`);
    return { id: g.id, status: d.status ?? null, note: d.note ?? '' };
  },

  'task.created'(c) {
    const { d, o, actor } = c;
    const title = need(d, 'title'), outcome = need(d, 'outcome');
    const doneCriteria = list(d.doneCriteria).filter(str);
    if (!doneCriteria.length) fail('a task needs at least one done criterion (--done "...")');
    const own = o.deptOf(actor);
    const department = c.dept(d.department ?? own ?? fail('say which department the task belongs to (--dept)'));
    const collaborators = [...new Set(list(d.collaborators))].map(c.dept);
    const priority = oneOf(d.priority ?? 'P2', ENUMS.priority, 'priority');
    const dependsOn = list(d.dependsOn);
    dependsOn.forEach((t) => c.ent('tasks', t, 'dependency'));
    if (d.goalId != null) c.ent('goals', d.goalId, 'goal');
    let request = null;
    if (c.isAgent && department !== own) {
      const name = o.depts.get(department).name;
      if (!collaborators.includes(own)) fail(`you can only create tasks in your own department (${own}). To ask ${name} for work, create it there with --with ${own}: it lands unassigned in its executive's queue`);
      if (d.ownerId) fail(`a cross-department request lands unassigned; ${o.who(o.execOf(department))}, the ${name} executive, assigns it`);
      request = { fromDepartment: own, by: actor };
    }
    if (d.ownerId) checkAssign(c, department, d.ownerId);
    return { ...d, title, outcome, doneCriteria, department, collaborators, priority, dependsOn, goalId: d.goalId ?? null, ownerId: d.ownerId ?? null, request, repos: repoList(d.repos) };
  },

  // The repos a task changes (replaces the list; [] clears it). Its code runs take turns in each repo's shared folder.
  'task.repos'(c) {
    const t = c.ent('tasks', c.d.id, 'task');
    checkManage(c, t);
    checkOpenTask(c, t);
    return { id: t.id, repos: repoList(c.d.repos) };
  },
  // The plan for a task: what it waits on and how urgent it is (the founder, or whoever manages the task). A dependency must
  // exist, be another task, and never close a loop (core/plan.mjs wouldLoop).
  'task.planned'(c) {
    const t = c.ent('tasks', c.d.id, 'task');
    checkManage(c, t);
    checkOpenTask(c, t);
    const out = { id: t.id };
    if (c.d.dependsOn != null) {
      const ds = [...new Set(list(c.d.dependsOn))];
      if (ds.length > 20) fail('a task waits on at most 20 tasks');
      for (const d of ds) { if (d === t.id) fail(`${t.id} cannot wait on itself`); c.ent('tasks', d, 'dependency'); }
      const loop = wouldLoop(c.snap, t.id, ds);
      if (loop) fail(`that would make a dependency loop: ${[...loop, loop[0]].join(' → ')}`);
      out.dependsOn = ds;
    }
    if (c.d.priority != null) out.priority = oneOf(c.d.priority, ENUMS.priority, 'priority');
    if (out.dependsOn == null && out.priority == null) fail('task.planned sets dependsOn and/or priority');
    if (c.d.note != null) out.note = String(c.d.note).slice(0, 500);
    return out;
  },

  'task.assigned'(c) {
    const t = c.ent('tasks', c.d.id, 'task');
    checkOpenTask(c, t);
    checkAssign(c, t.department, need(c.d, 'ownerId', 'owner'));
    return { id: t.id, ownerId: c.d.ownerId.trim() };
  },

  'task.status'(c) {
    const { d } = c;
    const t = c.ent('tasks', d.id, 'task');
    const status = oneOf(d.status, ENUMS.taskStatus, 'status');
    // The Switchyard puts a task marked blocked, with nothing in review, back into production (no blockers in the loop).
    if (c.isSys) {
      if (!(t.status === 'blocked' && status === 'in_progress')) fail('the Switchyard only puts a task with nothing in review back to in progress');
      if (c.snap.blockers.some((b) => b.taskId === t.id && b.status === 'open')) fail(`${t.id} has an open review item`);
      return { id: t.id, status, note: d.note ?? '' };
    }
    checkManage(c, t);
    checkOpenTask(c, t);
    if (status === 'blocked' && !c.isFounder) fail(`there are no blockers: clear what is in your way yourself. A task goes to review only through \`switchyard review request --task ${t.id} --review <payments|personal|keys|authority>\``);
    if (status === 'in_review') fail(`a task goes to review when you submit a deliverable: switchyard deliver ${t.id} --title ... --summary ... --link ...`);
    if (status === 'done') {
      if (!c.isFounder) fail(`${t.id} is done only when its deliverable is approved (switchyard deliver, then review); only the founder closes a task directly`);
      if (!str(d.note)) fail('the founder closes a task directly with a note (--note "why")');
    }
    return { id: t.id, status, note: d.note ?? '' };
  },

  'task.handoff'(c) {
    const { d, o } = c;
    const t = c.ent('tasks', d.id, 'task');
    checkManage(c, t);
    checkOpenTask(c, t);
    const to = c.dept(d.toDepartment);
    if (to === t.department) fail('that is the same department: use switchyard task assign');
    const note = need(d, 'note', 'a handoff note (--note)');
    if (d.toOwnerId != null) {
      c.person(d.toOwnerId);
      if (o.deptOf(d.toOwnerId) !== to) fail(`${o.who(d.toOwnerId)} is not in ${to}`);
    }
    return { id: t.id, toDepartment: to, toOwnerId: d.toOwnerId ?? null, note, fromDepartment: t.department, fromOwnerId: t.ownerId ?? null };
  },

  'message.posted'(c) {
    const { d, o, actor } = c;
    const text = need(d, 'text');
    const channel = need(d, 'channel');
    const refs = { ...(d.refs ?? {}) };
    if (['townhall', 'hub', 'review'].includes(channel)) { /* shared spaces */ } else if (channel.startsWith('dept:')) c.dept(channel.slice(5));
    else if (channel.startsWith('task:')) { c.ent('tasks', channel.slice(5), 'task'); refs.taskId ??= channel.slice(5); }
    else fail(`unknown channel "${channel}": use townhall, hub, review, dept:<dept id> or task:<task id>`);
    const kind = oneOf(d.kind ?? 'message', ENUMS.messageKind, 'kind');
    if (kind === 'report' && !(c.isFounder || (c.isAgent && o.up(actor) === o.founder))) {
      fail('reports to the founder come from executives and people who report to the founder directly; post to your department and your executive reports');
    }
    if (kind === 'directive' && !c.isFounder) fail('only the founder issues directives');
    return { ...d, text, channel, refs: checkRefs(c, refs), kind };
  },

  'deliverable.submitted'(c) {
    const { d } = c;
    const t = c.ent('tasks', d.taskId, 'task');
    if (TERMINAL.includes(t.status)) fail(`${t.id} is ${t.status}`);
    checkManage(c, t);
    const title = need(d, 'title'), summary = need(d, 'summary');
    const links = list(d.links).map((l) => (typeof l === 'string' ? { target: l } : l ?? {})).filter((l) => str(l.target))
      .map((l) => ({ label: str(l.label) ? l.label : l.target, target: l.target }));
    if (!links.length) fail('a deliverable links its concrete output (--link <path|url>): files, commits, docs pages or check results');
    return { ...d, taskId: t.id, title, summary, links, checks: list(d.checks).filter(str), reviewer: routedTo(c.roster, c.actor) };
  },

  'deliverable.reviewed'(c) {
    const { d, o } = c;
    const dl = c.ent('deliverables', d.id, 'deliverable');
    if (dl.status === 'superseded') fail(`${dl.id} was superseded by ${dl.supersededBy}: review that one`);
    if (dl.status !== 'submitted') fail(`${dl.id} was already reviewed (${dl.status})`);
    if (!c.isFounder && c.actor !== dl.reviewer) fail(`only the reviewer ${o.who(dl.reviewer)} (or the founder) reviews ${dl.id}`);
    const verdict = oneOf(d.verdict, ENUMS.verdict, 'verdict');
    if (verdict === 'changes_requested' && !str(d.note)) fail('say what has to change (--note "...")');
    return { id: dl.id, verdict, note: d.note ?? '', taskId: dl.taskId };
  },

  'decision.requested'(c) {
    const { d, o, actor } = c;
    const title = need(d, 'title'), context = need(d, 'context');
    if (context.split('\n').length > 5) fail('keep the context to five lines or fewer');
    const options = list(d.options).filter(str);
    if (options.length < 2) fail('give at least two options (--option "..." --option "..."; "do nothing" can be one)');
    const severity = oneOf(d.severity ?? 'S3', ENUMS.severity, 'severity');
    const refs = checkRefs(c, d.refs);
    const hardLine = reviewField(d.hardLine);
    const department = d.department ?? (refs.taskId && c.snap.byId.tasks.get(refs.taskId).department) ?? o.deptOf(actor);
    return { ...d, title, context, options, severity, refs, hardLine, routedTo: route(c), department: department ?? null };
  },
  'decision.escalated': (c) => escalation(c, 'decisions'),
  'decision.made'(c) {
    const q = c.ent('decisions', c.d.id, 'decision');
    checkHolder(c, q, 'decide');
    return { id: q.id, choice: need(c.d, 'choice', 'choice (--choice)'), rationale: c.d.rationale ?? '' };
  },

  // A review item (shown as "Review" everywhere; recorded under the old blocker event names). An agent sends only the four
  // review categories to the founder (core/review.mjs); anything else it clears itself, so the record refuses it.
  'blocker.raised'(c) {
    const { d, o, actor } = c;
    const review = reviewField(d.hardLine);
    if (c.isAgent && !review) fail(NOT_REVIEW);
    const kind = oneOf(d.kind ?? (review === 'keys' || review === 'authority' ? 'access' : 'decision'), ENUMS.blockerKind, 'kind');
    const summary = need(d, 'summary', 'summary (--summary)'), needs = need(d, 'needs', 'what you need (--needs)');
    const severity = oneOf(d.severity ?? 'S3', ENUMS.severity, 'severity');
    let t = null;
    if (d.taskId != null) {
      t = c.ent('tasks', d.taskId, 'task');
      if (TERMINAL.includes(t.status)) fail(`${t.id} is ${t.status}`);
      if (c.isAgent && !canManage(c.roster, actor, t) && o.deptOf(actor) !== t.department) fail(`${t.id} belongs to ${t.department}; raise blockers on your own work`);
    }
    return { ...d, kind, summary, needs, severity, hardLine: review, taskId: t?.id ?? null, routedTo: route(c), department: d.department ?? t?.department ?? o.deptOf(actor) ?? null };
  },
  'blocker.escalated': (c) => escalation(c, 'blockers'),
  'blocker.resolved'(c) {
    const b = c.ent('blockers', c.d.id, 'blocker');
    // The Switchyard hands an item that is not a review item back to its owner (no blockers in the work loop); a review
    // item only the founder approves. Otherwise the current holder (or the founder) resolves it, as before.
    if (c.isSys) {
      if (b.status !== 'open') fail(`${b.id} is already ${b.status}`);
      if (reviewOf(b)) fail('a review item stays with the founder until the founder approves it');
    } else checkHolder(c, b, 'resolve');
    return { id: b.id, resolution: need(c.d, 'resolution', 'resolution (--note)') };
  },

  'directive.issued'(c) {
    c.onlyFounder('issue directives');
    return { ...c.d, text: need(c.d, 'text'), departments: list(c.d.departments).map(c.dept) };
  },

  // Atlas (src/atlas): an agent or the founder points at part of the Atlas board: a department, a tool or any
  // other chip, named loosely; the app resolves the name. At most 20 steps; no state is folded
  // from it: the app plays new commands in order and the agent cursors follow them.
  'atlas.command'(c) {
    const { d } = c;
    if (!(c.isFounder || c.isAgent)) fail('only agents and the founder drive Atlas');
    const steps = Array.isArray(d.steps) ? d.steps : fail('steps is required: a list of map steps');
    if (!steps.length || steps.length > 20) fail('Atlas takes 1 to 20 steps per command');
    const node = (v) => (typeof v === 'string' && /^[A-Za-z0-9:@._/<>+ -]{1,120}$/.test(v.trim()) ? v.trim() : fail('a node is the name of something on the board (1 to 120 characters)'));
    const nodes = (a) => (Array.isArray(a) && a.length && a.length <= 60 ? a.map(node) : fail('nodes must list 1 to 60 names'));
    const text = (v, k) => (typeof v === 'string' && v.trim() && v.length <= 80 ? v.trim() : fail(`${k} must be 1 to 80 characters`));
    const opt = (v, f) => (v == null ? undefined : f(v));
    const out = steps.map((st) => {
      switch (st?.type) {
        case 'focus': return { type: 'focus', node: node(st.node), label: opt(st.label, (v) => text(v, 'label')) };
        case 'highlight': return { type: 'highlight', nodes: nodes(st.nodes), label: opt(st.label, (v) => text(v, 'label')) };
        case 'pulse': return { type: 'pulse', nodes: nodes(st.nodes) };
        case 'label': return { type: 'label', node: node(st.node), text: text(st.text, 'text') };
        case 'overview': return { type: 'overview' };
        case 'clear': return { type: 'clear' };
        default: return fail(`unknown Atlas step "${st?.type}": focus, highlight, pulse, label, overview or clear`);
      }
    });
    return { steps: JSON.parse(JSON.stringify(out)), note: opt(d.note, (v) => text(v, 'note')) ?? '' };
  },

  'agent.state'(c) {
    const { d, actor } = c;
    const agentId = c.agent(d.agentId);
    if (!(c.isFounder || c.isSys || actor === agentId)) fail('agents set only their own state');
    const state = oneOf(d.state, ENUMS.agentState, 'state');
    if (d.taskId != null) c.ent('tasks', d.taskId, 'task');
    return { agentId, state, taskId: d.taskId ?? null, note: d.note ?? '' };
  },

  'access.granted'(c) {
    c.onlyFounder('grant access');
    const agentId = c.agent(c.d.agentId);
    const scope = need(c.d, 'scope');
    if (!/^(write|bash):\S/.test(scope)) fail('scope is write:<repo or absolute path> or bash:<command pattern>');
    return { agentId, scope, note: c.d.note ?? '' };
  },
  'access.revoked'(c) {
    c.onlyFounder('revoke access');
    const agentId = c.agent(c.d.agentId);
    const scope = need(c.d, 'scope');
    if (!(c.snap.access[agentId] ?? []).some((g) => g.scope === scope)) fail(`${agentId} does not hold ${scope}`);
    return { agentId, scope, note: c.d.note ?? '' };
  },

  'run.requested'(c) {
    const { d, o, actor } = c;
    const agentId = c.agent(d.agentId);
    if (d.taskId != null) c.ent('tasks', d.taskId, 'task');
    if (c.isAgent) {
      const lvl = o.levelOf(actor);
      const ok = o.deptOf(agentId) === o.deptOf(actor) && (lvl === 'executive' || (lvl === 'manager' && (agentId === actor || o.chain(agentId).includes(actor))));
      if (!ok) fail('runs are requested by the founder, an executive for their department, or a manager for their own team');
    }
    if (d.via == null) {
      if (d.batchId != null || d.deliverableId != null || d.decisionId != null || d.blockerId != null) fail('a queue, review, decide or unblock run names its via');
      return { ...d, agentId, taskId: d.taskId ?? null, prompt: d.prompt ?? '' };
    }
    oneOf(d.via, ENUMS.runVia, 'via');
    if (d.via === 'decide' || d.via === 'unblock') return { ...d, ...decideRun(c, agentId), agentId, prompt: d.prompt ?? '' };
    return { ...d, ...workRun(c, agentId), agentId, prompt: d.prompt ?? '' };
  },
  // A queued run that has not started, withdrawn (the founder: Start work's Cancel). A queue's stop cancels its own in the fold.
  'run.cancelled'(c) {
    const r = c.ent('runs', c.d.id, 'run');
    if (r.status !== 'requested') fail(`run ${r.id} is ${r.status}; only a queued run is cancelled (Stop ends a live one)`);
    if (!c.isSys) c.onlyFounder('cancel a queued run');
    else if (!staleReason(c.snap, r)) fail('the Switchyard cancels only a queued run that has gone stale (its task closed, or its deliverable reviewed meanwhile)');
    return { id: r.id, note: c.d.note ?? '' };
  },

  // Start fixing: one department's eligible tasks as a batch, worked by the app's pump (core/queue.mjs). The founder only.
  'queue.started'(c) {
    // The founder's Start fixing; or the Switchyard itself under all hands (settings.allHands: the founder's standing order that Resume
    // puts every owned, ready task to work).
    if (!(c.isSys && c.snap.settings?.allHands)) c.onlyFounder('start a department work queue');
    notStopped(c, 'Start fixing');
    const department = c.dept(c.d.department);
    const name = c.o.depts.get(department).name;
    const open = activeQueue(c.snap, department);
    if (open) fail(`${name} already has an open work queue (${open.id}, ${open.status}): resume, pause or stop it first`);
    const eligible = eligibleTasks(c.snap, department).map((t) => t.id);
    const taskIds = c.d.taskIds == null ? eligible : [...new Set(list(c.d.taskIds))];
    for (const id of taskIds) if (!eligible.includes(id)) { const t = c.ent('tasks', id, 'task'); fail(t.department !== department ? `${id} is in ${t.department}, not ${department}` : `${whyNotWorkable(c.snap, t) ?? `${id} cannot be queued`}`); }
    if (!taskIds.length) fail(`nothing to fix in ${name}: no open task has an agent owner, no open blocker, every dependency done and no run already queued`);
    return { id: c.d.id, department, taskIds };
  },
  'queue.paused': (c) => queueMove(c, ['running'], 'pause'),
  'queue.resumed': (c) => queueMove(c, ['paused'], 'resume'),
  'queue.stopped': (c) => queueMove(c, ['running', 'paused'], 'stop'),
  'run.started'(c) {
    const { d } = c;
    if (!(c.isFounder || c.isSys)) fail('runs are started by the Switchyard runtime');
    const prior = d.id != null ? c.snap.byId.runs.get(d.id) : null;
    if (prior && prior.status !== 'requested') fail(`run ${d.id} already started`);
    if (d.taskId != null) c.ent('tasks', d.taskId, 'task');
    return { ...d, agentId: c.agent(d.agentId ?? prior?.agentId), taskId: d.taskId ?? prior?.taskId ?? null, sessionId: d.sessionId ?? null, pid: d.pid ?? null };
  },
  'run.finished'(c) {
    if (!(c.isFounder || c.isSys)) fail('runs are finished by the Switchyard runtime');
    const r = c.ent('runs', c.d.id, 'run');
    if (r.status === 'finished') fail(`run ${r.id} already finished`);
    return { ...c.d, id: r.id };
  },

  'settings.updated'(c) {
    c.onlyFounder('change settings');
    const { key, value } = c.d;
    // Limits (runBudgetUsd / runTokenCap / runMinutes) are off by default: null turns a cap off, a value enforces it.
    if (key === 'maxConcurrentRuns') { if (!Number.isInteger(value) || value < 1) fail('maxConcurrentRuns is a whole number >= 1'); }
    else if (key === 'runBudgetUsd') { if (value !== null && !(typeof value === 'number' && value > 0)) fail('runBudgetUsd is a number > 0, or null to turn the cap off'); }
    else if (['defaultModel', 'defaultModelClaude', 'defaultModelCodex'].includes(key)) { if (value !== null && !str(value)) fail(`${key} is a model name or null`); const why = modelSettingProblem(value); if (why) fail(why); }
    else if (/^autonomy\./.test(key ?? '')) { c.dept(key.slice(9)); oneOf(value, ['manual', 'auto'], 'autonomy'); }
    else if (key === 'authority.default') { oneOf(value, ENUMS.authority, 'authority'); }
    else if (/^authority\./.test(key ?? '')) { c.dept(key.slice(10)); if (value !== null) oneOf(value, ENUMS.authority, 'authority'); }
    else if (/^hardLines\./.test(key ?? '')) { fail('review categories (payments, personal, keys, authority) always go to the founder; there is nothing to switch'); }
    else if (key === 'planPause') { if (typeof value !== 'boolean') fail('planPause is true or false'); }
    else if (key === 'runtime') oneOf(value, ENUMS.runtime, 'runtime');
    else if (key === 'provider') provider(value);
    else if (key === 'codingProvider') { if (value !== null) provider(value); }
    else if (/^defaultModels\./.test(key ?? '')) { provider(key.slice(14)); if (value !== null && !str(value)) fail('a default model is a model name or null'); if (value !== null && isFable(value)) fail('Fable models are never used in Switchyard'); }
    else if (/^providerDept\./.test(key ?? '')) { c.dept(key.slice(13)); if (value !== null) provider(value); }
    else if (/^providerAgent\./.test(key ?? '')) { c.agent(key.slice(14)); if (value !== null) provider(value); }
    else if (key === 'runTokenCap') { if (value !== null && !(Number.isInteger(value) && value >= 10_000)) fail('runTokenCap is a whole number of tokens >= 10000, or null to turn the cap off'); }
    else if (key === 'runMinutes') { if (value !== null && !(typeof value === 'number' && value > 0 && value <= 600)) fail('runMinutes is a number of minutes between 0 and 600, or null to turn the cap off'); }
    else if (key === 'maxRunsPerDepartment') { if (!Number.isInteger(value) || value < 1 || value > 8) fail('maxRunsPerDepartment is a whole number from 1 (serial) to 8'); }
    else if (key === 'allHands') { if (typeof value !== 'boolean') fail('allHands is true (Resume puts every owned, ready task to work) or false'); }
    else if (key === 'memFloorMb') { if (!(Number.isInteger(value) && value >= 0 && value <= 65536)) fail('memFloorMb is the memory (MB) that must stay free before another run starts, 0 to 65536'); }
    else if (key === 'diskFloorGb') { if (!(typeof value === 'number' && value >= 0 && value <= 4000)) fail('diskFloorGb is the free space (GB) code runs need on the SSD, 0 to 4000 (0 = no floor)'); }
    else if (key === 'autonomyNetwork') { if (value !== null && !(Array.isArray(value) && value.length <= 128 && value.every(netEntryOk))) fail('autonomyNetwork is null (the open internet), ["*"], or up to 128 entries: a host (github.com), *.suffix, an IP, or host:port for raw TCP (deploy.example.com:22)'); }
    else fail(`unknown setting "${key ?? ''}" (maxConcurrentRuns, runBudgetUsd, defaultModel, defaultModelClaude, defaultModelCodex, autonomy.<dept>, authority.default, authority.<dept>, planPause, runtime, provider, providerDept.<dept>, providerAgent.<agent>, runTokenCap, runMinutes, maxRunsPerDepartment, diskFloorGb, autonomyNetwork, allHands, memFloorMb)`);
    return { key, value };
  },

  // The master STOP (the founder only): autonomy.paused stops every session in every department, holds the queues and starts or
  // settles nothing; autonomy.resumed lets work start again. autonomy.action records one privileged step an autonomous run took (agents via the Switchyard
  // tool, or the Switchyard runtime), so every code change, merge, deploy, server action, grant and decision is on record.
  'autonomy.paused'(c) { c.onlyFounder('pause autonomy'); return { note: str(c.d.note) ? c.d.note.trim() : '' }; },
  'autonomy.resumed'(c) { c.onlyFounder('resume autonomy'); return { note: str(c.d.note) ? c.d.note.trim() : '' }; },
  'autonomy.action'(c) {
    const { d, actor } = c;
    if (!(c.isSys || c.isAgent)) fail('autonomy.action records an agent\'s or the Switchyard\'s privileged step');
    const kind = oneOf(d.kind, ENUMS.autonomyActionKind, 'kind');
    const summary = need(d, 'summary');
    const agentId = d.agentId == null ? (c.isAgent ? actor : null) : c.agent(d.agentId);
    if (d.runId != null) c.ent('runs', d.runId, 'run');
    return { runId: d.runId ?? null, agentId, kind, summary, target: str(d.target) ? d.target.trim() : null };
  },

  // An answer the founder gave in the Harness to a question a session asked (the approval path). Recorded by the app before the
  // engine sees the answer, so only the founder can answer and every answer is on the record.
  ...lessonRules({ need, oneOf, fail, str }),
  ...roundRules({ fail, oneOf }),
  ...memoryReviewRules({ fail }),

  'harness.approval'(c) {
    c.onlyFounder('answer questions in the Harness');
    const { d } = c;
    const agentId = d.agentId == null ? null : c.agent(d.agentId);
    const run = d.runId == null ? null : c.ent('runs', d.runId, 'run');
    if (run && agentId && run.agentId !== agentId) fail(`run ${run.id} belongs to ${c.o.who(run.agentId)}, not ${c.o.who(agentId)}`);
    const clip = (v) => String(v).slice(0, 4000);
    return { agentId: agentId ?? run?.agentId ?? null, runId: run?.id ?? null, sessionId: need(d, 'sessionId', 'the session id'), questionId: str(d.questionId) ? d.questionId : null, question: clip(need(d, 'question')), answer: clip(need(d, 'answer')) };
  },
};

export const EVENT_TYPES = Object.keys(RULES);
