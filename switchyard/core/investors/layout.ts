import { distancesFromFounder, nameKey, type InvestorGraph } from "./model";
import { FOUNDER_ID } from "./schema";

export interface Position {
    x: number;
    y: number;
    /** Hop distance from the founder; `unreachable` nodes sit on the outermost ring. */
    ring: number;
}

export interface RingLayout {
    positions: Map<string, Position>;
    /** Ring radii in layout units, index = ring number (0 = founder). */
    radii: number[];
    unreachableRing: number;
}

const RING = 100;

/**
 * Deterministic radial layout: founder at the centre, one ring per hop. Ring-1 contacts are
 * grouped by employer so colleagues sit together; outer rings inherit their parents' angle so a
 * firm sits behind the people who know it. Same input → same picture (no random seeds).
 */
export function ringLayout(graph: InvestorGraph): RingLayout {
    const distance = distancesFromFounder(graph);
    const maxRing = Math.max(1, ...distance.values());
    const unreachableRing = maxRing + 1;
    const rings: string[][] = Array.from({ length: unreachableRing + 1 }, () => []);
    graph.forEachNode((node) => rings[distance.get(node) ?? unreachableRing]!.push(node));

    const angle = new Map<string, number>([[FOUNDER_ID, 0]]);
    const positions = new Map<string, Position>([[FOUNDER_ID, { x: 0, y: 0, ring: 0 }]]);
    const radii = rings.map((_, ring) => ring * RING);

    for (let ring = 1; ring < rings.length; ring++) {
        const members = rings[ring]!;
        const preferred = new Map<string, number>();
        for (const node of members) {
            if (ring === 1 || ring === unreachableRing) {
                preferred.set(node, hashAngle(groupKey(graph, node)) + hashUnit(node) * 0.02);
                continue;
            }
            // Circular mean of the parents' angles (neighbours one ring in).
            let sx = 0;
            let sy = 0;
            graph.forEachNeighbor(node, (neighbor) => {
                if (distance.get(neighbor) !== ring - 1) return;
                const a = angle.get(neighbor) ?? 0;
                sx += Math.cos(a);
                sy += Math.sin(a);
            });
            preferred.set(node, Math.atan2(sy, sx) + (hashUnit(node) - 0.5) * 0.05);
        }
        const sorted = [...members].sort((a, b) => preferred.get(a)! - preferred.get(b)! || (a < b ? -1 : 1));
        const n = sorted.length;
        // Crowded rings get a radial band instead of a single circle.
        const capacity = (2 * Math.PI * radii[ring]!) / 3;
        const band = n > capacity ? Math.min(RING * 0.8, RING * 0.8 * Math.sqrt(n / capacity - 1)) : 0;
        const offset = n ? preferred.get(sorted[0]!)! : 0;
        sorted.forEach((node, index) => {
            const even = offset + (index / Math.max(n, 1)) * 2 * Math.PI;
            const a = n < 12 ? preferred.get(node)! : blendAngle(preferred.get(node)!, even, 0.65);
            const r = radii[ring]! + (band ? (hashUnit(`${node}:r`) - 0.5) * band : 0);
            angle.set(node, a);
            positions.set(node, { x: Math.cos(a) * r, y: Math.sin(a) * r, ring });
        });
    }
    return { positions, radii, unreachableRing };
}

function groupKey(graph: InvestorGraph, node: string): string {
    const record = graph.getNodeAttribute(node, "record");
    const company = record?.facts.company?.value;
    return company ? `co:${nameKey(company)}` : `${record?.kind ?? "x"}:${node}`;
}

function blendAngle(a: number, b: number, t: number): number {
    return Math.atan2((1 - t) * Math.sin(a) + t * Math.sin(b), (1 - t) * Math.cos(a) + t * Math.cos(b));
}

/** FNV-1a → [0, 1). */
export function hashUnit(value: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0) / 0x1_0000_0000;
}

function hashAngle(value: string): number {
    return hashUnit(value) * 2 * Math.PI;
}
