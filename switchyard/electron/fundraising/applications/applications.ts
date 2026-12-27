import { randomUUID } from "node:crypto";
import type { Transaction } from "@libsql/client";
import { graphNodeSchema } from "@investors";
import { answerSourceSchema, answerValueSchema, applicationGaps, outcomeSchema, type Answer, type AnswerSource, type Application, type ApplicationOutcome, type ApplicationsSnapshot, type FormFieldSpec, type ProgramSummary } from "@shared/applications";
import type { Actor, Approval, CompanyProfile, Metric, Raise } from "@shared/domain";
import type { DataroomFile } from "@shared/dataroom";
import { audit, type DomainStore } from "../store/domain";
import { listFiles } from "../dataroom/dataroom";

export async function applicationsSnapshot(store: DomainStore): Promise<ApplicationsSnapshot> {
    return { applications: await listApplications(store), programs: await listPrograms(store) };
}

/** The program catalog is the Investor Graph's program nodes: every deadline and URL there is sourced. */
export async function listPrograms(store: DomainStore): Promise<ProgramSummary[]> {
    const rows = await store.query("select data from graph_nodes where kind = 'program'");
    return rows.rows.map((row) => {
        const node = graphNodeSchema.parse(JSON.parse(String(row.data)));
        const f = node.facts;
        return {
            id: node.id, name: node.name, programType: f.programType?.value ?? null, website: f.website?.value ?? null,
            deadline: f.deadline?.value ?? null, deadlineSource: f.deadline?.source.sourceUrl ?? null, amountUsd: f.amountUsd?.value ?? null, location: f.location?.value ?? null,
        };
    }).sort((a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || a.name.localeCompare(b.name));
}

export async function listApplications(store: DomainStore): Promise<Application[]> {
    const rows = await store.query("select data from applications order by updated_at desc");
    return rows.rows.map((row) => JSON.parse(String(row.data)) as Application);
}

export async function getApplication(store: DomainStore, id: string): Promise<Application> {
    const rows = await store.query("select data from applications where id = ?", [id]);
    if (!rows.rows[0]) throw new Error(`No application with id ${id}. Use applications_list_programs to see applications.`);
    return JSON.parse(String(rows.rows[0].data)) as Application;
}

export async function createApplication(store: DomainStore, input: { programId?: string | null; programName?: string; formUrl: string }, actor: Actor): Promise<Application> {
    let programName = input.programName?.trim() ?? "";
    if (input.programId) {
        const program = (await listPrograms(store)).find((candidate) => candidate.id === input.programId);
        if (!program) throw new Error(`No program with id ${input.programId}. Use applications_list_programs.`);
        programName = program.name;
    }
    if (!programName) throw new Error("Give a programId from the catalog or a programName.");
    const url = new URL(input.formUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("The form URL must be a web page.");
    const now = Date.now();
    const app: Application = {
        id: randomUUID().replaceAll("-", "").slice(0, 16), programId: input.programId ?? null, programName, formUrl: url.href,
        status: "draft", outcome: null, fields: [], answers: {}, approvalId: null, submittedAt: null, evidence: null, note: null, createdAt: now, updatedAt: now,
    };
    return await save(store, app, actor, "application.create", { programId: app.programId, programName, formUrl: app.formUrl });
}

/** Records the live form's questions; answers to questions that still exist are kept. */
export async function captureSchema(store: DomainStore, id: string, fields: FormFieldSpec[], actor: Actor): Promise<Application> {
    if (!fields.length) throw new Error("No form fields found on the page. Open the application form first (and its first step).");
    return await update(store, id, actor, "application.capture", (app) => {
        const keys = new Set(fields.map((field) => field.key));
        const answers = Object.fromEntries(Object.entries(app.answers).filter(([key]) => keys.has(key)));
        return { ...app, fields, answers, status: app.status === "draft" ? "filling" : app.status };
    }, { fields: fields.length });
}

// ── Mapping ────────────────────────────────────────────────────────────────

export interface Proposal {
    key: string;
    label: string;
    value: string | string[];
    source: AnswerSource;
}

/**
 * Deterministic first pass: questions that plainly ask for a recorded founder fact get it, file
 * fields get the matching data room file. Everything else is left for the agent (from data room
 * content) or the founder. Never guesses.
 */
export function proposeAnswers(fields: FormFieldSpec[], facts: { profile: CompanyProfile; raise: Raise; metrics: Metric[]; files: DataroomFile[] }): Proposal[] {
    const { profile, raise, metrics, files } = facts;
    const out: Proposal[] = [];
    const usd = (n: number) => String(Math.round(n));
    for (const field of fields) {
        const q = `${field.label} ${field.key}`.toLowerCase().replace(/[_-]/g, " ");
        const has = (re: RegExp) => re.test(q);
        const put = (value: string | null | undefined, field_: string) => { if (value) out.push({ key: field.key, label: field.label, value, source: { kind: "profile", field: field_ } }); };
        if (field.type === "file") {
            const folder = has(/deck|pitch|presentation/) ? "Deck" : has(/financ|model|p&l|budget/) ? "Financials" : has(/cap ?table|incorporat|legal|certificate/) ? "Legal" : has(/demo|product|screenshot/) ? "Product" : has(/team|resume|cv\b/) ? "Team" : null;
            const candidates = files.filter((file) => file.folder === folder).sort((a, b) => Number(b.mime === "application/pdf") - Number(a.mime === "application/pdf") || b.updatedAt - a.updatedAt);
            const file = candidates[0];
            if (file) out.push({ key: field.key, label: field.label, value: file.name, source: { kind: "dataroom", fileId: file.id, file: file.name, version: file.version } });
            continue;
        }
        if (field.type === "email" || has(/e-?mail|phone|password|linkedin|github|referr|hear about/)) continue;
        if (has(/website|company url|homepage/)) put(profile.links[0]?.url, "profile.links");
        else if (has(/location|city|headquarter|based|\bhq\b/)) put(matchOption(field, profile.location), "profile.location");
        else if (has(/\b(company|startup|organi[sz]ation) name\b/) || q.trim() === "company") put(profile.name, "profile.name");
        else if (has(/one.?liner|tagline|in one (sentence|line)|short description|elevator/)) put(profile.oneLiner, "profile.oneLiner");
        else if (has(/sector|industry|vertical|category/)) put(matchOption(field, profile.sector), "profile.sector");
        else if (has(/\bstage\b/) && !has(/raise|round/)) put(matchOption(field, profile.stage), "profile.stage");
        else if (has(/traction|progress so far|customers|revenue|users/) && field.type === "textarea") put(profile.traction, "profile.traction");
        else if (has(/founders?|team( members)?|co-?founder/) && field.type === "textarea" && profile.team.length) put(profile.team.map((member) => `${member.name} — ${member.role}${member.bio ? `: ${member.bio}` : ""}`).join("\n"), "profile.team");
        else if (has(/how much|raising|amount|target/) && field.type !== "textarea" && raise.targetUsd !== null) put(usd(raise.targetUsd), "raise.targetUsd");
        else if (has(/committed|already raised|soft.?circled/) && raise.committedUsd !== null) put(usd(raise.committedUsd), "raise.committedUsd");
        else if (has(/valuation|cap\b/) && raise.valuationCapUsd !== null) put(usd(raise.valuationCapUsd), "raise.valuationCapUsd");
        else if (has(/instrument|safe|priced|convertible/) && raise.instrument) put(matchOption(field, raise.instrument.replace("_", " ")), "raise.instrument");
        else if (has(/use of (funds|proceeds)|spend the money|use the (money|funds)/)) put(raise.useOfFunds, "raise.useOfFunds");
        else if (has(/\bround\b/)) put(matchOption(field, raise.round), "raise.round");
        else if (has(/\bmrr\b|monthly revenue|monthly recurring/)) {
            const metric = latest(metrics.filter((m) => /\bmrr\b|monthly recurring|monthly revenue/i.test(m.name)));
            if (metric) put(usd(metric.value), `metric:${metric.name}`);
        } else if (has(/burn/)) {
            const metric = latest(metrics.filter((m) => /burn/i.test(m.name)));
            if (metric) put(usd(metric.value), `metric:${metric.name}`);
        } else if (has(/how many (paying )?customers|number of customers/)) {
            const metric = latest(metrics.filter((m) => /customer/i.test(m.name)));
            if (metric) put(usd(metric.value), `metric:${metric.name}`);
        }
    }
    return out;
}

function matchOption(field: FormFieldSpec, value: string | null): string | null {
    if (!value || !field.options.length) return value;
    const v = value.toLowerCase();
    return field.options.find((option) => option.toLowerCase() === v) ?? field.options.find((option) => v.includes(option.toLowerCase()) || option.toLowerCase().includes(v)) ?? null;
}

function latest(metrics: Metric[]): Metric | undefined {
    return [...metrics].sort((a, b) => b.updatedAt - a.updatedAt || b.name.localeCompare(a.name))[0];
}

/** Applies the deterministic proposals to fields that have no answer yet. */
export async function mapFields(store: DomainStore, id: string, actor: Actor): Promise<{ application: Application; mapped: Proposal[] }> {
    const app = await getApplication(store, id);
    const proposals = proposeAnswers(app.fields, { profile: await store.getProfile(), raise: await store.getRaise(), metrics: await store.listMetrics(), files: await listFiles(store) })
        .filter((proposal) => app.answers[proposal.key] === undefined);
    const application = await update(store, id, actor, "application.map", (current) => {
        const answers = { ...current.answers };
        for (const proposal of proposals) {
            const field = current.fields.find((candidate) => candidate.key === proposal.key)!;
            answers[proposal.key] = { value: proposal.value, source: proposal.source, critique: critique(field, proposal.value), updatedAt: Date.now(), updatedBy: actor };
        }
        return { ...current, answers };
    }, { mapped: proposals.map((proposal) => proposal.key) });
    return { application, mapped: proposals };
}

/** Automatic answer checks; the agent adds its own critique on top. */
export function critique(field: FormFieldSpec, value: Answer["value"]): string[] {
    const notes: string[] = [];
    if (typeof value === "string") {
        if (field.maxLength && value.length > field.maxLength) notes.push(`Too long: ${value.length}/${field.maxLength} characters; the form will cut it off.`);
        if (field.type === "textarea" && value.trim().length > 0 && value.trim().length < 40) notes.push("Very short for a long-answer question; add a specific number or example.");
        if (/\b(TBD|TODO|lorem ipsum|\[.*?\])\b/i.test(value)) notes.push("Contains a placeholder.");
        if (field.options.length && !field.options.some((option) => option.toLowerCase() === value.toLowerCase())) notes.push(`Not one of the form's options (${field.options.slice(0, 6).join(", ")}).`);
        if (["number"].includes(field.type) && value !== "" && !Number.isFinite(Number(value))) notes.push("The form expects a number.");
    }
    return notes;
}

/**
 * Sets one answer with its provenance. A profile source must name a recorded fact, a data room
 * source an existing file, a founder source the founder's own words — nothing else is accepted.
 */
export async function setAnswer(store: DomainStore, id: string, input: { key: string; value: unknown; source: unknown; critique?: string[] }, actor: Actor): Promise<{ application: Application; answer: Answer }> {
    const value = answerValueSchema.parse(input.value);
    const source = answerSourceSchema.parse(input.source);
    await verifySource(store, source);
    let answer!: Answer;
    const application = await update(store, id, actor, "application.answer", (app) => {
        const field = app.fields.find((candidate) => candidate.key === input.key);
        if (!field) throw new Error(`The form has no field “${input.key}”. Use the keys from applications_map_fields.`);
        if (app.status === "awaiting_approval" || app.status === "submitted" || app.status === "outcome") throw new Error(`This application is ${app.status.replace("_", " ")}; answers are locked.`);
        answer = { value, source, critique: [...critique(field, value), ...(input.critique ?? []).map((note) => note.slice(0, 500)).slice(0, 5)], updatedAt: Date.now(), updatedBy: actor };
        return { ...app, answers: { ...app.answers, [input.key]: answer } };
    }, { key: input.key, source });
    return { application, answer };
}

/** Founder edits on the Applications page: their own words are the source. */
export async function founderAnswer(store: DomainStore, id: string, key: string, value: Answer["value"]): Promise<Application> {
    return (await setAnswer(store, id, { key, value, source: { kind: "founder", quote: typeof value === "string" ? value.slice(0, 2000) || "(cleared)" : JSON.stringify(value) } }, "founder")).application;
}

async function verifySource(store: DomainStore, source: AnswerSource): Promise<void> {
    if (source.kind === "founder") return;
    if (source.kind === "dataroom") {
        const files = await listFiles(store);
        if (!files.some((file) => file.id === source.fileId)) throw new Error(`No data room file ${source.fileId}. Use dataroom_list.`);
        return;
    }
    const [scope, name] = source.field.split(/[.:]/, 2) as [string, string | undefined];
    const known = scope === "profile" ? (await store.getProfile())[name as keyof CompanyProfile]
        : scope === "raise" ? (await store.getRaise())[name as keyof Raise]
        : scope === "metric" ? (await store.listMetrics()).find((metric) => metric.name === source.field.slice("metric:".length))
        : undefined;
    const empty = known === undefined || known === null || (Array.isArray(known) && known.length === 0);
    if (empty) throw new Error(`“${source.field}” is not a recorded founder fact. Use profile.<field>, raise.<field> or metric:<name> that has a value, a data room file, or ask the founder.`);
}

// ── Submit and outcome ─────────────────────────────────────────────────────

/** Links the browser's submit approval to the application and lists answers the page doesn't match. */
export async function linkSubmit(store: DomainStore, id: string, approvalId: string, liveFields: Array<{ name: string; type: string; value: unknown }>, actor: Actor): Promise<{ application: Application; mismatches: string[]; gaps: string[] }> {
    const app = await getApplication(store, id);
    const mismatches: string[] = [];
    for (const field of app.fields) {
        const answer = app.answers[field.key];
        const live = liveFields.find((candidate) => candidate.name === field.key);
        if (!answer || !live || field.type === "file") continue;
        const want = Array.isArray(answer.value) ? answer.value.join(",") : String(answer.value);
        const have = Array.isArray(live.value) ? live.value.join(",") : String(live.value);
        if (want.trim() !== have.trim()) mismatches.push(field.label || field.key);
    }
    const application = await update(store, id, actor, "application.submit_requested", (current) => ({ ...current, status: "awaiting_approval", approvalId }), { approvalId, mismatches });
    return { application, mismatches, gaps: applicationGaps(app).filter((field) => field.required).map((field) => field.label || field.key) };
}

/**
 * Settles the application linked to a submit approval: submitted only after Switchyard observed the
 * approved click go through; rejected or failed requests go back to filling. Founder edits made in
 * the approval become the recorded answers.
 */
export async function onSubmitSettled(store: DomainStore, approval: Approval): Promise<void> {
    if (approval.kind !== "submit" || !["succeeded", "failed", "rejected"].includes(approval.status)) return;
    const rows = await store.query("select id from applications where approval_id = ?", [approval.id]);
    const id = rows.rows[0] ? String(rows.rows[0].id) : null;
    if (!id) return;
    const payload = approval.payload as { url?: string; title?: string; form?: { fields: Array<{ name: string; value: unknown }> } | null } | null;
    const detail = await approvalDetail(store, approval.id);
    await update(store, id, "founder", `application.${approval.status}`, (app) => {
        if (app.approvalId !== approval.id) return app;
        if (approval.status !== "succeeded") return { ...app, status: "filling", approvalId: null, note: approval.status === "rejected" ? `Submit rejected${approval.note ? `: ${approval.note}` : ""}` : "Submit approved but not performed: the page no longer matched." };
        const answers = { ...app.answers };
        for (const field of payload?.form?.fields ?? []) {
            const current = answers[field.name];
            const value = answerValueSchema.safeParse(field.value);
            if (current && value.success && JSON.stringify(current.value) !== JSON.stringify(value.data) && !Array.isArray(value.data)) {
                answers[field.name] = { ...current, value: value.data, source: { kind: "founder", quote: `Edited at approval: ${String(value.data).slice(0, 1900)}` }, updatedAt: Date.now(), updatedBy: "founder" };
            }
        }
        return { ...app, answers, status: "submitted", submittedAt: Date.now(), evidence: { url: detail?.url ?? payload?.url ?? app.formUrl, title: detail?.title ?? payload?.title ?? "" }, note: null };
    }, { approvalId: approval.id, status: approval.status });
}

export async function setOutcome(store: DomainStore, id: string, outcome: ApplicationOutcome, note: string | null, actor: Actor): Promise<Application> {
    const parsed = outcomeSchema.parse(outcome);
    return await update(store, id, actor, "application.outcome", (app) => {
        if (app.status !== "submitted" && app.status !== "outcome" && parsed !== "withdrawn") throw new Error("Record an outcome after the application was submitted.");
        return { ...app, status: "outcome", outcome: parsed, note: note?.slice(0, 1000) ?? app.note };
    }, { outcome: parsed, note });
}

export async function deleteApplication(store: DomainStore, id: string): Promise<void> {
    await store.transaction(async (tx) => {
        await tx.execute({ sql: "delete from applications where id = ?", args: [id] });
        await audit(tx, "founder", "application.delete", `application:${id}`, {});
    });
    await emit(store);
}

// ── Internals ──────────────────────────────────────────────────────────────

async function approvalDetail(store: DomainStore, approvalId: string): Promise<{ url?: string; title?: string } | null> {
    const rows = await store.query("select detail from audit_events where entity = ? and action = 'approval.succeeded' order by id desc limit 1", [`approval:${approvalId}`]);
    return rows.rows[0] ? (JSON.parse(String(rows.rows[0].detail)) as { url?: string; title?: string }) : null;
}

async function save(store: DomainStore, app: Application, actor: Actor, action: string, detail: unknown): Promise<Application> {
    await store.transaction(async (tx) => {
        await put(tx, app);
        await audit(tx, actor, action, `application:${app.id}`, detail);
    });
    await emit(store);
    return app;
}

async function update(store: DomainStore, id: string, actor: Actor, action: string, change: (app: Application) => Application, detail: unknown): Promise<Application> {
    const app = await store.transaction(async (tx) => {
        const rows = await tx.execute({ sql: "select data from applications where id = ?", args: [id] });
        if (!rows.rows[0]) throw new Error(`No application with id ${id}.`);
        const current = JSON.parse(String(rows.rows[0].data)) as Application;
        const next = change(current);
        if (next === current) return current;
        const stamped = { ...next, updatedAt: Date.now() };
        await put(tx, stamped);
        await audit(tx, actor, action, `application:${id}`, detail);
        return stamped;
    });
    await emit(store);
    return app;
}

async function put(tx: Transaction, app: Application): Promise<void> {
    await tx.execute({
        sql: "insert into applications (id, program_id, approval_id, data, updated_at) values (?, ?, ?, ?, ?) on conflict(id) do update set program_id = excluded.program_id, approval_id = excluded.approval_id, data = excluded.data, updated_at = excluded.updated_at",
        args: [app.id, app.programId, app.approvalId, JSON.stringify(app), app.updatedAt],
    });
}

async function emit(store: DomainStore): Promise<void> {
    store.emit({ type: "applications", applications: await listApplications(store) });
}
