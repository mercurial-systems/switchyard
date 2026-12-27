import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyDeckAction, createDeck, getDeckState, getDeckVersion, listDecks, recordCritique } from "../../electron/fundraising/deck/deck";
import { startRunwayMcp, type RunwayMcpEndpoint } from "../../electron/fundraising/mcp/server";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { diffDecks } from "@shared/deck";
import { getContentPath, setContentPath } from "@shared/presenton/slots";

vi.mock("@fund/components/agents/file-diff", () => ({ FileDiff: () => null }));
vi.mock("@fund/components/motion/sortable-list", () => ({}));

const dir = mkdtempSync(join(tmpdir(), "runway-deck-"));
let store: DomainStore;
beforeAll(async () => {
    store = await DomainStore.open(join(dir, "db"), "d".repeat(64));
    await store.upsertMetrics([{ name: "MRR Sep", value: 36000, unit: "USD", period: "Sep 2026" }, { name: "MRR Oct", value: 46000, unit: "USD", period: "Oct 2026" }], "founder");
});
afterAll(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
});

const intro = (headline: string) => ({
    layoutId: "title_intro",
    content: { right_text_panel: { headline_text: headline, body_copy: "Ledgerline automates the month-end close for mid-market finance teams, so controllers close their books in days instead of weeks without adding headcount.", avatar_initials: "MC", attribution_name: "Maya Chen", attribution_detail: "CEO, Ledgerline" } },
    speakerNotes: "",
    sources: [],
});
const chartSlide = (chart: unknown) => ({
    layoutId: "title_description_chart_cards",
    content: {
        header_text_block: { main_heading: "MRR is compounding", intro_paragraph: "Monthly recurring revenue grew every month as customers expanded their seats across finance teams." },
        large_chart_card: { primary_bar_chart: chart },
        right_info_cards: { stacked_card_list: [{ card_title: "Expanding accounts", card_body: "Customers add entities after their first close." }, { card_title: "Short sales cycles", card_body: "Controllers buy after one live month-end close." }] },
    },
    speakerNotes: "",
    sources: [{ kind: "metric", ref: "MRR Oct" }],
});

describe("Presenton decks", () => {
    let deckId = "";
    it("creates decks on a template and validates slide content against the layout's slots", async () => {
        const created = await createDeck(store, { title: "Ledgerline seed", templateId: "general" }, "founder");
        deckId = created.deckId;
        expect(created).toMatchObject({ head: 1, deck: { title: "Ledgerline seed", templateId: "general", slides: [] }, canUndo: false });
        await expect(createDeck(store, { title: "x", templateId: "nope" }, "founder")).rejects.toThrow(/Unknown template/);

        await applyDeckAction(store, deckId, { op: "create", slide: intro("Close in days"), summary: "Title" }, "agent:abc");
        await expect(applyDeckAction(store, deckId, { op: "create", slide: { ...intro("x"), layoutId: "made_up" }, summary: "bad" }, "agent:abc")).rejects.toThrow(/not in template "general"/);
        await expect(applyDeckAction(store, deckId, { op: "create", slide: intro("A headline that is far too long for this layout"), summary: "bad" }, "agent:abc")).rejects.toThrow(/headline_text: \d+ chars, max 25/);
        await expect(applyDeckAction(store, deckId, { op: "create", slide: { ...intro("Hi"), content: { right_text_panel: { headline_text: "Hello there" } } }, summary: "bad" }, "agent:abc")).rejects.toThrow(/body_copy: required text/);
        // The founder may overrun a limit by hand; agents may not.
        await applyDeckAction(store, deckId, { op: "create", slide: intro("A founder-written headline that runs long"), summary: "Founder slide" }, "founder");
        expect((await getDeckState(store, deckId)).deck.slides).toHaveLength(2);
    });

    it("lets charts show only recorded metrics", async () => {
        await expect(applyDeckAction(store, deckId, { op: "create", slide: chartSlide({ categories: ["Q1"], series: [{ name: "MRR", values: [999999] }] }), summary: "typed" }, "agent:abc")).rejects.toThrow(/must name recorded metrics/);
        await expect(applyDeckAction(store, deckId, { op: "create", slide: chartSlide({ series: [{ name: "MRR", metrics: ["MRR Nov"] }] }), summary: "unknown" }, "agent:abc")).rejects.toThrow(/unknown metrics MRR Nov/);
        const state = await applyDeckAction(store, deckId, { op: "create", slide: chartSlide({ series: [{ name: "MRR", metrics: ["MRR Sep", "MRR Oct"] }] }), summary: "Traction" }, "agent:abc");
        expect(state.deck.slides[2]!.content).toMatchObject({ large_chart_card: { primary_bar_chart: { categories: ["Sep 2026", "Oct 2026"], series: [{ name: "MRR", values: [36000, 46000] }] } } });
    });

    it("versions every edit; undo/redo move the head; restore and snapshots; per-deck history", async () => {
        const before = await getDeckState(store, deckId);
        const [first] = before.deck.slides;
        const edited = setContentPath(first!.content, "right_text_panel.headline_text", "Books closed fast");
        expect(getContentPath(edited, "right_text_panel.headline_text")).toBe("Books closed fast");
        await applyDeckAction(store, deckId, { op: "update", slideId: first!.id, patch: { content: edited }, summary: "Edit headline" }, "founder");
        await applyDeckAction(store, deckId, { op: "update", slideId: first!.id, patch: { speakerNotes: "Lead with the pain." }, summary: "Notes" }, "agent:abc");
        const updated = await getDeckState(store, deckId);
        expect(updated.deck.slides[0]).toMatchObject({ speakerNotes: "Lead with the pain.", content: { right_text_panel: { headline_text: "Books closed fast" } } });
        expect(diffDecks(before.deck, updated.deck)).toEqual([expect.objectContaining({ kind: "changed", slideId: first!.id, before: expect.arrayContaining(["Close in days"]), after: expect.arrayContaining(["Books closed fast", "notes: Lead with the pain."]) })]);

        const ids = updated.deck.slides.map((slide) => slide.id);
        await expect(applyDeckAction(store, deckId, { op: "reorder", slideIds: ids.slice(1), summary: "drop" }, "founder")).rejects.toThrow(/every current slide/);
        const reordered = await applyDeckAction(store, deckId, { op: "reorder", slideIds: [...ids].reverse(), summary: "Reverse" }, "founder");
        expect(reordered.deck.slides.map((slide) => slide.id)).toEqual([...ids].reverse());
        expect((await applyDeckAction(store, deckId, { op: "undo" }, "founder")).deck.slides.map((slide) => slide.id)).toEqual(ids);
        expect((await applyDeckAction(store, deckId, { op: "redo" }, "founder")).head).toBe(reordered.head);
        await applyDeckAction(store, deckId, { op: "snapshot", name: "Sent to Sequoia v3" }, "founder");
        const restored = await applyDeckAction(store, deckId, { op: "restore", version: 1 }, "founder");
        expect(restored.deck.slides).toEqual([]);
        expect(restored.versions.find((version) => version.version === reordered.head)?.name).toBe("Sent to Sequoia v3");
        expect(await getDeckVersion(store, deckId, reordered.head)).toMatchObject({ slides: expect.any(Array) });

        const other = await createDeck(store, { title: "Q4 update", templateId: "modern" }, "founder");
        expect(other.versions).toHaveLength(1);
        expect((await listDecks(store)).map((deck) => deck.title)).toEqual(expect.arrayContaining(["Ledgerline seed", "Q4 update"]));
        expect((await store.listAudit()).map((event) => event.action)).toEqual(expect.arrayContaining(["deck.create", "deck.undo", "deck.redo", "deck.snapshot", "deck.restore"]));
    });

    it("records a critique only for slides that exist", async () => {
        await applyDeckAction(store, deckId, { op: "restore", version: 4 }, "founder");
        const [only] = (await getDeckState(store, deckId)).deck.slides;
        const critique = { slides: [{ slideId: only!.id, scores: { clarity: 4, evidence: 2, narrative: 3, objections: 2 }, objections: ["Why now?"], fixes: ["Add the MRR chart"] }], topFixes: [{ slideId: only!.id, fix: "Add the MRR chart" }], narrative: { spoken: "We fix close.", flagged: [] } };
        await expect(recordCritique(store, deckId, { ...critique, topFixes: [{ slideId: "nope00", fix: "x" }] }, "agent:abc")).rejects.toThrow(/Unknown slide IDs/);
        expect((await recordCritique(store, deckId, critique, "agent:abc")).critique).toMatchObject({ slides: [{ slideId: only!.id }] });
    });
});

describe("deck MCP tools", () => {
    let endpoint: RunwayMcpEndpoint;
    beforeAll(async () => { endpoint = await startRunwayMcp(store, { sessionId: "agent7" }); });
    afterAll(async () => { await endpoint.close(); });

    it("exposes templates and layouts, creates decks and slides as the calling agent, within client schema limits", async () => {
        const client = new Client({ name: "test", version: "0" });
        await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } }));
        const tools = (await client.listTools()).tools;
        expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["deck_list", "deck_templates", "deck_template_layouts", "deck_create", "deck_get", "deck_outline", "deck_add_slide", "deck_update_slide", "deck_reorder", "deck_delete_slide", "deck_record_critique", "deck_snapshot_version", "deck_request_share", "deck_export", "deck_exports"]));
        // Keep input schemas compatible with clients that impose a depth limit.
        const nesting = (value: unknown): number => value && typeof value === "object" ? 1 + Math.max(0, ...Object.values(value).map(nesting)) : 0;
        expect(tools.filter((tool) => Math.max(...Object.values(tool.inputSchema).map(nesting)) > 12).map((tool) => tool.name)).toEqual([]);

        const text = (result: unknown) => JSON.parse(((result as { content: Array<{ text: string }> }).content[0]!).text);
        const layouts = text(await client.callTool({ name: "deck_template_layouts", arguments: { templateId: "general" } })) as Array<{ layoutId: string; slots: Record<string, unknown> }>;
        expect(layouts.find((layout) => layout.layoutId === "title_intro")?.slots).toMatchObject({ right_text_panel: { headline_text: "text ≤25 (aim ≥8)" } });
        const deck = text(await client.callTool({ name: "deck_create", arguments: { title: "Agent deck", templateId: "general" } }));
        await client.callTool({ name: "deck_add_slide", arguments: { deckId: deck.deckId, ...intro("Close in days"), summary: "Add title" } });
        const state = await getDeckState(store, deck.deckId);
        expect(text(await client.callTool({name:"deck_get", arguments:{deckId:deck.deckId}})).version).toBe(state.head);
        const redesign = text(await client.callTool({name:"deck_create", arguments:{title:"Second edition", templateId:"cobalt"}}));
        const designs = text(await client.callTool({name:"deck_template_layouts", arguments:{templateId:"cobalt"}}));
        for (const layout of designs) {
            const result = await client.callTool({name:"deck_add_slide", arguments:{
                deckId:redesign.deckId, layoutId:layout.layoutId, content:layout.sample, summary:"Build alternate deck"
            }});
            expect(result.isError).not.toBe(true);
        }
        const saved = text(await client.callTool({name:"deck_get", arguments:{deckId:redesign.deckId}}));
        expect(saved.slides.length).toBe(6);
        expect((await getDeckState(store, deck.deckId)).head).toBe(state.head);
        const stale = await client.callTool({name:"deck_update_slide",arguments:{deckId:deck.deckId, slideId:state.deck.slides[0]!.id, expectedVersion:state.head-1, speakerNotes:"Stale", summary:"Stale edit"}});
        expect(stale.isError).toBe(true);
        expect((await getDeckState(store, deck.deckId)).head).toBe(state.head);
        expect(state.versions[0]).toMatchObject({ actor: "agent:agent7", summary: "Add title" });
        await client.callTool({ name: "deck_update_slide", arguments: { deckId: deck.deckId, slideId: state.deck.slides[0]!.id, speakerNotes: "Open strong.", summary: "Notes" } });
        expect((await getDeckState(store, deck.deckId)).deck.slides[0]).toMatchObject({ speakerNotes: "Open strong.", content: { right_text_panel: { headline_text: "Close in days" } } });
        const bad = await client.callTool({ name: "deck_add_slide", arguments: { deckId: deck.deckId, layoutId: "title_intro", content: { nope: {} }, summary: "x" } });
        expect(bad.isError).toBe(true);
        expect(JSON.stringify(bad.content)).toContain("not a component of this layout");
        await client.close();
    });
});

describe("version diff lines", () => {
    it("shows a changed line as removed then added, keeping context", async () => {
        const { lineDiff } = await import("../../src/fundraising/deck/DeckPage");
        expect(lineDiff(["[x]", "old", "same"], ["[x]", "new", "same"]).map((line) => `${line.type}:${line.content}`)).toEqual(["context:[x]", "removed:old", "added:new", "context:same"]);
    });
});
