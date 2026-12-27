import { z } from "zod";
import type { Actor } from "./domain";

export const applicationStatusSchema = z.enum(["draft", "filling", "awaiting_approval", "submitted", "outcome"]);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;
export const outcomeSchema = z.enum(["accepted", "interview", "waitlisted", "rejected", "withdrawn"]);
export type ApplicationOutcome = z.infer<typeof outcomeSchema>;

/** One question of the live form, as captured from the page (name is the form field's name/id). */
export const formFieldSpecSchema = z.object({
    key: z.string().min(1).max(200),
    label: z.string().max(500),
    type: z.string().max(40),
    required: z.boolean(),
    maxLength: z.number().int().positive().nullable(),
    options: z.array(z.string().max(200)).max(200),
    section: z.string().max(200).nullable(),
});
export type FormFieldSpec = z.infer<typeof formFieldSpecSchema>;

/**
 * Where an answer about the company came from. Only three sources are allowed: a recorded founder
 * fact (profile, raise or metric), a data room file, or the founder's own words in a conversation.
 */
export const answerSourceSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("profile"), field: z.string().min(1).max(120).describe('e.g. "profile.oneLiner", "raise.targetUsd", "metric:MRR Oct"') }),
    z.object({ kind: z.literal("dataroom"), fileId: z.string().regex(/^[a-f0-9]{16}$/), file: z.string().max(200).optional(), version: z.number().int().positive().optional(), excerpt: z.string().max(600).optional() }),
    z.object({ kind: z.literal("founder"), quote: z.string().trim().min(1).max(2000).describe("The founder's own words that this answer uses.") }),
]);
export type AnswerSource = z.infer<typeof answerSourceSchema>;

export const answerValueSchema = z.union([z.string().max(20_000), z.boolean(), z.array(z.string().max(500)).max(50)]);

export interface Answer {
    value: string | boolean | string[];
    source: AnswerSource;
    /** Quality notes: automatic checks plus the agent's own critique. */
    critique: string[];
    updatedAt: number;
    updatedBy: Actor;
}

export interface Application {
    id: string;
    programId: string | null;
    programName: string;
    formUrl: string;
    status: ApplicationStatus;
    outcome: ApplicationOutcome | null;
    fields: FormFieldSpec[];
    answers: Record<string, Answer>;
    approvalId: string | null;
    submittedAt: number | null;
    evidence: { url: string; title: string } | null;
    note: string | null;
    createdAt: number;
    updatedAt: number;
}

export interface ProgramSummary {
    id: string;
    name: string;
    programType: string | null;
    website: string | null;
    deadline: string | null;
    deadlineSource: string | null;
    amountUsd: number | null;
    location: string | null;
}

export interface ApplicationsSnapshot {
    applications: Application[];
    programs: ProgramSummary[];
}

export interface ApplicationsBridge {
    snapshot(): Promise<ApplicationsSnapshot>;
    setAnswer(input: { id: string; key: string; value: string | boolean | string[] }): Promise<Application>;
    setOutcome(input: { id: string; outcome: ApplicationOutcome; note?: string | null }): Promise<Application>;
    remove(id: string): Promise<void>;
}

/** Fields still needing an answer: required ones first. File fields count; hidden ones never do. */
export function applicationGaps(app: Pick<Application, "fields" | "answers">): FormFieldSpec[] {
    const empty = (key: string) => {
        const value = app.answers[key]?.value;
        return value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    };
    return app.fields.filter((field) => empty(field.key) && field.type !== "checkbox").sort((a, b) => Number(b.required) - Number(a.required));
}

/** "closes in 9 days", "closes today", "closed 3 days ago"; month/year-only deadlines stay coarse. */
export function deadlineBadge(deadline: string | null | undefined, now = Date.now()): { label: string; tone: "urgent" | "soon" | "later" | "past" } | null {
    if (!deadline) return null;
    const [y, m, d] = deadline.split("-").map(Number);
    if (!y) return null;
    const today = new Date(now);
    const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    if (!m) return y < today.getFullYear() ? { label: `closed ${y}`, tone: "past" } : { label: `closes ${y}`, tone: "later" };
    if (!d) {
        const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
        return Date.UTC(y, m, 0) < start ? { label: `closed ${month} ${y}`, tone: "past" } : { label: `closes ${month} ${y}`, tone: "later" };
    }
    const days = Math.round((Date.UTC(y, m - 1, d) - start) / 86_400_000);
    if (days < 0) return { label: `closed ${-days} day${days === -1 ? "" : "s"} ago`, tone: "past" };
    if (days === 0) return { label: "closes today", tone: "urgent" };
    if (days === 1) return { label: "closes tomorrow", tone: "urgent" };
    return { label: `closes in ${days} days`, tone: days <= 7 ? "urgent" : days <= 30 ? "soon" : "later" };
}
