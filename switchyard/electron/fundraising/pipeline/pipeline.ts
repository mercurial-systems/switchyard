import { randomUUID } from "node:crypto";
import type { Transaction } from "@libsql/client";
import { graphNodeSchema } from "@investors";
import { raiseSchema, type Actor, type Raise } from "@shared/domain";
import {
    STAGE_LABEL,
    committedTotal,
    nextStepSchema,
    outreachDraftSchema,
    pipelineCardSchema,
    stageSchema,
    interactionKindSchema,
    type Interaction,
    type InteractionKind,
    type NextStep,
    type PipelineCard,
    type PipelineSnapshot,
    type Stage,
} from "@shared/pipeline";
import { audit, type DomainStore } from "../store/domain";

export function newId(): string {
    return randomUUID().replaceAll("-", "").slice(0, 20);
}

export async function pipelineSnapshot(store: DomainStore): Promise<PipelineSnapshot> {
    const [cards, drafts] = await Promise.all([
        store.query("select data from pipeline_cards order by updated_at desc"),
        store.query("select data from outreach_drafts order by updated_at desc"),
    ]);
    return {
        cards: cards.rows.map((row) => pipelineCardSchema.parse(JSON.parse(String(row.data)))),
        drafts: drafts.rows.map((row) => outreachDraftSchema.parse(JSON.parse(String(row.data)))),
    };
}

export async function getCard(store: DomainStore, id: string): Promise<PipelineCard | null> {
    const row = (await store.query("select data from pipeline_cards where id = ?", [id])).rows[0];
    return row ? pipelineCardSchema.parse(JSON.parse(String(row.data))) : null;
}

export async function cardIn(tx: Transaction, id: string): Promise<PipelineCard | null> {
    const row = (await tx.execute({ sql: "select data from pipeline_cards where id = ?", args: [id] })).rows[0];
    return row ? pipelineCardSchema.parse(JSON.parse(String(row.data))) : null;
}

export async function putCard(tx: Transaction, card: PipelineCard): Promise<PipelineCard> {
    const next = pipelineCardSchema.parse({ ...card, updatedAt: Date.now() });
    await tx.execute({ sql: "insert into pipeline_cards (id, data, updated_at) values (?, ?, ?) on conflict(id) do update set data = excluded.data, updated_at = excluded.updated_at", args: [next.id, JSON.stringify(next), next.updatedAt] });
    return next;
}

export function entry(actor: Actor, kind: InteractionKind, text: string, at = Date.now()): Interaction {
    return { id: newId(), at, actor, kind, text: text.slice(0, 4000) };
}

/** The card for an investor in the graph, created at `stage` if it is not in the pipeline yet. */
export async function ensureCardIn(tx: Transaction, investorId: string, actor: Actor, stage: Stage = "researching"): Promise<{ card: PipelineCard; created: boolean }> {
    const existing = await cardIn(tx, investorId);
    if (existing) return { card: existing, created: false };
    const row = (await tx.execute({ sql: "select data from graph_nodes where id = ?", args: [investorId] })).rows[0];
    if (!row) throw new Error(`No investor with id ${investorId} in the graph. Find it with investors_search, or add it to the graph first.`);
    const node = graphNodeSchema.parse(JSON.parse(String(row.data)));
    const now = Date.now();
    const card = await putCard(tx, { id: node.id, name: node.name, stage, owner: null, amountUsd: null, nextStep: null, log: [entry(actor, "stage", `Added to the pipeline in ${STAGE_LABEL[stage]}`, now)], createdAt: now, updatedAt: now });
    await audit(tx, actor, "pipeline.add", `pipeline:${card.id}`, { name: card.name, stage });
    return { card, created: true };
}

/**
 * Committed cards are the raise's committed total: whenever a change touches a committed card,
 * the raise document is rewritten in the same transaction. Returns the new raise, or null if untouched.
 */
async function rollUp(tx: Transaction, store: DomainStore, actor: Actor): Promise<Raise | null> {
    const rows = await tx.execute("select data from pipeline_cards");
    const total = committedTotal(rows.rows.map((row) => pipelineCardSchema.parse(JSON.parse(String(row.data)))));
    const current = await store.getRaise(tx);
    if (current.committedUsd === total) return null;
    const raise = raiseSchema.parse({ ...current, committedUsd: total });
    await tx.execute({ sql: "insert into documents (kind, data, updated_at, updated_by) values ('raise', ?, ?, ?) on conflict(kind) do update set data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by", args: [JSON.stringify(raise), Date.now(), actor] });
    await audit(tx, actor, "raise.rollup", "raise", { committedUsd: total, from: "pipeline" });
    return raise;
}

/** One pipeline mutation: runs `work` on the card in a transaction, rolls up commitments, emits after commit. */
async function mutate(store: DomainStore, id: string, actor: Actor, work: (card: PipelineCard, tx: Transaction) => Promise<PipelineCard>, create?: Stage): Promise<PipelineCard> {
    let raise: Raise | null = null;
    const card = await store.transaction(async (tx) => {
        const current = create ? (await ensureCardIn(tx, id, actor, create)).card : await cardIn(tx, id);
        if (!current) throw new Error(`No pipeline card ${id}. Add the investor with pipeline_move (investorId + stage) first.`);
        const next = await putCard(tx, await work(current, tx));
        if (current.stage === "committed" || next.stage === "committed") raise = await rollUp(tx, store, actor);
        return next;
    });
    store.emit({ type: "pipeline", actor });
    if (raise) store.emit({ type: "raise", raise, actor });
    return card;
}

export async function addCard(store: DomainStore, investorId: string, stage: Stage, actor: Actor): Promise<PipelineCard> {
    return await mutate(store, investorId, actor, async (card) => card, stage);
}

/** Moves a card (creating it for a graph investor if needed). Moving to Committed takes the amount. */
export async function moveCard(store: DomainStore, input: { id: string; stage: Stage; amountUsd?: number | null; note?: string | null }, actor: Actor): Promise<PipelineCard> {
    const stage = stageSchema.parse(input.stage);
    return await mutate(store, input.id, actor, async (card, tx) => {
        const amountUsd = input.amountUsd === undefined ? card.amountUsd : input.amountUsd;
        if (card.stage === stage && amountUsd === card.amountUsd) return card;
        const log = [...card.log];
        if (card.stage !== stage) log.push(entry(actor, "stage", `${STAGE_LABEL[card.stage]} → ${STAGE_LABEL[stage]}${input.note ? `: ${input.note}` : ""}`));
        if (amountUsd !== card.amountUsd) log.push(entry(actor, "note", `Amount ${amountUsd === null ? "cleared" : `set to $${amountUsd.toLocaleString("en-US")}`}`));
        await audit(tx, actor, "pipeline.move", `pipeline:${card.id}`, { from: card.stage, to: stage, amountUsd, note: input.note ?? null });
        return { ...card, stage, amountUsd, log };
    }, "researching");
}

export async function updateCard(store: DomainStore, input: { id: string; owner?: string | null; amountUsd?: number | null; nextStep?: NextStep | null }, actor: Actor): Promise<PipelineCard> {
    const nextStep = input.nextStep === undefined || input.nextStep === null ? input.nextStep : nextStepSchema.parse(input.nextStep);
    return await mutate(store, input.id, actor, async (card, tx) => {
        const next = { ...card, ...(input.owner !== undefined ? { owner: input.owner?.trim() || null } : {}), ...(input.amountUsd !== undefined ? { amountUsd: input.amountUsd } : {}), ...(nextStep !== undefined ? { nextStep } : {}) };
        if (nextStep !== undefined) next.log = [...card.log, entry(actor, "note", nextStep ? `Next step: ${nextStep.text}${nextStep.due ? ` (due ${nextStep.due})` : ""}` : "Next step cleared")];
        await audit(tx, actor, "pipeline.update", `pipeline:${card.id}`, { owner: input.owner, amountUsd: input.amountUsd, nextStep });
        return next;
    });
}

export async function logInteraction(store: DomainStore, input: { id: string; kind: InteractionKind; text: string; at?: number }, actor: Actor): Promise<PipelineCard> {
    const kind = interactionKindSchema.parse(input.kind);
    if (kind === "stage" || kind === "outreach") throw new Error("Stage moves and outreach are logged by Switchyard itself.");
    return await mutate(store, input.id, actor, async (card, tx) => {
        const item = entry(actor, kind, input.text.trim(), input.at ?? Date.now());
        await audit(tx, actor, "pipeline.log", `pipeline:${card.id}`, item);
        return { ...card, log: [...card.log, item] };
    });
}
