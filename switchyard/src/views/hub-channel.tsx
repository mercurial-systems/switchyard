// Coordination Hub · the channel: the hub's own messages, and (unless turned off) the times one department talked to
// another somewhere else (in another department's channel or a task thread, or by mentioning someone there). Grouped by
// day, pinned to the newest, with a composer that posts to the hub as the founder and suggests people after "@".
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar, Button, Icon, Markdown, Time } from "../components";
import { openTask } from "../lib/routes";
import { append, useSnapshot } from "../lib/store";
import type { Message, Snapshot } from "../lib/types";
import { crossMessages, deptOfAgent } from "../lib/hub";
import { ErrLine, Who, useAct } from "./ceo-kit";
import { DeptChip } from "./hub-board";

interface Row { m: Message; where: string | null; to: string | null }
const dayOf = (ts: string) => { const d = new Date(ts); const t = new Date(); const y = new Date(Date.now() - 86400_000);
  return d.toDateString() === t.toDateString() ? "Today" : d.toDateString() === y.toDateString() ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }); };

export default function HubChannel({ focus }: { focus: string }) {
  const s = useSnapshot();
  const [others, setOthers] = useState(true);
  const rows = useMemo<Row[]>(() => {
    const own: Row[] = s.messages.filter((m) => m.channel === "hub").map((m) => ({ m, where: null, to: null }));
    const seen = new Set(own.map((r) => r.m.id));
    const ext: Row[] = [];
    if (others) for (const x of crossMessages(s)) if (!seen.has(x.m.id)) { seen.add(x.m.id); ext.push({ m: x.m, where: whereOf(s, x.m), to: x.to }); }
    let all = [...own, ...ext];
    if (focus) all = all.filter((r) => deptOfAgent(s, r.m.actor) === focus || r.to === focus || (r.m.mentions ?? []).some((id) => deptOfAgent(s, id) === focus));
    return all.sort((a, b) => a.m.ts.localeCompare(b.m.ts)).slice(-200);
  }, [s, others, focus]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; }, [rows.length]);
  const groups: { day: string; rows: Row[] }[] = [];
  for (const r of rows) { const d = dayOf(r.m.ts); const g = groups.at(-1); if (g?.day === d) g.rows.push(r); else groups.push({ day: d, rows: [r] }); }
  const fname = focus ? s.roster.departments.find((d) => d.id === focus)?.name : "";

  return <section className="hub-sec hub-chan">
    <div className="hub-sec-h">
      <div><h2>Hub channel</h2><p>Where departments talk to each other. {others ? "Cross-department talk from other channels shows here too, marked with where it was said." : "Only the hub's own messages."}</p></div>
      <label className="hub-toggle"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />Include talk from other channels</label>
    </div>
    <div className="hub-feed" ref={box}>
      {groups.length ? groups.map((g) => <div key={g.day} className="hub-day">
        <div className="hub-day-h"><span>{g.day}</span></div>
        {g.rows.map((r, i) => <Msg key={r.m.id} s={s} r={r} cont={i > 0 && g.rows[i - 1].m.actor === r.m.actor && !r.where && !g.rows[i - 1].where && Date.parse(r.m.ts) - Date.parse(g.rows[i - 1].m.ts) < 10 * 60_000} />)}
      </div>)
        : <div className="hub-feed-empty">
          <Icon name="hub" size={28} />
          <b>{fname ? `Nothing said between ${fname} and another department yet` : "No one has talked across departments yet"}</b>
          <span>Post here to reach several departments at once. Mention someone with @ and they see it in their inbox.</span>
        </div>}
    </div>
    <Composer s={s} focus={focus} />
  </section>;
}

function whereOf(s: Snapshot, m: Message): string | null {
  if (m.channel.startsWith("dept:")) return `in ${s.roster.departments.find((d) => d.id === m.channel.slice(5))?.name ?? m.channel.slice(5)}'s channel`;
  if (m.channel.startsWith("task:")) { const t = s.tasks.find((x) => x.id === m.channel.slice(5)); return t ? `on “${t.title}”` : "on a task"; }
  if (m.channel === "townhall") return "in Town Hall";
  if (m.channel === "review") return "in the Review Room";
  return null;
}

function Msg({ s, r, cont }: { s: Snapshot; r: Row; cont: boolean }) {
  const m = r.m; const a = s.roster.agents.find((x) => x.id === m.actor);
  const name = m.actor === s.founderId ? s.roster.ceo.name : a?.name ?? m.actor;
  const named = (id: string) => (id === s.founderId ? s.roster.ceo.name : s.roster.agents.find((x) => x.id === id)?.name);
  // @id -> **@Name** outside code spans; inside backticks the id stays as written
  const text = m.text.split(/(`[^`]*`)/).map((part) => (part.startsWith("`") ? part : part.replace(/@([a-z0-9][a-z0-9-]*[a-z0-9])/g, (all, id: string) => { const p = named(id); return p ? `**@${p}**` : all; }))).join("");
  const taskId = m.channel.startsWith("task:") ? m.channel.slice(5) : m.refs?.taskId;
  return <div className={`hub-msg ${cont ? "cont" : ""} ${r.where ? "ext" : ""}`}>
    <div className="hub-msg-av">{!cont && <Avatar id={a?.id} name={name} size={30} />}</div>
    <div className="hub-msg-b">
      {!cont && <div className="hub-msg-h">
        <b><Who id={m.actor} /></b>
        {a ? <><span className="dim">{a.title}</span><DeptChip s={s} id={a.department} /></> : m.actor === s.founderId ? <span className="hub-founder">Founder</span> : null}
        {m.kind !== "message" && <span className="hub-kind">{m.kind}</span>}
        <span className="right dim"><Time ts={m.ts} /></span>
      </div>}
      {r.where && <div className="hub-where">
        <Icon name="forward" size={11} />{r.to && <>to <DeptChip s={s} id={r.to} /></>}
        {taskId ? <a href="#" onClick={(e) => { e.preventDefault(); openTask(taskId); }}>{r.where}</a> : <span>{r.where}</span>}
      </div>}
      <div className="hub-msg-t"><Markdown text={text.replace(/([^\n])\n(?!\n)/g, "$1  \n")} /></div>
    </div>
  </div>;
}

function Composer({ s, focus }: { s: Snapshot; focus: string }) {
  const [text, setText] = useState(""); const [pick, setPick] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const { err, act } = useAct();
  const q = /(^|\s)@([a-z0-9-]*)$/i.exec(text)?.[2] ?? null;
  const people = useMemo(() => {
    if (q == null) return [];
    const k = q.toLowerCase();
    const execs = new Set(s.roster.departments.map((d) => d.executive));
    return s.roster.agents.filter((a) => !k || a.id.includes(k) || a.name.toLowerCase().includes(k) || a.title.toLowerCase().includes(k))
      .sort((a, b) => Number(execs.has(b.id)) - Number(execs.has(a.id)) || Number(b.department === focus) - Number(a.department === focus) || a.name.localeCompare(b.name)).slice(0, 6);
  }, [q, s.roster, focus]);
  const insert = (id: string) => { setText((t) => t.replace(/@([a-z0-9-]*)$/i, `@${id} `)); setPick(0); ref.current?.focus(); };
  const post = () => act(async () => { await append("message.posted", { channel: "hub", text: text.trim() }); setText(""); });
  const execs = s.roster.departments.filter((d) => d.executive && d.executive !== s.founderId).slice(0, 3);
  return <div className="hub-comp">
    {people.length > 0 && <div className="hub-mention" role="listbox">{people.map((a, i) => <button key={a.id} role="option" aria-selected={i === pick} className={i === pick ? "on" : ""}
      onMouseDown={(e) => { e.preventDefault(); insert(a.id); }}><Avatar id={a.id} name={a.name} size={20} /><b>{a.name}</b><span className="dim">{a.title}</span><DeptChip s={s} id={a.department} /></button>)}</div>}
    <textarea ref={ref} rows={2} value={text} onChange={(e) => { setText(e.target.value); setPick(0); }}
      placeholder="Write to every department as the founder… @ mentions someone · ⌘↵ posts"
      onKeyDown={(e) => {
        if (people.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setPick((p) => (p + (e.key === "ArrowDown" ? 1 : people.length - 1)) % people.length); return; }
        if (people.length && (e.key === "Tab" || (e.key === "Enter" && !e.metaKey && !e.ctrlKey))) { e.preventDefault(); insert(people[pick].id); return; }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void post().catch(() => {}); }
      }} />
    <div className="hub-comp-f">
      {!text && execs.length > 0 && <div className="hub-sugg">{[
        `@${execs[0].executive} what do you need from another department this week?`,
        "Every executive: name one thing another department is waiting on from you.",
      ].map((t) => <button key={t} onClick={() => { setText(t); ref.current?.focus(); }}>{t.replace(/@([a-z0-9-]+)/, (_x, id: string) => `@${s.roster.agents.find((a) => a.id === id)?.name ?? id}`)}</button>)}</div>}
      <span className="right" />
      <Button tier="primary" icon="send" disabled={!text.trim()} onClick={post}>Post to the hub</Button>
    </div>
    <ErrLine err={err} />
  </div>;
}
