import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AnthropicProvider } from "@verity-harness/providers";
import { afterEach, describe, expect, it } from "vitest";

import { ConfigModule } from "../../sources/config/index.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        temporaryDirectories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
    );
});

describe("Claude executable configuration", () => {
    it.each([
        // Unset: each session resolves the person's own `claude` when it starts Claude Code.
        [undefined, undefined],
        ["/opt/person/bin/claude", "/opt/person/bin/claude"],
    ])(
        "passes the configured executable (%s) to the Claude Agent SDK",
        async (executable, expected) => {
            const root = await mkdtemp(join(tmpdir(), "verity-claude-executable-"));
            temporaryDirectories.push(root);
            const configHome = join(
                root,
                process.platform === "darwin" ? "Verity/Config" : "verity/config",
            );
            await mkdir(configHome, { recursive: true });
            await writeFile(
                join(configHome, "verity-harness.toml"),
                [
                    "[providers]",
                    "default_enable = false",
                    "",
                    "[providers.claude]",
                    "enabled = true",
                    "credential_isolation = true",
                    'api_key = "test-key"',
                    ...(executable === undefined ? [] : [`executable = "${executable}"`]),
                ].join("\n"),
            );

            const config = await ConfigModule.load(join(root, ".verity"));
            const provider = await config.providers.resolve("claude", "anthropic/sonnet-5");

            expect(provider).toBeInstanceOf(AnthropicProvider);
            if (!(provider instanceof AnthropicProvider)) {
                throw new Error("Expected a Claude provider.");
            }
            const session = await provider.session("claude-executable", {
                instructions: "",
                tools: [],
            });
            try {
                expect(session).toHaveProperty("pathToClaudeCodeExecutable", expected);
            } finally {
                await session.destroy();
            }
        },
    );
});
