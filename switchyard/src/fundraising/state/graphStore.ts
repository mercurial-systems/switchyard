import { useSyncExternalStore } from "react";
import type { Deal, GraphData, GraphEdge, GraphNode, TargetList } from "@investors";
import type { GraphChange } from "@shared/graph";

export interface GraphState {
    loaded: boolean;
    error: string | null;
    /** Bumped on every committed change; derived views recompute from it. */
    version: number;
    nodes: Map<string, GraphNode>;
    edges: Map<string, GraphEdge>;
    deals: Map<string, Deal>;
    lists: Map<string, TargetList>;
    /** Node id → when the agent started researching it (pulse until done or 3 min). */
    researching: Map<string, number>;
    /** Node id → last time an agent touched it (short pulse). */
    touched: Map<string, number>;
    /** Latest warm-path request from an agent, animated by the canvas. */
    paths: { targetId: string; paths: string[][]; at: number } | null;
}

const RESEARCH_TIMEOUT = 180_000;

/**
 * The graph is too large for per-node React state: records live in Maps mutated in place, and
 * `version` tells subscribers something changed. Sigma reads the Maps directly.
 */
class GraphStore {
    private state: GraphState = { loaded: false, error: null, version: 0, nodes: new Map(), edges: new Map(), deals: new Map(), lists: new Map(), researching: new Map(), touched: new Map(), paths: null };
    private readonly listeners = new Set<() => void>();
    private unsubscribe: (() => void) | undefined;
    private loading: Promise<void> | undefined;

    readonly get = (): GraphState => this.state;
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    load(): Promise<void> {
        this.unsubscribe ??= window.runway.subscribe((event) => {
            if (event.type === "graph") this.apply(event.change, event.actor);
        });
        this.loading ??= window.runway.graph.snapshot().then(
            (data) => this.replace(data),
            (error: unknown) => this.set({ error: error instanceof Error ? error.message : String(error) }),
        );
        return this.loading;
    }

    async reload(): Promise<void> {
        this.loading = undefined;
        await this.load();
    }

    private replace(data: GraphData): void {
        this.state.nodes = new Map(data.nodes.map((node) => [node.id, node]));
        this.state.edges = new Map(data.edges.map((edge) => [edge.id, edge]));
        this.state.deals = new Map(data.deals.map((deal) => [deal.id, deal]));
        this.state.lists = new Map(data.lists.map((list) => [list.id, list]));
        this.set({ loaded: true, error: null, version: this.state.version + 1 });
    }

    private apply(change: GraphChange, actor: string | null): void {
        const now = Date.now();
        const agent = actor?.startsWith("agent:") ?? false;
        for (const node of change.nodes ?? []) {
            this.state.nodes.set(node.id, node);
            if (agent) this.state.touched.set(node.id, now);
        }
        for (const edge of change.edges ?? []) this.state.edges.set(edge.id, edge);
        for (const deal of change.deals ?? []) this.state.deals.set(deal.id, deal);
        for (const list of change.lists ?? []) this.state.lists.set(list.id, list);
        const activity = change.activity;
        if (activity?.kind === "research") {
            for (const id of activity.ids) {
                if (activity.state === "start") this.state.researching.set(id, now);
                else {
                    this.state.researching.delete(id);
                    this.state.touched.set(id, now);
                }
            }
        }
        if (activity?.kind === "paths") this.state.paths = { targetId: activity.targetId, paths: activity.paths, at: now };
        for (const [id, at] of this.state.researching) if (now - at > RESEARCH_TIMEOUT) this.state.researching.delete(id);
        const structural = Boolean(change.nodes?.length || change.edges?.length || change.deals?.length || change.lists?.length);
        this.set({ version: structural ? this.state.version + 1 : this.state.version });
    }

    private set(patch: Partial<GraphState>): void {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
    }
}

export const graphStore = new GraphStore();

export function useGraph(): GraphState {
    return useSyncExternalStore(graphStore.subscribe, graphStore.get);
}
