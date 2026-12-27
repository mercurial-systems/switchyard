import { fundraisingSurface } from "@fund/lib/surface";
import {
    FOUNDER_ID,
    buildGraph,
    distancesFromFounder,
    edgeWeight,
    geoMatches,
    keywords,
    ringLayout,
    scoreFit,
    type CompanyContext,
    type Deal,
    type FitScore,
    type GraphData,
    type GraphNode,
    type InvestorGraph,
    type NodeKind,
    type RingLayout,
    type Stage,
} from "@investors";
import { deadlineBadge } from "@shared/applications";

/** Graph palette, resolved from the design tokens (styles.css "Graph") so it follows the accent. */
const COLOR_TOKENS = {
    founder: "--text-0",
    firm: "--sky",
    fund: "--graph-fund",
    program: "--gold",
    person: "--text-1",
    personFar: "--graph-person-far",
    edge: "--graph-edge",
    spoke: "--graph-spoke",
    edgeStrong: "--graph-edge-strong",
    dim: "--graph-dim",
    dimEdge: "--graph-dim-edge",
    signal: "--signal",
    selectedEdge: "--graph-selected-edge",
} as const;
export const COLORS = Object.fromEntries(Object.keys(COLOR_TOKENS).map((key) => [key, ""])) as Record<keyof typeof COLOR_TOKENS, string>;

/** Re-reads the palette; cheap (one style read), so pages call it on render. */
export function refreshColors(): void {
    if (typeof document === "undefined") return;
    const style = getComputedStyle(fundraisingSurface());
    for (const [key, name] of Object.entries(COLOR_TOKENS)) COLORS[key as keyof typeof COLORS] = style.getPropertyValue(name).trim();
}
refreshColors();

export const KIND_LABEL: Record<NodeKind | "founder", string> = { founder: "You", firm: "Firm", fund: "Fund", program: "Program", person: "Person" };

export interface GraphView {
    graph: InvestorGraph;
    layout: RingLayout;
    distance: Map<string, number>;
    fit: Map<string, FitScore>;
    dealsByInvestor: Map<string, Deal[]>;
    timeRange: [number, number];
}

/** Rebuilds the model, layout and visual encoding from the store's records. ~50 ms at 10k nodes. */
export function buildView(data: Pick<GraphData, "nodes" | "edges" | "deals">, company: CompanyContext, founderLabel: string): GraphView {
    const graph = buildGraph(data, founderLabel);
    const layout = ringLayout(graph);
    const distance = distancesFromFounder(graph);
    const dealsByInvestor = new Map<string, Deal[]>();
    for (const deal of data.deals) for (const id of deal.investorIds) dealsByInvestor.set(id, [...(dealsByInvestor.get(id) ?? []), deal]);
    const fit = new Map<string, FitScore>();
    let min = Date.now();
    for (const node of data.nodes) {
        if (node.kind === "firm" || node.kind === "fund") fit.set(node.id, scoreFit(node, dealsByInvestor.get(node.id) ?? [], company));
        min = Math.min(min, node.since ?? node.createdAt);
    }
    // Dense graphs get smaller marks so rings stay legible; the founder and investors stay prominent.
    const scale = Math.max(0.3, Math.min(1, Math.sqrt(600 / graph.order)));
    graph.forEachNode((id, attributes) => {
        const position = layout.positions.get(id)!;
        const record = attributes.record;
        const score = fit.get(id)?.score;
        const size = id === FOUNDER_ID ? 13
            : record?.kind === "firm" || record?.kind === "fund" ? (4 + ((score ?? 25) / 100) * 9) * Math.max(scale, 0.6)
            : record?.kind === "program" ? 6 * Math.max(scale, 0.6)
            : (2 + Math.min(4, Math.log2(1 + graph.degree(id)))) * scale;
        const color = id === FOUNDER_ID ? COLORS.founder : record?.kind === "person" ? (position.ring <= 1 ? COLORS.person : COLORS.personFar) : COLORS[record!.kind];
        // Program nodes carry their sourced deadline in the label ("YC · closes in 9 days").
        const badge = record?.kind === "program" ? deadlineBadge(record.facts.deadline?.value) : null;
        graph.mergeNodeAttributes(id, { x: position.x, y: -position.y, size, color, type: "circle", zIndex: record?.kind === "person" ? 0 : 1, ...(badge ? { label: `${record!.name} · ${badge.label}` } : {}) } as never);
    });
    graph.forEachEdge((id, attributes) => {
        const { record } = attributes;
        const inferred = record.provenance.kind === "inferred";
        // Your own first-degree edges all say "you know them"; keep them a faint spoke so the rest reads.
        const spoke = record.source === FOUNDER_ID || record.target === FOUNDER_ID;
        graph.mergeEdgeAttributes(id, { size: spoke ? 0.5 : 0.4 + record.strength * 2.2, color: spoke ? COLORS.spoke : edgeWeight(record) > 0.6 ? COLORS.edgeStrong : COLORS.edge, type: inferred ? "dashed" : "line", zIndex: spoke ? -2 : 0 } as never);
    });
    return { graph, layout, distance, fit, dealsByInvestor, timeRange: [min, Date.now()] };
}

export type CheckBucket = "" | "lt250k" | "250k-1m" | "1m-5m" | "5m+";

export interface Filters {
    query: string;
    kinds: NodeKind[];
    stage: Stage | "";
    check: CheckBucket;
    sector: string;
    geography: string;
    minFit: number;
    warmOnly: boolean;
    maxHops: number | null;
}

export const NO_FILTERS: Filters = { query: "", kinds: [], stage: "", check: "", sector: "", geography: "", minFit: 0, warmOnly: false, maxHops: null };

export const LENSES: Array<{ id: string; label: string; hint: string; filters: Filters }> = [
    { id: "all", label: "Everything", hint: "Your whole graph", filters: NO_FILTERS },
    { id: "warm", label: "Warm & fit", hint: "Investors scoring 60+ that you can reach through someone", filters: { ...NO_FILTERS, kinds: ["firm", "fund"], minFit: 60, warmOnly: true } },
    { id: "fit", label: "Best fit", hint: "Investors scoring 75+", filters: { ...NO_FILTERS, kinds: ["firm", "fund"], minFit: 75 } },
    { id: "network", label: "My network", hint: "People you know directly", filters: { ...NO_FILTERS, kinds: ["person"], maxHops: 1 } },
    { id: "programs", label: "Programs", hint: "Accelerators, grants and fellowships", filters: { ...NO_FILTERS, kinds: ["program"] } },
];

const BUCKETS: Record<Exclude<CheckBucket, "">, [number, number]> = { lt250k: [0, 250_000], "250k-1m": [250_000, 1_000_000], "1m-5m": [1_000_000, 5_000_000], "5m+": [5_000_000, Infinity] };

export function isFiltering(filters: Filters): boolean {
    return JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
}

/** Whether a record passes the filters. Investor-only criteria exclude nodes that lack them. */
export function matches(node: GraphNode, view: GraphView, filters: Filters): boolean {
    const f = node.facts;
    if (filters.kinds.length && !filters.kinds.includes(node.kind)) return false;
    if (filters.query) {
        const words = keywords(filters.query);
        const haystack = `${node.name} ${f.bio?.value ?? ""} ${Object.values(node.importRows??{}).map(row=>row.username).join(" ")} ${f.company?.value ?? ""} ${f.title?.value ?? ""} ${f.thesis?.value ?? ""} ${(f.sectors?.value ?? []).join(" ")}`.toLowerCase();
        if (![...words].every((word) => haystack.includes(word)) && !node.name.toLowerCase().includes(filters.query.toLowerCase())) return false;
    }
    if (filters.stage && !(f.stages?.value ?? []).includes(filters.stage)) return false;
    if (filters.check) {
        const [lo, hi] = BUCKETS[filters.check];
        const min = f.checkMinUsd?.value ?? f.checkMaxUsd?.value;
        const max = f.checkMaxUsd?.value ?? f.checkMinUsd?.value;
        if (min === undefined || max === undefined || max < lo || min > hi) return false;
    }
    if (filters.sector && ![...keywords(filters.sector)].some((word) => keywords(...(f.sectors?.value ?? []), f.thesis?.value).has(word))) return false;
    if (filters.geography && !(f.geographies?.value ?? []).some((region) => geoMatches(region, filters.geography)) && !(f.location?.value ?? "").toLowerCase().includes(filters.geography.toLowerCase())) return false;
    if (filters.minFit > 0 && (view.fit.get(node.id)?.score ?? -1) < filters.minFit) return false;
    const hops = view.distance.get(node.id);
    if (filters.warmOnly && (hops === undefined || hops < 1 || hops > 4)) return false;
    if (filters.maxHops !== null && (hops === undefined || hops > filters.maxHops)) return false;
    return true;
}

/** 0..1 glow: a fresh connection (people, 90 days) or freshly researched facts (everything else, 14 days). */
export function recency(node: GraphNode, now = Date.now()): number {
    if (node.kind === "person") return node.since ? Math.max(0, 1 - (now - node.since) / (90 * 86_400_000)) : 0;
    return Math.max(0, 1 - (now - node.updatedAt) / (14 * 86_400_000));
}
