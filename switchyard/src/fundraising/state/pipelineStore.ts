import { useSyncExternalStore } from "react";
import type { PipelineSnapshot } from "@shared/pipeline";

export interface PipelineState extends PipelineSnapshot {
    loaded: boolean;
    error: string | null;
}

/** Cards and drafts from main; every committed change replaces the snapshot (small: one card per investor). */
class PipelineStore {
    private state: PipelineState = { loaded: false, error: null, cards: [], drafts: [] };
    private readonly listeners = new Set<() => void>();
    private unsubscribe: (() => void) | undefined;

    readonly get = (): PipelineState => this.state;
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    load(): void {
        this.unsubscribe ??= window.runway.subscribe((event) => {
            if (event.type === "pipeline") this.set({ ...event.snapshot, loaded: true, error: null });
        });
        void window.runway.pipeline.snapshot().then((snapshot) => this.set({ ...snapshot, loaded: true, error: null }), (error: unknown) => this.fail(error));
    }

    /** Runs a founder action; errors show on the page instead of throwing into React. */
    async run<T>(work: () => Promise<T>): Promise<T | null> {
        try {
            const result = await work();
            if (this.state.error) this.set({ error: null });
            return result;
        } catch (error) {
            this.fail(error);
            return null;
        }
    }

    fail(error: unknown): void {
        this.set({ error: (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") });
    }

    private set(patch: Partial<PipelineState>): void {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
    }
}

export const pipelineStore = new PipelineStore();

export function usePipeline(): PipelineState {
    return useSyncExternalStore(pipelineStore.subscribe, pipelineStore.get);
}
