import { randomBytes } from "node:crypto";
import type { Transaction } from "@libsql/client";
import type { Actor, Metric } from "@shared/domain";
import {
    critiqueInputSchema,
    deckActionSchema,
    deckSchema,
    type Critique,
    type Deck,
    type DeckAction,
    type DeckExport,
    type DeckState,
    type DeckSummary,
    type DeckVersionSummary,
    type Slide,
} from "@shared/deck";
import { checkContent, layoutSlots, type SlotSpec } from "@shared/presenton/slots";
import type { PresentonTemplate } from "@shared/presenton/templates";
import { audit, type DomainStore } from "../store/domain";
import { loadTemplate } from "./templates";

/**
 * Deck domain actions. A deck's first version is its creation; every later edit — founder or
 * agent — writes one immutable version (the whole deck JSON) whose parent is the head and moves
 * the head to it. Undo/redo move the head along parent links, so nothing is ever lost.
 */
export async function listDecks(store: DomainStore): Promise<DeckSummary[]> {
    const rows = await store.query("select d.id, h.version, v.data, v.created_at from deck_decks d join deck_heads h on h.deck_id = d.id join deck_versions v on v.deck_id = d.id and v.version = h.version where d.deleted_at is null order by v.created_at desc");
    return rows.rows.map((row) => {
        const deck = deckSchema.parse(JSON.parse(String(row.data)));
        return { id: String(row.id), title: deck.title, templateId: deck.templateId, slideCount: deck.slides.length, head: Number(row.version), updatedAt: Number(row.created_at), firstSlide: deck.slides[0] ?? null };
    });
}

export async function createDeck(store: DomainStore, input: { title: string; templateId: string }, actor: Actor): Promise<DeckState> {
    await loadTemplate(input.templateId);
    const deck = deckSchema.parse({ title: input.title, templateId: input.templateId, slides: [] });
    const id = randomBytes(8).toString("hex");
    await store.transaction(async (tx) => {
        await tx.execute({ sql: "insert into deck_decks (id, created_at) values (?, ?)", args: [id, Date.now()] });
        await tx.execute({ sql: "insert into deck_versions (deck_id, version, parent, data, actor, summary, name, created_at) values (?, 1, 0, ?, ?, ?, null, ?)", args: [id, JSON.stringify(deck), actor, `Create “${deck.title}” (${input.templateId})`, Date.now()] });
        await tx.execute({ sql: "insert into deck_heads (deck_id, version) values (?, 1)", args: [id] });
        await audit(tx, actor, "deck.create", `deck:${id}`, { title: deck.title, templateId: input.templateId });
    });
    const state = await getDeckState(store, id);
    store.emit({ type: "deck", state, actor });
    return state;
}

export async function deleteDeck(store: DomainStore, id: string, actor: Actor): Promise<void> {
    await store.transaction(async (tx) => {
        const updated = await tx.execute({ sql: "update deck_decks set deleted_at = ? where id = ? and deleted_at is null", args: [Date.now(), id] });
        if (updated.rowsAffected !== 1) throw new Error("No such deck.");
        await audit(tx, actor, "deck.delete", `deck:${id}`, {});
    });
    store.emit({ type: "deck.list", decks: await listDecks(store) });
}

export async function getDeckState(store: DomainStore, deckId: string): Promise<DeckState> {
    const head = await headOf(store, deckId);
    const deck = await versionData(store, deckId, head);
    const rows = await store.query("select version, parent, actor, summary, name, created_at from deck_versions where deck_id = ? order by version desc limit 200", [deckId]);
    const versions: DeckVersionSummary[] = rows.rows.map((row) => ({
        version: Number(row.version),
        parent: Number(row.parent),
        actor: String(row.actor) as Actor,
        summary: String(row.summary),
        name: row.name === null ? null : String(row.name),
        createdAt: Number(row.created_at),
    }));
    const redo = await store.query("select 1 from deck_versions where deck_id = ? and parent = ? limit 1", [deckId, head]);
    const critique = (await store.query("select * from deck_critiques where deck_id = ? order by id desc limit 1", [deckId])).rows[0];
    return {
        deckId,
        deck,
        head,
        canUndo: (versions.find((version) => version.version === head)?.parent ?? 0) > 0,
        canRedo: redo.rows.length > 0,
        versions,
        critique: critique ? { ...JSON.parse(String(critique.data)), id: Number(critique.id), version: Number(critique.version), actor: String(critique.actor) as Actor, createdAt: Number(critique.created_at) } as Critique : null,
    };
}

export async function getDeckVersion(store: DomainStore, deckId: string, version: number): Promise<Deck> {
    return await versionData(store, deckId, version);
}

/** Validates and applies one action in one transaction, audits it, then emits the new state. */
export async function applyDeckAction(store: DomainStore, deckId: string, input: unknown, actor: Actor): Promise<DeckState> {
    const action = deckActionSchema.parse(input);
    const metrics = await store.listMetrics();
    const templateId = (await versionData(store, deckId, await headOf(store, deckId))).templateId;
    const template = await loadTemplate(templateId);
    await store.transaction(async (tx) => {
        const head = await headOf(tx, deckId);
        if (action.op === "update" && action.expectedVersion !== undefined && action.expectedVersion !== head) {
            throw new Error(`Deck changed to v${head}. Read deck_get again before editing.`);
        }
        if (action.op === "undo" || action.op === "redo") {
            const target = action.op === "undo"
                ? Number((await tx.execute({ sql: "select parent from deck_versions where deck_id = ? and version = ?", args: [deckId, head] })).rows[0]?.parent ?? 0)
                : await latestChild(tx, deckId, head);
            if (!target) throw new Error(action.op === "undo" ? "Nothing to undo." : "Nothing to redo.");
            await tx.execute({ sql: "update deck_heads set version = ? where deck_id = ?", args: [target, deckId] });
            await audit(tx, actor, `deck.${action.op}`, `deck:${deckId}`, { from: head, to: target });
            return;
        }
        if (action.op === "snapshot") {
            await tx.execute({ sql: "update deck_versions set name = ? where deck_id = ? and version = ?", args: [action.name, deckId, head] });
            await audit(tx, actor, "deck.snapshot", `deck:${deckId}`, { version: head, name: action.name });
            return;
        }
        const current = await versionData(tx, deckId, head);
        const [next, summary] = action.op === "restore"
            ? [await versionData(tx, deckId, action.version), `Restored v${action.version}`]
            : [edit(current, action, template, metrics, actor), action.summary];
        const version = Number((await tx.execute({ sql: "select max(version) + 1 as next from deck_versions where deck_id = ?", args: [deckId] })).rows[0]?.next);
        await tx.execute({ sql: "insert into deck_versions (deck_id, version, parent, data, actor, summary, name, created_at) values (?, ?, ?, ?, ?, ?, null, ?)", args: [deckId, version, head, JSON.stringify(deckSchema.parse(next)), actor, summary, Date.now()] });
        await tx.execute({ sql: "update deck_heads set version = ? where deck_id = ?", args: [version, deckId] });
        await audit(tx, actor, `deck.${action.op === "create" ? "add_slide" : action.op}`, `deck:${deckId}`, { version, parent: head, summary, ...(action.op === "update" || action.op === "delete" ? { slideId: action.slideId } : {}) });
    });
    const state = await getDeckState(store, deckId);
    store.emit({ type: "deck", state, actor });
    return state;
}

export async function recordCritique(store: DomainStore, deckId: string, input: unknown, actor: Actor): Promise<DeckState> {
    const critique = critiqueInputSchema.parse(input);
    await store.transaction(async (tx) => {
        const head = await headOf(tx, deckId);
        const deck = await versionData(tx, deckId, head);
        const ids = new Set(deck.slides.map((slide) => slide.id));
        const unknown = [...critique.slides.map((slide) => slide.slideId), ...critique.topFixes.flatMap((fix) => fix.slideId ? [fix.slideId] : []), ...critique.narrative.flagged.map((flag) => flag.slideId)].filter((id) => !ids.has(id));
        if (unknown.length > 0) throw new Error(`Unknown slide IDs: ${[...new Set(unknown)].join(", ")}. Read deck_outline for current IDs.`);
        await tx.execute({ sql: "insert into deck_critiques (deck_id, version, data, actor, created_at) values (?, ?, ?, ?, ?)", args: [deckId, head, JSON.stringify(critique), actor, Date.now()] });
        await audit(tx, actor, "deck.critique", `deck:${deckId}`, { version: head, topFixes: critique.topFixes });
    });
    const state = await getDeckState(store, deckId);
    store.emit({ type: "deck", state, actor });
    return state;
}

type ContentAction = Exclude<DeckAction, { op: "undo" | "redo" | "snapshot" | "restore" }>;
/** Pure edit of a deck by one content action; exported for tests. */
export function edit(deck: Deck, action: ContentAction, template: PresentonTemplate, metrics: Metric[], actor: Actor): Deck {
    const find = (id: string) => {
        const index = deck.slides.findIndex((slide) => slide.id === id);
        if (index < 0) throw new Error(`No slide with id ${id}. Read deck_outline for current IDs.`);
        return index;
    };
    switch (action.op) {
        case "create": {
            const slide = prepareSlide({ ...action.slide, id: randomBytes(6).toString("hex") }, template, metrics, actor);
            const slides = [...deck.slides];
            slides.splice(action.position ?? slides.length, 0, slide);
            return { ...deck, slides };
        }
        case "update": {
            const index = find(action.slideId);
            const slide = prepareSlide({ ...deck.slides[index]!, ...action.patch }, template, metrics, actor);
            return { ...deck, slides: deck.slides.map((existing, i) => i === index ? slide : existing) };
        }
        case "delete": {
            const index = find(action.slideId);
            return { ...deck, slides: deck.slides.filter((_, i) => i !== index) };
        }
        case "reorder": {
            const current = deck.slides.map((slide) => slide.id);
            if (action.slideIds.length !== current.length || new Set(action.slideIds).size !== current.length || action.slideIds.some((id) => !current.includes(id))) {
                throw new Error("slideIds must list every current slide exactly once.");
            }
            return { ...deck, slides: action.slideIds.map((id) => deck.slides[current.indexOf(id)]!) };
        }
        case "rename":
            return { ...deck, title: action.title };
    }
}

/**
 * Content must fit the layout's slots (Presenton's schema). Chart slots never take typed numbers
 * from an agent: they name recorded metrics, resolved here, so a chart can't show an invented figure.
 * The founder may overrun a text limit by hand (a warning in the UI); an agent may not.
 */
function prepareSlide(slide: Slide, template: PresentonTemplate, metrics: Metric[], actor: Actor): Slide {
    const layout = template.layouts.find((candidate) => candidate.id === slide.layoutId);
    if (!layout) throw new Error(`Layout "${slide.layoutId}" is not in template "${template.id}". Use deck_template_layouts to list layouts.`);
    const content = resolveCharts(layoutSlots(layout).map((component) => ({ key: component.key, slots: component.slots })), slide.content, metrics, actor);
    const errors = checkContent(layout, content).errors.filter((error) => actor !== "founder" || !error.includes(" chars, max "));
    if (errors.length) throw new Error(`Content does not fit layout ${slide.layoutId}:\n- ${errors.slice(0, 12).join("\n- ")}`);
    return { ...slide, content };
}

function resolveCharts(components: Array<{ key: string; slots: SlotSpec[] }>, content: Record<string, unknown>, metrics: Metric[], actor: Actor): Record<string, unknown> {
    const resolveObject = (slots: SlotSpec[], value: unknown): unknown => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return value;
        const out: Record<string, unknown> = { ...value as Record<string, unknown> };
        for (const slot of slots) {
            if (out[slot.key] === undefined) continue;
            if (slot.kind === "repeat" && Array.isArray(out[slot.key])) out[slot.key] = (out[slot.key] as unknown[]).map((item) => resolveObject(slot.item, item));
            if (slot.kind === "chart") out[slot.key] = resolveChart(out[slot.key], metrics, actor, slot.key);
        }
        return out;
    };
    const out: Record<string, unknown> = { ...content };
    for (const component of components) if (out[component.key] !== undefined) out[component.key] = resolveObject(component.slots, out[component.key]);
    return out;
}

/** `{series: [{name, metrics: ["MRR Jun", …]}]}` → categories from the metrics' periods, values from the store. */
function resolveChart(value: unknown, metrics: Metric[], actor: Actor, key: string): unknown {
    const chart = (value ?? {}) as { series?: Array<{ name?: string; metrics?: string[]; values?: unknown }> };
    const series = Array.isArray(chart.series) ? chart.series : [];
    if (series.every((item) => Array.isArray(item.metrics))) {
        const missing = series.flatMap((item) => item.metrics!).filter((name) => !metrics.some((metric) => metric.name === name));
        if (missing.length) throw new Error(`${key}: unknown metrics ${missing.join(", ")}. Record them with metrics_upsert (founder-confirmed values only) or choose a layout without a chart.`);
        const first = series[0]?.metrics ?? [];
        return {
            categories: first.map((name) => metrics.find((metric) => metric.name === name)!.period ?? name),
            series: series.map((item) => ({ name: item.name ?? item.metrics![0], values: item.metrics!.map((name) => metrics.find((metric) => metric.name === name)!.value) })),
        };
    }
    if (actor !== "founder") throw new Error(`${key}: chart data must name recorded metrics: {"series":[{"name":"MRR","metrics":["MRR Jun","MRR Jul"]}]}. Typed numbers are not accepted from agents.`);
    return value;
}

type Executor = DomainStore | Transaction;
async function run(executor: Executor, sql: string, args: Array<string | number | null> = []) {
    return "query" in executor ? await executor.query(sql, args) : await executor.execute({ sql, args });
}

async function headOf(executor: Executor, deckId: string): Promise<number> {
    const row = (await run(executor, "select h.version from deck_heads h join deck_decks d on d.id = h.deck_id where h.deck_id = ? and d.deleted_at is null", [deckId])).rows[0];
    if (!row) throw new Error(`No deck with id ${deckId}. deck_list shows the decks.`);
    return Number(row.version);
}

async function latestChild(tx: Transaction, deckId: string, version: number): Promise<number | null> {
    const row = (await tx.execute({ sql: "select max(version) as child from deck_versions where deck_id = ? and parent = ?", args: [deckId, version] })).rows[0];
    return row?.child === null || row?.child === undefined ? null : Number(row.child);
}

async function versionData(executor: Executor, deckId: string, version: number): Promise<Deck> {
    const row = (await run(executor, "select data from deck_versions where deck_id = ? and version = ?", [deckId, version])).rows[0];
    if (!row) throw new Error(`Deck version ${version} does not exist.`);
    return deckSchema.parse(JSON.parse(String(row.data)));
}

/**
 * Export needs Electron (printToPDF) and the vault path, which the MCP layer doesn't own; app.ts
 * installs the real exporter at startup.
 */
export const deckExporter: { list?: () => Promise<DeckExport[]>; run?: (deckId: string, format: "pdf" | "pptx") => Promise<DeckExport & { path: string }> } = {};
