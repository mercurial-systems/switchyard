import type { VerityHarnessChatSnapshot, VerityHarnessChatStore } from "./verityHarnessChatStore.js";
import type { VerityHarnessChatHandle } from "./verityHarnessClient.js";

/** One chat read beside another: loading until its transcript store arrives. */
export type VerityHarnessPanelChatSnapshot =
    | { readonly type: "loading" }
    | { readonly type: "ready"; readonly chat: VerityHarnessChatSnapshot }
    | { readonly type: "error"; readonly message: string };

/**
 * A chat shown in a panel tab rather than as the open conversation. It only
 * reads: the reader writes to a chat by opening it.
 */
export interface VerityHarnessPanelChatStore {
    get(): VerityHarnessPanelChatSnapshot;
    subscribe(listener: () => void): () => void;
    /** Opens or closes one finished turn's intermediate steps. */
    turnTraceToggle(turnId: string): void;
}

/** The panel owns a chat tab's store for as long as the tab is open. */
export interface VerityHarnessPanelChatHandle extends VerityHarnessPanelChatStore, Disposable {}

const LOADING: VerityHarnessPanelChatSnapshot = { type: "loading" };

/**
 * Acquires one chat's shared transcript store and follows it until disposed.
 * The acquisition is the client's reference-counted one, so a chat that is
 * also open elsewhere is read from the same store, and a handle that arrives
 * after the tab has closed is released at once.
 */
export function verityHarnessPanelChatOpen(
    acquire: () => Promise<VerityHarnessChatHandle>,
): VerityHarnessPanelChatHandle {
    const listeners = new Set<() => void>();
    let snapshot: VerityHarnessPanelChatSnapshot = LOADING;
    let store: VerityHarnessChatStore | undefined;
    let release: (() => void) | undefined;
    let disposed = false;
    const notify = () => {
        for (const listener of listeners) listener();
    };
    void acquire().then(
        (handle) => {
            if (disposed) {
                handle[Symbol.dispose]();
                return;
            }
            store = handle.store;
            const follow = () => {
                const chat = handle.store.get();
                if (snapshot.type === "ready" && snapshot.chat === chat) return;
                snapshot = { type: "ready", chat };
                notify();
            };
            const unsubscribe = handle.store.subscribe(follow);
            release = () => {
                unsubscribe();
                handle[Symbol.dispose]();
            };
            follow();
        },
        (error: unknown) => {
            if (disposed) return;
            snapshot = {
                type: "error",
                message: error instanceof Error ? error.message : "This chat could not be opened.",
            };
            notify();
        },
    );
    return {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        turnTraceToggle(turnId) {
            store?.turnTraceToggle(turnId);
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            release?.();
            release = undefined;
            store = undefined;
            listeners.clear();
        },
    };
}
