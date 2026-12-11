import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import type * as acp from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    CODEX_HOME_CONFIG,
    personalCodexHome,
    prepareCodexHome,
} from "@/vendors/codexAppServer/codexHome.js";
import { withCodexTools } from "@/vendors/codexAppServer/resolveCodexExecutable.js";
import { codexCliAgent } from "@/vendors/foreignAgents/codexCliAgent.js";

const SERVER = fileURLToPath(new URL("./fixtures/scriptedAppServer.mjs", import.meta.url));
const roots: string[] = [];

function root(): string {
    const directory = mkdtempSync(join(tmpdir(), "codex-home-"));
    roots.push(directory);
    return directory;
}

afterEach(() => {
    for (const directory of roots.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("the Codex home a session runs on", () => {
    it("holds only the Switchyard configuration and a link to the person's login", () => {
        const base = root();
        const personal = join(base, "person");
        mkdirSync(personal);
        writeFileSync(join(personal, "auth.json"), "SENTINEL-LOGIN");
        writeFileSync(join(personal, "config.toml"), '[mcp_servers.theirs]\ncommand = "x"\n');
        const home = prepareCodexHome(join(base, "codex-home"), personal);

        expect(statSync(home).mode & 0o777).toBe(0o700);
        expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(CODEX_HOME_CONFIG);
        expect(CODEX_HOME_CONFIG).not.toContain("mcp_servers");
        for (const feature of ["apps", "plugins", "computer_use", "browser_use", "hooks"]) {
            expect(CODEX_HOME_CONFIG).toMatch(new RegExp(`^${feature} = false$`, "m"));
        }
        expect(CODEX_HOME_CONFIG).toMatch(/^\[history\]\npersistence = "none"$/m);
        // code_mode_only models (all of them on a ChatGPT login) call every tool through the code-mode host.
        expect(CODEX_HOME_CONFIG).toMatch(/^code_mode_host = true$/m);
        // F9: no skill catalog (the person's ~/.agents/skills) and no bundled skills; no sub-agents
        // (v2 models offer spawn_agent unless [agents] is off), goals or terminal sessions.
        expect(CODEX_HOME_CONFIG).toMatch(/^\[skills\]\ninclude_instructions = false$/m);
        expect(CODEX_HOME_CONFIG).toMatch(/^\[skills\.bundled\]\nenabled = false$/m);
        expect(CODEX_HOME_CONFIG).toMatch(/^\[agents\]\nenabled = false$/m);
        for (const feature of ["multi_agent", "goals", "unified_exec_tty"]) {
            expect(CODEX_HOME_CONFIG).toMatch(new RegExp(`^${feature} = false$`, "m"));
        }
        // The login by reference: a link, never a copy, and the person's file untouched.
        expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(true);
        expect(readlinkSync(join(home, "auth.json"))).toBe(join(personal, "auth.json"));
        expect(readFileSync(join(personal, "auth.json"), "utf8")).toBe("SENTINEL-LOGIN");
    });

    it("replaces a stray login file or link and rewrites edited configuration", () => {
        const base = root();
        const home = join(base, "codex-home");
        mkdirSync(home, { recursive: true });
        writeFileSync(join(home, "auth.json"), "a copied login");
        writeFileSync(join(home, "config.toml"), "[mcp_servers.added]\n");
        prepareCodexHome(home, join(base, "person"));
        expect(readlinkSync(join(home, "auth.json"))).toBe(join(base, "person", "auth.json"));
        expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(CODEX_HOME_CONFIG);
        prepareCodexHome(home, join(base, "other"));
        expect(readlinkSync(join(home, "auth.json"))).toBe(join(base, "other", "auth.json"));
    });

    it("finds the person's login in the account's CODEX_HOME, else ~/.codex", () => {
        expect(personalCodexHome({ CODEX_HOME: "/Users/alex/.codex-work" })).toBe(
            "/Users/alex/.codex-work",
        );
        expect(personalCodexHome({})).toMatch(/[/\\]\.codex$/);
    });

    it("starts Codex on its own home and refuses to start without one", async () => {
        expect(() =>
            codexCliAgent.connect({ command: process.execPath, args: [SERVER], env: {} }),
        ).toThrow("Codex home of its own");

        const base = root();
        const record = join(base, "record.json");
        const connect = codexCliAgent.connect({
            command: process.execPath,
            args: [SERVER],
            env: { CODEX_HOME: join(base, "person"), SCRIPTED_APP_SERVER_RECORD: record },
            stateDirectory: join(base, "route"),
        });
        const connection = await connect(base, {
            requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
            sessionUpdate: async () => {},
        } as unknown as acp.Client);
        let temporary: string | undefined;
        try {
            const { sessionId } = await connection.conn.newSession({ cwd: base, mcpServers: [] });
            await connection.conn.setSessionConfigOption({
                sessionId,
                configId: "mode",
                value: "workspace-write",
            });
            await connection.conn.prompt({ sessionId, prompt: [{ type: "text", text: "hi" }] });
            const started = JSON.parse(readFileSync(record, "utf8")) as {
                env: { CODEX_HOME?: string; TMPDIR?: string; TMPPREFIX?: string };
                turns: { sandboxPolicy: unknown }[];
            };
            expect(started.env.CODEX_HOME).toBe(join(base, "route", "codex-home"));
            expect(readlinkSync(join(base, "route", "codex-home", "auth.json"))).toBe(
                join(base, "person", "auth.json"),
            );
            // F5: the agent's folder and a private temporary folder, no /tmp, no network.
            temporary = started.env.TMPDIR;
            expect(temporary).toMatch(/codex-/);
            expect(statSync(temporary!).mode & 0o777).toBe(0o700);
            expect(started.env.TMPPREFIX).toBe(join(temporary!, "zsh"));
            expect(started.turns[0]?.sandboxPolicy).toEqual({
                type: "workspaceWrite",
                writableRoots: [base],
                networkAccess: false,
                excludeTmpdirEnvVar: false,
                excludeSlashTmp: true,
            });
        } finally {
            connection.terminate();
        }
        // The private temporary folder goes with the Codex process.
        await vi.waitFor(() => expect(existsSync(temporary!)).toBe(false));
    });

    it("adds a session's extra writable roots to the sandbox, absolute paths only", async () => {
        const base = root();
        const record = join(base, "record.json");
        const workspace = join(base, "workspace");
        const connect = codexCliAgent.connect({
            command: process.execPath,
            args: [SERVER],
            env: { CODEX_HOME: join(base, "person"), SCRIPTED_APP_SERVER_RECORD: record },
            stateDirectory: join(base, "route"),
        });
        const connection = await connect(base, {
            requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
            sessionUpdate: async () => {},
        } as unknown as acp.Client);
        try {
            const { sessionId } = await connection.conn.newSession({
                cwd: base,
                mcpServers: [],
                _meta: { "verity/writableRoots": [workspace, "relative/folder", 7] },
            } as acp.NewSessionRequest);
            for (const mode of ["workspace-write", "read-only"]) {
                await connection.conn.setSessionConfigOption({
                    sessionId,
                    configId: "mode",
                    value: mode,
                });
                await connection.conn.prompt({ sessionId, prompt: [{ type: "text", text: "hi" }] });
            }
            const { turns } = JSON.parse(readFileSync(record, "utf8")) as {
                turns: { sandboxPolicy: { type: string; writableRoots?: string[] } }[];
            };
            expect(turns[0]?.sandboxPolicy.writableRoots).toEqual([base, workspace]);
            expect(turns[1]?.sandboxPolicy).toEqual({ type: "readOnly", networkAccess: false });
        } finally {
            connection.terminate();
        }
    });

    it("runs commands in a plain shell with the engine's environment", () => {
        expect(CODEX_HOME_CONFIG).toMatch(/^allow_login_shell = false$/m);
        expect(CODEX_HOME_CONFIG).toMatch(/^shell_snapshot = false$/m);
        expect(CODEX_HOME_CONFIG).toMatch(/^\[shell_environment_policy\]\ninherit = "all"$/m);
    });

    it("puts the release's bundled helpers first on PATH for a configured Codex too", () => {
        const base = root();
        const command = join(base, "vendor", "bin", "codex");
        mkdirSync(join(base, "vendor", "bin"), { recursive: true });
        expect(withCodexTools({ command, env: { PATH: "/usr/bin" } }).env).toEqual({
            PATH: "/usr/bin",
        });
        mkdirSync(join(base, "vendor", "codex-path"));
        expect(withCodexTools({ command, env: { PATH: "/usr/bin" } }).env?.["PATH"]).toBe(
            [join(base, "vendor", "codex-path"), "/usr/bin"].join(delimiter),
        );
    });
});
