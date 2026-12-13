import { isReviewKind } from "./review";
// Pure selectors over the snapshot. Every view derives its numbers here so the map, the rail, the Founder's Office and the
// department pages never disagree. Indexes are memoised per snapshot object (a reload makes a new snapshot).
import type { Agent, Blocker, Decision, Deliverable, Department, Goal, Health, Message, Presence, Severity, Snapshot, Status, Task, TaskStatus } from "./types";

// ------------------------------------------------------------------ indexes
type Index = {
  agents: Map<string, Agent>; depts: Map<string, Department>; tasks: Map<string, Task>; goals: Map<string, Goal>;
  deliverables: Map<string, Deliverable>; decisions: Map<string, Decision>; blockers: Map<string, Blocker>;
  byDept: Map<string, Agent[]>; reports: Map<string, Agent[]>;
};
const IDX = new WeakMap<Snapshot, Index>();
const LEVEL_ORDER = { executive: 0, manager: 1, employee: 2 } as const;
export function index(s: Snapshot): Index {
  let i = IDX.get(s); if (i) return i;
  const m = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
  const byDept = new Map<string, Agent[]>(); const reports = new Map<string, Agent[]>();
  for (const a of s.roster.agents) {
    (byDept.get(a.department) ?? byDept.set(a.department, []).get(a.department)!).push(a);
    (reports.get(a.reportsTo) ?? reports.set(a.reportsTo, []).get(a.reportsTo)!).push(a);
  }
  for (const xs of byDept.values()) xs.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.name.localeCompare(b.name));
  i = { agents: m(s.roster.agents), depts: m(s.roster.departments), tasks: m(s.tasks), goals: m(s.goals), deliverables: m(s.deliverables), decisions: m(s.decisions), blockers: m(s.blockers), byDept, reports };
  IDX.set(s, i); return i;
}
export const agentById = (s: Snapshot, id?: string | null) => (id ? index(s).agents.get(id) : undefined);
export const deptById = (s: Snapshot, id?: string | null) => (id ? index(s).depts.get(id) : undefined);
export const taskById = (s: Snapshot, id?: string | null) => (id ? index(s).tasks.get(id) : undefined);
/** Display name for any actor id: the founder -> their name, "system" -> "Switchyard", an agent -> its name, else the id. */
export function nameOf(s: Snapshot, id?: string | null): string {
  if (!id) return "—"; if (id === s.founderId) return s.roster.ceo.name; if (id === "system") return "Switchyard";
  return agentById(s, id)?.name ?? id;
}
/** Who created an entity (createdBy, else the actor of its first history entry). */
export const creatorOf = (e: { createdBy?: string; history?: { actor: string }[] }) => e.createdBy ?? e.history?.[0]?.actor;
/** reportsTo of an agent; the founder and unknown ids have nobody above. */
export const up = (s: Snapshot, id?: string | null) => (id && id !== s.founderId ? agentById(s, id)?.reportsTo ?? null : null);
/** Agents of a department: executive, managers, employees; each tier by name. */
export const deptAgents = (s: Snapshot, deptId: string): Agent[] => index(s).byDept.get(deptId) ?? [];
/** Direct reports of an agent (or of the founder). */
export const directReports = (s: Snapshot, id: string): Agent[] => index(s).reports.get(id) ?? [];

// ------------------------------------------------------------------ presence
export const PRESENCE_LABEL: Record<Presence, string> = { working: "working", blocked: "in review", in_review: "awaiting sign-off", idle: "idle", off: "off" };
/** Presence -> display status: working go, blocked (in review) caution, awaiting sign-off hold, idle unknown; off is drawn hollow. */
export const PRESENCE_STATUS: Record<Presence, Status | "off"> = { working: "go", blocked: "caution", in_review: "hold", idle: "unknown", off: "off" };
export function presenceOf(s: Snapshot, agentId: string): Presence {
  const p = s.presence[agentId]?.state as string | undefined;
  return p === "in review" ? "in_review" : p && p in PRESENCE_LABEL ? (p as Presence) : "idle";
}

// ------------------------------------------------------------------ tasks, blockers, decisions, reviews
export const OPEN_TASK: TaskStatus[] = ["todo", "in_progress", "blocked", "in_review"];
export const isOpenTask = (t: Task) => OPEN_TASK.includes(t.status);
export const isOpenBlocker = (b: Blocker) => b.status === "open";
export const isOpenDecision = (d: Decision) => d.status === "open";
export const isPendingReview = (d: Deliverable) => d.status === "submitted";
/** The deliverable's reviewer (stamped at submission: the submitter's reportsTo). */
export const reviewerOf = (_s: Snapshot, d: Deliverable) => d.reviewer ?? null;
/** The department an item belongs to: its own department, else its task's, else its creator's. */
export function deptOfItem(s: Snapshot, x: { department?: string | null; taskId?: string | null; refs?: { taskId?: string }; createdBy?: string; history?: { actor: string }[] }): string | null {
  if (x.department) return x.department;
  const t = taskById(s, x.taskId ?? x.refs?.taskId); if (t) return t.department;
  return agentById(s, creatorOf(x))?.department ?? null;
}
const SEV: Record<Severity, number> = { S1: 1, S2: 2, S3: 3, S4: 4 };
export const worstSeverity = (xs: { severity?: Severity }[]): Severity | null => xs.reduce<Severity | null>((w, x) => { const v = x.severity ?? "S3"; return !w || SEV[v] < SEV[w] ? v : w; }, null);
export const SEVERITY_STATUS: Record<Severity, Status> = { S1: "nogo", S2: "nogo", S3: "caution", S4: "unknown" };
/** core health -> display status. */
export const HEALTH_STATUS: Record<Health, Status> = { green: "go", amber: "caution", red: "nogo" };

// ------------------------------------------------------------------ departments
export interface DeptStats {
  dept: Department; agents: Agent[]; executive: Agent | null; presence: Record<Presence, number>;
  openTasks: number; unassigned: number; blockedTasks: number; inReview: number; openBlockers: number; worstBlocker: Severity | null;
  openDecisions: number; pendingReviews: number;
  /** core's health (snapshot.byDepartment, the same verdict the CLI prints) as a display status */ health: Status;
  /** nothing open and nobody working: green only because nothing is happening */ quiet: boolean;
  lastReport: Message | null;
}
const STATS = new WeakMap<Snapshot, Map<string, DeptStats>>();
export function deptStats(s: Snapshot, deptId: string): DeptStats {
  let cache = STATS.get(s); if (!cache) STATS.set(s, (cache = new Map()));
  const hit = cache.get(deptId); if (hit) return hit;
  const dept = deptById(s, deptId) ?? { id: deptId, name: deptId, group: "", dir: "", executive: "" };
  const core = s.byDepartment[deptId];
  const agents = deptAgents(s, deptId);
  const presence: Record<Presence, number> = { working: 0, blocked: 0, in_review: 0, idle: 0, off: 0 };
  for (const a of agents) presence[presenceOf(s, a.id)]++;
  const tasks = s.tasks.filter((t) => t.department === deptId && isOpenTask(t));
  const blockers = s.blockers.filter((b) => isOpenBlocker(b) && deptOfItem(s, b) === deptId);
  const exec = dept.executive && dept.executive !== s.founderId ? agentById(s, dept.executive) ?? null : null;
  const lastReport = [...s.messages].reverse().find((m) => m.kind === "report" && (exec ? m.actor === exec.id : agentById(s, m.actor)?.department === deptId)) ?? null;
  const st: DeptStats = {
    dept, agents, executive: exec, presence, openTasks: tasks.length, unassigned: tasks.filter((t) => !t.ownerId).length,
    blockedTasks: tasks.filter((t) => t.status === "blocked").length, inReview: tasks.filter((t) => t.status === "in_review").length,
    openBlockers: blockers.length, worstBlocker: worstSeverity(blockers),
    openDecisions: s.decisions.filter((d) => isOpenDecision(d) && deptOfItem(s, d) === deptId).length,
    pendingReviews: core?.pendingReviews ?? 0,
    health: core ? HEALTH_STATUS[core.health] : "unknown", quiet: !tasks.length && !presence.working, lastReport,
  };
  cache.set(deptId, st); return st;
}
/** Departments grouped by the roster's groups, in roster order. */
export function deptGroups(s: Snapshot): { group: string; depts: Department[] }[] {
  return s.roster.groups.map((group) => ({ group, depts: s.roster.departments.filter((d) => d.group === group) })).filter((g) => g.depts.length);
}

// ------------------------------------------------------------------ company-wide
export function openCounts(s: Snapshot) {
  const working = s.roster.agents.filter((a) => presenceOf(s, a.id) === "working").length;
  return {
    tasks: s.tasks.filter(isOpenTask).length, blockers: s.blockers.filter(isOpenBlocker).length,
    decisions: s.decisions.filter(isOpenDecision).length, reviews: s.deliverables.filter(isPendingReview).length,
    working, agents: s.roster.agents.length, ceo: ceoItems(s).count,
  };
}

/** What reaches the founder: core's snapshot.ceo plus `count` = decisions + blockers + reviews waiting on them. */
export function ceoItems(s: Snapshot) {
  const c = s.ceo;
  // Only review items wait on the founder (payments, personal information, private keys, authority & upgrades), plus any
  // hold the founder put on a task themselves. Older items of any other kind go back to their owners on the next pass after
  // Resume (core/queue.mjs autonomyEvents), so they are counted apart, not shown as waiting on the founder.
  const mine = (b: (typeof c.blockers)[number]) => isReviewKind(b.hardLine) || b.raisedBy === s.founderId;
  const blockers = c.blockers.filter(mine), handBack = c.blockers.filter((b) => !mine(b));
  return { ...c, blockers, handBack, count: c.decisions.length + blockers.length + c.reviews.length };
}

/** An agent's (or the founder's) inbox: open tasks they own, unassigned tasks in departments they lead, reviews they owe, decisions/blockers routed to them, messages that @mention them (newest first). */
export function inbox(s: Snapshot, agentId: string) {
  const tasks = s.tasks.filter((t) => t.ownerId === agentId && isOpenTask(t));
  const reviews = s.deliverables.filter((d) => isPendingReview(d) && reviewerOf(s, d) === agentId);
  const decisions = s.decisions.filter((d) => isOpenDecision(d) && d.routedTo === agentId);
  const blockers = s.blockers.filter((b) => isOpenBlocker(b) && b.routedTo === agentId);
  const leads = s.roster.departments.filter((d) => d.executive === agentId).map((d) => d.id);
  const queue = s.tasks.filter((t) => !t.ownerId && isOpenTask(t) && leads.includes(t.department));
  const mentions = s.messages.filter((m) => m.mentions?.includes(agentId) && m.actor !== agentId).slice(-50).reverse();
  return { tasks, queue, reviews, decisions, blockers, mentions, count: tasks.length + queue.length + reviews.length + decisions.length + blockers.length };
}

export interface GoalRoll { goal: Goal; children: GoalRoll[]; tasks: { total: number; done: number; open: number; blocked: number }; pct: number | null }
/** Goal tree with task progress rolled up from children. Default roots: company goals. pct is null when no tasks. */
export function goalRollup(s: Snapshot, roots: Goal[] = s.goals.filter((g) => g.level === "company")): GoalRoll[] {
  const kids = new Map<string, Goal[]>(); for (const g of s.goals) if (g.parentId) (kids.get(g.parentId) ?? kids.set(g.parentId, []).get(g.parentId)!).push(g);
  const roll = (g: Goal, seen: Set<string>): GoalRoll => {
    seen.add(g.id);
    const children = (kids.get(g.id) ?? []).filter((c) => !seen.has(c.id)).map((c) => roll(c, seen));
    const own = s.tasks.filter((t) => t.goalId === g.id && t.status !== "cancelled");
    const tasks = { total: own.length, done: own.filter((t) => t.status === "done").length, open: own.filter(isOpenTask).length, blocked: own.filter((t) => t.status === "blocked").length };
    for (const c of children) { tasks.total += c.tasks.total; tasks.done += c.tasks.done; tasks.open += c.tasks.open; tasks.blocked += c.tasks.blocked; }
    return { goal: g, children, tasks, pct: tasks.total ? Math.round((tasks.done / tasks.total) * 100) : null };
  };
  return roots.map((g) => roll(g, new Set()));
}

/** Tasks that cross departments: requested with collaborators from elsewhere, or handed off. */
export const crossDeptTasks = (s: Snapshot) => s.tasks.filter((t) => t.request || t.handoffs?.length || t.collaborators?.some((c) => c !== t.department));
/** Messages of one channel (`townhall`, `hub`, `dept:<id>`, `task:<id>`, `review`), oldest first. */
export const channelMessages = (s: Snapshot, channel: string) => s.messages.filter((m) => m.channel === channel);
/** A harness run's tokens as the Workbench shows them: the cap's measure as the headline, cache reads
 * beside it. { short: "18k tok", detail: "18,352 tokens counted toward the cap · 52,439 cache reads (not counted)" }. */
export function runTokens(r: { tokens?: number | null; cacheRead?: number | null; cap?: string | null }): { short: string; detail: string } | null {
  if (r.tokens == null) return null;
  const n = (x: number) => x.toLocaleString("en-US");
  const detail = [`${n(r.tokens)} tokens counted toward the cap`, r.cacheRead ? `${n(r.cacheRead)} cache reads (not counted)` : null, r.cap].filter(Boolean).join(" · ");
  return { short: `${Math.round(r.tokens / 1000)}k tok`, detail };
}
