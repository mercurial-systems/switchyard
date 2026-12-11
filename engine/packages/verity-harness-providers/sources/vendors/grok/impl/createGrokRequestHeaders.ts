import { randomUUID } from "node:crypto";

/** This engine's own identity: never the Grok CLI's grok-shell user agent or client headers. */
export const GROK_PROVIDER_USER_AGENT = "verity-engine";

export function createGrokRequestHeaders(options: {
    baseUrl: string;
    model: string;
    sessionId?: string;
    turnIndex?: number;
    userAgent?: string;
}): Record<string, string> {
    const sessionId = options.sessionId ?? randomUUID();
    return {
        accept: "text/event-stream",
        "user-agent": options.userAgent?.trim() || GROK_PROVIDER_USER_AGENT,
        "x-grok-conv-id": sessionId,
        "x-grok-model-override": options.model,
        "x-grok-req-id": randomUUID(),
        "x-grok-session-id": sessionId,
        ...(options.turnIndex === undefined
            ? {}
            : { "x-grok-turn-idx": String(options.turnIndex) }),
    };
}
