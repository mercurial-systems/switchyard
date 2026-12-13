// Coordination Hub · the request board: work one department asked another for (or shares with it, or handed to it),
// in four columns from asked to delivered, and the founder's own "Ask another department" form. A founder's ask is a
// task in the receiving department with the asking one as collaborator: it lands unassigned with that executive.
import { useState } from "react";
import { Avatar, Button, Icon, Select, TextArea, Time } from "../components";
import { openTask } from "../lib/routes";
import { append, useSnapshot } from "../lib/store";
import type { Snapshot, Task } from "../lib/types";
import { COLUMNS, columnOf, originOf, type Column } from "../lib/hub";
import { ErrLine, useAct } from "./ceo-kit";
import { GROUP_HUE } from "./hub-map";

export function DeptChip({ s, id }: { s: Snapshot; id?: string | null }) {
  const d = s.roster.departments.find((x) => x.id === id);
  if (!d) return <span className="hub-chip">{id ?? "—"}</span>;
  const hue = GROUP_HUE[Math.max(0, s.roster.groups.indexOf(d.group)) % GROUP_HUE.length];
  return <span className="hub-chip"><i style={{ background: hue }} />{d.name}</span>;
}
const nameOf = (s: Snapshot, id?: string | null) => (!id ? "" : id === s.founderId ? "the founder" : s.roster.agents.find((a) => a.id === id)?.name ?? id);

export default function HubBoard({ tasks, focus }: { tasks: Task[]; focus: string }) {
  const s = useSnapshot();
  const [asking, setAsking] = useState(false);
  const month = Date.now() - 30 * 86400_000;
  const cols = new Map<Column, Task[]>(COLUMNS.map((c) => [c.id, []]));
  for (const t of tasks) { const c = columnOf(t); if (!c || (c === "delivered" && Date.parse(t.updatedAt) < month)) continue; cols.get(c)!.push(t); }
  for (const l of cols.values()) l.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return <section className="hub-sec">
    <div className="hub-sec-h">
      <div><h2>Requests between departments</h2><p>Work one department asked another for, shares with it or handed over, from the ask to the delivery.</p></div>
      <Button tier={asking ? "read" : "primary"} icon={asking ? "x" : "plus"} onClick={() => setAsking((v) => !v)}>{asking ? "Close" : "Ask another department"}</Button>
    </div>
    {asking && <AskForm s={s} focus={focus} onDone={() => setAsking(false)} />}
    <div className="hub-board">{COLUMNS.map((c) => { const list = cols.get(c.id)!; return <div key={c.id} className={`hub-col c-${c.id}`}>
      <div className="hub-col-h" title={c.hint}><span>{c.label}</span><b>{list.length}</b></div>
      {list.length ? list.slice(0, 12).map((t) => <Card key={t.id} s={s} t={t} />) : <div className="hub-col-empty">{EMPTY[c.id]}</div>}
      {list.length > 12 && <div className="hub-col-more">and {list.length - 12} more</div>}
    </div>; })}</div>
  </section>;
}
const EMPTY: Record<Column, string> = {
  requested: "Nothing waiting for an owner. A new ask lands here until the receiving executive assigns it.",
  accepted: "Nothing accepted and waiting to start.",
  doing: "No cross-department work is moving right now.",
  delivered: "Nothing delivered across departments in the last 30 days.",
};

function Card({ s, t }: { s: Snapshot; t: Task }) {
  const from = originOf(t); const exec = s.roster.departments.find((d) => d.id === t.department)?.executive;
  const status = t.status === "blocked" ? "In review" : t.status === "in_review" ? "Awaiting sign-off" : t.status === "in_progress" ? "Working" : null;
  return <button className={`hub-card st-${t.status}`} onClick={() => openTask(t.id)} title={t.outcome}>
    <div className="hub-card-route"><DeptChip s={s} id={from} /><Icon name="forward" size={12} /><DeptChip s={s} id={t.department} />
      <span className="right">{t.priority && <span className={`hub-pri ${t.priority}`}>{t.priority}</span>}</span></div>
    <div className="hub-card-t">{t.title}</div>
    <div className="hub-card-f">
      {t.ownerId ? <><Avatar id={t.ownerId} name={nameOf(s, t.ownerId)} size={20} /><span>{nameOf(s, t.ownerId)}</span></>
        : <span className="dim">No owner yet · {nameOf(s, exec)} assigns it</span>}
      <span className="right">{status && <span className={`hub-st ${t.status}`}>{status}</span>}<Time ts={t.updatedAt} /></span>
    </div>
  </button>;
}

function AskForm({ s, focus, onDone }: { s: Snapshot; focus: string; onDone: () => void }) {
  const depts = s.roster.departments;
  const [from, setFrom] = useState(focus || ""); const [to, setTo] = useState("");
  const [title, setTitle] = useState(""); const [outcome, setOutcome] = useState(""); const [done, setDone] = useState(""); const [pri, setPri] = useState("P2");
  const { err, act } = useAct();
  const criteria = done.split("\n").map((x) => x.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
  const ok = from && to && from !== to && title.trim() && outcome.trim() && criteria.length;
  const opts = (none: string) => [{ value: "", label: none }, ...s.roster.groups.flatMap((g) => depts.filter((d) => d.group === g).map((d) => ({ value: d.id, label: `${d.name} · ${g}` })))];
  const toExec = depts.find((d) => d.id === to)?.executive;
  const send = () => act(async () => {
    await append("task.created", { title: title.trim(), outcome: outcome.trim(), doneCriteria: criteria, department: to, collaborators: [from], priority: pri });
    setTitle(""); setOutcome(""); setDone(""); onDone();
  });
  return <div className="hub-ask">
    <div className="hub-ask-route">
      <label><span>On behalf of</span><Select value={from} onChange={setFrom} options={opts("Choose a department")} /></label>
      <Icon name="forward" size={16} />
      <label><span>Ask</span><Select value={to} onChange={setTo} options={opts("Choose who does the work")} /></label>
      <label className="pri"><span>Priority</span><Select value={pri} onChange={setPri} options={["P0", "P1", "P2", "P3"]} /></label>
    </div>
    <input className="hub-ask-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What do you need from them? e.g. “Expose batch status in the explorer API”" maxLength={160} />
    <div className="hub-ask-two">
      <TextArea rows={3} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="The outcome: what is true when this is done, and why the asking team needs it" />
      <TextArea rows={3} value={done} onChange={(e) => setDone(e.target.value)} placeholder={"How we know it is done, one per line\nThe endpoint returns batch status\nThe explorer shows it"} />
    </div>
    <div className="hub-ask-f">
      <span className="dim">{to ? <>It lands in {depts.find((d) => d.id === to)?.name}'s queue without an owner; {nameOf(s, toExec)} assigns it. {from && depts.find((d) => d.id === from)?.name} is kept on it as a collaborator.</> : "Pick the department that will do the work."}</span>
      <Button tier="primary" icon="send" disabled={!ok} onClick={send}>Send the request</Button>
    </div>
    {from && to && from === to && <div className="dim small">Pick two different departments: work inside one department is a normal task.</div>}
    <ErrLine err={err} />
  </div>;
}
