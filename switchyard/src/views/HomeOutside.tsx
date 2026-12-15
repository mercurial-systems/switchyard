// Outside work, inside Home (core/outside.mjs, electron/outside.cjs): what the founder did in Claude Code, Codex,
// Cursor and Gemini on this computer, read against the open tasks. A strip under the composer says what was found;
// the sheet lists each proposed change (done, out of date, new task, note) with where it came from, and the founder
// applies them. The folders that count as this startup's are the founder's choice.
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../components";
import { openTask } from "../lib/routes";
import { clean } from "./ceo-assistant";
import { when } from "./HomeChats";

export type OItem = { id: string; kind: "done" | "outdated" | "note" | "new" | "stale"; quietDays?: number; taskId?: string; title: string; text: string; sure: boolean; state: "open" | "applied" | "dismissed"; note?: string; failed?: string; auto?: boolean;
  from?: { source: string; folder: string; title: string | null; at: string } | null };
export type OView = { on: boolean; folders: string[]; auto: boolean; days: number; lastSyncAt: string | null; lastCheckAt: string | null; by: string | null; running: boolean; step: string | null; error: string | null; summary: string;
  sessions: { source: string; folder: string; title: string | null; at: string }[]; items: OItem[]; waiting: number; tally: string; sources: Record<string, string>; canWrite: boolean };
type Folder = { folder: string; name: string; sessions: number; lastAt: string; sources: string[] };
type Api = { outside(op: string, arg?: unknown): Promise<unknown>; onOutside(cb: (v: OView) => void): () => void };
const api = (): Api | null => { const w = (window as unknown as { switchyard?: Partial<Api> }).switchyard; return w?.outside && w.onOutside ? (w as Api) : null; };
const call = <T,>(op: string, arg?: unknown) => (api() ?? (() => { throw new Error("this lives in the desktop app"); })()).outside(op, arg) as Promise<T>;

export function useOutside(): OView | null {
  const [v, setV] = useState<OView | null>(null);
  useEffect(() => { const a = api(); if (!a) return; void call<OView>("state").then(setV, () => {}); return a.onOutside(setV); }, []);
  return v;
}
const KIND: { kind: OItem["kind"]; name: string; verb: string }[] = [
  { kind: "done", name: "Done", verb: "closes the task as done" }, { kind: "outdated", name: "Out of date", verb: "takes the task off the list" },
  { kind: "new", name: "New tasks", verb: "adds the task, with the department's lead as owner" }, { kind: "note", name: "Moved on", verb: "posts a note on the task" },
  { kind: "stale", name: "Gone quiet", verb: "retires the task; tick the ones that no longer matter" },
];
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~").replace(/^[A-Z]:\\Users\\[^\\]+/, "~");

/** Under the composer: what was found, or the invitation to set it up. Nothing when there is nothing to say. */
export function OutsideStrip({ v, open }: { v: OView | null; open(): void }) {
  if (!v || !api()) return null;
  if (v.running) return <button className="os-strip" onClick={open}><span className="dots"><i /><i /><i /></span><span>{v.step ?? "Reading your sessions"}…</span></button>;
  if (!v.folders.length) return <button className="os-strip invite" onClick={open}><Icon name="refresh" size={14} /><span><b>Also working in Claude Code, Codex, Cursor or Gemini?</b> Switchyard can read those sessions on this computer and keep your tasks true.</span><em>Set it up</em></button>;
  if (v.waiting) return <button className="os-strip found" onClick={open}><Icon name="refresh" size={14} /><span><b>From your work outside Switchyard:</b> {v.tally}.</span><em>Review</em></button>;
  if (v.error) return <button className="os-strip" onClick={open}><Icon name="refresh" size={14} /><span>Outside work could not be read: {v.error}</span><em>Open</em></button>;
  return null;
}

export function OutsideSheet({ v, onClose }: { v: OView; onClose(): void }) {
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState("");
  const [setup, setSetup] = useState(!v.folders.length);
  const open = useMemo(() => v.items.filter((x) => x.state === "open"), [v.items]);
  const past = useMemo(() => v.items.filter((x) => x.state !== "open"), [v.items]);
  const [off, setOff] = useState<Set<string>>(new Set());   // unticked; the ones to look at first start unticked
  useEffect(() => { setOff((cur) => { const n = new Set(cur); for (const x of open) if (!x.sure && !cur.has(`seen:${x.id}`)) { n.add(x.id); n.add(`seen:${x.id}`); } return n; }); }, [open]);
  const picked = open.filter((x) => !off.has(x.id));
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr(clean(e)); } setBusy(""); };
  const tick = (id: string) => setOff((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const src = (s: string) => v.sources[s] ?? s;

  return <>
    <div className="hc-back" onClick={onClose} />
    <div className="hc os" role="dialog" aria-label="Outside work" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="os-top">
        <div><b>Outside work</b><i>{v.running ? `${v.step ?? "Reading"}…` : v.lastSyncAt ? `Read ${when(v.lastSyncAt)}${v.sessions.length ? ` · ${v.sessions.length} ${v.sessions.length === 1 ? "session" : "sessions"} from ${[...new Set(v.sessions.map((s) => src(s.source)))].join(", ")}` : ""}` : "Your own agent sessions on this computer, kept in step with your tasks"}</i></div>
        {!setup && v.folders.length > 0 && (v.running
          ? <button className="hc-new" onClick={() => void call("stop")}>Stop</button>
          : <button className="hc-new" disabled={!v.canWrite} onClick={() => void run("sync", () => call("sync"))}><Icon name="refresh" size={13} />Sync now</button>)}
      </div>
      {(err ?? v.error) && <div className="hc-err">{err ?? v.error}</div>}
      {setup ? <Setup v={v} done={() => setSetup(false)} fail={setErr} /> : <>
        <div className="hc-list os-list">
          {v.summary && <p className="os-sum">{v.summary}{v.by === "words" && <em> No model was signed in, so these are matched by words only.</em>}</p>}
          {!open.length && <div className="hc-empty">{v.running ? "Reading what you did against your open tasks. This takes a minute." : v.lastSyncAt ? "Your tasks are in step with your outside work. Switchyard looks again every few minutes." : "Press Sync now to read your sessions against your open tasks."}</div>}
          {KIND.map((k) => { const rows = open.filter((x) => x.kind === k.kind); if (!rows.length) return null;
            return <div key={k.kind} className="hc-group">
              <div className="hc-h">{k.name} <span>· applying {k.verb}</span>{k.kind === "stale" && <button className="ya-link os-all" onClick={(e) => { e.preventDefault(); const all = rows.every((x) => !off.has(x.id)); setOff((cur) => { const n = new Set(cur); for (const x of rows) { if (all) n.add(x.id); else n.delete(x.id); } return n; }); }}>{rows.every((x) => !off.has(x.id)) ? "untick all" : `tick all ${rows.length}`}</button>}</div>
              {rows.map((x) => <label key={x.id} className={`os-row ${off.has(x.id) ? "off" : ""}`}>
                <input type="checkbox" checked={!off.has(x.id)} onChange={() => tick(x.id)} />
                <span className="os-main">
                  <b>{x.taskId ? <a href="#" onClick={(e) => { e.preventDefault(); openTask(x.taskId!); }}>{x.title}</a> : x.title}{x.kind === "stale" ? <em className="look">quiet {x.quietDays} days</em> : !x.sure && <em className="look">have a look first</em>}</b>
                  {x.kind !== "stale" && <i>{x.text}</i>}
                  {x.failed && <i className="bad">Could not apply: {x.failed}</i>}
                  {x.from && <small>{src(x.from.source)}{x.from.folder ? ` · ${x.from.folder}` : ""} · {when(x.from.at)}{x.from.title ? ` · “${x.from.title}”` : ""}</small>}
                </span>
              </label>)}
            </div>; })}
          {past.length > 0 && <div className="hc-group os-past">
            <div className="hc-h">Lately</div>
            {past.map((x) => <div key={x.id} className="os-done"><Icon name={x.state === "applied" ? "check" : "x"} size={12} /><span>{KIND.find((k) => k.kind === x.kind)?.name}: {x.title}{x.auto ? " (on its own)" : ""}</span></div>)}
          </div>}
        </div>
        <div className="os-foot">
          <label className="os-auto" title="Only what the model is sure of, and never a task thrown out: those always wait for you"><input type="checkbox" checked={v.auto} disabled={!v.canWrite} onChange={(e) => void run("set", () => call("set", { auto: e.target.checked }))} />Apply the sure ones on its own</label>
          <button className="ya-link" onClick={() => setSetup(true)}>{v.folders.length} {v.folders.length === 1 ? "folder" : "folders"}</button>
          <span className="grow" />
          {open.length > 0 && <>
            <button className="hc-new" disabled={!!busy || !picked.length} onClick={() => void run("dismiss", () => call("dismiss", { ids: picked.map((x) => x.id) }))}>Dismiss {picked.length}</button>
            <button className="hc-new primary" disabled={!!busy || !picked.length || !v.canWrite} onClick={() => void run("apply", () => call("apply", { ids: picked.map((x) => x.id) }))}>{busy === "apply" ? "Applying…" : `Apply ${picked.length}`}</button>
          </>}
        </div>
      </>}
    </div>
  </>;
}

/** Which folders count as this startup's: the ones the founder's agents worked in lately, most recent first. */
function Setup({ v, done, fail }: { v: OView; done(): void; fail(e: string | null): void }) {
  const [found, setFound] = useState<Folder[] | null>(null); const [on, setOn] = useState<Set<string>>(new Set(v.folders)); const [days, setDays] = useState(v.days); const [busy, setBusy] = useState(false);
  useEffect(() => { void call<Folder[]>("folders").then(setFound, (e) => { setFound([]); fail(clean(e)); }); }, []);
  const rows = useMemo(() => { const known = new Map((found ?? []).map((f) => [f.folder, f])); for (const f of on) if (!known.has(f)) known.set(f, { folder: f, name: f.split(/[\\/]/).pop() ?? f, sessions: 0, lastAt: "", sources: [] }); return [...known.values()]; }, [found, on]);
  const flip = (f: string) => setOn((cur) => { const n = new Set(cur); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const save = async () => { setBusy(true); fail(null); try { await call("set", { folders: [...on], days }); if (on.size) await call("sync"); done(); } catch (e) { fail(clean(e)); } setBusy(false); };
  return <>
    <div className="hc-list os-list">
      <p className="os-sum">Tick the folders where this startup's work happens. Switchyard reads the sessions your agents ran there, on this computer, and proposes what to change on your task list: what got done, what is out of date, what was left open. It never reads its own agents' runs, and nothing changes until you apply it.</p>
      {found === null && <div className="hc-empty">Looking at where your agents have been working…</div>}
      {found !== null && !rows.length && <div className="hc-empty">No sessions from Claude Code, Codex, Cursor or Gemini were found on this computer yet. You can still add a folder.</div>}
      {rows.map((f) => <label key={f.folder} className={`os-row ${on.has(f.folder) ? "" : "off"}`}>
        <input type="checkbox" checked={on.has(f.folder)} onChange={() => flip(f.folder)} />
        <span className="os-main"><b>{f.name}</b><small>{home(f.folder)}{f.sessions ? ` · ${f.sessions} ${f.sessions === 1 ? "session" : "sessions"} · ${f.sources.map((s) => v.sources[s] ?? s).join(", ")} · last ${when(f.lastAt)}` : ""}</small></span>
      </label>)}
    </div>
    <div className="os-foot">
      <button className="ya-link" onClick={() => void call<string[]>("pick").then((ps) => setOn((cur) => new Set([...cur, ...ps])), () => {})}>Add a folder…</button>
      <label className="os-auto">Look back<select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 14, 30, 60].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
      <span className="grow" />
      {v.folders.length > 0 && <button className="hc-new" onClick={done}>Cancel</button>}
      <button className="hc-new primary" disabled={busy || !v.canWrite || (!on.size && !v.folders.length)} onClick={() => void save()}>{busy ? "Saving…" : on.size ? `Read ${on.size} ${on.size === 1 ? "folder" : "folders"}` : "Save"}</button>
    </div>
  </>;
}
