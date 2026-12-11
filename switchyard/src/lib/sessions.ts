// The Review Room's Sessions tab: every agent session the Switchyard knows (queued, live, and those that ended in the last
// 24 h), as cards grouped by group -> department. A session is one agent on one task (core/harness.mjs harnessAgentId:
// a rework run continues the same session), so the card shows the session's newest run. Pure: the snapshot, the app's
// live runs (useLiveRuns: place in line, text tail, live tokens) and the sessions the Workbench says wait on a person
// (useWaiting). Type imports only, so test/sessions.test.mjs runs this file under Node.
import type { Agent, Deliverable, LiveRun, Priority, Provider, RunRecord, Snapshot, Status, Task } from "./types";

export const DAY_MS = 86_400_000;
const PRI: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
const clip = (t: string | null | undefined, n = 220) => { const x = String(t ?? "").replace(/\s+/g, " ").trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const ms = (v: string | number | null | undefined) => (v == null ? NaN : typeof v === "number" ? v : Date.parse(v));
const nameIn = (s: Snapshot, id: string | null | undefined) => (!id ? "nobody" : id === s.founderId ? s.roster.ceo.name : id === "system" ? "the Switchyard" : s.roster.agents.find((a) => a.id === id)?.name ?? id);

// ------------------------------------------------------------------ authority
export type Authority = "autonomous" | "supervised";
export interface AuthorityInfo { mode: Authority; paused: boolean; note: string | null }
/**
 * A department's authority, as core/queue.mjs authorityOf decides it: its own setting (authority.<dept>); else
 * supervised when the founder leads it (settings.founderLed); else authority.default (autonomous unless the founder
 * changes it). autonomyPaused is the master STOP (every session stopped).
 */
export function authorityOf(s: Snapshot, deptId: string): AuthorityInfo {
  const st = s.settings;
  const mode: Authority = st?.authority?.[deptId] ?? (st?.founderLed?.includes(deptId) ? "supervised" : st?.authority?.default ?? "autonomous");
  const paused = st?.autonomyPaused === true;
  const note = paused ? "every session is stopped: nothing starts until the founder presses Resume" : null;
  return { mode, paused, note };
}

// ------------------------------------------------------------------ origin
export interface TrailStep { id: string; title: string; kind: "company" | "department" | "project" | "task" }
/** company goal -> department objective (-> project) -> task, from the task's goal up its parents. */
export function trailOf(s: Snapshot, t: Task | null | undefined): TrailStep[] {
  if (!t) return [];
  const out: TrailStep[] = []; const seen = new Set<string>();
  for (let g = s.goals.find((x) => x.id === t.goalId); g && !seen.has(g.id); g = s.goals.find((x) => x.id === g!.parentId)) { seen.add(g.id); out.unshift({ id: g.id, title: g.title, kind: g.level }); }
  out.push({ id: t.id, title: t.title, kind: "task" });
  return out;
}

export type OriginKind = "queue" | "start-work" | "review" | "rework" | "resume" | "decide" | "unblock" | "request" | "direct";
export interface Origin { kind: OriginKind; label: string; ref: string | null }
type Run = RunRecord & { decisionId?: string | null; blockerId?: string | null; seq?: number };
const idIn = (text: string | null | undefined, p: string) => new RegExp(`\\b(${p}-[0-9A-Z]{6})\\b`).exec(text ?? "")?.[1] ?? null;
/** How a run started: Start fixing queue W-x, Start work by the founder, review / rework of D-x, a decide / unblock run, resumed. */
export function originOf(s: Snapshot, r: Run): Origin {
  const via = r.via as string | null | undefined;
  if (via === "queue") return { kind: "queue", label: `Start fixing queue ${r.batchId}`, ref: r.batchId ?? null };
  if (via === "start-work") return { kind: "start-work", label: `Start work by ${nameIn(s, r.requestedBy)}`, ref: null };
  if (via === "review") return { kind: "review", label: `Review of ${r.deliverableId}`, ref: r.deliverableId ?? null };
  if (via === "rework") return { kind: "rework", label: `Rework of ${r.deliverableId}`, ref: r.deliverableId ?? null };
  // core/queue.mjs: a queue's resume (chainPrompt: a resolved blocker, a decided decision, an interruption, or a task whose
  // request went missing), or the autonomy pass's plain run for an owner whose blocker or decision it settled.
  if (via === "resume" || (!via && r.requestedBy === "system")) {
    const b = /was (resolved|cleared)/.test(r.prompt ?? "") ? idIn(r.prompt, "B") : null;
    if (b) return { kind: "resume", label: `Resumed: ${b} resolved`, ref: b };
    const q = /was decided/.test(r.prompt ?? "") ? idIn(r.prompt, "Q") : null;
    if (q) return { kind: "resume", label: `Resumed: ${q} decided`, ref: q };
    if (/interrupted/.test(r.prompt ?? "")) return { kind: "resume", label: "Resumed after an interruption", ref: null };
    if (via === "resume") return { kind: "queue", label: `Start fixing queue ${r.batchId}`, ref: r.batchId ?? null };
  }
  if (via === "decide") { const q = r.decisionId ?? idIn(r.prompt, "Q"); return { kind: "decide", label: q ? `Decide ${q}` : "Decide", ref: q }; }
  if (via === "unblock") { const b = r.blockerId ?? idIn(r.prompt, "B"); return { kind: "unblock", label: b ? `Unblock ${b}` : "Unblock", ref: b }; }
  if (r.requestedBy && r.requestedBy !== "system") return { kind: "request", label: `Requested by ${nameIn(s, r.requestedBy)}`, ref: null };
  return { kind: "direct", label: "Run on task from the agent profile", ref: null };
}

// ------------------------------------------------------------------ state
export type SessionState = "running" | "queued" | "waiting" | "blocked" | "delivered" | "ended" | "failed" | "stopped";
export const STATES: Record<SessionState, { label: string; s: Status | "data"; active: boolean }> = {
  running: { label: "Running", s: "data", active: true }, queued: { label: "Queued", s: "hold", active: true },
  waiting: { label: "Waiting", s: "caution", active: true }, blocked: { label: "Blocked", s: "nogo", active: true },
  delivered: { label: "Delivered", s: "go", active: false }, ended: { label: "Ended", s: "unknown", active: false }, failed: { label: "Failed", s: "nogo", active: false },
  stopped: { label: "Stopped", s: "unknown", active: false },
};
const WAIT_LINE = "? waiting on a person";
const DLV_WORD: Record<Deliverable["status"], string> = { submitted: "in review", approved: "approved", changes_requested: "changes requested", superseded: "superseded" };

/** Where one run stands: the state, a one-line detail (who it waits on, what it delivered, why it ended), place in line. */
export function stateOf(s: Snapshot, r: Run, l: LiveRun | undefined, waiting: Set<string>, questions?: Record<string, string>): { state: SessionState; detail: string; place: number | null } {
  const tail = (l?.tail ?? []).filter((x) => x.trim());
  if (l?.state === "running" || r.live || r.status === "running") {
    const last = tail.at(-1); const sid = r.sessionId ?? l?.sessionId ?? null;
    if (sid && questions?.[sid]) return { state: "waiting", detail: `waiting on your answer: ${clip(questions[sid], 160)}`, place: null };
    if (last?.startsWith(WAIT_LINE)) return { state: "waiting", detail: `waiting on your answer: ${clip(last.slice(WAIT_LINE.length).replace(/^:\s*/, ""), 160)}`, place: null };
    if (!questions && !tail.length && sid && waiting.has(sid)) return { state: "waiting", detail: "waiting on your answer in the session", place: null };
    return { state: "running", detail: r.via === "review" ? "reviewing" : "working", place: null };
  }
  if (r.status === "requested") return { state: "queued", detail: l?.note ?? "queued", place: l?.place ?? null };
  const t0 = ms(r.startedAt ?? r.requestedAt);
  const during = (ts: string) => !(ms(ts) < t0);
  const via = r.via as string | null | undefined;   // decide / unblock: core/queue.mjs SYSTEM_VIA (RunVia may not list them yet)
  if (via === "decide" || via === "unblock") {   // an autonomous executive run on one decision or blocker
    const x = via === "decide" ? s.decisions.find((q) => q.id === r.decisionId) : s.blockers.find((b) => b.id === r.blockerId);
    const by = x && ("decidedBy" in x ? x.decidedBy : x.resolvedBy);
    if (x && by === r.agentId) return { state: "delivered", detail: "choice" in x ? `${x.id} decided: ${clip(x.choice, 120)}` : `${x.id} resolved: ${clip(x.resolution, 120)}`, place: null };
    if (x?.status === "open" && x.routedTo !== r.agentId) return { state: "waiting", detail: `${x.id} escalated to ${nameIn(s, x.routedTo)}`, place: null };
  } else if (r.via === "review") {
    const d = s.deliverables.find((x) => x.id === r.deliverableId);
    if (d?.reviewedBy === r.agentId && d.reviewedAt && during(d.reviewedAt)) return { state: "delivered", detail: `${d.id} ${DLV_WORD[d.status]}`, place: null };
  } else if (r.taskId) {
    const b = s.blockers.filter((x) => x.taskId === r.taskId && x.raisedBy === r.agentId && during(x.createdAt)).at(-1);
    if (b?.status === "open") return { state: "blocked", detail: `${b.id} with ${nameIn(s, b.routedTo)}: ${clip(b.summary, 140)}`, place: null };
    const q = s.decisions.filter((x) => x.requestedBy === r.agentId && x.refs?.taskId === r.taskId && during(x.createdAt)).at(-1);
    if (q?.status === "open") return { state: "waiting", detail: `decision ${q.id} with ${nameIn(s, q.routedTo)}: ${clip(q.title, 140)}`, place: null };
    const d = s.deliverables.filter((x) => x.taskId === r.taskId && x.submittedBy === r.agentId && during(x.createdAt)).at(-1);
    if (d) return { state: "delivered", detail: `${d.id} ${d.status === "submitted" ? `in review with ${nameIn(s, d.reviewer)}` : DLV_WORD[d.status]}`, place: null };
    // What it raised was answered since: say so, so the card reads as ready for its next run rather than as a dead end.
    if (b?.status === "resolved") return { state: "ended", detail: `${b.id} resolved by ${nameIn(s, b.resolvedBy)}: ready for its next run`, place: null };
    if (q?.status === "decided") return { state: "ended", detail: `${q.id} decided by ${nameIn(s, q.decidedBy)}: ${clip(q.choice, 100)}`, place: null };
  }
  if (r.status === "lost") return { state: "failed", detail: "lost: its process ended without finishing", place: null };
  if (r.cap) return { state: "stopped", detail: `stopped at a limit: ${r.cap}`, place: null };
  if (r.stopped || r.exitCode === 130) return { state: "stopped", detail: r.stopped ?? "stopped", place: null };
  if (r.exitCode === 0) return r.taskId ? { state: "ended", detail: "ended without a deliverable or a blocker", place: null } : { state: "delivered", detail: "finished", place: null };
  return { state: "failed", detail: `failed${r.summary ? `: ${clip(r.summary, 140)}` : ` (exit ${r.exitCode ?? "?"})`}`, place: null };
}

// ------------------------------------------------------------------ cards
export interface AutonomyAction { ts: string; runId: string; agentId: string; kind: string; summary: string; target: string | null }
/** autonomy.action events (runId, agentId, kind code|merge|deploy|server|grant|decision, summary, target), oldest first. */
export function autonomyActions(s: Snapshot): AutonomyAction[] {
  const folded = (s as unknown as { autonomyActions?: AutonomyAction[] }).autonomyActions;
  if (Array.isArray(folded)) return folded;
  return s.events.filter((e) => e.type === "autonomy.action").map((e) => {
    const d = e.data as Record<string, unknown>;
    return { ts: e.ts, runId: String(d.runId ?? ""), agentId: String(d.agentId ?? e.actor), kind: String(d.kind ?? "other"), summary: String(d.summary ?? ""), target: d.target == null ? null : String(d.target) };
  });
}

export interface SessionCard {
  /** agent/task (or the run id for a run without a task): one Workbench session */ key: string;
  runId: string; runs: number;
  taskId: string | null; title: string; priority: Priority | null; taskStatus: Task["status"] | null;
  agentId: string; agentName: string; agentTitle: string; level: Agent["level"] | null;
  deptId: string; deptName: string; group: string;
  trail: TrailStep[]; origin: Origin;
  state: SessionState; detail: string; place: number | null;
  startedAt: number | null; endedAt: number | null; activityAt: number;
  provider: Provider | null; model: string | null; runtime: RunRecord["runtime"] | null; sessionId: string | null;
  /** tokens counted toward the cap (input - cache reads + output) and the cache reads beside them */ tokens: number | null; cacheRead: number | null;
  /** the newest output line (live tail), else what the run reported */ activity: string | null;
  actions: AutonomyAction[];
  /** this app holds the live run, so Stop works here */ stoppable: boolean;
}

const fromLive = (l: LiveRun): Run => ({
  id: l.id, agentId: l.agentId, taskId: l.taskId, prompt: "", status: l.state === "running" ? "running" : "requested", live: l.state === "running",
  via: l.via ?? null, batchId: l.batchId ?? null, requestedBy: null, requestedAt: null, sessionId: l.sessionId ?? null, pid: l.pid,
  startedAt: l.startedAt ? new Date(l.startedAt).toISOString() : null, finishedAt: null, exitCode: null, costUsd: null, summary: null, runtime: l.runtime,
});
const itemTitle = (s: Snapshot, r: Run) => (r.decisionId ? s.decisions.find((q) => q.id === r.decisionId)?.title : r.blockerId ? s.blockers.find((b) => b.id === r.blockerId)?.summary : null) ?? null;
const sessionKey = (r: Run) => (r.taskId ? `${r.agentId}/${r.taskId}` : r.id);
/** The newest line worth reading: tool results (←) and the session banner are skipped. */
function activityOf(l: LiveRun | undefined): string | null {
  const tail = l?.tail ?? [];
  for (let i = tail.length - 1; i >= 0; i--) {
    const x = tail[i].trim();
    // "→ switchyard switchyard say T-x text" (the Switchyard tool's own name, then its args): what the agent said, plainly.
    if (x && !x.startsWith("←") && !/^session c[0-9a-f]+ ·/.test(x)) return clip(x.replace(/^→ switchyard switchyard say [TQBD]-[0-9A-Z]{6} /, "").replace(/^→ switchyard switchyard /, "→ switchyard "));
  }
  return null;
}
const providerFor = (s: Snapshot, a: Agent | undefined): Provider => (a && (s.settings.providerAgent?.[a.id] ?? s.settings.providerDept?.[a.department])) || s.settings.provider || "claude";

/**
 * Every session to show: live, queued, waiting or blocked ones, and those whose newest run ended within 24 h of `now`.
 * questions: the engine's pending question per session id (switchyard:sessions:questions), the truth when present;
 * waiting: Workbench session ids whose latest notice is a question (used only without questions).
 */
export function sessionCards(s: Snapshot, live: LiveRun[], { now = Date.now(), waiting = [] as Iterable<string>, questions = undefined as Record<string, string> | undefined } = {}): SessionCard[] {
  const wait = new Set(waiting); const liveById = new Map(live.map((l) => [l.id, l]));
  const runs: Run[] = [...s.runs]; for (const l of live) if (!s.runs.some((r) => r.id === l.id)) runs.push(fromLive(l));
  const sessions = new Map<string, Run[]>();
  for (const r of runs) { if (r.status === "cancelled") continue; const k = sessionKey(r); (sessions.get(k) ?? sessions.set(k, []).get(k)!).push(r); }
  const actions = autonomyActions(s); const out: SessionCard[] = [];
  for (const [key, rs] of sessions) {
    const r = rs.at(-1)!; const l = liveById.get(r.id);
    const st = stateOf(s, r, l, wait, questions);
    const endedAt = ms(r.finishedAt ?? (r.status === "lost" ? r.startedAt : null));   // a lost run never finished: its start stands in
    if (!STATES[st.state].active && !(endedAt >= now - DAY_MS)) continue;
    const a = s.roster.agents.find((x) => x.id === r.agentId); const t = r.taskId ? s.tasks.find((x) => x.id === r.taskId) : undefined;
    const deptId = a?.department ?? t?.department ?? "unknown"; const dept = s.roster.departments.find((d) => d.id === deptId);
    const mine = actions.filter((x) => rs.some((y) => y.id === x.runId));
    const startedAt = ms(r.startedAt ?? (l?.startedAt ?? null));
    const touched = [endedAt, startedAt, ms(r.requestedAt), ms(t?.updatedAt), ...mine.map((x) => ms(x.ts))].filter(Number.isFinite);
    const provider = r.provider ?? (r.runtime === "claude-cli" ? null : r.status === "requested" ? providerFor(s, a) : null);
    out.push({
      key, runId: r.id, runs: rs.length,
      taskId: r.taskId, title: t?.title ?? itemTitle(s, r) ?? (r.taskId ? r.taskId : "Inbox run"), priority: t?.priority ?? null, taskStatus: t?.status ?? null,
      agentId: r.agentId, agentName: a?.name ?? r.agentId, agentTitle: a?.title ?? "", level: a?.level ?? null,
      deptId, deptName: dept?.name ?? deptId, group: dept?.group ?? "",
      trail: trailOf(s, t), origin: originOf(s, r),
      state: st.state, detail: st.detail, place: st.place,
      startedAt: Number.isFinite(startedAt) ? startedAt : null, endedAt: Number.isFinite(endedAt) ? endedAt : null,
      activityAt: l?.state === "running" || r.live ? now : touched.length ? Math.max(...touched) : 0,
      provider, model: r.model ?? (r.status === "requested" ? a?.model ?? null : null), runtime: r.runtime ?? (r.status === "requested" ? s.settings.runtime : null),
      sessionId: r.sessionId ?? l?.sessionId ?? null,
      tokens: l?.tokens ?? r.tokens ?? null, cacheRead: l?.cacheRead ?? r.cacheRead ?? null,
      activity: activityOf(l) ?? (st.state === "queued" ? st.detail : r.summary ? clip(r.summary) : null),
      actions: mine, stoppable: l?.state === "running",
    });
  }
  return out;
}

// ------------------------------------------------------------------ summary
export interface GroupSummary { group: string; running: number; queued: number; waiting: number; finished: number; depts: { id: string; name: string; live: number; top: SessionState | null; authority: AuthorityInfo }[] }
export interface Summary { running: number; queued: number; waiting: number; finished: number; tokens: number; cacheRead: number; groups: GroupSummary[] }
/** The state a department's pip shows: the one that most needs someone first. */
const TOP: SessionState[] = ["blocked", "waiting", "running", "queued"];
const isWaiting = (c: SessionCard) => c.state === "waiting" || c.state === "blocked";
const isFinished = (c: SessionCard) => !STATES[c.state].active;
/** The band: running now, queued, waiting on someone (a question, a decision, a blocker), ended in 24 h, and the tokens of
 * every run that started in the last 24 h (live runs at their live figure), by roster group. */
export function sessionSummary(s: Snapshot, cards: SessionCard[], live: LiveRun[] = [], now = Date.now()): Summary {
  const n = (xs: SessionCard[], f: (c: SessionCard) => boolean) => xs.filter(f).length;
  let tokens = 0, cacheRead = 0;
  for (const r of s.runs) {
    const l = live.find((x) => x.id === r.id);
    if (!(ms(r.startedAt) >= now - DAY_MS) && !l) continue;
    tokens += l?.tokens ?? r.tokens ?? 0; cacheRead += l?.cacheRead ?? r.cacheRead ?? 0;
  }
  const groups = s.roster.groups.map((group) => {
    const cs = cards.filter((c) => c.group === group);
    return {
      group, running: n(cs, (c) => c.state === "running"), queued: n(cs, (c) => c.state === "queued"), waiting: n(cs, isWaiting), finished: n(cs, isFinished),
      depts: s.roster.departments.filter((d) => d.group === group).map((d) => {
        const mine = cs.filter((c) => c.deptId === d.id);
        return { id: d.id, name: d.name, live: n(mine, (c) => STATES[c.state].active), top: TOP.find((x) => mine.some((c) => c.state === x)) ?? null, authority: authorityOf(s, d.id) };
      }),
    };
  });
  return { running: n(cards, (c) => c.state === "running"), queued: n(cards, (c) => c.state === "queued"), waiting: n(cards, isWaiting), finished: n(cards, isFinished), tokens, cacheRead, groups };
}

// ------------------------------------------------------------------ filters, sort, lanes
export type StateFilter = "all" | "active" | "attention" | "finished" | SessionState;
export interface Filters { q: string; group: string; dept: string; state: StateFilter; provider: string; person: string }
export const NO_FILTERS: Filters = { q: "", group: "", dept: "", state: "all", provider: "", person: "" };
export function stateMatches(c: SessionCard, f: StateFilter): boolean {
  if (f === "all") return true;
  if (f === "active") return STATES[c.state].active;
  if (f === "attention") return isWaiting(c);
  if (f === "finished") return isFinished(c);
  return c.state === f;
}
export function filterCards(cards: SessionCard[], f: Filters): SessionCard[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter((c) => (!f.group || c.group === f.group) && (!f.dept || c.deptId === f.dept)
    && stateMatches(c, f.state) && (!f.provider || c.provider === f.provider) && (!f.person || c.agentId === f.person)
    && (!words.length || words.every((w) => `${c.title} ${c.taskId ?? ""} ${c.runId} ${c.agentName} ${c.agentId} ${c.agentTitle} ${c.deptName}`.toLowerCase().includes(w))));
}

export type Sort = "recent" | "priority" | "department";
export interface Lane { group: string; depts: { id: string; name: string; authority: AuthorityInfo; live: number; cards: SessionCard[] }[] }
const pri = (c: SessionCard) => PRI[c.priority ?? ""] ?? 9;
const byRecent = (a: SessionCard, b: SessionCard) => b.activityAt - a.activityAt || (b.startedAt ?? 0) - (a.startedAt ?? 0) || a.key.localeCompare(b.key);
/** Cards by roster group, then department; empty ones dropped. recent: newest activity first (departments too);
 * priority: P0 first, then newest; department: departments in roster order, cards newest first. */
export function lanes(s: Snapshot, cards: SessionCard[], sort: Sort = "recent"): Lane[] {
  const cmp = sort === "priority" ? (a: SessionCard, b: SessionCard) => pri(a) - pri(b) || byRecent(a, b) : byRecent;
  return s.roster.groups.map((group) => {
    const depts = s.roster.departments.filter((d) => d.group === group).map((d, i) => {
      const cs = cards.filter((c) => c.deptId === d.id).sort(cmp);
      return { id: d.id, name: d.name, authority: authorityOf(s, d.id), live: cs.filter((c) => STATES[c.state].active).length, cards: cs, i };
    }).filter((d) => d.cards.length);
    if (sort === "recent") depts.sort((a, b) => b.cards[0].activityAt - a.cards[0].activityAt || a.i - b.i);
    if (sort === "priority") depts.sort((a, b) => pri(a.cards[0]) - pri(b.cards[0]) || a.i - b.i);
    return { group, depts: depts.map(({ i: _i, ...d }) => d) };
  }).filter((g) => g.depts.length);
}
/** The cards in reading order (lanes flattened): what the arrow keys walk. */
export const laneOrder = (ls: Lane[]) => ls.flatMap((g) => g.depts.flatMap((d) => d.cards));

/** "18.4k" · "1.2M" */
export function compact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)}M`;
}
