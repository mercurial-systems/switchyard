// Coordination Hub · the map: every department on one ring, grouped as the company is, with a line for each pair that
// works together (thicker for more, coloured by how: asking and sharing work, waiting on each other, or talking).
// Lines read only from the record's text are drawn faint and dashed. Hover a department to light its lines; click to
// focus the whole page on it.
import { useMemo, useState } from "react";
import type { Snapshot } from "../lib/types";
import { KIND_LABEL, type Edge, type LinkKind } from "../lib/hub";

export const GROUP_HUE = ["var(--ice)", "var(--s-violet)", "var(--go)", "var(--caution)", "var(--s-rose)", "var(--s-sand)", "var(--ice-2)", "var(--hold)"];
const W = 860, H = 540, CX = W / 2, CY = H / 2 + 6, RX = 300, RY = 196;

export function edgeColor(e: Edge): string {
  const k = e.kinds;
  if (!e.strong) return "var(--fg-3)";
  const work = (k.request ?? 0) + (k.shared ?? 0) + (k.handoff ?? 0), wait = (k.waits ?? 0) + (k.held ?? 0), talk = k.talk ?? 0;
  return wait >= work && wait >= talk ? "var(--caution)" : work >= talk ? "var(--ice)" : "var(--s-violet)";
}
export const kindSummary = (e: Edge) => (Object.entries(e.kinds) as [LinkKind, number][]).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} × ${KIND_LABEL[k]}`).join(" · ");

export default function HubMap({ s, edges, focus, onFocus, active }: { s: Snapshot; edges: Edge[]; focus: string; onFocus: (id: string) => void; active: Set<string> }) {
  const [hover, setHover] = useState<string | null>(null);
  const lit = hover ?? (focus || null);
  const nodes = useMemo(() => {
    const order = s.roster.groups.flatMap((g) => s.roster.departments.filter((d) => d.group === g));
    for (const d of s.roster.departments) if (!order.includes(d)) order.push(d);
    const n = order.length || 1;
    return order.map((d, i) => {
      const a = -Math.PI / 2 + (i + 0.5) * (2 * Math.PI) / n;
      const size = s.roster.agents.filter((x) => x.department === d.id).length;
      const gi = Math.max(0, s.roster.groups.indexOf(d.group));
      return { d, a, x: CX + RX * Math.cos(a), y: CY + RY * Math.sin(a), r: Math.min(13, 5 + Math.sqrt(size) * 1.15), hue: GROUP_HUE[gi % GROUP_HUE.length], size };
    });
  }, [s.roster]);
  const at = useMemo(() => new Map(nodes.map((n) => [n.d.id, n])), [nodes]);
  const linked = useMemo(() => { const m = new Set<string>(); if (lit) for (const e of edges) { if (e.a === lit) m.add(e.b); if (e.b === lit) m.add(e.a); } return m; }, [edges, lit]);
  const arcs = useMemo(() => s.roster.groups.map((g, gi) => {
    const ns = nodes.filter((n) => n.d.group === g); if (!ns.length) return null;
    const step = (2 * Math.PI) / nodes.length; const a0 = ns[0].a - step * 0.42, a1 = ns[ns.length - 1].a + step * 0.42;
    const R = (t: number, k = 1.13) => [CX + RX * k * Math.cos(t), CY + RY * k * Math.sin(t)];
    const [x0, y0] = R(a0), [x1, y1] = R(a1); const mid = (a0 + a1) / 2; const [lx, ly] = R(mid, 1.25);
    return { g, d: `M${x0} ${y0} A${RX * 1.13} ${RY * 1.13} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}`, lx, ly, mid, hue: GROUP_HUE[gi % GROUP_HUE.length] };
  }).filter(Boolean) as { g: string; d: string; lx: number; ly: number; mid: number; hue: string }[], [nodes, s.roster.groups]);
  const max = Math.max(1, ...edges.map((e) => e.strong || e.n * 0.5));
  const strongPairs = edges.filter((e) => e.strong).length;

  return <svg className="hub-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="How departments work together">
    <defs>
      <radialGradient id="hub-core" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="rgba(169,207,247,.10)" /><stop offset="1" stopColor="rgba(169,207,247,0)" /></radialGradient>
    </defs>
    <ellipse cx={CX} cy={CY} rx={RX * 0.92} ry={RY * 0.92} fill="url(#hub-core)" />
    <ellipse cx={CX} cy={CY} rx={RX} ry={RY} fill="none" stroke="var(--hair-2)" strokeDasharray="2 6" />
    {arcs.map((a) => <g key={a.g} className="hub-arc">
      <path d={a.d} fill="none" stroke={a.hue} strokeOpacity={0.35} strokeWidth={1.5} strokeLinecap="round" />
      <text x={a.lx} y={a.ly} textAnchor={Math.abs(Math.cos(a.mid)) < 0.25 ? "middle" : Math.cos(a.mid) > 0 ? "start" : "end"} dominantBaseline="middle" fill={a.hue} fillOpacity={0.8} className="hub-grp">{a.g.toUpperCase()}</text>
    </g>)}
    <g className="hub-edges">{edges.map((e) => {
      const A = at.get(e.a), B = at.get(e.b); if (!A || !B) return null;
      const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2; const qx = mx + (CX - mx) * 0.55, qy = my + (CY - my) * 0.55;
      const on = !lit || e.a === lit || e.b === lit;
      const w = 1 + 2.6 * Math.sqrt((e.strong || e.n * 0.5) / max);
      return <path key={`${e.a}|${e.b}`} d={`M${A.x} ${A.y} Q${qx} ${qy} ${B.x} ${B.y}`} fill="none" stroke={edgeColor(e)} strokeWidth={w} strokeLinecap="round"
        strokeDasharray={e.strong ? undefined : "3 5"} opacity={on ? (e.strong ? 0.9 : 0.45) : 0.06} className={on && lit ? "on" : ""}>
        <title>{`${s.roster.departments.find((d) => d.id === e.a)?.name} and ${s.roster.departments.find((d) => d.id === e.b)?.name}: ${kindSummary(e)}`}</title>
      </path>;
    })}</g>
    <g className="hub-center" pointerEvents="none">
      <text x={CX} y={CY - 8} textAnchor="middle" className="hub-co">{s.roster.company || "The company"}</text>
      <text x={CX} y={CY + 16} textAnchor="middle" className="hub-co-sub">{`${s.roster.departments.length} departments · ${strongPairs} working together`}</text>
    </g>
    <g className="hub-nodes">{nodes.map((n) => {
      const on = !lit || n.d.id === lit || linked.has(n.d.id); const sel = focus === n.d.id;
      const right = Math.cos(n.a) > 0.15, left = Math.cos(n.a) < -0.15;
      const lx = n.x + Math.cos(n.a) * (n.r + 9), ly = n.y + Math.sin(n.a) * (n.r + 9);
      return <g key={n.d.id} className={`hub-node ${sel ? "sel" : ""}`} opacity={on ? 1 : 0.25} tabIndex={0} role="button" aria-pressed={sel} aria-label={`${n.d.name}, ${n.size} people`}
        onMouseEnter={() => setHover(n.d.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(n.d.id)} onBlur={() => setHover(null)}
        onClick={() => onFocus(sel ? "" : n.d.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onFocus(sel ? "" : n.d.id); } }}>
        <title>{`${n.d.name} · ${n.size} people${active.has(n.d.id) ? " · open work with another department" : ""}`}</title>
        <circle cx={n.x} cy={n.y} r={n.r + 12} fill="transparent" />
        {active.has(n.d.id) && <circle cx={n.x} cy={n.y} r={n.r + 4} fill="none" stroke={n.hue} strokeOpacity={0.5} className="hub-pulse" />}
        <circle cx={n.x} cy={n.y} r={n.r} fill="var(--ink-3)" stroke={n.hue} strokeWidth={sel ? 2.4 : 1.4} />
        <circle cx={n.x} cy={n.y} r={Math.max(2, n.r * 0.32)} fill={n.hue} fillOpacity={sel || hover === n.d.id ? 1 : 0.7} />
        <text x={lx} y={ly} textAnchor={right ? "start" : left ? "end" : "middle"} dominantBaseline={Math.sin(n.a) < -0.8 ? "auto" : Math.sin(n.a) > 0.8 ? "hanging" : "middle"} className="hub-label">{n.d.name}</text>
      </g>;
    })}</g>
  </svg>;
}
