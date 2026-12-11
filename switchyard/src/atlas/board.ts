// src/atlas/board.ts — Atlas, the pure half: atlas/topology.json in the company folder (regions, chips, flows and where
// each sits on the board) → a circuit board: regions, chips, and copper traces (flows) routed orthogonally through the
// channels between chips, sharing channels as buses. Nothing about any one company is built in: the board is whatever
// the file describes. No DOM, no three.js.
//
// Board coordinates: x to the right, z towards the viewer (the scene draws y up). One grid for the whole board: every
// column and row boundary is a routing channel, so traces never cross a chip, and flows that share a path run side by side.

export type Status = "go" | "caution" | "nogo" | "unknown" | "idle";
export type At = [number, number] | [number, number, "top" | "bottom"];

export interface Chip {
  id: string; title: string; sub: string; region: string; group: string;
  kind: "system" | "frontend" | "edge" | "external";
  status: Status; why: string; note?: string;
  col: number; row: number; half?: "top" | "bottom";
  x: number; z: number; w: number; d: number;
  facts: [string, string][];
  /** every name an agent or the search may use for this chip: its id, title and hosts */ names: string[];
}
export interface Trace {
  id: string; from: string; to: string; labels: string[]; tier: "main" | "detail"; status: Status;
  path: [number, number][]; length: number; mid: [number, number];
}
export interface Region { id: string; title: string; note?: string; kind: string; x: number; z: number; w: number; d: number }
export interface Board {
  regions: Region[]; chips: Chip[]; traces: Trace[]; byId: Map<string, Chip>;
  width: number; depth: number; gap: number;
  groups: { id: string; title: string }[];
}

export interface TopoChip { id: string; title: string; sub?: string; region: string; group: string; note?: string; at: At;
  /** "frontend", "edge" or "system"; anything else is drawn as an outside service */ kind?: string; host?: string; served?: string;
  /** a company board (core/setup.mjs): the department this chip stands for, and what Atlas.tsx read for it from the record */ dept?: string; status?: Status; why?: string; facts?: [string, string][] }
interface TopoFlow { from: string; to: string; label: string; tier?: "main" | "detail" }
export interface Topology {
  grid: { cols: number[]; rows: number[]; gap: number };
  groups: { id: string; title: string }[];
  regions: { id: string; title: string; note?: string; kind: string; cols: [number, number]; rows: [number, number] }[];
  chips: TopoChip[];
  flows: TopoFlow[];
}

/** Build the board. */
export function build(topo: Topology): Board {
  const G = topo.grid.gap;
  // ── grid: column / row boundaries; the board is centred on the origin ──
  const W = topo.grid.cols.reduce((a, b) => a + b, 0), D = topo.grid.rows.reduce((a, b) => a + b, 0);
  const colX = [-W / 2]; for (const c of topo.grid.cols) colX.push(colX[colX.length - 1] + c);
  const rowZ = [-D / 2]; for (const r of topo.grid.rows) rowZ.push(rowZ[rowZ.length - 1] + r);
  // the top row of every region keeps a band free for the region's name
  const top = new Set(topo.regions.flatMap((r) => Array.from({ length: r.cols[1] - r.cols[0] + 1 }, (_, i) => `${r.cols[0] + i}:${r.rows[0]}`)));
  const cell = (at: At) => {
    const [c, r, half] = at; const x0 = colX[c] + G / 2, x1 = colX[c + 1] - G / 2, z0 = rowZ[r] + G / 2 + (top.has(`${c}:${r}`) ? 1.2 : 0), z1 = rowZ[r + 1] - G / 2;
    const w = x1 - x0 - 2.2, full = z1 - z0 - 2.2;
    if (!half) return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w, d: full };
    const d = (full - 1.6) / 2, zc = half === "top" ? z0 + 1.1 + d / 2 : z1 - 1.1 - d / 2;
    return { x: (x0 + x1) / 2, z: zc, w, d };
  };

  // ── chips: departments, people, tools and whatever else the topology lists ──
  const chips: Chip[] = [], byId = new Map<string, Chip>();
  for (const t of topo.chips) {
    const g = cell(t.at), kind = (t.kind === "edge" ? "edge" : t.kind === "system" ? "system" : t.kind === "frontend" ? "frontend" : "external") as Chip["kind"];
    const facts: [string, string][] = [
      ...(t.host ? [["host", t.host] as [string, string]] : []), ...(t.served ? [["served by", t.served] as [string, string]] : []),
      ...(t.facts ?? []), ...(t.note ? [["about", t.note] as [string, string]] : [])];
    const c: Chip = { id: t.id, title: t.title, sub: t.sub ?? t.host ?? "", region: t.region, group: t.group, kind, status: t.status ?? "unknown", why: t.why ?? t.note ?? "not read by Atlas", note: t.note,
      col: t.at[0], row: t.at[1], half: t.at[2], ...g, facts, names: [t.id, t.title, ...(t.host ? t.host.split(/\s*[·,]\s*/) : [])] };
    chips.push(c); byId.set(c.id, c);
  }

  // ── flows → traces (one per chip pair; labels merged) ──
  const traces: Trace[] = [];
  const pair = new Map<string, Trace>();
  for (const f of topo.flows) {
    const a = byId.get(f.from), z = byId.get(f.to); if (!a || !z) continue;
    const k = `${a.id}→${z.id}`; const ex = pair.get(k);
    const status: Status = a.status === "nogo" || z.status === "nogo" ? "nogo" : "go";
    if (ex) { ex.labels.push(f.label); if (f.tier !== "detail") ex.tier = "main"; continue; }
    const tr: Trace = { id: `t${traces.length}`, from: a.id, to: z.id, labels: [f.label], tier: f.tier ?? "main", status, path: [], length: 0, mid: [0, 0] };
    traces.push(tr); pair.set(k, tr);
  }
  route(traces, byId, colX, rowZ, G);

  // ── regions ──
  const regions: Region[] = topo.regions.map((r) => {
    const x0 = colX[r.cols[0]] + G * 0.18, x1 = colX[r.cols[1] + 1] - G * 0.18, z0 = rowZ[r.rows[0]] + G * 0.18, z1 = rowZ[r.rows[1] + 1] - G * 0.18;
    return { id: r.id, title: r.title, note: r.note, kind: r.kind, x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
  });
  return { regions, chips, traces, byId, width: W, depth: D, gap: G, groups: topo.groups };
}

/** Channel routing. Each trace leaves its chip east or west into a vertical channel (a column boundary), runs along a row
 *  boundary if it must change channel, and enters the other chip from its channel. Every channel stacks the traces that
 *  use it on tracks (left-edge algorithm), so parallel flows read as a bus and no two traces overlap. */
function route(traces: Trace[], byId: Map<string, Chip>, colX: number[], rowZ: number[], G: number) {
  type Plan = { t: Trace; a: Chip; b: Chip; sa: "e" | "w"; sb: "e" | "w"; va: number; vb: number; h: number | null; za: number; zb: number };
  const plans: Plan[] = [];
  const hLoad = new Map<number, number>();
  for (const t of traces) {
    const a = byId.get(t.from)!, b = byId.get(t.to)!;
    let sa: "e" | "w", sb: "e" | "w", va: number, vb: number;
    if (b.col > a.col) { sa = "e"; va = a.col + 1; sb = "w"; vb = b.col; }
    else if (b.col < a.col) { sa = "w"; va = a.col; sb = "e"; vb = b.col + 1; }
    else { sa = "e"; va = a.col + 1; sb = "e"; vb = a.col + 1; }
    let h: number | null = null;
    if (va !== vb) {
      const lo = Math.min(a.row, b.row), hi = Math.max(a.row, b.row);
      const cands = lo === hi ? [lo, lo + 1] : Array.from({ length: hi - lo }, (_, i) => lo + 1 + i);
      const prefer = (r: number) => (hLoad.get(r) ?? 0) + Math.abs(rowZ[r] - (a.z + b.z) / 2) * 0.05 + (r === 0 || r === rowZ.length - 1 ? 2 : 0);
      h = cands.reduce((x, y) => (prefer(y) < prefer(x) ? y : x));
      hLoad.set(h, (hLoad.get(h) ?? 0) + 1);
    }
    plans.push({ t, a, b, sa, sb, va, vb, h, za: a.z, zb: b.z });
  }
  // ports: spread the traces on each chip side, ordered by where they go, so they fan out without crossing
  const sides = new Map<string, { p: Plan; end: "a" | "b"; toward: number }[]>();
  for (const p of plans) {
    const ta = p.h != null ? rowZ[p.h] : p.b.z, tb = p.h != null ? rowZ[p.h] : p.a.z;
    const ka = `${p.a.id}:${p.sa}`, kb = `${p.b.id}:${p.sb}`;
    sides.set(ka, [...(sides.get(ka) ?? []), { p, end: "a", toward: ta }]);
    sides.set(kb, [...(sides.get(kb) ?? []), { p, end: "b", toward: tb }]);
  }
  for (const [k, list] of sides) {
    const c = byId.get(k.slice(0, k.lastIndexOf(":")))!;
    list.sort((x, y) => x.toward - y.toward);
    const span = Math.min(c.d * 0.72, (list.length - 1) * 1.0);
    list.forEach((e, i) => { const z = c.z - span / 2 + (list.length > 1 ? (span * i) / (list.length - 1) : 0); if (e.end === "a") e.p.za = z; else e.p.zb = z; });
  }
  // tracks per channel (left-edge): vertical channels by column boundary, horizontal by row boundary
  type Iv = { lo: number; hi: number; set: (v: number) => void };
  const vch = new Map<number, Iv[]>(), hch = new Map<number, Iv[]>();
  const vx = new Map<Plan, [number, number]>(), hz = new Map<Plan, number>();
  for (const p of plans) {
    const hzc = p.h != null ? rowZ[p.h] : null;
    const v1: Iv = { lo: Math.min(p.za, hzc ?? p.zb), hi: Math.max(p.za, hzc ?? p.zb), set: (v) => vx.set(p, [v, vx.get(p)?.[1] ?? v]) };
    vch.set(p.va, [...(vch.get(p.va) ?? []), v1]);
    if (p.h != null) {
      const v2: Iv = { lo: Math.min(p.zb, hzc!), hi: Math.max(p.zb, hzc!), set: (v) => vx.set(p, [vx.get(p)?.[0] ?? v, v]) };
      vch.set(p.vb, [...(vch.get(p.vb) ?? []), v2]);
      const x1 = colX[p.va], x2 = colX[p.vb];
      hch.set(p.h, [...(hch.get(p.h) ?? []), { lo: Math.min(x1, x2), hi: Math.max(x1, x2), set: (v) => hz.set(p, v) }]);
    }
  }
  const assign = (ivs: Iv[], centre: number) => {
    ivs.sort((x, y) => x.lo - y.lo || (y.hi - y.lo) - (x.hi - x.lo));
    const ends: number[] = []; const track: number[] = [];
    for (const iv of ivs) { let k = ends.findIndex((e) => e < iv.lo - 0.9); if (k < 0) { k = ends.length; ends.push(iv.hi); } else ends[k] = iv.hi; track.push(k); }
    const n = ends.length, pitch = Math.min(0.95, (G * 0.78) / Math.max(1, n));
    ivs.forEach((iv, i) => iv.set(centre + (track[i] - (n - 1) / 2) * pitch));
  };
  for (const [c, ivs] of vch) assign(ivs, colX[c]);
  for (const [r, ivs] of hch) assign(ivs, rowZ[r]);
  for (const p of plans) {
    const ea = p.sa === "e" ? p.a.x + p.a.w / 2 : p.a.x - p.a.w / 2, eb = p.sb === "e" ? p.b.x + p.b.w / 2 : p.b.x - p.b.w / 2;
    const [x1, x2] = vx.get(p) ?? [colX[p.va], colX[p.vb]];
    const pts: [number, number][] = p.h == null
      ? [[ea, p.za], [x1, p.za], [x1, p.zb], [eb, p.zb]]
      : [[ea, p.za], [x1, p.za], [x1, hz.get(p)!], [x2, hz.get(p)!], [x2, p.zb], [eb, p.zb]];
    const clean = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-6);
    p.t.path = clean;
    let len = 0, best = 0; p.t.mid = clean[0];
    for (let i = 1; i < clean.length; i++) { const l = Math.hypot(clean[i][0] - clean[i - 1][0], clean[i][1] - clean[i - 1][1]); len += l; if (l > best) { best = l; p.t.mid = [(clean[i][0] + clean[i - 1][0]) / 2, (clean[i][1] + clean[i - 1][1]) / 2]; } }
    p.t.length = len;
  }
}

/** An agent or the search names a chip loosely: its id or title, a host, or part of any of them. */
export function resolveNode(g: Board, q: string): Chip | undefined {
  const s = q.trim().toLowerCase(); if (!s) return undefined;
  return g.byId.get(q) ?? g.chips.find((c) => c.id.toLowerCase() === s || c.title.toLowerCase() === s)
    ?? g.chips.find((c) => c.names.some((n) => n.toLowerCase() === s))
    ?? g.chips.find((c) => c.title.toLowerCase().includes(s)) ?? g.chips.find((c) => c.names.some((n) => n.toLowerCase().includes(s)));
}

/** Search: chips whose title or host matches a query, best first (at most `n`). */
export function search(g: Board, q: string, n = 8): { chip: Chip; text: string; hint: string }[] {
  const s = q.trim().toLowerCase(); if (!s) return [];
  const out: { chip: Chip; text: string; hint: string; score: number }[] = [];
  for (const c of g.chips) {
    const t = c.title.toLowerCase();
    if (t.includes(s)) out.push({ chip: c, text: c.title, hint: c.sub || c.region, score: t.startsWith(s) ? 0 : 1 });
    else { const name = c.names.slice(2).find((x) => x.toLowerCase().includes(s)); if (name) out.push({ chip: c, text: name, hint: c.title, score: 2 }); }
  }
  return out.sort((a, b) => a.score - b.score || a.text.length - b.text.length).slice(0, n);
}
