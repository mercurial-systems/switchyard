// Start work (every task drawer) and Start fixing (every department header) as states the views draw. Pure: the
// snapshot plus the app's live runs (useLiveRuns). Type imports only, so test/work.test.mjs runs this file under Node.
import type { Authority, LiveRun, Queue, RunVia, Settings, Snapshot, Task } from "./types";

/** A department's authority (mirrors core/queue.mjs authorityOf): its own setting; else supervised when the founder
 * leads it (settings.founderLed); else the company-wide default. */
export function authorityOf(settings: Settings, deptId: string): Authority {
  const explicit = settings?.authority?.[deptId];
  if (explicit) return explicit;
  if (settings?.founderLed?.includes(deptId)) return "supervised";
  return settings?.authority?.default ?? "autonomous";
}
export const isAutonomousDept = (settings: Settings, deptId: string) => authorityOf(settings, deptId) === "autonomous";
/** Why nothing starts while the master STOP is on (mirrors core/queue.mjs STOPPED). */
export const STOPPED = "Stopped — press Resume in the top bar";

// ------------------------------------------------------------------ per-run caps (off by default: null = no cap)
/** "Stops at $3 / 1,500,000 tokens / 45 min." or "No per-run cap." (the Agent's Run dialog). */
export function capsNote(st: Pick<Settings, "runBudgetUsd" | "runTokenCap" | "runMinutes">): string {
  const xs = [st.runBudgetUsd != null && `$${st.runBudgetUsd}`, st.runTokenCap != null && `${st.runTokenCap.toLocaleString("en-US")} tokens`, st.runMinutes != null && `${st.runMinutes} min`].filter(Boolean);
  return xs.length ? `Stops at ${xs.join(" / ")}.` : "No per-run cap.";
}
/** The running run's token line in the task drawer: "12,345 of 1,500,000 tokens", "12,345 tokens" without a cap. */
export const tokensLine = (tokens: number | null | undefined, cap: number | null | undefined) =>
  tokens ? `${tokens.toLocaleString("en-US")}${cap != null ? ` of ${cap.toLocaleString("en-US")}` : ""} tokens` : "tokens: after the first reply";
/** A cap's current value in the CEO levers: "off" when null. */
export const capNow = (cur: number | null | undefined, unit: (n: number) => string) => (cur == null ? "off" : unit(cur));

const nm = (s: Snapshot, id: string | null | undefined) => (!id ? "nobody" : id === s.founderId ? s.roster.ceo.name : s.roster.agents.find((a) => a.id === id)?.name ?? id);
const WORD: Record<string, string> = { todo: "todo", in_progress: "in progress", blocked: "blocked", in_review: "in review", done: "done", cancelled: "cancelled" };

export type StartWork =
  /** done or cancelled: nothing to start */
  | { kind: "hidden" }
  /** in review: the reviewer instead of the button */
  | { kind: "review"; reviewer: string | null; deliverableId: string | null }
  /** no owner: point at the owner control */
  | { kind: "assign" }
  /** open, but it cannot run: open dependencies, a blocker, owned by the founder */
  | { kind: "disabled"; reason: string }
  /** the primary button; behind = the owner's live run on another task (the click queues behind it) */
  | { kind: "ready"; agentId: string; behind: { runId: string; taskId: string | null } | null }
  | { kind: "queued"; runId: string; agentId: string; place: number | null; note: string; via: RunVia | null }
  /** stoppable: this window holds the run (Stop and live tokens work here) */
  | { kind: "running"; runId: string; agentId: string; startedAt: number | null; tokens: number | null; cacheRead: number | null; sessionId: string | null; review: boolean; stoppable: boolean };

export function startWorkState(s: Snapshot, t: Task, live: LiveRun[]): StartWork {
  if (t.status === "done" || t.status === "cancelled") return { kind: "hidden" };
  const run = live.find((r) => r.state === "running" && r.taskId === t.id);
  if (run) return { kind: "running", runId: run.id, agentId: run.agentId, startedAt: run.startedAt, tokens: run.tokens ?? null, cacheRead: run.cacheRead ?? null, sessionId: run.sessionId ?? null, review: run.agentId !== t.ownerId, stoppable: true };
  const rec = s.runs.find((r) => r.taskId === t.id && r.live);
  if (rec) return { kind: "running", runId: rec.id, agentId: rec.agentId, startedAt: rec.startedAt ? Date.parse(rec.startedAt) : null, tokens: null, cacheRead: null, sessionId: rec.sessionId, review: rec.agentId !== t.ownerId, stoppable: false };
  const q = live.find((r) => r.state === "queued" && r.taskId === t.id);
  const req = s.runs.find((r) => r.taskId === t.id && r.status === "requested" && (!q || r.id === q.id));
  if (q || req) return { kind: "queued", runId: (q ?? req)!.id, agentId: (q ?? req)!.agentId, place: q?.place ?? null, note: q?.note ?? "queued", via: (q?.via ?? req?.via) ?? null };
  if (t.status === "in_review") {
    const d = s.deliverables.filter((x) => x.taskId === t.id && x.status === "submitted").at(-1);
    return { kind: "review", reviewer: d?.reviewer ?? null, deliverableId: d?.id ?? null };
  }
  if (!t.ownerId) return { kind: "assign" };
  if (s.settings.autonomyPaused) return { kind: "disabled", reason: STOPPED };
  if (t.ownerId === s.founderId) return { kind: "disabled", reason: `${s.roster.ceo.name} owns this task, so there is no agent to run. Assign it to an agent to start work.` };
  const b = s.blockers.find((x) => x.taskId === t.id && x.status === "open");
  if (b) return { kind: "disabled", reason: `Blocked by ${b.id} (with ${nm(s, b.routedTo)}): ${b.summary}` };
  if (t.status === "blocked") return { kind: "disabled", reason: "The task is blocked. Set it back to in progress to start work." };
  const open = t.dependsOn.map((id) => s.tasks.find((x) => x.id === id) ?? id).filter((d) => typeof d === "string" || d.status !== "done");
  if (open.length) return { kind: "disabled", reason: `Waits on ${open.map((d) => (typeof d === "string" ? `${d} (not found)` : `${d.id} (${WORD[d.status] ?? d.status})`)).join(", ")}: dependencies finish first.` };
  const other = live.find((r) => r.state === "running" && r.agentId === t.ownerId) ?? s.runs.find((r) => r.live && r.agentId === t.ownerId);
  return { kind: "ready", agentId: t.ownerId, behind: other ? { runId: other.id, taskId: other.taskId } : null };
}

export type FixState =
  /** Start fixing; eligible = tasks a new queue would take (0 disables it); last = the department's latest queue;
   * stopped = the master STOP is on (nothing starts) */
  | { kind: "idle"; eligible: number; last: Queue | null; stopped: boolean }
  | { kind: "active"; queue: Queue; line: string; paused: boolean; planHeld: boolean; running: LiveRun[]; stopped: boolean };

/** "4 of 21 done · 1 running · 16 queued · paused at plan limit" */
export function progressLine(q: Queue, live: LiveRun[] = []): string {
  const p = q.progress;
  const parts = [`${p.done} of ${p.total} done`];
  const add = (n: number, word: string) => { if (n) parts.push(`${n} ${word}`); };
  add(p.running, "running"); add(p.queued, "queued"); add(p.review, "in review"); add(p.blocked, "blocked");
  add(p.attention, p.attention === 1 ? "needs attention" : "need attention"); add(p.skipped, "skipped"); add(p.cancelled, "cancelled");
  if (q.status === "stopped") parts.push("stopped");
  else if (q.status === "paused") parts.push("paused");
  else if (live.some((r) => r.state === "queued" && r.batchId === q.id && r.plan)) parts.push("paused at plan limit");
  else if (q.finished) parts.push("finished");
  return parts.join(" · ");
}

/** A finished queue whose only remaining tasks are blocked waits on their blockers (it wakes when one is resolved):
 * how many; 0 for any other queue. */
export function waitingOnBlockers(q: Queue): number {
  const p = q.progress;
  return q.finished && q.status !== "stopped" && p.blocked > 0 && p.done + p.cancelled + p.skipped + p.blocked === p.total ? p.blocked : 0;
}

/** The idle header's note on the department's last queue: "last: 2 of 3 done" or "waiting on blockers (1) · 0 of 1 done". */
export function lastQueueLine(q: Queue): string {
  const n = waitingOnBlockers(q), p = q.progress;
  return `${n ? `waiting on blockers (${n}) · ` : "last: "}${p.done} of ${p.total} done`;
}

export function fixState(s: Snapshot, deptId: string, live: LiveRun[]): FixState {
  const mine = s.queues.filter((q) => q.department === deptId);
  const open = mine.filter((q) => !q.finished).at(-1);
  if (!open) return { kind: "idle", eligible: s.byDepartment[deptId]?.eligible?.length ?? 0, last: mine.at(-1) ?? null, stopped: s.settings.autonomyPaused };
  return {
    kind: "active", queue: open, line: `${progressLine(open, live)}${s.settings.autonomyPaused ? " · held: everything is stopped" : ""}`, paused: open.status === "paused", stopped: s.settings.autonomyPaused,
    planHeld: live.some((r) => r.state === "queued" && r.batchId === open.id && r.plan),
    running: live.filter((r) => r.state === "running" && s.runs.some((x) => x.id === r.id && x.batchId === open.id)),
  };
}
