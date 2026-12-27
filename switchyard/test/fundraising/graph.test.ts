import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FOUNDER_ID, parseContacts } from "@investors";
import { startRunwayMcp, type RunwayMcpEndpoint } from "../../electron/fundraising/mcp/server";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { GraphDomain } from "../../electron/fundraising/store/graph";
import type { DomainEvent } from "@shared/domain";

const dir = mkdtempSync(join(tmpdir(), "runway-graph-"));
let store: DomainStore;
let endpoint: RunwayMcpEndpoint;
let client: Client;
const events: DomainEvent[] = [];

async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    return { error: result.isError ? text : null, data: result.isError ? null : JSON.parse(text) };
}

const source = { url: "https://acme.vc/team", evidence: "Acme backs seed-stage fintech in Europe." };

beforeAll(async () => {
    store = await DomainStore.open(join(dir, "db"), "d".repeat(64));
    store.onChange((event) => events.push(event));
    endpoint = await startRunwayMcp(store, { sessionId: "agent7" });
    client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } }));
    await store.updateProfile({ name: "Ledgerly", stage: "Seed", sector: "Fintech", oneLiner: "Payments for small businesses", location: "London, UK" }, "founder");
    await store.updateRaise({ targetUsd: 2_000_000 }, "founder");
});
afterAll(async () => {
    await client.close();
    await endpoint.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
});

describe("investor graph store + MCP tools", () => {
    it("rejects unsourced agent claims about firms and people at the tool boundary", async () => {
        const noSource = await call("investors_upsert", { investors: [{ kind: "firm", name: "Ghost Capital", facts: { thesis: "Everything" } }] });
        expect(noSource.error).toMatch(/source/);
        const badUrl = await call("investors_upsert", { investors: [{ kind: "firm", name: "Ghost Capital" }], source: { url: "file:///etc/passwd" } });
        expect(badUrl.error).toBeTruthy();
        const person = await call("graph_add_person", { name: "Some Partner", facts: { title: "GP" } });
        expect(person.error).toMatch(/source|founderSaid/);
        const edge = await call("graph_add_edge", { sourceId: FOUNDER_ID, targetId: "x", kind: "knows" });
        expect(edge.error).toMatch(/exactly one/);
        // The domain refuses too, whatever the caller.
        await expect(new GraphDomain(store).upsertEntities([{ kind: "firm", name: "Ghost", facts: {}, source: { kind: "agent_research", sourceUrl: null, retrievedAt: null, evidence: null, confidence: null } }], "agent:x")).rejects.toThrow(/Rejected/);
        expect((await new GraphDomain(store).snapshot()).nodes).toHaveLength(0);
    });

    it("upserts sourced investors with partners and deals, streams events, and scores fit", async () => {
        events.length = 0;
        const saved = await call("investors_upsert", {
            investors: [{
                kind: "firm",
                name: "Acme Ventures",
                facts: { stages: ["Seed", "pre-seed"], checkMinUsd: 250000, checkMaxUsd: 1000000, sectors: ["fintech"], geographies: ["Europe"], thesis: "Infrastructure for small businesses" },
                partners: [{ name: "Alex Kim", title: "Partner" }],
                deals: [{ company: "PayCo", round: "Seed", date: "2026-04-01", sectors: ["fintech"], sourceUrl: "https://news.example/payco" }],
            }],
            source,
        });
        expect(saved.error).toBeNull();
        const acme = saved.data.saved[0];
        expect(acme.created).toBe(true);
        expect(acme.fit.score).toBeGreaterThanOrEqual(90);
        expect(events.some((event) => event.type === "graph" && event.change.nodes?.some((node) => node.name === "Acme Ventures"))).toBe(true);

        const snapshot = await new GraphDomain(store).snapshot();
        const firm = snapshot.nodes.find((node) => node.name === "Acme Ventures")!;
        expect(firm.facts.thesis!.source).toMatchObject({ kind: "agent_research", sourceUrl: "https://acme.vc/team" });
        expect(firm.facts.thesis!.source.retrievedAt).toBeGreaterThan(0);
        expect(snapshot.deals[0]!.source.sourceUrl).toBe("https://news.example/payco");
        const alex = snapshot.nodes.find((node) => node.name === "Alex Kim")!;
        expect(snapshot.edges.find((edge) => edge.source === alex.id && edge.target === firm.id)?.kind).toBe("works_at");

        // Same name again merges instead of duplicating.
        await call("investors_upsert", { investors: [{ kind: "firm", name: "acme ventures", facts: { leads: true } }], source });
        expect((await new GraphDomain(store).snapshot()).nodes.filter((node) => node.kind === "firm")).toHaveLength(1);
    });

    it("imports the founder's LinkedIn export, links employers to firms, and finds ranked warm paths", async () => {
        const csv = "First Name,Last Name,URL,Email Address,Company,Position,Connected On\nJane,Doe,https://www.linkedin.com/in/jane,,Acme Ventures,Principal,15 Mar 2023\nRaj,Patel,https://www.linkedin.com/in/raj,,Beta,Founder,02 Jan 2021\n";
        const graph = new GraphDomain(store);
        const result = await graph.importContacts(parseContacts(csv), "Connections.csv");
        expect(result).toMatchObject({ format: "linkedin", created: 2, updated: 0, linked: 1 });
        const again = await graph.importContacts(parseContacts(csv), "Connections.csv");
        expect(again).toMatchObject({ created: 0, updated: 2 });

        const raj = (await graph.snapshot()).nodes.find((node) => node.name === "Raj Patel")!;
        const alex = (await graph.snapshot()).nodes.find((node) => node.name === "Alex Kim")!;
        const added = await call("graph_add_edge", { sourceId: raj.id, targetId: alex.id, kind: "worked_with", strength: 0.9, founderSaid: "Raj and Alex worked together at Stripe" });
        expect(added.error).toBeNull();
        expect(added.data.provenance.kind).toBe("founder");

        const firm = (await graph.snapshot()).nodes.find((node) => node.name === "Acme Ventures")!;
        events.length = 0;
        const paths = await call("graph_find_paths", { targetId: firm.id });
        // Raj → Alex (founder-confirmed colleague, sourced partner) 0.5·0.9·0.9 beats Jane's inferred employer match 0.5·0.9·0.75.
        expect(paths.data.paths.map((path: { connector: { name: string } }) => path.connector.name)).toEqual(["Raj Patel", "Jane Doe"]);
        expect(paths.data.paths[0].explanation).toMatch(/^Ask Raj Patel \(via Alex Kim\)/);
        expect(paths.data.paths[0].hops[1]).toMatchObject({ kind: "worked_with", provenance: "founder" });
        expect(paths.data.paths[1].hops[1]).toMatchObject({ kind: "works_at", provenance: "inferred" });
        expect(events.some((event) => event.type === "graph" && event.change.activity?.kind === "paths")).toBe(true);

        const search = await call("investors_search", { query: "acme", warmPathOnly: true });
        expect(search.data.results[0]).toMatchObject({ name: "Acme Ventures", hops: 2 });
        expect(search.data.results[0].bestWarmPath).toMatch(/Raj Patel.*Alex Kim works at Acme Ventures/);
    });

    it("pulses on enrich, never overwrites founder facts, and manages target lists", async () => {
        const graph = new GraphDomain(store);
        const firm = (await graph.snapshot()).nodes.find((node) => node.name === "Acme Ventures")!;
        await graph.upsertEntities([{ id: firm.id, kind: "firm", name: firm.name, facts: { location: { value: "Berlin", source: { kind: "founder", sourceUrl: null, retrievedAt: Date.now(), evidence: null, confidence: null } } }, source: firm.source }], "founder");

        events.length = 0;
        const start = await call("investors_enrich", { id: firm.id });
        expect(start.data.researching).toBe(true);
        expect(start.data.unknown).toContain("website");
        expect(events.at(-1)).toMatchObject({ type: "graph", change: { activity: { kind: "research", state: "start", ids: [firm.id], sessionId: "agent7" } } });
        const unsourced = await call("investors_enrich", { id: firm.id, facts: { website: "https://acme.vc" } });
        expect(unsourced.error).toMatch(/source/);
        await call("investors_enrich", { id: firm.id, facts: { website: "https://acme.vc", location: "London" }, source: { url: "https://acme.vc" } });
        const enriched = (await graph.getNode(firm.id))!;
        expect(enriched.facts.website!.value).toBe("https://acme.vc");
        expect(enriched.facts.location!.value).toBe("Berlin");

        const list = await call("lists_create", { name: "Seed leads" });
        expect((await call("lists_create", { name: "seed leads" })).data.id).toBe(list.data.id);
        const added = await call("lists_add", { listId: list.data.id, ids: [firm.id], note: "Best fit" });
        expect(added.data.members).toEqual([expect.objectContaining({ id: firm.id, note: "Best fit" })]);
        expect((await call("lists_add", { listId: list.data.id, ids: ["missing"] })).error).toMatch(/No graph entity/);

        const scores = await call("graph_score_fit", {});
        expect(scores.data.scores[0].components.map((c: { key: string }) => c.key)).toEqual(["stage", "check", "sector", "recent", "geography", "conflicts"]);
        const audit = await store.listAudit();
        expect(audit.some((event) => event.action === "graph.import" && event.actor === "founder")).toBe(true);
        expect(audit.some((event) => event.action === "lists.add" && event.actor === "agent:agent7")).toBe(true);
    });
});
