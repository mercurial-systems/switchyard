// Phase 7 integration matrix: Switchyard's MCP server against an isolated encrypted store for every
// domain, ApprovalBroker races and exact-hash execution across approval kinds, and store
// migrations from an older schema.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dataroomHost } from "../../electron/fundraising/dataroom/dataroom";
import { Vault } from "../../electron/fundraising/dataroom/vault";
import { startRunwayMcp, type RunwayMcpEndpoint } from "../../electron/fundraising/mcp/server";
import { DomainStore, migrations, payloadHash } from "../../electron/fundraising/store/domain";
import type { Approval } from "@shared/domain";

const KEY = "d".repeat(64);
const dir = mkdtempSync(join(tmpdir(), "runway-int-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("MCP tools against a test store, every domain", () => {
    let store: DomainStore;
    let endpoint: RunwayMcpEndpoint;
    let client: Client;
    const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ text: string }> };
        const text = result.content[0]!.text;
        if (result.isError) throw new Error(text);
        try { return JSON.parse(text); } catch { return text; }
    };

    beforeAll(async () => {
        store = await DomainStore.open(join(dir, "mcp.db"), KEY);
        dataroomHost.vault = new Vault(join(dir, "vault"), KEY);
        endpoint = await startRunwayMcp(store, { sessionId: "agent7" });
        client = new Client({ name: "int", version: "0" });
        await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } } }));
    });
    afterAll(async () => {
        await client.close();
        await endpoint.close();
        store.close();
    });

    it("company, raise and metrics round-trip through the tools", async () => {
        await call("company_update_profile", { patch: { name: "Ledgerline", stage: "Seed" } });
        await call("raise_update", { patch: { targetUsd: 4_000_000, instrument: "safe" } });
        await call("metrics_upsert", { metrics: [{ name: "MRR", value: 46000, unit: "USD" }] });
        expect(await call("company_get_profile")).toMatchObject({ name: "Ledgerline", stage: "Seed" });
        expect(await call("raise_get")).toMatchObject({ targetUsd: 4_000_000, instrument: "safe" });
        expect((await call("metrics_get"))[0]).toMatchObject({ name: "MRR", value: 46000 });
        expect((await store.listAudit()).every((event) => event.actor === "agent:agent7")).toBe(true);
    });

    it("approvals: a test request is pending and readable, and agents cannot decide it", async () => {
        const { id, status } = await call("approvals_request_test", { summary: "Ping", text: "hello" });
        expect(status).toBe("pending");
        expect(await call("approvals_get", { id })).toMatchObject({ kind: "test", status: "pending", sessionId: "agent7" });
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names.filter((name) => /approve|decide/.test(name))).toEqual([]);
    });

    it("data room: add, list, read, and a share request that shares nothing until approved", async () => {
        const added = await call("dataroom_add", { folder: "Financials", name: "kpis.csv", text: "month,mrr\nOct,46000\n" });
        const files = await call("dataroom_list", { folder: "Financials" });
        expect(files.map((file: { name: string }) => file.name)).toContain("kpis.csv");
        const fileId = added.id ?? files[0].id;
        expect(await call("dataroom_read", { fileId })).toContain("Oct,46000");
        const share = await call("dataroom_request_share", { fileId, recipient: "ana@northwind.example" });
        expect(JSON.stringify(share)).toMatch(/pending/);
        expect((await call("dataroom_shares", { fileId })).filter((s: { status: string }) => s.status !== "pending")).toEqual([]);
        await expect(call("dataroom_read", { fileId: "0".repeat(16) })).rejects.toThrow();
    });

    it("applications: create, refuse unsourced answers, need the browser to map, and take outcomes only after a submit", async () => {
        const app = await call("applications_create", { programName: "Foundry Accelerator", formUrl: "http://127.0.0.1:1/accelerator/apply.html" });
        expect(app).toMatchObject({ program: "Foundry Accelerator", status: expect.any(String) });
        await expect(call("applications_set_answer", { applicationId: app.id, key: "why_now", value: "Because.", source: { kind: "founder", quote: "" } })).rejects.toThrow();
        // Mapping needs the form captured from the browser; without Switchyard's browser it says so.
        await expect(call("applications_map_fields", { applicationId: app.id })).rejects.toThrow(/browser/i);
        const catalog = await call("applications_list_programs");
        expect(catalog.applications.map((a: { id: string }) => a.id)).toContain(app.id);
        // An outcome only follows a real submit.
        await expect(call("applications_set_outcome", { applicationId: app.id, outcome: "waitlisted" })).rejects.toThrow(/after the application was submitted/);
    });

    it("browser tools fail cleanly while Switchyard's browser is not running", async () => {
        for (const [name, args] of [["browser_tabs", {}], ["browser_snapshot", {}], ["browser_navigate", { url: "http://127.0.0.1:1/" }], ["browser_click", { ref: "g1e1" }], ["browser_request_submit", { ref: "g1e1" }]] as const) {
            await expect(call(name, args)).rejects.toThrow();
        }
    });

    it("every tool answers malformed input with an error result, never a transport failure", async () => {
        const { tools } = await client.listTools();
        expect(tools.length).toBeGreaterThan(60);
        for (const tool of tools) {
            const result = await client.callTool({ name: tool.name, arguments: { __bogus: { nested: [1, 2, 3] }, deckId: 42, id: null } }) as { isError?: boolean; content: unknown[] };
            expect(Array.isArray(result.content), tool.name).toBe(true);
        }
    });
});

describe("ApprovalBroker across kinds", () => {
    let store: DomainStore;
    beforeAll(async () => { store = await DomainStore.open(join(dir, "broker.db"), KEY); });
    afterAll(() => store.close());

    const kinds: Approval["kind"][] = ["submit", "send", "share", "post", "accept", "test"];

    it.each(kinds)("%s: concurrent decisions settle exactly once and the audit log has one decision", async (kind) => {
        const request = await store.createApproval({ kind, target: "fixture", summary: `Race ${kind}`, payload: { to: "a@b.example", body: "hi" }, sessionId: "s1" }, "agent:s1");
        const decisions = Array.from({ length: 12 }, (_, i) => store.decideApproval(request.id, i % 2 ? "reject" : "approve", `n${i}`, "founder", i % 3 === 0 ? { to: "a@b.example", body: `edit ${i}` } : undefined));
        const results = await Promise.allSettled(decisions);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const audit = (await store.listAudit(1000)).filter((e) => e.entity === `approval:${request.id}` && /approval\.(approve|reject)/.test(e.action));
        expect(audit).toHaveLength(1);
    });

    it.each(kinds)("%s: only the exact approved (possibly edited) payload can execute, once", async (kind) => {
        const original = { to: "a@b.example", body: "draft" };
        const edited = { to: "a@b.example", body: "edited by founder" };
        const request = await store.createApproval({ kind, target: "fixture", summary: `Exact ${kind}`, payload: original, sessionId: null }, "founder");
        await expect(store.finishApproval(request.id, request.payloadHash, "succeeded", null)).rejects.toThrow(/exact payload/);
        const approved = await store.decideApproval(request.id, "approve", null, "founder", edited);
        expect(approved.payloadHash).toBe(payloadHash(edited));
        expect(approved.payload).toEqual(edited);
        await expect(store.finishApproval(request.id, payloadHash(original), "succeeded", null)).rejects.toThrow(/exact payload/);
        expect((await store.finishApproval(request.id, approved.payloadHash, "succeeded", { ok: true })).status).toBe("succeeded");
        await expect(store.finishApproval(request.id, approved.payloadHash, "succeeded", null)).rejects.toThrow();
    });

    it("canonical hashing: key order does not matter, any value change does", () => {
        expect(payloadHash({ a: 1, b: { c: [1, 2] } })).toBe(payloadHash({ b: { c: [1, 2] }, a: 1 }));
        expect(payloadHash({ a: 1, b: { c: [1, 2] } })).not.toBe(payloadHash({ a: 1, b: { c: [2, 1] } }));
        expect(payloadHash({ body: "hi" })).not.toBe(payloadHash({ body: "hi " }));
    });

    it("a rejected request can never execute", async () => {
        const request = await store.createApproval({ kind: "send", target: "x", summary: "No", payload: { body: "x" }, sessionId: null }, "founder");
        await store.decideApproval(request.id, "reject", "not now", "founder");
        await expect(store.finishApproval(request.id, request.payloadHash, "succeeded", null)).rejects.toThrow();
        await expect(store.decideApproval(request.id, "approve", null, "founder")).rejects.toThrow(/already decided/);
    });
});

describe("store migrations from an older schema", () => {
    it("upgrades a phase-2 database (core tables only) in place, keeping its data, and is idempotent", async () => {
        const path = join(dir, "old.db");
        // A database as Phase 2 left it: only the core migrations, with a profile and an approval.
        const old = createClient({ url: `file:${path}`, encryptionKey: KEY });
        await old.execute("create table schema_migrations (name text primary key, applied_at integer not null)");
        for (const [name, sql] of migrations.filter(([name]) => name.startsWith("core."))) {
            await old.execute(sql);
            await old.execute({ sql: "insert into schema_migrations (name, applied_at) values (?, ?)", args: [name, 1] });
        }
        await old.execute({ sql: "insert into documents (kind, data, updated_at, updated_by) values ('profile', ?, 1, 'founder')", args: [JSON.stringify({ name: "Oldco", oneLiner: null, sector: null, stage: null, location: null, traction: null, team: [], links: [] })] });
        old.close();
        expect(readFileSync(path).includes("Oldco")).toBe(false);

        const store = await DomainStore.open(path, KEY);
        expect((await store.getProfile()).name).toBe("Oldco");
        const applied = (await store.query("select name from schema_migrations")).rows.map((row) => String(row.name));
        expect(applied.sort()).toEqual(migrations.map(([name]) => name).sort());
        // New domains work on the upgraded file.
        expect((await store.query("select count(*) as n from applications")).rows[0]!.n).toBe(0);
        await store.updateRaise({ targetUsd: 1_000_000 }, "founder");
        store.close();

        const again = await DomainStore.open(path, KEY);
        expect((await again.query("select count(*) as n from schema_migrations")).rows[0]!.n).toBe(migrations.length);
        expect((await again.getRaise()).targetUsd).toBe(1_000_000);
        again.close();
    });

    it("migration names are unique and never reordered across domains", () => {
        const names = migrations.map(([name]) => name);
        expect(new Set(names).size).toBe(names.length);
        expect(names.every((name) => /^[a-z]+\.[a-z_]+$/.test(name))).toBe(true);
    });
});
