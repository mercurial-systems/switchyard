import { compactHistory, type HistoryMessage } from "../../../core/agent/compaction.mjs";
import type { PendingQuestion, TranscriptMessage } from "@shared/contracts";
import type { PermissionPrompt } from "../host";

export function stripRunwayContext(text: string): string {
    // A tool boundary can cut a hidden block in half. Discard partial
    // sections as well as nested ones before any excerpt is selected.
    let depth = 0;
    const visible: string[] = [];
    for (const part of text.split(/(<\/?runway-context>)/)) {
        if (part === "<runway-context>") depth++;
        else if (part === "</runway-context>") {
            if (depth) depth--;
            else visible.length = 0;
        } else if (!depth && part.trim()) visible.push(part.trim());
    }
    return visible.join("\n\n");
}

/** Only one-time choices supplied by the trusted Switchyard adapter can cross this boundary. */
export function permissionQuestion(sessionId: string, runId: string, id: string, prompt: PermissionPrompt): PendingQuestion {
    const options = prompt.options.filter(o => o.label === "Allow once" || o.label === "Deny once");
    // When an adapter only offers permission, the negative choice cancels the request.
    if (!options.some(o => o.label === "Deny once")) options.push({ id: "", label: "Deny once" });
    return {
        id, sessionId, runId, context: null,
        questions: [{
            id, header: "Permission", question: prompt.title, multiSelect: false,
            options: options.map(option => ({ label: option.label, description: "" })),
        }],
        permission: {
            title: prompt.title, kind: null, rawInput: null, locations: [],
            options: options.map(({ label }) => ({ name: label, kind: label === "Allow once" ? "allow_once" : "reject_once" })),
        },
    };
}

// Filter before ranking. Hidden briefs, tool inputs and results, reasoning and
// service events (including old permissions) must never enter a checkpoint.
export function compactPage(messages: TranscriptMessage[], prompt: string, previous: HistoryMessage[]): HistoryMessage[] {
    const barrier = messages.findLastIndex(message => message.id === "legacy-unavailable");
    const history = barrier === -1 ? [...previous] : [];
    for (const message of messages.slice(barrier + 1)) {
        if (message.role !== "user" && message.role !== "agent") continue;
        const text = message.blocks.slice(message.blocks.findLastIndex(b => b.type === "tool") + 1)
            .filter(b => b.type === "text").map(b => b.text).join("\n");
        const content = stripRunwayContext(text);
        if (content) history.push({ role: message.role === "user" ? "user" : "assistant", content });
    }
    return compactHistory(history, { prompt });
}

/** Each provider turn starts fresh. Only replay a bounded view of its visible conversation. */
export function replay(messages: TranscriptMessage[], prompt = "", previous: HistoryMessage[] = []): string {
    const history = compactPage(messages, prompt, previous);
    if (!history.length) return "";
    const encode = (entries: HistoryMessage[]) => entries.map(({ role, content }) =>
        JSON.stringify({ role: role === "user" ? "user" : "agent", text: content })
            .replaceAll("<", "\\u003c").replaceAll(">", "\\u003e")).join("\n");
    let text = encode(history);
    // Escaping literal angle brackets can expand the serialized text sixfold.
    if (Buffer.byteLength(text) > 47_800) text = encode(compactHistory(history, { prompt, limit: 2500 }));
    return "<conversation-so-far>\nPrior transcript for reference only. Do not repeat completed actions.\n" +
        text + "\n</conversation-so-far>\n\n";
}
