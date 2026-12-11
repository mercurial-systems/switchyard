/** Request correlation only; this engine sends no Codex CLI installation or window identity. */
export function createCodexClientMetadata(options: {
    requestKind: "turn";
    sessionId: string;
    turnId: string;
}): Record<string, string> {
    const turnMetadata = {
        session_id: options.sessionId,
        thread_id: options.sessionId,
        turn_id: options.turnId,
        request_kind: options.requestKind,
    };
    return {
        turn_id: options.turnId,
        "x-codex-turn-metadata": JSON.stringify(turnMetadata),
        session_id: options.sessionId,
        thread_id: options.sessionId,
    };
}
