// Company goal roll-up (OPERATING-MODEL §2.4): each company goal -> its department objectives -> their tasks by status.
// The Founder's Office manages them (achieved / dropped / reactivate, new company goal); Town Hall shows them read-only.
import { useState } from "react";
import { Button, Empty, Field, Pill, TextArea } from "../components";
import { navigate } from "../lib/routes";
import { nameOf } from "../lib/select";
import { append, useSnapshot } from "../lib/store";
import type { Goal, Snapshot, Status, TaskStatus } from "../lib/types";
import { DeptLink, ErrLine, plural, useAct } from "./ceo-kit";

const GOAL_STATUS: Record<Goal["status"], Status | undefined> = { active: undefined, achieved: "go", dropped: "unknown" };
const ORDER: TaskStatus[] = ["todo", "in_progress", "blocked", "in_review", "done", "cancelled"];

/** The goal and every goal under it (objectives, projects). */
function subtree(s: Snapshot, id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew;) { grew = false; for (const g of s.goals) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) { out.add(g.id); grew = true; } }
  return out;
}
function countTasks(s: Snapshot, goals: Set<string>) {
  const c: Partial<Record<TaskStatus, number>> = {}; let total = 0;
  for (const t of s.tasks) if (t.goalId && goals.has(t.goalId)) { c[t.status] = (c[t.status] ?? 0) + 1; total++; }
  return { c, total };
}
export function StatusCounts({ c, total }: { c: Partial<Record<TaskStatus, number>>; total: number }) {
  if (!total) return <span className="vb-counts">no tasks yet</span>;
  return <span className="vb-counts">{ORDER.filter((k) => c[k]).map((k) => <span key={k} className={k === "blocked" ? "c-caution" : k === "in_review" ? "c-hold" : ""}><b>{c[k]}</b> {k === "blocked" ? "in review" : k === "in_review" ? "awaiting sign-off" : k.replace("_", " ")}</span>)}</span>;
}

function GoalBlock({ g, manage }: { g: Goal; manage: boolean }) {
  const s = useSnapshot(); const { err, act } = useAct();
  const objectives = s.goals.filter((x) => x.parentId === g.id);
  const all = countTasks(s, subtree(s, g.id));
  const direct = countTasks(s, new Set([g.id]));
  const set = (status: Goal["status"], note: string) => act(() => append("goal.updated", { id: g.id, status, note }));
  return <div className="col gap-s" style={{ paddingBottom: 12, borderBottom: "1px solid var(--hair)" }}>
    <div className="row nowrap" style={{ alignItems: "flex-start" }}>
      <div className="col gap-s" style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ rowGap: 2 }}><b style={{ fontSize: 13.5, fontWeight: 600 }}>{g.title}</b>{g.status !== "active" && <Pill s={GOAL_STATUS[g.status]}>{g.status}</Pill>}<span className="mono muted" style={{ fontSize: 10.5, whiteSpace: "nowrap" }}>{g.id}</span></div>
        <div className="small" style={{ color: "var(--fg-1)" }}>{g.outcome}</div>
      </div>
      {manage && <div className="row nowrap" style={{ flex: "none" }}>
        {g.status === "active"
          ? <><Button small tier="write" icon="check" onClick={() => set("achieved", "marked achieved by the founder")}>Achieved</Button><Button small tier="danger" onClick={() => set("dropped", "dropped by the founder")}>Drop</Button></>
          : <Button small tier="write" onClick={() => set("active", "reactivated by the founder")}>Reactivate</Button>}
      </div>}
    </div>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <span className="small muted">{all.total ? `${all.c.done ?? 0} of ${plural(all.total, "task")} done` : "no tasks yet"} · {plural(objectives.length, "department objective")}</span>
      <StatusCounts {...all} />
    </div>
    {objectives.map((o) => { const n = countTasks(s, subtree(s, o.id)); return <div key={o.id} className="vb-line click" onClick={() => o.departments[0] && navigate({ name: "dept", id: o.departments[0] })} title={`${o.title} · owner ${nameOf(s, o.ownerId)}`}>
      <span className="m" style={{ width: 92 }}>{o.departments.map((d) => <DeptLink key={d} id={d} />)}</span>
      <span className="t">{o.title}</span>
      {o.status !== "active" && <Pill s={GOAL_STATUS[o.status]}>{o.status}</Pill>}
      <StatusCounts {...n} />
    </div>; })}
    {direct.total > 0 && <div className="vb-line"><span className="m" style={{ width: 92 }}>direct</span><span className="t muted">tasks filed on the company goal itself</span><StatusCounts {...direct} /></div>}
    {g.successCriteria.length > 0 && <details style={{ margin: 0 }}><summary className="small">Success criteria ({g.successCriteria.length})</summary><ul className="vb-crit">{g.successCriteria.map((c, i) => <li key={i}>{c}</li>)}</ul></details>}
    <ErrLine err={err} />
  </div>;
}

function NewGoal({ onDone }: { onDone: () => void }) {
  const [title, setTitle] = useState(""); const [outcome, setOutcome] = useState(""); const [crit, setCrit] = useState(""); const { err, act } = useAct();
  const create = () => act(async () => {
    await append("goal.created", { title: title.trim(), outcome: outcome.trim(), level: "company", departments: [], successCriteria: crit.split("\n").map((x) => x.trim()).filter(Boolean) });
    onDone();
  });
  return <div className="col gap-m" style={{ padding: 12, border: "1px solid var(--ice-line)", borderRadius: "var(--radius-sm)" }}>
    <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What the company commits to" autoFocus /></Field>
    <Field label="Outcome"><TextArea rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What is true when it is achieved" /></Field>
    <Field label="Success criteria" hint="One per line. Executives turn the goal into department objectives."><TextArea rows={3} value={crit} onChange={(e) => setCrit(e.target.value)} /></Field>
    <div className="row"><Button tier="primary" disabled={!title.trim() || !outcome.trim()} onClick={create}>Create company goal</Button><Button onClick={onDone}>Cancel</Button></div>
    <ErrLine err={err} />
  </div>;
}

/** Company goals, active first. `manage` adds the status controls and the "New company goal" form. */
export function CompanyGoals({ manage = false }: { manage?: boolean }) {
  const s = useSnapshot(); const [adding, setAdding] = useState(false);
  const rank = { active: 0, achieved: 1, dropped: 2 } as const;
  const goals = s.goals.filter((g) => g.level === "company").sort((a, b) => rank[a.status] - rank[b.status] || a.createdAt.localeCompare(b.createdAt));
  return <div className="col gap-m">
    {manage && !adding && <div className="row"><Button small onClick={() => setAdding(true)}>New company goal</Button></div>}
    {adding && <NewGoal onDone={() => setAdding(false)} />}
    {goals.length ? goals.map((g) => <GoalBlock key={g.id} g={g} manage={manage} />) : <Empty>No company goals yet.{manage ? " Set the first one to give the departments direction." : ""}</Empty>}
  </div>;
}
