import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startRunwayMcp, type RunwayMcpEndpoint } from "../../electron/fundraising/mcp/server";
import { DomainStore } from "../../electron/fundraising/store/domain";

const dir = mkdtempSync(join(tmpdir(), "runway-mcp-"));
let store: DomainStore;
let endpoint: RunwayMcpEndpoint;

async function connect(token: string) {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return client;
}

beforeAll(async () => {
    store = await DomainStore.open(join(dir, "db"), "c".repeat(64));
    endpoint = await startRunwayMcp(store, { sessionId: "agent42" });
});
afterAll(async () => {
    await endpoint.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
});

describe("Switchyard MCP server", () => {
    it("refuses requests without the launch token", async () => {
        await expect(connect("wrong")).rejects.toThrow();
    });

    it("lists tools, attributes calls to the calling session, and validates input", async () => {
        const client = await connect(endpoint.token);
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names).toEqual(expect.arrayContaining(["company_update_profile", "raise_update", "metrics_upsert", "approvals_request_test", "approvals_get", "browser_snapshot", "browser_request_submit"]));
        const offline = await client.callTool({ name: "browser_snapshot", arguments: {} });
        expect(offline.isError).toBe(true);

        await client.callTool({ name: "company_update_profile", arguments: { patch: { name: "Acme" } }, _meta: { "happy/agentId": "forged" } });
        expect((await store.getProfile()).name).toBe("Acme");
        expect((await store.listAudit())[0]?.actor).toBe("agent:agent42");

        const bad = await client.callTool({ name: "raise_update", arguments: { patch: { targetUsd: "lots" } } });
        expect(bad.isError).toBe(true);

        const pending = await client.callTool({ name: "approvals_request_test", arguments: { summary: "Test", text: "hello" } });
        const id = JSON.parse((pending.content as Array<{ text: string }>)[0]!.text).id as string;
        expect((await store.getApproval(id))?.sessionId).toBe("agent42");
        await client.close();
    });
});
