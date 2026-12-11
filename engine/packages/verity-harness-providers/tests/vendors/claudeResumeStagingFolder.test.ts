import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClaudeCodeCredential } from "@/vendors/claude/ClaudeCodeCredential.js";
import { ClaudeSession } from "@/vendors/claude/ClaudeSession.js";
import * as claudeAuth from "@/vendors/claude/impl/auth.js";
import { testContext } from "../testContext.js";

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

// The daemon keeps the Agent SDK's resume copies (an access-token copy of the login and of
// ~/.claude.json) private by making its own TMPDIR a folder inside the harness home. That holds
// only while the pinned SDK stages under the process's temporary directory at the time of the
// call; this pins it. No subprocess, keychain or network is reached.
describe("Claude resume staging", () => {
    it("stages under the process's current temporary directory", async () => {
        const root = await mkdtemp(join(tmpdir(), "claude-staging-folder-"));
        const configDir = join(root, "login");
        const privateTmp = join(root, "daemon-private-tmp");
        await mkdir(configDir);
        await mkdir(privateTmp, { mode: 0o700 });
        await writeFile(
            join(configDir, ".credentials.json"),
            JSON.stringify({ claudeAiOauth: { accessToken: "synthetic", expiresAt: 4e12 } }),
        );
        vi.stubEnv("TMPDIR", privateTmp);
        vi.spyOn(claudeAuth, "hasClaudeCodeLogin").mockResolvedValue(true);
        const credential = await ClaudeCodeCredential.tryLoad({ configDir, env: {} });
        if (credential === null) throw new Error("Missing synthetic credential.");
        let staged: string | undefined;
        const session = new ClaudeSession("staging-folder", {
            credential,
            env: { PATH: process.env["PATH"] },
            instructions: "",
            model: "haiku",
            tools: [],
            query: (parameters) =>
                query({
                    ...parameters,
                    options: {
                        ...parameters.options,
                        cwd: root,
                        pathToClaudeCodeExecutable: process.execPath,
                        spawnClaudeCodeProcess: (options) => {
                            staged = options.env?.["CLAUDE_CONFIG_DIR"];
                            throw new Error("Stop before any process starts.");
                        },
                    },
                }),
        });
        try {
            for await (const _event of session.run(testContext, {
                context: {
                    instructions: "",
                    messages: [
                        { role: "user", content: [{ type: "text", text: "First." }] },
                        { role: "assistant", content: [{ type: "text", text: "Answer." }] },
                        { role: "user", content: [{ type: "text", text: "Next." }] },
                    ],
                },
            })) {
                // Drain the deliberate failure.
            }
            expect(staged).toMatch(/claude-resume-/);
            expect(dirname(staged!)).toBe(privateTmp);
        } finally {
            session.destroy();
            await rm(root, { recursive: true, force: true });
        }
    });
});
