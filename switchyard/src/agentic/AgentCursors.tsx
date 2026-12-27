// src/agentic/AgentCursors.tsx — one cursor per working agent, app-wide (mounted once in App), with docking, Follow,
// Take over and the driver's-seat glow. The source of motion is the event log: every agent action lands there (messages,
// task changes, deliverables, decisions, blockers, run.started), and store.ts reloads the snapshot on each append, so
// each NEW event by an agent is one activity (targets.ts maps it to a control). A running run keeps its agent's
// cursor alive between events, and its newest output line says what it is doing. The layer is pointer-events:none and never
// takes focus, scrolls or navigates, except a docked chip click or Follow, which the founder turns on. Positions are written to
// transforms in requestAnimationFrame: React re-renders only when an agent appears, leaves, docks or undocks.
// Stable with many agents: hit tests look through our own layer (a chip over a target does not make another cursor
// dock, undock, dock...), a travelling chip takes no pointer (so it never steals hover from the map under the
// founder's mouse), re-aims are coalesced to one per frame and each cursor retargets at most every
// RETARGET_MS unless its agent did something new, docking slots are stable per agent, and the DOM refs are stable so a
// React render never snaps a cursor. store.ts throttles the snapshot reloads that drive all of this.
import { ArrowUpRight, Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Character } from "../components/Character";
import { characterFor, type Character as Cast, type Mood } from "../lib/characters";
import { navigate, openTask, routeKey, useOpenTask, useRoute, type Route } from "../lib/routes";
import { useLiveRuns, useSnapshot } from "../lib/store";
import type { Agent as Person, Snapshot, SwitchyardEvent } from "../lib/types";
import { aim, along, inView, placeCursor, planFor, travel, type Activity, type Plan, type Rect, type Spot, type Want } from "./targets";

const MAX = 16;
const IDLE_MS = 2500; // fade this long after the agent's runs stop
const STALE_MS = 45_000; // no run and no event for this long: fade
const TICK_MS = 200;
const RETARGET_MS = 450; // a cursor re-aims at most this often unless its agent acts again (layout churn is not a new aim)
const NUDGE_PX = 3; // target moves smaller than this are ignored
const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ───────── tiny stores ─────────
function store<T>(v: T) {
  const subs = new Set<() => void>();
  return { get: () => v, set: (n: T) => { v = n; subs.forEach((f) => f()); }, sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; } };
}
const useStore = <T,>(s: ReturnType<typeof store<T>>) => useSyncExternalStore(s.sub, s.get);

// ───────── "Show agent cursors" (top bar), remembered on this Mac ─────────
const KEY = "switchyard.agentCursors";
const read = () => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } };
export const cursorsOn = store(read());
export function setCursorsOn(on: boolean) { cursorsOn.set(on); try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* not remembered */ } }

// ───────── per-agent state (plain objects; the DOM nodes are React's, the numbers are ours) ─────────
interface Agent {
  id: string; seq: number; lastAt: number; fadeAt?: number; fading?: boolean; running: boolean;
  plan?: Plan; pulseNext: boolean;
  pos?: { x: number; y: number }; from?: { x: number; y: number }; to?: Spot; t0: number; dur: number; bend: number;
  say?: string; idle?: boolean; hop?: number; docked: boolean; where: string;
  el?: HTMLDivElement | null; arrow?: SVGSVGElement | null; pulse?: HTMLDivElement | null;
  /** docking slot, fixed for the agent's life (so one agent leaving never shifts every other docked cursor) */
  slot: number;
  /** when it last re-aimed, and whether its agent acted since (a new aim may go at once) */
  aimedAt: number; fresh: boolean; moving: boolean;
  /** stable ref callbacks: an inline ref runs on every render and would snap the cursor back to its un-wobbled spot */
  refEl: (el: HTMLDivElement | null) => void; refArrow: (el: SVGSVGElement | null) => void; refPulse: (el: HTMLDivElement | null) => void;
}
const agents = new Map<string, Agent>();
let seq = 0, hops = 0;
let follow: string | null = null;
const following$ = store<string | null>(null);
const setFollow = (id: string | null) => { follow = id; following$.set(id); };
let autoFollow = false, lastNavAt = 0;
/** Watch the work: the next agents that start are followed (the founder's view goes where they work) until the founder clicks or types. */
export function watchNext() { autoFollow = true; }

// the app's current place, kept by AgentCursors (routes.ts has no getter outside React)
let here: { route: string; task: string | null } = { route: "", task: null };
let lookup: { deptOfTask: (id: string) => string | undefined; deptName: (id: string) => string | undefined } = { deptOfTask: () => undefined, deptName: () => undefined };

// one colour per cursor so several agents can be told apart at a glance
const COLORS = ["#3b82f6", "#22d3ee", "#f59e0b", "#22c55e", "#a78bfa", "#f472b6", "#ef4444", "#14b8a6", "#eab308", "#8b5cf6", "#fb923c", "#06b6d4", "#84cc16", "#ec4899", "#60a5fa", "#f97316"];
const SAY: Record<Plan["act"], string> = { type: "posting", write: "filing", open: "working the task", look: "reading", go: "moving" };
// a plainer word for what the newest output line of its run says it is doing (first match wins)
const SAY_LINE: [RegExp, string][] = [
  [/\bswitchyard (say|deliver)\b/, "posting"],
  [/\bswitchyard (block|escalate|decision)\b/, "raising it up"],
  [/\b(Edit|Write|MultiEdit|apply_patch)\b/, "editing code"],
  [/\b(Read|Grep|Glob|rg |cat )\b/, "reading"],
  [/\b(npm (run )?test|cargo test|pytest|node --test)\b/, "running tests"],
  [/\b(Bash|bash|ssh)\b/, "running a command"],
  [/\b(Todo|plan)\b/i, "planning"],
];
const LABEL: Record<string, string> = { map: "Switchyard", ceo: "Founder's Office", townhall: "Town Hall", hub: "Coordination Hub", review: "Review Room", library: "Library", harness: "Harness", atlas: "Atlas" };
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The app's CSS zoom (theme.css: html { zoom: .78 } on desktop widths). Rects and innerWidth are window pixels, but the
 * cursor layer is inside the zoomed page, so a transform is in zoomed px: divide by z or every cursor lands at 78%. */
let zoomZ = 1, zoomAt = 0;
const z = () => { const now = performance.now(); if (now - zoomAt > 1000) { zoomAt = now; zoomZ = parseFloat(getComputedStyle(document.documentElement).zoom) || 1; } return zoomZ; };
const place = (x: number, y: number) => `translate3d(${x / z()}px, ${y / z()}px, 0)`;
const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const editable = (el: Element | null) => !!el && el.matches("input, textarea, select, [contenteditable='true']");
/** The page element at a point, looking through the cursor layer (its chips take clicks, so elementFromPoint would return
 * another agent's chip and make this cursor think its target is covered: dock, uncover, undock, cover... a feedback loop). */
function hitAt(x: number, y: number): Element | null {
  for (const el of document.elementsFromPoint(x, y)) if (!el.closest(".sy-cursors")) return el;
  return null;
}

/** The first want that is on the founder's screen right now (not hidden, not covered, not the focused input). */
function resolveWant(wants: Want[]): Rect | null {
  const vw = innerWidth, vh = innerHeight, focus = document.activeElement;
  for (const w of wants) {
    for (const el of document.querySelectorAll(w.sel)) {
      if (!(el as HTMLElement).checkVisibility?.() && (el as HTMLElement).offsetParent === null) continue;
      const r = rectOf(el);
      if (!inView(r, vw, vh)) continue;
      const pts = [aim(r), { x: r.x + r.w / 2, y: r.y + r.h / 4 }, { x: r.x + r.w / 4, y: r.y + r.h / 4 }];
      for (const [i, c] of pts.entries()) {
        const hit = hitAt(c.x, c.y);
        if (editable(focus) && focus!.contains(hit)) continue; // nothing animates inside the founder's focused input
        if (hit && (el.contains(hit) || hit.contains(el))) return i ? { x: c.x - 6, y: c.y - 6, w: 12, h: 12 } : r;
      }
    }
  }
  return null;
}
function resolveHome(sels: string[]): Rect | null {
  for (const s of sels) { const el = document.querySelector(s); if (el && (el as HTMLElement).offsetParent !== null) { const r = rectOf(el); if (r.w > 0) return r; } }
  return null;
}
/** Where a docked chip (or Follow) takes the founder: the route, and the task drawer when the work is a task. */
const destination = (a: Agent) => () => { if (!a.plan) return; navigate(a.plan.route); if (a.plan.task) openTask(a.plan.task); };
const atDestination = (a: Agent) => !!a.plan && here.route === routeKey(a.plan.route) && (!a.plan.task || here.task === a.plan.task);
const whereOf = (p?: Plan) => (!p ? "" : p.route.name === "dept" ? lookup.deptName(p.route.id) ?? p.route.id : p.route.name === "agent" ? "" : LABEL[p.route.name] ?? "");

let render: () => void = () => {};
let frame = 0;
function animate(now: number) {
  frame = 0;
  const still = reduced();
  let moving = false;
  for (const a of agents.values()) {
    if (!a.el || !a.to || !a.pos || !a.from) continue;
    const k = a.dur ? Math.min(1, (now - a.t0) / a.dur) : 1;
    a.pos = along(a.from, a.to, k, a.bend);
    const f = still ? 0 : a.docked ? 1.5 : 3; // a hand never holds perfectly still
    a.el.style.transform = place(a.pos.x + Math.sin(now / 900 + a.seq * 1.7) * f, a.pos.y + Math.cos(now / 1300 + a.seq * 2.3) * f);
    if (k < 1) moving = true;
    // a travelling chip takes no pointer: sliding under the founder's mouse it would fire enter/leave on the page (map tooltips flash)
    if ((k < 1) !== a.moving) { a.moving = k < 1; a.el.toggleAttribute("data-moving", a.moving); }
    if (k >= 1 && a.pulseNext) {
      a.pulseNext = false;
      a.pulse?.animate(still ? [{ opacity: 0.8 }, { opacity: 0.8 }] : [{ transform: "scale(0.4)", opacity: 0.7 }, { transform: "scale(1.9)", opacity: 0 }], { duration: still ? 700 : 520, easing: "ease-out" });
    }
  }
  if (moving || (agents.size && !still)) frame = requestAnimationFrame(animate);
}
const kick = () => { if (!frame) frame = requestAnimationFrame(animate); };
/** One re-aim per frame however many events, run lines or agents ask for it (each re-aim reads layout). */
let tickQueued = 0;
const requestTick = () => { if (!tickQueued) tickQueued = requestAnimationFrame(() => { tickQueued = 0; tick(); }); };

/** Re-aim every cursor (targets move when the founder scrolls, opens or closes things). 5×/s plus once per frame with news, ≤MAX
 * cursors; each cursor retargets at most every RETARGET_MS unless its agent acted. Reads layout, never writes it. */
function tick() {
  const now = performance.now();
  let changed = false;
  const list = [...agents.values()].sort((x, y) => x.seq - y.seq);
  for (const a of list) {
    if (a.running) a.lastAt = Math.max(a.lastAt, now - 3000); // a live run keeps its cursor (and shows it thinking between events)
    if (!a.fadeAt && !a.running && now - a.lastAt > STALE_MS) a.fadeAt = now;
    const idle = now - a.lastAt > 4000;
    if (idle !== !!a.idle) { a.idle = idle; changed = true; }
    if (a.fadeAt && now > a.fadeAt + 400) { agents.delete(a.id); if (follow === a.id) setFollow(null); changed = true; continue; }
    if (a.fadeAt && now > a.fadeAt && !a.fading) { a.fading = true; changed = true; }
  }
  // Docked cursors sit beside their home (a sidebar row): agents sharing a home line up side by side, a few px apart,
  // in arrival order, instead of each keeping a global slot that pushed them down the screen and under the panels.
  const atHome = new Map<string, number>(), atSpot = new Map<string, number>();
  list.filter((a) => agents.has(a.id)).slice(0, MAX).forEach((a) => {
    const plan = a.plan;
    const homeKey = plan ? JSON.stringify(plan.home) : "";
    const slot = atHome.get(homeKey) ?? 0; atHome.set(homeKey, slot + 1);
    if (a.to && !a.fresh && now - a.aimedAt < RETARGET_MS) return; // too soon: let the current move finish
    a.fresh = false;
    const target = plan ? resolveWant(plan.wants) : null;
    const home = plan ? resolveHome(plan.home) : null;
    const keep = !plan && a.to;
    // The founder is on the screen where the agent works but no exact control is drawn: rest inside the stage (a new spot per event)
    const ws = !target && plan && atDestination(a) ? document.querySelector(".stage") : null;
    const wr = ws ? rectOf(ws) : null, h = a.hop ?? 0;
    const loose: Rect | null = wr && wr.w > 200 ? { x: wr.x + wr.w * (0.2 + ((h * 37) % 50) / 100) - 6, y: wr.y + wr.h * (0.2 + ((h * 53) % 45) / 100) - 6, w: 12, h: 12 } : null;
    let spot: Spot = keep ? a.to! : placeCursor(target ?? loose, !!(target ?? loose), home, innerWidth, innerHeight, slot);
    if (!keep && !spot.docked) {   // several agents at one control stand beside each other, not on top of each other
      const k = `${Math.round(spot.x / 24)}:${Math.round(spot.y / 24)}`; const n = atSpot.get(k) ?? 0; atSpot.set(k, n + 1);
      if (n) spot = { ...spot, x: Math.min(innerWidth - 120, spot.x + n * 34), y: Math.min(innerHeight - 60, spot.y + n * 26) };
    }
    const where = whereOf(plan);
    if (spot.docked !== a.docked || where !== a.where) { a.docked = spot.docked; a.where = where; changed = true; }
    if (!a.to || Math.abs(spot.x - a.to.x) > NUDGE_PX || Math.abs(spot.y - a.to.y) > NUDGE_PX || spot.angle !== a.to.angle) {
      a.aimedAt = now;
      const from = a.pos ?? spot;
      const dist = Math.hypot(spot.x - from.x, spot.y - from.y);
      Object.assign(a, { from, to: spot, t0: now, dur: reduced() || !a.pos ? 0 : travel(dist), bend: dist < 30 ? 0 : (Math.random() - 0.5) * Math.min(90, dist * 0.3) });
      a.pos ??= spot;
      if (a.arrow) a.arrow.style.transform = `rotate(${spot.angle}deg)`;
      kick();
    }
    // Follow: the founder's view goes where the agent works, only when that is off screen, at most once every 4 s
    if (follow === a.id && plan && !target && !atDestination(a) && now - lastNavAt > 4000) { lastNavAt = now; destination(a)(); }
  });
  if (changed) render();
}

function agentOf(id: string): Agent {
  const now = performance.now();
  let a = agents.get(id);
  if (!a) {
    const taken = new Set([...agents.values()].map((x) => x.slot));
    let slot = 0; while (taken.has(slot)) slot++;
    const b: Agent = { id, seq: ++seq, lastAt: now, running: false, pulseNext: false, t0: now, dur: 0, bend: 0, docked: false, where: "",
      slot: slot % MAX, aimedAt: 0, fresh: true, moving: false,
      refEl: (el) => { if (el && el !== b.el && b.pos) el.style.transform = place(b.pos.x, b.pos.y); if (el) el.toggleAttribute("data-moving", b.moving); b.el = el; },
      refArrow: (el) => { if (el && el !== b.arrow && b.to) el.style.transform = `rotate(${b.to.angle}deg)`; b.arrow = el; },
      refPulse: (el) => { b.pulse = el; } };
    a = b; agents.set(id, a); render();
  }
  if (a.fadeAt) { a.fadeAt = undefined; a.fading = false; render(); }
  return a;
}

function onActivity(act: Activity) {
  const a = agentOf(act.actor);
  a.lastAt = performance.now();
  const plan = planFor(act);
  if (plan) a.plan = plan;
  if (plan && plan.act !== "look") a.pulseNext = true;
  a.fresh = true;
  const say = plan ? SAY[plan.act] : undefined;
  if (say && a.say !== say) { a.say = say; render(); }
  a.hop = ++hops;
  if (autoFollow && follow !== a.id && (!follow || !agents.has(follow))) setFollow(a.id);
  requestTick();
}

/** One log event → the agent and what it touched; null for the founder's and the system's own writes (run.started names its agent). */
export function activityOf(e: SwitchyardEvent, s: Snapshot): Activity | null {
  const d = (e.data ?? {}) as Record<string, unknown> & { refs?: Record<string, string> };
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const actor = e.type === "run.started" ? str(d.agentId) : e.actor;
  if (!actor || actor === s.founderId || actor === "system" || !s.roster.agents.some((x) => x.id === actor)) return null;
  const isTask = e.type.startsWith("task.") || e.type === "agent.state";
  const taskId = str(d.taskId) ?? d.refs?.taskId ?? (isTask ? str(d.id) : undefined);
  const pick = (kind: string) => (e.type.startsWith(`${kind}.`) ? str(d.id) : undefined) ?? d.refs?.[`${kind}Id`];
  const step = Array.isArray(d.steps) ? (d.steps[0] as { node?: string; nodes?: string[] } | undefined) : undefined;
  return { type: e.type, actor, channel: str(d.channel), taskId, atlasNode: str(step?.node) ?? str(step?.nodes?.[0]), deptId: taskId ? s.tasks.find((t) => t.id === taskId)?.department : str(d.department),
    deliverableId: pick("deliverable"), decisionId: pick("decision"), blockerId: pick("blocker") };
}

/** The presence layer. Mount once, in App. The feed (log, live runs, route) renders nothing, so a streamed run line or a
 * snapshot reload never re-renders the cursors themselves; the layer renders only when render() says something changed. */
export function AgentCursors() {
  const on = useStore(cursorsOn);
  if (!on) return null;
  return <><CursorLayer /><CursorFeed /></>; // the layer first: its effect installs render() before the feed's effects run
}

let names = new Map<string, string>();
// each agent's character rides with its cursor: one stable object per agent, so a render never rebuilds the 3D body
let people = new Map<string, Person>(); const casts = new Map<string, Cast>();
function castOf(id: string): Cast | null {
  let c = casts.get(id); const p = people.get(id);
  if (!c && p) { c = characterFor(p); casts.set(id, c); }
  return c ?? null;
}
/** What the rider is doing, in the cast's moods: talking while it posts, pondering between actions, busy otherwise. */
const moodOf = (a: Agent): Mood => (a.idle ? "review" : a.say === "posting" || a.say === "raising it up" ? "talking" : "busy");
const colorOf = (a: Agent) => castOf(a.id)?.color ?? COLORS[(a.seq - 1) % COLORS.length];

function CursorFeed() {
  const s = useSnapshot(); const runs = useLiveRuns();
  const route = useRoute(); const task = useOpenTask();
  here = { route: routeKey(route), task };
  lookup = { deptOfTask: (id) => s.tasks.find((t) => t.id === id)?.department, deptName: (id) => s.roster.departments.find((d) => d.id === id)?.name };
  const seen = useRef<string | null>(null);

  useEffect(() => { names = new Map(s.roster.agents.map((a) => [a.id, a.name])); people = new Map(s.roster.agents.map((a) => [a.id, a])); casts.clear(); render(); }, [s.roster]);

  useEffect(() => {
    type Notice = {agentId:string;tab:string;done:boolean};
    const api=(window as unknown as {switchyard?:{onRaiseActivity?:(cb:(v:Notice)=>void)=>()=>void}}).switchyard;
    return api?.onRaiseActivity?.(({agentId,tab,done})=>{
      if(!people.has(agentId)) return;
      if(done) {
        const a=agents.get(agentId);
        if(a && !a.running) a.fadeAt=performance.now()+IDLE_MS;
      } else onActivity({type:"raise.work",actor:agentId,raiseTab:tab});
    });
  },[]);
  // new events by agents → activity (the first load only marks where the log ends: history never animates)
  useEffect(() => {
    if (!s.events.length) return;
    const last = s.events[s.events.length - 1].id;
    if (seen.current === null) { seen.current = last; return; }
    if (seen.current === last) return;
    const from = s.events.findIndex((e) => e.id === seen.current);
    seen.current = last;
    for (const e of s.events.slice(from + 1).slice(-20)) { const act = activityOf(e, s); if (act) onActivity(act); }
  }, [s]);

  // live runs keep their agent's cursor; the newest output line says what it is doing; a finished run fades it
  useEffect(() => {
    const live = new Map(runs.filter((r) => r.state === "running").map((r) => [r.agentId, r]));
    for (const [id, r] of live) {
      const a = agentOf(id); a.running = true;
      if (!a.plan && r.taskId) a.plan = planFor({ type: "run.started", actor: id, taskId: r.taskId, deptId: lookup.deptOfTask(r.taskId) });
      const line = r.tail[r.tail.length - 1] ?? "";
      const say = SAY_LINE.find(([re]) => re.test(line))?.[1];
      if (say && say !== a.say) { a.say = say; a.lastAt = performance.now(); render(); }
    }
    for (const a of agents.values()) if (a.running && !live.has(a.id)) { a.running = false; a.fadeAt = performance.now() + IDLE_MS; }
    if (live.size) requestTick(); // run lines stream many times a second: one coalesced re-aim, not a layout read per line
  }, [runs]);
  return null;
}

function CursorLayer() {
  const [, setN] = useState(0);
  const following = useStore(following$);
  useEffect(() => {
    let queued = 0; // a burst of changes (16 agents) is one React render per frame
    render = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; setN((n) => n + 1); }); };
    const timer = setInterval(() => { if (agents.size) tick(); }, TICK_MS);
    // any human input ends Follow (the chip's own controls are excluded)
    const stopFollow = (ev: Event) => {
      if (!(ev as PointerEvent | KeyboardEvent).isTrusted || (ev.target as Element | null)?.closest?.("[data-agent-chip]")) return;
      autoFollow = false;
      if (follow) setFollow(null);
    };
    for (const t of ["pointerdown", "keydown"]) window.addEventListener(t, stopFollow, { capture: true, passive: true });
    return () => { clearInterval(timer); cancelAnimationFrame(queued); for (const t of ["pointerdown", "keydown"]) window.removeEventListener(t, stopFollow, { capture: true }); agents.clear(); render = () => {}; };
  }, []);

  const list = [...agents.values()].sort((x, y) => x.seq - y.seq);
  const shown = list.slice(0, MAX), rest = list.length - shown.length;
  const name = (id: string) => names.get(id) ?? id;
  const live = list.filter((a) => !a.fading);
  // the glow takes the three longest-running agents' colours (lowest seq): stable while more join, so it never flashes
  const cs = [...(live.length ? live : list)].sort((a, b) => a.seq - b.seq).map(colorOf);
  const g = [cs[0] ?? COLORS[0], cs[1] ?? "#a78bfa", cs[2] ?? cs[0] ?? COLORS[1]];
  const driver = following ? list.find((a) => a.id === following) : undefined;

  return <div data-sy-id="shell.cursors" className="sy-cursors">
    {/* the driver's-seat glow: the window's edge lights in the working agents' colours, brighter while one drives (Follow) */}
    <div aria-hidden className={cn("sy-drive-glow", live.length > 0 && "on", !!driver && "driving")} style={{ ["--g1" as string]: g[0], ["--g2" as string]: g[1], ["--g3" as string]: g[2] }} />
    {driver && <div className="sy-drive-pill" data-agent-chip={driver.id} style={{ ["--c" as string]: colorOf(driver) }}>
      <span className="sy-drive-dot" /><span>{name(driver.id)} is driving</span>
      {live.length > 1 && <span style={{ opacity: 0.6 }}>+{live.length - 1} working</span>}
      <button type="button" onClick={() => { autoFollow = false; setFollow(null); }}>Take over</button>
    </div>}
    {shown.map((a) => {
      const chipLive = a.docked || following === a.id; // only a docked (or followed) chip takes clicks
      const n = name(a.id); const cast = castOf(a.id); const parked = a.docked && following !== a.id;
      return <div key={a.id} style={{ ["--c" as string]: colorOf(a) }}>
        <div ref={a.refEl} className={cn("sy-cursor", a.fading && "fading", parked && "docked")} data-agent-cursor={a.id}>
          <div ref={a.refPulse} className="sy-cursor-pulse" />
          <svg ref={a.refArrow} width="22" height="22" viewBox="0 0 24 24" className="sy-cursor-arrow">
            <path d="M4 2.5 19.5 10l-6.6 2.3L10.5 19Z" fill="var(--c)" stroke="#000" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          {/* the agent itself rides with its cursor: its own 3D character, in the mood of what it is doing */}
          {cast && <div className="sy-cursor-rider"><Character c={cast} mood={moodOf(a)} size={parked ? 30 : 46} /></div>}
          {/* the name always takes a click (it opens the agent's page); go-to and Follow only when docked/followed */}
          <div data-agent-chip={a.id} className="sy-cursor-chip">
            <button type="button" title={`Open ${n}'s page`} onClick={() => navigate({ name: "agent", id: a.id } as Route)}>
              <span>{a.docked && a.where ? `${n} · ${a.where}` : n}</span>
              {(a.say || a.idle) && <span className={cn("say", a.idle && "idle")}>{a.idle ? "thinking" : a.say}</span>}
            </button>
            {a.docked && <button type="button" className="ic" aria-label={`Go to where ${n} is working`} title={`Go to where ${n} is working`} onClick={() => destination(a)()}><ArrowUpRight size={11} strokeWidth={2} /></button>}
            {chipLive && <button type="button" className="ic" aria-pressed={following === a.id} title={following === a.id ? "Stop following" : `Follow: your view goes where ${n} works, until you take over`}
              onClick={() => { autoFollow = false; setFollow(following === a.id ? null : a.id); if (follow) tick(); }}>{following === a.id ? <EyeOff size={11} strokeWidth={2} /> : <Eye size={11} strokeWidth={2} />}</button>}
          </div>
        </div>
      </div>;
    })}
    {rest > 0 && <div className="sy-cursor-more">+{rest} agents</div>}
  </div>;
}

/** Top-bar toggle: "Show agent cursors" (on by default, remembered on this Mac). */
export function CursorsToggle() {
  const on = useStore(cursorsOn);
  return <button type="button" className={cn("cursors-toggle ghost", on && "on")} data-sy-id="shell.cursors.toggle" aria-pressed={on} onClick={() => setCursorsOn(!on)}
    aria-label="Show agent cursors" title={on ? "Agent cursors on: click to hide" : "Show agent cursors"}>
    <svg width="12" height="14" viewBox="0 0 16 20" aria-hidden><path d="M1 1 L1 16 L5 12.5 L8 19 L10.5 18 L7.5 11.5 L13 11.5 Z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
  </button>;
}
