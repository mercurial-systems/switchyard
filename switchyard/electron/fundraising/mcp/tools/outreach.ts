import { z } from "zod";
import { channelSchema, draftStatusSchema, intentSchema, viaSchema } from "@shared/pipeline";
import type { DomainStore } from "../../store/domain";
import { listDrafts, recordBrowserSend, requestSend, saveDraft } from "../../pipeline/outreach";
import type { DefineTool } from "./types";

const id = z.string().min(1).max(64);

export function registerOutreachTools(tool: DefineTool, store: DomainStore): void {
    tool(
        "outreach_draft",
        "Save an outreach draft locally (never sends): an intro request to a connector, a cold email or a follow-up about one investor. Pass draftId to revise an existing draft (only drafts not yet approved). The investor gets a pipeline card if it has none. recipientId is the graph person it goes to (the connector for an intro request); their email or LinkedIn URL is filled in when the graph knows it, else pass `to` only if the founder gave it. Use only the founder's real facts; no invented traction.",
        {
            draftId: id.optional(),
            investorId: id.describe("The investor (firm, fund or person) this outreach is about: its graph id."),
            recipientId: id.optional().describe("Graph id of the person receiving it. Omit for the investor itself when it has no person node."),
            recipientName: z.string().trim().min(1).max(200).optional(),
            to: z.string().trim().max(300).optional().describe("Email address (email) or profile URL (LinkedIn) the founder gave or the graph records."),
            channel: channelSchema.default("email"),
            intent: intentSchema,
            subject: z.string().trim().max(300).optional(),
            body: z.string().trim().min(1).max(8000),
            sequenceStep: z.number().int().min(1).max(20).optional().describe("1 = first message; follow-ups default to the next step."),
        },
        async (input, actor) => await saveDraft(store, input, actor),
    );
    tool(
        "outreach_list",
        "List outreach drafts and their status (draft, pending_approval, approved, opened in mail client, sent, rejected with the founder's note, failed), optionally for one investor or status.",
        { investorId: id.optional(), status: draftStatusSchema.optional() },
        async (filter) => await listDrafts(store, filter),
    );
    tool(
        "outreach_request_send",
        "Ask the founder to approve sending ONE draft. Never sends: creates an approval (kind send) with the exact recipient, subject and body and returns pending at once; the outcome arrives later as a <runway-event>. Email opens in the founder's own mail client after approval (via mailto, default); via browser means you then send the approved text through the founder's signed-in site in Switchyard's browser (LinkedIn defaults to this). One request per draft; there is no batch send. Do not wait or poll.",
        { draftId: id, via: viaSchema.optional() },
        async ({ draftId, via }, actor, sessionId) => {
            const { draft, approval } = await requestSend(store, { draftId, via }, actor, sessionId);
            return { draftId: draft.id, approvalId: approval.id, status: approval.status, message: "Waiting for the founder. The outcome will arrive as a Switchyard event message." };
        },
    );
    tool(
        "outreach_record_sent",
        "After an approved browser send: record it once the Send click's submit approval succeeded. Switchyard checks the submitted form contains the approved recipient and body, logs it on the pipeline card and moves the stage forward.",
        { draftId: id, submitApprovalId: id },
        async (input, actor) => await recordBrowserSend(store, input, actor),
    );
}
