import type { ConversationErrorAssistance } from "workbench-state";

/** Shared by the card and its exact virtual-row text geometry. */
export function conversationErrorAssistanceText(assistance: ConversationErrorAssistance): {
    readonly label: string;
    readonly detail?: string;
    readonly disabled: boolean;
} {
    switch (assistance.status) {
        case "ready":
            return { label: "Ask Harness Coordinator", disabled: false };
        case "pending":
            return { label: "Preparing Harness Coordinator draft…", disabled: true };
        case "prepared":
            return { label: "Draft prepared in Harness Coordinator", disabled: true };
        case "failed":
            return {
                label: "Ask Harness Coordinator",
                detail: `Could not prepare the draft: ${assistance.reason}`,
                disabled: false,
            };
        case "unavailable":
            return {
                label: "Ask Harness Coordinator",
                detail: assistance.reason,
                disabled: true,
            };
    }
}
