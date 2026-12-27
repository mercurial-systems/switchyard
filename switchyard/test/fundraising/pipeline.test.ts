import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startRunwayMcp, type RunwayMcpEndpoint } from "../../electron/fundraising/mcp/server";
import { DomainStore, payloadHash } from "../../electron/fundraising/store/domain";
import { GraphDomain } from "../../electron/fundraising/store/graph";
import { addCard, getCard, logInteraction, moveCard, pipelineSnapshot, updateCard } from "../../electron/fundraising/pipeline/pipeline";
import { getDraft, markSent, onSendDecision, recordBrowserSend, requestSend, saveDraft } from "../../electron/fundraising/pipeline/outreach";
import { followUpDue, isOverdue, mailtoUrl, stageAfterSend, type PipelineCard } from "@shared/pipeline";
import type { DomainEvent } from "@shared/domain";

const dir = mkdtempSync(join(tmpdir(), "runway-pipeline-"));
let store: DomainStore;
let endpoint: RunwayMcpEndpoint;
let client: Client;
let acme: string;
let beta: string;
let yara: string;
const events: DomainEvent[] = [];
const opened: string[] = [];
const host = { openMailto: async (url: string) => void opened.push(url) };
const research = { kind: "agent_research" as const, sourceUrl: "https://acme.vc", retrievedAt: Date.now(), evidence: "team page", confidence: null };

async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    return { error: result.isError ? text : null, data: result.isError ? null : JSON.parse(text) };
}

/** What app.ts does on every approval event. */
async function decide(id: string, decision: "approve" | "reject", note: string | null, payload?: unknown) {
    const approval = await store.decideApproval(id, decision, note, "founder", payload);
    return await onSendDecision(store, approval, host);
}

beforeAll(async () => {
    store = await DomainStore.open(join(dir, "db"), "e".repeat(64));
    store.onChange((event) => events.push(event));
    endpoint = await startRunwayMcp(store, { sessionId: "agent9" });
    client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } }));
    await store.updateRaise({ round: "Seed", targetUsd: 2_000_000, committedUsd: 0 }, "founder");
    const graph = new GraphDomain(store);
    const { nodes } = await graph.upsertEntities([
        { kind: "firm", name: "Acme Ventures", facts: {}, source: research },
        { kind: "firm", name: "Beta Capital", facts: {}, source: research },
        { kind: "person", name: "Yara Stone", facts: { email: { value: "yara@example.com", source: research } }, source: research },
    ], "agent:seed");
    [acme, beta, yara] = nodes.map((node) => node.id) as [string, string, string];
});
afterAll(async () => {
    await client.close();
    await endpoint.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
});

describe("pipeline cards", () => {
    it("adds graph investors only, moves stages with a log, and emits after commit", async () => {
        await expect(addCard(store, "nope", "researching", "founder")).rejects.toThrow(/No investor/);
        events.length = 0;
        const card = await addCard(store, acme, "researching", "founder");
        expect(card).toMatchObject({ id: acme, name: "Acme Ventures", stage: "researching" });
        const moved = await moveCard(store, { id: acme, stage: "meeting", note: "first call booked" }, "agent:x");
        expect(moved.stage).toBe("meeting");
        expect(moved.log.at(-1)).toMatchObject({ kind: "stage", text: "Researching → Meeting: first call booked", actor: "agent:x" });
        expect(events.filter((event) => event.type === "pipeline")).toHaveLength(2);
        const audit = await store.listAudit();
        expect(audit.some((event) => event.action === "pipeline.move" && event.entity === `pipeline:${acme}`)).toBe(true);
    });

    it("rolls committed amounts into the raise, and back out when a card leaves Committed", async () => {
        events.length = 0;
        await moveCard(store, { id: acme, stage: "committed", amountUsd: 500_000 }, "founder");
        expect((await store.getRaise()).committedUsd).toBe(500_000);
        expect(events.some((event) => event.type === "raise" && event.raise.committedUsd === 500_000)).toBe(true);
        await moveCard(store, { id: beta, stage: "committed", amountUsd: 250_000 }, "founder");
        expect((await store.getRaise()).committedUsd).toBe(750_000);
        await updateCard(store, { id: beta, amountUsd: 300_000 }, "founder");
        expect((await store.getRaise()).committedUsd).toBe(800_000);
        await moveCard(store, { id: beta, stage: "passed" }, "founder");
        expect((await store.getRaise()).committedUsd).toBe(500_000);
        await moveCard(store, { id: acme, stage: "term_sheet" }, "founder");
        expect((await store.getRaise()).committedUsd).toBe(0);
        // Untouched fields of the raise survive the rollup.
        expect((await store.getRaise()).targetUsd).toBe(2_000_000);
    });

    it("projects follow-ups: next-step due date wins, else stage cadence after the last touch", () => {
        const day = 86_400_000;
        const now = Date.parse("2026-11-01T12:00:00");
        const base: PipelineCard = { id: "x", name: "X", stage: "contacted", owner: null, amountUsd: null, nextStep: null, log: [{ id: "1", at: now - 10 * day, actor: "founder", kind: "stage", text: "→ Contacted" }], createdAt: now - 20 * day, updatedAt: now };
        expect(isOverdue(base, now)).toBe(true); // 7-day cadence, 10 days quiet
        expect(isOverdue({ ...base, log: [...base.log, { id: "2", at: now - 2 * day, actor: "founder", kind: "email", text: "replied" }] }, now)).toBe(false);
        expect(isOverdue({ ...base, log: [...base.log, { id: "2", at: now - 2 * day, actor: "founder", kind: "note", text: "notes are not touches" }] }, now)).toBe(true);
        expect(isOverdue({ ...base, nextStep: { text: "send deck", due: "2026-11-05" } }, now)).toBe(false);
        expect(isOverdue({ ...base, nextStep: { text: "send deck", due: "2026-10-31" } }, now)).toBe(true);
        expect(followUpDue({ ...base, stage: "researching" })).toBeNull();
        expect(isOverdue({ ...base, stage: "committed", nextStep: { text: "wire", due: "2026-01-01" } }, now)).toBe(false);
    });

    it("moves forward only after a send", () => {
        expect(stageAfterSend("targeted", "intro_request")).toBe("intro_requested");
        expect(stageAfterSend("targeted", "cold")).toBe("contacted");
        expect(stageAfterSend("meeting", "cold")).toBe("meeting");
        expect(stageAfterSend("contacted", "follow_up")).toBe("contacted");
        expect(stageAfterSend("passed", "intro_request")).toBe("passed");
    });
});

describe("outreach approval gating", () => {
    it("drafts never send; a send request is a pending approval with the exact payload", async () => {
        opened.length = 0;
        const draft = await saveDraft(store, { investorId: beta, recipientId: yara, intent: "intro_request", subject: "Intro to Beta?", body: "Hi Yara, would you introduce me to Beta Capital?" }, "agent:x");
        expect(draft).toMatchObject({ status: "draft", to: "yara@example.com", recipientName: "Yara Stone", channel: "email", sequenceStep: 1 });
        const { approval } = await requestSend(store, { draftId: draft.id }, "agent:x", "agent9");
        expect(approval).toMatchObject({ kind: "send", status: "pending" });
        expect(approval.payload).toEqual({ channel: "email", via: "mailto", to: "yara@example.com", subject: "Intro to Beta?", body: "Hi Yara, would you introduce me to Beta Capital?" });
        expect(approval.payloadHash).toBe(payloadHash(approval.payload));
        expect(opened).toHaveLength(0);
        expect((await getDraft(store, draft.id))!.status).toBe("pending_approval");
        await expect(requestSend(store, { draftId: draft.id }, "agent:x", "agent9")).rejects.toThrow(/already pending approval/);
        await expect(saveDraft(store, { draftId: draft.id, investorId: beta, intent: "intro_request", body: "sneaky edit" }, "agent:x")).rejects.toThrow(/can no longer be edited/);
    });

    it("approve with edit: the edited text is re-hashed, opened in the mail client exactly, recorded, and the agent is told", async () => {
        opened.length = 0;
        const draft = (await pipelineSnapshot(store)).drafts.find((d) => d.status === "pending_approval")!;
        const edited = { channel: "email", via: "mailto", to: "yara@example.com", subject: "Quick intro?", body: "Hi Yara — founder edit. Would you introduce me to Beta Capital?" };
        const message = await decide(draft.approvalId!, "approve", "shorter subject", edited);
        const approval = (await store.getApproval(draft.approvalId!))!;
        expect(approval.status).toBe("succeeded");
        expect(approval.payloadHash).toBe(payloadHash(edited));
        expect(opened).toEqual([mailtoUrl(edited)]);
        expect(opened[0]).toContain("founder%20edit");
        expect(message).toMatch(/APPROVED.*shorter subject[\s\S]*founder edit/);
        const saved = (await getDraft(store, draft.id))!;
        expect(saved).toMatchObject({ status: "opened", subject: "Quick intro?", body: edited.body });
        // Decisions are first-write-wins: a second approve or a late event changes nothing.
        await expect(store.decideApproval(draft.approvalId!, "reject", null, "founder")).rejects.toThrow(/already decided/);
        expect(await onSendDecision(store, approval, host)).toBeNull();
        expect(opened).toHaveLength(1);
        // Only the founder confirms a mail-client send; the card moves forward.
        const sent = await markSent(store, draft.id);
        expect(sent.status).toBe("sent");
        expect((await getCard(store, beta))!.stage).toBe("passed"); // passed stays passed
    });

    it("reject with note: nothing opens, the draft records the note and the agent is told not to work around it", async () => {
        opened.length = 0;
        await moveCard(store, { id: beta, stage: "targeted" }, "founder");
        const draft = await saveDraft(store, { investorId: beta, intent: "cold", to: "partners@beta.example", subject: "Ledgerly", body: "Cold pitch" }, "agent:x");
        const { approval } = await requestSend(store, { draftId: draft.id }, "agent:x", "agent9");
        const message = await decide(approval.id, "reject", "too generic, mention their fintech thesis");
        expect(opened).toHaveLength(0);
        expect(message).toMatch(/REJECTED.*too generic.*Do not send it or work around it/);
        expect((await getDraft(store, draft.id))).toMatchObject({ status: "rejected", note: "too generic, mention their fintech thesis" });
        expect((await getCard(store, beta))!.stage).toBe("targeted");
        // A rejected draft can be revised and requested again: a new approval.
        const revised = await saveDraft(store, { draftId: draft.id, investorId: beta, intent: "cold", body: "Better pitch citing their fintech thesis" }, "agent:x");
        expect(revised).toMatchObject({ status: "draft", to: "partners@beta.example", subject: "Ledgerly" });
        const again = await requestSend(store, { draftId: draft.id }, "agent:x", "agent9");
        expect(again.approval.id).not.toBe(approval.id);
    });

    it("browser sends: the agent gets the text, and recording requires a succeeded submit containing it", async () => {
        const draft = (await pipelineSnapshot(store)).drafts.find((d) => d.status === "pending_approval")!;
        // Reject the pending mailto one, redo via browser.
        await decide(draft.approvalId!, "reject", null);
        await saveDraft(store, { draftId: draft.id, investorId: beta, intent: "cold", body: "Hello Beta,\n\nshort and \"quoted\" pitch." }, "agent:x");
        const { approval } = await requestSend(store, { draftId: draft.id, via: "browser" }, "agent:x", "agent9");
        const message = await decide(approval.id, "approve", null);
        expect(message).toMatch(/Switchyard's built-in browser[\s\S]*outreach_record_sent/);
        expect((await getDraft(store, draft.id))!.status).toBe("approved");
        const form = (body: string) => ({ url: "http://127.0.0.1/mail.html", title: "Mail", control: { role: "button", name: "Send" }, form: { action: null, method: "post", fields: [{ label: "To", name: "to", type: "email", value: "partners@beta.example" }, { label: "Body", name: "body", type: "textarea", value: body }] } });
        const wrong = await store.createApproval({ kind: "submit", target: "mail", summary: "Send", payload: form("something else"), sessionId: "agent9" }, "agent:x");
        await store.decideApproval(wrong.id, "approve", null, "founder");
        await store.finishApproval(wrong.id, wrong.payloadHash, "succeeded", {});
        await expect(recordBrowserSend(store, { draftId: draft.id, submitApprovalId: wrong.id }, "agent:x")).rejects.toThrow(/does not contain/);
        const pending = await store.createApproval({ kind: "submit", target: "mail", summary: "Send", payload: form("Hello Beta,\n\nshort and \"quoted\" pitch."), sessionId: "agent9" }, "agent:x");
        await expect(recordBrowserSend(store, { draftId: draft.id, submitApprovalId: pending.id }, "agent:x")).rejects.toThrow(/not succeeded/);
        await store.decideApproval(pending.id, "approve", null, "founder");
        await store.finishApproval(pending.id, pending.payloadHash, "succeeded", {});
        const sent = await recordBrowserSend(store, { draftId: draft.id, submitApprovalId: pending.id }, "agent:x");
        expect(sent.status).toBe("sent");
        expect((await store.getApproval(approval.id))!.status).toBe("succeeded");
        expect((await getCard(store, beta))!.stage).toBe("contacted");
        await expect(recordBrowserSend(store, { draftId: draft.id, submitApprovalId: pending.id }, "agent:x")).rejects.toThrow(/only an approved browser send/);
    });

    it("needs an address before requesting, and refuses bad edits at approval", async () => {
        opened.length = 0;
        const draft = await saveDraft(store, { investorId: acme, intent: "cold", body: "Hi Acme" }, "agent:x");
        await expect(requestSend(store, { draftId: draft.id }, "agent:x", null)).rejects.toThrow(/no email address/);
        await saveDraft(store, { draftId: draft.id, investorId: acme, intent: "cold", to: "hi@acme.vc", body: "Hi Acme" }, "agent:x");
        const { approval } = await requestSend(store, { draftId: draft.id }, "agent:x", null);
        const message = await decide(approval.id, "approve", null, { channel: "email", via: "mailto", to: "not-an-email", subject: null, body: "Hi" });
        expect(message).toMatch(/did not send/);
        expect(opened).toHaveLength(0);
        expect((await store.getApproval(approval.id))!.status).toBe("failed");
        expect((await getDraft(store, draft.id))!.status).toBe("failed");
    });

    it("ignores approvals that are not outreach sends", async () => {
        const other = await store.createApproval({ kind: "send", target: "x", summary: "other domain", payload: { text: "x" }, sessionId: null }, "agent:x");
        expect(await decide(other.id, "approve", null)).toBeNull();
    });
});

describe("pipeline + outreach MCP tools", () => {
    it("drives the same domain actions as the UI", async () => {
        const moved = await call("pipeline_move", { investorId: yara, stage: "targeted", note: "angel" });
        expect(moved.data).toMatchObject({ id: yara, stage: "targeted" });
        const note = await call("pipeline_add_note", { investorId: yara, kind: "call", text: "Intro call went well", date: "2026-10-30" });
        expect(note.error).toBeNull();
        const step = await call("pipeline_set_next_step", { investorId: yara, text: "Send the deck", due: "2026-10-31", owner: "Sam" });
        expect(step.data).toMatchObject({ overdue: true, nextStep: { text: "Send the deck", due: "2026-10-31" } });
        const overdue = await call("pipeline_get", { overdueOnly: true });
        expect(overdue.data.cards.map((card: { id: string }) => card.id)).toContain(yara);
        const card = overdue.data.cards.find((c: { id: string }) => c.id === yara);
        expect(card).toMatchObject({ owner: "Sam", lastTouch: "2026-10-30", stageLabel: "Targeted" });
        expect((await call("pipeline_add_note", { investorId: yara, kind: "stage", text: "x" })).error).toBeTruthy();

        const draft = await call("outreach_draft", { investorId: yara, recipientId: yara, intent: "follow_up", subject: "Deck", body: "Hi Yara, here is the deck." });
        expect(draft.data).toMatchObject({ status: "draft", to: "yara@example.com", sequenceStep: 2 });
        const listed = await call("outreach_list", { investorId: yara });
        expect(listed.data).toHaveLength(1);
        const requested = await call("outreach_request_send", { draftId: draft.data.id });
        expect(requested.data).toMatchObject({ status: "pending" });
        const approval = await store.getApproval(requested.data.approvalId);
        expect(approval).toMatchObject({ kind: "send", sessionId: "agent9", status: "pending" });
        expect((await call("outreach_request_send", { draftId: draft.data.id })).error).toMatch(/already pending/);
        await logInteraction(store, { id: yara, kind: "meeting", text: "Coffee" }, "founder");
        expect((await getCard(store, yara))!.log.at(-1)!.kind).toBe("meeting");
    });
});
