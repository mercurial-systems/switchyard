import { z } from "zod";
import { critiqueInputSchema, slideLines, type DeckState } from "@shared/deck";
import { layoutSlots, sampleContent, type SlotSpec } from "@shared/presenton/slots";
import { TEMPLATE_IDS } from "@shared/presenton/templates";
import { applyDeckAction, createDeck, deckExporter, getDeckState, listDecks, recordCritique } from "../../deck/deck";
import { requestShare } from "../../deck/share";
import { loadTemplate } from "../../deck/templates";
import type { DomainStore } from "../../store/domain";
import { founderFacts, type DefineTool } from "./types";

const summary = z.string().trim().min(1).max(200).describe("One line for the version timeline, e.g. 'Sharpen problem headline'.");
const deckId = z.string().regex(/^[a-f0-9]{16}$/).describe("From deck_list or deck_create.");
// Content is validated against the layout's slot schema by the deck action; keeping it a loose
// object here keeps tool schemas short (Codex finds tools through a BM25 search) and shallow
// (some clients limit nested schemas).
const content = z.object({}).passthrough().describe("Slot content keyed by component, then slot — exactly the shape deck_template_layouts shows for the layout.");
const looseList = (what: string) => z.array(z.object({}).passthrough()).max(20).describe(what);
const slideFacts = `${founderFacts} Charts take recorded metric names, never typed numbers: {"series":[{"name":"MRR","metrics":["MRR Jun","MRR Jul"]}]}. Where you lack a founder fact, write a short visible placeholder in the text slot (e.g. "TBD: TAM with source") and ask the founder. Sources: {kind:"founder",ref:"profile.traction"} {kind:"metric",ref:<name>} {kind:"external",ref:<url>,retrievedAt:<date>}. Image slots are filled by the founder's uploads; icon slots take a Phosphor icon name (e.g. "rocket-launch", "chart-line-up").`;

const outline = (state: DeckState) => ({
    deckId: state.deckId,
    title: state.deck.title,
    templateId: state.deck.templateId,
    version: state.head,
    slides: state.deck.slides.map((slide, index) => ({ index, id: slide.id, layoutId: slide.layoutId, text: slideLines(slide).join(" / ").slice(0, 400) })),
});

/** A compact, readable form of a layout's slots for the agent. */
function describeSlot(slot: SlotSpec): unknown {
    switch (slot.kind) {
        case "text": return `text${slot.maxLength ? ` ≤${slot.maxLength}` : ""}${slot.minLength ? ` (aim ≥${slot.minLength})` : ""}`;
        case "list": return `string[]${slot.minItems || slot.maxItems ? ` ${slot.minItems ?? 0}–${slot.maxItems ?? "∞"} items` : ""}${slot.maxItemLength ? ` each ≤${slot.maxItemLength}` : ""}`;
        case "table": return `{columns: string[${slot.columns}], rows: string[][]${slot.maxRows ? ` ≤${slot.maxRows} rows` : ""}}`;
        case "chart": return `${slot.chartType} chart: {series:[{name, metrics:[recorded metric names]}]}`;
        case "infographic": return `${slot.infographicType} infographic data (same shape as the sample)`;
        case "image": return slot.icon ? "icon name (optional)" : "image (optional; founder uploads)";
        case "repeat": return [{ __items: `${slot.min}–${slot.max}`, ...Object.fromEntries(slot.item.map((item) => [item.key, describeSlot(item)])) }];
    }
}

export function registerDeckTools(tool: DefineTool, store: DomainStore): void {
    tool("deck_list", "List the founder's pitch decks and presentations (id, title, template, slide count, version).", {}, async () => await listDecks(store));
    tool("deck_templates", "List Presenton design templates for a new deck: id, name, description and layout count.", {}, async () => await Promise.all(TEMPLATE_IDS.map(async (id) => {
        const template = await loadTemplate(id);
        return { id, name: template.name, description: template.description, layouts: template.layouts.length };
    })));
    tool("deck_template_layouts", "Layouts of one template with their slot schema and the template's sample copy: what each slide layout shows and exactly which content fields it takes. Read this before adding slides.", { templateId: z.enum(TEMPLATE_IDS) }, async ({ templateId }) => {
        const template = await loadTemplate(templateId);
        return template.layouts.map((layout) => ({
            layoutId: layout.id,
            description: layout.description,
            slots: Object.fromEntries(layoutSlots(layout).map((component) => [component.key, Object.fromEntries(component.slots.map((slot) => [slot.key, describeSlot(slot)]))])),
            sample: sampleContent(layout),
        }));
    });
    tool("deck_create", "Create a new pitch deck or presentation with a Presenton template (deck_templates). Returns its deckId; then add slides.", { title: z.string().trim().min(1).max(160), templateId: z.enum(TEMPLATE_IDS) }, async (input, actor) => outline(await createDeck(store, input, actor)));
    tool("deck_get", "Read one deck in full: version, title, template, slides (id, layoutId, slot content, speakerNotes, sources) and recorded metric names you may chart.", { deckId }, async ({ deckId }) => ({
        ...await getDeckState(store, deckId).then(state => ({ ...state.deck, version: state.head })),
        deckId,
        recordedMetrics: (await store.listMetrics()).map((metric) => `${metric.name}${metric.period ? ` [${metric.period}]` : ""}`),
        editTools: "deck_add_slide, deck_update_slide, deck_reorder, deck_delete_slide, deck_snapshot_version, deck_record_critique — if your harness loads tools on demand, search for e.g. \"add slide\" or \"update slide\".",
    }));
    tool("deck_outline", "Compact outline of a deck: one line per slide with its id, layout and text.", { deckId }, async ({ deckId }) => outline(await getDeckState(store, deckId)));
    tool("deck_add_slide", `Add a slide to a deck (one new, undoable version) using a layout of the deck's template; content must fit that layout's slots (deck_template_layouts). ${slideFacts}`, {
        deckId,
        layoutId: z.string().min(1).max(160),
        content,
        speakerNotes: z.string().max(4000).default(""),
        sources: looseList("Where the slide's claims come from.").default([]),
        position: z.number().int().min(0).max(60).optional().describe("0-based index; default appends."),
        summary,
    }, async ({ deckId, position, summary, ...slide }, actor) => outline(await applyDeckAction(store, deckId, { op: "create", slide, position, summary }, actor)));
    tool("deck_update_slide", `Update or edit an existing slide (one new, undoable version): its layout, slot content, speaker notes or sources. Fields left out are unchanged; content replaces the slide's whole content and must fit the (new) layout. ${slideFacts}`, {
        deckId,
        slideId: z.string(),
        expectedVersion: z.number().int().positive().optional().describe("Pass the version returned by deck_get to reject stale edits."),
        layoutId: z.string().min(1).max(160).optional(),
        content: content.optional(),
        speakerNotes: z.string().max(4000).optional(),
        sources: looseList("Replacement sources.").optional(),
        summary,
    }, async ({ deckId, slideId, expectedVersion, summary, ...patch }, actor) => outline(await applyDeckAction(store, deckId, { op: "update", slideId, expectedVersion, patch: Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)), summary }, actor)));
    tool("deck_reorder", "Reorder a deck's slides; slideIds must list every current slide exactly once, in the new order.", { deckId, slideIds: z.array(z.string()).max(60), summary }, async ({ deckId, slideIds, summary }, actor) => outline(await applyDeckAction(store, deckId, { op: "reorder", slideIds, summary }, actor)));
    tool("deck_delete_slide", "Delete one slide (undoable from the deck's version timeline).", { deckId, slideId: z.string(), summary }, async ({ deckId, slideId, summary }, actor) => outline(await applyDeckAction(store, deckId, { op: "delete", slideId, summary }, actor)));
    tool("deck_record_critique", "Record an Investor Lens critique of a deck's current version: per-slide 1–5 scores (clarity, evidence, narrative flow, objections = how well likely objections are pre-empted) with likely objections and concrete fixes; the top 5 fixes deck-wide; and a narrative check (the 60-second spoken version and slides that don't advance the story).", { deckId, ...critiqueInputSchema.shape }, async ({ deckId, ...input }, actor) => {
        const state = await recordCritique(store, deckId, input, actor);
        return { recorded: true, version: state.critique?.version };
    });
    tool("deck_snapshot_version", "Name a deck's current version, e.g. 'Sent to Sequoia v3' or 'First draft', so the founder can find, restore or share it.", { deckId, name: z.string().trim().min(1).max(80) }, async ({ deckId, name }, actor) => {
        const state = await applyDeckAction(store, deckId, { op: "snapshot", name }, actor);
        return { version: state.head, name };
    });
    tool("deck_request_share", "Propose publishing a deck version as an encrypted browser link. Never publishes: creates a founder approval (kind share) and returns pending; the outcome arrives later as a <runway-event>. Audience: a link anyone can open, or specific email addresses (verified by a one-time code). Password shares are created by the founder. Prefer a named snapshot version.", {
        deckId,
        version: z.number().int().min(1).describe("Deck version to publish; it is pinned, later edits are not shared."),
        audience: z.discriminatedUnion("kind", [z.object({ kind: z.literal("link") }), z.object({ kind: z.literal("emails"), emails: z.array(z.email()).min(1).max(50) })]),
        expiresAt: z.string().datetime().nullable().describe("ISO date-time the link stops working, or null for no expiry."),
        allowDownload: z.boolean().describe("Whether viewers can download a PDF."),
    }, async ({ expiresAt, ...input }, actor, sessionId) => {
        const { share, approval } = await requestShare(store, { ...input, expiresAt: expiresAt ? Date.parse(expiresAt) : null }, actor, sessionId);
        return { status: "pending", approvalId: approval.id, shareId: share.id, note: "Waiting for the founder's approval. Nothing has been published." };
    });
    tool("deck_exports", "List the actual local PDF and PPTX files available under Deck. Use for location and delivery questions. No chat attachments.", {}, async () => {
        if (!deckExporter.list) throw new Error("Export listing unavailable.");
        return deckExporter.list();
    });
    tool("deck_export", "Export a deck locally as PDF or PPTX into the project's exports folder (no approval needed; nothing leaves the machine). Returns the file path.", { deckId, format: z.enum(["pdf", "pptx"]) }, async ({ deckId, format }) => {
        if (!deckExporter.run) throw new Error("Export is not available in this process.");
        return await deckExporter.run(deckId, format);
    });
}
