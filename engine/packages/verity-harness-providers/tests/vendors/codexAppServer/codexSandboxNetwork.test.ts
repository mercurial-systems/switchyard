import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ACP_NETWORK_ACCESS_META, ACP_WRITABLE_ROOTS_META } from "@/protocol/acp/AcpProvider.js";
import {
    codexAppServerConnect,
    sandboxPolicy,
} from "@/vendors/codexAppServer/codexAppServerConnect.js";

const SERVER = fileURLToPath(new URL("./fixtures/scriptedAppServer.mjs", import.meta.url));

// The autonomous switchyard profile maps to Codex's workspace-write sandbox with the network on and the work roots
// writable. Codex's app-server sandbox is on/off for the network (no host allow-list) and cannot fence reads; the Switchyard
// never selects danger-full-access. These are the properties the mapping must have.
describe("Codex sandbox for the autonomous switchyard profile", () => {
    it("workspace-write carries networkAccess and the extra writable roots; read-only and full-access are unchanged", () => {
        const cwd = "/work/web-app";
        const roots = ["/work/.cache", "/work/web-app"];
        expect(sandboxPolicy("workspace-write", cwd, roots, true)).toEqual({
            type: "workspaceWrite",
            writableRoots: ["/work/web-app", "/work/.cache"],
            networkAccess: true,
            excludeTmpdirEnvVar: false,
            excludeSlashTmp: true,
        });
        // Default stays network-off (a plain workspace-write run).
        expect(sandboxPolicy("workspace-write", cwd).networkAccess).toBe(false);
        expect(sandboxPolicy("read-only", cwd, [], true)).toEqual({
            type: "readOnly",
            networkAccess: false,
        });
        // full_access maps to danger-full-access, which the Switchyard never selects for a run.
        expect(sandboxPolicy("danger-full-access", cwd, roots, true)).toEqual({
            type: "dangerFullAccess",
        });
    });

    it("carries the network grant and writable roots from a session's _meta into the turn's sandbox", async () => {
        const record = join(mkdtempSync(join(tmpdir(), "codex-net-")), "record.json");
        const connection = await codexAppServerConnect(
            {
                command: process.execPath,
                args: [SERVER],
                env: { SCRIPTED_APP_SERVER_RECORD: record },
            },
            {},
        )(mkdtempSync(join(tmpdir(), "codex-net-cwd-")), {
            requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
            sessionUpdate: async () => {},
        });
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: tmpdir(),
                mcpServers: [],
                _meta: {
                    [ACP_NETWORK_ACCESS_META]: true,
                    [ACP_WRITABLE_ROOTS_META]: ["/work/.cache", "/work/web-app"],
                },
            });
            await connection.conn.prompt({ sessionId, prompt: [{ type: "text", text: "hello" }] });
        } finally {
            connection.terminate();
        }
        const seen = JSON.parse(readFileSync(record, "utf8")) as {
            turns: {
                sandboxPolicy: { type: string; networkAccess?: boolean; writableRoots?: string[] };
            }[];
        };
        const policy = seen.turns[0]!.sandboxPolicy;
        expect(policy.type).toBe("workspaceWrite");
        expect(policy.networkAccess).toBe(true);
        expect(policy.writableRoots).toEqual(
            expect.arrayContaining(["/work/.cache", "/work/web-app"]),
        );
    });
});
