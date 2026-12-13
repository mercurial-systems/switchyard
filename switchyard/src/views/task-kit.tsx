// Pieces shared by the Department workspace, the Agent profile and the Task drawer (views agent A).
// Every write goes through append() as the founder; core's rule refusals come back as plain messages and show inline (Err).
// Their styles (va-) live in src/theme.css.
import { useEffect, useState, type ReactNode } from "react";
import { Avatar, Button, Empty, Icon, Markdown, Pill, StatusTag, TextArea, Time } from "../components";
import { api } from "../lib/api";
import { navigate, openTask } from "../lib/routes";
import { PRESENCE_LABEL, PRESENCE_STATUS, SEVERITY_STATUS, agentById, channelMessages, nameOf, presenceOf, taskById } from "../lib/select";
import { append, useSnapshot } from "../lib/store";
import { reviewLabel } from "../lib/review";
import type { Blocker, Decision, Deliverable, Message, Refs, Snapshot, Status, Task, TaskStatus } from "../lib/types";
import { MOD_ENTER } from "../os";
import "./task-kit.css";


// ------------------------------------------------------------------ inline errors
/** run(fn) wraps an async write: the rule's reason lands in `err` (shown with <Err>) and the Button flashes failed. */
export function useAct() {
  const [err, setErr] = useState<string | null>(null);
  const run = (f: () => Promise<unknown>) => async () => { setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); throw e; } };
  return { err, setErr, run };
}
/** core words its reasons for the CLI too; the "(--flag ...)" hints mean nothing in the app, so they are dropped. */
export function Err({ err }: { err: string | null }) { return err ? <div className="va-err" role="alert"><Icon name="alert" size={14} />{err.replace(/\s*\(--[^)]*\)/g, "")}</div> : null; }
/** Append as the founder. */
export const write = (type: string, data: Record<string, unknown>) => append(type, data);

// ------------------------------------------------------------------ status words
export const TASK_STATUS: Record<TaskStatus, { label: string; s: Status | "data" }> = {
  todo: { label: "todo", s: "unknown" }, in_progress: { label: "in progress", s: "data" }, blocked: { label: "in review", s: "caution" },
  in_review: { label: "awaiting sign-off", s: "hold" }, done: { label: "done", s: "go" }, cancelled: { label: "cancelled", s: "unknown" },
};
export const BOARD: TaskStatus[] = ["todo", "in_progress", "blocked", "in_review", "done"];
export function TaskPill({ st }: { st: TaskStatus }) { const x = TASK_STATUS[st] ?? TASK_STATUS.todo; return <Pill s={x.s}>{x.label}</Pill>; }
export function PriPill({ p }: { p: string }) { return <Pill s={p === "P0" ? "nogo" : p === "P1" ? "caution" : undefined} title="priority">{p}</Pill>; }
const DLV: Record<Deliverable["status"], { label: string; s: Status }> = { submitted: { label: "awaiting review", s: "hold" }, approved: { label: "approved", s: "go" }, changes_requested: { label: "changes requested", s: "caution" }, superseded: { label: "superseded", s: "unknown" } };
export function DlvPill({ st }: { st: Deliverable["status"] }) { const x = DLV[st]; return <Pill s={x.s}>{x.label}</Pill>; }
export const deptName = (s: Snapshot, id?: string | null) => (id ? s.roster.departments.find((d) => d.id === id)?.name ?? id : "—");

// ------------------------------------------------------------------ people and links
/** Go to an actor: an agent's profile, the founder's Founder's Office; "system" goes nowhere. */
export function goPerson(s: Snapshot, id?: string | null) { if (!id || id === "system") return; navigate(id === s.founderId ? { name: "ceo" } : { name: "agent", id }); }
export function Who({ id, s }: { id?: string | null; s: Snapshot }) {
  if (!id) return <span className="dim">unassigned</span>;
  return <a href="#" onClick={(e) => { e.preventDefault(); e.stopPropagation(); goPerson(s, id); }}>{nameOf(s, id)}</a>;
}
export function Person({ id, s, sub, size = 28, right }: { id: string; s: Snapshot; sub?: ReactNode; size?: number; right?: ReactNode }) {
  const a = agentById(s, id); const name = nameOf(s, id);
  return <div className="va-person" onClick={() => goPerson(s, id)} title={a ? `${a.name} · ${a.title}` : name}>
    <Avatar id={id} name={name} p={a ? presenceOf(s, id) : undefined} size={size} />
    <div className="who"><span className="nm">{name}</span><span className="tt">{sub ?? (a ? a.title : s.roster.ceo.title)}</span></div>
    {right}
  </div>;
}
/** Presence as a word: coloured chip when it says something (working, blocked, in review), quiet text otherwise. */
export function PresenceMark({ s, id }: { s: Snapshot; id: string }) {
  const p = presenceOf(s, id); const note = s.presence[id]?.note;
  if (p === "idle" || p === "off") return <span className="tiny muted" title={note || undefined}>{PRESENCE_LABEL[p]}</span>;
  return <Pill s={PRESENCE_STATUS[p] as Status} title={note || undefined}>{PRESENCE_LABEL[p]}</Pill>;
}
export function TaskLink({ id, s }: { id?: string | null; s: Snapshot }) {
  if (!id) return null; const t = taskById(s, id);
  return <a href="#" className="mono" title={t?.title ?? "not found"} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openTask(id); }}>{id}</a>;
}
/** A compact row for a task; click opens the drawer. */
export function TaskLine({ t, s, owner = true }: { t: Task; s: Snapshot; owner?: boolean }) {
  return <div className="va-line" data-sy-id="task.card" data-task={t.id} onClick={() => openTask(t.id)} title={t.outcome}>
    <TaskPill st={t.status} /><span className="tt">{t.title}</span>
    {owner && <span className="muted small ellipsis" style={{ maxWidth: 140 }}>{t.ownerId ? nameOf(s, t.ownerId) : "unassigned"}</span>}
    <PriPill p={t.priority} /><span className="mono dim">{t.id}</span>
  </div>;
}
/** Open a deliverable link: http(s) in the browser, anything else revealed in Finder (main checks the path). */
export async function openTarget(target: string) {
  if (/^https?:\/\//i.test(target)) { window.open(target, "_blank"); return; }
  await api.openPath(target);
}

// ------------------------------------------------------------------ files (Markdown under SWITCHYARD_HOME)
export function useFile(path: string | null) {
  const [st, set] = useState<{ text: string | null; err: string | null; loading: boolean }>({ text: null, err: null, loading: Boolean(path) });
  useEffect(() => {
    if (!path) { set({ text: null, err: null, loading: false }); return; }
    let live = true; set((x) => ({ ...x, loading: true }));
    api.readFile(path).then((f) => live && set({ text: f.text, err: null, loading: false }), (e) => live && set({ text: null, err: (e as Error).message, loading: false }));
    return () => { live = false; };
  }, [path]);
  return st;
}
/** Sections whose heading matches `re` (each up to the next heading of the same or a higher level). */
export function mdSections(text: string, re: RegExp): string {
  const lines = text.split("\n"); const out: string[] = []; let level = 0; let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence && /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { if (level && h[1].length <= level) level = 0; if (!level && re.test(h[2])) level = h[1].length; }
    if (level) out.push(line);
  }
  return out.join("\n").trim();
}
export function FileDoc({ path, pick, missing }: { path: string; pick?: RegExp; missing?: ReactNode }) {
  const f = useFile(path);
  if (f.loading && f.text == null) return <Empty>Reading {path}…</Empty>;
  if (f.err) return <Empty><span>{/not found/.test(f.err) ? missing ?? <>Not written yet: <span className="mono">{path}</span></> : f.err}</span></Empty>;
  const text = pick ? mdSections(f.text ?? "", pick) : f.text ?? "";
  if (!text.trim()) return <Empty>{pick ? <>No matching section in <span className="mono">{path}</span>.</> : "This file is empty."}</Empty>;
  return <div className="va-file"><Markdown text={text} base={path} /></div>;
}

// ------------------------------------------------------------------ conversation
function Msg({ m, s }: { m: Message; s: Snapshot }) {
  const refs = Object.entries(m.refs ?? {}).filter(([, v]) => v);
  return <div className="va-msg">
    <Avatar name={nameOf(s, m.actor)} size={26} />
    <div style={{ minWidth: 0 }}>
      <div className="h"><b onClick={() => goPerson(s, m.actor)}>{nameOf(s, m.actor)}</b>{m.kind !== "message" && <Pill s="data">{m.kind}</Pill>}<Time ts={m.ts} />
        {refs.map(([k, v]) => k === "taskId" && !m.channel.startsWith("task:") ? <TaskLink key={k} id={v} s={s} /> : k === "taskId" ? null : <span key={k} className="mono dim">{v}</span>)}</div>
      <p className="va-text x">{m.text}</p>
    </div>
  </div>;
}
/** A channel's messages (oldest first, newest at the bottom) and a composer that posts as the founder. */
export function Thread({ channel, refs, tasks, max = 60, empty = "No messages yet." }: { channel: string; refs?: Refs; tasks?: Task[]; max?: number; empty?: string }) {
  const s = useSnapshot(); const all = channelMessages(s, channel);
  const [more, setMore] = useState(false); const shown = more ? all : all.slice(-max);
  const [text, setText] = useState(""); const [ref, setRef] = useState(""); const { err, run } = useAct();
  const post = run(async () => {
    const body = text.trim(); if (!body) throw new Error("write a message first");
    await write("message.posted", { channel, text: body, refs: { ...(refs ?? {}), ...(ref ? { taskId: ref } : {}) } });
    setText(""); setRef("");
  });
  return <div className="col" data-sy-id="thread" data-channel={channel}>
    {all.length > shown.length && <button className="small ghost" style={{ alignSelf: "flex-start" }} onClick={() => setMore(true)}>show {all.length - shown.length} older</button>}
    {shown.length ? <div>{shown.map((m) => <Msg key={m.id} m={m} s={s} />)}</div> : <Empty>{empty}</Empty>}
    <TextArea rows={3} value={text} placeholder={`Write as the founder. @id mentions an agent. ${MOD_ENTER} posts.`} onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void post().catch(() => {}); } }} />
    <div className="row">
      {tasks && <select value={ref} onChange={(e) => setRef(e.target.value)} style={{ maxWidth: 320 }} title="attach a task reference">
        <option value="">no task reference</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
      </select>}
      <span className="right" /><Button tier="write" icon="message" onClick={post}>Post as the founder</Button>
    </div>
    <Err err={err} />
  </div>;
}

// ------------------------------------------------------------------ deliverables, blockers, decisions
export function DeliverableCard({ d, s, showTask }: { d: Deliverable; s: Snapshot; showTask?: boolean }) {
  const [note, setNote] = useState(""); const { err, run } = useAct(); const link = useAct();
  const review = (verdict: "approved" | "changes_requested") => run(() => write("deliverable.reviewed", { id: d.id, verdict, note: note.trim() }));
  return <div className="item" data-sy-id="deliverable" data-deliverable={d.id} style={{ flexDirection: "column", gap: 8 }}>
    <div className="row nowrap" style={{ width: "100%" }}>
      <DlvPill st={d.status} /><span className="right mono dim">{d.id}</span>
    </div>
    <b className="va-title">{d.title}</b>
    <div className="va-meta">
      {showTask && <><TaskLink id={d.taskId} s={s} /><span className="ellipsis" style={{ maxWidth: 260 }}>{taskById(s, d.taskId)?.title}</span><span>·</span></>}
      <span>by <Who id={d.submittedBy} s={s} /></span><span>·</span><span>reviewer <Who id={d.reviewer} s={s} /></span><span>·</span><Time ts={d.createdAt} />
    </div>
    {d.summary && <p className="va-text">{d.summary}</p>}
    {d.links.length > 0 && <div className="va-chips">{d.links.map((l, i) => <Button key={i} small icon={/^https?:/i.test(l.target) ? "external" : "folder"} title={l.target} onClick={link.run(() => openTarget(l.target))}>{l.label}</Button>)}</div>}
    <Err err={link.err} />
    {d.checks.length > 0 && <div>{d.checks.map((c, i) => <div key={i} className="va-check"><span className="va-box"><Icon name="check" size={10} /></span><span>{c}</span></div>)}</div>}
    {d.status === "superseded" && <div className="va-sub">Superseded by {d.supersededBy ?? "a newer deliverable"} before it was reviewed</div>}
    {(d.status === "approved" || d.status === "changes_requested") && <div className="va-sub">{d.status === "approved" ? "Approved" : "Changes requested"} by {nameOf(s, d.reviewedBy)} <Time ts={d.reviewedAt} />{d.note ? `: ${d.note}` : ""}</div>}
    {d.status === "submitted" && d.reviewer === s.founderId && <div className="col" style={{ width: "100%" }}>
      <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Review note (required when requesting changes)" />
      <div className="row"><Button tier="write" icon="check" onClick={review("approved")}>Approve</Button><Button onClick={review("changes_requested")}>Request changes</Button></div>
      <Err err={err} />
    </div>}
  </div>;
}

export function BlockerCard({ b, s, showTask = true }: { b: Blocker; s: Snapshot; showTask?: boolean }) {
  const [note, setNote] = useState(""); const { err, run } = useAct();
  return <div className={`item tk-blk ${b.status === "open" ? "open" : "done"}`} data-sy-id="blocker" data-blocker={b.id} style={{ flexDirection: "column", gap: 6 }}>
    <div className="row nowrap" style={{ width: "100%" }}>
      <StatusTag s={b.status === "open" ? SEVERITY_STATUS[b.severity] : "unknown"} label={b.status === "open" ? b.severity : "returned"} /><Pill s={b.hardLine && b.status === "open" ? "caution" : undefined}>{reviewLabel(b)}</Pill>
      <span className="right mono dim">{b.id}</span>
    </div>
    <p className="tk-blk-sum" title={b.summary}>{b.summary}</p>
    <div className="va-sub"><b style={{ fontWeight: 500, color: "var(--fg-1)" }}>Needs:</b> {b.needs}</div>
    <div className="va-meta">
      <span>raised by <Who id={b.raisedBy} s={s} /></span><span>·</span><span>with <Who id={b.routedTo} s={s} />{b.escalations ? ` (escalated ${b.escalations}×)` : ""}</span>
      {showTask && b.taskId && <><span>·</span><TaskLink id={b.taskId} s={s} /></>}<span>·</span><Time ts={b.createdAt} />
    </div>
    {b.status === "resolved" && <div className="va-sub">Approved by {nameOf(s, b.resolvedBy)} <Time ts={b.resolvedAt} />: {b.resolution}</div>}
    {b.status === "open" && <div className="row nowrap" style={{ width: "100%" }}>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What you approved or decided" style={{ flex: 1, minWidth: 0 }} />
      <Button tier="write" onClick={run(() => write("blocker.resolved", { id: b.id, resolution: note.trim() }))}>Approve &amp; return to work</Button>
    </div>}
    <Err err={err} />
  </div>;
}

export function DecisionCard({ q, s }: { q: Decision; s: Snapshot }) {
  const [why, setWhy] = useState(""); const { err, run } = useAct();
  return <div className="item" data-sy-id="decision" data-decision={q.id} style={{ flexDirection: "column", gap: 6 }}>
    <div className="row nowrap" style={{ width: "100%" }}>
      <StatusTag s={q.status === "open" ? SEVERITY_STATUS[q.severity] : "unknown"} label={q.status === "open" ? q.severity : "decided"} /><Pill>decision</Pill>
      <span className="right mono dim">{q.id}</span>
    </div>
    <b className="va-title">{q.title}</b>
    <p className="va-text">{q.context}</p>
    <div className="va-meta"><span>asked by <Who id={q.requestedBy} s={s} /></span><span>·</span><span>with <Who id={q.routedTo} s={s} /></span><span>·</span><Time ts={q.createdAt} /></div>
    {q.status === "decided" ? <div className="va-sub">Decided by {nameOf(s, q.decidedBy)} <Time ts={q.decidedAt} />: <b style={{ color: "var(--fg)", fontWeight: 500 }}>{q.choice}</b>{q.rationale ? ` · ${q.rationale}` : ""}</div> : <>
      {q.ifNoDecision && <div className="va-sub">If nobody decides: {q.ifNoDecision}</div>}
      <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Rationale (optional)" style={{ width: "100%" }} />
      <div className="va-k" style={{ margin: "2px 0 0" }}>Decide: pick an option{q.recommendation ? " (filled = recommended)" : ""}</div>
      <div className="col gap-s" style={{ width: "100%" }}>{q.options.map((o, i) => <Button key={i} tier={o === q.recommendation ? "write" : "read"} small title={`${o === q.recommendation ? "recommended: " : ""}${o}`} onClick={run(() => write("decision.made", { id: q.id, choice: o, rationale: why.trim() }))}>
        <span className="ellipsis" style={{ maxWidth: "100%" }}>{o}</span></Button>)}</div>
    </>}
    <Err err={err} />
  </div>;
}

/** A labelled hairline divider with an optional count and right-hand slot. */
export function Sec({ children, n, right }: { children: ReactNode; n?: number; right?: ReactNode }) {
  return <div className="va-sec"><span className="label">{children}</span>{n != null && <span className="n">{n}</span>}{right != null && <span className="right row">{right}</span>}</div>;
}

/** A thin progress bar (ice: data, not status). */
export function Progress({ pct }: { pct: number | null }) { return <div className="va-bar" title={pct == null ? "no tasks yet" : `${pct}% of tasks done`}><i style={{ width: `${pct ?? 0}%` }} /></div>; }
