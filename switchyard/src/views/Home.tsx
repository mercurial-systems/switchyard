// Home: the founder talks to their assistant (core/assistant.mjs, electron/assistant.cjs). A chat in the middle, the
// composer under it, and a side panel with what the chat is about: what waits on the founder, the computed work plan
// (core/plan.mjs) and who is working. Proposed moves show as cards; nothing changes until the founder applies one.
// Nothing here names a company or an industry: the roster supplies every name.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Avatar, Dot, Icon, Markdown, Pill, Time } from "../components";
import { navigate, openTask } from "../lib/routes";
import { ceoItems, openCounts, presenceOf, taskById } from "../lib/select";
import { useSnapshot } from "../lib/store";
import { useModels } from "../lib/models";
import type { Snapshot } from "../lib/types";
import { FIRST_STARTERS, Message, STARTERS, bridge, clean, stripActions, tTitle, type Chat, type Plan, type View } from "./ceo-assistant";
import { ChatTitle, ChatsSheet, when } from "./HomeChats";
import { OutsideSheet, OutsideStrip, useOutside } from "./HomeOutside";
import { SevPill, bySeverityThenAge, deptName, plural } from "./ceo-kit";
import logoMark from "../assets/brand/switchyard-mark.png";

// two paintings of the same yard; the day picks one
const greeting = (h: number) => (h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");

export default function Home() {
  const s = useSnapshot();
  const [v, setV] = useState<View | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [panel, setPanel] = useState(() => { try { return localStorage.getItem("switchyard.home.panel") !== "shut"; } catch { return true; } });
  const end = useRef<HTMLDivElement>(null); const box = useRef<HTMLTextAreaElement>(null); const scroller = useRef<HTMLDivElement>(null);
  // the conversations: the list follows the host (rev), the sheet opens under the clock, a search result opens at its message
  const [chats, setChats] = useState<Chat[]>([]); const [sheet, setSheet] = useState(false); const [focus, setFocus] = useState<string | null>(null);
  // the founder's own agent sessions on this computer, read against the open tasks
  const outside = useOutside(); const [osheet, setOsheet] = useState(false);
  const loadChats = () => void bridge?.assistantChats?.("list").then(setChats, () => {});
  useEffect(loadChats, [v?.rev, v?.chat?.id, v?.busy]);
  const openChat = async (id: string, messageId?: string) => {
    setSheet(false); setErr(null);
    try { if (id !== v?.chat?.id) await bridge?.assistantChats?.("open", { id }); setFocus(messageId ?? null); if (!messageId) box.current?.focus(); } catch (e) { setErr(clean(e)); }
  };
  const newChat = () => { setSheet(false); setFocus(null); void bridge?.assistantReset().then(() => box.current?.focus(), (x) => setErr(clean(x))); };
  useEffect(() => {
    if (!focus) return;
    const el = scroller.current?.querySelector(`[data-mid="${focus}"]`); if (!el) return;
    el.scrollIntoView({ block: "center" }); el.classList.add("found");
    const t = setTimeout(() => { el.classList.remove("found"); setFocus(null); }, 1800);
    return () => { clearTimeout(t); el.classList.remove("found"); };
  }, [focus, v?.chat?.id, v?.messages.length]);
  useEffect(() => { const k = (e: globalThis.KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "h") { e.preventDefault(); setSheet((x) => !x); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);

  useEffect(() => {
    if (!bridge) return;
    void bridge.assistantState().then(setV).catch((e) => setErr(clean(e)));
    return bridge.onAssistant(setV);
  }, []);
  useEffect(() => { if (bridge) void bridge.assistantPlan().then(setPlan).catch(() => {}); }, [s]);
  useEffect(() => { if (!focus) end.current?.scrollIntoView({ block: "end" }); }, [v?.messages.length, v?.partial, v?.busy, v?.chat?.id]);
  // the composer grows with its text, up to ten lines
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = "0px"; el.style.height = `${Math.min(el.scrollHeight, 240)}px`; }, [text]);
  const togglePanel = () => setPanel((p) => { try { localStorage.setItem("switchyard.home.panel", p ? "shut" : "open"); } catch { /* a convenience */ } return !p; });

  const msgs = v?.messages ?? []; const busy = Boolean(v?.busy); const fresh = !msgs.length && !busy;
  const away = v?.elsewhere ?? null;   // one answer at a time: it is still being written in another chat
  const recent = chats.filter((c) => !c.current).slice(0, 3);
  const send = async (t = text) => {
    const msg = t.trim(); if (!msg || !bridge || busy || away) return;
    setErr(null);
    try { await bridge.assistantSend(msg); setText(""); } catch (e) { setErr(clean(e)); }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } };
  const c = openCounts(s); const first = s.roster.ceo.name.split(/\s+/)[0] || "there";
  const model = (v?.model ?? "claude-opus-5-5").replace(/^claude-/, "").replace(/-(\d)-(\d)$/, " $1.$2").replace(/^\w/, (x) => x.toUpperCase());

  const composer = <div className={`composer ${busy ? "busy" : ""}`} onClick={() => box.current?.focus()}>
    <textarea ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} disabled={!bridge}
      placeholder={bridge ? (fresh ? "Ask about the company, or say what you want done" : "Reply") : "The assistant runs in the desktop app."} />
    <div className="composer-row">
      <button type="button" className="ghost small" title="Open the fundraising workspace" onClick={e => {e.stopPropagation();navigate({name:"raise"});}}><Icon name="wallet" size={14}/> Raise</button>
      <span className="meta" title="The model the assistant runs on, and the subscription it used last">{model}{v?.account ? ` · ${v.account === "claude_two" ? "second" : "main"} plan` : ""}</span>
      <span className="meta" title="The assistant reads the whole record and proposes moves; it changes nothing until you apply a card">Proposes, you apply</span>
      {s.settings.autonomyPaused && <span className="meta stop" title="Company work is paused. The assistant can still answer and Code sessions can run."><Dot s="nogo" />Stopped</span>}
      <span className="grow" />
      {msgs.length > 0 && <button className="ghost small" onClick={(e) => { e.stopPropagation(); newChat(); }} title="Start a new chat. This one stays in your chats.">New chat</button>}
      {busy
        ? <button className="send stop" onClick={(e) => { e.stopPropagation(); void bridge?.assistantStop(); }} title="Stop the answer"><Icon name="stop" size={11} /></button>
        : <button className="send" disabled={!text.trim() || !bridge || Boolean(away)} onClick={(e) => { e.stopPropagation(); void send(); }} title="Send (↩) · new line (⇧↩)"><Icon name="send" size={15} /></button>}
    </div>
  </div>;
  const elsewhere = away && <div className="chat-away"><span className="dots"><i /><i /><i /></span><span>Still answering in “{away.title}”. One answer at a time.</span><button className="ghost small" onClick={() => void openChat(away.id)}>Open it</button></div>;
  const waitingOnYou = c.ceo ? <a href="#" onClick={(e) => { e.preventDefault(); navigate({ name: "ceo" }); }}>{plural(c.ceo, "thing")} waiting on you</a> : "nothing waiting on you";

  return <div className={`home ${panel ? "with-panel" : ""} ${fresh ? "fresh" : ""}`}>
    <section className="chat">
      <div className="chat-tools">
        {outside && <button className={`lamp ${osheet ? "on" : ""}`} onClick={() => { setSheet(false); setOsheet((x) => !x); }} title="Outside work: what you did in Claude Code, Codex, Cursor or Gemini, against your tasks"><Icon name="refresh" size={15} />{outside.waiting > 0 ? <i className="lamp-n">{outside.waiting}</i> : outside.running ? <i className="lamp-live" /> : null}</button>}
        <button className={`lamp ${sheet ? "on" : ""}`} onClick={() => { setOsheet(false); setSheet((x) => !x); }} title="Your chats: search, open, pin, rename (⇧⌘H)"><Icon name="clock" size={15} />{chats.some((c) => c.live && !c.current) && <i className="lamp-live" />}</button>
        <button className={`lamp ${panel ? "on" : ""}`} onClick={togglePanel} title={panel ? "Hide the side panel" : "Show the side panel"}><Icon name="panel" size={15} /></button>
      </div>
      {sheet && <ChatsSheet chats={chats} onOpen={(id, mid) => void openChat(id, mid)} onNew={newChat} onClose={() => setSheet(false)} onChanged={loadChats} />}
      {osheet && outside && <OutsideSheet v={outside} onClose={() => setOsheet(false)} />}
      <div className="chat-scroll" ref={scroller}>
        <div className="chat-col">
          {fresh ? <>
            <div className="hello">
              <h1>{greeting(new Date().getHours())}, {first}</h1>
              <p>{c.working ? `${plural(c.working, "agent")} working` : "Nobody is working"}, {plural(c.tasks, "open task")}, {waitingOnYou}.</p>
            </div>
            {composer}
            {elsewhere}
            {err && <div className="small c-nogo chat-err">{err}</div>}
            <OutsideStrip v={outside} open={() => { setSheet(false); setOsheet(true); }} />
            {recent.length > 0 && <div className="recent">
              <span>Pick up</span>
              {recent.map((c) => <button key={c.id} className="recent-chip" onClick={() => void openChat(c.id)} title={c.preview}>{c.live && <span className="dots"><i /><i /><i /></span>}<b>{c.title}</b><i>{when(c.updatedAt)}</i></button>)}
              <button className="recent-all" onClick={() => setSheet(true)}>All {chats.length} chats<Icon name="chevron" size={11} /></button>
            </div>}
            <FirstDay s={s} ask={(q) => void send(q)} canAsk={Boolean(bridge)} />
            <div className="starters" data-art-end>{(s.tasks.length ? STARTERS : FIRST_STARTERS).map((q) => <button key={q} className="starter" onClick={() => void send(q)} disabled={!bridge}><span>{q}</span><Icon name="chevron" size={12} /></button>)}</div>
          </> : <>
            {v?.chat && <ChatTitle chat={v.chat} onChanged={loadChats} />}
            {msgs.map((m) => <Message key={m.id} m={m} />)}
            {busy && <div className="asst-msg them live">
              <div className="asst-meta"><img className="asst-mark" src={logoMark} alt="" /><span>Assistant</span><span className="muted">{v?.activity ?? "thinking"}</span><span className="dots"><i /><i /><i /></span></div>
              {v?.partial ? <Markdown text={stripActions(v.partial)} /> : null}
            </div>}
            <div ref={end} className="chat-end" />
          </>}
        </div>
      </div>
      {!fresh && <div className="chat-dock"><div className="chat-col">{elsewhere}{composer}{err && <div className="small c-nogo chat-err">{err}</div>}</div></div>}
    </section>
    {panel && <SidePanel s={s} plan={plan} />}
  </div>;
}

// ------------------------------------------------------------------ the first day
/** A company that has never been started: the three things between a new founder and agents at work. It goes away for
 *  good once the company has been started, or when the founder closes it. */
function FirstDay({ s, ask, canAsk }: { s: Snapshot; ask: (q: string) => void; canAsk: boolean }) {
  const m = useModels();
  const key = `switchyard.firstday.${s.roster.company}`;
  const [closed, setClosed] = useState(() => { try { return localStorage.getItem(key) === "closed"; } catch { return false; } });
  if (closed || !s.settings.autonomyPaused || s.settings.pausedAt) return null;
  const model = m ? m.sources.some((x) => x.on && x.inEngine && (x.kind === "key" ? x.hasKey || x.keyless : x.kind==="builtin"?x.installed:x.readiness==="session ready")) : null;
  const work = s.tasks.length > 0;
  const rows: { done: boolean | null; title: string; note: string; act?: { label: string; go: () => void; disabled?: boolean } }[] = [
    { done: model, title: "Connect what your agents run on", note: model ? "A source is configured. The first request checks model access." : "Connect Codex, Claude Code, Gemini, Grok or Devin on this computer.", act: model ? undefined : { label: "Open Models", go: () => navigate({ name: "models" }) } },
    { done: work, title: "Give the team its first work", note: work ? `${plural(s.tasks.length, "task")} on the board.` : "Ask the assistant to turn your first goal into tasks for each department. It proposes, you apply.", act: work ? undefined : { label: "Draft the tasks", go: () => ask("Turn my first goal into tasks for each department."), disabled: !canAsk } },
    { done: false, title: "Press Resume when you like the plan", note: "Use Resume in the top right to start company work. Stop all pauses it again." },
  ];
  return <div className="firstday">
    <div className="firstday-h"><b>Your first day at {s.roster.company}</b><button className="ghost small" onClick={() => { try { localStorage.setItem(key, "closed"); } catch { /* private window */ } setClosed(true); }} title="Hide this for good">Hide</button></div>
    {rows.map((r) => <div key={r.title} className={`firstday-row ${r.done ? "done" : ""}`}>
      <span className="firstday-tick">{r.done ? <Icon name="check" size={12} /> : null}</span>
      <span className="firstday-txt"><b>{r.title}</b><i>{r.note}</i></span>
      {r.act && <button className="small" disabled={r.act.disabled} onClick={r.act.go}>{r.act.label}</button>}
    </div>)}
  </div>;
}

// ------------------------------------------------------------------ the side panel
function SidePanel({ s, plan }: { s: Snapshot; plan: Plan | null }) {
  const c = ceoItems(s);
  const [tab, setTab] = useState<"you" | "plan" | "team">(c.count ? "you" : "plan");
  const working = useMemo(() => s.roster.agents.filter((a) => presenceOf(s, a.id) === "working"), [s]);
  const TABS = [{ id: "you", label: "Needs you", n: c.count }, { id: "plan", label: "Plan", n: plan?.ready.length ?? 0 }, { id: "team", label: "Working", n: working.length }] as const;
  return <aside className="home-panel" data-art-soft>
    <div className="hp-tabs">{TABS.map((t) => <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>{t.label}{t.n > 0 && <i>{t.n}</i>}</button>)}</div>
    <div className="hp-body">
      {tab === "you" && <NeedsYou s={s} />}
      {tab === "plan" && (plan ? <PlanView s={s} p={plan} /> : <div className="hp-empty">The work plan shows in the desktop app.</div>)}
      {tab === "team" && (working.length
        ? working.map((a) => { const t = taskById(s, s.presence[a.id]?.taskId); return <button key={a.id} className="hp-row" onClick={() => navigate({ name: "agent", id: a.id })}>
          <Avatar name={a.name} id={a.id} size={26} /><span className="hp-main"><b>{a.name}</b><i>{t ? t.title : a.title}</i></span>
        </button>; })
        : <div className="hp-empty"><Dot s="unknown" />Nobody is working right now.{s.settings.autonomyPaused ? " Press Resume to start company work." : ""}</div>)}
    </div>
  </aside>;
}

function NeedsYou({ s }: { s: Snapshot }) {
  const c = ceoItems(s);
  const decisions = [...c.decisions].sort(bySeverityThenAge), blockers = [...c.blockers].sort(bySeverityThenAge);
  if (!c.count) return <div className="hp-empty"><Dot s="go" />Nothing needs you right now. Everything else stays with the departments.</div>;
  const open = () => navigate({ name: "ceo" });
  return <>
    {decisions.length > 0 && <div className="hp-h">Decisions <i>{decisions.length}</i></div>}
    {decisions.map((q) => <button key={q.id} className="hp-row" onClick={open}><SevPill sev={q.severity} /><span className="hp-main"><b>{q.title}</b><i>{q.department ? deptName(s, q.department) : "company"} · <Time ts={q.createdAt} /></i></span></button>)}
    {blockers.length > 0 && <div className="hp-h">In review <i>{blockers.length}</i></div>}
    {blockers.map((b) => { const t = taskById(s, b.taskId); return <button key={b.id} className="hp-row" onClick={open} title={b.summary}><SevPill sev={b.severity} /><span className="hp-main"><b>{t?.title ?? b.needs ?? b.summary}</b><i>{b.kind} blocker · {deptName(s, b.department)} · <Time ts={b.createdAt} /></i></span></button>; })}
    {c.reviews.length > 0 && <div className="hp-h">Reviews <i>{c.reviews.length}</i></div>}
    {c.reviews.map((d) => <button key={d.id} className="hp-row" onClick={open}><Pill s="hold">review</Pill><span className="hp-main"><b>{d.title}</b><i><Time ts={d.createdAt} /></i></span></button>)}
    <button className="hp-more" onClick={open}>Open the Founder's Office<Icon name="chevron" size={12} /></button>
  </>;
}

function PlanView({ s, p }: { s: Snapshot; p: Plan }) {
  const tasks = p.steps.reduce((n, x) => n + x.runs.length, 0);
  const cell = (n: number | string, l: string, title: string, warn = false) => <div className="hp-stat" title={title}><b className={warn ? "c-nogo" : ""}>{n}</b><span>{l}</span></div>;
  return <>
    <div className="hp-stats">
      {cell(p.ready.length, "ready now", "open tasks with an owner, nothing in review and every dependency done")}
      {cell(p.waiting.length, "waiting", "open tasks whose dependencies are still open")}
      {cell(p.held.length, "held", "no owner, in review, awaiting sign-off, or already queued or running")}
      {cell(p.steps.length, "rounds", `${tasks} tasks at ${p.caps.total} runs at once and ${p.caps.perDept} per department`)}
      {p.cycles.length > 0 && cell(p.cycles.length, "loops", "tasks that wait on each other in a circle", true)}
    </div>
    {p.stopped && <div className="hp-note">Company work is paused. Here’s what would run after you press Resume.</div>}
    {p.steps.slice(0, 3).map((st) => <div key={st.label} className="hp-round">
      <div className="hp-h">{st.label} <i>{st.runs.length}</i></div>
      {st.runs.slice(0, 6).map((r) => { const t = taskById(s, r.taskId); return <button key={r.taskId} className="hp-row slim" onClick={() => openTask(r.taskId)}><Dot s="data" /><span className="hp-main"><b>{t ? t.title : tTitle(s, r.taskId)}</b>{t && <i>{deptName(s, t.department)}</i>}</span></button>; })}
      {st.runs.length > 6 && <div className="hp-note">and {st.runs.length - 6} more</div>}
    </div>)}
    {!p.steps.length && <div className="hp-empty">No task is ready to run.</div>}
  </>;
}
