// The founder's conversations with the assistant, inside Home (core/assistant.mjs: one file a conversation, each with
// its own Claude session). A sheet under the clock: search every word ever said, pinned on top, the rest by day; open,
// rename, pin, remove. What came in from a messaging app or the founder's own agent is its own conversation, named
// for where it came from. Nothing here is in the app's sidebar.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../components";
import { bridge, clean, type Chat } from "./ceo-assistant";

const DAY = 86_400_000;
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** When, as a founder reads it: a time today, then Yesterday, a weekday, a date. */
export function when(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso); const d = new Date(t); const today = startOfDay();
  if (t >= today) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (t >= today - DAY) return "Yesterday";
  if (t >= today - 6 * DAY) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], d.getFullYear() === new Date().getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
function groupOf(c: Chat): string {
  if (c.pinned) return "Pinned";
  const t = Date.parse(c.updatedAt ?? c.createdAt ?? ""); const today = startOfDay();
  if (!(t < today)) return "Today";
  if (t >= today - DAY) return "Yesterday";
  if (t >= today - 6 * DAY) return "This week";
  const d = new Date(t);
  return d.toLocaleDateString([], d.getFullYear() === new Date().getFullYear() ? { month: "long" } : { month: "long", year: "numeric" });
}
/** The source of a conversation that did not start in the window: "Telegram", or an agent's name. */
export const sourceName = (s: string | null) => (s ? s.replace(/^agent:/, "") : null);

type Props = { chats: Chat[]; onOpen(id: string, messageId?: string): void; onNew(): void; onClose(): void; onChanged(): void };
export function ChatsSheet({ chats, onOpen, onNew, onClose, onChanged }: Props) {
  const [q, setQ] = useState(""); const [found, setFound] = useState<Chat[] | null>(null);
  const [sel, setSel] = useState(0); const [edit, setEdit] = useState<string | null>(null); const [name, setName] = useState(""); const [sure, setSure] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null); const list = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  // every word ever said: asked after a short pause in typing
  useEffect(() => {
    const words = q.trim(); if (!words) { setFound(null); return; }
    const t = setTimeout(() => { void bridge?.assistantChats?.("search", { q: words }).then((r) => { setFound(r); setSel(0); }, (e) => setErr(clean(e))); }, 140);
    return () => clearTimeout(t);
  }, [q, chats]);
  const rows = found ?? chats;
  const groups = useMemo(() => { const out: { name: string; items: Chat[] }[] = []; for (const c of rows) { const g = found ? "" : groupOf(c); const last = out.at(-1); if (last && last.name === g) last.items.push(c); else out.push({ name: g, items: [c] }); } return out; }, [rows, found]);
  useEffect(() => { list.current?.querySelector(".hc-row.sel")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const act = async (f: () => Promise<unknown> | undefined) => { setErr(null); try { await f(); onChanged(); } catch (e) { setErr(clean(e)); } };
  const onKey = (e: KeyboardEvent) => {
    if (edit) return;
    if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel((n) => Math.min(rows.length - 1, n + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((n) => Math.max(0, n - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); const c = rows[sel]; if (c) onOpen(c.id, c.hits?.[0]?.messageId); }
  };
  const saveName = (id: string) => { const title = name.trim(); setEdit(null); void act(() => bridge?.assistantChats?.("rename", { id, title })); };
  let n = -1;
  return <>
    <div className="hc-back" onClick={onClose} />
    <div className="hc" role="dialog" aria-label="Your chats" onKeyDown={onKey}>
      <div className="hc-top">
        <span className="hc-search"><Icon name="search" size={14} /><input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything you and the assistant said" spellCheck={false} /></span>
        <button className="hc-new" onClick={onNew} title="Start a new chat"><Icon name="plus" size={13} />New chat</button>
      </div>
      {err && <div className="hc-err">{err}</div>}
      <div className="hc-list" ref={list}>
        {!rows.length && <div className="hc-empty">{found ? `Nothing said matches “${q.trim()}”.` : "No chats yet. Ask something and it is kept here."}</div>}
        {groups.map((g) => <div key={g.name || "found"} className="hc-group">
          {g.name && <div className="hc-h">{g.name}</div>}
          {g.items.map((c) => { n++; const i = n; const src = sourceName(c.source);
            return <div key={c.id} className={`hc-row ${i === sel ? "sel" : ""} ${c.current ? "cur" : ""}`} onMouseEnter={() => setSel(i)} onClick={() => { if (edit !== c.id && sure !== c.id) onOpen(c.id, c.hits?.[0]?.messageId); }}>
              <div className="hc-main">
                {edit === c.id
                  ? <input className="hc-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onClick={(e) => e.stopPropagation()} onBlur={() => saveName(c.id)}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") saveName(c.id); if (e.key === "Escape") setEdit(null); }} placeholder="Leave empty to name it after its first message" />
                  : <b>{c.live && <span className="dots"><i /><i /><i /></span>}{c.title}</b>}
                {c.hits?.length ? c.hits.map((h) => <button key={h.messageId} className="hc-hit" onClick={(e) => { e.stopPropagation(); onOpen(c.id, h.messageId); }}><em>{h.role === "founder" ? "You" : "Assistant"}</em>{h.snippet}</button>)
                  : c.preview ? <i>{c.lastRole === "founder" ? "You: " : ""}{c.preview}</i> : null}
              </div>
              {sure === c.id
                ? <div className="hc-sure" onClick={(e) => e.stopPropagation()}><span>Remove it?</span><button onClick={() => setSure(null)}>Keep</button><button className="danger" onClick={() => { setSure(null); void act(() => bridge?.assistantChats?.("remove", { id: c.id })); }}>Remove</button></div>
                : <div className="hc-side">
                  <span className="hc-meta">{c.waiting > 0 && <em className="wait" title="Moves the assistant proposed that you have not applied">{c.waiting} to apply</em>}{src && <em>{src}</em>}{c.current && <em className="here">open</em>}<time>{when(c.updatedAt)}</time></span>
                  <span className="hc-acts" onClick={(e) => e.stopPropagation()}>
                    <button className={c.pinned ? "on" : ""} title={c.pinned ? "Unpin" : "Pin to the top"} onClick={() => void act(() => bridge?.assistantChats?.("pin", { id: c.id, pinned: !c.pinned }))}><Icon name="pin" size={13} /></button>
                    <button title="Rename" onClick={() => { setName(c.named ? c.title : ""); setEdit(c.id); }}><Icon name="pen" size={13} /></button>
                    <button title="Remove from the list" onClick={() => setSure(c.id)}><Icon name="trash" size={13} /></button>
                  </span>
                </div>}
            </div>; })}
        </div>)}
      </div>
      <div className="hc-foot"><span>{found ? `${rows.length} ${rows.length === 1 ? "chat matches" : "chats match"}` : `${chats.length} ${chats.length === 1 ? "chat" : "chats"}, kept on this computer`}</span><span><kbd>↑</kbd><kbd>↓</kbd> move <kbd>↩</kbd> open <kbd>esc</kbd> close</span></div>
    </div>
  </>;
}

/** The title of the open conversation: click it to rename. */
export function ChatTitle({ chat, onChanged }: { chat: Chat; onChanged(): void }) {
  const [edit, setEdit] = useState(false); const [name, setName] = useState("");
  const save = () => { setEdit(false); void bridge?.assistantChats?.("rename", { id: chat.id, title: name.trim() }).then(onChanged, () => {}); };
  const src = sourceName(chat.source);
  return <div className="chat-head">
    {edit ? <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEdit(false); }} placeholder="Name this chat" />
      : <button className="chat-title" title="Rename this chat" onClick={() => { setName(chat.named ? chat.title : ""); setEdit(true); }}>{chat.title}</button>}
    {src && <em>{src}</em>}{chat.pinned && <Icon name="pin" size={12} />}
  </div>;
}
