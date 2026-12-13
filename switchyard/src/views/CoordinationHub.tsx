// Coordination Hub: where departments work together (OPERATING-MODEL §6). Everything is read from the record
// (src/lib/hub.ts), so the page shows the company's real seams even before anyone posts here: a map of which
// departments work together and how, the requests between them from ask to delivery (with the founder's own "Ask
// another department"), what waits on another department right now, the dependencies between departments' work, the
// hub channel with cross-department talk from elsewhere, and a timeline of every crossing. Clicking a department on
// the map (or choosing one at the top) focuses the whole page on it.
import { useMemo, useState } from "react";
import { Avatar, Icon, Select, Time, ViewHead } from "../components";
import { navigate, openTask } from "../lib/routes";
import { useSnapshot } from "../lib/store";
import type { Snapshot } from "../lib/types";
import {
  KIND_LABEL, STRONG, crossDeps, crossMessages, crossTasks, edges as foldEdges, isOpen, linkItems, originOf, touches, waitingOnOthers,
  type Edge, type LinkItem, type LinkKind,
} from "../lib/hub";
import HubMap, { edgeColor, kindSummary } from "./hub-map";
import HubBoard, { DeptChip } from "./hub-board";
import HubChannel from "./hub-channel";
import "./hub.css";

const DAY = 86400_000;

export default function CoordinationHub() {
  const s = useSnapshot(); const [focus, setFocus] = useState("");
  const items = useMemo(() => linkItems(s), [s]);
  const allEdges = useMemo(() => foldEdges(items), [items]);
  const cross = useMemo(() => crossTasks(s), [s]);
  const waiting = useMemo(() => waitingOnOthers(s), [s]);
  const deps = useMemo(() => crossDeps(s), [s]);
  const talk = useMemo(() => crossMessages(s), [s]);

  const f = (it: LinkItem) => !focus || touches(it, focus);
  const shownItems = (() => { const all = items.filter(f); const real = all.filter((it) => it.kind !== "names"); return real.length ? real : all; })();
  const tasks = cross.filter((t) => !focus || t.department === focus || t.collaborators.includes(focus) || originOf(t) === focus);
  const shownWaiting = waiting.filter((w) => !focus || w.from === focus || w.to === focus);
  const shownDeps = deps.filter(({ t, on }) => !focus || t.department === focus || on.department === focus);
  const active = useMemo(() => new Set(cross.filter(isOpen).flatMap((t) => [t.department, originOf(t) ?? ""]).concat(waiting.flatMap((w) => [w.from, w.to])).filter(Boolean)), [cross, waiting]);
  const month = Date.now() - 30 * DAY;
  const stats = {
    open: tasks.filter(isOpen).length,
    pairs: allEdges.filter((e) => e.strong && (!focus || e.a === focus || e.b === focus)).length,
    waiting: shownWaiting.length,
    talk: talk.filter((x) => Date.parse(x.m.ts) > month && (!focus || x.from === focus || x.to === focus)).length,
    delivered: tasks.filter((t) => t.status === "done" && Date.parse(t.updatedAt) > month).length,
  };
  const fd = s.roster.departments.find((d) => d.id === focus);

  return <div className="view hub">
    <ViewHead title="Coordination Hub" sub={fd ? `Everything ${fd.name} does with other departments` : "Where departments work together: who asks whom, what waits on whom, and what they say to each other"}
      right={<div className="hub-focus">
        {focus && <button className="hub-clear" onClick={() => setFocus("")}><Icon name="x" size={12} />All departments</button>}
        <Select value={focus} onChange={setFocus} options={[{ value: "", label: "All departments" }, ...s.roster.groups.flatMap((g) => s.roster.departments.filter((d) => d.group === g).map((d) => ({ value: d.id, label: d.name })))]} />
      </div>} />

    <div className="hub-stats">
      <Stat n={stats.open} label="open requests" hint="Cross-department work not yet delivered" tone={stats.open ? "ice" : ""} />
      <Stat n={stats.pairs} label={focus ? "departments it works with" : "pairs working together"} hint="Departments linked by requests, shared work, handoffs, dependencies or talk" />
      <Stat n={stats.waiting} label="waiting on another department" hint="Open work, reviews and decisions held in another department" tone={stats.waiting ? "caution" : ""} />
      <Stat n={stats.talk} label="cross-department messages · 30 d" hint="Messages from one department to another, anywhere in Switchyard" />
      <Stat n={stats.delivered} label="delivered across departments · 30 d" hint="Requests and shared work finished in the last 30 days" tone={stats.delivered ? "go" : ""} />
    </div>

    <div className="hub-top">
      <section className="hub-sec hub-mapbox">
        <div className="hub-sec-h"><div><h2>How departments work together</h2><p>Each line is a pair that works together; thicker means more. Click a department to focus the page on it.</p></div></div>
        <HubMap s={s} edges={allEdges} focus={focus} onFocus={setFocus} active={active} />
        <div className="hub-legend">
          <span><i style={{ background: "var(--ice)" }} />Asking for or sharing work</span>
          <span><i style={{ background: "var(--caution)" }} />Waiting on each other</span>
          <span><i style={{ background: "var(--s-violet)" }} />Talking</span>
          <span><i className="dash" />Named in each other's work</span>
          <span><i className="ring" />Open work with another department</span>
        </div>
      </section>
      <aside className="hub-sec hub-side">{fd ? <Focus s={s} id={fd.id} edges={allEdges} onFocus={setFocus} /> : <Strongest s={s} edges={allEdges} onFocus={setFocus} />}</aside>
    </div>

    <HubBoard tasks={tasks} focus={focus} />

    <div className="hub-two">
      <section className="hub-sec">
        <div className="hub-sec-h"><div><h2>Waiting on another department</h2><p>Open work that cannot move until someone in another department acts, oldest first.</p></div></div>
        {shownWaiting.length ? <div className="hub-list">{shownWaiting.map((w) => <button key={w.key} className="hub-wait" onClick={() => w.taskId && openTask(w.taskId)}>
          <div className="hub-wait-h"><DeptChip s={s} id={w.from} /><span className="dim">waits on</span><DeptChip s={s} id={w.to} /><span className="right dim">for <Age ts={w.since} /></span></div>
          <div className="hub-wait-t">{w.title}</div>
          <div className="hub-wait-f dim">{w.kind === "task" ? <>until “{w.on}” is done</> : w.kind === "blocker" ? <>needs {w.on || "an answer"}</> : <>a decision{w.on ? `: ${w.on}` : ""}</>}
            {w.holder && <span className="hub-holder"><Avatar id={w.holder} name={who(s, w.holder)} size={18} />{who(s, w.holder)}</span>}</div>
        </button>)}</div>
          : <Calm icon="check" title="Nothing is waiting on another department" sub={focus ? `${fd?.name} is not held up by anyone, and is not holding anyone up.` : "No open work, review or decision is held up across departments."} />}
      </section>
      <section className="hub-sec">
        <div className="hub-sec-h"><div><h2>Dependencies between departments</h2><p>Work in one department that waits on a task in another.</p></div></div>
        {shownDeps.length ? <div className="hub-list">{shownDeps.slice(0, 12).map(({ t, on }) => <div key={`${t.id}:${on.id}`} className="hub-dep">
          <button onClick={() => openTask(t.id)}><DeptChip s={s} id={t.department} /><span className="hub-dep-t">{t.title}</span><Status st={t.status} /></button>
          <div className="hub-dep-arrow"><Icon name="down" size={12} /><span>waits on</span></div>
          <button onClick={() => openTask(on.id)}><DeptChip s={s} id={on.department} /><span className="hub-dep-t">{on.title}</span><Status st={on.status} /></button>
        </div>)}</div>
          : <Calm icon="link" title="No work waits on another department's task" sub="When a task depends on another department's task, the pair shows here with both statuses." />}
      </section>
    </div>

    <div className="hub-two wide-left">
      <HubChannel focus={focus} />
      <section className="hub-sec">
        <div className="hub-sec-h"><div><h2>Across departments, newest first</h2><p>Every time one department met another in the record.</p></div></div>
        {shownItems.length ? <ol className="hub-tl">{shownItems.slice(0, 40).map((it, i) => <li key={`${it.kind}:${it.taskId ?? it.ref}:${it.from}:${it.to}:${i}`} className={`k-${it.kind}`}>
          <span className="hub-tl-dot" />
          <div className="hub-tl-h"><DeptChip s={s} id={it.from} /><span className="dim">{KIND_LABEL[it.kind]}</span><DeptChip s={s} id={it.to} /><span className="right dim"><Time ts={it.ts} /></span></div>
          <div className="hub-tl-t">{it.taskId && it.kind !== "talk" ? <a href="#" onClick={(e) => { e.preventDefault(); openTask(it.taskId!); }}>{it.title}</a> : it.title}</div>
        </li>)}</ol>
          : <Calm icon="clock" title="No crossings yet" sub="Requests, shared tasks, handoffs, dependencies and cross-department talk show up here as they happen." />}
      </section>
    </div>
  </div>;
}

function Stat({ n, label, hint, tone = "" }: { n: number; label: string; hint: string; tone?: string }) {
  return <div className={`hub-stat ${tone}`} title={hint}><b>{n}</b><span>{label}</span></div>;
}
function Calm({ icon, title, sub }: { icon: string; title: string; sub: string }) {
  return <div className="hub-calm"><Icon name={icon} size={18} /><div><b>{title}</b><span>{sub}</span></div></div>;
}
const STATUS: Record<string, string> = { todo: "To do", in_progress: "Working", blocked: "In review", in_review: "Awaiting sign-off", done: "Done", cancelled: "Cancelled" };
const Status = ({ st }: { st: string }) => <span className={`hub-st ${st}`}>{STATUS[st] ?? st}</span>;
function Age({ ts }: { ts: string }) { const d = Math.max(0, Date.now() - Date.parse(ts)); return <>{d < 3600_000 ? `${Math.max(1, Math.round(d / 60_000))}m` : d < DAY ? `${Math.round(d / 3600_000)}h` : `${Math.round(d / DAY)}d`}</>; }
const who = (s: Snapshot, id?: string | null) => (!id ? "" : id === s.founderId ? s.roster.ceo.name : s.roster.agents.find((a) => a.id === id)?.name ?? id);

/** No department chosen: the strongest pairs and what makes them strong. */
function Strongest({ s, edges, onFocus }: { s: Snapshot; edges: Edge[]; onFocus: (id: string) => void }) {
  const top = edges.slice(0, 6);
  const name = (id: string) => s.roster.departments.find((d) => d.id === id)?.name ?? id;
  const quiet = s.roster.departments.filter((d) => !edges.some((e) => e.a === d.id || e.b === d.id));
  return <>
    <div className="hub-sec-h"><div><h2>Strongest links</h2><p>The pairs of departments that deal with each other most.</p></div></div>
    {top.length ? <div className="hub-pairs">{top.map((e) => <div key={`${e.a}|${e.b}`} className="hub-pair">
      <i className={e.strong ? "" : "dash"} style={{ background: e.strong ? edgeColor(e) : undefined }} />
      <div className="hub-pair-b">
        <div className="hub-pair-n"><a href="#" onClick={(x) => { x.preventDefault(); onFocus(e.a); }}>{name(e.a)}</a><span className="dim">and</span><a href="#" onClick={(x) => { x.preventDefault(); onFocus(e.b); }}>{name(e.b)}</a></div>
        <div className="hub-pair-k dim">{kindSummary(e)}</div>
        <div className="hub-pair-l">{e.items[0]?.title}</div>
      </div>
    </div>)}</div> : <div className="hub-calm"><Icon name="hub" size={18} /><div><b>No departments have worked together yet</b><span>Requests, shared tasks and cross-department talk draw lines on the map.</span></div></div>}
    {quiet.length > 0 && <div className="hub-quiet"><span className="dim">Working on their own</span><div>{quiet.slice(0, 14).map((d) => <button key={d.id} onClick={() => onFocus(d.id)}><DeptChip s={s} id={d.id} /></button>)}{quiet.length > 14 && <span className="dim">+{quiet.length - 14}</span>}</div></div>}
  </>;
}

/** One department chosen: who leads it, who it works with and how. */
function Focus({ s, id, edges, onFocus }: { s: Snapshot; id: string; edges: Edge[]; onFocus: (id: string) => void }) {
  const d = s.roster.departments.find((x) => x.id === id)!;
  const mine = edges.filter((e) => e.a === id || e.b === id);
  const people = s.roster.agents.filter((a) => a.department === id).length;
  const out = (k: LinkKind[]) => mine.flatMap((e) => e.items.filter((it) => k.includes(it.kind)));
  const asks = out(["request", "shared", "waits", "held"]).filter((it) => it.from === id).length;
  const asked = out(["request", "shared", "waits", "held"]).filter((it) => it.to === id).length;
  return <>
    <div className="hub-dept">
      <div className="hub-dept-h"><DeptChip s={s} id={id} /><span className="dim">{d.group}</span>
        <a className="right" href="#" onClick={(e) => { e.preventDefault(); navigate({ name: "dept", id }); }}>Open department</a></div>
      {d.mission && <p className="hub-dept-m">{d.mission}</p>}
      <div className="hub-dept-lead">{d.executive && <><Avatar id={d.executive === s.founderId ? undefined : d.executive} name={who(s, d.executive)} size={26} />
        <div><b>{who(s, d.executive)}</b><span className="dim">{d.executive === s.founderId ? "The founder leads it" : "Executive, reports to the founder"} · {people} people</span></div></>}</div>
      <div className="hub-dept-n"><div><b>{asks}</b><span>asks of others</span></div><div><b>{asked}</b><span>asked of it</span></div><div><b>{mine.length}</b><span>departments linked</span></div></div>
    </div>
    <div className="hub-sec-h tight"><div><h2>Works with</h2></div></div>
    {mine.length ? <div className="hub-pairs">{mine.map((e) => { const other = e.a === id ? e.b : e.a; return <div key={other} className="hub-pair">
      <i className={e.strong ? "" : "dash"} style={{ background: e.strong ? edgeColor(e) : undefined }} />
      <div className="hub-pair-b">
        <div className="hub-pair-n"><a href="#" onClick={(x) => { x.preventDefault(); onFocus(other); }}>{s.roster.departments.find((x) => x.id === other)?.name ?? other}</a><span className="right dim"><Time ts={e.last} /></span></div>
        <div className="hub-pair-k dim">{(Object.entries(e.kinds) as [LinkKind, number][]).filter(([k]) => STRONG.includes(k) || k === "names").map(([k, n]) => `${n} × ${KIND_LABEL[k]}`).join(" · ")}</div>
        {e.items.slice(0, 2).map((it, i) => <div key={i} className="hub-pair-l">{it.title}</div>)}
      </div>
    </div>; })}</div> : <div className="hub-calm"><Icon name="hub" size={18} /><div><b>{d.name} works on its own so far</b><span>Ask it for something with “Ask another department” below, or mention its people in the hub.</span></div></div>}
  </>;
}
