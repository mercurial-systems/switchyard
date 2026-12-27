import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { applicationGaps, deadlineBadge, type FormFieldSpec } from "@shared/applications";
import { captureSchema, createApplication, getApplication, linkSubmit, mapFields, onSubmitSettled, proposeAnswers, setAnswer, setOutcome } from "../../electron/fundraising/applications/applications";
import { addFile } from "../../electron/fundraising/dataroom/dataroom";
import { Vault } from "../../electron/fundraising/dataroom/vault";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { GraphDomain } from "../../electron/fundraising/store/graph";

const dir = mkdtempSync(join(tmpdir(), "runway-apps-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const field = (key: string, label: string, patch: Partial<FormFieldSpec> = {}): FormFieldSpec => ({ key, label, type: "text", required: false, maxLength: null, options: [], section: null, ...patch });
const FORM: FormFieldSpec[] = [
    field("company", "Company name", { required: true }),
    field("website", "Company website", { type: "url" }),
    field("location", "Where is the company based?"),
    field("one_liner", "Describe your company in one sentence", { required: true, maxLength: 140 }),
    field("email", "Founder email", { type: "email", required: true }),
    field("stage", "Stage", { type: "select", options: ["Pre-seed", "Seed", "Series A"] }),
    field("raising", "How much are you raising (USD)?", { type: "number" }),
    field("mrr", "Current MRR (USD)", { type: "number" }),
    field("why_now", "Why now? What changed?", { type: "textarea", required: true }),
    field("deck", "Pitch deck (PDF)", { type: "file", required: true }),
    field("remote", "Fully remote team", { type: "checkbox" }),
];

let store: DomainStore;
let vault: Vault;
beforeEach(async () => {
    store?.close();
    const base = mkdtempSync(join(dir, "s-"));
    store = await DomainStore.open(join(base, "runway.db"), "f".repeat(64));
    vault = new Vault(join(base, "vault"), "f".repeat(64));
    await store.updateProfile({ name: "Ledgerline", oneLiner: "Automated month-end close for mid-market finance teams", stage: "Seed", location: "New York, NY" }, "founder");
    await store.updateRaise({ targetUsd: 4_000_000 }, "founder");
    await store.upsertMetrics([{ name: "MRR Oct", value: 46000, unit: "USD" }], "founder");
});

describe("field mapping", () => {
    it("maps only questions that plainly ask for recorded facts, with provenance; the rest are gaps", async () => {
        const deck = await addFile(store, vault, { folder: "Deck", name: "ledgerline-seed.pdf", bytes: Buffer.from("%PDF"), origin: "founder" }, "founder");
        const proposals = proposeAnswers(FORM, { profile: await store.getProfile(), raise: await store.getRaise(), metrics: await store.listMetrics(), files: [deck] });
        expect(Object.fromEntries(proposals.map((p) => [p.key, [p.value, p.source]]))).toEqual({
            company: ["Ledgerline", { kind: "profile", field: "profile.name" }],
            location: ["New York, NY", { kind: "profile", field: "profile.location" }],
            one_liner: ["Automated month-end close for mid-market finance teams", { kind: "profile", field: "profile.oneLiner" }],
            stage: ["Seed", { kind: "profile", field: "profile.stage" }],
            raising: ["4000000", { kind: "profile", field: "raise.targetUsd" }],
            mrr: ["46000", { kind: "profile", field: "metric:MRR Oct" }],
            deck: ["ledgerline-seed.pdf", { kind: "dataroom", fileId: deck.id, file: deck.name, version: 1 }],
        });
        // Email (not a recorded fact) and the open question are never guessed.
        expect(proposals.some((p) => p.key === "email" || p.key === "why_now")).toBe(false);
    });

    it("leaves a gap when an option doesn't match instead of picking one", () => {
        const proposals = proposeAnswers([field("stage", "Stage", { type: "select", options: ["Idea", "Pre-seed"] })], { profile: { name: null, oneLiner: null, sector: null, stage: "Series B", location: null, traction: null, team: [], links: [] }, raise: { round: null, targetUsd: null, committedUsd: null, instrument: null, valuationCapUsd: null, useOfFunds: null, timeline: null }, metrics: [], files: [] });
        expect(proposals).toEqual([]);
    });
});

describe("application flow", () => {
    it("captures, maps, surfaces gaps, takes founder answers, and refuses unsourced answers", async () => {
        const app = await createApplication(store, { programName: "Foundry Accelerator", formUrl: "http://127.0.0.1:4567/accelerator/apply.html" }, "agent:abc");
        expect(app.status).toBe("draft");
        expect((await captureSchema(store, app.id, FORM, "agent:abc")).status).toBe("filling");
        const { application } = await mapFields(store, app.id, "agent:abc");
        expect(applicationGaps(application).map((gap) => gap.key)).toEqual(["email", "why_now", "deck", "website"]);

        await expect(setAnswer(store, app.id, { key: "why_now", value: "AI agents can now reconcile ledgers.", source: { kind: "profile", field: "profile.traction" } }, "agent:abc")).rejects.toThrow(/not a recorded founder fact/);
        await expect(setAnswer(store, app.id, { key: "deck", value: "x.pdf", source: { kind: "dataroom", fileId: "0123456789abcdef" } }, "agent:abc")).rejects.toThrow(/No data room file/);
        await expect(setAnswer(store, app.id, { key: "why_now", value: "Because.", source: { kind: "agent_guess" } }, "agent:abc")).rejects.toThrow();
        await expect(setAnswer(store, app.id, { key: "nope", value: "x", source: { kind: "founder", quote: "x" } }, "agent:abc")).rejects.toThrow(/no field/);

        // The gap question was answered by the founder (request_user_input); the agent records it with their words.
        const quote = "Close software was built for on-prem ERPs; now every mid-market company runs on cloud ledgers with APIs.";
        const { answer } = await setAnswer(store, app.id, { key: "why_now", value: quote, source: { kind: "founder", quote } }, "agent:abc");
        expect(answer.critique).toEqual([]);
        const long = await setAnswer(store, app.id, { key: "one_liner", value: "x".repeat(200), source: { kind: "founder", quote: "x".repeat(200) }, critique: ["Lead with the 62% faster close."] }, "agent:abc");
        expect(long.answer.critique).toEqual(["Too long: 200/140 characters; the form will cut it off.", "Lead with the 62% faster close."]);
        expect(applicationGaps(long.application).map((gap) => gap.key)).toEqual(["email", "deck", "website"]);

        // Re-capturing keeps answers to questions that still exist.
        const recaptured = await captureSchema(store, app.id, FORM.filter((f) => f.key !== "mrr"), "agent:abc");
        expect(recaptured.answers.why_now?.value).toBe(quote);
        expect(recaptured.answers.mrr).toBeUndefined();
    });

    it("moves to submitted only after the approved submit went through, recording founder edits", async () => {
        const app = await createApplication(store, { programName: "Foundry", formUrl: "http://127.0.0.1/apply" }, "agent:abc");
        await captureSchema(store, app.id, FORM.filter((f) => f.key === "company" || f.key === "one_liner"), "agent:abc");
        await mapFields(store, app.id, "agent:abc");
        const payload = { url: "http://127.0.0.1/apply", title: "Apply", control: { name: "Submit", role: "button", tag: "button", type: "submit" }, form: { action: "http://127.0.0.1/apply", method: "post", fields: [{ label: "Company name", name: "company", type: "text", value: "Ledgerline" }, { label: "One sentence", name: "one_liner", type: "text", value: "Typed differently" }] } };
        const approval = await store.createApproval({ kind: "submit", target: "127.0.0.1", summary: "Submit", payload, sessionId: "abc" }, "agent:abc");
        const linked = await linkSubmit(store, app.id, approval.id, payload.form.fields, "agent:abc");
        expect(linked.application.status).toBe("awaiting_approval");
        expect(linked.mismatches).toEqual(["Describe your company in one sentence"]);
        await expect(setAnswer(store, app.id, { key: "company", value: "X", source: { kind: "founder", quote: "X" } }, "agent:abc")).rejects.toThrow(/locked/);

        // Approved with an edit, but not executed yet: still awaiting.
        const edited = structuredClone(payload);
        edited.form.fields[1]!.value = "Month-end close in two days, not two weeks.";
        const approved = await store.decideApproval(approval.id, "approve", null, "founder", edited);
        await onSubmitSettled(store, approved);
        expect((await getApplication(store, app.id)).status).toBe("awaiting_approval");
        const succeeded = await store.finishApproval(approval.id, approved.payloadHash, "succeeded", { url: "http://127.0.0.1/apply", title: "Application received" });
        await onSubmitSettled(store, succeeded);
        const submitted = await getApplication(store, app.id);
        expect(submitted).toMatchObject({ status: "submitted", evidence: { title: "Application received" } });
        expect(submitted.answers.one_liner).toMatchObject({ value: "Month-end close in two days, not two weeks.", source: { kind: "founder" } });
        expect((await setOutcome(store, app.id, "interview", "Partner call Tuesday", "founder")).status).toBe("outcome");
    });

    it("goes back to filling when the founder rejects the submit", async () => {
        const app = await createApplication(store, { programName: "Foundry", formUrl: "http://127.0.0.1/apply" }, "agent:abc");
        await captureSchema(store, app.id, FORM.slice(0, 1), "agent:abc");
        const approval = await store.createApproval({ kind: "submit", target: "x", summary: "Submit", payload: { form: null }, sessionId: null }, "agent:abc");
        await linkSubmit(store, app.id, approval.id, [], "agent:abc");
        await onSubmitSettled(store, await store.decideApproval(approval.id, "reject", "Fix the deck first", "founder"));
        expect(await getApplication(store, app.id)).toMatchObject({ status: "filling", approvalId: null, note: "Submit rejected: Fix the deck first" });
    });

    it("reads the program catalog from sourced graph program nodes", async () => {
        const source = { kind: "agent_research" as const, sourceUrl: "http://127.0.0.1:4567/accelerator/", retrievedAt: Date.now(), evidence: null, confidence: null };
        await new GraphDomain(store).upsertEntities([{ kind: "program", name: "Foundry Accelerator", facts: { deadline: { value: "2026-11-10", source }, website: { value: "http://127.0.0.1:4567/accelerator/", source } }, source }], "agent:abc");
        const { listPrograms } = await import("../../electron/fundraising/applications/applications");
        expect(await listPrograms(store)).toMatchObject([{ name: "Foundry Accelerator", deadline: "2026-11-10", deadlineSource: "http://127.0.0.1:4567/accelerator/" }]);
    });
});

describe("deadline badges", () => {
    const now = new Date(2026, 10, 1, 15, 0).getTime();
    it("counts calendar days and keeps coarse dates coarse", () => {
        expect(deadlineBadge("2026-11-10", now)).toEqual({ label: "closes in 9 days", tone: "soon" });
        expect(deadlineBadge("2026-11-01", now)?.label).toBe("closes today");
        expect(deadlineBadge("2026-11-02", now)?.label).toBe("closes tomorrow");
        expect(deadlineBadge("2026-11-05", now)?.tone).toBe("urgent");
        expect(deadlineBadge("2026-10-29", now)).toEqual({ label: "closed 3 days ago", tone: "past" });
        expect(deadlineBadge("2027-02", now)?.label).toBe("closes Feb 2027");
        expect(deadlineBadge(null, now)).toBeNull();
    });
});
