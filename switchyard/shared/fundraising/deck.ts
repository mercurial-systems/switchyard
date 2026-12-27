import { z } from "zod";
import { actorSchema } from "./domain";
import { contentLines } from "./presenton/slots";

const text = (max: number) => z.string().trim().max(max);

/** Where a slide's claims come from. External facts need a URL and when it was read. */
export const sourceSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("founder"), ref: text(200).min(1) }),
    z.object({ kind: z.literal("metric"), ref: text(60).min(1) }),
    z.object({ kind: z.literal("external"), ref: z.url().max(500), retrievedAt: z.string().max(40) }),
]);
export type Source = z.infer<typeof sourceSchema>;

/**
 * A slide is a Presenton layout plus content for its slots (see shared/presenton/slots.ts); the
 * rendered element tree is derived, never stored, so templates can be re-vendored safely.
 */
export const slideSchema = z.object({
    id: z.string().regex(/^[a-z0-9]{6,32}$/),
    layoutId: z.string().min(1).max(160),
    content: z.record(z.string(), z.unknown()),
    speakerNotes: text(4000).default(""),
    sources: z.array(sourceSchema).max(20).default([]),
});
export type Slide = z.infer<typeof slideSchema>;
/** Fields an update may change; no defaults, so a partial update never resets notes or sources. */
export const slidePatchSchema = z.object({
    layoutId: z.string().min(1).max(160),
    content: z.record(z.string(), z.unknown()),
    speakerNotes: text(4000),
    sources: z.array(sourceSchema).max(20),
}).partial();

export const deckSchema = z.object({
    title: text(160).min(1),
    templateId: z.string().min(1).max(60),
    slides: z.array(slideSchema).max(60),
});
export type Deck = z.infer<typeof deckSchema>;

export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;

export const scoreSchema = z.number().int().min(1).max(5);
export const slideCritiqueSchema = z.object({
    slideId: z.string(),
    scores: z.object({ clarity: scoreSchema, evidence: scoreSchema, narrative: scoreSchema, objections: scoreSchema }),
    objections: z.array(text(300)).max(5).default([]),
    fixes: z.array(text(400)).max(5).default([]),
});
export const critiqueInputSchema = z.object({
    slides: z.array(slideCritiqueSchema).min(1).max(60),
    topFixes: z.array(z.object({ slideId: z.string().nullable(), fix: text(400).min(1) })).min(1).max(5),
    narrative: z.object({
        spoken: text(2000).min(1),
        flagged: z.array(z.object({ slideId: z.string(), reason: text(300) })).max(20).default([]),
    }),
});
export type CritiqueInput = z.infer<typeof critiqueInputSchema>;
export type Critique = CritiqueInput & { id: number; version: number; actor: z.infer<typeof actorSchema>; createdAt: number };

export interface DeckVersionSummary {
    version: number;
    parent: number;
    actor: z.infer<typeof actorSchema>;
    summary: string;
    name: string | null;
    createdAt: number;
}

export interface DeckState {
    deckId: string;
    deck: Deck;
    head: number;
    canUndo: boolean;
    canRedo: boolean;
    versions: DeckVersionSummary[];
    critique: Critique | null;
}

/** One card on the dashboard. */
export interface DeckSummary {
    id: string;
    title: string;
    templateId: string;
    slideCount: number;
    head: number;
    updatedAt: number;
    firstSlide: Slide | null;
}

const summary = text(200).min(1);
/** Every mutation of one deck, from a founder click or an agent tool, is one of these. */
export const deckActionSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("create"), slide: slideSchema.omit({ id: true }), position: z.number().int().min(0).max(60).optional(), summary }),
    z.object({ op: z.literal("update"), expectedVersion: z.number().int().positive().optional(), slideId: z.string(), patch: slidePatchSchema, summary }),
    z.object({ op: z.literal("reorder"), slideIds: z.array(z.string()).max(60), summary }),
    z.object({ op: z.literal("delete"), slideId: z.string(), summary }),
    z.object({ op: z.literal("rename"), title: text(160).min(1), summary }),
    z.object({ op: z.literal("restore"), version: z.number().int().min(0) }),
    z.object({ op: z.literal("undo") }),
    z.object({ op: z.literal("redo") }),
    z.object({ op: z.literal("snapshot"), name: text(80).min(1) }),
]);
export type DeckAction = z.infer<typeof deckActionSchema>;

export type DeckChange =
    | { kind: "title"; before: string; after: string }
    | { kind: "added" | "removed"; slideId: string; title: string; lines: string[] }
    | { kind: "moved"; slideId: string; title: string; from: number; to: number }
    | { kind: "changed"; slideId: string; title: string; before: string[]; after: string[] };

/** What one version changed relative to another, for the visible diff. */
export function diffDecks(before: Deck, after: Deck): DeckChange[] {
    const changes: DeckChange[] = [];
    if (before.title !== after.title) changes.push({ kind: "title", before: before.title, after: after.title });
    const old = new Map(before.slides.map((slide) => [slide.id, slide]));
    const now = new Map(after.slides.map((slide) => [slide.id, slide]));
    for (const slide of before.slides) if (!now.has(slide.id)) changes.push({ kind: "removed", slideId: slide.id, title: slideTitle(slide), lines: slideLines(slide) });
    const keptBefore = before.slides.filter((slide) => now.has(slide.id)).map((slide) => slide.id);
    const keptAfter = after.slides.filter((slide) => old.has(slide.id)).map((slide) => slide.id);
    after.slides.forEach((slide, index) => {
        const previous = old.get(slide.id);
        if (!previous) {
            changes.push({ kind: "added", slideId: slide.id, title: slideTitle(slide), lines: slideLines(slide) });
            return;
        }
        if (keptBefore.indexOf(slide.id) !== keptAfter.indexOf(slide.id)) changes.push({ kind: "moved", slideId: slide.id, title: slideTitle(slide), from: before.slides.indexOf(previous), to: index });
        if (JSON.stringify(previous) !== JSON.stringify(slide)) changes.push({ kind: "changed", slideId: slide.id, title: slideTitle(slide), before: slideLines(previous), after: slideLines(slide) });
    });
    return changes;
}

/** First line of a slide's copy (its headline in every Presenton layout), else the layout id. */
export function slideTitle(slide: Pick<Slide, "content" | "layoutId">): string {
    return contentLines(slide.content)[0]?.slice(0, 120) ?? slide.layoutId;
}

/** A slide as plain lines — for diffs, critique prompts and the outline tool. */
export function slideLines(slide: Slide): string[] {
    return [`[${slide.layoutId}]`, ...contentLines(slide.content), ...(slide.speakerNotes ? [`notes: ${slide.speakerNotes}`] : [])];
}

export interface DeckExport {
    name: string;
    format: "pdf" | "pptx";
    bytes: number;
    createdAt: number;
}
