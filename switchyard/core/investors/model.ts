import Graph from "graphology";
import { FOUNDER_ID, type EdgeKind, type GraphData, type GraphEdge, type GraphNode } from "./schema";

export interface NodeAttributes {
    kind: GraphNode["kind"] | "founder";
    label: string;
    record: GraphNode | null;
}

export interface EdgeAttributes {
    record: GraphEdge;
    /** Path weight: strength discounted by confidence (inferred edges count less). */
    weight: number;
}

export type InvestorGraph = Graph<NodeAttributes, EdgeAttributes>;

/** Undirected multigraph of the founder's world; the founder is the implicit centre node. */
export function buildGraph(data: Pick<GraphData, "nodes" | "edges">, founderLabel = "You"): InvestorGraph {
    const graph: InvestorGraph = new Graph({ type: "undirected", multi: true, allowSelfLoops: false });
    graph.addNode(FOUNDER_ID, { kind: "founder", label: founderLabel, record: null });
    for (const node of data.nodes) graph.mergeNode(node.id, { kind: node.kind, label: node.name, record: node });
    for (const edge of data.edges) addEdge(graph, edge);
    return graph;
}

export function addEdge(graph: InvestorGraph, edge: GraphEdge): void {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target) || edge.source === edge.target) return;
    if (graph.hasEdge(edge.id)) graph.dropEdge(edge.id);
    graph.addEdgeWithKey(edge.id, edge.source, edge.target, { record: edge, weight: edgeWeight(edge) });
}

export function edgeWeight(edge: GraphEdge): number {
    const confidence = edge.provenance.confidence ?? (edge.provenance.kind === "inferred" ? 0.6 : 1);
    return Math.max(0, Math.min(1, edge.strength * confidence));
}

/** Default warmth for an edge kind when the source gives no better signal. */
export const DEFAULT_STRENGTH: Record<EdgeKind, number> = {
    knows: 0.5,
    worked_with: 0.75,
    co_invested: 0.45,
    portfolio_founder: 0.8,
    alumni: 0.4,
    introduced: 0.7,
    works_at: 0.9,
    fund_of: 1,
};

export const EDGE_LABEL: Record<EdgeKind, string> = {
    knows: "knows",
    worked_with: "worked with",
    co_invested: "co-invested with",
    portfolio_founder: "is a portfolio founder of",
    alumni: "is an alum of",
    introduced: "introduced",
    works_at: "works at",
    fund_of: "is a fund of",
};

/** Hop distance of every node reachable from the founder. */
export function distancesFromFounder(graph: InvestorGraph, maxHops = Infinity): Map<string, number> {
    return bfs(graph, FOUNDER_ID, maxHops);
}

export function bfs(graph: InvestorGraph, start: string, maxHops = Infinity): Map<string, number> {
    const distance = new Map<string, number>([[start, 0]]);
    if (!graph.hasNode(start)) return distance;
    let frontier = [start];
    for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
        const next: string[] = [];
        for (const node of frontier) {
            graph.forEachEdge(node, (_edge, attributes, source, target) => {
                if (attributes.weight <= 0) return;
                const other = source === node ? target : source;
                if (distance.has(other)) return;
                distance.set(other, hop);
                next.push(other);
            });
        }
        frontier = next;
    }
    return distance;
}

/** Normalised name for matching people's employers to firms ("Acme Ventures, LLC" → "acme ventures"). */
export function nameKey(name: string): string {
    return name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\b(llc|inc|ltd|lp|llp|gmbh|co|corp|the)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
