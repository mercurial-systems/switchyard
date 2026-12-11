// src/atlas/Atlas.tsx — Atlas: the company drawn as one circuit board. Each area is a region, each department, tool or
// person a chip with one status LED, each flow a copper trace. board.ts builds it from atlas/topology.json in the
// company folder (setup writes the first one: customers, departments, tools), re-read here every 30 s; department chips
// take their state from the record. scene.ts draws it (three.js, render on demand).
// Agents and the founder drive it with `switchyard atlas focus <node> [label]` / `show` (atlas.command): the steps play in order,
// the agent cursors aim at the chip's anchor ([data-atlas-node]), any touch hands the camera back.
import "./atlas.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useSnapshot } from "../lib/store";
import { deptStats } from "../lib/select";
import { build, resolveNode, search, type Board, type Chip, type Status, type Topology } from "./board";
import type { AtlasScene, Lod } from "./scene";

/** One map step (core/rules.mjs 'atlas.command' validates them; at most 20 per command). */
export type AtlasStep =
  | { type: "focus"; node: string; label?: string }
  | { type: "highlight"; nodes: string[]; label?: string }
  | { type: "pulse"; nodes: string[] }
  | { type: "label"; node: string; text: string }
  | { type: "overview" }
  | { type: "clear" };
const SEEN = "switchyard.atlas.played"; // the newest atlas.command this computer has played
const COLOR: Record<Status, string> = { go: "var(--go)", caution: "var(--caution)", nogo: "var(--nogo)", unknown: "var(--fg-4)", idle: "var(--ice-3)" };
const WORD = { caution: "waiting", nogo: "stuck" } as const;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

declare global { interface Window { __atlas?: Record<string, (...a: never[]) => unknown> } }

type Loaded = { topo: Topology; text: string };
/** null = the company folder has no atlas/topology.json yet. A file that is there but is not a board throws. */
async function load(): Promise<Loaded | null> {
  const here = await api.listDir("atlas").catch(() => []);
  if (!here.some((e) => !e.dir && e.name === "topology.json")) return null;
  const t = (await api.readFile("atlas/topology.json")).text;
  const j = JSON.parse(t) as Partial<Topology>;
  if (!j.grid || !Array.isArray(j.grid.cols) || !Array.isArray(j.grid.rows)) throw new Error("atlas/topology.json has no grid (cols, rows, gap)");
  const topo: Topology = { grid: { ...j.grid, gap: j.grid.gap ?? 7 }, groups: j.groups ?? [], regions: j.regions ?? [], chips: j.chips ?? [], flows: j.flows ?? [] };
  return { topo, text: t };
}

export default function Atlas() {
  const s = useSnapshot();
  const [data, setData] = useState<Loaded | null>(null); const [none, setNone] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const go = () => load().then((d) => live && (setData((o) => (d && o?.text === d.text ? o : d)), setNone(!d), setErr(null)), (e) => live && setErr((e as Error).message));
    void go(); const t = setInterval(go, 30_000); return () => { live = false; clearInterval(t); };
  }, []);
  // Department chips take their state from the record.
  const topo = useMemo<Topology | null>(() => {
    if (!data) return null;
    if (!data.topo.chips.some((c) => c.dept)) return data.topo;
    return { ...data.topo, chips: data.topo.chips.map((c) => {
      if (!c.dept || !s.roster.departments.some((d) => d.id === c.dept)) return c.kind === "edge" || c.dept ? c : { ...c, status: "idle" as Status, why: c.note ?? "listed at setup" };
      const st = deptStats(s, c.dept); const open = st.openTasks;
      const status: Status = st.health === "unknown" ? "go" : (st.health as Status);
      return { ...c, sub: `${st.executive?.name ?? s.roster.ceo.name} · ${st.agents.length} agents`, status, why: st.presence.working ? `${st.presence.working} working · ${open} open` : open ? `${open} open tasks, nobody working` : "nothing open",
        facts: [["lead", st.executive?.name ?? s.roster.ceo.name], ["agents", String(st.agents.length)], ["working now", String(st.presence.working)], ["open tasks", String(open)]] as [string, string][] };
    }) };
  }, [data, s]);
  const board = useMemo<Board | null>(() => (topo ? build(topo) : null), [topo]);

  // ── the scene (three.js, its own chunk) ──
  const host = useRef<HTMLDivElement>(null), overlay = useRef<HTMLDivElement>(null);
  const scene = useRef<AtlasScene | null>(null);
  const [ready, setReady] = useState(false); const [glErr, setGlErr] = useState<string | null>(null);
  const [lod, setLod] = useState<Lod>("far");
  const [sel, setSel] = useState<string | null>(null); const [hover, setHover] = useState<string | null>(null);
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(() => new Set());
  const [detail, setDetail] = useState(false); const [legend, setLegend] = useState(true);
  const [marks, setMarks] = useState<{ hl: Set<string>; labels: Map<string, string> }>({ hl: new Set(), labels: new Map() });
  const [q, setQ] = useState(""); const [qOpen, setQOpen] = useState(false);
  const pickRef = useRef<(a: string | null) => void>(() => {});
  useEffect(() => {
    let dead = false;
    void import("./scene").then(({ AtlasScene }) => {
      if (dead || !host.current || !overlay.current) return;
      try { scene.current = new AtlasScene(host.current, overlay.current, { onUser: () => {}, onPick: (a) => pickRef.current(a), onLod: setLod }); setReady(true); }
      catch (e) { setGlErr((e as Error).message); }
    });
    return () => { dead = true; scene.current?.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { if (ready && board) scene.current!.setBoard(board); }, [ready, board]);
  useEffect(() => { if (ready) scene.current!.setView({ hover, selected: sel, hiddenGroups, detail, hl: marks.hl }); }, [ready, hover, sel, hiddenGroups, detail, marks.hl, board]);
  useLayoutEffect(() => { scene.current?.refreshAnchors(); });

  const select = useCallback((id: string | null, fly = true) => {
    setSel(id); setHover(null);
    if (id && fly && scene.current) void scene.current.fly(scene.current.camFor([id]));
  }, []);
  pickRef.current = (a) => {
    if (!a) { setSel(null); return; }
    const [kind, ...rest] = a.split(":"); const id = rest.join(":");
    if (kind === "chip") select(id, sel !== id);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && sel && !(e.target as HTMLElement).closest?.("input")) setSel(null); };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, [sel]);

  // ── atlas.command: play new commands in order ──
  const cmds = useMemo(() => s.events.filter((e) => e.type === "atlas.command").map((e) => ({ id: e.id, steps: ((e.data as { steps?: AtlasStep[] }).steps ?? []), agent: e.actor })), [s.events]);
  const playing = useRef(false);
  const play = useCallback(async (steps: AtlasStep[], g: Board) => {
    const sc = scene.current!; const one = (x: string) => resolveNode(g, x);
    for (const st of steps) {
      if (st.type === "focus") { const c = one(st.node); if (c) { setSel(c.id); if (st.label) setMarks((m) => ({ ...m, labels: new Map(m.labels).set(c.id, st.label!) })); await sc.fly(sc.camFor([c.id])); } }
      else if (st.type === "highlight") { const ids = [...new Set(st.nodes.map(one).filter(Boolean).map((c) => c!.id))]; setMarks((m) => ({ hl: new Set([...m.hl, ...ids]), labels: st.label && ids[0] ? new Map(m.labels).set(ids[0], st.label) : m.labels })); if (ids.length) await sc.fly(sc.camFor(ids)); }
      else if (st.type === "pulse") { const ids = [...new Set(st.nodes.map(one).filter(Boolean).map((c) => c!.id))]; sc.pulse(ids, 2400); await sleep(2400); }
      else if (st.type === "label") { const c = one(st.node); if (c) setMarks((m) => ({ ...m, labels: new Map(m.labels).set(c.id, st.text) })); }
      else if (st.type === "overview") await sc.fly(sc.fit());
      else if (st.type === "clear") { setMarks({ hl: new Set(), labels: new Map() }); setSel(null); }
    }
  }, []);
  useEffect(() => {
    if (!board || !ready || playing.current || !cmds.length) return;
    let seen: string | null = null; try { seen = localStorage.getItem(SEEN); } catch { /* first run */ }
    const from = seen ? cmds.findIndex((c) => c.id === seen) + 1 : cmds.length - 1; // first open: only the newest
    const todo = cmds.slice(from); if (!todo.length) return;
    playing.current = true;
    void (async () => {
      for (const c of todo) { await play(c.steps, board); try { localStorage.setItem(SEEN, c.id); } catch { /* not remembered */ } }
      playing.current = false;
    })();
  }, [board, ready, cmds, play]);

  // devtools / smoke: window.__atlas.focus("<node>"), .overview() (renderer only)
  useEffect(() => {
    if (!board || !ready) return;
    window.__atlas = {
      focus: ((n: string, label?: string) => play([{ type: "focus", node: n, label }], board)) as never,
      show: ((steps: AtlasStep[]) => play(steps, board)) as never,
      overview: (() => { setSel(null); return scene.current!.fly(scene.current!.fit(), 1); }) as never,
      zoom: ((k: number) => { const c = scene.current!; return c.fly({ ...c.cam, dist: c.cam.dist * k }, 1); }) as never,
      perf: (() => scene.current!.perf()) as never,
      wait: ((ms: number) => sleep(ms)) as never,
    };
    return () => { delete window.__atlas; };
  }, [board, ready, play]);

  const results = useMemo(() => (board && q ? search(board, q) : []), [board, q]);
  const choose = (r: { chip: Chip }) => { select(r.chip.id); setQ(""); setQOpen(false); };

  if (err && !board) return <div className="view atl-view"><div className="atl-empty">Atlas could not read atlas/: {err}</div></div>;
  const sys = board?.chips.filter((c) => c.kind === "system") ?? [];
  const down = sys.filter((c) => c.status === "nogo"), warn = sys.filter((c) => c.status === "caution");
  const attention = [...down, ...warn];
  const chosen = sel && board ? board.byId.get(sel) ?? null : null;
  const focusId = hover ?? sel;
  const near = new Set<string>(); if (focusId && board) { near.add(focusId); for (const t of board.traces) { if (t.from === focusId) near.add(t.to); if (t.to === focusId) near.add(t.from); } }
  const dimmed = (c: Chip) => hiddenGroups.has(c.group) || (!!focusId && !near.has(c.id)) || (marks.hl.size > 0 && !focusId && !marks.hl.has(c.id));
  const focusTraces = focusId && board ? board.traces.filter((t) => t.from === focusId || t.to === focusId) : [];

  return <div className="view atl-view">
    <div ref={host} className="atl-stage" data-sy-id="atlas.map">
      {/* DOM anchors over the board (scene.ts positions them): labels, hit targets, agent-cursor targets */}
      <div ref={overlay} className="atl-overlay" data-lod={lod}>
        {board?.regions.map((r) => <div key={r.id} className="atl-region" data-anchor={`region:${r.id}`}><b title={r.note}>{r.title}</b></div>)}
        {board && <div className="atl-board-mark" data-anchor="board">{(s.roster.company || "Switchyard").toUpperCase()} · COMPANY BOARD</div>}
        {board?.chips.map((c) => <div key={c.id} data-anchor={`chip:${c.id}`} data-pick={`chip:${c.id}`} data-sy-id="atlas.chip" data-atlas-node={c.names.join(" ")}
          className={`atl-chip k-${c.kind} s-${c.status} ${dimmed(c) ? "dim" : ""} ${c.id === sel ? "sel" : ""} ${c.id === hover ? "hover" : ""} ${marks.hl.has(c.id) ? "hl" : ""} ${c.half ? "half" : ""}`}
          onPointerEnter={() => { if (!host.current?.classList.contains("dragging")) setHover(c.id); }} onPointerLeave={() => setHover((h) => (h === c.id ? null : h))}>
          <div className="atl-chip-l">
            <span className="t">{c.title}</span>
            {(c.status === "nogo" || c.status === "caution") && <span className="w">{WORD[c.status]}</span>}
            {c.sub && <span className="sub">{c.sub}</span>}
          </div>
        </div>)}
        {focusTraces.map((t) => <div key={t.id} className="atl-trace-l" data-anchor={`trace:${t.id}`}>{t.labels.join(" · ")}</div>)}
        {board && [...marks.labels].map(([id, text]) => <div key={id} className="atl-callout" data-anchor={`callout:${id}`}>{text}</div>)}
      </div>
      {!board && !err && <div className="atl-empty">{none ? "No board yet. Atlas draws atlas/topology.json from your company folder: ask your assistant to draw one." : "Reading the board…"}</div>}
      {glErr && <div className="atl-empty">Atlas needs WebGL: {glErr}</div>}

      {/* top-left: what this is, the counts, search */}
      <div className="atl-head" data-atl-ui>
        <div className="atl-title"><b>Atlas</b><span>Your company, its people and what it runs on</span></div>
        {board && <div className="atl-counts">
          <span><i style={{ background: "var(--go)" }} />{sys.length - down.length - warn.length} on track</span>
          <span className={warn.length ? "c-caution" : "muted"}><i style={{ background: "var(--caution)" }} />{warn.length} waiting</span>
          <span className={down.length ? "c-nogo" : "muted"}><i style={{ background: "var(--nogo)" }} />{down.length} stuck</span>
          <span className="muted">{board.chips.filter((c) => c.region === "tools").length} tools listed</span>
        </div>}
        <div className="atl-search">
          <input placeholder="Find a department or tool…" value={q} onChange={(e) => { setQ(e.target.value); setQOpen(true); }} onFocus={() => setQOpen(true)} onBlur={() => setTimeout(() => setQOpen(false), 150)}
            onKeyDown={(e) => { if (e.key === "Enter" && results[0]) choose(results[0]); if (e.key === "Escape") { setQ(""); (e.target as HTMLInputElement).blur(); } }} />
          {qOpen && results.length > 0 && <div className="atl-results">{results.map((r, i) => <button key={i} onMouseDown={(e) => { e.preventDefault(); choose(r); }}>
            <i style={{ background: COLOR[r.chip.status] }} /><span className="ellipsis">{r.text}</span><span className="muted ellipsis">{r.hint}</span></button>)}</div>}
        </div>
      </div>

      {/* right: details for the chosen chip, else what needs attention */}
      {board && <div className="atl-side" data-atl-ui>
        {chosen ? <Details c={chosen} board={board} onGo={(id) => select(id)} onClose={() => setSel(null)} />
          : <section className="atl-card">
            <header><b>Needs attention</b><span className={`atl-badge ${down.length ? "nogo" : warn.length ? "caution" : "go"}`}>{attention.length}</span></header>
            {attention.length === 0 ? <div className="atl-calm">No department is stuck or waiting on you.</div>
              : attention.map((c) => <button key={c.id} className="atl-row" onClick={() => select(c.id)}><i style={{ background: COLOR[c.status] }} /><span className="ellipsis"><b>{c.title}</b> <span className="muted">· {c.why}</span></span></button>)}
          </section>}
        <AgentCard cmds={cmds} s={s} />
      </div>}

      {/* bottom-left: legend + filters */}
      {board && !chosen && <div className={`atl-legend ${legend ? "" : "closed"}`} data-atl-ui>
        <header onClick={() => setLegend((x) => !x)}><b>Legend</b><span className="muted">{legend ? "hide" : "show"}</span></header>
        {legend && <>
          <div className="atl-leg-row"><i style={{ background: "var(--go)" }} />on track<i style={{ background: "var(--caution)" }} />waiting<i style={{ background: "var(--nogo)" }} />stuck<i style={{ background: "var(--fg-4)" }} />not connected</div>
          <div className="atl-leg-row"><em className="tr main" />main flow<em className="tr detail" />detail</div>
          <div className="atl-groups">{board.groups.map((g) => <button key={g.id} className={hiddenGroups.has(g.id) ? "off" : ""} onClick={() => setHiddenGroups((h) => { const n = new Set(h); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}>{g.title}</button>)}</div>
          <label className="atl-check"><input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} />show every connection</label>
          <div className="atl-hint">drag to pan · right-drag or ⌥-drag to tilt · scroll to zoom · click a chip for its details</div>
        </>}
      </div>}
      {board && <div className="atl-tools" data-atl-ui>
        <button onClick={() => { setSel(null); void scene.current?.fly(scene.current.fit()); }} title="Back to the whole board">Reset view</button>
        {(marks.hl.size > 0 || marks.labels.size > 0) && <button onClick={() => setMarks({ hl: new Set(), labels: new Map() })}>Clear marks</button>}
      </div>}
    </div>
  </div>;
}

function Details({ c, board, onGo, onClose }: { c: Chip; board: Board; onGo: (id: string) => void; onClose: () => void }) {
  const ts = board.traces.filter((t) => t.from === c.id || t.to === c.id);
  const region = board.regions.find((r) => r.id === c.region);
  return <section className="atl-card atl-details">
    <header><span className="atl-led" style={{ background: COLOR[c.status] }} /><b>{c.title}</b><button className="atl-x" onClick={onClose} title="Close (esc)">×</button></header>
    <div className="atl-why" style={{ color: c.status === "go" ? "var(--fg-1)" : COLOR[c.status] }}>{c.why}</div>
    {c.note && <div className="atl-note">{c.note}</div>}
    <table className="atl-facts"><tbody>
      <tr><td>where</td><td>{region?.title ?? c.region}</td></tr>
      {c.facts.filter(([, v]) => v).map(([k, v]) => <tr key={k}><td>{k}</td><td className="mono">{v}</td></tr>)}
    </tbody></table>
    {ts.length > 0 && <><div className="atl-label">Connections</div>{ts.map((t) => { const out = t.from === c.id; const o = board.byId.get(out ? t.to : t.from)!; return <button key={t.id} className="atl-line" onClick={() => onGo(o.id)}>
      <i style={{ background: COLOR[o.status] }} /><span className="ellipsis">{out ? "→" : "←"} {o.title}</span><span className="muted ellipsis">{t.labels.join(" · ")}</span></button>; })}</>}
  </section>;
}

function AgentCard({ cmds, s }: { cmds: { id: string; steps: AtlasStep[]; agent: string }[]; s: ReturnType<typeof useSnapshot> }) {
  const last = cmds[cmds.length - 1];
  return <section className="atl-card atl-agents">
    <header><b>Agent commands</b><span className="atl-badge">{cmds.length}</span></header>
    <div className="atl-note">{last ? `Last: ${last.agent === s.founderId ? s.roster.ceo.name : s.roster.agents.find((a) => a.id === last.agent)?.name ?? last.agent} · ${last.steps.map((x) => x.type).join(" → ")}` : "No agent has driven the board yet."}</div>
    <div className="atl-foot">switchyard atlas focus &lt;node&gt; [label] · switchyard atlas show '&lt;steps json&gt;' · any touch hands the camera back</div>
  </section>;
}
