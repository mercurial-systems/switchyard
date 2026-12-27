import { DEFAULT_STRENGTH } from "./model";
import { FOUNDER_ID, type EdgeKind, type GraphData, type GraphEdge, type GraphNode, type Provenance } from "./schema";

/**
 * Deterministic synthetic graph for the renderer benchmark only. Never written to the store:
 * every record is marked `inferred` with evidence "synthetic benchmark data".
 */
export function syntheticGraph(size: number, seed = 1): GraphData {
    let state = seed >>> 0 || 1;
    const random = () => ((state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 >>> 0) / 0x1_0000_0000);
    const source: Provenance = { kind: "inferred", sourceUrl: null, retrievedAt: null, evidence: "synthetic benchmark data", confidence: 1 };
    const now = Date.UTC(2026, 10, 1);
    const nodes: GraphNode[] = [];
    const firms = Math.max(1, Math.round(size * 0.12));
    const programs = Math.max(1, Math.round(size * 0.03));
    for (let i = 0; i < size; i++) {
        const kind = i < firms ? "firm" : i < firms + programs ? "program" : "person";
        nodes.push({ id: `s${i}`, kind, name: `${kind} ${i}`, source, facts: {}, since: now - Math.floor(random() * 8 * 365 * 86_400_000), createdAt: now, updatedAt: now });
    }
    const edges: GraphEdge[] = [];
    const add = (from: string, to: string, kind: EdgeKind) => edges.push({ id: `e${edges.length}`, source: from, target: to, kind, strength: DEFAULT_STRENGTH[kind] * (0.5 + random() / 2), provenance: random() < 0.15 ? { ...source, confidence: 0.6 } : source, since: null, createdAt: now });
    for (let i = firms + programs; i < size; i++) {
        if (random() < 0.35) add(FOUNDER_ID, `s${i}`, "knows");
        if (random() < 0.4) add(`s${i}`, `s${Math.floor(random() * firms)}`, "works_at");
        add(`s${i}`, `s${firms + programs + Math.floor(random() * (size - firms - programs))}`, random() < 0.7 ? "knows" : "worked_with");
    }
    for (let i = 0; i < firms; i++) if (random() < 0.5) add(`s${i}`, `s${Math.floor(random() * firms)}`, "co_invested");
    return { nodes, edges: edges.filter((edge) => edge.source !== edge.target), deals: [], lists: [] };
}
