import type { SessionContext, SessionMessage } from "@/core/SessionContext.js";
import {
    glmCompactionContinuation,
    glmCompactionPrefix,
} from "../prompts/glm_compaction_instructions.js";

/** Replaces a conversation with its summary: the analysis is dropped and a continuation is added. */
export function createGlmCompactedContext(
    context: SessionContext,
    summary: string,
): {
    context: SessionContext;
    preservedMessages: readonly SessionMessage[];
} {
    const formatted = summary
        .replace(/<analysis>[\s\S]*?<\/analysis>/u, "")
        .replace(
            /<summary>([\s\S]*?)<\/summary>/u,
            (_match: string, content: string) => `Summary:\n${content.trim()}`,
        )
        .replace(/\n\n+/gu, "\n\n")
        .trim();
    return {
        preservedMessages: [],
        context: {
            instructions: context.instructions,
            messages: [
                {
                    role: "compaction",
                    content: `${glmCompactionPrefix}${formatted}\n${glmCompactionContinuation}`,
                    encryptedContent: null,
                    vendor: { type: "glm_summary" },
                },
            ],
        },
    };
}
