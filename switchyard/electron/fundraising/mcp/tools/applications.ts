import { z } from "zod";
import { answerSourceSchema, answerValueSchema, applicationGaps, deadlineBadge, outcomeSchema, type Application } from "@shared/applications";
import { captureSchema, createApplication, getApplication, linkSubmit, listApplications, listPrograms, mapFields, setAnswer, setOutcome } from "../../applications/applications";
import type { DomainStore } from "../../store/domain";
import { browserHost } from "./browser";
import type { DefineTool } from "./types";

const appId = z.string().regex(/^[a-f0-9]{16}$/, "Use an application id from applications_create or applications_list_programs.");
const RULES = "Answers about the company may only come from recorded founder facts (profile/raise/metrics), the data room, or the founder's own words. Never invent; ask the founder (request_user_input) for every gap.";

/** What the agent needs to keep working: each question with its answer, provenance, critique, and the gaps. */
function view(app: Application) {
    return {
        id: app.id,
        program: app.programName,
        formUrl: app.formUrl,
        status: app.status,
        outcome: app.outcome,
        approvalId: app.approvalId,
        fields: app.fields.map((field) => {
            const answer = app.answers[field.key];
            return {
                key: field.key, label: field.label, type: field.type, required: field.required, section: field.section,
                ...(field.maxLength ? { maxLength: field.maxLength } : {}), ...(field.options.length ? { options: field.options } : {}),
                answer: answer ? { value: answer.value, source: answer.source, ...(answer.critique.length ? { critique: answer.critique } : {}) } : null,
            };
        }),
        gaps: applicationGaps(app).map((field) => `${field.key}${field.required ? " (required)" : ""}: ${field.label}`),
    };
}

export function registerApplicationTools(tool: DefineTool, store: DomainStore): void {
    tool(
        "applications_list_programs",
        "The founder's program catalog (accelerators, grants, fellowships from the Investor Graph) with sourced deadlines (\"closes in 9 days\"), plus every application and its status. Add or update programs with investors_upsert (kind \"program\", with the source URL) — never record a deadline you did not read on the program's own page.",
        {},
        async () => {
            const applications = await listApplications(store);
            return {
                programs: (await listPrograms(store)).map((program) => ({ ...program, badge: deadlineBadge(program.deadline)?.label ?? null, applications: applications.filter((app) => app.programId === program.id).map((app) => ({ id: app.id, status: app.status })) })),
                applications: applications.map((app) => ({ id: app.id, program: app.programName, status: app.status, outcome: app.outcome, gaps: applicationGaps(app).length, formUrl: app.formUrl })),
            };
        },
    );
    tool(
        "applications_create",
        "Start an application to a program: programId from applications_list_programs (or programName if it is not in the catalog) and the URL of its application form. Then open the form with browser_open_tab and call applications_map_fields.",
        { programId: z.string().max(64).optional(), programName: z.string().trim().max(200).optional(), formUrl: z.string().url().max(2000) },
        async (input, actor) => view(await createApplication(store, input, actor)),
    );
    tool("applications_get", "Read one application: every question with its answer, provenance and critique, and the remaining gaps.", { applicationId: appId }, async ({ applicationId }) => view(await getApplication(store, applicationId)));
    tool(
        "applications_map_fields",
        `Capture the application form open in the browser's active tab (every question on every step, with type, required, length limits and options) into the application, then map recorded founder facts and data room files to the questions that plainly ask for them. Returns every question with its answer and provenance, and the gaps left. Fill the remaining gaps from data room content (dataroom_read) or by asking the founder; then call applications_set_answer per answer. ${RULES}`,
        { applicationId: appId, capture: z.boolean().default(true).describe("false re-runs mapping without re-reading the page.") },
        async ({ applicationId, capture }, actor, sessionId) => {
            if (capture) {
                if (!browserHost.agent) throw new Error("Switchyard's browser is not available yet.");
                const page = await browserHost.agent.captureForm(sessionId);
                await captureSchema(store, applicationId, page.fields, actor);
            }
            const { application, mapped } = await mapFields(store, applicationId, actor);
            return { ...view(application), mappedNow: mapped.map((proposal) => proposal.key), next: "Answer each gap from the data room or by asking the founder (one request_user_input with all open questions), record answers with applications_set_answer, then fill the form in the browser (browser_type/select/click, browser_upload for files) and call applications_request_submit." };
        },
    );
    tool(
        "applications_set_answer",
        `Record one answer with its provenance: { kind: "profile", field: "profile.oneLiner" | "raise.targetUsd" | "metric:<name>" }, { kind: "dataroom", fileId, version, excerpt }, or { kind: "founder", quote: "<their words>" }. File questions take the data room file name as value and a dataroom source. Optional critique notes (how to make the answer stronger) are shown to the founder. ${RULES}`,
        { applicationId: appId, key: z.string().min(1).max(200), value: answerValueSchema, source: answerSourceSchema, critique: z.array(z.string().max(500)).max(5).optional() },
        async ({ applicationId, key, value, source, critique }, actor) => {
            const { application, answer } = await setAnswer(store, applicationId, { key, value, source, critique }, actor);
            return { saved: key, critique: answer.critique, gaps: applicationGaps(application).length };
        },
    );
    tool(
        "applications_fill",
        "Write every recorded answer (except file uploads) into the application form open in the browser, on all of its steps at once, by field name. Use this instead of typing field by field; then attach files with browser_upload, check with browser_snapshot, and call applications_request_submit. Fix any field it reports as skipped with browser_type/select.",
        { applicationId: appId },
        async ({ applicationId }, _actor, sessionId) => {
            if (!browserHost.agent) throw new Error("Switchyard's browser is not available yet.");
            const app = await getApplication(store, applicationId);
            const values = app.fields.filter((field) => field.type !== "file" && app.answers[field.key]).map((field) => ({ key: field.key, value: app.answers[field.key]!.value }));
            const files = app.fields.filter((field) => field.type === "file" && app.answers[field.key]?.source.kind === "dataroom").map((field) => ({ key: field.key, label: field.label, dataroomFileId: (app.answers[field.key]!.source as { fileId: string }).fileId }));
            return { ...(await browserHost.agent.fillForm(sessionId, values)), attachNext: files, gaps: applicationGaps(app).map((field) => field.key) };
        },
    );
    tool(
        "applications_request_submit",
        "When every answer is recorded and filled in the browser (files attached with browser_upload), ask the founder to approve the final submit (ref of the submit button from browser_snapshot). The founder sees the exact form and attachments and may edit before approving. Returns status 'pending'; after approval Switchyard clicks once and the application status updates only when the submit really went through. Do not submit any other way and do not poll.",
        { applicationId: appId, ref: z.string().regex(/^g\d+e\d+$/) },
        async ({ applicationId, ref }, actor, sessionId) => {
            if (!browserHost.agent) throw new Error("Switchyard's browser is not available yet.");
            const app = await getApplication(store, applicationId);
            if (app.status !== "filling") throw new Error(`This application is ${app.status.replace("_", " ")}; only an application being filled can be submitted.`);
            const result = await browserHost.agent.requestSubmit(sessionId, ref) as { status: string; approvalId?: string };
            if (result.status !== "pending" || !result.approvalId) return result;
            const approval = await store.getApproval(result.approvalId);
            const form = (approval?.payload as { form?: { fields: Array<{ name: string; type: string; value: unknown }> } | null })?.form;
            const { mismatches, gaps } = await linkSubmit(store, applicationId, result.approvalId, form?.fields ?? [], actor);
            return { ...result, ...(mismatches.length ? { warning: `The page differs from the recorded answers for: ${mismatches.join(", ")}.` } : {}), ...(gaps.length ? { unanswered: gaps } : {}) };
        },
    );
    tool(
        "applications_set_outcome",
        "Record the program's decision once the founder tells you or you read it (accepted, interview, waitlisted, rejected, withdrawn).",
        { applicationId: appId, outcome: outcomeSchema, note: z.string().trim().max(1000).optional() },
        async ({ applicationId, outcome, note }, actor) => view(await setOutcome(store, applicationId, outcome, note ?? null, actor)),
    );
}
