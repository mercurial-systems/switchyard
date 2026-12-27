import { z } from "zod";
import { actorSchema } from "./domain";

const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

export const STAGES = ["researching", "targeted", "intro_requested", "contacted", "meeting", "diligence", "term_sheet", "committed", "passed"] as const;
export const stageSchema = z.enum(STAGES);
export type Stage = z.infer<typeof stageSchema>;
export const STAGE_LABEL: Record<Stage, string> = {
    researching: "Researching",
    targeted: "Targeted",
    intro_requested: "Intro requested",
    contacted: "Contacted",
    meeting: "Meeting",
    diligence: "Diligence",
    term_sheet: "Term sheet",
    committed: "Committed",
    passed: "Passed",
};

/**
 * Days without a touch before a card in this stage is due a follow-up. Null: no cadence (not
 * started yet, or finished).
 */
// ponytail: fixed cadences; make them a founder setting if anyone asks.
export const CADENCE_DAYS: Record<Stage, number | null> = {
    researching: null,
    targeted: 14,
    intro_requested: 5,
    contacted: 7,
    meeting: 5,
    diligence: 7,
    term_sheet: 3,
    committed: null,
    passed: null,
};

export const interactionKindSchema = z.enum(["note", "email", "message", "call", "meeting", "intro", "stage", "outreach", "prep"]);
export type InteractionKind = z.infer<typeof interactionKindSchema>;
/** Kinds that are contact with the investor (or the person introducing you); notes and stage moves are not. */
export const TOUCH_KINDS: ReadonlySet<InteractionKind> = new Set(["email", "message", "call", "meeting", "intro"]);

export const interactionSchema = z.object({
    id: z.string(),
    at: z.number().int(),
    actor: actorSchema,
    kind: interactionKindSchema,
    text: text(4000).min(1),
});
export type Interaction = z.infer<typeof interactionSchema>;

export const nextStepSchema = z.object({ text: text(300).min(1), due: day.nullable() });
export type NextStep = z.infer<typeof nextStepSchema>;

/** One investor's place in the raise. The id is the investor's graph node id: one card per investor. */
export const pipelineCardSchema = z.object({
    id: z.string().min(1).max(64),
    name: text(200).min(1),
    stage: stageSchema,
    owner: text(120).nullable(),
    /** Committed (or term-sheet) amount in USD; committed cards roll up into the raise. */
    amountUsd: z.number().nonnegative().max(1e13).nullable(),
    nextStep: nextStepSchema.nullable(),
    log: z.array(interactionSchema).max(2000),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
});
export type PipelineCard = z.infer<typeof pipelineCardSchema>;

export const channelSchema = z.enum(["email", "linkedin", "other"]);
export type Channel = z.infer<typeof channelSchema>;
export const intentSchema = z.enum(["intro_request", "cold", "follow_up"]);
export type Intent = z.infer<typeof intentSchema>;
export const INTENT_LABEL: Record<Intent, string> = { intro_request: "Intro request", cold: "Cold email", follow_up: "Follow-up" };
/** How an approved message leaves: the founder's mail client, the founder's signed-in site in Runway's browser, or by hand. */
export const viaSchema = z.enum(["mailto", "browser", "manual"]);
export type Via = z.infer<typeof viaSchema>;
export const draftStatusSchema = z.enum(["draft", "pending_approval", "approved", "opened", "sent", "rejected", "failed"]);
export type DraftStatus = z.infer<typeof draftStatusSchema>;

export const outreachDraftSchema = z.object({
    id: z.string(),
    /** The pipeline card / investor this outreach is about. */
    investorId: z.string().min(1).max(64),
    /** Graph node of the person it goes to (the connector for an intro request), when known. */
    recipientId: z.string().max(64).nullable(),
    recipientName: text(200).min(1),
    /** Email address, LinkedIn profile URL or handle. Required before a send can be requested. */
    to: text(300).nullable(),
    channel: channelSchema,
    intent: intentSchema,
    subject: text(300).nullable(),
    body: text(8000).min(1),
    sequenceStep: z.number().int().min(1).max(20),
    status: draftStatusSchema,
    via: viaSchema.nullable(),
    approvalId: z.string().nullable(),
    /** The founder's note on rejection, or why sending failed. */
    note: text(2000).nullable(),
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
    sentAt: z.number().int().nullable(),
});
export type OutreachDraft = z.infer<typeof outreachDraftSchema>;

/** The exact thing the founder approves for a send. Editing it re-hashes the approval. */
export const sendPayloadSchema = z.object({
    channel: channelSchema,
    via: viaSchema,
    to: text(300).min(1),
    subject: text(300).nullable(),
    body: text(8000).min(1),
});
export type SendPayload = z.infer<typeof sendPayloadSchema>;

export interface PipelineSnapshot {
    cards: PipelineCard[];
    drafts: OutreachDraft[];
}

export function lastTouch(card: PipelineCard): number | null {
    let latest: number | null = null;
    for (const entry of card.log) if (TOUCH_KINDS.has(entry.kind) && (latest === null || entry.at > latest)) latest = entry.at;
    return latest;
}

const DAY = 86_400_000;

/**
 * When the card next needs the founder: its next step's due date, else the stage cadence after the
 * last touch (or after it entered the stage, when nobody has been contacted yet). Null: nothing due.
 */
export function followUpDue(card: PipelineCard): number | null {
    if (card.nextStep?.due) return Date.parse(`${card.nextStep.due}T23:59:59`);
    const cadence = CADENCE_DAYS[card.stage];
    if (cadence === null) return null;
    const enteredStage = card.log.findLast((entry) => entry.kind === "stage")?.at ?? card.createdAt;
    return Math.max(lastTouch(card) ?? 0, enteredStage) + cadence * DAY;
}

export function isOverdue(card: PipelineCard, now = Date.now()): boolean {
    const due = followUpDue(card);
    return due !== null && due < now && card.stage !== "committed" && card.stage !== "passed";
}

export function committedTotal(cards: PipelineCard[]): number {
    return cards.reduce((sum, card) => sum + (card.stage === "committed" ? card.amountUsd ?? 0 : 0), 0);
}

/** Where a successful send moves the card: forward only, never back. */
export function stageAfterSend(stage: Stage, intent: Intent): Stage {
    const target: Stage | null = intent === "intro_request" ? "intro_requested" : intent === "cold" ? "contacted" : null;
    if (!target || stage === "passed") return stage;
    return STAGES.indexOf(target) > STAGES.indexOf(stage) ? target : stage;
}

export function mailtoUrl(payload: Pick<SendPayload, "to" | "subject" | "body">): string {
    const query = [payload.subject ? `subject=${encodeURIComponent(payload.subject)}` : null, `body=${encodeURIComponent(payload.body)}`].filter(Boolean).join("&");
    return `mailto:${encodeURIComponent(payload.to).replace(/%40/g, "@")}?${query}`;
}

export interface PipelineBridge {
    snapshot(): Promise<PipelineSnapshot>;
    add(input: { investorId: string; stage?: Stage }): Promise<PipelineCard>;
    move(input: { id: string; stage: Stage; amountUsd?: number | null }): Promise<PipelineCard>;
    update(input: { id: string; owner?: string | null; amountUsd?: number | null; nextStep?: NextStep | null }): Promise<PipelineCard>;
    log(input: { id: string; kind: InteractionKind; text: string }): Promise<PipelineCard>;
    saveDraft(input: Record<string, unknown>): Promise<OutreachDraft>;
    requestSend(input: { draftId: string; via?: Via }): Promise<OutreachDraft>;
    markSent(draftId: string): Promise<OutreachDraft>;
}
