import { z } from "zod";
import type { DomainStore } from "../../store/domain";
import type { DefineTool } from "./types";

export function registerApprovalTools(tool: DefineTool, store: DomainStore): void {
    tool(
        "approvals_request_test",
        "Ask the founder to approve a harmless local test action. Nothing leaves the machine. Returns immediately with status 'pending'; the founder's decision (and any note or edited text) arrives later as a Switchyard event message in this conversation. Do not wait or poll in a loop.",
        { summary: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(4000) },
        async ({ summary, text }, actor, sessionId) => {
            const approval = await store.createApproval({ kind: "test", target: "Switchyard (local test, no external effect)", summary, payload: { text }, sessionId }, actor);
            return { id: approval.id, status: approval.status, message: "Waiting for the founder. The outcome will arrive as a Switchyard event message." };
        },
    );
    tool("approvals_get", "Read one approval request's current status, final payload and the founder's note.", { id: z.string().min(1).max(64) }, async ({ id }) => (await store.getApproval(id)) ?? { error: "No approval with that ID." });
}
