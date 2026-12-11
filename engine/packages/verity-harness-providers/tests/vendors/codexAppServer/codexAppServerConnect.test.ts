import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";

import type { AcpConnection } from "@/protocol/acp/AcpConnection.js";
import type { ProviderUsage } from "@/core/ProviderUsage.js";
import { codexAppServerConnect } from "@/vendors/codexAppServer/codexAppServerConnect.js";

const SERVER = fileURLToPath(new URL("./fixtures/scriptedAppServer.mjs", import.meta.url));

async function connect(
    updates: string[],
    options: {
        full?: acp.SessionUpdate[];
        usage?: ProviderUsage[];
        record?: string;
    } = {},
): Promise<AcpConnection> {
    const client = {
        requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
        sessionUpdate: async (params: acp.SessionNotification) => {
            // A slow client: the turn's end must still wait for this update.
            await new Promise((resolve) => setTimeout(resolve, 50));
            updates.push(params.update.sessionUpdate);
            options.full?.push(params.update);
        },
    } as acp.Client;
    return await codexAppServerConnect(
        {
            command: process.execPath,
            args: [SERVER],
            ...(options.record === undefined
                ? {}
                : { env: { SCRIPTED_APP_SERVER_RECORD: options.record } }),
        },
        { onAccountUsage: (usage) => options.usage?.push(usage) },
    )(mkdtempSync(join(tmpdir(), "codex-app-server-")), client);
}

describe("codexAppServerConnect", () => {
    it("ends a turn only after the updates Codex sent before it", async () => {
        const updates: string[] = [];
        const connection = await connect(updates);
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: tmpdir(),
                mcpServers: [],
            });
            const response = await connection.conn.prompt({
                sessionId,
                prompt: [{ type: "text", text: "hello" }],
            });
            expect(response.stopReason).toBe("end_turn");
            expect(updates).toEqual(["agent_message_chunk"]);
        } finally {
            connection.terminate();
        }
    });

    it("counts every inference of a turn, not only the last one", async () => {
        const connection = await connect([]);
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: tmpdir(),
                mcpServers: [],
            });
            const response = await connection.conn.prompt({
                sessionId,
                prompt: [{ type: "text", text: "usage" }],
            });
            expect(response.usage).toEqual({
                inputTokens: 300,
                outputTokens: 30,
                cachedReadTokens: 200,
                totalTokens: 330,
            });
        } finally {
            connection.terminate();
        }
    });

    it("records every exec script, refused commands included, and the plan windows (F4, F6)", async () => {
        const full: acp.SessionUpdate[] = [];
        const usage: ProviderUsage[] = [];
        const record = join(mkdtempSync(join(tmpdir(), "codex-record-")), "record.json");
        const connection = await connect([], { full, usage, record });
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: tmpdir(),
                mcpServers: [],
            });
            await connection.conn.prompt({
                sessionId,
                prompt: [{ type: "text", text: "refused" }],
            });
        } finally {
            connection.terminate();
        }
        // The raw items are asked for: the experimental API, on the thread's start.
        const seen = JSON.parse(readFileSync(record, "utf8")) as {
            initialize: { capabilities: { experimentalApi: boolean } };
            threadStart: { experimentalRawEvents: boolean };
        };
        expect(seen.initialize.capabilities.experimentalApi).toBe(true);
        expect(seen.threadStart.experimentalRawEvents).toBe(true);
        const calls = full.filter(
            (update): update is acp.ToolCall & { sessionUpdate: "tool_call" } =>
                update.sessionUpdate === "tool_call",
        );
        // The allowed command as Codex's item, and both scripts, settled with their outcome.
        expect(calls.map((call) => [call.toolCallId, call.title, call.status])).toEqual([
            ["exec-1", "/bin/zsh -c 'echo a > ok.txt'", "in_progress"],
            ["call_1", "exec", "failed"],
            ["call_2", "exec", "completed"],
        ]);
        const refused = JSON.stringify(calls[1]);
        expect(refused).toContain("echo a > /outside/x");
        expect(refused).toContain("operation not permitted: /outside/x");
        expect(refused).toContain("patch rejected");
        // Only the account-wide limit, its weekly primary placed by its length.
        expect(usage).toHaveLength(1);
        expect(usage[0]).toMatchObject({
            vendor: "codex",
            planName: "Pro",
            exhausted: false,
            windows: {
                fiveHour: null,
                weekly: { usedPercent: 23, resetsAt: 1793317572000, durationMs: 604_800_000 },
                monthly: null,
            },
            credits: { available: true, unlimited: false },
        });
    });

    it("reports a failed turn as an error instead of an empty answer", async () => {
        const connection = await connect([]);
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: tmpdir(),
                mcpServers: [],
            });
            await expect(
                connection.conn.prompt({ sessionId, prompt: [{ type: "text", text: "fail" }] }),
            ).rejects.toThrow("429");
        } finally {
            connection.terminate();
        }
    });
});
