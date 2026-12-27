import { RaiseBrief } from "./Raise";
// The Founder's Office: the founder's central view, and only what needs the CEO (OPERATING-MODEL §2, ceo/CEO.md). Decision-first and
// calm: what waits on the founder sits on top as one-line items that expand to everything needed to act; direction (company
// goals), the department pulse and the record (recently approved work) follow; the levers (directive, access, settings)
// sit at the bottom behind tabs. Every write is an append() as the founder; core's refusals show inline.
import { useState, type ReactNode } from "react";
import { Dot, Empty, Icon, KV, Panel, Pill, Tabs, TextArea, Time, ViewHead, Button } from "../components";
import { navigate } from "../lib/routes";
import { HEALTH_STATUS, agentById, ceoItems, deptStats, nameOf, taskById } from "../lib/select";
import { append, useSnapshot } from "../lib/store";
import { REVIEW_SCOPE, reviewItems, reviewLabel } from "../lib/review";
import type { Blocker, Decision, Deliverable, Snapshot } from "../lib/types";
import { CompanyGoals } from "./ceo-goals";
import { execRows } from "../lib/townhall";
import "./ceo.css";
import { DeliverableBody, DeptLink, ErrLine, EvidenceLink, ReviewForm, SevPill, Sources, TaskLink, TaskPill, Who, bySeverityThenAge, clip, deptName, plural, useAct } from "./ceo-kit";
import { AccessPanel, AutonomyPanel, DirectiveForm, DirectiveList, KillSwitch, SettingsPanel } from "./ceo-levers";

export default function CeoOffice() {
  const s = useSnapshot(); const c = ceoItems(s);
  const decisions = [...c.decisions].sort(bySeverityThenAge);
  const blockers = [...c.blockers].sort(bySeverityThenAge);
  const reviews = [...c.reviews].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const s1 = [...decisions, ...blockers].some((x) => x.severity === "S1");
  const [tab, setTab] = useState("directive");
  const parts = [decisions.length && plural(decisions.length, "decision"), blockers.length && reviewItems(blockers.length), reviews.length && `${reviews.length} to sign off`].filter(Boolean);
  return <div className="view">
    <ViewHead title="Founder's Office" sub={c.count ? `Waiting on you: ${parts.join(", ")}` : "Nothing needs you right now"} right={<span className="row nowrap" style={{ gap: 12 }}><KillSwitch small from="the Founder's Office" /><span className="muted small">{s.roster.ceo.name} · {s.roster.ceo.title}{(() => { const led = s.roster.departments.filter((d) => d.executive === s.founderId).map((d) => d.name); return led.length ? ` · leads ${led.join(", ")}` : ""; })()}</span></span>} />

    <button className="vb-calm vb-asst" onClick={() => navigate({ name: "home" })} title="Open the chat with your assistant"><Icon name="spark" size={16} /><span className="grow">Talk it through with your assistant: it knows your decisions, your inbox, every task and the work plan. It proposes, you apply.</span><span className="c-data">Open the chat</span><Icon name="chevron" size={13} /></button>

    <RaiseBrief />
    {c.count === 0
      ? <div className="vb-calm"><Dot s="go" />Nothing needs you right now. No decision, review or sign-off is waiting on you. Only payments, personal information, private keys, and authority & upgrades come here; the agents clear everything else themselves.</div>
      : <Panel title="Needs you" status={s1 ? "nogo" : undefined} right={<span>{plural(c.count, "item")}</span>}>
        <div className="col gap-l">
          <Group label="Decisions" n={decisions.length} none="No decision is waiting on you.">{decisions.map((q) => <DecisionItem key={q.id} q={q} />)}</Group>
          <Group label="Needs your review" hint={REVIEW_SCOPE} n={blockers.length} none="Nothing sensitive is waiting on you.">{blockers.map((b) => <BlockerItem key={b.id} b={b} />)}</Group>
          {c.handBack.length > 0 && <div className="muted small">{plural(c.handBack.length, "older item")} from before review ({c.handBack.map((b) => b.id).join(", ")}) {c.handBack.length === 1 ? "is not a review item and goes" : "are not review items and go"} back to {c.handBack.length === 1 ? "its owner" : "their owners"} to clear {s.settings.autonomyPaused ? "when you press Resume" : "now"}.</div>}
          <Group label="Work to sign off" n={reviews.length} none="No deliverable is waiting for your sign-off.">{reviews.map((d) => <ReviewItem key={d.id} d={d} />)}</Group>
        </div>
      </Panel>}

    <div className="grid g2 start">
      <Panel title="Company goals" right={<span>{plural(s.goals.filter((g) => g.level === "company" && g.status === "active").length, "active goal")}</span>}><CompanyGoals manage /></Panel>
      <Panel title="Recently approved" right={<span>accepted by an executive or by you</span>}><Approved /></Panel>
    </div>

    <Panel title="Department pulse" right={<span>what needs attention first · red: an S1 item is open · amber: something in review or a decision with you</span>}><Pulse /></Panel>

    <Panel title="Answers in the Harness" right={<span>what sessions asked you, and what you answered</span>}><Approvals /></Panel>

    {s.autonomyActions.length > 0 && <Panel title="Autonomy actions" right={<span>privileged steps autonomous runs took — code, merges, deploys, server actions, grants, decisions</span>}><AutonomyActions /></Panel>}

    <Panel title="Levers">
      <div className="col gap-l">
        <Tabs active={tab} onChange={setTab} tabs={[{ id: "directive", label: "Issue directive", n: s.directives.length }, { id: "access", label: "Access", n: Object.values(s.access).reduce((n, g) => n + g.length, 0) }, { id: "settings", label: "Runs & autonomy" }]} />
        {tab === "directive" && <div className="grid g2 start"><DirectiveForm /><div className="col gap-s"><span className="label">Latest directives</span><DirectiveList limit={3} /></div></div>}
        {tab === "access" && <AccessPanel />}
        {tab === "settings" && <div className="col gap-l"><AutonomyPanel /><SettingsPanel /></div>}
      </div>
    </Panel>
  </div>;
}

function Group({ label, hint, n, none, children }: { label: string; hint?: string; n: number; none: string; children: ReactNode }) {
  return <div className="col gap-s">
    <span className="label">{label} {n > 0 && <span className="mono" style={{ letterSpacing: 0 }}>· {n}</span>}</span>
    {hint && <span className="muted small">{hint}</span>}
    {n ? <div className="col gap-s">{children}</div> : <span className="muted small">{none}</span>}
  </div>;
}

const From = ({ id, dept }: { id: string; dept: string | null }) => { const s = useSnapshot(); const a = agentById(s, id); return <span>{id === "system" ? "switchyard setup" : <Who id={id} />}{a && <span className="muted"> · {a.title}</span>}{dept && <> · <DeptLink id={dept} /></>}</span>; };
/** Who moved an item up and why, from its history. */
function escalationNotes(s: Snapshot, x: Decision | Blocker) {
  return x.history.filter((h) => h.type.endsWith(".escalated")).map((h, i) => <div key={i} className="small">{h.note || "escalated"} <span className="muted">· by {nameOf(s, h.actor)} · <Time ts={h.ts} /></span></div>);
}

// ------------------------------------------------------------------ decisions
function DecisionItem({ q }: { q: Decision }) {
  const s = useSnapshot(); const { err, act } = useAct();
  const OTHER = "\u0000other";
  const [pick, setPick] = useState(""); const [other, setOther] = useState(""); const [why, setWhy] = useState("");
  const choice = pick === OTHER ? other.trim() : pick;
  const decide = () => act(() => append("decision.made", { id: q.id, choice, rationale: why.trim() }));
  const recInOptions = q.recommendation != null && q.options.includes(q.recommendation);
  const t = taskById(s, q.refs?.taskId);
  const from = q.ask?.agentId ?? q.requestedBy;   // an app request is the agent's ask, recorded by the Switchyard
  return <details className="vb-item">
    <summary><span className="vb-sum"><SevPill sev={q.severity} /><span className="t">{q.title}</span><span className="m">{q.ask ? nameOf(s, from) : q.department ? deptName(s, q.department) : q.requestedBy === "system" ? "switchyard setup" : nameOf(s, q.requestedBy)} · <Time ts={q.createdAt} /></span></span></summary>
    <div className="vb-body">
      <KV plain rows={[
        ["From", <From id={from} dept={q.ask?.department ?? q.department} />],
        ["Source", <Sources text={q.source} />],
        ...(t ? [["Task", <span><TaskLink id={t.id} full /> <TaskPill status={t.status} /></span>] as [string, ReactNode]] : []),
        ...(q.escalations ? [["Escalated", <div className="col gap-s">{escalationNotes(s, q)}</div>] as [string, ReactNode]] : []),
        // Work an agent found on its round (core/rounds.mjs): a yes makes it the proposer's task by itself.
        ...(q.proposal ? [["If yes", <span>a {q.proposal.priority} task for {nameOf(s, q.proposal.ownerId)}: {q.proposal.outcome}</span>] as [string, ReactNode],
          ["Done when", <div className="col gap-s">{q.proposal.doneCriteria.map((d, i) => <span key={i}>{d}</span>)}</div>] as [string, ReactNode]] : []),
        ...(q.ask ? [["If allowed", <span>{deptName(s, q.ask.department)} can {q.ask.changes ? "make changes with" : "use"} this app. Change it any time in Connections.</span>] as [string, ReactNode]] : []),
      ]} />
      <div className="col gap-s"><span className="label">Context</span><div className="vb-text">{q.context}</div></div>
      <div className="col gap-s">
        <span className="label">Options</span>
        {q.options.map((o) => <label key={o} className={`vb-opt ${pick === o ? "on" : ""}`}><input type="radio" name={q.id} checked={pick === o} onChange={() => setPick(o)} /><span className="grow">{o}</span>{o === q.recommendation && <Pill s="data">recommended</Pill>}</label>)}
        <label className={`vb-opt ${pick === OTHER ? "on" : ""}`}><input type="radio" name={q.id} checked={pick === OTHER} onChange={() => setPick(OTHER)} /><span className="grow col gap-s">Something else{pick === OTHER && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Your decision, in one line" autoFocus />}</span></label>
      </div>
      {q.recommendation && !recInOptions && <div className="small"><span className="label">Recommendation</span> {q.recommendation}</div>}
      <div className="small"><span className="label">If nobody decides</span> <span style={{ color: "var(--fg-1)" }}>{q.ifNoDecision ?? "not stated"}</span></div>
      <TextArea rows={2} placeholder="Rationale: why this choice (recorded with the decision)" value={why} onChange={(e) => setWhy(e.target.value)} />
      <div className="row"><Button tier="primary" disabled={!choice} onClick={decide} title={choice ? "record decision.made" : "choose an option or write your own"}>Decide</Button><span className="muted tiny mono">{q.id}</span></div>
      <ErrLine err={err} />
    </div>
  </details>;
}

// ------------------------------------------------------------------ review (blocker records)
function BlockerItem({ b }: { b: Blocker }) {
  const s = useSnapshot(); const { err, act } = useAct(); const [note, setNote] = useState("");
  const t = taskById(s, b.taskId);
  const resolve = () => act(() => append("blocker.resolved", { id: b.id, resolution: note.trim() }));
  // "Send back": core has no downward routing, so the founder settles the review with their direction and tells the raiser and
  // whoever escalated it, on the task thread (else the department channel).
  const sendBack = () => act(async () => {
    const n = note.trim(); if (!n) throw new Error("write the direction you are sending back");
    await append("blocker.resolved", { id: b.id, resolution: `Sent back by the founder with direction: ${n}` });
    const channel = b.taskId ? `task:${b.taskId}` : b.department ? `dept:${b.department}` : null;
    const who = [...new Set([b.raisedBy, ...b.history.filter((h) => h.type === "blocker.escalated").map((h) => h.actor)])].filter((id) => agentById(s, id));
    if (channel) await append("message.posted", { channel, text: `${who.map((id) => `@${id}`).join(" ")} Review ${b.id} is sent back to you with direction: ${n}`.trim(), refs: { blockerId: b.id, ...(b.taskId ? { taskId: b.taskId } : {}) } });
  });
  return <details className="vb-item">
    <summary><span className="vb-sum ceo-sum"><SevPill sev={b.severity} /><span className="ceo-two"><span className="t">{t?.title ?? b.needs ?? b.summary}</span><span className="d"><span className="ceo-kind">{reviewLabel(b)}</span>{clip(b.summary.replace(/^B-[A-Z0-9]{6}('s)?\s*/, ""), 220)}</span></span><span className="m">{deptName(s, b.department)} · <Time ts={b.createdAt} /></span></span></summary>
    <div className="vb-body">
      <KV plain rows={[
        ["Needs", <b style={{ fontWeight: 500, color: "var(--fg)" }}>{b.needs}</b>],
        ["Raised by", <From id={b.raisedBy} dept={b.department} />],
        ["Source", <Sources text={b.source} />],
        ...(t ? [["Task", <span><TaskLink id={t.id} full /> <TaskPill status={t.status} /></span>] as [string, ReactNode]] : []),
        ...(b.escalations ? [["Escalated", <div className="col gap-s">{escalationNotes(s, b)}</div>] as [string, ReactNode]] : []),
      ]} />
      <TextArea rows={2} placeholder="What you approved or decided, or your direction (send back)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="row">
        <Button tier="write" icon="check" disabled={!note.trim()} onClick={resolve} title="approve it with this note; the task goes back to its owner and into the work">Approve &amp; return to work</Button>
        <Button tier="write" icon="back" disabled={!note.trim()} onClick={sendBack} title="close it with your direction and post the direction to the task thread">Send back with direction</Button>
        <span className="muted tiny mono">{b.id}</span>
      </div>
      <ErrLine err={err} />
    </div>
  </details>;
}

// ------------------------------------------------------------------ reviews
function ReviewItem({ d }: { d: Deliverable }) {
  const s = useSnapshot();
  return <details className="vb-item">
    <summary><span className="vb-sum"><Pill s="hold">review</Pill><span className="t">{d.title}</span><span className="m">{nameOf(s, d.submittedBy)} · {deptName(s, agentById(s, d.submittedBy)?.department ?? taskById(s, d.taskId)?.department)} · <Time ts={d.createdAt} /></span></span></summary>
    <div className="vb-body"><DeliverableBody d={d} /><ReviewForm d={d} /></div>
  </details>;
}

// ------------------------------------------------------------------ record
/** Every answer the founder gave to a session's question in the Harness, newest first: the approval record. */
function Approvals() {
  const s = useSnapshot(); const xs = [...s.approvals].reverse().slice(0, 12);
  if (!xs.length) return <Empty>No answers yet. When a session asks you something in the Harness, your answer is recorded here.</Empty>;
  return <table className="dense vb-t"><thead><tr><th className="fit">When</th><th className="fit">Agent</th><th className="fit">Run</th><th>Question</th><th>Answer</th></tr></thead><tbody>
    {xs.map((x) => <tr key={x.id} className={x.agentId ? "click" : ""} onClick={() => x.agentId && navigate({ name: "agent", id: x.agentId })}>
      <td className="fit"><Time ts={x.ts} /></td><td className="fit">{x.agentId ? <Who id={x.agentId} /> : <span className="muted">your session</span>}</td>
      <td className="fit mono">{x.runId ? (x.runId) : "—"}</td><td className="x" title={x.question}>{x.question}</td><td className="x" title={x.answer} style={{ color: "var(--fg)" }}>{x.answer}</td>
    </tr>)}
  </tbody></table>;
}

/** Every privileged step an autonomous run took, newest first: the autonomy record (autonomy.action). */
function AutonomyActions() {
  const s = useSnapshot(); const xs = [...s.autonomyActions].reverse().slice(0, 15);
  return <table className="dense vb-t"><thead><tr><th className="fit">When</th><th className="fit">Who</th><th className="fit">Kind</th><th>What</th><th className="fit">Target</th></tr></thead><tbody>
    {xs.map((x) => <tr key={x.id} className={x.agentId ? "click" : ""} onClick={() => x.agentId && navigate({ name: "agent", id: x.agentId })}>
      <td className="fit"><Time ts={x.ts} /></td><td className="fit">{x.agentId ? <Who id={x.agentId} /> : <span className="muted">switchyard</span>}</td>
      <td className="fit"><Pill s={x.kind === "deploy" || x.kind === "merge" ? "hold" : "data"}>{x.kind}</Pill></td>
      <td className="x" title={x.summary} style={{ color: "var(--fg)" }}>{x.summary}</td><td className="fit mono tiny">{x.target || "—"}</td>
    </tr>)}
  </tbody></table>;
}

function Approved() {
  const s = useSnapshot(); const xs = s.ceo.recentlyApproved;
  if (!xs.length) return <Empty>Nothing approved yet. Work accepted by an executive or by you appears here with its evidence.</Empty>;
  return <div className="col gap-s">{xs.map((d, i) => <div key={d.id} className="col gap-s" style={{ paddingTop: i ? 10 : 0, borderTop: i ? "1px solid var(--hair)" : 0 }}>
    <div className="row nowrap"><b className="ellipsis" style={{ fontWeight: 500 }}>{d.title}</b><span className="right muted tiny"><Time ts={d.reviewedAt} /></span></div>
    <div className="small muted"><Who id={d.submittedBy} /> · <TaskLink id={d.taskId} /> · approved by {nameOf(s, d.reviewedBy)}{d.note ? ` · “${clip(d.note, 80)}”` : ""}</div>
    <div className="vb-links">{d.links.map((l, j) => <EvidenceLink key={j} link={l} />)}</div>
  </div>)}</div>;
}

/** The report's one line: the reason on its Health line, else its first line that is not the "<Dept> — <date>" header. */
function excerpt(text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const h = lines.find((l) => /^health:/i.test(l));
  if (h) return h.replace(/^health:\s*(green|amber|red)?\s*[—–-]?\s*/i, "") || h;   // the colour is the dot / pill
  return lines.find((l) => !/\s[—-]\s*\d{4}-\d{2}-\d{2}\s*$/.test(l)) ?? lines[0] ?? "";
}
function healthWhy(s: Snapshot, id: string) {
  const open = [...s.blockers, ...s.decisions].filter((x) => x.status === "open" && x.department === id);
  const st = deptStats(s, id);
  const parts = [
    open.filter((x) => x.severity === "S1").length && plural(open.filter((x) => x.severity === "S1").length, "open S1 item"),
    open.filter((x) => x.severity === "S2").length && plural(open.filter((x) => x.severity === "S2").length, "open S2 item"),
    st.openBlockers && `${st.openBlockers} in review`, st.blockedTasks && `${plural(st.blockedTasks, "task")} in review`,
    s.decisions.filter((q) => q.status === "open" && q.department === id && q.routedTo === s.founderId).length && "a decision waiting on you",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "no open S1/S2 items and nothing in review";
}
function Pulse() {
  const s = useSnapshot(); const [all, setAll] = useState(false);
  const rows = new Map(execRows(s).map((r) => [r.dept, r]));
  const order = [...s.ceo.pulse].sort((x, y) => (rows.get(y.department)?.attention ?? 0) - (rows.get(x.department)?.attention ?? 0) || x.name.localeCompare(y.name));
  const quiet = order.filter((p) => (rows.get(p.department)?.attention ?? 0) === 0).length;
  const shown = all || order.length <= 10 ? order : order.slice(0, Math.max(8, order.length - quiet));
  const num = (n: number, cls = "") => <td className={`num fit ${n ? cls : "ceo-zero"}`}>{n || "–"}</td>;
  return <div className="col gap-s">
    <table className="dense vb-t ceo-pulse"><thead><tr><th className="fit" /><th className="fit">Department</th><th className="fit">Executive</th><th>Latest</th><th className="num fit">Open</th><th className="num fit">In review</th><th className="num fit">Sign-off</th><th className="num fit">Review items</th><th className="num fit">Decisions</th></tr></thead><tbody>
      {shown.map((p) => { const st = deptStats(s, p.department); const r = rows.get(p.department); const contra = p.statedHealth && p.statedHealth !== p.health; return <tr key={p.department} className="click" onClick={() => navigate({ name: "dept", id: p.department })} title={`${p.name}: ${healthWhy(s, p.department)}`}>
        <td className="fit"><Dot s={HEALTH_STATUS[p.health]} title={`${p.health}: ${healthWhy(s, p.department)}`} /></td>
        <td className="fit" style={{ color: "var(--fg)" }}>{p.name}</td>
        <td className="fit">{p.executive === s.founderId ? "you" : nameOf(s, p.executive)}</td>
        <td className="x" title={p.report?.text}>{p.report
          ? <>{contra && <Pill s={HEALTH_STATUS[p.statedHealth!]} title="the health the executive stated in the report differs from the Switchyard verdict">says {p.statedHealth}</Pill>} {excerpt(p.report.text)} <span className="muted">· <Time ts={p.report.ts} /></span></>
          : <span className="ceo-latest">{healthWhy(s, p.department).replace(/^no open S1\/S2 items and nothing in review$/, "all clear")}<span className="muted">{r?.lastActive ? <> · active <Time ts={r.lastActive} /></> : " · no activity yet"}{r ? ` · ${plural(r.people, "person", "people")}` : ""}</span></span>}</td>
        {num(st.openTasks)}{num(st.blockedTasks, "c-caution")}{num(st.inReview)}{num(st.openBlockers)}{num(st.openDecisions)}
      </tr>; })}
    </tbody></table>
    {shown.length < order.length && <button className="ceo-more" onClick={() => setAll(true)}>Show the {order.length - shown.length} quiet {order.length - shown.length === 1 ? "department" : "departments"}</button>}
    {all && order.length > 10 && <button className="ceo-more" onClick={() => setAll(false)}>Show only what needs attention</button>}
  </div>;
}
