/**
 * Whether the window's left side is folded away. The sidebar is what the
 * reader hides, with its toggle or Command-B, but the fold belongs to the
 * window rather than to any one connection: the connection rail stands beside
 * the sidebar and goes with it, and switching machines does not bring the
 * sidebar back. One store per window, shared by every connection it shows.
 *
 * Memory only. A hidden sidebar is a posture for this sitting, not an
 * arrangement worth keeping across launches.
 */
export interface VerityHarnessSidebarVisibilitySnapshot {
    /** The sidebar, and the rail beside it, are folded away. */
    readonly hidden: boolean;
    /** The width the reader dragged the sidebar to; Settings takes it too. */
    readonly width?: number;
}

export interface VerityHarnessSidebarVisibilityStore {
    get(): VerityHarnessSidebarVisibilitySnapshot;
    subscribe(listener: () => void): () => void;
    /** Folds the left side away, or brings it back. */
    sidebarHiddenUpdate(hidden: boolean): void;
    sidebarWidthUpdate(width: number): void;
}

const SHOWN: VerityHarnessSidebarVisibilitySnapshot = { hidden: false };

export function verityHarnessSidebarVisibilityStoreCreate(): VerityHarnessSidebarVisibilityStore {
    let snapshot = SHOWN;
    const listeners = new Set<() => void>();
    return {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        sidebarHiddenUpdate(hidden) {
            if (snapshot.hidden === hidden) return;
            snapshot = { ...snapshot, hidden };
            for (const listener of listeners) listener();
        },
        sidebarWidthUpdate(width) {
            if (snapshot.width === width) return;
            snapshot = { ...snapshot, width };
            for (const listener of listeners) listener();
        },
    };
}

/** A window whose sidebar is never folded: Blueprint fixtures and the browser shell. */
export const verityHarnessSidebarVisibilityStoreNoop: VerityHarnessSidebarVisibilityStore = {
    get: () => SHOWN,
    subscribe: () => () => undefined,
    sidebarHiddenUpdate: () => undefined,
    sidebarWidthUpdate: () => undefined,
};
