// Pieces shared by the Founder's Office, Town Hall, Coordination Hub, Library and Review Room (views agent B).
// Every write goes through append() as the founder; core's rule refusals (SwitchyardRuleError) come back as plain messages and stay
// on screen (ErrLine, the same inline line as the department views). Their styles (vb-) live in src/theme.css.
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Avatar, Button, Icon, Markdown, Pill, TextArea, Time } from "../components";
import { api } from "../lib/api";
import { navigate, openTask } from "../lib/routes";
import { SEVERITY_STATUS, agentById, channelMessages, deptById, nameOf, presenceOf, taskById } from "../lib/select";
import { append, useSnapshot } from "../lib/store";
import { Err, TaskPill as KitTaskPill } from "./task-kit";
import type { Deliverable, Link, Message, Severity, Snapshot, TaskStatus } from "../lib/types";
import { MOD_ENTER } from "../os";


// ------------------------------------------------------------------ writes
/** Run a write and keep core's refusal on screen. Rethrows, so a Button also flashes "failed". */
export function useAct() {
  const [err, setErr] = useState<string | null>(null);
  const act = useCallback(async (f: () => Promise<unknown>) => {
    setErr(null);
    try { await f(); } catch (e) { setErr((e as Error).message); throw e; }
  }, []);
  return { err, act, setErr };
}
export const ErrLine = Err;

// ------------------------------------------------------------------ labels
const SEV: Record<Severity, number> = { S1: 1, S2: 2, S3: 3, S4: 4 };
/** Worst severity first, then oldest first (the longest wait on top). */
export const bySeverityThenAge = (a: { severity: Severity; createdAt: string }, b: { severity: Severity; createdAt: string }) =>
  SEV[a.severity] - SEV[b.severity] || a.createdAt.localeCompare(b.createdAt);
export const SevPill = ({ sev }: { sev: Severity }) => <Pill s={SEVERITY_STATUS[sev]} title={{ S1: "S1: production, funds, security or a user-facing outage at risk", S2: "S2: blocks a goal or commitment", S3: "S3: blocks a task", S4: "S4: inconvenience" }[sev]}>{sev}</Pill>;
/** The one task-status chip (task-kit's colours), under this kit's prop name. */
export const TaskPill = ({ status }: { status: TaskStatus }) => <KitTaskPill st={status} />;
export const deptName = (s: Snapshot, id?: string | null) => (id ? deptById(s, id)?.name ?? id : "—");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

const go = (f: () => void) => (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); f(); };
/** A person: agent -> profile, the founder -> Founder's Office, the Switchyard itself as plain text. */
export function Who({ id }: { id?: string | null }) {
  const s = useSnapshot();
  if (!id || id === "system") return <span>{nameOf(s, id)}</span>;
  return <a href="#" onClick={go(() => navigate(id === s.founderId ? { name: "ceo" } : { name: "agent", id }))} title={agentById(s, id)?.title}>{nameOf(s, id)}</a>;
}
export function DeptLink({ id }: { id?: string | null }) {
  const s = useSnapshot();
  if (!id || !deptById(s, id)) return <span>{id ?? "—"}</span>;
  return <a href="#" onClick={go(() => navigate({ name: "dept", id }))}>{deptName(s, id)}</a>;
}
export function TaskLink({ id, full }: { id: string; full?: boolean }) {
  const s = useSnapshot(); const t = taskById(s, id);
  return <a href="#" onClick={go(() => openTask(id))} title={t?.title}><span className="mono">{id}</span>{full && t ? ` · ${t.title}` : ""}</a>;
}

// ------------------------------------------------------------------ evidence
const TEXT_FILE = /\.(md|markdown|txt|json|jsonl)$/i;
/**
 * A deliverable link. URLs open in the browser; Markdown/text under SWITCHYARD_HOME opens in the Library; any other path is
 * revealed in Finder (main allows SWITCHYARD_HOME and says why otherwise).
 */
export function EvidenceLink({ link }: { link: Link }) {
  const s = useSnapshot(); const [err, setErr] = useState<string | null>(null);
  const t = link.target.trim(); const url = /^https?:\/\//i.test(t);
  const open = () => {
    setErr(null);
    if (url) { window.open(t, "_blank"); return; }
    const home = s.home ? `${s.home.replace(/\/$/, "")}/` : null;
    const rel = !t.startsWith("/") ? t.replace(/^\.\//, "") : home && t.startsWith(home) ? t.slice(home.length) : null;
    if (rel != null && TEXT_FILE.test(rel)) { navigate({ name: "library", path: rel }); return; }
    api.openPath(t).catch((e) => setErr((e as Error).message));
  };
  return <a href="#" onClick={go(open)} title={err ?? t} className={err ? "c-nogo" : ""}>
    <Icon name={url ? "external" : "file"} size={12} /><span>{link.label || t}</span>{err && <span className="tiny">· {clip(err, 60)}</span>}
  </a>;
}
/** "inventory/a.md; company/RULES.md A.1" -> Library links for the file paths, text for the rest. */
export function Sources({ text }: { text?: string | null }) {
  if (!text) return <span className="muted">—</span>;
  return <span>{text.split(/;\s*/).map((part, i) => {
    const m = /^([\w./-]+\.(?:md|json|txt))(.*)$/.exec(part);
    return <span key={i}>{i > 0 && "; "}{m ? <><a href="#" onClick={go(() => navigate({ name: "library", path: m[1] }))}>{m[1]}</a>{m[2]}</> : part}</span>;
  })}</span>;
}

// ------------------------------------------------------------------ deliverables and review
/** Evidence (summary, links, checks) beside the task's outcome and done criteria, plus earlier attempts on the task. */
export function DeliverableBody({ d }: { d: Deliverable }) {
  const s = useSnapshot(); const t = taskById(s, d.taskId);
  const earlier = (t?.deliverableIds ?? []).filter((id) => id !== d.id).map((id) => s.deliverables.find((x) => x.id === id)).filter((x): x is Deliverable => Boolean(x));
  return <div className="col gap-m">
    <div className="grid g2 start">
      <div className="col">
        <span className="label">Evidence</span>
        {d.summary ? <Markdown text={d.summary} /> : <span className="muted small">no summary</span>}
        {d.links.length ? <div className="vb-links">{d.links.map((l, i) => <EvidenceLink key={i} link={l} />)}</div> : <span className="muted small">no links</span>}
        <span className="label" style={{ marginTop: 4 }}>Checks</span>
        {d.checks.length ? <ul className="vb-crit">{d.checks.map((c, i) => <li key={i}>{c}</li>)}</ul> : <span className="muted small">none recorded</span>}
      </div>
      <div className="col">
        <span className="label">Done criteria · <TaskLink id={d.taskId} /></span>
        {t ? <>
          <div className="small" style={{ color: "var(--fg-1)" }}>{t.outcome}</div>
          <ol className="vb-crit">{t.doneCriteria.map((c, i) => <li key={i}>{c}</li>)}</ol>
        </> : <span className="muted small">task {d.taskId} not found</span>}
      </div>
    </div>
    {earlier.length > 0 && <div className="col gap-s">
      <span className="label">Earlier deliverables on this task</span>
      {earlier.map((x) => <div key={x.id} className="small muted"><span className="mono">{x.id}</span> · {x.status.replace("_", " ")}{x.note ? `: ${x.note}` : ""}</div>)}
    </div>}
  </div>;
}

/** Approve, or request changes with a note (required by core for changes). the founder may review any deliverable. */
export function ReviewForm({ d }: { d: Deliverable }) {
  const s = useSnapshot(); const [note, setNote] = useState(""); const { err, act } = useAct();
  const review = (verdict: "approved" | "changes_requested") => act(() => append("deliverable.reviewed", { id: d.id, verdict, note: note.trim() }));
  const over = d.reviewer !== s.founderId;
  return <div className="col">
    <TextArea rows={2} placeholder={`Feedback for ${nameOf(s, d.submittedBy)} (required when you request changes)`} value={note} onChange={(e) => setNote(e.target.value)} />
    <div className="row">
      <Button tier="write" icon="check" onClick={() => review("approved")} title={over ? `approve in place of ${nameOf(s, d.reviewer)}` : "approve: the task closes as done"}>Approve</Button>
      <Button tier="write" onClick={() => review("changes_requested")} title="the task goes back to in progress with your note">Request changes</Button>
      {over && <span className="muted tiny">You are reviewing in place of {nameOf(s, d.reviewer)}.</span>}
    </div>
    <ErrLine err={err} />
  </div>;
}

// ------------------------------------------------------------------ channels
export function MessageRow({ m }: { m: Message }) {
  const s = useSnapshot(); const a = agentById(s, m.actor);
  const sub = a ? `${a.title} · ${deptName(s, a.department)}` : m.actor === s.founderId ? s.roster.ceo.title : "";
  const refs = Object.entries(m.refs ?? {}).filter(([, v]) => v);
  return <div className="vb-msg">
    <Avatar name={nameOf(s, m.actor)} p={a ? presenceOf(s, a.id) : undefined} size={24} />
    <div style={{ minWidth: 0 }}>
      <div className="h"><span className="who"><Who id={m.actor} /></span><span className="ttl">{sub}</span>{m.kind !== "message" && <Pill s="data">{m.kind}</Pill>}<Time ts={m.ts} /></div>
      <Markdown text={m.text.replace(/([^\n])\n(?!\n)/g, "$1  \n")} />
      {refs.length > 0 && <div className="refs">{refs.map(([k, v]) => k === "taskId" ? <TaskLink key={k} id={v!} full /> : <Pill key={k}>{v}</Pill>)}</div>}
    </div>
  </div>;
}

/** A channel feed (oldest first, pinned to the newest) with a composer that posts as the founder. */
export function Channel({ channel, filter, empty, placeholder }: { channel: string; filter?: (m: Message) => boolean; empty: ReactNode; placeholder?: string }) {
  const s = useSnapshot();
  const msgs = channelMessages(s, channel).filter((m) => !filter || filter(m)).slice(-200);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [msgs.length]);
  const [text, setText] = useState(""); const { err, act } = useAct();
  const post = () => act(async () => { await append("message.posted", { channel, text: text.trim() }); setText(""); });
  return <div className="col gap-m" data-sy-id="thread" data-channel={channel}>
    {msgs.length ? <div className="vb-feed" ref={box}>{msgs.map((m) => <MessageRow key={m.id} m={m} />)}</div> : <div className="empty">{empty}</div>}
    <div className="col">
      <TextArea rows={2} placeholder={placeholder ?? `Write as the founder… (${MOD_ENTER} posts; @id mentions an agent)`} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void post().catch(() => {}); } }} />
      <div className="row"><Button tier="primary" icon="message" disabled={!text.trim()} onClick={post}>Post as the founder</Button></div>
      <ErrLine err={err} />
    </div>
  </div>;
}
