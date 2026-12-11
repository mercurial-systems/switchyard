// The cast, alive and in 3D: one small solid body per AI agent, with eyes on its surface (lib/characters.ts says which;
// lib/cast3d.ts draws it with three.js, loaded on demand and shared by every character on screen). A body breathes and
// wanders, turns its whole head to follow the pointer, and hops through a full spin with smiling eyes when touched. The
// eyes carry the mood: busy (round eyes, scanning the work), talking (wide eyes, a small mouth, bouncing), review (one
// eye narrowed, head to one side), blocked (worried, looking up, a tremble and a drop), off (asleep, slumped, dimmed, a
// drifting z). Offscreen characters are not drawn; reduced motion holds a still pose. Without WebGL the flat drawing
// (svgFor) stands in.
import { useEffect, useRef, useState } from "react";
import { svgFor, type Character as Cast, type Frame, type Mood } from "../lib/characters";
import type { Engine, Handle } from "../lib/cast3d";
import "./character.css";

let engine: Promise<Engine> | null = null;
const load = () => (engine ??= import("../lib/cast3d").then((m) => m.create()));

const flat = (c: Cast, f: Frame) => `data:image/svg+xml;utf8,${encodeURIComponent(svgFor(c, f))}`;
/** A character's three still frames for the Workbench's /host/cast: 3D pictures (PNG), or the flat drawing without WebGL. */
export async function castFrames(c: Cast): Promise<Record<Frame, string>> {
  try { const e = await load(); return { open: e.still(c, "open"), blink: e.still(c, "blink"), talk: e.still(c, "talk") }; }
  catch { return { open: svgFor(c, "open"), blink: svgFor(c, "blink"), talk: svgFor(c, "talk") }; }
}

export function Character({ c, mood = "idle", size = 28, title }: { c: Cast; mood?: Mood; size?: number; title?: string }) {
  const ref = useRef<HTMLCanvasElement>(null); const handle = useRef<Handle | null>(null); const now = useRef({ mood, size }); now.current = { mood, size };
  const [noGl, setNoGl] = useState(false);
  useEffect(() => {
    let gone = false;
    load().then((e) => { if (!gone && ref.current) handle.current = e.mount(ref.current, c, now.current.mood, now.current.size); }, () => { if (!gone) setNoGl(true); });
    return () => { gone = true; handle.current?.dispose(); handle.current = null; };
  }, [c]);
  useEffect(() => { handle.current?.set(mood, size); }, [mood, size]);
  const small = size < 24;
  return <span className={`vc vc-${mood} vc-${c.tier}${small ? " vc-sm" : ""}`} title={title} role="img" aria-label={title} style={{ width: size, height: size }}
    onPointerEnter={() => handle.current?.hover(true)} onPointerLeave={() => handle.current?.hover(false)}>
    {noGl ? <img className="vc-body" alt="" draggable={false} src={flat(c, mood === "off" ? "blink" : mood === "talking" ? "talk" : "open")} /> : <canvas ref={ref} className="vc-body" />}
    {!small && <svg className="vc-fx" viewBox="0 0 100 100" aria-hidden="true">
      {c.tier === "executive" && <path className="vc-spark" d="M88 2c1 5 3 7 8 8c-5 1-7 3-8 8c-1-5-3-7-8-8c5-1 7-3 8-8z" fill="#ece7dc" />}
      {mood === "busy" && <g className="vc-ticks" stroke="#ece7dc" strokeWidth="3" strokeLinecap="round"><path d="M8 24l5 5" /><path d="M2 40h7" /><path d="M92 24l-5 5" /></g>}
      {mood === "blocked" && <path className="vc-sweat" d="M88 20q5 8 0 12q-5-4 0-12z" fill="#8ed4ff" />}
      {mood === "off" && <text className="vc-z" x="80" y="20" fontSize="17" fontWeight="700" fill="#b8b7b2">z</text>}
    </svg>}
  </span>;
}
