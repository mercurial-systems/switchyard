// The founder's assistant in the Founder's Office (core/assistant.mjs, electron/assistant.cjs): a chief of staff the founder talks to about
// decisions, the inbox and how to deploy the workforce. Its proposed moves show as cards; nothing changes until the founder
// applies one (recorded as the founder). The work plan strip is Switchyard's own computation (core/plan.mjs), not the model's.
import { useEffect, useRef, useState, type KeyboardEvent, useLayoutEffect } from "react";
import { Button, Empty, Markdown, Pill, Time } from "../components";
import { useSnapshot } from "../lib/store";
import type { Snapshot } from "../lib/types";
import { openTask } from "../lib/routes";
import logoMark from "../assets/brand/switchyard-mark.png";
import { MOD_ENTER } from "../os";

export type Action = { type: string; why?: string; title?: string; name?: string; under?: string; taskId?: string; dependsOn?: string[]; priority?: string; department?: string; ownerId?: string; decisionId?: string; choice?: string; text?: string; channel?: string; key?: string; value?: unknown; note?: string; departments?: string[] };
export type Applied = { ok: boolean; note: string; ts: string };
export type Msg = { id: string; ts: string; /** "assistant", "note" (a line from the app), or the founder's own message (any other role) */ role: string; text: string; via?: string; signIn?: boolean; actions?: Action[]; applied?: Record<string, Applied>; account?: string };
/** One conversation as the list shows it (core/assistant.mjs listChats). hits: where a search found its words. */
export type Chat = { id: string; title: string; named: boolean; pinned: boolean; source: string | null; count: number; preview: string; lastRole: string | null; createdAt: string | null; updatedAt: string | null; waiting: number; current: boolean; live?: boolean;
  hits?: { messageId: string; role: string; ts: string; snippet: string }[] };
export type View = { messages: Msg[]; busy: boolean; partial: string; activity: string | null; account: string | null; model: string; chat?: Chat; elsewhere?: { id: string; title: string } | null; rev?: number };
export type PlanRow = { taskId: string; title: string; department: string; ownerId: string | null; priority: string; unlocks: number };
export type Plan = { caps: { total: number; perDept: number }; ready: PlanRow[]; waiting: (PlanRow & { waitsOn: string[] })[]; held: (PlanRow & { reason: string })[]; cycles: string[][]; steps: { label: string; runs: { taskId: string }[] }[]; unowned: unknown[]; critical: string[]; stopped: boolean };
type AB = {
  assistantState(): Promise<View>; assistantSend(t: string): Promise<boolean>; assistantStop(): Promise<boolean>; assistantReset(): Promise<boolean>; assistantSignIn(): Promise<boolean>;
  assistantApply(id: string, i: number): Promise<Applied>; assistantPlan(): Promise<Plan>; onAssistant(cb: (v: View) => void): () => void;
  assistantChats?(op: "list" | "search", arg?: { q?: string }): Promise<Chat[]>; assistantChats?(op: "open" | "rename" | "pin" | "remove", arg: { id: string; title?: string; pinned?: boolean }): Promise<boolean>;
};
export const bridge = (typeof window !== "undefined" ? (window as unknown as { switchyard?: AB }).switchyard : undefined);
export const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': /, "").replace(/^[A-Za-z]*Error: /, "");

/** For a company with no tasks yet: the first conversation. */
export const FIRST_STARTERS = [
  "Turn my first goal into tasks for each department.",
  "Walk me through my company: who leads what?",
  "What should I do in my first week here?",
  "What do you need from me before the team can start?",
];
export const STARTERS = [
  "What should I start first, and in what order?",
  "Which tasks really depend on each other? Propose the dependencies.",
  "Which of my decisions free up the most work?",
  "Where are the run limits holding us back?",
];

export function AssistantPanel() {
  const s = useSnapshot();
  const [v, setV] = useState<View | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!bridge) return;
    void bridge.assistantState().then(setV).catch((e) => setErr(clean(e)));
    return bridge.onAssistant(setV);
  }, []);
  // the plan follows the record (every reload of the snapshot)
  useEffect(() => { if (bridge) void bridge.assistantPlan().then(setPlan).catch(() => {}); }, [s]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [v?.messages.length, v?.partial]);

  if (!bridge) return <Empty>The assistant runs in the desktop app.</Empty>;
  const send = async (t = text) => {
    const msg = t.trim(); if (!msg) return;
    setErr(null);
    try { await bridge.assistantSend(msg); setText(""); } catch (e) { setErr(clean(e)); }
  };
  // the box grows with its text, from three lines up to ten
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = "0px"; el.style.height = `${Math.min(Math.max(el.scrollHeight + 2, 76), 240)}px`; }, [text]);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } };
  const msgs = v?.messages ?? [];

  return <div className="col gap-l asst">
    {plan && <PlanStrip p={plan} />}
    <div className="asst-log">
      {!msgs.length && !v?.busy && <div className="col gap-s">
        <span className="muted small">Ask about anything you manage: decisions, review items, your inbox, and how to deploy the workforce. Proposed moves show as cards; nothing changes until you apply one.</span>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>{STARTERS.map((q) => <button key={q} className="ghost" onClick={() => void send(q)}>{q}</button>)}</div>
      </div>}
      {msgs.map((m) => <Message key={m.id} m={m} />)}
      {v?.busy && <div className="asst-msg them">
        <div className="asst-meta"><span>Assistant</span><span className="muted">· {v.activity ?? "thinking"}</span></div>
        {v.partial ? <Markdown text={stripActions(v.partial)} /> : <span className="muted small">Working on it…</span>}
      </div>}
      <div ref={end} />
    </div>
    <div className="col gap-s">
      <textarea ref={box} rows={3} style={{ resize: "none" }} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} placeholder={`Ask your assistant… (${MOD_ENTER} to send)`} disabled={v?.busy} />
      <div className="row">
        {v?.busy
          ? <Button tier="write" icon="stop" onClick={() => bridge.assistantStop()}>Stop</Button>
          : <Button tier="primary" icon="message" disabled={!text.trim()} onClick={() => send()}>Send</Button>}
        <span className="right muted tiny">{v?.model ?? "claude-opus-5-5"}{v?.account ? ` · ${v.account === "claude_two" ? "Claude 2" : "main"} subscription` : ""}</span>
        {msgs.length > 0 && !v?.busy && <Button small tier="read" onClick={() => bridge.assistantReset().catch((e) => setErr(clean(e)))} title="start a new conversation; this one is kept on disk">New conversation</Button>}
      </div>
      {err && <div className="small c-nogo">{err}</div>}
    </div>
  </div>;
}

export const stripActions = (t: string) => t.replace(/```actions[\s\S]*?(```|$)/g, "").trim();

export function Message({ m }: { m: Msg }) {
  if (m.role === "note") return <div className="small muted asst-note" data-mid={m.id}>{m.text} <Time ts={m.ts} />{m.signIn && <div style={{ marginTop: 10 }}><Button small tier="write" onClick={() => void bridge?.assistantSignIn()}>Sign in to Claude</Button></div>}</div>;
  const me = m.role !== "assistant";
  return <div className={`asst-msg ${me ? "me" : "them"}`} data-mid={m.id}>
    <div className="asst-meta">{!me && <img className="asst-mark" src={logoMark} alt="" />}<span>{me ? "You" : "Assistant"}</span>{me && m.via ? <span className="asst-via">from {m.via}</span> : null}<span className="muted">· <Time ts={m.ts} /></span></div>
    {me ? <div className="vb-text">{m.text}</div> : <Markdown text={m.text} />}
    {!!m.actions?.length && <Actions m={m} />}
  </div>;
}

function Actions({ m }: { m: Msg }) {
  const acts = m.actions ?? [];
  const open = acts.map((_, i) => i).filter((i) => !m.applied?.[i]?.ok);
  const applyAll = async () => { for (const i of open) { try { await bridge!.assistantApply(m.id, i); } catch { /* shown on the card */ } } };
  return <div className="col gap-s asst-acts">
    <div className="row"><span className="label">Proposed moves · {acts.length}</span>{open.length > 1 && <Button small tier="write" icon="check" onClick={applyAll} title="apply every open card, top to bottom; refusals stay on their card">Apply all ({open.length})</Button>}</div>
    {acts.map((a, i) => <ActionCard key={i} a={a} applied={m.applied?.[i]} onApply={() => bridge!.assistantApply(m.id, i)} />)}
  </div>;
}

function ActionCard({ a, applied, onApply }: { a: Action; applied?: Applied; onApply: () => Promise<Applied> }) {
  const s = useSnapshot();
  return <div className={`asst-card ${applied?.ok ? "done" : ""}`}>
    <div className="row nowrap">
      <Pill s={a.type === "decide" || a.type === "resume" || a.type === "setting" ? "hold" : "data"}>{a.type}</Pill>
      <span className="grow" style={{ color: "var(--fg)" }}>{label(s, a)}</span>
      {applied?.ok ? <span className="small muted">applied · <Time ts={applied.ts} /></span>
        : <Button small tier={a.type === "decide" || a.type === "resume" ? "danger" : "write"} icon="check" onClick={onApply} title={a.type === "decide" || a.type === "resume" ? "click twice: this is your decision" : "apply as you"}>Apply</Button>}
    </div>
    {a.why && <div className="small muted">{a.why}</div>}
    {a.taskId && <a href="#" className="tiny" style={{ alignSelf: "flex-start" }} onClick={(e) => { e.preventDefault(); openTask(a.taskId!); }}>open the task</a>}
    {applied && !applied.ok && <div className="small c-nogo">{applied.note}</div>}
  </div>;
}

/** A task, decision or agent by its human name (ids stay out of sight; the link below a card opens the task). */
const short = (x: string, n = 70) => (x.length > n ? `${x.slice(0, n - 1)}…` : x);
export const tTitle = (s: Snapshot, id?: string) => { const t = id ? s.tasks.find((x) => x.id === id) : null; return t ? `“${short(t.title)}”` : id ?? ""; };
const qTitle = (s: Snapshot, id?: string) => { const q = id ? s.decisions.find((x) => x.id === id) : null; return q ? `“${short(q.title)}”` : id ?? ""; };
const who = (s: Snapshot, id?: string) => s.roster.agents.find((a) => a.id === id)?.name ?? id ?? "";
const dept = (s: Snapshot, id?: string) => s.roster.departments.find((d) => d.id === id)?.name ?? id ?? "";
function label(s: Snapshot, a: Action) {
  switch (a.type) {
    case "plan": return `${tTitle(s, a.taskId)}${a.dependsOn ? (a.dependsOn.length ? ` waits on ${a.dependsOn.map((d) => tTitle(s, d)).join(" and ")}` : " waits on nothing") : ""}${a.priority ? ` · priority ${a.priority}` : ""}`;
    case "start": return `Start ${tTitle(s, a.taskId)} now${a.note ? ` — ${a.note}` : ""}`;
    case "queue": return `Start fixing ${dept(s, a.department)}`;
    case "assign": return `Give ${tTitle(s, a.taskId)} to ${who(s, a.ownerId)}`;
    case "decide": return `Decide ${qTitle(s, a.decisionId)}: ${a.choice}`;
    case "directive": return `Directive${a.departments?.length ? ` to ${a.departments.map((d) => dept(s, d)).join(", ")}` : ""}: ${a.text}`;
    case "message": { const c = a.channel ?? ""; const where = c.startsWith("task:") ? `the thread of ${tTitle(s, c.slice(5))}` : c.startsWith("dept:") ? `${dept(s, c.slice(5))}` : c === "townhall" ? "Town Hall" : c; return `Post to ${where}: ${a.text}`; }
    case "setting": return `Set ${a.key} to ${String(a.value)}`;
    case "task": return `New task for ${dept(s, a.department)}: ${a.title ?? ""}`;
    case "department": return `Create the ${a.name ?? ""} department (its managers hire their own team)`;
    case "hire": return `Hire a ${a.title ?? ""}${a.under ? `, reporting to ${who(s, a.under)}` : a.department ? ` in ${dept(s, a.department)}` : ""}`;
    case "resume": return "Resume: turn STOP off so runs can start";
    default: return a.type;
  }
}

export function PlanStrip({ p }: { p: Plan }) {
  const s = useSnapshot();
  const tasks = p.steps.reduce((n, s) => n + s.runs.length, 0);
  const cell = (n: number | string, l: string, title: string, warn = false) => <div className="asst-stat" title={title}><b className={warn ? "c-nogo" : ""}>{n}</b><span>{l}</span></div>;
  return <div className="col gap-s">
    <div className="asst-stats">
      {cell(p.ready.length, "ready now", "open tasks with an owner, nothing in review and every dependency done")}
      {cell(p.waiting.length, "waiting on others", "open tasks whose dependencies are still open")}
      {cell(p.held.length, "held", "no owner, in review, awaiting sign-off, or already queued/running")}
      {cell(p.steps.length, `rounds for ${tasks} tasks`, `at ${p.caps.total} runs at once and ${p.caps.perDept} per department`)}
      {cell(`${p.caps.total} · ${p.caps.perDept}`, "at once · per dept", "the run limits (Founder's Office → Levers → Runs & autonomy)")}
      {p.cycles.length > 0 && cell(p.cycles.length, "dependency loops", p.cycles.map((c) => c.join(" → ")).join("\n"), true)}
    </div>
    {p.stopped && <span className="small muted">STOP is on: nothing starts until you press Resume. The plan shows what would run.</span>}
    {p.steps.slice(0, 2).map((st) => <div key={st.label} className="small"><span className="label">{st.label}</span> {st.runs.map((r) => tTitle(s, r.taskId)).join(" · ")}</div>)}
  </div>;
}
