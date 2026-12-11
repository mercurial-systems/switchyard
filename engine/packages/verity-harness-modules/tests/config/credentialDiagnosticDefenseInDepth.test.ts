import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
    AnthropicProvider,
    CodexProvider,
    GrokProvider,
    type BaseProvider,
    type BaseSession,
    type SessionEvent,
} from "@verity-harness/providers";
import { createRootContext } from "@steve.kite/stdlib";
import { expect, it, vi } from "vitest";
import type { ConfigModule } from "../../sources/config/index.js";
import { testConfigRootedAt } from "../support/configModule.js";
import { ScriptedSession } from "../support/ScriptedProvider.js";

it.each([
    {
        type: "codex",
        field: "api_key",
        model: "openai/gpt-5.6-sol",
        prototype: CodexProvider.prototype,
    },
    {
        type: "claude",
        field: "api_key",
        model: "anthropic/sonnet-5-5",
        prototype: AnthropicProvider.prototype,
    },
    {
        type: "claude",
        field: "oauth_token",
        model: "anthropic/sonnet-5-5",
        prototype: AnthropicProvider.prototype,
    },
    {
        type: "claude",
        field: "auth_token",
        model: "anthropic/sonnet-5-5",
        prototype: AnthropicProvider.prototype,
    },
    { type: "grok", field: "api_key", model: "xai/grok-4.6", prototype: GrokProvider.prototype },
    {
        type: "bedrock",
        field: "bearer_token",
        model: "anthropic/sonnet-5",
        prototype: AnthropicProvider.prototype,
    },
])(
    "removes a configured $type $field echoed in provider diagnostics",
    async ({ type, field, model, prototype }) => {
        const secret = "synthetic.Secret+Value_42";
        const root = await mkdtemp(join(tmpdir(), "diagnostic-secret-"));
        let config: ConfigModule | undefined;
        let session: BaseSession | undefined;
        try {
            const prose = `Credential rejected: ${secret}.\n\nKeep prefix${secret}suffix and ordinary text.`;
            const original: SessionEvent = {
                type: "done",
                state: "error",
                kind: "unknown",
                message: prose,
                providerError: {
                    type: "authentication",
                    diagnostics: { status: 401, code: secret, upstreamMessage: prose },
                },
            };
            const providerPrototype: BaseProvider = prototype;
            vi.spyOn(providerPrototype, "session").mockImplementation(
                async (id, options) =>
                    new ScriptedSession(
                        id,
                        [
                            [
                                {
                                    type: "text_delta",
                                    delta: `Ordinary output mentions ${secret}.`,
                                },
                                { type: "retrying", attempt: 1, reason: prose },
                                original,
                            ],
                        ],
                        options,
                    ),
            );
            config = await testConfigRootedAt(
                root,
                `
[providers]
default_enable = false
[providers.private_account]
type = "${type}"
enabled = true
credential_isolation = true
${field} = "${secret}"
${type === "bedrock" ? 'region = "us-east-1"\ntransport = "mantle"' : ""}
`,
            );
            const provider = await config.providers.resolve("private_account", model);
            if (provider === null) throw new Error("Missing fixture provider.");
            session = await provider.session("conversation", { instructions: "test" });
            const events: SessionEvent[] = [];
            for await (const event of session.run(createRootContext(), {
                context: { instructions: "test", messages: [] },
            }))
                events.push(event);
            expect(events[0]).toEqual({
                type: "text_delta",
                delta: `Ordinary output mentions ${secret}.`,
            });
            expect(events.at(-1)).toMatchObject({
                providerError: { diagnostics: { status: 401, code: secret } },
            });
            const done = events.at(-1);
            const retry = events[1];
            if (done?.type !== "done" || done.state !== "error" || retry?.type !== "retrying")
                throw new Error("Missing diagnostic events.");
            for (const text of [
                done.message,
                done.providerError?.diagnostics?.upstreamMessage,
                retry.reason,
            ]) {
                expect.soft(text).not.toContain(`rejected: ${secret}`);
                expect(text).toContain(`\n\nKeep prefix${secret}suffix and ordinary text.`);
            }
            expect(original.message).toBe(prose);
        } finally {
            await session?.destroy();
            await config?.closeProviders();
            vi.restoreAllMocks();
            await rm(root, { recursive: true, force: true });
        }
    },
);
