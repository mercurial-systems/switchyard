/**
 * The preload contract: what the Switchyard exposes to this renderer as
 * `window.verityHarnessHost` (contextBridge.exposeInMainWorld). It is the renderer's only
 * door to its host. The engine is reached separately, over same-origin `fetch` to
 * `/v0/*`, which the host forwards to the engine socket with the bearer token; the
 * renderer never holds that token. See EMBED.md.
 */
export interface VerityHarnessHostApi {
    /** Contract version; this renderer speaks 1. */
    readonly version: 1;
    /** The person signed in to the Switchyard on this Mac. */
    readonly currentUser: { readonly id: string; readonly name: string };
    /** The Switchyard look. v1 has one theme. */
    readonly theme: "dark";
    /**
     * Ask the Switchyard to show the Agent profile of the Switchyard agent that owns this session.
     * The argument is the engine agent id (the session id); the Switchyard maps it to its agent
     * through its own run record, since the binding is not part of the id.
     */
    openAgent(sessionId: string): void;
    /** Tell the Switchyard something in a session wants a person's attention. */
    notify(event: VerityHarnessHostNotice): void;
}

export interface VerityHarnessHostNotice {
    /** `finished`: a turn ended. `question`: a session is waiting on an answer or approval. */
    readonly kind: "finished" | "question";
    /** The engine agent id, which is the session id. */
    readonly sessionId: string;
    /** The session's title, when the renderer knows it. */
    readonly title?: string;
}

/**
 * The host's API, or a stand-in for a plain browser (development, the render check).
 * The stand-in logs instead of acting, so nothing pretends to reach a Switchyard that is not there.
 */
export function verityHarnessHost(): VerityHarnessHostApi {
    const host = window.verityHarnessHost;
    if (host?.version === 1) return host;
    return {
        version: 1,
        currentUser: { id: "local", name: "You" },
        theme: "dark",
        openAgent: (agentId) => console.info("[harness] openAgent", agentId),
        notify: (event) => console.info("[harness] notify", event),
    };
}
