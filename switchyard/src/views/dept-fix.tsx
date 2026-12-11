// Start fixing, in every department header next to the health badge: a department work queue of its eligible tasks
// (open, an agent owner, no blocker, dependencies done, nothing queued; P0 first, then oldest), worked by the app's pump
// one task at a time (settings.maxRunsPerDepartment), with the review chain (core/queue.mjs). The header shows the
// progress line, Pause / Resume and Stop (Stop cancels what has not started; a live run finishes unless you stop it).
// QueueItems lists the batch under the header while it is open.
import { useState } from "react";
import { Button, Panel, Pill } from "../components";
import { openTask } from "../lib/routes";
import { nameOf, taskById } from "../lib/select";
import { append, refreshLiveRuns, startQueue, useLiveRuns } from "../lib/store";
import type { Department, QueueItemState, Snapshot, Status } from "../lib/types";
import { STOPPED, fixState, lastQueueLine, waitingOnBlockers } from "../lib/work";
import { Err, useAct } from "./task-kit";

const ITEM: Record<QueueItemState, { label: string; s?: Status | "data" }> = {
  done: { label: "done", s: "go" }, running: { label: "running", s: "data" }, queued: { label: "queued", s: "hold" }, review: { label: "in review", s: "hold" },
  blocked: { label: "blocked", s: "nogo" }, attention: { label: "needs attention", s: "caution" }, skipped: { label: "skipped" }, cancelled: { label: "cancelled" },
};

export function StartFixing({ s, dept }: { s: Snapshot; dept: Department }) {
  const live = useLiveRuns(); const st = fixState(s, dept.id, live); const a = useAct();
  const move = (type: string) => a.run(async () => { await append(type, { id: st.kind === "active" ? st.queue.id : "" }); await refreshLiveRuns(); });
  if (st.kind === "idle") {
    const why = st.eligible ? `Queue ${st.eligible} task${st.eligible === 1 ? "" : "s"} (P0 first, then oldest): each owner works theirs, one task at a time${s.settings.maxRunsPerDepartment > 1 ? ` (${s.settings.maxRunsPerDepartment} at once)` : ""}, then its reviewer reviews it`
      : "Nothing to fix: no open task here has an agent owner, no blocker, every dependency done and no run already queued";
    const waiting = st.last ? waitingOnBlockers(st.last) : 0;
    return <span className="row nowrap" style={{ gap: 8 }}>
      {st.last && <span className="va-sub" style={waiting ? { color: "var(--caution)" } : undefined} title={`last queue ${st.last.id}${waiting ? `: it runs again when a blocker on ${st.last.items.filter((i) => i.state === "blocked").map((i) => i.taskId).join(", ")} is resolved` : ""}`}>{lastQueueLine(st.last)}</span>}
      <Button tier="primary" icon="play" disabled={!st.eligible || st.stopped} title={st.stopped ? STOPPED : why} onClick={a.run(() => startQueue(dept.id))}>Start fixing{st.eligible ? ` · ${st.eligible}` : ""}</Button>
      {st.stopped && <span className="va-sub stopped-note">{STOPPED}</span>}
      <Err err={a.err} />
    </span>;
  }
  return <span className="row nowrap" style={{ gap: 8 }}>
    <span className="small" style={{ color: st.stopped ? "var(--nogo)" : st.planHeld || st.paused ? "var(--caution)" : "var(--fg-1)" }} title={`queue ${st.queue.id}, started by ${nameOf(s, st.queue.createdBy)}`}>{st.line}</span>
    {st.paused ? <Button small tier="write" icon="play" onClick={move("queue.resumed")}>Resume</Button>
      : <Button small title="nothing new starts; a live run finishes" onClick={move("queue.paused")}>Pause</Button>}
    <Button small tier="danger" icon="stop" title="cancels what has not started; a live run finishes unless you stop it in its task" onClick={move("queue.stopped")}>Stop</Button>
    <Err err={a.err} />
  </span>;
}

/** The open queue's tasks, in their order, with where each stands. */
export function QueueItems({ s, dept }: { s: Snapshot; dept: Department }) {
  const live = useLiveRuns(); const st = fixState(s, dept.id, live); const [all, setAll] = useState(false);
  if (st.kind !== "active") return null;
  const q = st.queue; const SHOWN = 8; const items = all ? q.items : q.items.slice(0, SHOWN);
  const why = (runId: string | null, note: string | null) => live.find((r) => r.id === runId && r.state === "queued")?.note ?? note;
  return <Panel title={<>Work queue <span className="mono" style={{ textTransform: "none", letterSpacing: 0 }}>{q.id}</span></>} right={st.line} status={st.stopped ? "nogo" : st.planHeld || st.paused ? "caution" : undefined} className="tight">
    <div>{items.map((it) => { const t = taskById(s, it.taskId); const run = s.runs.find((r) => r.id === it.runId);
      return <div key={it.taskId} className="va-line" onClick={() => openTask(it.taskId)} title={t?.outcome}>
        <Pill s={ITEM[it.state].s}>{ITEM[it.state].label}</Pill>
        <span className="tt">{t?.title ?? it.taskId}</span>
        <span className="muted small ellipsis" style={{ maxWidth: 320 }}>{[run && run.agentId !== t?.ownerId ? nameOf(s, run.agentId) : t?.ownerId ? nameOf(s, t.ownerId) : null, why(it.runId, it.note)].filter(Boolean).join(" · ")}</span>
        <span className="mono dim">{t?.priority} {it.taskId}</span>
      </div>; })}</div>
    {q.items.length > items.length && <button className="small ghost" onClick={() => setAll(true)}>show {q.items.length - items.length} more</button>}
  </Panel>;
}
