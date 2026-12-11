// The task drawer, opened from anywhere with openTask(id): one task end to end. Start work (task-work.tsx), title, department, owner
// (reassign), status (change), priority, outcome, done criteria, dependencies, collaborators, the task:<id> thread,
// deliverables (the founder reviews those routed to them), linked blockers and decisions, handoff, and the full history.
// Every write is appended as the founder; core/rules.mjs refusals show inline under the control that caused them.
import { useState } from "react";
import { Button, Drawer, Empty, Icon, Pill, Select, Time } from "../components";
import { navigate } from "../lib/routes";
import { deptAgents, nameOf, runTokens, taskById } from "../lib/select";
import { useSnapshot } from "../lib/store";
import type { Snapshot, Task, TaskStatus } from "../lib/types";
import { BlockerCard, DecisionCard, DeliverableCard, Err, PriPill, Sec, TASK_STATUS, TaskLine, TaskPill, Thread, Who, deptName, useAct, write } from "./task-kit";
import StartWork from "./task-work";

// The founder may set these directly; in_review is reached only by submitting a deliverable (core refuses it here).
const SETTABLE: TaskStatus[] = ["todo", "in_progress", "blocked", "done", "cancelled"];

export default function TaskDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useSnapshot(); const t = taskById(s, id);
  if (!t) return <Drawer title="Task" sub={id} onClose={onClose}><Empty>Task {id} is not in the Switchyard record.</Empty></Drawer>;
  const goal = t.goalId ? s.goals.find((g) => g.id === t.goalId) : null;
  const deliverables = s.deliverables.filter((d) => d.taskId === t.id).reverse();
  const blockers = s.blockers.filter((b) => b.taskId === t.id).sort((a, b) => Number(b.status === "open") - Number(a.status === "open"));
  const decisions = s.decisions.filter((q) => q.refs?.taskId === t.id).sort((a, b) => Number(b.status === "open") - Number(a.status === "open"));
  const deps = t.dependsOn.map((x) => taskById(s, x) ?? x);
  const blocking = s.tasks.filter((x) => x.dependsOn.includes(t.id));
  const runs = s.runs.filter((r) => r.taskId === t.id).reverse();
  const goDept = (d: string) => { onClose(); navigate({ name: "dept", id: d }); };

  return <Drawer title="Task" sub={<span className="mono">{t.id}</span>} right={<TaskPill st={t.status} />} onClose={onClose} width={640}>
    <div className="col gap-s">
      <h2 style={{ fontSize: 17, lineHeight: 1.3, color: "var(--fg)" }}>{t.title}</h2>
      <div className="va-meta">
        <PriPill p={t.priority} />
        <a href="#" onClick={(e) => { e.preventDefault(); goDept(t.department); }}>{deptName(s, t.department)}</a>
        <span>·</span><span>owner <Who id={t.ownerId} s={s} /></span>
        <span>·</span><span>created by {nameOf(s, t.createdBy)} <Time ts={t.createdAt} /></span>
      </div>
      {goal && <div className="va-sub">Goal: <span style={{ color: "var(--fg-1)" }}>{goal.title}</span> <span className="mono dim">{goal.id}</span></div>}
      {t.request && <div className="va-sub">Requested by {deptName(s, t.request.fromDepartment)} ({nameOf(s, t.request.by)}): lands unassigned with the {deptName(s, t.department)} executive.</div>}
    </div>

    <StartWork t={t} s={s} onLeave={onClose} focusOwner={() => document.querySelector<HTMLSelectElement>(`#owner-${t.id} select`)?.focus()} />

    <Controls key={`c-${t.id}`} t={t} s={s} />

    <Sec>Outcome</Sec>
    <p className="va-text">{t.outcome}</p>

    <Sec n={t.doneCriteria.length}>Done criteria</Sec>
    {/* ponytail: no per-criterion event exists, so the boxes tick together when the task is done (approved deliverable). */}
    <div>{t.doneCriteria.map((c, i) => <div key={i} className="va-check"><span className="va-box">{t.status === "done" && <Icon name="check" size={10} />}</span><span>{c}</span></div>)}</div>

    {(deps.length > 0 || blocking.length > 0) && <>
      <Sec n={deps.length}>Depends on</Sec>
      {deps.length ? <div>{deps.map((d) => typeof d === "string" ? <div key={d} className="va-sub mono">{d} (not found)</div> : <TaskLine key={d.id} t={d} s={s} />)}</div> : <Empty>Nothing.</Empty>}
      {blocking.length > 0 && <><div className="va-k" style={{ marginTop: 4 }}>Waiting on this task</div><div>{blocking.map((d) => <TaskLine key={d.id} t={d} s={s} />)}</div></>}
    </>}

    <Repos t={t} />

    <Sec n={t.collaborators.length}>Collaborators</Sec>
    {t.collaborators.length ? <div className="va-chips">{t.collaborators.map((c) => <button key={c} className="small" onClick={() => goDept(c)}>{deptName(s, c)}</button>)}</div> : <Empty>Only {deptName(s, t.department)}.</Empty>}

    <Sec n={deliverables.length}>Deliverables</Sec>
    {deliverables.length ? <div className="list">{deliverables.map((d) => <DeliverableCard key={d.id} d={d} s={s} />)}</div> : <Empty>Nothing submitted yet. The owner submits with switchyard deliver {t.id}.</Empty>}

    {(blockers.length > 0 || decisions.length > 0) && <>
      <Sec n={blockers.length + decisions.length}>Blockers and decisions</Sec>
      <div className="list">
        {blockers.map((b) => <BlockerCard key={b.id} b={b} s={s} showTask={false} />)}
        {decisions.map((q) => <DecisionCard key={q.id} q={q} s={s} />)}
      </div>
    </>}

    <Sec n={s.messages.filter((m) => m.channel === `task:${t.id}`).length}>Thread</Sec>
    <Thread key={`t-${t.id}`} channel={`task:${t.id}`} refs={{ taskId: t.id }} empty="No messages on this task yet." />

    <Sec n={t.handoffs.length}>Handoff</Sec>
    {t.handoffs.map((h, i) => <div key={i} className="va-sub">
      <Time ts={h.ts} /> · {nameOf(s, h.actor)} handed it from {deptName(s, h.fromDepartment)} to {deptName(s, h.toDepartment)}{h.toOwnerId ? ` (${nameOf(s, h.toOwnerId)})` : ""}: <span style={{ color: "var(--fg-1)" }}>{h.note}</span>
    </div>)}
    <Handoff key={`h-${t.id}`} t={t} s={s} />

    {runs.length > 0 && <>
      <Sec n={runs.length}>Agent runs</Sec>
      <div>{runs.map((r) => <div key={r.id} className="va-meta" style={{ padding: "3px 0" }}>
        <span className="mono">{r.id}</span><Who id={r.agentId} s={s} /><Pill s={r.status === "running" ? "data" : r.status === "lost" ? "caution" : undefined}>{r.status}</Pill>
        <Time ts={r.startedAt ?? r.requestedAt} />{r.costUsd != null && <span className="mono">${r.costUsd.toFixed(2)}</span>}{r.tokens != null && <span className="mono" title={runTokens(r)?.detail}>{runTokens(r)?.short}{r.cacheRead ? <span className="dim"> +{Math.round(r.cacheRead / 1000)}k cached</span> : null}</span>}{r.exitCode != null && <span className="mono">exit {r.exitCode}</span>}
        {r.runtime === "harness" && r.sessionId && <a href="#" title="this run's Harness session, in the agent's profile" onClick={(e) => { e.preventDefault(); onClose(); navigate({ name: "agent", id: r.agentId }); }}>session</a>}
      </div>)}</div>
    </>}

    <Sec n={t.history.length}>History</Sec>
    <table className="dense"><tbody>{[...t.history].reverse().map((h, i) => <tr key={i}>
      <td className="fit"><Time ts={h.ts} /></td><td className="fit">{nameOf(s, h.actor)}</td><td className="fit mono dim">{h.type}</td><td style={{ color: "var(--fg-1)" }}>{h.note}</td>
    </tr>)}</tbody></table>
  </Drawer>;
}

/** Owner and status, both as the founder. */
function Controls({ t, s }: { t: Task; s: Snapshot }) {
  const people = [...deptAgents(s, t.department).map((a) => ({ value: a.id, label: `${a.name} · ${a.title}` })), { value: s.founderId, label: `${s.roster.ceo.name} · ${s.roster.ceo.title}` }];
  const [owner, setOwner] = useState(t.ownerId ?? ""); const [status, setStatus] = useState<string>(""); const [note, setNote] = useState("");
  const a = useAct(); const b = useAct();
  return <div className="grid g2" style={{ gap: "var(--s3)" }}>
    <div className="col gap-s">
      <span className="va-k">Owner</span>
      <div className="row nowrap">
        <span className="va-fill" id={`owner-${t.id}`}><Select value={owner} onChange={setOwner} options={[{ value: "", label: "choose an owner…" }, ...people]} /></span>
        <Button tier="write" disabled={!owner || owner === t.ownerId} onClick={a.run(() => write("task.assigned", { id: t.id, ownerId: owner }))}>Assign</Button>
      </div>
      <Err err={a.err} />
    </div>
    <div className="col gap-s">
      <span className="va-k">Status · now {TASK_STATUS[t.status].label}</span>
      <div className="row nowrap">
        <span className="va-fill"><Select value={status} onChange={setStatus} options={[{ value: "", label: "change to…" }, ...SETTABLE.filter((x) => x !== t.status).map((x) => ({ value: x, label: TASK_STATUS[x].label }))]} /></span>
        <Button tier={status === "cancelled" ? "danger" : "write"} disabled={!status} onClick={b.run(async () => { await write("task.status", { id: t.id, status, note: note.trim() }); setStatus(""); setNote(""); })}>Set</Button>
      </div>
      {status && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "done" ? "Why it is done without a review (required)" : "Note (optional)"} />}
      <Err err={b.err} />
    </div>
  </div>;
}

/** Hand the task to another department, optionally to a named owner there, with a note. */
function Handoff({ t, s }: { t: Task; s: Snapshot }) {
  const [to, setTo] = useState(""); const [owner, setOwner] = useState(""); const [note, setNote] = useState(""); const { err, run } = useAct();
  const depts = s.roster.departments.filter((d) => d.id !== t.department);
  return <div className="col gap-s">
    <div className="row nowrap">
      <span className="va-fill"><Select value={to} onChange={(v) => { setTo(v); setOwner(""); }} options={[{ value: "", label: "hand off to department…" }, ...depts.map((d) => ({ value: d.id, label: d.name }))]} /></span>
      <span className="va-fill"><Select value={owner} disabled={!to} onChange={setOwner} options={[{ value: "", label: "executive assigns" }, ...(to ? deptAgents(s, to) : []).map((a) => ({ value: a.id, label: `${a.name} · ${a.title}` }))]} /></span>
    </div>
    <div className="row nowrap">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Handoff note: what the receiving department needs to know" style={{ flex: 1, minWidth: 0 }} />
      <Button tier="write" disabled={!to} onClick={run(async () => { await write("task.handoff", { id: t.id, toDepartment: to, ...(owner ? { toOwnerId: owner } : {}), note: note.trim() }); setTo(""); setOwner(""); setNote(""); })}>Hand off</Button>
    </div>
    <Err err={err} />
  </div>;
}

/** The repos the task changes: each is a shared working folder (~/Documents/switchyard-work/<repo>) its code runs
 * take turns in, on branch switchyard/<id>. the founder (or the owner's chain) sets the list; the owner can add one mid-run. */
function Repos({ t }: { t: Task }) {
  const repos = t.repos ?? []; const [v, setV] = useState(repos.join(", ")); const { err, run } = useAct();
  const next = v.split(/[\s,]+/).filter(Boolean);
  const same = next.join(",") === repos.join(",");
  return <>
    <Sec n={repos.length}>Repos</Sec>
    <div className="row nowrap" style={{ gap: 8 }}>
      <input style={{ flex: 1, minWidth: 0 }} value={v} onChange={(e) => setV(e.target.value)} placeholder="folder names under the company code, e.g. web-app" disabled={t.status === "done" || t.status === "cancelled"} />
      <Button small tier="write" disabled={same} onClick={run(() => write("task.repos", { id: t.id, repos: next }))}>Save</Button>
    </div>
    <div className="va-sub">{repos.length ? <>Code runs work in the shared folder of each, on branch <span className="mono">switchyard/{t.id}</span>, one task at a time per repo.</> : "None: an autonomous run that needs a code change names its repo (switchyard task status --repo) and continues once it is checked out."}</div>
    <Err err={err} />
  </>;
}
