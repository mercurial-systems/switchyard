// Coordination Hub: work that crosses departments (OPERATING-MODEL §6). Cross-department tasks (requested by another
// department, with collaborators, or handed off), the handoff history, and the hub channel. One department filter
// applies to all three.
import { useState } from "react";
import { Empty, Panel, Select, Time, ViewHead } from "../components";
import { openTask } from "../lib/routes";
import { agentById, crossDeptTasks, isOpenTask, nameOf, taskById } from "../lib/select";
import { useSnapshot } from "../lib/store";
import type { Handoff, Message, Snapshot, Task } from "../lib/types";
import { Channel, DeptLink, TaskLink, TaskPill, Who, deptName, plural } from "./ceo-kit";
import { MOD_ENTER } from "../os";

const touches = (t: Task, d: string) => t.department === d || t.collaborators.includes(d) || t.request?.fromDepartment === d || t.handoffs.some((h) => h.fromDepartment === d || h.toDepartment === d);
const msgTouches = (s: Snapshot, m: Message, d: string) => {
  if (agentById(s, m.actor)?.department === d) return true;
  const t = taskById(s, m.refs?.taskId); return Boolean(t && touches(t, d));
};

function TaskTable({ tasks }: { tasks: Task[] }) {
  const s = useSnapshot();
  return <table className="dense vb-t"><thead><tr><th className="fit">Task</th><th>Title</th><th className="fit">Department</th><th className="fit">With</th><th className="fit">Owner</th><th className="fit">Status</th><th className="fit num">Handoffs</th><th className="fit">Updated</th></tr></thead><tbody>
    {tasks.map((t) => { const others = [...new Set(t.collaborators)].filter((d) => d !== t.department && d !== t.request?.fromDepartment); const from = t.handoffs[0]?.fromDepartment; return <tr key={t.id} className="click" onClick={() => openTask(t.id)}>
      <td className="fit mono">{t.id}</td>
      <td className="x" title={t.title}>{t.title}</td>
      <td className="fit"><DeptLink id={t.department} /></td>
      <td className="fit" title={others.map((d) => deptName(s, d)).join(", ")}>
        {t.request && <span className="muted">asked by <DeptLink id={t.request.fromDepartment} />{others.length > 0 && " · "}</span>}
        {others.length > 2 ? `${deptName(s, others[0])} +${others.length - 1}` : others.map((d, i) => <span key={d}>{i > 0 && ", "}<DeptLink id={d} /></span>)}
        {!t.request && !others.length && (from ? <span className="muted">from <DeptLink id={from} /></span> : <span className="muted">—</span>)}
      </td>
      <td className="fit">{t.ownerId ? <Who id={t.ownerId} /> : <span className="muted">unassigned</span>}</td>
      <td className="fit"><TaskPill status={t.status} /></td>
      <td className="fit num">{t.handoffs.length || <span className="muted">0</span>}</td>
      <td className="fit"><Time ts={t.updatedAt} /></td>
    </tr>; })}
  </tbody></table>;
}

export default function CoordinationHub() {
  const s = useSnapshot(); const [dept, setDept] = useState("");
  const cross = crossDeptTasks(s).filter((t) => !dept || touches(t, dept)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const open = cross.filter(isOpenTask), closed = cross.filter((t) => !isOpenTask(t));
  const handoffs = s.tasks.flatMap((t) => t.handoffs.map((h) => ({ ...h, taskId: t.id }))).filter((h) => !dept || h.fromDepartment === dept || h.toDepartment === dept).sort((a, b) => b.ts.localeCompare(a.ts));
  const name = dept ? deptName(s, dept) : "";
  return <div className="view">
    <ViewHead title="Coordination Hub" sub="Work that crosses departments: requests, collaborations and handoffs"
      right={<Select value={dept} onChange={setDept} options={[{ value: "", label: "All departments" }, ...s.roster.departments.map((d) => ({ value: d.id, label: d.name }))]} />} />
    <Panel title="Cross-department tasks" right={<span>{plural(open.length, "open task")}{dept ? ` touching ${name}` : ""}</span>}>
      {open.length ? <TaskTable tasks={open} /> : <Empty>{dept ? `No open cross-department work touches ${name}.` : "No open cross-department work. A department asks another with switchyard task create --dept <theirs> --with <mine>."}</Empty>}
      {closed.length > 0 && <details style={{ marginTop: 12 }}><summary className="small">Closed ({closed.length})</summary><TaskTable tasks={closed} /></details>}
    </Panel>
    <div className="grid g2 start">
      <Panel title="Handoff history" right={<span>{plural(handoffs.length, "handoff")} · newest first</span>}>
        {handoffs.length ? <div className="col gap-s">{handoffs.map((h, i) => <HandoffRow key={`${h.taskId}:${h.ts}:${i}`} h={h} first={i === 0} />)}</div>
          : <Empty>{dept ? `No handoffs to or from ${name}.` : "No task has been handed off yet."}</Empty>}
      </Panel>
      <Panel title="Hub channel" right={<span>{dept ? `filtered to ${name}` : "cross-department talk"}</span>}>
        <Channel channel="hub" filter={dept ? (m) => msgTouches(s, m, dept) : undefined} empty={dept ? `No hub messages from or about ${name}.` : "Nobody has posted in the hub yet."} placeholder={`Write to the hub as the founder… (${MOD_ENTER} posts; @id mentions an agent)`} />
      </Panel>
    </div>
  </div>;
}

function HandoffRow({ h, first }: { h: Handoff & { taskId: string }; first: boolean }) {
  const s = useSnapshot(); const t = taskById(s, h.taskId);
  return <div className="col gap-s" style={{ paddingTop: first ? 0 : 10, borderTop: first ? 0 : "1px solid var(--hair)" }}>
    <div className="row nowrap small"><TaskLink id={h.taskId} /><span className="ellipsis" style={{ color: "var(--fg)" }}>{t?.title}</span><span className="right muted tiny"><Time ts={h.ts} /></span></div>
    <div className="small muted"><DeptLink id={h.fromDepartment} />{h.fromOwnerId && ` (${nameOf(s, h.fromOwnerId)})`} → <DeptLink id={h.toDepartment} />{h.toOwnerId && ` (${nameOf(s, h.toOwnerId)})`} · by <Who id={h.actor} /></div>
    {h.note && <div className="vb-text">{h.note}</div>}
  </div>;
}
