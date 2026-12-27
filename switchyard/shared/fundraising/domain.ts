import { z } from "zod";
import type { GraphChange } from "./graph";
import type { DeckState, DeckSummary } from "./deck";
import type { Share } from "./share";
import type { DataroomSnapshot } from "./dataroom";
import type { Application } from "./applications";

const text = (max: number) => z.string().trim().max(max);
const money = z.number().nonnegative().max(1e13);

/** Who made a change: the founder by hand, or an agent session (session ID). */
export const actorSchema = z.union([z.literal("founder"), z.string().regex(/^agent:[a-z0-9]{1,64}$/)]);
export type Actor = z.infer<typeof actorSchema>;

export const companyProfileSchema = z.object({
    name: text(120).nullable(),
    oneLiner: text(280).nullable(),
    sector: text(120).nullable(),
    stage: text(60).nullable(),
    location: text(120).nullable(),
    traction: text(2000).nullable(),
    team: z.array(z.object({ name: text(120), role: text(120), bio: text(600).nullable().default(null) })).max(30),
    links: z.array(z.object({ label: text(60), url: z.url().max(500) })).max(20),
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;
export const companyProfilePatchSchema = companyProfileSchema.partial();

export const instrumentSchema = z.enum(["safe", "priced", "convertible_note", "other"]);
export const raiseSchema = z.object({
    round: text(60).nullable(),
    targetUsd: money.nullable(),
    committedUsd: money.nullable(),
    instrument: instrumentSchema.nullable(),
    valuationCapUsd: money.nullable(),
    useOfFunds: text(2000).nullable(),
    timeline: text(500).nullable(),
});
export type Raise = z.infer<typeof raiseSchema>;
export const raisePatchSchema = raiseSchema.partial();

export const metricInputSchema = z.object({
    name: text(60).min(1),
    value: z.number().finite(),
    unit: text(20).nullable().default(null),
    period: text(40).nullable().default(null),
    note: text(500).nullable().default(null),
});
export const metricSchema = metricInputSchema.extend({ updatedAt: z.number(), updatedBy: actorSchema });
export type Metric = z.infer<typeof metricSchema>;

export const emptyProfile: CompanyProfile = { name: null, oneLiner: null, sector: null, stage: null, location: null, traction: null, team: [], links: [] };
export const emptyRaise: Raise = { round: null, targetUsd: null, committedUsd: null, instrument: null, valuationCapUsd: null, useOfFunds: null, timeline: null };

export const approvalKindSchema = z.enum(["submit", "send", "post", "share", "accept", "test"]);
export const approvalStatusSchema = z.enum(["pending", "approved", "executing", "succeeded", "failed", "rejected", "cancelled", "expired"]);
export const approvalSchema = z.object({
    id: z.string(),
    kind: approvalKindSchema,
    target: z.string(),
    summary: z.string(),
    payload: z.unknown(),
    payloadHash: z.string(),
    riskNotes: z.array(z.string()),
    sessionId: z.string().nullable(),
    status: approvalStatusSchema,
    note: z.string().nullable(),
    createdAt: z.number(),
    resolvedAt: z.number().nullable(),
    resolvedBy: actorSchema.nullable(),
});
export type Approval = z.infer<typeof approvalSchema>;

export const decideApprovalRequestSchema = z.object({
    id: z.string().min(1).max(64),
    decision: z.enum(["approve", "reject"]),
    note: text(2000).nullable().default(null),
    /** Present when the founder edited the payload; approving it binds the new hash. */
    payload: z.unknown().optional(),
});
export type DecideApprovalRequest = z.infer<typeof decideApprovalRequestSchema>;

export const auditEventSchema = z.object({
    id: z.number(),
    at: z.number(),
    actor: actorSchema,
    action: z.string(),
    entity: z.string(),
    detail: z.unknown(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

export interface DomainSnapshot {
    profile: CompanyProfile;
    raise: Raise;
    metrics: Metric[];
    approvals: Approval[];
}

export type DomainEvent =
    | { type: "profile"; profile: CompanyProfile; actor: Actor }
    | { type: "raise"; raise: Raise; actor: Actor }
    | { type: "metrics"; metrics: Metric[]; actor: Actor }
    | { type: "approval"; approval: Approval }
    | { type: "graph"; change: GraphChange; actor: Actor | null }
    | { type: "deck"; state: DeckState; actor: Actor }
    | { type: "deck.shares"; shares: Share[] }
    | { type: "deck.list"; decks: DeckSummary[] }
    | { type: "pipeline"; actor: Actor | null }
    | { type: "dataroom"; snapshot: DataroomSnapshot }
    | { type: "applications"; applications: Application[] };
