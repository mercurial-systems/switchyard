// The Switchyard map. Laid out like an org mind map: HQ (the Founder's Office, with the department the founder leads if
// there is one) in the centre, the first four groups as districts in the corners, shared buildings around HQ (Town Hall
// above, Review Room below, Library left, Coordination Hub right), and any further groups as a strip along the bottom.
// Streets are the gaps between blocks.
// The SVG viewBox equals the stage's pixel size (measured), so text is always drawn at its true size and the layout
// reflows to the window instead of scaling (legible at the 1180 x 720 minimum).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Avatar, Icon, StatusTag, Time } from "../components";
import { navigate, type Route } from "../lib/routes";
import { PRESENCE_LABEL, PRESENCE_STATUS, SEVERITY_STATUS, ceoItems, crossDeptTasks, deptStats, goalRollup, isPendingReview, openCounts, presenceOf, type DeptStats } from "../lib/select";
import { useSnapshot } from "../lib/store";
import { crossMessages, edges, linkItems } from "../lib/hub";
import { pulse } from "../lib/townhall";
import type { Department, Presence, Snapshot } from "../lib/types";

type Box = { x: number; y: number; w: number; h: number };
const P = 10, G = 16;                    // outer padding, street width
const HEALTH_LABEL: Record<string, string> = { go: "GREEN", caution: "AMBER", nogo: "RED", unknown: "—" };
// Districts fill the corners first, then the bottom strip, in the order the roster lists its groups. The group named
// "Central" (or the department the founder leads directly) sits in the middle with the Founder's Office.
const SLOTS = ["tl", "tr", "bl", "br", "strip", "strip2"] as const;

function layout(W: number, H: number, strips = true) {
  const cw = Math.round(Math.min(280, Math.max(196, W * 0.2)));           // centre column
  const sw = (W - 2 * P - 2 * G - cw) / 2;                               // district width
  const mh = Math.round(Math.min(200, Math.max(150, H * 0.22)));         // middle band (HQ)
  const nh = strips ? Math.round(Math.min(130, Math.max(96, H * 0.15))) : -G;          // bottom strip (the fifth and sixth groups)
  const th = (H - 2 * P - 3 * G - mh - nh) / 2;                          // district height
  const xL = P, xC = P + sw + G, xR = xC + cw + G, yT = P, yM = P + th + G, yB = yM + mh + G;
  const lw = Math.round(Math.min(240, Math.max(168, W * 0.16)));         // library / hub width
  const shared = Math.min(124, Math.round(th * 0.5));                    // town hall / review room height
  return {
    W, H, streets: { v: [xL + sw + G / 2, xC + cw + G / 2], h: [yT + th + G / 2, yM + mh + G / 2, yB + th + G / 2], m: [xL + lw + G / 2, W - P - lw - G / 2] },
    // the bottom strip: the fifth group on the left, the sixth on the right (about a quarter)
    strip: { x: P, y: yB + th + G, w: Math.round((W - 2 * P - G) * 0.74), h: nh },
    strip2: { x: P + Math.round((W - 2 * P - G) * 0.74) + G, y: yB + th + G, w: W - 2 * P - G - Math.round((W - 2 * P - G) * 0.74), h: nh },
    tl: { x: xL, y: yT, w: sw, h: th }, tr: { x: xR, y: yT, w: sw, h: th }, bl: { x: xL, y: yB, w: sw, h: th }, br: { x: xR, y: yB, w: sw, h: th },
    title: { x: xC, y: yT, w: cw, h: th - shared - G }, townhall: { x: xC, y: yT + th - shared, w: cw, h: shared },
    review: { x: xC, y: yB, w: cw, h: shared }, legend: { x: xC, y: yB + shared + G, w: cw, h: th - shared - G },
    library: { x: xL, y: yM, w: lw, h: mh }, hub: { x: W - P - lw, y: yM, w: lw, h: mh },
    hq: { x: xL + lw + G, y: yM, w: W - 2 * P - 2 * lw - 2 * G, h: mh },
  };
}

/** Department cards inside a district: one row in a wide strip, else 3 per row when there are 5+, else 2; a short last row stretches. */
function grid(area: Box, n: number, gap = 8): Box[] {
  const cols = area.w > area.h * 4 ? n : n >= 5 ? 3 : 2; const rows = Math.ceil(n / cols); const rh = (area.h - gap * (rows - 1)) / rows; const out: Box[] = [];
  for (let r = 0; r < rows; r++) {
    const inRow = Math.min(cols, n - r * cols); const w = (area.w - gap * (inRow - 1)) / inRow;
    for (let c = 0; c < inRow; c++) out.push({ x: area.x + c * (w + gap), y: area.y + r * (rh + gap), w, h: rh });
  }
  return out;
}

// text fitting with the real font metrics
const ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
const SANS = '"Inter Variable", Inter, -apple-system, system-ui, sans-serif', MONO = '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';
function fit(text: string, max: number, size: number, weight = 400, mono = false): string {
  if (!ctx || max <= 0) return text;
  ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`;
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(`${text.slice(0, mid)}…`).width <= max) lo = mid; else hi = mid - 1; }
  return `${text.slice(0, lo).trimEnd()}…`;
}
const widthOf = (text: string, size: number, weight = 400, mono = false) => { if (!ctx) return text.length * size * 0.6; ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`; return ctx.measureText(text).width; };

type Hover = { box: Box; body: ReactNode };

export default function SwitchyardMap() {
  const s = useSnapshot();
  const ref = useRef<HTMLDivElement>(null); const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<Hover | null>(null); const [, setFonts] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  useEffect(() => { void document.fonts?.ready.then(() => setFonts((n) => n + 1)); }, []);   // re-fit text once Inter has loaded
  const hq = s.roster.departments.find((d) => d.group === "Central") ?? s.roster.departments.find((d) => d.executive === s.founderId);
  const groups = useMemo(() => s.roster.groups.filter((g) => g !== hq?.group && s.roster.departments.some((d) => d.group === g)).slice(0, SLOTS.length)
    .map((group, i) => ({ group, pos: SLOTS[i], depts: s.roster.departments.filter((d) => d.group === group && d.id !== hq?.id) })), [s, hq]);
  const L = useMemo(() => (size.w ? layout(size.w, size.h, groups.length > 4) : null), [size, groups.length]);

  const hoverProps = (box: Box, body: () => ReactNode) => ({ onMouseEnter: () => setHover({ box, body: body() }), onMouseLeave: () => setHover(null), onFocus: () => setHover({ box, body: body() }), onBlur: () => setHover(null) });

  return <div className="map-wrap" ref={ref}>
    {L && <svg className="map" width={L.W} height={L.H} viewBox={`0 0 ${L.W} ${L.H}`} role="img" aria-label="Switchyard map">
      <rect className="streets" x={0} y={0} width={L.W} height={L.H} rx={10} />
      {L.streets.v.map((x) => <line key={`v${x}`} className="street-line" x1={x} y1={P} x2={x} y2={L.strip.y - G / 2} />)}
      {L.streets.h.map((y) => <line key={`h${y}`} className="street-line" x1={P} y1={y} x2={L.W - P} y2={y} />)}
      {L.streets.m.map((x) => <line key={`m${x}`} className="street-line" x1={x} y1={L.hq.y} x2={x} y2={L.hq.y + L.hq.h} />)}

      {groups.map(({ group, pos, depts }) => <District key={group} s={s} box={L[pos]} group={group} depts={depts} hoverProps={hoverProps} />)}

      <HQ s={s} box={L.hq} dept={hq} hoverProps={hoverProps} />
      <TitleBlock s={s} box={L.title} />
      <Legend box={L.legend} />
      <Shared box={L.townhall} icon="townhall" name="Town Hall" route={{ name: "townhall" }} lines={townHallLines(s)} hoverProps={hoverProps} tip="How the company is doing, what each department reports, and what you ask of everyone." />
      <Shared box={L.review} icon="review" name="Review Room" route={{ name: "review" }} lines={reviewLines(s)} hoverProps={hoverProps} tip="Deliverables awaiting review, with their links and checks." />
      <Shared box={L.library} icon="library" name="Library" route={{ name: "library" }} lines={[["Company knowledge", null], ["Source inventory", null], ["Operating model · docs", null]]} hoverProps={hoverProps} tip="Company knowledge, the source inventory, the operating model and the product docs sites." />
      <Shared box={L.hub} icon="hub" name="Coordination Hub" route={{ name: "hub" }} lines={hubLines(s)} hoverProps={hoverProps} tip="Who works with whom across departments, what waits on another department, and the hub channel." />
    </svg>}
    {L && hover && <Tip L={L} hover={hover} />}
  </div>;
}

type HoverProps = (box: Box, body: () => ReactNode) => Record<string, () => void>;
const go = (r: Route) => () => navigate(r);
const keyGo = (r: Route) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); navigate(r); } };

// ------------------------------------------------------------------ districts and department buildings
function District({ s, box, group, depts, hoverProps }: { s: Snapshot; box: Box; group: string; depts: Department[]; hoverProps: HoverProps }) {
  const stats = depts.map((d) => deptStats(s, d.id));
  const agents = stats.reduce((n, x) => n + x.agents.length, 0); const working = stats.reduce((n, x) => n + x.presence.working, 0);
  const summary = `${pl(agents, "agent")} · ${working} working`;
  const cards = grid({ x: box.x + 10, y: box.y + 34, w: box.w - 20, h: box.h - 44 }, depts.length);
  return <g>
    <rect className="block" x={box.x} y={box.y} width={box.w} height={box.h} rx={10} />
    <text className="blabel" x={box.x + 14} y={box.y + 22}>{group.toUpperCase()}</text>
    <text className="bsum" x={box.x + box.w - 14} y={box.y + 22} textAnchor="end">{fit(summary, box.w - 40 - widthOf(group.toUpperCase(), 10.5, 600) * 1.15, 11, 400, true)}</text>
    {depts.map((d, i) => <DeptBuilding key={d.id} s={s} box={cards[i]} st={stats[i]} hoverProps={hoverProps} />)}
  </g>;
}

function DeptBuilding({ s, box, st, hoverProps, big }: { s: Snapshot; box: Box; st: DeptStats; hoverProps: HoverProps; big?: boolean }) {
  const { x, y, w, h } = box; const d = st.dept; const r: Route = { name: "dept", id: d.id };
  const exec = d.executive === s.founderId ? `${s.roster.ceo.name} · Founder` : st.executive?.name ?? "no executive";
  const nameSize = big ? 15 : 13;
  // presence dots: exec, managers, employees; wrap inside the card, "+N" when they do not fit
  // the blocker count takes the card's health colour (amber, or red for an open S1), so the dot and the count agree
  const blockers = st.openBlockers; const bcls = blockers ? `f-${st.health}` : "";
  const left = `${st.openTasks} open`, right = `${blockers} in review`;
  const stacked = widthOf(left, 11, 500, true) + widthOf(right, 11, 500, true) + 12 > w - 24;   // narrow card: two count lines
  // the executive's character stands in the card's lower right when the card has room; the dots stop above it
  const cs = big ? 40 : 34; const ex = st.executive && h - (big ? 52 : 46) - (stacked ? 38 : 24) >= cs + 22 && w >= 150 ? st.executive : null;
  const top = y + (big ? 52 : 46), bottom = y + h - (stacked ? 38 : 24) - (ex ? cs + 2 : 0), step = 9, per = Math.max(1, Math.floor((w - 24 + (step - 6)) / step));
  const rowsFit = Math.max(1, Math.floor((bottom - top + (step - 6)) / step)); const cap = per * rowsFit;
  const shown = st.agents.length > cap ? st.agents.slice(0, cap - 1) : st.agents; const extra = st.agents.length - shown.length;
  return <g className={`bldg ${st.health === "nogo" ? "nogo" : ""}`} tabIndex={0} role="button" aria-label={`${d.name}: ${st.openTasks} open tasks, ${blockers} in review`} onClick={go(r)} onKeyDown={keyGo(r)} {...hoverProps(box, () => <DeptTip s={s} st={st} />)}>
    <rect className="box" x={x} y={y} width={w} height={h} rx={6} />
    <text className="nm" x={x + 12} y={y + (big ? 24 : 21)} style={{ fontSize: nameSize }}>{fit(d.name, w - 36, nameSize, 600)}</text>
    <circle className={`hd f-${st.health}`} cx={x + w - 14} cy={y + (big ? 19 : 17)} r={4} />
    <text className="ex" x={x + 12} y={y + (big ? 41 : 36)}>{fit(exec, w - 24, 11.5)}</text>
    {shown.map((a, i) => { const p = presenceOf(s, a.id); return <circle key={a.id} className={`pd f-${PRESENCE_STATUS[p]}`} cx={x + 15 + (i % per) * step} cy={top + 3 + Math.floor(i / per) * step} r={a.level === "executive" ? 3.6 : 3}><title>{`${a.name} · ${a.title} · ${PRESENCE_LABEL[p]}`}</title></circle>; })}
    {extra > 0 && <text className="ct dim" x={x + 15 + (shown.length % per) * step - 3} y={top + 7 + Math.floor(shown.length / per) * step}>+{extra}</text>}
    {ex && <foreignObject x={x + w - 12 - cs} y={y + h - (stacked ? 38 : 24) - cs - 2} width={cs} height={cs} style={{ overflow: "visible" }}><Avatar id={ex.id} name={ex.name} size={cs} /></foreignObject>}
    <text className={`ct ${st.openTasks ? "" : "dim"}`} x={x + 12} y={y + h - (stacked ? 24 : 10)}>{left}</text>
    <text className={`ct ${blockers ? bcls : "dim"}`} x={stacked ? x + 12 : x + w - 12} y={y + h - 10} textAnchor={stacked ? "start" : "end"}>{right}</text>
  </g>;
}

function DeptTip({ s, st }: { s: Snapshot; st: DeptStats }) {
  const d = st.dept; const pr = st.presence;
  return <>
    <div className="tip-h"><b>{d.name}</b><StatusTag s={st.health} label={HEALTH_LABEL[st.health]} />{st.quiet && <span className="muted">quiet</span>}</div>
    {d.mission && <p className="tip-m">{d.mission}</p>}
    <div className="tip-kv">
      <span>Executive</span><b>{d.executive === s.founderId ? `${s.roster.ceo.name} (Founder)` : st.executive ? `${st.executive.name}` : "—"}</b>
      <span>Team</span><b>{st.agents.length} agents · {pr.working} working · {pr.blocked} blocked · {pr.in_review} in review</b>
      <span>Tasks</span><b>{st.openTasks} open · {st.blockedTasks} blocked · {st.inReview} in review</b>
      <span>In review</span><b className={st.openBlockers ? `c-${SEVERITY_STATUS[st.worstBlocker ?? "S3"]}` : ""}>{st.openBlockers ? `${st.openBlockers} open (worst ${st.worstBlocker})` : "none"}</b>
      <span>Decisions</span><b>{st.openDecisions} pending</b>
      <span>Reviews</span><b>{st.pendingReviews} awaiting review</b>
    </div>
    {st.lastReport && <p className="tip-r"><span className="label">latest report · <Time ts={st.lastReport.ts} /></span><br />{st.lastReport.text.split("\n").slice(0, 2).join(" · ").slice(0, 220)}</p>}
    <div className="tip-f">click to open the department</div>
  </>;
}

// ------------------------------------------------------------------ HQ: the founder's department + Founder's Office
function HQ({ s, box, dept, hoverProps }: { s: Snapshot; box: Box; dept?: Department; hoverProps: HoverProps }) {
  const st = dept ? deptStats(s, dept.id) : null; const ceo = ceoItems(s);
  const ceoW = dept ? Math.min(280, Math.max(240, Math.round(box.w * 0.38))) : box.w - 30;
  const inner = { x: box.x + 10, y: box.y + 34, h: box.h - 44 };
  const cn: Box = { x: inner.x, y: inner.y, w: box.w - 30 - ceoW, h: inner.h };
  const co: Box = { x: cn.x + cn.w + 10, y: inner.y, w: ceoW, h: inner.h };
  const r: Route = { name: "ceo" };
  const cols: [string, number][] = [["decisions", ceo.decisions.length], ["review", ceo.blockers.length], ["sign-off", ceo.reviews.length]];
  const cw = (co.w - 24) / 3;
  return <g>
    <rect className="block hq" x={box.x} y={box.y} width={box.w} height={box.h} rx={10} />
    <text className="blabel" x={box.x + 14} y={box.y + 22}>{dept ? "HQ · CENTRAL" : "HQ"}</text>
    {st && <text className="bsum" x={box.x + box.w - 14} y={box.y + 22} textAnchor="end">{`${pl(st.agents.length, "agent")} · ${st.presence.working} working`}</text>}
    {st && <DeptBuilding s={s} box={cn} st={st} hoverProps={hoverProps} big />}
    <g className="bldg ceo" tabIndex={0} role="button" aria-label={`Founder's Office: ${ceo.count} items waiting for the founder`} onClick={go(r)} onKeyDown={keyGo(r)} {...hoverProps(co, () => <CeoTip s={s} />)}>
      <rect className="box" x={co.x} y={co.y} width={co.w} height={co.h} rx={6} />
      <g transform={`translate(${co.x + 12},${co.y + 10})`} className="ico"><Icon name="ceo" size={16} /></g>
      <text className="nm" x={co.x + 34} y={co.y + 23} style={{ fontSize: 15 }}>Founder's Office</text>
      <text className="ex" x={co.x + 12} y={co.y + 41}>{fit(`${s.roster.ceo.name} · ${s.roster.ceo.title}`, co.w - 24, 11.5)}</text>
      {cols.map(([l, n], i) => <g key={l}>
        <text className={`big ${n ? "" : "dim"}`} x={co.x + 12 + i * cw} y={co.y + co.h - 24}>{n}</text>
        <text className="cap" x={co.x + 12 + i * cw} y={co.y + co.h - 10}>{l.toUpperCase()}</text>
      </g>)}
    </g>
  </g>;
}
function CeoTip({ s }: { s: Snapshot }) {
  const c = ceoItems(s);
  return <>
    <div className="tip-h"><b>Founder's Office</b><span className="muted">{s.roster.ceo.name}</span></div>
    <p className="tip-m">Only what is the founder's to decide reaches this room: decisions, the sensitive reviews (payments, personal information, private keys, authority & upgrades), sign-off of executive work, the company goal roll-up and the department pulse.</p>
    <div className="tip-kv">
      <span>Decisions</span><b>{c.decisions.length} waiting</b>
      <span>Review</span><b className={c.blockers.length ? "c-caution" : ""}>{c.blockers.length} for you</b>
      <span>Reviews</span><b>{c.reviews.length} awaiting the founder</b>
      <span>Goals</span><b>{c.goals.length} company goals</b>
    </div>
    <div className="tip-f">click to open the Founder's Office</div>
  </>;
}

// ------------------------------------------------------------------ shared buildings, title, legend
type Line = [string, number | null];
function townHallLines(s: Snapshot): Line[] {
  // What the whole company hears: who is waiting on the founder, what got decided, what the executives last said.
  const p = pulse(s); const reports = ceoItems(s).reports;
  return [[`${p.waitingOnYou} waiting on you`, p.waitingOnYou], [pl(p.decidedMonth, "decision") + " · 30 days", null], [reports.length ? `last report ${fmtShort(reports[reports.length - 1].ts)}` : `${pl(goalRollup(s).length, "company goal")} · ${pl(s.directives.length, "directive")}`, null]];   // reports are oldest first
}
function reviewLines(s: Snapshot): Line[] {
  const pending = s.deliverables.filter(isPendingReview).length; const toAli = ceoItems(s).reviews.length;
  const approved = s.deliverables.filter((d) => d.status === "approved").length;
  return [[`${pending} awaiting review`, pending], [`${toAli} for the founder`, toAli], [`${approved} approved`, null]];
}
function hubLines(s: Snapshot): Line[] {
  // The same reading as the Coordination Hub page (lib/hub.ts): pairs that work together, what waits across departments, cross talk.
  const pairs = edges(linkItems(s)).filter((e) => e.strong > 0).length;
  const waiting = linkItems(s).filter((i) => i.kind === "waits" || i.kind === "held").length;
  const month = Date.now() - 30 * 86_400_000; const talk = crossMessages(s).filter((x) => Date.parse(x.m.ts) >= month).length;
  return [[pl(pairs, "pair") + " working together", null], [`${waiting} waiting across departments`, waiting], [pl(talk, "message") + " between departments", null]];
}
const pl = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
function fmtShort(ts: string): string {
  const a = Math.max(0, Math.round((Date.now() - Date.parse(ts)) / 60000));
  return a < 1 ? "just now" : a < 60 ? `${a}m ago` : a < 1440 ? `${Math.round(a / 60)}h ago` : `${Math.round(a / 1440)}d ago`;
}

function Shared({ box, icon, name, route, lines, tip, hoverProps }: { box: Box; icon: string; name: string; route: Route; lines: Line[]; tip: string; hoverProps: HoverProps }) {
  const { x, y, w, h } = box; const lh = 16; const room = Math.max(0, Math.floor((h - 44) / lh));
  return <g className="bldg shared" tabIndex={0} role="button" aria-label={name} onClick={go(route)} onKeyDown={keyGo(route)} {...hoverProps(box, () => <><div className="tip-h"><b>{name}</b></div><p className="tip-m">{tip}</p><div className="tip-f">click to open</div></>)}>
    <rect className="box" x={x} y={y} width={w} height={h} rx={8} />
    <g transform={`translate(${x + 12},${y + 11})`} className="ico"><Icon name={icon} size={16} /></g>
    <text className="nm" x={x + 34} y={y + 24}>{fit(name, w - 46, 13, 600)}</text>
    {lines.slice(0, room).map(([t, n], i) => <text key={t} className={`ln ${n === 0 ? "dim" : ""}`} x={x + 12} y={y + 46 + i * lh}>{fit(t, w - 24, 11.5)}</text>)}
  </g>;
}

function TitleBlock({ s, box }: { s: Snapshot; box: Box }) {
  const c = openCounts(s); const { x, y, w, h } = box; if (h < 40) return null;
  const rows: string[] = [`${pl(s.roster.departments.length, "department")} · ${pl(c.agents, "agent")}`, `${c.working} working now`, `${pl(c.tasks, "open task")} · ${c.blockers} in review`];
  const fitRows = Math.max(0, Math.floor((h - 46) / 16));
  return <g className="title-block">
    <text className="t1" x={x + w / 2} y={y + 24} textAnchor="middle">SWITCHYARD</text>
    <line className="t-rule" x1={x + w / 2 - 24} x2={x + w / 2 + 24} y1={y + 34} y2={y + 34} />
    {rows.slice(0, fitRows).map((t, i) => <text key={t} className="t2" x={x + w / 2} y={y + 54 + i * 16} textAnchor="middle">{fit(t, w - 12, 11, 400, true)}</text>)}
  </g>;
}

const LEGEND: Presence[] = ["working", "blocked", "in_review", "idle", "off"];
function Legend({ box }: { box: Box }) {
  const { x, y, w, h } = box; if (h < 70) return null; const half = w / 2;
  const item = (cls: string, label: string, i: number, y0: number, r = 3) => <g key={label}><circle className={`${cls}`} cx={x + 8 + (i % 2) * half} cy={y0 + Math.floor(i / 2) * 14} r={r} /><text className="lg" x={x + 18 + (i % 2) * half} y={y0 + 4 + Math.floor(i / 2) * 14}>{label}</text></g>;
  return <g className="legend-block">
    <text className="blabel" x={x + 4} y={y + 14}>PRESENCE</text>
    {LEGEND.map((p, i) => item(`pd f-${PRESENCE_STATUS[p]}`, PRESENCE_LABEL[p], i, y + 28))}
    {h >= 112 && <>
      <text className="blabel" x={x + 4} y={y + 80}>DEPARTMENT HEALTH</text>
      {([["go", "nothing stuck"], ["caution", "in review / on the founder"], ["nogo", "S1 open"]] as const).map(([st, l], i) => item(`hd f-${st}`, l, i, y + 94, 3.5))}
    </>}
  </g>;
}

// ------------------------------------------------------------------ hover card
function Tip({ L, hover }: { L: { W: number; H: number }; hover: Hover }) {
  const tw = 320; const { box } = hover;
  const left = box.x + box.w + 10 + tw <= L.W ? box.x + box.w + 10 : Math.max(8, box.x - tw - 10);
  const top = Math.min(Math.max(8, box.y), L.H - 220);
  return <div className="map-tip" style={{ left, top, width: tw }}>{hover.body}</div>;
}

