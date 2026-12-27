import { useSyncExternalStore } from "react";
import { emptyBrowserState, type BrowserState } from "@shared/browser";

let state: BrowserState = emptyBrowserState;
const listeners = new Set<() => void>();
let started = false;

function set(next: BrowserState): void {
    state = next;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    if (!started) {
        started = true;
        window.runway.subscribe((event) => { if (event.type === "browser") set(event.state); });
        void window.runway.browserState().then((initial) => { if (initial) set(initial); });
    }
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The agent browser's state, pushed from main. The pages themselves are native views. */
export function useBrowser(): BrowserState {
    return useSyncExternalStore(subscribe, () => state, () => emptyBrowserState);
}
