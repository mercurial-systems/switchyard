// Review Room · Sessions: every agent session the Switchyard knows, high level first. The band (running now, queued,
// waiting on someone, ended in 24 h, tokens), the groups with a pip per department, then the lanes: group ->
// department (authority, live count) -> session cards (what, where it came from, who, state, tokens, latest
// line, autonomy actions). A card opens the session docked below (review-dock.tsx): the live Workbench session to read,
// type and steer in. Arrows move between cards, Enter opens, Esc closes. Derivations: src/lib/sessions.ts.
import { providerName } from "../lib/models";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as KE } from "react";
import { Avatar, Button, Icon, Select, useNow } from "../components";
import { navigate } from "../lib/routes";
import { useWaiting } from "../lib/harness";
import { presenceOf } from "../lib/select";
import { useLiveRuns, useSnapshot } from "../lib/store";
import type { Snapshot } from "../lib/types";
import {
  NO_FILTERS, STATES, compact, filterCards, sessionCards, sessionSummary,
  type Filters, type SessionCard, type Sort, type StateFilter, type Summary,
} from "../lib/sessions";
import SessionDock from "./review-dock";
import { ORIGIN_ICON, StateMark, tokenLine, Said } from "./review-kit";
import "./review-sessions.css";

const KEY = "switchyard.review.sessions";
const load = (): { f: Filters; sort: Sort; open: string | null; dock: number } => {
  try { const j = JSON.parse(localStorage.getItem(KEY) || "null"); if (j) return { f: { ...NO_FILTERS, ...j.f }, sort: j.sort ?? "recent", open: j.open ?? null, dock: Number(j.dock) || 0 }; } catch { /* a convenience */ }
  return { f: NO_FILTERS, sort: "recent", open: null, dock: 0 };
};
const save = (v: ReturnType<typeof load>) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* a convenience */ } };

declare global { interface Window { switchyardSessions?: { questions(ids: string[]): Promise<Record<string, string>> } } }
/** The engine's pending question per live session (electron/main.cjs "sessions (Review Room)"), every 4 s while the
 * Review Room is open; undefined outside the desktop app. */
function useQuestions(ids: string): Record<string, string> | undefined {
  const [q, setQ] = useState<Record<string, string> | undefined>(undefined);
  useEffect(() => {
    const b = window.switchyardSessions; if (!b) return;
    let on = true;
    const tick = () => void b.questions(ids ? ids.split(",") : []).then((x) => { if (on) setQ((p) => (JSON.stringify(p) === JSON.stringify(x) ? p : x)); }, () => {});
    tick(); const t = setInterval(tick, 4000); return () => { on = false; clearInterval(t); };
  }, [ids]);
  return q;
}

/** Cards and the band, re-derived when the record, the live runs, the pending questions or the Workbench's waiting
 * sessions change. */
export function useSessions() {
  const s = useSnapshot(); const live = useLiveRuns(); const waiting = useWaiting().map((n) => n.sessionId).join(",");
  const questions = useQuestions(live.filter((r) => r.state === "running" && r.sessionId).map((r) => r.sessionId).join(","));
  const now = useNow(30_000);
  return useMemo(() => {
    const cards = sessionCards(s, live, { now, waiting: waiting ? waiting.split(",") : [], questions });
    return { s, cards, summary: sessionSummary(s, cards, live, now) };
  }, [s, live, waiting, questions, now]);
}

export default function Sessions({ data }: { data: ReturnType<typeof useSessions> }) {
  const { s, cards, summary } = data;
  const [st, setSt] = useState(load);
  useEffect(() => save(st), [st]);
  const f = st.f; const setF = (p: Partial<Filters>) => setSt((v) => ({ ...v, f: { ...v.f, ...p } }));
  const shown = useMemo(() => filterCards(cards, f), [cards, f]);
  const order = useMemo(() => BUCKETS.flatMap((b) => sortRows(shown.filter((c) => b.states.includes(c.state)), st.sort)), [shown, st.sort]);
  const open = cards.find((c) => c.key === st.open) ?? null;
  const setOpen = (key: string | null) => setSt((v) => ({ ...v, open: key }));
  const [cursor, setCursor] = useState<string | null>(st.open);
  const [showAll, setShowAll] = useState(false);
  const over = useRef<HTMLDivElement>(null);

  // Arrows move between cards (by where they sit on screen), Enter opens, Esc closes the session. Not while typing, and
  // not while the task drawer or the palette is up (App owns Esc there).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (document.querySelector(".scrim, .palette")) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "Escape") { if (st.open) { setOpen(null); e.preventDefault(); } return; }
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!e.key.startsWith("Arrow")) return;
      const els = [...(over.current?.querySelectorAll<HTMLElement>(".rs-row") ?? [])]; if (!els.length) return;
      e.preventDefault();
      const from = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".rs-row") ?? els.find((x) => x.dataset.key === cursor) ?? null;
      const to = from ? nearest(from, els, e.key) ?? from : els[0];
      setCursor(to.dataset.key ?? null); to.focus({ preventScroll: true }); to.scrollIntoView({ block: "nearest", behavior: smooth() });
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  });
  // Bring the opened card into view once the dock has opened (the overview is shorter then).
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => over.current?.querySelector<HTMLElement>(`.rs-row[data-key="${CSS.escape(open.key)}"]`)?.scrollIntoView({ block: "nearest", behavior: smooth() }), 300);
    return () => clearTimeout(t);
  }, [open?.key]);

  const people = useMemo(() => [...new Map(cards.map((c) => [c.agentId, c.agentName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [cards]);
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
  let i = 0;
  return <div className={`rs-body ${open ? "docked" : ""}`}>
    <div className="rs-over" ref={over}>
      <Band summary={summary} state={f.state} onState={(x) => setF({ state: f.state === x ? "all" : x })} group={f.group} dept={f.dept} onGroup={(g) => setF({ group: f.group === g ? "" : g, dept: "" })} onDept={(d, g) => setF({ dept: f.dept === d ? "" : d, group: g })} />
      <div className="rs-filters" role="search">
        <label className="rs-search"><Icon name="search" size={14} /><input value={f.q} onChange={(e) => setF({ q: e.target.value })} placeholder="Search task, person, run…" aria-label="search sessions" /></label>
        <select value={f.dept ? `d:${f.dept}` : f.group ? `g:${f.group}` : ""} aria-label="group or department" onChange={(e) => { const v = e.target.value;
          setF(v.startsWith("d:") ? { dept: v.slice(2), group: s.roster.departments.find((d) => d.id === v.slice(2))?.group ?? "" } : v.startsWith("g:") ? { group: v.slice(2), dept: "" } : { group: "", dept: "" }); }}>
          <option value="">All departments</option>
          {s.roster.groups.map((g) => <optgroup key={g} label={g}><option value={`g:${g}`}>All of {g}</option>{s.roster.departments.filter((d) => d.group === g).map((d) => <option key={d.id} value={`d:${d.id}`}>{d.name}</option>)}</optgroup>)}
        </select>
        <Select value={f.state} onChange={(v) => setF({ state: v as StateFilter })} options={STATE_OPTIONS} />
        <Select value={f.provider} onChange={(v) => setF({ provider: v })} options={[{ value: "", label: "Any provider" }, { value: "claude", label: "Claude" }, { value: "codex", label: "Codex" }]} />
        <Select value={f.person} onChange={(v) => setF({ person: v })} options={[{ value: "", label: "Anyone" }, ...people.map(([value, label]) => ({ value, label }))]} />
        <span className="rs-count">{shown.length === cards.length ? `${cards.length} sessions` : `${shown.length} of ${cards.length}`}</span>
        {filtered && <button className="small icon ghost" title="clear the filters" aria-label="clear the filters" onClick={() => setF(NO_FILTERS)}><Icon name="x" size={13} /></button>}
        <span className="rs-sort"><span className="label">Sort</span><Select value={st.sort} onChange={(v) => setSt((x) => ({ ...x, sort: v as Sort }))} options={[{ value: "recent", label: "Recent activity" }, { value: "priority", label: "Priority" }, { value: "department", label: "Department" }]} /></span>
      </div>
      {!cards.length && <div className="vb-calm">No sessions yet. Start work on a task, or Start fixing in a department, and its session shows here while it is queued, while it runs and for a day after.</div>}
      {cards.length > 0 && !shown.length && <div className="vb-calm">No session matches these filters. <Button small onClick={() => setF(NO_FILTERS)}>Clear filters</Button></div>}
      {BUCKETS.map((b) => { const rows = sortRows(shown.filter((c) => b.states.includes(c.state)), st.sort);
        if (!rows.length) return null;
        const more = b.id === "ended" && !showAll && rows.length > ENDED_SHOWN; const list = more ? rows.slice(0, ENDED_SHOWN) : rows;
        return <section key={b.id} className={`rs-bucket b-${b.id}`} aria-label={b.label}>
          <div className="rs-bucket-h"><span className={`rs-dot ${b.dot}`} /><b>{b.label}</b><span className="n">{rows.length}</span><span className="hint">{b.hint}</span></div>
          <div className="rs-table" role="list">
            {list.map((c) => <Row key={c.key} c={c} s={s} idx={i++} sel={open?.key === c.key} cur={(cursor ?? order[0]?.key) === c.key}
              onOpen={() => { setCursor(c.key); setOpen(open?.key === c.key ? null : c.key); }} />)}
          </div>
          {more && <button className="rs-more" onClick={() => setShowAll(true)}>Show {rows.length - ENDED_SHOWN} more ended sessions</button>}
        </section>; })}
    </div>
    {open && <SessionDock key={open.key} c={open} s={s} height={st.dock} onHeight={(h) => setSt((v) => ({ ...v, dock: h }))} onClose={() => setOpen(null)} />}
  </div>;
}

const STATE_OPTIONS = [
  { value: "all", label: "Any state" }, { value: "active", label: "Active" }, { value: "running", label: "Running" }, { value: "queued", label: "Queued" },
  { value: "attention", label: "Waiting on someone" }, { value: "blocked", label: "In review" }, { value: "finished", label: "Ended (24 h)" },
  { value: "delivered", label: "Delivered" }, { value: "ended", label: "Ended, nothing delivered" }, { value: "failed", label: "Failed" }, { value: "stopped", label: "Stopped" },
];
/** The list is grouped by what a session needs, not by department: what needs someone first, then what runs, what waits
 * for a slot, and what ended in the last day (the first few; the rest behind "Show more"). Each session is one row. */
const BUCKETS: { id: string; label: string; hint: string; dot: string; states: SessionCard["state"][] }[] = [
  { id: "attention", label: "Needs attention", hint: "a question, a review or a decision is holding these", dot: "caution", states: ["waiting", "blocked"] },
  { id: "running", label: "Running now", hint: "working right now", dot: "data live", states: ["running"] },
  { id: "queued", label: "Queued", hint: "waiting for a run slot, the engine or their department's queue", dot: "hold", states: ["queued"] },
  { id: "ended", label: "Ended in the last day", hint: "delivered, stopped or failed", dot: "unknown", states: ["delivered", "ended", "failed", "stopped"] },
];
const ENDED_SHOWN = 8;
const PRI: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
function sortRows(rows: SessionCard[], sort: Sort): SessionCard[] {
  const by = sort === "priority" ? (a: SessionCard, b: SessionCard) => (PRI[a.priority ?? ""] ?? 9) - (PRI[b.priority ?? ""] ?? 9) || b.activityAt - a.activityAt
    : sort === "department" ? (a: SessionCard, b: SessionCard) => a.deptName.localeCompare(b.deptName) || b.activityAt - a.activityAt
    : (a: SessionCard, b: SessionCard) => b.activityAt - a.activityAt;
  return [...rows].sort(by);
}
const smooth = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/** The card under the arrow: the closest one in that direction (its centre), favouring the same column or row. */
function nearest(from: HTMLElement, els: HTMLElement[], key: string): HTMLElement | null {
  const a = from.getBoundingClientRect(); const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best: HTMLElement | null = null, score = Infinity;
  for (const el of els) {
    if (el === from) continue;
    const b = el.getBoundingClientRect(); const dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
    const along = key === "ArrowRight" ? dx : key === "ArrowLeft" ? -dx : key === "ArrowDown" ? dy : -dy;
    const across = key === "ArrowRight" || key === "ArrowLeft" ? Math.abs(dy) : Math.abs(dx);
    if (along <= 4) continue;
    const sc = along + across * 3; if (sc < score) { score = sc; best = el; }
  }
  return best;
}

function Band({ summary: m, state, onState, group, dept, onGroup, onDept }: {
  summary: Summary; state: StateFilter; onState: (x: StateFilter) => void; group: string; dept: string; onGroup: (g: string) => void; onDept: (d: string, g: string) => void;
}) {
  const tile = (x: StateFilter, n: number, label: string, s: string, hint: string) => <button className={`rs-metric ${state === x ? "on" : ""}`} onClick={() => onState(x)} title={hint} aria-pressed={state === x}>
    <span className="label">{label}</span><b className={n ? `c-${s}` : ""}>{n}</b>
  </button>;
  return <div className="rs-band">
    <div className="rs-metrics">
      {tile("running", m.running, "Running now", "data", "sessions working right now")}
      {tile("queued", m.queued, "Queued", "hold", "requested, waiting for a run slot, the engine or their department queue")}
      {tile("attention", m.waiting, "Waiting on someone", "caution", "a question in the session, an open decision or a review")}
      {tile("finished", m.finished, "Ended · 24 h", "unknown", "delivered, stopped or failed in the last 24 hours")}
      <div className="rs-metric static" title={`${m.tokens.toLocaleString("en-US")} tokens counted (input minus cache reads, plus output) in runs started in the last 24 h · ${m.cacheRead.toLocaleString("en-US")} cache reads beside them`}>
        <span className="label">Tokens · 24 h</span><b>{compact(m.tokens)}</b><i>{compact(m.cacheRead)} cached</i>
      </div>
    </div>
    <div className="rs-groups">{m.groups.map((g) => { const active = g.running + g.queued + g.waiting;
      return <div key={g.group} className={`rs-gtile ${group === g.group ? "on" : ""}`}>
        <button className="rs-gname" onClick={() => onGroup(g.group)} aria-pressed={group === g.group} title={`show only ${g.group}`}>
          <span className="label">{g.group}</span><b className={active ? "" : "dim"}>{active}</b>
        </button>
        <div className="rs-gline tiny">{active || g.finished ? [g.running && `${g.running} running`, g.queued && `${g.queued} queued`, g.waiting && `${g.waiting} waiting`, g.finished && `${g.finished} ended`].filter(Boolean).join(" · ") : "quiet"}</div>
        <div className="rs-pips">{g.depts.map((d) => <button key={d.id} className={`rs-pip ${d.top ? `p-${STATES[d.top].s}` : ""} ${dept === d.id ? "on" : ""}`} onClick={() => onDept(d.id, g.group)}
          title={`${d.name}: ${d.live ? `${d.live} active${d.top ? ` (${STATES[d.top].label.toLowerCase()})` : ""}` : "quiet"} · ${d.authority.paused ? "autonomy paused" : d.authority.mode}`} aria-label={`${d.name}, ${d.live} active`}>{d.live > 1 ? d.live : ""}</button>)}</div>
      </div>; })}</div>
  </div>;
}

/** One session on one row: where it stands, what it is (and its latest line), who works it, which department, how it
 * started. Click (or Enter) opens it docked below. */
function Row({ c, s, idx, sel, cur, onOpen }: { c: SessionCard; s: Snapshot; idx: number; sel: boolean; cur: boolean; onOpen: () => void }) {
  const x = STATES[c.state];
  const line = c.state === "running" ? c.activity ?? "working…" : c.detail;
  const goals = c.trail.filter((t) => t.kind !== "task");
  const key = (e: KE) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } };
  return <div className={`rs-row st-${c.state} ${sel ? "sel" : ""}`} data-key={c.key} role="listitem button" tabIndex={cur ? 0 : -1} aria-pressed={sel} onClick={onOpen} onKeyDown={key}
    style={{ "--i": Math.min(idx, 14) } as CSSProperties} aria-label={`${c.title}, ${x.label}, ${c.agentName}`}>
    <div className="c-state"><StateMark c={c} />{c.priority && <span className={`rs-pri ${c.priority}`}>{c.priority}</span>}</div>
    <div className="c-what">
      <div className="t" title={c.title}>{c.title}</div>
      <div className={`l s-${x.s}`} title={[goals.map((g) => g.title).join(" › "), line].filter(Boolean).join("\n")}>
        {goals.length > 0 && <span className="trail">{goals.at(-1)!.title}<i>›</i></span>}{c.state === "running" ? <><span className="caret">›</span>{line}</> : <Said line={line} me={s.roster.ceo.name} />}
      </div>
    </div>
    <div className="c-who"><Avatar id={c.agentId} name={c.agentName} p={presenceOf(s, c.agentId)} size={26} /><span><b>{c.agentName}</b><i>{c.agentTitle}</i></span></div>
    <div className="c-dept"><a href="#" onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigate({ name: "dept", id: c.deptId }); }}>{c.deptName}</a><i>{c.group}</i></div>
    <div className="c-foot">
      <span className="rs-origin" title={`how it started: ${c.origin.label}${c.runs > 1 ? ` · run ${c.runs} in this session` : ""}`}><Icon name={ORIGIN_ICON[c.origin.kind]} size={12} /><span className="t">{c.origin.label}</span></span>
      <span className="rs-tok">{tokenLine(c) ?? (c.provider ? providerName(c.provider) : "")}</span>
    </div>
  </div>;
}
