import { z } from "zod";
import { STAGES, STAGE_LABEL, committedTotal, followUpDue, interactionKindSchema, isOverdue, lastTouch, stageSchema, type PipelineCard, type PipelineSnapshot } from "@shared/pipeline";
import type { DomainStore } from "../../store/domain";
import { logInteraction, moveCard, pipelineSnapshot, updateCard } from "../../pipeline/pipeline";
import type { DefineTool } from "./types";

const cardId = z.string().min(1).max(64).describe("The pipeline card id, which is the investor's graph id (investors_search).");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString().slice(0, 10));

export function registerPipelineTools(tool: DefineTool, store: DomainStore): void {
    tool(
        "pipeline_get",
        `Read the founder's fundraising pipeline: one card per investor with stage (${STAGES.join(" → ")}), owner, committed amount, next step, last touch, follow-up due date, overdue flag, outreach drafts and the interaction log. Filter by investor, stage or overdue.`,
        { investorId: z.string().max(64).optional(), stage: stageSchema.optional(), overdueOnly: z.boolean().default(false), logLimit: z.number().int().min(0).max(200).default(10) },
        async ({ investorId, stage, overdueOnly, logLimit }) => {
            const snapshot = await pipelineSnapshot(store);
            const raise = await store.getRaise();
            const cards = snapshot.cards.filter((card) => (!investorId || card.id === investorId) && (!stage || card.stage === stage) && (!overdueOnly || isOverdue(card)));
            return {
                raise: { targetUsd: raise.targetUsd, committedUsd: committedTotal(snapshot.cards) },
                counts: Object.fromEntries(STAGES.map((s) => [s, snapshot.cards.filter((card) => card.stage === s).length])),
                cards: cards.map((card) => present(card, snapshot, logLimit)),
            };
        },
    );
    tool(
        "pipeline_move",
        "Move an investor's card to a stage (adds the investor from the graph if it is not in the pipeline yet). Moving to committed takes amountUsd; committed amounts roll up into the raise. Only record what the founder told you or what Switchyard observed.",
        { investorId: cardId, stage: stageSchema, amountUsd: z.number().nonnegative().optional().describe("Committed amount in whole USD (committed / term_sheet)."), note: z.string().trim().max(300).optional().describe("Why, in a few words.") },
        async ({ investorId, stage, amountUsd, note }, actor) => brief(await moveCard(store, { id: investorId, stage, amountUsd, note: note ?? null }, actor)),
    );
    tool(
        "pipeline_add_note",
        "Add a note or log an interaction (email, message, call, meeting, intro, prep brief) on an investor's card. Calls, meetings and emails count as touches for follow-up timing. Only log what happened.",
        { investorId: cardId, kind: interactionKindSchema.exclude(["stage", "outreach"]).default("note"), text: z.string().trim().min(1).max(4000), date: day.optional().describe("When it happened (default now).") },
        async ({ investorId, kind, text, date }, actor) => brief(await logInteraction(store, { id: investorId, kind, text, at: date ? Date.parse(`${date}T12:00:00`) : undefined }, actor)),
    );
    tool(
        "pipeline_set_next_step",
        "Set (or clear with text null) the next step on an investor's card, with an optional due date and owner. Overdue cards are the ones follow-ups work through.",
        { investorId: cardId, text: z.string().trim().min(1).max(300).nullable(), due: day.optional(), owner: z.string().trim().max(120).optional() },
        async ({ investorId, text, due, owner }, actor) => brief(await updateCard(store, { id: investorId, nextStep: text ? { text, due: due ?? null } : null, ...(owner !== undefined ? { owner } : {}) }, actor)),
    );
}

function brief(card: PipelineCard) {
    return { id: card.id, name: card.name, stage: card.stage, amountUsd: card.amountUsd, nextStep: card.nextStep, followUpDue: iso(followUpDue(card)), overdue: isOverdue(card) };
}

function present(card: PipelineCard, snapshot: PipelineSnapshot, logLimit: number) {
    const drafts = snapshot.drafts.filter((draft) => draft.investorId === card.id);
    return {
        ...brief(card),
        stageLabel: STAGE_LABEL[card.stage],
        owner: card.owner,
        lastTouch: iso(lastTouch(card)),
        drafts: drafts.map((draft) => ({ id: draft.id, intent: draft.intent, channel: draft.channel, recipient: draft.recipientName, step: draft.sequenceStep, status: draft.status, subject: draft.subject, sentAt: iso(draft.sentAt) })),
        log: card.log.slice(-logLimit).map((entry) => ({ date: iso(entry.at), kind: entry.kind, by: entry.actor === "founder" ? "founder" : "agent", text: entry.text })),
    };
}
