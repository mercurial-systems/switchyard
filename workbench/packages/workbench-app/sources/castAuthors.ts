import { useSyncExternalStore } from "react";
import { agentAuthor, type ConversationAuthor } from "workbench-state";

/**
 * The Switchyard agents that own sessions, from the host's cast service (Switchyard `GET /host/cast`): per
 * engine session, the agent's name, title and mascot frames. A session the host does not know (a personal
 * one, or a host without the service) keeps the generic agent identity. Re-read every 15 s, because switchyard
 * runs start new sessions while the page is open.
 */
type CastEntry = { name: string; title?: string; frames: { open: string; blink: string; talk: string } };

let cast: Record<string, CastEntry> = {};
let started = false;
const subscribers = new Set<() => void>();
const authors = new Map<string, ConversationAuthor>();

async function refresh(): Promise<void> {
    try {
        const response = await fetch("/host/cast");
        if (!response.ok) return;
        const body = (await response.json()) as { sessions?: Record<string, CastEntry> };
        cast = body.sessions ?? {};
        authors.clear();
        for (const notify of subscribers) notify();
    } catch {
        // No host service: the generic identity stays.
    }
}

function subscribe(notify: () => void): () => void {
    subscribers.add(notify);
    if (!started) {
        started = true;
        void refresh();
        setInterval(() => void refresh(), 15_000);
    }
    return () => subscribers.delete(notify);
}

/** The agent identity a session's transcript speaks with: the Switchyard agent and its mascot, when there is one. */
export function castAuthor(sessionId: string): ConversationAuthor {
    const entry = cast[sessionId];
    if (!entry) return agentAuthor;
    let author = authors.get(sessionId);
    if (!author) {
        author = { ...agentAuthor, displayName: entry.name, mascot: entry.frames };
        authors.set(sessionId, author);
    }
    return author;
}

export function useCastAuthor(sessionId: string): ConversationAuthor {
    return useSyncExternalStore(subscribe, () => castAuthor(sessionId));
}
