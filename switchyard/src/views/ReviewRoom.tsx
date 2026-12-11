// Review Room, two tabs. Reviews: every deliverable awaiting review, grouped by its reviewer (the founder's first, then the
// busiest reviewers). Each shows its evidence (summary, links, checks) beside the task's outcome and done criteria. The founder
// reviews their own items here; another reviewer's item is theirs to review, so the founder's override sits behind a fold (core
// allows the founder on any deliverable). Sessions: every agent session, high level to low, with the live session
// docked under it (review-sessions.tsx).
import { useState } from "react";
import { Panel, Pill, Tabs, Time, ViewHead } from "../components";
import { agentById, isPendingReview, nameOf, taskById } from "../lib/select";
import { useSnapshot } from "../lib/store";
import type { Deliverable } from "../lib/types";
import { DeliverableBody, DeptLink, ReviewForm, TaskLink, TaskPill, Who, plural } from "./ceo-kit";
import Sessions, { useSessions } from "./review-sessions";
import { KillSwitch } from "./ceo-levers";

const TAB = "switchyard.review.tab";
type Tab = "reviews" | "sessions";
const readTab = (): Tab => { try { return localStorage.getItem(TAB) === "sessions" ? "sessions" : "reviews"; } catch { return "reviews"; } };

export default function ReviewRoom() {
  const s = useSnapshot(); const data = useSessions();
  const [tab, setTabState] = useState<Tab>(readTab);
  const setTab = (t: string) => { setTabState(t as Tab); try { localStorage.setItem(TAB, t); } catch { /* a convenience */ } };
  const pending = s.deliverables.filter(isPendingReview).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const groups = new Map<string, Deliverable[]>();
  for (const d of pending) (groups.get(d.reviewer) ?? groups.set(d.reviewer, []).get(d.reviewer)!).push(d);
  const order = [...groups.keys()].sort((a, b) => Number(b === s.founderId) - Number(a === s.founderId) || groups.get(b)!.length - groups.get(a)!.length || nameOf(s, a).localeCompare(nameOf(s, b)));
  const mine = groups.get(s.founderId)?.length ?? 0;
  const m = data.summary; const active = m.running + m.queued + m.waiting;
  const tabs = <Tabs active={tab} onChange={setTab} tabs={[{ id: "reviews", label: "Reviews", n: pending.length }, { id: "sessions", label: "Sessions", n: active }]} />;
  if (tab === "sessions") return <div className="view rs-view">
    <ViewHead title="Review Room" sub="Every agent session: what it is, where it came from, who works it and where it stands" right={<KillSwitch small from="the Review Room" />} />
    {tabs}
    <Sessions data={data} />
  </div>;
  return <div className="view">
    <ViewHead title="Review Room" sub={pending.length ? `${plural(pending.length, "deliverable")} awaiting review · ${mine ? `${mine} yours` : "none yours"}` : "Nothing is waiting for review"} right={<KillSwitch small from="the Review Room" />} />
    {tabs}
    {!pending.length && <div className="vb-calm">Nothing is waiting for review. Submitted deliverables appear here, grouped by who reviews them.</div>}
    {pending.length > 0 && !mine && <div className="vb-calm">None of these is yours to review: each waits on the submitter's manager. You can still review any of them in their place.</div>}
    {order.map((r) => { const a = agentById(s, r); return <div key={r} className="col gap-m">
      <div className="row nowrap" style={{ paddingBottom: 6, borderBottom: "1px solid var(--hair-2)" }}>
        <span className="label">{r === s.founderId ? "Yours to review" : <>Waiting on {nameOf(s, r)}{a && <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}> · {a.title}</span>}</>}</span>
        <span className="right muted small">{plural(groups.get(r)!.length, "deliverable")}</span>
      </div>
      {groups.get(r)!.map((d) => <ReviewCard key={d.id} d={d} />)}
    </div>; })}
  </div>;
}

function ReviewCard({ d }: { d: Deliverable }) {
  const s = useSnapshot(); const t = taskById(s, d.taskId); const by = agentById(s, d.submittedBy);
  const mine = d.reviewer === s.founderId;
  return <Panel title={<span className="ellipsis" style={{ textTransform: "none", letterSpacing: 0, fontSize: 13, color: "var(--fg)", fontWeight: 500 }}>{d.title}</span>} status={mine ? "hold" : undefined}
    right={<><span>{d.id}</span><Time ts={d.createdAt} /></>}>
    <div className="col gap-m">
      <div className="row small muted">
        <span>by <Who id={d.submittedBy} />{by && ` · ${by.title}`}</span>
        {t && <><span>·</span><DeptLink id={t.department} /><span>·</span><TaskLink id={t.id} full /><TaskPill status={t.status} /></>}
        {t?.priority && <Pill>{t.priority}</Pill>}
      </div>
      <DeliverableBody d={d} />
      {mine ? <ReviewForm d={d} />
        : <details style={{ margin: 0 }}><summary className="small">Review in place of {nameOf(s, d.reviewer)}</summary><ReviewForm d={d} /></details>}
    </div>
  </Panel>;
}
