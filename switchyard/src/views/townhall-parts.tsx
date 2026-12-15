// Town Hall's parts: the pulse band, the departments' reports, the channel, goals, directives and the company feed.
// Derivations live in lib/townhall.ts; posting goes through the same record events the rest of the app writes.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar, Button, Icon, Markdown, Time, useNow } from "../components";
import { navigate, openTask } from "../lib/routes";
import { agentById, goalRollup, presenceOf } from "../lib/select";
import { append, useSnapshot } from "../lib/store";
import type { Message, Snapshot } from "../lib/types";
import { activity, byDay, clip, deptName, execRows, feed, nameOf, pulse, type ExecRow, type FeedItem, type FeedKind } from "../lib/townhall";
import { useAct } from "./ceo-kit";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const go = (f: () => void) => (e: { preventDefault(): void; stopPropagation(): void }) => { e.preventDefault(); e.stopPropagation(); f(); };

// ------------------------------------------------------------------ pulse
export function Pulse() {
  const s = useSnapshot(); const now = useNow(60_000);
  const p = useMemo(() => pulse(s, now), [s, now]);
  const days = useMemo(() => activity(s, 30, now), [s, now]);
  const max = Math.sqrt(Math.max(1, ...days.map((d) => d.n))); const total = days.reduce((n, d) => n + d.n, 0);
  const recent = useMemo(() => {
    if (p.working.length) return p.working;
    const seen = new Set<string>(); const out = [];
    for (let i = s.events.length - 1; i >= 0 && out.length < 12; i--) { const a = agentById(s, s.events[i].actor); if (a && !seen.has(a.id)) { seen.add(a.id); out.push(a); } }
    return out;
  }, [s, p.working]);
  const stat = (n: number | string, label: string, hint: string, onClick?: () => void, tone?: string) =>
    <button className={`th-stat ${onClick ? "click" : ""}`} onClick={onClick} disabled={!onClick} title={hint}><b className={tone}>{n}</b><span>{label}</span></button>;
  return <section className="th-pulse">
    <div className="th-pulse-l">
      <div className="th-co">
        <span className="th-co-name">{s.roster.company || "The company"}</span>
        <span className={`th-state ${p.stopped ? "stopped" : "live"}`}><i />{p.stopped ? <>Stopped{p.pausedAt ? <> · since <Time ts={p.pausedAt} /></> : null}</> : p.working.length ? `${plural(p.working.length, "person", "people")} working now` : "Running · quiet right now"}</span>
      </div>
      <div className="th-stats">
        {stat(p.people, "people", `${p.people} AI agents in ${p.departments} departments`, () => navigate({ name: "map" }))}
        {stat(p.departments, "departments", "every department, with its executive, managers and team", () => navigate({ name: "map" }))}
        {stat(p.openTasks, "open tasks", "to do, in progress, in review or awaiting sign-off")}
        {stat(p.doneWeek, "done this week", "tasks finished in the last 7 days", undefined, p.doneWeek ? "c-go" : "")}
        {stat(p.decidedMonth, "decisions · 30 days", "decisions made in the last 30 days")}
        {stat(p.waitingOnYou, "waiting on you", "decisions and sensitive reviews that need the founder", () => navigate({ name: "ceo" }), p.waitingOnYou ? "c-caution" : "")}
      </div>
    </div>
    <div className="th-pulse-r">
      <div className="th-spark" title={`${total} things happened in the last 30 days`}>
        <div className="th-spark-h"><span>Activity · 30 days</span><b>{total}</b></div>
        <div className="th-bars">{days.map((d, i) => <span key={d.day} style={{ height: `${Math.max(4, (Math.sqrt(d.n) / max) * 100)}%` }} className={d.n ? (i === days.length - 1 ? "today" : "") : "zero"} title={`${new Date(d.day).toLocaleDateString("en-US", { month: "short", day: "numeric" })}: ${d.n}`} />)}</div>
      </div>
      <div className="th-crew">
        <span className="th-crew-h">{p.working.length ? "Working now" : "Recently active"}</span>
        <div className="th-crew-row">{recent.slice(0, 12).map((a) => <a key={a.id} href="#" onClick={go(() => navigate({ name: "agent", id: a.id }))} className="th-crew-a"><Avatar id={a.id} name={a.name} size={34} title={`${a.name} · ${a.title}`} /></a>)}
          {!recent.length && <span className="th-dim">Nobody yet</span>}</div>
      </div>
    </div>
  </section>;
}

// ------------------------------------------------------------------ the departments report
export function Reports() {
  const s = useSnapshot(); const now = useNow(60_000);
  const rows = useMemo(() => execRows(s, now), [s, now]);
  const latest = useMemo(() => { const m = new Map<string, FeedItem>(); for (const x of feed(s, 600)) if (x.dept && !m.has(x.dept) && x.kind !== "memory") m.set(x.dept, x); return m; }, [s]);
  const [only, setOnly] = useState<"all" | "attention" | "reported">("all"); const [all, setAll] = useState(false);
  const reported = rows.filter((r) => r.report).length; const needs = rows.filter((r) => r.attention >= 8).length;
  const shown = rows.filter((r) => only === "all" || (only === "reported" ? r.report : r.attention >= 8))
    .sort((a, b) => (only === "all" ? b.attention - a.attention || Number(Boolean(b.report)) - Number(Boolean(a.report)) : 0));
  return <section className="th-sec">
    <div className="th-sec-h">
      <div><h2>From the departments</h2><p>Each executive reports to you here. Until they do, you see what their department's record shows.</p></div>
      <div className="th-seg" role="group">
        {([["all", `All ${rows.length}`], ["attention", `Needs attention ${needs}`], ["reported", `Reported ${reported}`]] as const).map(([k, l]) => <button key={k} aria-pressed={only === k} onClick={() => setOnly(k)}>{l}</button>)}
      </div>
    </div>
    <div className="th-reports">{shown.slice(0, all ? 99 : 8).map((r) => <ReportCard key={r.dept} r={r} latest={latest.get(r.dept)} />)}
      {!shown.length && <div className="th-empty-line">{only === "reported" ? <>No executive has reported yet. Executives post with <code>switchyard say townhall "…" --report</code>.</> : "Nothing needs your attention in any department."}</div>}
    </div>
    {shown.length > 8 && <button className="th-link more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length} departments`}</button>}
  </section>;
}
function ReportCard({ r, latest }: { r: ExecRow; latest?: FeedItem }) {
  const s = useSnapshot();
  const tone = r.health === "nogo" ? "nogo" : r.health === "caution" ? "caution" : r.open || r.working ? "go" : "quiet";
  const derived = [r.working && `${r.working} working`, r.open ? `${plural(r.open, "open task")}` : "no open tasks", r.blocked && `${r.blocked} in review`, r.decisions && `${plural(r.decisions, "decision")} for you`, r.doneWeek && `${r.doneWeek} done this week`].filter(Boolean).join(" · ");
  return <a href="#" className={`th-rep t-${tone}`} onClick={go(() => navigate({ name: "dept", id: r.dept }))}>
    <div className="th-rep-h">
      {r.exec ? <Avatar id={r.exec.id} name={r.exec.name} size={38} /> : <span className="th-you">You</span>}
      <div className="th-rep-who"><b>{r.name}</b><span>{r.exec ? `${r.exec.name} · Executive` : "Led by you"}</span></div>
      <span className={`th-health h-${tone}`} title={tone === "quiet" ? "nothing open" : `health: ${r.health}`} />
    </div>
    {r.report
      ? <div className="th-rep-q"><p>{clip(r.report.text.replace(/\s+/g, " "), 230)}</p><span>reported <Time ts={r.report.ts} /></span></div>
      : <div className="th-rep-d">
          {latest ? <p><b>{nameOf(s, latest.actor)}</b> {latest.verb} <span className="th-rep-t">{clip(latest.title, 120)}</span></p> : <p>{derived}</p>}
          <span>No report yet · {r.lastActive ? <>active <Time ts={r.lastActive} /></> : "no activity on record"} · {plural(r.people, "person", "people")}</span>
        </div>}
    <div className="th-rep-f">
      <Chip n={r.open} l="open" /><Chip n={r.blocked} l="in review" tone={r.blocked ? "c-caution" : ""} /><Chip n={r.decisions} l="for you" tone={r.decisions ? "c-caution" : ""} />{r.working > 0 && <Chip n={r.working} l="working" tone="c-go" />}
      <span className="th-rep-go">Open<Icon name="forward" size={13} /></span>
    </div>
  </a>;
}
const Chip = ({ n, l, tone = "" }: { n: number; l: string; tone?: string }) => <span className={`th-chip ${n ? "" : "zero"}`}><b className={tone}>{n}</b> {l}</span>;

// ------------------------------------------------------------------ the channel
const PROMPTS = ["This week we focus on…", "Welcome to everyone who joined this week.", "Thank you for shipping…", "Before mainnet, every department should…"];
export function TownChannel() {
  const s = useSnapshot();
  const msgs = useMemo(() => s.messages.filter((m) => m.channel === "townhall" && m.kind !== "report").slice(-300), [s.messages]);
  const box = useRef<HTMLDivElement>(null); const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [msgs.length]);
  const [text, setText] = useState(""); const { err, act } = useAct();
  const post = () => act(async () => { await append("message.posted", { channel: "townhall", text: text.trim() }); setText(""); });
  const groups = byDay(msgs);
  return <section className="th-card th-chat">
    <div className="th-card-h"><h3><Icon name="message" size={16} />Town Hall channel</h3><span>everyone in the company reads this · {plural(msgs.length, "post")}</span></div>
    <div className="th-chat-feed" ref={box}>
      {!msgs.length && <div className="th-chat-empty">
        <div className="th-chat-ico"><Icon name="townhall" size={26} /></div>
        <b>Say something to the whole company</b>
        <p>Every agent reads this channel before it works. Use it for what everyone should hear: the week's focus, a thank-you, a change of plan.</p>
        <div className="th-prompts">{PROMPTS.map((p) => <button key={p} onClick={() => { setText(p); setTimeout(() => ta.current?.focus(), 0); }}>{p}</button>)}</div>
      </div>}
      {groups.map((g) => <div key={g.day} className="th-day">
        <div className="th-day-h"><span>{g.day}</span></div>
        {g.items.map((m, i) => <ChatLine key={m.id} m={m} s={s} cont={i > 0 && g.items[i - 1].actor === m.actor && Date.parse(m.ts) - Date.parse(g.items[i - 1].ts) < 5 * 60_000} />)}
      </div>)}
    </div>
    <div className="th-compose">
      <textarea ref={ta} rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write to the whole company as the founder…  @name mentions someone"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void post().catch(() => {}); } }} />
      <div className="th-compose-f"><span>⌘↵ to post</span><Button tier="primary" icon="send" disabled={!text.trim()} onClick={post}>Post</Button></div>
      {err && <div className="sp-err">{err}</div>}
    </div>
  </section>;
}
function ChatLine({ m, s, cont }: { m: Message; s: Snapshot; cont: boolean }) {
  const a = agentById(s, m.actor);
  const text = m.text.replace(/@([a-z0-9][a-z0-9-]*[a-z0-9])/g, (all, id: string) => (id === s.founderId || agentById(s, id) ? `**@${id === s.founderId ? (s.roster.ceo?.name ?? "the founder") : agentById(s, id)!.name}**` : all)).replace(/([^\n])\n(?!\n)/g, "$1  \n");
  return <div className={`th-line ${cont ? "cont" : ""} ${m.actor === s.founderId ? "me" : ""}`}>
    <div className="th-line-av">{!cont && (a ? <Avatar id={a.id} name={a.name} size={30} p={presenceOf(s, a.id)} /> : <span className="th-you sm">{m.actor === s.founderId ? (s.roster.ceo?.name ?? "F").slice(0, 1) : "S"}</span>)}</div>
    <div className="th-line-b">
      {!cont && <div className="th-line-h"><b>{m.actor === s.founderId ? `${s.roster.ceo?.name ?? "Founder"}` : nameOf(s, m.actor)}</b><span>{a ? `${a.title} · ${deptName(s, a.department)}` : m.actor === s.founderId ? "Founder" : ""}</span><Time ts={m.ts} /></div>}
      <Markdown text={text} />
    </div>
  </div>;
}

// ------------------------------------------------------------------ goals
export function Goals() {
  const s = useSnapshot();
  const company = useMemo(() => goalRollup(s).filter((r) => r.goal.status === "active"), [s]);
  const others = useMemo(() => s.goals.filter((g) => g.level !== "company" && g.status === "active" && !g.parentId), [s.goals]);
  const otherRolls = useMemo(() => goalRollup(s, others), [s, others]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState(""); const [outcome, setOutcome] = useState(""); const { err, act } = useAct();
  const create = () => act(async () => { await append("goal.created", { title: title.trim(), outcome: (outcome.trim() || title.trim()), level: "company", departments: [], successCriteria: [] }); setTitle(""); setOutcome(""); setAdding(false); });
  const form = <div className="th-goal-form">
    <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What the company commits to, e.g. “Ship mainnet with zero open S1 issues”" />
    <textarea rows={2} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What is true when it is achieved (optional)" />
    <div className="th-row"><Button tier="primary" disabled={!title.trim()} onClick={create}>Set company goal</Button>{company.length > 0 && <Button onClick={() => setAdding(false)}>Cancel</Button>}<span className="th-dim">Executives turn it into department objectives.</span></div>
    {err && <div className="sp-err">{err}</div>}
  </div>;
  return <section className="th-card">
    <div className="th-card-h"><h3><Icon name="bolt" size={16} />Company goals</h3>{company.length > 0 && !adding && <button className="th-link" onClick={() => setAdding(true)}>New goal</button>}</div>
    {company.map((r) => <GoalRow key={r.goal.id} title={r.goal.title} sub={r.goal.outcome !== r.goal.title ? r.goal.outcome : ""} pct={r.pct} done={r.tasks.done} total={r.tasks.total} blocked={r.tasks.blocked} />)}
    {!company.length && <div className="th-goal-empty"><b>No company goal yet</b><p>One sentence the whole company works toward. Every agent sees it before it works.</p></div>}
    {(adding || !company.length) && form}
    {otherRolls.length > 0 && <>
      <div className="th-sub-h">Across the departments · {otherRolls.length}</div>
      {otherRolls.slice(0, 6).map((r) => <GoalRow key={r.goal.id} small title={r.goal.title} sub={[r.goal.departments.map((d) => deptName(s, d)).join(", "), r.goal.ownerId ? nameOf(s, r.goal.ownerId) : ""].filter(Boolean).join(" · ")} pct={r.pct} done={r.tasks.done} total={r.tasks.total} blocked={r.tasks.blocked} />)}
    </>}
  </section>;
}
function GoalRow({ title, sub, pct, done, total, blocked, small }: { title: string; sub?: string; pct: number | null; done: number; total: number; blocked: number; small?: boolean }) {
  return <div className={`th-goal ${small ? "small" : ""}`}>
    <div className="th-goal-t"><b>{title}</b><span className="th-goal-n">{pct == null ? "no tasks yet" : `${pct}%`}</span></div>
    {sub && <div className="th-goal-s">{sub}</div>}
    <div className="th-bar"><span style={{ width: `${pct ?? 0}%` }} />{blocked > 0 && total > 0 && <i style={{ width: `${(blocked / total) * 100}%` }} />}</div>
    {total > 0 && <div className="th-goal-s">{done} of {plural(total, "task")} done{blocked ? ` · ${blocked} in review` : ""}</div>}
  </div>;
}

// ------------------------------------------------------------------ directives
export function Directives() {
  const s = useSnapshot(); const all = useMemo(() => [...s.directives].reverse(), [s.directives]);
  const [text, setText] = useState(""); const [to, setTo] = useState<string[]>([]); const [more, setMore] = useState(false); const { err, act } = useAct();
  const issue = () => act(async () => { await append("directive.issued", { text: text.trim(), departments: to }); setText(""); setTo([]); });
  return <section className="th-card">
    <div className="th-card-h"><h3><Icon name="megaphone" size={16} />Directives</h3><span>{all.length ? `${plural(all.length, "directive")} · newest first` : "direction from the founder"}</span></div>
    <div className="th-dir-form">
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Give direction to the company, in plain words…"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void issue().catch(() => {}); } }} />
      <div className="th-row wrap">
        <span className="th-dim">To</span>
        <button className={`th-tag ${to.length ? "" : "on"}`} onClick={() => setTo([])}>Everyone</button>
        {to.map((d) => <button key={d} className="th-tag on" onClick={() => setTo(to.filter((x) => x !== d))}>{deptName(s, d)} ×</button>)}
        <select value="" aria-label="add a department" onChange={(e) => { const v = e.target.value; if (v && !to.includes(v)) setTo([...to, v]); }}>
          <option value="">+ a department</option>
          {s.roster.groups.map((g) => <optgroup key={g} label={g}>{s.roster.departments.filter((d) => d.group === g && !to.includes(d.id)).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>)}
        </select>
        <span className="th-grow" /><Button tier="primary" disabled={!text.trim()} onClick={issue}>Issue directive</Button>
      </div>
      {err && <div className="sp-err">{err}</div>}
    </div>
    {all.slice(0, more ? 50 : 4).map((x) => <div key={x.id} className="th-dir">
      <div className="th-dir-h"><span>to {x.departments.length ? x.departments.map((d) => deptName(s, d)).join(", ") : "everyone"}</span><Time ts={x.ts} /></div>
      <Markdown text={x.text} />
    </div>)}
    {all.length > 4 && <button className="th-link" onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show ${all.length - 4} older`}</button>}
    {!all.length && <div className="th-dim small">Directives reach every target department's workspace and each agent's prompt.</div>}
  </section>;
}

// ------------------------------------------------------------------ the company feed
const KINDS: [FeedKind | "all", string][] = [["all", "Everything"], ["done", "Shipped"], ["decision", "Decisions"], ["blocker", "Review"], ["work", "New work"], ["memory", "Learned"], ["people", "People"], ["word", "Goals and directives"]];
export function Feed() {
  const s = useSnapshot(); const items = useMemo(() => feed(s, 400), [s]);
  const [k, setK] = useState<FeedKind | "all">("all"); const [n, setN] = useState(40);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const x of items) c[x.kind] = (c[x.kind] ?? 0) + 1; return c; }, [items]);
  const shown = items.filter((x) => k === "all" || x.kind === k);
  return <section className="th-card th-feed">
    <div className="th-card-h"><h3><Icon name="clock" size={16} />Around the company</h3><span>everything worth knowing, newest first</span></div>
    <div className="th-seg wrap" role="group">{KINDS.filter(([key]) => key === "all" || counts[key]).map(([key, l]) => <button key={key} aria-pressed={k === key} onClick={() => { setK(key); setN(40); }}>{l}{key !== "all" && <i>{counts[key]}</i>}</button>)}</div>
    {!shown.length && <div className="th-dim small">Nothing here yet. Finished work, decisions, cleared reviews and new hires appear here as they happen.</div>}
    {byDay(shown.slice(0, n)).map((g) => <div key={g.day} className="th-fday">
      <div className="th-fday-h">{g.day}</div>
      {clusters(g.items).map((c) => c.length > 2 ? <Learned key={c[0].id} xs={c} s={s} /> : c.map((x) => <FeedRow key={x.id} x={x} s={s} />))}
    </div>)}
    {shown.length > n && <button className="th-link more" onClick={() => setN(n + 60)}>Show more ({shown.length - n})</button>}
  </section>;
}
/** Runs of three or more lessons in a row become one "Company memory learned N things" row. */
function clusters(xs: FeedItem[]): FeedItem[][] {
  const out: FeedItem[][] = [];
  for (const x of xs) { const last = out.at(-1); if (x.kind === "memory" && last?.[0].kind === "memory") last.push(x); else out.push([x]); }
  return out;
}
function Learned({ xs, s }: { xs: FeedItem[]; s: Snapshot }) {
  const [open, setOpen] = useState(false);
  const depts = [...new Set(xs.map((x) => x.dept).filter(Boolean) as string[])];
  return <div className="th-f k-memory">
    <span className="th-f-ico"><Icon name="sparkles" size={14} /></span>
    <div className="th-f-b">
      <div className="th-f-l"><span className="th-f-v">Company memory learned</span> <a href="#" onClick={go(() => navigate({ name: "memory" }))}>{xs.length} things</a>{depts.length ? <span className="th-f-v"> across {depts.slice(0, 4).map((d) => deptName(s, d)).join(", ")}{depts.length > 4 ? ` and ${depts.length - 4} more` : ""}</span> : null}</div>
      <ul className="th-learned">{xs.slice(0, open ? xs.length : 3).map((x) => <li key={x.id}>{clip(x.title, 200)}{x.dept && <span> · {deptName(s, x.dept)}</span>}</li>)}</ul>
      {xs.length > 3 && <button className="th-link" onClick={() => setOpen(!open)}>{open ? "Show fewer" : `Show all ${xs.length}`}</button>}
      <div className="th-f-m"><Time ts={xs[0].ts} /></div>
    </div>
  </div>;
}
function FeedRow({ x, s }: { x: FeedItem; s: Snapshot }) {
  const a = agentById(s, x.actor);
  const who: ReactNode = x.kind === "memory" ? null : <b>{nameOf(s, x.actor)}</b>;
  return <div className={`th-f k-${x.kind}`}>
    <span className={`th-f-ico ${x.tone ?? ""}`}><Icon name={x.icon} size={14} /></span>
    <div className="th-f-b">
      <div className="th-f-l">{who}{who ? " " : ""}<span className="th-f-v">{x.verb}</span>{" "}
        {x.taskId ? <a href="#" onClick={go(() => openTask(x.taskId!))}>{x.title}</a> : <span className="th-f-t">{x.title}</span>}</div>
      {x.detail && <div className="th-f-d">{x.detail}</div>}
      <div className="th-f-m">{a && <span>{a.title}</span>}{x.dept && <a href="#" onClick={go(() => navigate({ name: "dept", id: x.dept! }))}>{deptName(s, x.dept)}</a>}<Time ts={x.ts} /></div>
    </div>
    {a && x.kind !== "memory" && <span className="th-f-av"><Avatar id={a.id} name={a.name} size={26} /></span>}
  </div>;
}
