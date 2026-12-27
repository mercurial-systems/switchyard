// src/agentic/targets.ts — agent cursors, the pure half. Which
// on-screen control a Switchyard event works on (event type + refs → a route and selectors, tried in order), and where a
// cursor docks when that control isn't on the founder's screen. No DOM here; AgentCursors.tsx does the querying and the motion.
import type { Route } from "../lib/routes";

/** What an agent touched, from one event in the log (store.ts reloads on every append). */
export interface Activity { raiseTab?:string; type: string; actor: string; channel?: string; taskId?: string; deptId?: string; deliverableId?: string; decisionId?: string; blockerId?: string; atlasNode?: string }
/** A selector for the control the work is on. */
export type Want = { sel: string };
export interface Plan {
  /** where the work lives: navigate() there to follow; task = also open that task's drawer */
  route: Route; task?: string;
  /** type = a message, write = a record lands, open = a task, look = reading, go = navigation */
  act: "type" | "write" | "open" | "look" | "go";
  wants: Want[];
  /** where the work lives when none of `wants` is on screen: the rail entry */
  home: string[];
}

const css = (v: string) => v.replace(/["\\]/g, "\\$&");
const rail = (name: string) => `[data-sy-id="rail.${name}"]`;
const deptRail = (id?: string) => (id ? [`[data-sy-id="rail.dept"][data-dept="${css(id)}"]`] : []);
const card = (taskId?: string): Want[] => (taskId ? [{ sel: `[data-sy-id="thread"][data-channel="task:${css(taskId)}"]` }, { sel: `[data-sy-id="task.card"][data-task="${css(taskId)}"]` }] : []);
const task = (a: Activity, act: Plan["act"]): Plan => ({
  route: a.deptId ? { name: "dept", id: a.deptId, tab: "tasks" } : { name: "map" }, task: a.taskId, act, wants: card(a.taskId), home: [...deptRail(a.deptId), rail("map")],
});

/** Event type (+ refs) → plan. First match wins; unknown types keep the cursor where it is. */
export function planFor(a: Activity): Plan | undefined {
  if (a.type === "raise.work" && a.raiseTab && /^[a-z]+$/.test(a.raiseTab)) {
    return {route:{name:"raise",tab:a.raiseTab},act:"write",wants:[{sel:'[data-sy-id="raise.'+a.raiseTab+'"]'}],home:[rail("raise")]};
  }
  const ch = a.channel ?? "";
  if (a.type === "message.posted") {
    if (ch.startsWith("task:")) return task({ ...a, taskId: a.taskId ?? ch.slice(5) }, "type");
    if (ch.startsWith("dept:")) { const id = ch.slice(5); return { route: { name: "dept", id, tab: "conversations" }, act: "type", wants: [{ sel: `[data-sy-id="thread"][data-channel="${css(ch)}"]` }], home: [...deptRail(id)] }; }
    if (ch === "townhall" || ch === "hub" || ch === "review") {
      const route: Route = ch === "townhall" ? { name: "townhall" } : ch === "hub" ? { name: "hub" } : { name: "review" };
      return { route, act: "type", wants: [{ sel: `[data-sy-id="thread"][data-channel="${ch}"]` }], home: [rail(route.name)] };
    }
    return a.taskId ? task(a, "type") : undefined;
  }
  if (a.type === "deliverable.submitted" || a.type === "deliverable.reviewed") return { route: { name: "review" }, act: "write", wants: [...(a.deliverableId ? [{ sel: `[data-sy-id="deliverable"][data-deliverable="${css(a.deliverableId)}"]` }] : []), ...card(a.taskId)], home: [rail("review")] };
  if (a.type === "decision.requested" || a.type === "decision.made") return { route: { name: "ceo" }, act: "write", wants: a.decisionId ? [{ sel: `[data-sy-id="decision"][data-decision="${css(a.decisionId)}"]` }] : [], home: [rail("ceo")] };
  if (a.type === "blocker.raised" || a.type === "blocker.resolved") return { ...task(a, "write"), wants: [...(a.blockerId ? [{ sel: `[data-sy-id="blocker"][data-blocker="${css(a.blockerId)}"]` }] : []), ...card(a.taskId)] };
  if (/^task\./.test(a.type) || a.type === "agent.state" || a.type === "run.started") return task(a, a.type === "task.created" ? "write" : "open");
  if (a.type === "atlas.command") return { route: { name: "atlas" }, act: "look", wants: [...(a.atlasNode ? [{ sel: `[data-atlas-node*="${css(a.atlasNode)}"]` }] : []), { sel: '[data-sy-id="atlas.map"]' }], home: [rail("atlas")] };
  return undefined;
}

export interface Rect { x: number; y: number; w: number; h: number }
/** angle: the pointer's rotation (0 = the usual up-left arrow); a docked pointer turns to face home. */
export interface Spot { x: number; y: number; docked: boolean; angle: number }

const M = 14; // dock margin from the window edge

/** Where to aim inside a target: its left third, and its middle or (a tall card, a map) near its top, so the tip lands inside. */
export const aim = (r: Rect): { x: number; y: number } => ({ x: r.x + Math.min(r.w / 2, Math.max(16, r.w / 3)), y: r.y + Math.min(r.h / 2, 48) });

/** True when the rect is in the window (at least half its aim point inside). Occlusion is the caller's (elementFromPoint). */
export const inView = (r: Rect | null, vw: number, vh: number) => !!r && r.w > 0 && r.h > 0 && aim(r).x >= 0 && aim(r).x <= vw && aim(r).y >= 0 && aim(r).y <= vh;

/**
 * The docking decision: the target on screen → aim at it. Otherwise park at the window edge nearest `home` (the app tile or
 * rail icon where the agent works), the arrow pointing at home; no home → the bottom-right corner, stacked by `slot`.
 */
export function placeCursor(target: Rect | null, targetVisible: boolean, home: Rect | null, vw: number, vh: number, slot = 0): Spot {
    if (target && targetVisible) return { ...aim(target), docked: false, angle: 0 };
    if (!home) return { x: vw - 180, y: vh - 72 - slot * 34, docked: true, angle: 0 };
    const c = { x: home.x + home.w / 2, y: home.y + home.h / 2 };
    const d = { left: c.x, right: vw - c.x, top: c.y, bottom: vh - c.y };
    const edge = (Object.keys(d) as (keyof typeof d)[]).reduce((a, b) => (d[b] < d[a] ? b : a));
    const clampY = (y: number) => Math.min(vh - 40, Math.max(56, y + slot * 30));
    const clampX = (x: number) => Math.min(vw - 160, Math.max(M, x + slot * 30));
    // park just inside of home (beside the rail icon / under the strip tile) and point back at it
    // a sidebar row: the arrow just right of it, pointing back; agents on the same row side by side (10 px apart, 6 max)
    if (edge === "left") return { x: home.x + home.w + 8 + Math.min(slot, 5) * 26, y: c.y, docked: true, angle: -45 };
    if (edge === "right") return { x: home.x - 10, y: clampY(c.y), docked: true, angle: 135 };
    if (edge === "top") return { x: clampX(c.x), y: home.y + home.h + 10, docked: true, angle: 45 };
    return { x: clampX(c.x), y: home.y - 10, docked: true, angle: -135 };
}

/** Cubic ease-in-out (cursor paths). */
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The cursor's point at progress k (0..1) of a move: eased along the line, bowed sideways by `bend` px at its middle (a hand's arc, not a ruler). */
export function along(from: { x: number; y: number }, to: { x: number; y: number }, k: number, bend: number): { x: number; y: number } {
    const e = ease(k), dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, b = Math.sin(k * Math.PI) * bend;
    return { x: from.x + dx * e + (-dy / len) * b, y: from.y + dy * e + (dx / len) * b };
}
/** How long a move of `dist` px takes (ms): a nudge (the target scrolled under the cursor) is quick, a trip glides. */
export const travel = (dist: number) => (dist < 30 ? 140 : Math.max(450, Math.min(1200, dist * 2.2)));

