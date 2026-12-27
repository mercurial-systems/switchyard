import { useEffect, useRef } from "react";
import Sigma from "sigma";
import { animateNodes } from "sigma/utils";
import type { Settings } from "sigma/settings";
import type { NodeDisplayData, PartialButFor } from "sigma/types";
import { FOUNDER_ID } from "@investors";
import { DashedEdgeProgram } from "./dashedEdge";
import { alpha, token } from "@fund/lib/tokens";
import { COLORS, recency, type GraphView } from "./view";

export interface CanvasProps {
    view: GraphView;
    /** Ids passing the current filters, or null when nothing is filtered. */
    matching: Set<string> | null;
    /** Timeline cut-off (epoch ms), or null for "now". */
    until: number | null;
    selectedId: string | null;
    lassoIds: Set<string>;
    /** Warm paths to draw (node id sequences, best first) and a key that restarts the draw animation. */
    paths: string[][];
    pathsKey: number;
    researching: Map<string, number>;
    touched: Map<string, number>;
    /** Changes whenever agent activity (pulses) changes. */
    activityKey: unknown;
    reducedMotion: boolean;
    onSelect: (id: string | null) => void;
    onLasso: (ids: string[]) => void;
    /** Exposes the renderer for the benchmark. */
    onReady?: (sigma: Sigma) => void;
}

type Point = { x: number; y: number };
const RING_NAMES = ["", "1st degree", "2nd degree", "3rd degree", "4th degree", "5th degree"];

/**
 * Sigma (WebGL) draws nodes and edges; two 2D canvases add what WebGL can't do cheaply: degree
 * rings and recency glow underneath, agent pulses, the warm-path draw and the lasso on top.
 * React never touches individual nodes — props land in a ref and sigma re-reduces on refresh.
 */
export function GraphCanvas(props: CanvasProps) {
    const stageRef = useRef<HTMLDivElement>(null);
    const underRef = useRef<HTMLCanvasElement>(null);
    const overRef = useRef<HTMLCanvasElement>(null);
    const sigmaRef = useRef<Sigma | null>(null);
    // The graph sigma is drawing; reducers run inside sigma's constructor, before sigmaRef is set.
    const drawn = useRef(props.view.graph);
    const live = useRef(props);
    live.current = props;
    const pathEdges = useRef(new Set<string>());
    const pathNodes = useRef(new Set<string>());
    const animation = useRef<{ start: number; done: boolean }>({ start: 0, done: true });
    const lasso = useRef<Point[] | null>(null);
    const frame = useRef<number | null>(null);
    const kick = useRef<() => void>(() => undefined);

    useEffect(() => {
        const stage = stageRef.current!;
        const settings: Partial<Settings> = {
            renderEdgeLabels: false,
            defaultEdgeType: "line",
            edgeProgramClasses: { dashed: DashedEdgeProgram as never },
            labelFont: "Inter Variable, ui-sans-serif, system-ui",
            labelSize: 11,
            labelWeight: "450",
            labelColor: { color: COLORS.person },
            labelDensity: 0.6,
            labelGridCellSize: 90,
            labelRenderedSizeThreshold: 8,
            zIndex: true,
            minEdgeThickness: 0.6,
            stagePadding: 40,
            defaultDrawNodeHover: drawHover,
            minCameraRatio: 0.03,
            maxCameraRatio: 4,
            nodeReducer: (node, data) => {
                const p = live.current;
                const record = data.record as { since: number | null; createdAt: number } | null;
                if (p.until !== null && record && (record.since ?? record.createdAt) > p.until) return { ...data, hidden: true };
                const out: Partial<NodeDisplayData> = { ...data };
                const onPath = animation.current.done && pathNodes.current.has(node);
                if (node === FOUNDER_ID) out.forceLabel = true;
                if (p.matching && !p.matching.has(node) && node !== FOUNDER_ID && !onPath && node !== p.selectedId) {
                    out.color = COLORS.dim;
                    out.label = null;
                    out.zIndex = -1;
                }
                if (onPath && node !== FOUNDER_ID) {
                    out.color = COLORS.signal;
                    out.forceLabel = true;
                    out.zIndex = 3;
                }
                // Colour only: "highlighted" would draw a label card for every lassoed node.
                if (p.lassoIds.has(node)) {
                    out.color = COLORS.founder;
                    out.zIndex = 2;
                }
                if (node === p.selectedId) {
                    out.highlighted = true;
                    out.forceLabel = true;
                    out.zIndex = 4;
                }
                return out;
            },
            edgeReducer: (edge, data) => {
                const p = live.current;
                const graph = drawn.current;
                const [a, b] = graph.extremities(edge);
                if (p.until !== null) {
                    const since = (data.record as { since: number | null } | undefined)?.since;
                    if ((since ?? 0) > p.until || hiddenAt(graph.getNodeAttribute(a, "record"), p.until) || hiddenAt(graph.getNodeAttribute(b, "record"), p.until)) return { ...data, hidden: true };
                }
                if (animation.current.done && pathEdges.current.has(edge)) return { ...data, color: COLORS.signal, size: (data.size as number) + 1.6, zIndex: 3 };
                if (p.selectedId && (a === p.selectedId || b === p.selectedId)) return { ...data, color: COLORS.selectedEdge, zIndex: 2 };
                if (p.matching && (!p.matching.has(a) && a !== FOUNDER_ID || !p.matching.has(b) && b !== FOUNDER_ID)) return { ...data, color: COLORS.dimEdge, zIndex: -1 };
                return data;
            },
        };
        const sigma = new Sigma(live.current.view.graph as never, stage, settings);
        sigmaRef.current = sigma;
        // Sigma tracks the pointer on the whole document; only act on clicks that happened on the graph.
        const onStage = (event: { original: Event }) => event.original.target instanceof Node && stage.contains(event.original.target);
        sigma.on("clickNode", ({ node, event }) => { if (onStage(event)) live.current.onSelect(node); });
        sigma.on("clickStage", ({ event }) => { if (onStage(event)) live.current.onSelect(null); });
        // The console dock and inspector resize the graph without a window resize.
        const observer = new ResizeObserver(() => {
            sigma.resize(true);
            sigma.refresh();
        });
        observer.observe(stage);
        sigma.on("enterNode", () => { stage.style.cursor = "pointer"; });
        sigma.on("leaveNode", () => { stage.style.cursor = ""; });
        sigma.on("afterRender", () => {
            drawUnder();
            kick.current();
        });

        const viewport = (id: string): (Point & { r: number }) | null => {
            const data = sigma.getNodeDisplayData(id);
            if (!data || data.hidden) return null;
            const point = sigma.framedGraphToViewport(data);
            return { ...point, r: Math.max(0, sigma.scaleSize(data.size)) };
        };

        const sized = (canvas: HTMLCanvasElement) => {
            const { width, height } = sigma.getDimensions();
            const ratio = window.devicePixelRatio || 1;
            if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
                canvas.width = Math.round(width * ratio);
                canvas.height = Math.round(height * ratio);
                canvas.style.width = `${width}px`;
                canvas.style.height = `${height}px`;
            }
            const context = canvas.getContext("2d")!;
            context.setTransform(ratio, 0, 0, ratio, 0, 0);
            context.clearRect(0, 0, width, height);
            return context;
        };

        function drawUnder() {
            const context = sized(underRef.current!);
            const { view } = live.current;
            const centre = sigma.graphToViewport({ x: 0, y: 0 });
            context.font = "500 9px JetBrains Mono Variable, ui-monospace, monospace";
            context.textAlign = "center";
            const [ringOuter, ringInner, ringLabel, glowColor] = ["graph-ring-outer", "graph-ring-inner", "graph-ring-label", "text-0"].map(token);
            view.layout.radii.forEach((radius, ring) => {
                if (ring === 0) return;
                const edge = sigma.graphToViewport({ x: radius, y: 0 });
                const r = Math.hypot(edge.x - centre.x, edge.y - centre.y);
                const outer = ring === view.layout.unreachableRing;
                context.beginPath();
                context.setLineDash(outer ? [2, 6] : []);
                context.strokeStyle = outer ? ringOuter! : ringInner!;
                context.lineWidth = 1;
                context.arc(centre.x, centre.y, r, 0, Math.PI * 2);
                context.stroke();
                context.fillStyle = ringLabel!;
                context.fillText((outer ? "not yet connected" : RING_NAMES[ring] ?? `${ring}th degree`).toUpperCase(), centre.x, centre.y - r - 6);
            });
            context.setLineDash([]);
            // Recency glow: soft halo behind nodes with fresh activity.
            let glows = 0;
            view.graph.forEachNode((id, attributes) => {
                if (glows > 400 || !attributes.record) return;
                const glow = recency(attributes.record);
                if (glow <= 0.05 || (live.current.matching && !live.current.matching.has(id))) return;
                const at = viewport(id);
                if (!at) return;
                glows++;
                const radius = at.r * 3 + 6;
                const gradient = context.createRadialGradient(at.x, at.y, at.r * 0.5, at.x, at.y, radius);
                gradient.addColorStop(0, alpha(glowColor!, 0.22 * glow));
                gradient.addColorStop(1, alpha(glowColor!, 0));
                context.fillStyle = gradient;
                context.fillRect(at.x - radius, at.y - radius, radius * 2, radius * 2);
            });
        }

        function drawOver(now: number): boolean {
            const context = sized(overRef.current!);
            // `now` is the animation clock; store activity times are wall-clock.
            const wall = Date.now();
            const p = live.current;
            let active = false;
            // Agent pulses: steady breathing ring while researching, one expanding ring when touched.
            for (const id of p.researching.keys()) {
                const at = viewport(id);
                if (!at) continue;
                active = !p.reducedMotion;
                const phase = p.reducedMotion ? 0.5 : (now % 1400) / 1400;
                context.beginPath();
                context.strokeStyle = alpha(COLORS.signal, 0.9 - phase * 0.6);
                context.lineWidth = 2;
                context.arc(at.x, at.y, at.r + 4 + phase * 10, 0, Math.PI * 2);
                context.stroke();
            }
            for (const [id, at] of p.touched) {
                const age = wall - at;
                if (age < 0 || age > 1800 || p.reducedMotion) continue;
                const point = viewport(id);
                if (!point) continue;
                active = true;
                const t = age / 1800;
                context.beginPath();
                context.strokeStyle = alpha(COLORS.signal, 0.8 * (1 - t));
                context.lineWidth = 1.5;
                context.arc(point.x, point.y, point.r + 3 + t * 22, 0, Math.PI * 2);
                context.stroke();
            }
            // Warm-path draw: each path traces outward from you, strongest first.
            if (!animation.current.done) {
                const elapsed = now - animation.current.start;
                let finished = true;
                p.paths.forEach((path, rank) => {
                    const points = path.map(viewport).filter((point): point is Point & { r: number } => point !== null);
                    const local = (elapsed - rank * 450) / (points.length * 260);
                    if (local < 1) finished = false;
                    if (local <= 0 || points.length < 2) return;
                    const progress = Math.min(1, local) * (points.length - 1);
                    context.save();
                    context.strokeStyle = COLORS.signal;
                    context.globalAlpha = rank === 0 ? 1 : 0.55;
                    context.lineWidth = rank === 0 ? 3 : 1.8;
                    context.shadowColor = alpha(COLORS.signal, 0.7);
                    context.shadowBlur = 14;
                    context.lineCap = "round";
                    context.beginPath();
                    context.moveTo(points[0]!.x, points[0]!.y);
                    let head = points[0]!;
                    for (let i = 1; i <= Math.ceil(progress); i++) {
                        const from = points[i - 1]!;
                        const to = points[i]!;
                        const t = Math.min(1, progress - (i - 1));
                        head = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, r: to.r };
                        context.lineTo(head.x, head.y);
                    }
                    context.stroke();
                    context.beginPath();
                    context.fillStyle = COLORS.signal;
                    context.arc(head.x, head.y, 4, 0, Math.PI * 2);
                    context.fill();
                    context.restore();
                });
                if (finished) {
                    animation.current.done = true;
                    sigma.refresh({ skipIndexation: true });
                } else active = true;
            }
            if (lasso.current && lasso.current.length > 1) {
                context.beginPath();
                context.setLineDash([4, 4]);
                context.strokeStyle = COLORS.person;
                context.fillStyle = alpha(COLORS.person, 0.06);
                context.lineWidth = 1;
                lasso.current.forEach((point, i) => (i ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
                context.closePath();
                context.fill();
                context.stroke();
                context.setLineDash([]);
            }
            return active;
        }

        const loop = (now: number) => {
            frame.current = drawOver(now) ? requestAnimationFrame(loop) : null;
        };
        kick.current = () => {
            if (frame.current === null) frame.current = requestAnimationFrame(loop);
        };

        // Lasso: hold Shift and drag. The top canvas takes the pointer only while Shift is down.
        const over = overRef.current!;
        const setLassoMode = (on: boolean) => { over.style.pointerEvents = on ? "auto" : "none"; over.style.cursor = on ? "crosshair" : ""; };
        const keydown = (event: KeyboardEvent) => { if (event.key === "Shift") setLassoMode(true); };
        const keyup = (event: KeyboardEvent) => { if (event.key === "Shift" && !lasso.current) setLassoMode(false); };
        const local = (event: PointerEvent): Point => {
            const box = over.getBoundingClientRect();
            return { x: event.clientX - box.left, y: event.clientY - box.top };
        };
        const down = (event: PointerEvent) => {
            lasso.current = [local(event)];
            over.setPointerCapture(event.pointerId);
        };
        const move = (event: PointerEvent) => {
            if (!lasso.current) return;
            lasso.current.push(local(event));
            kick.current();
        };
        const up = () => {
            const polygon = lasso.current;
            lasso.current = null;
            setLassoMode(false);
            kick.current();
            if (!polygon || polygon.length < 3) return;
            const inside: string[] = [];
            sigma.getGraph().forEachNode((id) => {
                if (id === FOUNDER_ID) return;
                if (live.current.matching && !live.current.matching.has(id)) return;
                const at = viewport(id);
                if (at && pointInPolygon(at, polygon)) inside.push(id);
            });
            live.current.onLasso(inside);
        };
        window.addEventListener("keydown", keydown);
        window.addEventListener("keyup", keyup);
        over.addEventListener("pointerdown", down);
        over.addEventListener("pointermove", move);
        over.addEventListener("pointerup", up);
        live.current.onReady?.(sigma);
        return () => {
            window.removeEventListener("keydown", keydown);
            window.removeEventListener("keyup", keyup);
            observer.disconnect();
            if (frame.current !== null) cancelAnimationFrame(frame.current);
            sigma.kill();
            sigmaRef.current = null;
        };
    }, []);

    // New records: swap the graph and glide nodes whose ring/angle changed to their new place.
    useEffect(() => {
        const sigma = sigmaRef.current;
        if (!sigma) return;
        const previous = sigma.getGraph();
        const next = props.view.graph;
        if (previous === next) return;
        const targets: Record<string, { x: number; y: number }> = {};
        next.forEachNode((id, attributes) => {
            if (!previous.hasNode(id)) return;
            const before = previous.getNodeAttributes(id) as unknown as Point;
            const after = attributes as unknown as Point;
            if (before.x === after.x && before.y === after.y) return;
            targets[id] = { x: after.x, y: after.y };
            next.mergeNodeAttributes(id, { x: before.x, y: before.y } as never);
        });
        drawn.current = next;
        sigma.setGraph(next as never);
        if (Object.keys(targets).length) animateNodes(next as never, targets, { duration: props.reducedMotion ? 0 : 700, easing: "quadraticInOut" });
    }, [props.view.graph, props.reducedMotion]);

    // Highlighted warm paths: resolve each hop to its strongest edge, then (re)start the draw.
    useEffect(() => {
        const graph = props.view.graph;
        pathEdges.current = new Set();
        pathNodes.current = new Set(props.paths.flat());
        for (const path of props.paths) {
            for (let i = 1; i < path.length; i++) {
                if (!graph.hasNode(path[i - 1]!) || !graph.hasNode(path[i]!)) continue;
                const edges = graph.edges(path[i - 1]!, path[i]!);
                const best = edges.sort((a, b) => graph.getEdgeAttribute(b, "weight") - graph.getEdgeAttribute(a, "weight"))[0];
                if (best) pathEdges.current.add(best);
            }
        }
        animation.current = { start: performance.now(), done: props.reducedMotion || props.paths.length === 0 };
        sigmaRef.current?.refresh({ skipIndexation: true });
        kick.current();
    }, [props.pathsKey, props.view.graph]);

    useEffect(() => {
        sigmaRef.current?.refresh({ skipIndexation: true });
        kick.current();
    }, [props.matching, props.until, props.selectedId, props.lassoIds, props.activityKey]);

    // Bring a newly selected node into view (from search, list or keyboard).
    useEffect(() => {
        const sigma = sigmaRef.current;
        if (!sigma || !props.selectedId) return;
        const data = sigma.getNodeDisplayData(props.selectedId);
        if (!data) return;
        const camera = sigma.getCamera();
        void camera.animate({ x: data.x, y: data.y, ratio: Math.min(camera.ratio, 0.6) }, { duration: props.reducedMotion ? 0 : 450 });
    }, [props.selectedId]);

    return (
        <div className="absolute inset-0">
            <canvas ref={underRef} className="pointer-events-none absolute inset-0" aria-hidden />
            <div ref={stageRef} className="absolute inset-0" />
            <canvas ref={overRef} className="pointer-events-none absolute inset-0" aria-hidden />
        </div>
    );
}

function hiddenAt(record: { since: number | null; createdAt: number } | null, until: number): boolean {
    return record !== null && (record.since ?? record.createdAt) > until;
}

function pointInPolygon(point: Point, polygon: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i]!;
        const b = polygon[j]!;
        if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

/** Dark hover card instead of sigma's default white box. */
function drawHover(context: CanvasRenderingContext2D, data: PartialButFor<NodeDisplayData, "x" | "y" | "size" | "label" | "color">, settings: Settings): void {
    const label = data.label ?? "";
    context.font = `500 ${settings.labelSize}px ${settings.labelFont}`;
    const width = context.measureText(label).width + 14;
    const x = data.x + data.size + 6;
    context.beginPath();
    context.arc(data.x, data.y, data.size + 3, 0, Math.PI * 2);
    context.strokeStyle = COLORS.founder;
    context.lineWidth = 1.5;
    context.stroke();
    if (!label) return;
    context.fillStyle = alpha(token("bg-2"), 0.94);
    context.strokeStyle = token("line-2");
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, data.y - 11, width, 22, 6);
    context.fill();
    context.stroke();
    context.fillStyle = COLORS.founder;
    context.fillText(label, x + 7, data.y + 4);
}
