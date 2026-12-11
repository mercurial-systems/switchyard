import type { VerityHarnessClient } from "@verity-harness/client";
import type { VerityHarnessHealth, VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";

/** Whether one kind of Surface can be made, and for a document written, here. */
export type VerityHarnessSurfaceSupport = "checking" | "supported" | "unsupported";

/**
 * Which Surfaces a Verity Harness can make that an older one cannot, as its
 * health says: collaborative documents, calendars, system monitors, and chats.
 */
export interface VerityHarnessSurfaceSupportSnapshot {
    readonly documents: VerityHarnessSurfaceSupport;
    readonly calendars: VerityHarnessSurfaceSupport;
    readonly systemMonitors: VerityHarnessSurfaceSupport;
    readonly chats: VerityHarnessSurfaceSupport;
}

export interface VerityHarnessSurfaceSupportStore {
    get(): VerityHarnessSurfaceSupportSnapshot;
    subscribe(listener: () => void): () => void;
    [Symbol.dispose](): void;
}

export interface VerityHarnessSurfaceSupportDeps {
    readonly client: Pick<VerityHarnessClient, "getHealth">;
    readonly sync: VerityHarnessSync;
}

const CHECKING: VerityHarnessSurfaceSupportSnapshot = {
    documents: "checking",
    calendars: "checking",
    systemMonitors: "checking",
    chats: "checking",
};
const UNSUPPORTED: VerityHarnessSurfaceSupportSnapshot = {
    documents: "unsupported",
    calendars: "unsupported",
    systemMonitors: "unsupported",
    chats: "unsupported",
};
const RETRY_MS = 5_000;

const supportOf = (supported: boolean): VerityHarnessSurfaceSupport =>
    supported ? "supported" : "unsupported";

/**
 * One connection's answer to which newer Surfaces it serves, from its health
 * as the connection last heard it, and asked again whenever the connection is
 * re-established, since that is when a different daemon may be answering. The
 * health is read here only while the connection has heard none. Offering a new
 * document, a new calendar, or a new chat waits on it: an older Verity Harness can
 * show a document, but nobody can write one here, and it cannot make a
 * calendar or a chat at all.
 */
export function verityHarnessSurfaceSupportStoreCreate(
    deps: VerityHarnessSurfaceSupportDeps,
): VerityHarnessSurfaceSupportStore {
    const listeners = new Set<() => void>();
    let snapshot = CHECKING;
    let controller: AbortController | undefined;
    let pending: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const set = (next: VerityHarnessSurfaceSupportSnapshot): void => {
        if (
            next.documents === snapshot.documents &&
            next.calendars === snapshot.calendars &&
            next.systemMonitors === snapshot.systemMonitors &&
            next.chats === snapshot.chats
        )
            return;
        snapshot = next;
        for (const listener of listeners) listener();
    };

    const adopt = (health: VerityHarnessHealth): void =>
        set({
            documents: supportOf(health.capabilities?.collaborativeDocuments === true),
            calendars: supportOf(health.capabilities?.calendarSurfaces === true),
            systemMonitors: supportOf(health.capabilities?.systemMonitorSurfaces === true),
            chats: supportOf(health.capabilities?.chatSurfaces === true),
        });

    const check = (parent: AbortSignal): void => {
        pending?.abort();
        if (retry) clearTimeout(retry);
        retry = undefined;
        const known = deps.sync.health();
        if (known !== undefined) {
            pending = undefined;
            adopt(known);
            return;
        }
        const own = new AbortController();
        pending = own;
        const signal = AbortSignal.any([parent, own.signal]);
        void deps.client.getHealth({ signal }).then(
            (health) => {
                if (signal.aborted) return;
                adopt(health);
            },
            () => {
                // Not knowing is not "unsupported": an offer already made stays
                // while the connection is asked again.
                if (signal.aborted) return;
                retry = setTimeout(() => check(parent), RETRY_MS);
            },
        );
    };

    const start = (): void => {
        if (controller) return;
        const active = new AbortController();
        controller = active;
        void (async () => {
            for await (const input of deps.sync.follow({ signal: active.signal, events: [] })) {
                if (input.kind === "bootstrap" || input.kind === "reconcile") check(active.signal);
                else if (input.kind === "update" && input.update.kind === "connected")
                    check(active.signal);
            }
        })().catch(() => undefined);
    };

    const stop = (): void => {
        pending?.abort();
        pending = undefined;
        controller?.abort();
        controller = undefined;
        if (retry) clearTimeout(retry);
        retry = undefined;
    };

    return {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            start();
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) stop();
            };
        },
        [Symbol.dispose]() {
            stop();
            listeners.clear();
        },
    };
}

/** For a connection without Surfaces: never supported, and nothing to follow. */
export const verityHarnessSurfaceSupportStoreNone: VerityHarnessSurfaceSupportStore = {
    get: () => UNSUPPORTED,
    subscribe: () => () => undefined,
    [Symbol.dispose]: () => undefined,
};
