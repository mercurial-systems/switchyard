import type { Transaction } from "@libsql/client";
import { z } from "zod";
import { graphNodeSchema } from "@investors";
import type { Actor, Approval } from "@shared/domain";
import {
    INTENT_LABEL,
    channelSchema,
    intentSchema,
    mailtoUrl,
    outreachDraftSchema,
    sendPayloadSchema,
    stageAfterSend,
    viaSchema,
    STAGE_LABEL,
    type OutreachDraft,
    type SendPayload,
    type Via,
} from "@shared/pipeline";
import { audit, type DomainStore } from "../store/domain";
import { cardIn, ensureCardIn, entry, newId, putCard } from "./pipeline";

export const draftInputSchema = z.object({
    draftId: z.string().max(64).optional(),
    investorId: z.string().min(1).max(64),
    recipientId: z.string().max(64).nullable().optional(),
    recipientName: z.string().trim().min(1).max(200).optional(),
    to: z.string().trim().max(300).nullable().optional(),
    channel: channelSchema.default("email"),
    intent: intentSchema,
    subject: z.string().trim().max(300).nullable().optional(),
    body: z.string().trim().min(1).max(8000),
    sequenceStep: z.number().int().min(1).max(20).optional(),
});
export type DraftInput = z.input<typeof draftInputSchema>;

const EDITABLE = new Set<OutreachDraft["status"]>(["draft", "rejected", "failed"]);

async function draftIn(tx: Transaction, id: string): Promise<OutreachDraft | null> {
    const row = (await tx.execute({ sql: "select data from outreach_drafts where id = ?", args: [id] })).rows[0];
    return row ? outreachDraftSchema.parse(JSON.parse(String(row.data))) : null;
}

async function putDraft(tx: Transaction, draft: OutreachDraft): Promise<OutreachDraft> {
    const next = outreachDraftSchema.parse({ ...draft, updatedAt: Date.now() });
    await tx.execute({ sql: "insert into outreach_drafts (id, investor_id, approval_id, data, updated_at) values (?, ?, ?, ?, ?) on conflict(id) do update set approval_id = excluded.approval_id, data = excluded.data, updated_at = excluded.updated_at", args: [next.id, next.investorId, next.approvalId, JSON.stringify(next), next.updatedAt] });
    return next;
}

async function nodeIn(tx: Transaction, id: string) {
    const row = (await tx.execute({ sql: "select data from graph_nodes where id = ?", args: [id] })).rows[0];
    return row ? graphNodeSchema.parse(JSON.parse(String(row.data))) : null;
}

export async function listDrafts(store: DomainStore, filter: { investorId?: string; status?: OutreachDraft["status"] } = {}): Promise<OutreachDraft[]> {
    const rows = filter.investorId
        ? await store.query("select data from outreach_drafts where investor_id = ? order by updated_at desc", [filter.investorId])
        : await store.query("select data from outreach_drafts order by updated_at desc");
    return rows.rows.map((row) => outreachDraftSchema.parse(JSON.parse(String(row.data)))).filter((draft) => !filter.status || draft.status === filter.status);
}

export async function getDraft(store: DomainStore, id: string): Promise<OutreachDraft | null> {
    const row = (await store.query("select data from outreach_drafts where id = ?", [id])).rows[0];
    return row ? outreachDraftSchema.parse(JSON.parse(String(row.data))) : null;
}

/**
 * Saves a local draft (new, or an edit of one that is not waiting for or past approval). Never
 * sends. The investor gets a pipeline card (Targeted) if it has none.
 */
export async function saveDraft(store: DomainStore, raw: DraftInput, actor: Actor): Promise<OutreachDraft> {
    const input = draftInputSchema.parse(raw);
    const draft = await store.transaction(async (tx) => {
        const { card } = await ensureCardIn(tx, input.investorId, actor, "targeted");
        const previous = input.draftId ? await draftIn(tx, input.draftId) : null;
        if (input.draftId && !previous) throw new Error(`No draft ${input.draftId}.`);
        if (previous && !EDITABLE.has(previous.status)) throw new Error(`Draft ${previous.id} is ${previous.status.replace("_", " ")}; it can no longer be edited. Create a new draft instead.`);
        const recipientId = input.recipientId === undefined ? previous?.recipientId ?? null : input.recipientId;
        const recipient = recipientId ? await nodeIn(tx, recipientId) : null;
        if (recipientId && !recipient) throw new Error(`No graph entity with id ${recipientId}.`);
        const known = input.channel === "email" ? recipient?.facts.email?.value : input.channel === "linkedin" ? recipient?.facts.linkedinUrl?.value : undefined;
        const steps = (await tx.execute({ sql: "select data from outreach_drafts where investor_id = ?", args: [input.investorId] })).rows.map((row) => outreachDraftSchema.parse(JSON.parse(String(row.data))).sequenceStep);
        const now = Date.now();
        const next = await putDraft(tx, outreachDraftSchema.parse({
            id: previous?.id ?? newId(),
            investorId: input.investorId,
            recipientId,
            recipientName: input.recipientName ?? recipient?.name ?? previous?.recipientName ?? card.name,
            to: input.to === undefined ? previous?.to ?? known ?? null : input.to || null,
            channel: input.channel,
            intent: input.intent,
            subject: input.subject === undefined ? previous?.subject ?? null : input.subject || null,
            body: input.body,
            sequenceStep: input.sequenceStep ?? previous?.sequenceStep ?? (input.intent === "follow_up" ? Math.max(1, ...steps) + 1 : 1),
            status: "draft",
            via: null,
            approvalId: null,
            note: previous?.note ?? null,
            createdAt: previous?.createdAt ?? now,
            updatedAt: now,
            sentAt: null,
        }));
        if (!previous) await putCard(tx, { ...card, log: [...card.log, entry(actor, "outreach", `${INTENT_LABEL[next.intent]} drafted for ${next.recipientName} (${next.channel}, step ${next.sequenceStep})`)] });
        await audit(tx, actor, previous ? "outreach.edit" : "outreach.draft", `draft:${next.id}`, { investorId: next.investorId, recipient: next.recipientName, to: next.to, channel: next.channel, intent: next.intent, subject: next.subject, body: next.body });
        return next;
    });
    store.emit({ type: "pipeline", actor });
    return draft;
}

function defaultVia(channel: OutreachDraft["channel"]): Via {
    return channel === "email" ? "mailto" : channel === "linkedin" ? "browser" : "manual";
}

function checkPayload(payload: SendPayload): void {
    if (payload.channel === "email" && !z.email().safeParse(payload.to).success) throw new Error(`"${payload.to}" is not an email address.`);
    if (payload.via === "mailto" && payload.channel !== "email") throw new Error("Only email can open in the mail client.");
    if (payload.channel === "linkedin" && payload.via === "mailto") throw new Error("LinkedIn messages are sent in Switchyard's browser or by hand.");
}

/**
 * Asks the founder to approve one send: an ApprovalBroker request (kind "send") with the exact
 * recipient, subject and body. Returns at once with the draft pending; nothing leaves the machine.
 */
export async function requestSend(store: DomainStore, input: { draftId: string; via?: Via }, actor: Actor, sessionId: string | null): Promise<{ draft: OutreachDraft; approval: Approval }> {
    const draft = await getDraft(store, input.draftId);
    if (!draft) throw new Error(`No draft ${input.draftId}.`);
    if (!EDITABLE.has(draft.status)) throw new Error(`Draft ${draft.id} is already ${draft.status.replace("_", " ")}. Each draft is sent at most once; nothing was requested.`);
    if (!draft.to) throw new Error(`Draft ${draft.id} has no ${draft.channel === "email" ? "email address" : "recipient address"} for ${draft.recipientName}. Ask the founder for it, then save it with outreach_draft (draftId, to).`);
    const via = viaSchema.parse(input.via ?? defaultVia(draft.channel));
    const payload = sendPayloadSchema.parse({ channel: draft.channel, via, to: draft.to, subject: draft.subject, body: draft.body });
    checkPayload(payload);
    const how = via === "mailto" ? "opens in your mail client to send" : via === "browser" ? `the agent sends it in your signed-in ${draft.channel === "linkedin" ? "LinkedIn" : "webmail"} in Switchyard's browser (the Send click asks you again)` : "you send it yourself";
    const approval = await store.createApproval({
        kind: "send",
        target: `${draft.channel === "email" ? "Email" : draft.channel === "linkedin" ? "LinkedIn message" : "Message"} to ${draft.recipientName} <${draft.to}> · ${how}`,
        summary: `${INTENT_LABEL[draft.intent]} to ${draft.recipientName}${draft.subject ? `: ${draft.subject}` : ""}`,
        payload,
        riskNotes: [
            ...(draft.channel === "linkedin" ? ["LinkedIn restricts automated messaging. Switchyard sends one message at a time at your pace; never bulk messages or connection requests."] : []),
            ...(draft.intent === "intro_request" ? [`${draft.recipientName} may forward this as written.`] : []),
        ],
        sessionId,
    }, actor);
    const next = await store.transaction(async (tx) => {
        const current = await draftIn(tx, draft.id);
        if (!current || !EDITABLE.has(current.status)) throw new Error("The draft changed while requesting approval.");
        const saved = await putDraft(tx, { ...current, status: "pending_approval", via, approvalId: approval.id, note: null });
        await audit(tx, actor, "outreach.request_send", `draft:${draft.id}`, { approvalId: approval.id, payloadHash: approval.payloadHash });
        return saved;
    });
    store.emit({ type: "pipeline", actor });
    return { draft: next, approval };
}

export interface SendHost {
    /** Opens a mailto: URL in the founder's mail client. */
    openMailto(url: string): Promise<void>;
}

async function draftForApproval(store: DomainStore, approvalId: string): Promise<OutreachDraft | null> {
    const row = (await store.query("select data from outreach_drafts where approval_id = ?", [approvalId])).rows[0];
    return row ? outreachDraftSchema.parse(JSON.parse(String(row.data))) : null;
}

/** Updates the draft and logs on the card, in one transaction; advances the stage on a confirmed send. */
async function settle(store: DomainStore, draft: OutreachDraft, patch: Partial<OutreachDraft>, actor: Actor, logText: string, sent = false): Promise<OutreachDraft> {
    const next = await store.transaction(async (tx) => {
        const saved = await putDraft(tx, { ...draft, ...patch });
        const card = await cardIn(tx, draft.investorId);
        if (card) {
            const stage = sent ? stageAfterSend(card.stage, draft.intent) : card.stage;
            const log = [...card.log, entry(actor, sent ? (draft.channel === "email" ? "email" : "message") : "outreach", logText)];
            if (stage !== card.stage) log.push(entry(actor, "stage", `${STAGE_LABEL[card.stage]} → ${STAGE_LABEL[stage]} after the send`));
            await putCard(tx, { ...card, stage, log });
        }
        await audit(tx, actor, `outreach.${saved.status}`, `draft:${draft.id}`, { approvalId: draft.approvalId, via: saved.via, note: saved.note });
        return saved;
    });
    store.emit({ type: "pipeline", actor });
    return next;
}

/**
 * Runs after the founder decides a send approval. Returns the message for the agent, or null when
 * the approval is not an outreach send (or not a decision). Approved mail opens in the founder's
 * mail client with exactly the approved (possibly edited) text; browser sends go back to the agent,
 * whose final Send click is gated again.
 */
export async function onSendDecision(store: DomainStore, approval: Approval, host: SendHost): Promise<string | null> {
    if (approval.kind !== "send" || (approval.status !== "approved" && approval.status !== "rejected")) return null;
    const draft = await draftForApproval(store, approval.id);
    if (!draft || draft.status !== "pending_approval") return null;
    const note = approval.note ? ` Founder's note: ${approval.note}` : "";
    if (approval.status === "rejected") {
        await settle(store, draft, { status: "rejected", note: approval.note }, "founder", `Founder rejected the ${INTENT_LABEL[draft.intent].toLowerCase()} to ${draft.recipientName}${approval.note ? `: “${approval.note}”` : ""}`);
        return `Send ${approval.id} (draft ${draft.id}, "${approval.summary}") was REJECTED by the founder.${note} Nothing was sent. Do not send it or work around it. If the founder wants a revision, edit it with outreach_draft (draftId "${draft.id}") and request a new approval.`;
    }
    const parsed = sendPayloadSchema.safeParse(approval.payload);
    const payload = parsed.success ? parsed.data : null;
    try {
        if (!payload) throw new Error("The approved payload is not a valid message (channel, via, to, subject, body).");
        checkPayload(payload);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await store.finishApproval(approval.id, approval.payloadHash, "failed", { reason });
        await settle(store, draft, { status: "failed", note: reason }, "founder", `Send failed before leaving Switchyard: ${reason}`);
        return `Send ${approval.id} (draft ${draft.id}) was approved but Switchyard did not send it: ${reason} Fix the draft with outreach_draft and request again.`;
    }
    // The founder's edit is what gets sent; the draft now records exactly that.
    const approved: Partial<OutreachDraft> = { to: payload.to, subject: payload.subject, body: payload.body, channel: payload.channel, via: payload.via };
    const exact = `To: ${payload.to}\nSubject: ${payload.subject ?? "(none)"}\n\n${payload.body}`;
    if (payload.via === "mailto") {
        try {
            await host.openMailto(mailtoUrl(payload));
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            await store.finishApproval(approval.id, approval.payloadHash, "failed", { via: "mailto", reason });
            await settle(store, draft, { ...approved, status: "failed", note: reason }, "founder", `Could not open the mail client: ${reason}`);
            return `Send ${approval.id} was approved but Switchyard could not open the founder's mail client (${reason}). Nothing was sent.`;
        }
        await store.finishApproval(approval.id, approval.payloadHash, "succeeded", { via: "mailto", to: payload.to });
        await settle(store, draft, { ...approved, status: "opened" }, "founder", `Opened in your mail client to send to ${payload.to}`);
        return `Send ${approval.id} (draft ${draft.id}) was APPROVED.${note} Switchyard opened the founder's own mail client with exactly this message; the founder sends it from there and marks it sent in Pipeline:\n${exact}\nDo not send it again by any other means.`;
    }
    await settle(store, draft, { ...approved, status: "approved" }, "founder", `Approved to send ${payload.via === "browser" ? "in Switchyard's browser" : "by hand"}`);
    if (payload.via === "manual") return `Send ${approval.id} (draft ${draft.id}) was APPROVED.${note} The founder sends it themselves; they mark it sent in Pipeline. Final text:\n${exact}`;
    const site = payload.channel === "linkedin" ? "LinkedIn" : "their webmail (e.g. Gmail)";
    return `Send ${approval.id} (draft ${draft.id}) was APPROVED.${note} Send exactly this text, once, through the founder's own signed-in ${site} in Switchyard's built-in browser:\n${exact}\nOpen the compose screen (browser_open_tab / browser_snapshot), fill the recipient, subject and body exactly as above, then click Send — that click is itself a founder-approved submit (browser_click / browser_request_submit). If the site asks for a password, CAPTCHA or 2FA, hand off to the founder. ${payload.channel === "linkedin" ? "LinkedIn restricts automation: this one message only, at human pace; no connection requests or bulk messages. " : ""}When the submit succeeds, call outreach_record_sent with draftId "${draft.id}" and the submit's approval id.`;
}

const squash = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Records a browser send. Switchyard checks rather than trusts: the submit approval must have
 * succeeded and its approved form must contain the recipient and the approved body.
 */
export async function recordBrowserSend(store: DomainStore, input: { draftId: string; submitApprovalId: string }, actor: Actor): Promise<OutreachDraft> {
    const draft = await getDraft(store, input.draftId);
    if (!draft) throw new Error(`No draft ${input.draftId}.`);
    if (draft.status !== "approved" || draft.via !== "browser" || !draft.approvalId) throw new Error(`Draft ${draft.id} is ${draft.status.replace("_", " ")} (via ${draft.via ?? "nothing"}); only an approved browser send can be recorded.`);
    const submit = await store.getApproval(input.submitApprovalId);
    if (submit?.kind !== "submit" || submit.status !== "succeeded") throw new Error("That submit approval has not succeeded, so nothing was sent.");
    const fields = (submit.payload as { form?: { fields?: Array<{ value: unknown }> } | null }).form?.fields ?? [];
    const form = squash(fields.map((field) => (Array.isArray(field.value) ? field.value.join(" ") : String(field.value))).join(" \u0000 "));
    if (!form.includes(squash(draft.body)) || !form.includes(squash(draft.to ?? ""))) throw new Error("The submitted form does not contain the approved recipient and body, so Switchyard cannot confirm this message was sent. If the site's editor is not a form field, ask the founder to check the sent folder and mark it sent in Pipeline.");
    const send = await store.getApproval(draft.approvalId);
    if (send?.status === "approved") await store.finishApproval(send.id, send.payloadHash, "succeeded", { via: "browser", submitApprovalId: submit.id });
    return await settle(store, draft, { status: "sent", sentAt: Date.now() }, actor, `Sent to ${draft.recipientName} via ${draft.channel === "linkedin" ? "LinkedIn" : "webmail"} in Switchyard's browser`, true);
}

/** The founder confirms a message that left through their mail client or by hand. */
export async function markSent(store: DomainStore, draftId: string): Promise<OutreachDraft> {
    const draft = await getDraft(store, draftId);
    if (!draft) throw new Error(`No draft ${draftId}.`);
    if (draft.status !== "opened" && draft.status !== "approved") throw new Error("Only an approved message can be marked sent.");
    const send = draft.approvalId ? await store.getApproval(draft.approvalId) : null;
    if (send?.status === "approved") await store.finishApproval(send.id, send.payloadHash, "succeeded", { via: draft.via, confirmedBy: "founder" });
    return await settle(store, draft, { status: "sent", sentAt: Date.now() }, "founder", `Sent to ${draft.recipientName}${draft.via === "mailto" ? " from your mail client" : ""} (you confirmed)`, true);
}
