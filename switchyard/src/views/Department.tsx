// Department workspace, route dept{id, tab}. Header: name, group, mission, who leads it, core's health
// verdict with Start fixing beside it (dept-fix.tsx: the department work queue and its tasks), and the open counts. Tabs: Team, Goals, Tasks (dept-tasks.tsx), Conversations, Resources and Deliverables.
// Writes act as the founder; refusals show inline.
import { useState } from "react";
import { Avatar, Button, Empty, Panel, Pill, Select, StatusTag, Tabs, Time, ViewHead } from "../components";
import { navigate, openTask } from "../lib/routes";
import { agentById, channelMessages, deptAgents, deptById, deptOfItem, deptStats, directReports, goalRollup, isOpenTask, nameOf, type DeptStats } from "../lib/select";
import { useSnapshot } from "../lib/store";
import { authorityOf } from "../lib/work";
import type { Agent, Department as Dept, Snapshot } from "../lib/types";
import { QueueItems, StartFixing } from "./dept-fix";
import TaskBoard from "./dept-tasks";
import { BlockerCard, DeliverableCard, Err, FileDoc, Person, PresenceMark, Progress, TaskLine, TaskLink, Thread, Who, useAct, write } from "./task-kit";

const HEALTH_WORD = { go: "GREEN", caution: "AMBER", nogo: "RED", unknown: "—", hold: "HOLD" } as const;

export default function Department({ id, tab }: { id: string; tab?: string }) {
  const s = useSnapshot(); const dept = deptById(s, id);
  if (!dept) return <div className="view"><ViewHead title="Department" sub={id} /><Empty>No department “{id}” in org/roster.json.</Empty></div>;
  const st = deptStats(s, id);
  const deliverables = s.deliverables.filter((d) => s.tasks.some((t) => t.id === d.taskId && t.department === id));
  const tabs = [
    { id: "team", label: "Team", n: st.agents.length },
    { id: "goals", label: "Goals", n: s.goals.filter((g) => g.level !== "company" && g.departments.includes(id)).length },
    { id: "tasks", label: "Tasks", n: st.openTasks },
    { id: "conversations", label: "Conversations", n: channelMessages(s, `dept:${id}`).length },
    { id: "resources", label: "Resources" },
    { id: "deliverables", label: "Deliverables", n: deliverables.length },
  ];
  const active = tabs.some((t) => t.id === tab) ? tab! : "team";
  return <div className="view">
    <ViewHead title={dept.name} sub={`${dept.group} · ${dept.id}`} right={<><StartFixing s={s} dept={dept} /><AuthorityBadge s={s} id={id} /><span title={healthWhy(s, id, st)}><StatusTag s={st.health} label={st.quiet && st.health === "go" ? "GREEN · QUIET" : HEALTH_WORD[st.health]} /></span></>} />
    <Header s={s} dept={dept} st={st} />
    <QueueItems s={s} dept={dept} />
    <Tabs tabs={tabs} active={active} onChange={(t) => navigate({ name: "dept", id, tab: t })} />
    {active === "team" && <Team s={s} dept={dept} />}
    {active === "goals" && <Goals s={s} dept={dept} />}
    {active === "tasks" && <TaskBoard s={s} dept={dept} />}
    {active === "conversations" && <Conversations s={s} dept={dept} />}
    {active === "resources" && <Resources s={s} dept={dept} />}
    {active === "deliverables" && <Deliverables s={s} deliverables={deliverables} />}
  </div>;
}

/** Autonomous / Supervised, next to health: whether this department decides and acts on its own (runs get the
 * full-access profile) or routes to the founder, and whether the master STOP is holding it. */
function AuthorityBadge({ s, id }: { s: Snapshot; id: string }) {
  const auto = authorityOf(s.settings, id) === "autonomous";
  const paused = s.settings.autonomyPaused;
  const title = auto
    ? `Autonomous: this department decides and acts to the final deliverable without waiting for the founder; runs take the full-access profile.${paused ? " Stopped now: every session is stopped (top bar)." : ""}`
    : `Supervised: decisions and blockers come to the founder as usual; runs stay sandboxed.${paused ? " Stopped now: every session is stopped (top bar)." : ""}`;
  return <span title={title}><Pill s={paused ? "nogo" : auto ? "data" : undefined}>{auto ? "Autonomous" : "Supervised"}{paused ? " · stopped" : ""}</Pill></span>;
}

/** core's verdict in words (store.mjs health()): red = an open S1 item; amber = open blockers, blocked tasks or a decision waiting on the founder. */
function healthWhy(s: Snapshot, id: string, st: DeptStats): string {
  if (st.health === "nogo") return "Red: an open S1 blocker or decision";
  if (st.health === "caution") {
    const why = [st.openBlockers && `${st.openBlockers} open blocker${st.openBlockers > 1 ? "s" : ""}`, st.blockedTasks && `${st.blockedTasks} blocked task${st.blockedTasks > 1 ? "s" : ""}`,
      s.decisions.some((q) => q.status === "open" && q.department === id && q.routedTo === s.founderId) && "a decision waiting on the founder"].filter(Boolean);
    return `Amber: ${why.join(", ") || "open items"}`;
  }
  return st.quiet ? "Green: nothing open and nobody working" : "Green: no blockers, no blocked tasks, nothing waiting on the founder";
}

function Header({ s, dept, st }: { s: Snapshot; dept: Dept; st: DeptStats }) {
  const auto = s.settings.autonomy[dept.id] === "auto"; const { err, run } = useAct();
  const stat = (n: number, l: string, cls = "") => <div className="va-stat"><b className={n ? cls : ""}>{n}</b><span>{l}</span></div>;
  const report = st.lastReport;
  return <Panel>
    <div className="va-head">
      <div className="col gap-s" style={{ minWidth: 0 }}>
        {dept.mission && <p className="va-text" style={{ color: "var(--fg)", fontSize: 13.5 }}>{dept.mission}</p>}
        <div className="row" style={{ gap: "var(--s4)" }}>
          <div style={{ minWidth: 220, maxWidth: 320 }}>{st.executive
            ? <Person id={st.executive.id} s={s} sub={`${st.executive.title} · reports to the founder`} />
            : <Person id={s.founderId} s={s} sub={`Led by the founder · ${directReports(s, s.founderId).filter((a) => a.department === dept.id).length} managers report to the founder`} />}</div>
          <div className="va-sub ellipsis" style={{ flex: 1, minWidth: 0 }} title={report?.text}>{report
            ? <>Latest report <Time ts={report.ts} />: <span style={{ color: "var(--fg-1)" }}>{(report.text.split("\n").find((l) => /^health:/i.test(l.trim())) ?? report.text.split("\n").find((l) => l.trim()) ?? "").trim()}</span></>
            : "No executive report yet."}</div>
        </div>
        {/* An autonomous department's run requests start on their own (core/queue.mjs isAutonomousRun): the pace lever only matters when supervised. */}
        {authorityOf(s.settings, dept.id) === "autonomous" ? <div className="row"><span className="va-sub" title="An autonomous department's queued run requests start on their own, within the concurrency limit; STOP in the top bar stops them">Agent runs: <b style={{ color: "var(--fg-1)", fontWeight: 500 }}>start on their own (autonomous)</b></span></div> : <div className="row">
          <span className="va-sub" title="Whether queued run requests for this department start on their own (auto) or wait for the founder (manual)">Agent runs: <b style={{ color: "var(--fg-1)", fontWeight: 500 }}>{auto ? "start automatically" : "started by the founder"}</b></span>
          <Button small tier={auto ? "write" : "danger"} title={auto ? "queued run requests wait for the founder" : "queued run requests start on their own, within the run budget and the concurrency limit"} onClick={run(() => write("settings.updated", { key: `autonomy.${dept.id}`, value: auto ? "manual" : "auto" }))}>{auto ? "Switch to manual" : "Allow automatic runs"}</Button>
          <Err err={err} />
        </div>}
      </div>
      <div className="va-stats">
        {stat(st.agents.length, "agents")}{stat(st.presence.working, "working")}{stat(st.openTasks, "open tasks")}{stat(st.unassigned, "unassigned", "c-caution")}
        {stat(st.blockedTasks, "blocked", "c-nogo")}{stat(st.openBlockers, "blockers", "c-caution")}{stat(st.openDecisions, "decisions", "c-caution")}{stat(st.pendingReviews, "in review", "c-hold")}
      </div>
    </div>
  </Panel>;
}

// ------------------------------------------------------------------ team
function Member({ a, s, size }: { a: Agent; s: Snapshot; size?: number }) {
  const task = s.presence[a.id]?.taskId;
  return <Person id={a.id} s={s} size={size} right={<span className="row nowrap gap-s" style={{ flex: "none" }}>{task && <TaskLink id={task} s={s} />}<PresenceMark s={s} id={a.id} /></span>} />;
}
function Team({ s, dept }: { s: Snapshot; dept: Dept }) {
  const agents = deptAgents(s, dept.id); const here = new Set(agents.map((a) => a.id));
  const exec = dept.executive !== s.founderId ? agentById(s, dept.executive) ?? null : null;
  const managers = (exec ? directReports(s, exec.id) : agents.filter((a) => a.reportsTo === s.founderId)).filter((a) => here.has(a.id));
  const placed = new Set([exec?.id, ...managers.flatMap((m) => [m.id, ...directReports(s, m.id).map((e) => e.id)])]);
  const others = agents.filter((a) => !placed.has(a.id));
  if (!agents.length) return <Empty>No agents in this department yet (org/roster.json).</Empty>;
  return <div className="col gap-m">
    <Panel title={exec ? "Executive" : "Leader"} className="tight">
      <div style={{ maxWidth: 560 }}>{exec ? <Member a={exec} s={s} size={34} /> : <Person id={s.founderId} s={s} size={34} sub={`Founder · leads ${dept.name} directly; its managers report to the founder`} />}</div>
    </Panel>
    <div className="grid g3 start">
      {managers.map((m) => { const team = directReports(s, m.id).filter((e) => here.has(e.id)); const busy = [m, ...team].filter((x) => s.presence[x.id]?.state === "working").length;
        return <Panel key={m.id} title="Manager" right={`${team.length} reports${busy ? ` · ${busy} working` : ""}`} className="tight">
          <Member a={m} s={s} size={30} />
          {team.length > 0 && <div style={{ borderTop: "1px solid var(--hair)", marginTop: 6, paddingTop: 4 }}>{team.map((e) => <Member key={e.id} a={e} s={s} size={24} />)}</div>}
        </Panel>; })}
    </div>
    {others.length > 0 && <Panel title="Outside the reporting tree" className="tight">{others.map((a) => <Member key={a.id} a={a} s={s} />)}</Panel>}
  </div>;
}

// ------------------------------------------------------------------ goals
function Goals({ s, dept }: { s: Snapshot; dept: Dept }) {
  const mine = s.goals.filter((g) => g.level !== "company" && g.departments.includes(dept.id)); const ids = new Set(mine.map((g) => g.id));
  const rolls = goalRollup(s, mine.filter((g) => !g.parentId || !ids.has(g.parentId)));
  const companyIds = [...new Set(mine.map((g) => g.parentId).filter((x): x is string => Boolean(x)))];
  const company = s.goals.filter((g) => g.level === "company" && companyIds.includes(g.id));
  const directives = s.directives.filter((x) => !x.departments.length || x.departments.includes(dept.id)).slice(-6).reverse();
  const flat = (r: (typeof rolls)[number]): (typeof rolls)[number][] => [r, ...r.children.flatMap(flat)];
  return <div className="grid g32 start">
    <Panel title="Department objectives" right={`${mine.length}`}>
      {rolls.length ? <div className="list">{rolls.flatMap(flat).map(({ goal: g, tasks, pct }) => {
        const own = s.tasks.filter((t) => t.goalId === g.id);
        const parent = g.parentId ? s.goals.find((x) => x.id === g.parentId) : null;
        return <div key={g.id} className="item" style={{ flexDirection: "column", gap: 6 }}>
          <div className="row nowrap" style={{ width: "100%" }}><b className="ellipsis" style={{ color: "var(--fg)", fontWeight: 600 }}>{g.title}</b><span className="right mono dim">{g.id}</span></div>
          <div className="va-meta"><span>{g.level}</span><span>·</span><span>{g.status}</span><span>·</span><span>owner <Who id={g.ownerId} s={s} /></span></div>
          {parent && <div className="va-sub">Serves the company goal “{parent.title}”</div>}
          <p className="va-text">{g.outcome}</p>
          <div className="row nowrap" style={{ width: "100%" }}><div style={{ flex: 1 }}><Progress pct={pct} /></div><span className="mono tiny muted">{tasks.done}/{tasks.total} tasks done{tasks.blocked ? ` · ${tasks.blocked} blocked` : ""}</span></div>
          {g.successCriteria.length > 0 && <ul className="small" style={{ margin: 0, color: "var(--fg-1)" }}>{g.successCriteria.map((c, i) => <li key={i}>{c}</li>)}</ul>}
          {own.length > 0 && <div style={{ width: "100%" }}>{own.map((t) => <TaskLine key={t.id} t={t} s={s} />)}</div>}
        </div>; })}</div> : <Empty>No department objectives yet. The executive sets them with switchyard goal create --level department.</Empty>}
    </Panel>
    <div className="col">
      <Panel title="Company goals served">
        {company.length ? <div className="list">{company.map((g) => { const r = goalRollup(s, [g])[0];
          return <div key={g.id} className="col gap-s" style={{ padding: "4px 0" }}>
            <b style={{ color: "var(--fg)", fontWeight: 600 }}>{g.title}</b><p className="va-text small">{g.outcome}</p>
            <div className="row nowrap"><div style={{ flex: 1 }}><Progress pct={r.pct} /></div><span className="mono tiny muted">{r.pct == null ? "no tasks" : `${r.pct}%`}</span></div>
          </div>; })}</div> : <Empty>No objective here links to a company goal yet.</Empty>}
      </Panel>
      <Panel title="Direction from the founder" right={`${directives.length}`}>
        {directives.length ? <div className="list">{directives.map((x) => <div key={x.id} className="col gap-s"><p className="va-text">{x.text}</p><span className="va-sub"><Time ts={x.ts} /> · {x.departments.length ? x.departments.map((d) => deptById(s, d)?.name ?? d).join(", ") : "all departments"}</span></div>)}</div> : <Empty>No directives for this department.</Empty>}
      </Panel>
    </div>
  </div>;
}

// ------------------------------------------------------------------ conversations
function Conversations({ s, dept }: { s: Snapshot; dept: Dept }) {
  const tasks = s.tasks.filter((t) => t.department === dept.id);
  const threads = tasks.map((t) => ({ t, msgs: channelMessages(s, `task:${t.id}`) })).filter((x) => x.msgs.length)
    .sort((a, b) => b.msgs[b.msgs.length - 1].seq - a.msgs[a.msgs.length - 1].seq).slice(0, 16);
  return <div className="grid g32 start">
    <Panel title={<>Department channel <span className="mono" style={{ textTransform: "none", letterSpacing: 0 }}>dept:{dept.id}</span></>}>
      <Thread key={dept.id} channel={`dept:${dept.id}`} tasks={tasks.filter(isOpenTask)} empty="Nobody has posted in this department yet." />
    </Panel>
    <Panel title="Recent task threads" right={`${threads.length}`}>
      {threads.length ? <div className="list">{threads.map(({ t, msgs }) => { const m = msgs[msgs.length - 1];
        return <div key={t.id} className="item clickable" style={{ flexDirection: "column", gap: 4 }} onClick={() => openTask(t.id)}>
          <div className="row nowrap" style={{ width: "100%" }}><span className="ellipsis" style={{ color: "var(--fg)", fontWeight: 500 }}>{t.title}</span><span className="right mono tiny muted">{msgs.length}</span></div>
          <div className="va-sub ellipsis" style={{ width: "100%" }}><b style={{ color: "var(--fg-1)", fontWeight: 500 }}>{nameOf(s, m.actor)}</b> <Time ts={m.ts} />: {m.text.replace(/\s+/g, " ")}</div>
        </div>; })}</div> : <Empty>No task has a thread yet.</Empty>}
    </Panel>
  </div>;
}

// ------------------------------------------------------------------ resources
function RoleResources({ a, s }: { a: Agent; s: Snapshot }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary title={`${a.dir}/RESOURCES.md`}><Avatar name={a.name} size={20} /><span style={{ flex: "none" }}>{a.name}</span><span className="muted small ellipsis">{a.title}</span>{s.access[a.id]?.length ? <span className="right pill data">{s.access[a.id].length} grant{s.access[a.id].length > 1 ? "s" : ""}</span> : null}</summary>
    {open && <FileDoc path={`${a.dir}/RESOURCES.md`} />}
    {open && s.access[a.id]?.length ? <div className="va-sub" style={{ marginTop: 8 }}>Granted beyond read-only: {s.access[a.id].map((g) => g.scope).join(", ")}</div> : null}
  </details>;
}
function Resources({ s, dept }: { s: Snapshot; dept: Dept }) {
  const agents = deptAgents(s, dept.id);
  const requests = s.blockers.filter((b) => b.status === "open" && (b.kind === "resource" || b.kind === "access") && deptOfItem(s, b) === dept.id);
  const grants = agents.flatMap((a) => (s.access[a.id] ?? []).map((g) => ({ a, g })));
  const path = `${dept.dir}/DEPARTMENT.md`;
  return <div className="grid g32 start">
    <div className="col">
      <Panel title="Department resources and assets" right={<button className="small ghost" onClick={() => navigate({ name: "library", path })}>open DEPARTMENT.md</button>}>
        <FileDoc path={path} pick={/asset|resource/i} missing={<>The charter is not written yet: <span className="mono">{path}</span></>} />
      </Panel>
      <Panel title="Each role's RESOURCES.md" right={`${agents.length} roles`}>
        {agents.length ? agents.map((a) => <RoleResources key={a.id} a={a} s={s} />) : <Empty>No agents yet.</Empty>}
      </Panel>
    </div>
    <div className="col">
      <Panel title="Open resource and access requests" right={`${requests.length}`} status={requests.length ? "caution" : undefined}>
        {requests.length ? <div className="list">{requests.map((b) => <BlockerCard key={b.id} b={b} s={s} />)}</div> : <Empty>Nobody is waiting on a resource or access.</Empty>}
      </Panel>
      <Panel title="Access grants" right={`${grants.length}`}>
        {grants.length ? <div className="list">{grants.map(({ a, g }) => <GrantRow key={`${a.id}:${g.scope}`} a={a} g={g} s={s} />)}</div>
          : <Empty>Everyone here is read-only on company code (the default).</Empty>}
        <Grant agents={agents} />
      </Panel>
    </div>
  </div>;
}
function GrantRow({ a, g, s }: { a: Agent; g: { scope: string; note: string; ts: string; by: string }; s: Snapshot }) {
  const { err, run } = useAct();
  return <div className="item" style={{ flexDirection: "column", gap: 4 }}>
    <div className="row nowrap" style={{ width: "100%" }}><Who id={a.id} s={s} /><span className="right" /><Button small tier="danger" onClick={run(() => write("access.revoked", { agentId: a.id, scope: g.scope, note: "revoked from the department workspace" }))}>Revoke</Button></div>
    <span className="mono" style={{ overflowWrap: "anywhere" }}>{g.scope}</span>
    <span className="va-sub">{g.note ? `${g.note} · ` : ""}granted by {nameOf(s, g.by)} <Time ts={g.ts} /></span>
    <Err err={err} />
  </div>;
}
function Grant({ agents }: { agents: Agent[] }) {
  const [agent, setAgent] = useState(""); const [scope, setScope] = useState(""); const [note, setNote] = useState(""); const { err, run } = useAct();
  return <div className="col gap-s" style={{ marginTop: "var(--s3)", paddingTop: "var(--s3)", borderTop: "1px solid var(--hair)" }}>
    <span className="va-k">Grant access · recorded, revocable</span>
    <div className="row nowrap">
      <span className="va-fill"><Select value={agent} onChange={setAgent} options={[{ value: "", label: "agent…" }, ...agents.map((a) => ({ value: a.id, label: `${a.name} · ${a.title}` }))]} /></span>
      <input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="write:docs or bash:npm test" style={{ width: 210 }} />
    </div>
    <div className="row nowrap">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why, and for how long" style={{ flex: 1, minWidth: 0 }} />
      <Button tier="danger" disabled={!agent || !scope.trim()} onClick={run(async () => { await write("access.granted", { agentId: agent, scope: scope.trim(), note: note.trim() }); setScope(""); setNote(""); })}>Grant</Button>
    </div>
    <Err err={err} />
  </div>;
}

// ------------------------------------------------------------------ deliverables
function Deliverables({ s, deliverables }: { s: Snapshot; deliverables: Snapshot["deliverables"] }) {
  const waiting = deliverables.filter((d) => d.status === "submitted").reverse(); const done = deliverables.filter((d) => d.status !== "submitted").reverse();
  if (!deliverables.length) return <Empty>No deliverables yet. Agents submit them with switchyard deliver.</Empty>;
  return <div className="grid g2 start">
    <Panel title="Awaiting review" right={`${waiting.length}`} status={waiting.length ? "hold" : undefined}>{waiting.length ? <div className="list">{waiting.map((d) => <DeliverableCard key={d.id} d={d} s={s} showTask />)}</div> : <Empty>Nothing waiting.</Empty>}</Panel>
    <Panel title="Reviewed" right={`${done.length}`}>{done.length ? <div className="list">{done.map((d) => <DeliverableCard key={d.id} d={d} s={s} showTask />)}</div> : <Empty>Nothing reviewed yet.</Empty>}</Panel>
  </div>;
}
