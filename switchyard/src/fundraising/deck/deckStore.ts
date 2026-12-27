import { useEffect, useSyncExternalStore } from "react";
import type { DeckAction, DeckExport, DeckState, DeckSummary } from "@shared/deck";
import { runwayStore } from "../state/runwayStore";

interface DeckStoreState {
    decks: DeckSummary[] | null;
    /** The deck open in the builder; null shows the dashboard. */
    deckId: string | null;
    state: DeckState | null;
    exports: DeckExport[];
    exporting: "pdf" | "pptx" | null;
    /** Who made the latest change (founder or agent:<id>), for the agent pulse. */
    lastActor: string | null;
}

let current: DeckStoreState = { decks: null, deckId: null, state: null, exports: [], exporting: null, lastActor: null };
const listeners = new Set<() => void>();
let started = false;

function set(patch: Partial<DeckStoreState>) {
    current = { ...current, ...patch };
    for (const listener of listeners) listener();
}

async function start() {
    if (started) return;
    started = true;
    window.runway.subscribe((event) => {
        if (event.type === "deck.list") set({ decks: event.decks });
        if (event.type === "deck" && event.state.deckId === current.deckId) set({ state: event.state, lastActor: event.actor });
    });
    const [decks, exports] = await Promise.all([window.runway.deckList(), window.runway.deckExports()]);
    set({ decks, exports });
}

async function attempt<T>(work: () => Promise<T>): Promise<T | null> {
    try {
        return await work();
    } catch (error) {
        runwayStore.reportError(error);
        return null;
    }
}

export const deckStore = {
    get: () => current,
    async refreshFiles() {
        const files = await attempt(() => window.runway.deckExports());
        if (files) set({exports:files});
    },
    async open(deckId: string | null) {
        set({ deckId, state: null, lastActor: null });
        if (deckId) {
            const state = await attempt(() => window.runway.deckState(deckId));
            if (current.deckId === deckId && !current.state) set(state ? { state } : { deckId: null });
        }
    },
    async create(input: { title: string; templateId: string }) {
        const state = await attempt(() => window.runway.deckCreate(input));
        if (state) set({ deckId: state.deckId, state, lastActor: "founder" });
        return state;
    },
    async remove(deckId: string) {
        await attempt(() => window.runway.deckDelete(deckId));
        if (current.deckId === deckId) set({ deckId: null, state: null });
    },
    async act(action: DeckAction) {
        const deckId = current.deckId;
        if (!deckId) return;
        const state = await attempt(() => window.runway.deckAction(deckId, action));
        if (state && current.deckId === deckId && current.state?.head !== state.head) set({ state, lastActor: "founder" });
        return state;
    },
    async exportDeck(format: "pdf" | "pptx") {
        const deckId = current.deckId;
        if (!deckId) return null;
        set({ exporting: format });
        const file = await attempt(() => window.runway.deckExport(deckId, format));
        set({ exporting: null, exports: await window.runway.deckExports() });
        return file;
    },
    upload: (file: File) => attempt(async () => window.runway.uploadDeckAsset({ mime: file.type, data: new Uint8Array(await file.arrayBuffer()) })),
    reveal: (name: string) => attempt(() => window.runway.revealExport(name)),
    openFile: (name: string) => attempt(() => window.runway.openExport(name)),
};

export function useDeck(): DeckStoreState {
    useEffect(() => { void start(); }, []);
    return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => current);
}
