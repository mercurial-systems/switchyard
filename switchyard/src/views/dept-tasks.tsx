// Department Tasks tab: the board (todo, in progress, blocked, in review, done), an owner filter, and "New task",
// which appends task.created as the founder with outcome, done criteria, owner, priority and optional goal, dependencies
// and collaborating departments. Clicking a card opens the task drawer.
import { useState } from "react";
import { Avatar, Button, Field, Panel, Select, TextArea } from "../components";
import { openTask } from "../lib/routes";
import { deptAgents, nameOf } from "../lib/select";
import type { Department, Snapshot, Task } from "../lib/types";
import { BOARD, Err, PriPill, TASK_STATUS, useAct, write } from "./task-kit";

const PRI = { P0: 0, P1: 1, P2: 2, P3: 3 } as const;
const DONE_SHOWN = 12;

export default function TaskBoard({ s, dept }: { s: Snapshot; dept: Department }) {
  const [owner, setOwner] = useState("all"); const [form, setForm] = useState(false); const [allDone, setAllDone] = useState(false);
  const tasks = s.tasks.filter((t) => t.department === dept.id);
  const owners = [...new Set(tasks.map((t) => t.ownerId).filter((x): x is string => Boolean(x)))];
  const shown = tasks.filter((t) => owner === "all" || (owner === "none" ? !t.ownerId : t.ownerId === owner));
  const cancelled = shown.filter((t) => t.status === "cancelled").length;
  return <div className="col gap-m">
    <div className="row">
      <span style={{ flex: "0 0 280px" }} className="va-fill"><Select value={owner} onChange={setOwner} options={[{ value: "all", label: "All owners" }, { value: "none", label: "Unassigned" }, ...owners.map((o) => ({ value: o, label: nameOf(s, o) }))]} /></span>
      <span className="va-sub">{shown.length} task{shown.length === 1 ? "" : "s"}{cancelled ? ` · ${cancelled} cancelled (hidden)` : ""}</span>
      <span className="right" /><Button tier={form ? "read" : "write"} icon={form ? "x" : undefined} onClick={() => setForm(!form)}>{form ? "Close form" : "New task"}</Button>
    </div>
    {form && <NewTask s={s} dept={dept} onDone={() => setForm(false)} />}
    <div className="va-board">
      {BOARD.map((st) => {
        let col = shown.filter((t) => t.status === st);
        col = st === "done" ? col.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : col.sort((a, b) => PRI[a.priority] - PRI[b.priority] || a.createdAt.localeCompare(b.createdAt));
        const more = st === "done" && !allDone ? Math.max(0, col.length - DONE_SHOWN) : 0;
        return <div key={st} className="va-col">
          <h4>{TASK_STATUS[st].label}<span className="n">{col.length}</span></h4>
          {col.slice(0, col.length - more).map((t) => <Card key={t.id} t={t} s={s} />)}
          {more > 0 && <button className="small ghost" onClick={() => setAllDone(true)}>show {more} more</button>}
          {!col.length && <span className="tiny dim" style={{ padding: "4px 2px" }}>none</span>}
        </div>;
      })}
    </div>
  </div>;
}

function Card({ t, s }: { t: Task; s: Snapshot }) {
  const open = (n: number, what: string) => (n ? <span title={what}>{n} {what}</span> : null);
  const blockers = s.blockers.filter((b) => b.taskId === t.id && b.status === "open").length;
  return <div className="va-card" data-sy-id="task.card" data-task={t.id} role="button" tabIndex={0} onClick={() => openTask(t.id)} onKeyDown={(e) => { if (e.key === "Enter") openTask(t.id); }} title={t.outcome}>
    <div className="t">{t.title}</div>
    <div className="va-meta"><PriPill p={t.priority} /><span className="mono">{t.id}</span>{t.request && <span title={`requested by ${t.request.fromDepartment}`}>from {s.roster.departments.find((d) => d.id === t.request!.fromDepartment)?.name ?? t.request.fromDepartment}</span>}</div>
    <div className="va-meta">
      {t.ownerId ? <><Avatar name={nameOf(s, t.ownerId)} size={16} /><span className="ellipsis" style={{ color: "var(--fg-1)", maxWidth: "100%" }}>{nameOf(s, t.ownerId)}</span></> : <span className="c-caution">unassigned</span>}
    </div>
    {(blockers || t.deliverableIds.length || t.collaborators.length) ? <div className="va-meta">{open(blockers, blockers > 1 ? "blockers" : "blocker")}{open(t.deliverableIds.length, t.deliverableIds.length > 1 ? "deliverables" : "deliverable")}{open(t.collaborators.length, t.collaborators.length > 1 ? "collaborators" : "collaborator")}</div> : null}
  </div>;
}

function NewTask({ s, dept, onDone }: { s: Snapshot; dept: Department; onDone: () => void }) {
  const [f, setF] = useState({ title: "", outcome: "", done: "", owner: "", priority: "P2", goal: "", deps: "", collab: [] as string[] });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const { err, run } = useAct();
  const people = [...deptAgents(s, dept.id).map((a) => ({ value: a.id, label: `${a.name} · ${a.title}` })), { value: s.founderId, label: `${s.roster.ceo.name} · ${s.roster.ceo.title}` }];
  const goals = s.goals.filter((g) => g.status === "active" && (g.level === "company" || g.departments.includes(dept.id)));
  const create = run(async () => {
    const ev = await write("task.created", {
      title: f.title.trim(), outcome: f.outcome.trim(), department: dept.id, priority: f.priority,
      doneCriteria: f.done.split("\n").map((x) => x.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean),
      dependsOn: f.deps.split(/[\s,]+/).filter(Boolean), collaborators: f.collab,
      ...(f.owner ? { ownerId: f.owner } : {}), ...(f.goal ? { goalId: f.goal } : {}),
    });
    onDone(); openTask(String((ev.data as { id: string }).id));
  });
  return <Panel title={`New ${dept.name} task · as the founder`}>
    <div className="grid g2" style={{ gap: "var(--s3)" }}>
      <div className="span2"><Field label="Title"><input value={f.title} onChange={(e) => set("title")(e.target.value)} placeholder="What has to happen, in one line" autoFocus /></Field></div>
      <Field label="Outcome" hint="What is true when this is finished"><TextArea rows={3} value={f.outcome} onChange={(e) => set("outcome")(e.target.value)} /></Field>
      <Field label="Done criteria" hint="One per line; at least one"><TextArea rows={3} value={f.done} onChange={(e) => set("done")(e.target.value)} /></Field>
      <Field label="Owner" hint="Left empty, it lands in the executive's queue"><Select value={f.owner} onChange={set("owner")} options={[{ value: "", label: "unassigned" }, ...people]} /></Field>
      <Field label="Priority"><Select value={f.priority} onChange={set("priority")} options={["P0", "P1", "P2", "P3"]} /></Field>
      <Field label="Goal (optional)"><Select value={f.goal} onChange={set("goal")} options={[{ value: "", label: "none" }, ...goals.map((g) => ({ value: g.id, label: `${g.level === "company" ? "Company · " : ""}${g.title}` }))]} /></Field>
      <Field label="Depends on (optional)" hint="Task ids, separated by spaces or commas"><input value={f.deps} onChange={(e) => set("deps")(e.target.value)} placeholder="T-XXXXXX" /></Field>
      {/* a div, not <Field>'s <label>: a label would forward clicks on its caption to the first chip */}
      <div className="span2 field"><span className="label">Collaborating departments (optional)</span>
        <div className="va-chips">{s.roster.departments.filter((d) => d.id !== dept.id).map((d) => { const on = f.collab.includes(d.id);
          return <button key={d.id} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => setF((x) => ({ ...x, collab: on ? x.collab.filter((c) => c !== d.id) : [...x.collab, d.id] }))}>{d.name}</button>; })}</div>
      </div>
    </div>
    <div className="row" style={{ marginTop: "var(--s3)" }}><Err err={err} /><span className="right" /><Button onClick={onDone}>Cancel</Button><Button tier="primary" onClick={create}>Create task</Button></div>
  </Panel>;
}
