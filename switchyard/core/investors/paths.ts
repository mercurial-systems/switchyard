import { EDGE_LABEL, bfs, type InvestorGraph } from "./model";
import { FOUNDER_ID, type GraphEdge, type Provenance } from "./schema";

export interface PathStep {
    from: string;
    to: string;
    fromLabel: string;
    toLabel: string;
    edge: GraphEdge;
    weight: number;
    /** "Jane Doe knows Alex Kim" with the evidence that supports it. */
    explanation: string;
}

export interface WarmPath {
    nodes: string[];
    steps: PathStep[];
    /** Product of step weights, 0..1. */
    strength: number;
    /** The first person the founder would ask, or null for a direct edge to the target. */
    connectorId: string | null;
    explanation: string;
}

export interface PathOptions {
    maxHops?: number;
    limit?: number;
    /** Safety valve for very dense graphs. */
    maxExpansions?: number;
}

/**
 * Ranked warm paths Founder → connector(s) → target. Exhaustive up to maxHops, pruned by each
 * node's distance to the target so a 10k-node graph stays cheap; ranked by strength, then length.
 */
export function findWarmPaths(graph: InvestorGraph, targetId: string, options: PathOptions = {}): WarmPath[] {
    let maxHops = options.maxHops ?? 4;
    const limit = options.limit ?? 5;
    let budget = options.maxExpansions ?? 200_000;
    if (!graph.hasNode(targetId) || targetId === FOUNDER_ID) return [];
    // Never route through someone the founder already knows: they would just ask that person.
    const direct = new Set(graph.neighbors(FOUNDER_ID));
    // Someone you already know needs no introduction: the direct edge is the only path.
    if (direct.has(targetId)) maxHops = 1;
    const toTarget = bfs(graph, targetId, maxHops);
    if (!toTarget.has(FOUNDER_ID)) return [];
    const found: Array<{ nodes: string[]; edges: string[]; strength: number }> = [];
    const visited = new Set<string>([FOUNDER_ID]);
    const nodes = [FOUNDER_ID];
    const edges: string[] = [];

    const walk = (node: string, strength: number) => {
        if (budget-- <= 0) return;
        if (node === targetId) {
            found.push({ nodes: [...nodes], edges: [...edges], strength });
            return;
        }
        const remaining = maxHops - edges.length;
        // Best edge per neighbour only: parallel edges (knows + worked_with) are one hop.
        const best = new Map<string, { edge: string; weight: number }>();
        graph.forEachEdge(node, (edge, attributes, source, target) => {
            const other = source === node ? target : source;
            if (visited.has(other) || attributes.weight <= 0) return;
            if (node !== FOUNDER_ID && other !== targetId && direct.has(other)) return;
            if ((toTarget.get(other) ?? Infinity) > remaining - 1) return;
            const current = best.get(other);
            if (!current || attributes.weight > current.weight) best.set(other, { edge, weight: attributes.weight });
        });
        for (const [other, { edge, weight }] of best) {
            visited.add(other);
            nodes.push(other);
            edges.push(edge);
            walk(other, strength * weight);
            edges.pop();
            nodes.pop();
            visited.delete(other);
        }
    };
    walk(FOUNDER_ID, 1);

    return found
        .sort((a, b) => b.strength - a.strength || a.nodes.length - b.nodes.length)
        .slice(0, limit)
        .map(({ nodes: path, edges: pathEdges, strength }) => describePath(graph, path, pathEdges, strength));
}

function describePath(graph: InvestorGraph, nodes: string[], edges: string[], strength: number): WarmPath {
    const label = (id: string) => graph.getNodeAttribute(id, "label");
    const steps: PathStep[] = edges.map((edgeId, index) => {
        const from = nodes[index]!;
        const to = nodes[index + 1]!;
        const { record, weight } = graph.getEdgeAttributes(edgeId);
        // Edges are stored with a direction ("A works_at Firm"); phrase them that way round.
        const [subject, object] = record.source === from ? [from, to] : [to, from];
        const who = (id: string) => (id === FOUNDER_ID ? "You" : label(id));
        const verb = subject === FOUNDER_ID && record.kind === "knows" ? "know" : EDGE_LABEL[record.kind];
        return { from, to, fromLabel: who(from), toLabel: who(to), edge: record, weight, explanation: `${who(subject)} ${verb} ${who(object)}${evidenceSuffix(record.provenance)}` };
    });
    const connectorId = nodes.length > 2 ? nodes[1]! : null;
    const via = nodes.slice(1, -1).map(label);
    const explanation = connectorId
        ? `Ask ${label(connectorId)}${via.length > 1 ? ` (via ${via.slice(1).join(" → ")})` : ""} — strength ${Math.round(strength * 100)}%. ${steps.map((s) => s.explanation).join("; ")}.`
        : `You are directly connected — strength ${Math.round(strength * 100)}%. ${steps[0]?.explanation ?? ""}.`;
    return { nodes, steps, strength, connectorId, explanation };
}

function evidenceSuffix(source: Provenance): string {
    const origin = source.kind === "import" ? "your contacts export" : source.kind === "founder" ? "you said so" : source.kind === "inferred" ? "inferred" : source.sourceUrl ? hostOf(source.sourceUrl) : "agent research";
    return source.evidence ? ` (${origin}: ${source.evidence})` : ` (${origin})`;
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}
