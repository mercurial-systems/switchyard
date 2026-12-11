import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withAgentConfig, type AgentModuleScope } from "@verity-harness/base";
import { CodexProvider, type BaseProvider, type SessionEvent } from "@verity-harness/providers";
import { createRootContext } from "@steve.kite/stdlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SwitchyardModule } from "../../sources/switchyard/SwitchyardModule.js";
import {
    switchyardRefusal,
    runSwitchyardCommand,
} from "../../sources/switchyard/switchyardTool.js";
import { diagnosticRuntime } from "../support/diagnosticRuntime.js";
import { ScriptedSession } from "../support/ScriptedProvider.js";

const roots: string[] = [];
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A Switchyard folder whose CLI records what it was run with, then prints and exits as told. */
function fakeSwitchyard(script = 'printf "out\\n"; printf "err\\n" >&2'): string {
    const home = mkdtempSync(join(tmpdir(), "switchyard-home-"));
    roots.push(home);
    mkdirSync(join(home, "bin"));
    writeFileSync(
        join(home, "bin", "switchyard"),
        `#!/bin/sh\nnode -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({args: process.argv.slice(2), cwd: process.cwd(), agent: process.env.SWITCHYARD_AGENT_ID, home: process.env.SWITCHYARD_HOME, state: process.env.SWITCHYARD_STATE_DIR, secret: process.env.SECRET_TOKEN}))' "${home}/ran.json" "$@"\n${script}\n`,
    );
    chmodSync(join(home, "bin", "switchyard"), 0o755);
    return home;
}

describe("the Switchyard tool", () => {
    it("refuses --as and anything that is not a Switchyard command", () => {
        expect(switchyardRefusal(["whoami", "--as", "founder"])).toContain("--as is refused");
        expect(switchyardRefusal(["say", "hub", "hi", "--as=founder"])).toContain("--as is refused");
        expect(switchyardRefusal(["rm", "-rf"])).toContain("not a Switchyard command");
        expect(switchyardRefusal(["--json", "whoami"])).toContain("not a Switchyard command");
        expect(switchyardRefusal(["constructor"])).toContain("not a Switchyard command");
        expect(switchyardRefusal(["task", "delete", "T-1"])).toContain(
            "switchyard task takes one of",
        );
        expect(switchyardRefusal(["goal"])).toContain("switchyard goal takes one of");
        expect(switchyardRefusal(["autonomy", "pause"])).toContain(
            "switchyard autonomy takes one of: action",
        );
        expect(switchyardRefusal(["say", "hub", "a\0b"])).toContain("NUL");
        for (const allowed of [
            ["whoami", "--json"],
            ["inbox"],
            ["task", "status", "T-1", "done", "--note", "shipped"],
            ["deliver", "T-1", "--title", "x", "--summary", "y", "--link", "a.md"],
            ["decision", "request", "--title", "t"],
            ["run", "request", "someone"],
            ["autonomy", "action", "--kind", "code", "--summary", "pushed task/T-1"],
            ["log", "5"],
        ]) {
            expect(switchyardRefusal(allowed)).toBeUndefined();
        }
    });

    it("runs the CLI as the bound agent with the bound record, whatever the environment says", async () => {
        const home = fakeSwitchyard();
        vi.stubEnv("SWITCHYARD_AGENT_ID", "someone-else");
        vi.stubEnv("SECRET_TOKEN", "never-passed");
        const result = await runSwitchyardCommand({ agentId: "maya-chen", home }, [
            "say",
            "hub",
            "hello",
        ]);
        expect(result).toEqual({
            exitCode: 0,
            stdout: "out\n",
            stderr: "err\n",
            timedOut: false,
            truncated: false,
        });
        expect(JSON.parse(readFileSync(join(home, "ran.json"), "utf8"))).toEqual({
            args: ["say", "hub", "hello"],
            cwd: expect.stringContaining("switchyard-home-"),
            agent: "maya-chen",
            home,
            state: join(home, "state"),
        });
        await runSwitchyardCommand({ agentId: "maya-chen", home, stateDir: "/scratch/state" }, [
            "inbox",
        ]);
        expect(JSON.parse(readFileSync(join(home, "ran.json"), "utf8")).state).toBe(
            "/scratch/state",
        );
    });

    it("reports a refusal without running anything, and caps time and output", async () => {
        const home = fakeSwitchyard();
        const refused = await runSwitchyardCommand({ agentId: "maya-chen", home }, [
            "whoami",
            "--as",
            "x",
        ]);
        expect(refused.refused).toContain("--as is refused");
        expect(() => readFileSync(join(home, "ran.json"))).toThrow();

        const slow = fakeSwitchyard("sleep 5");
        const timed = await runSwitchyardCommand(
            { agentId: "maya-chen", home: slow },
            ["inbox"],
            300,
        );
        expect(timed).toMatchObject({ timedOut: true, exitCode: null });
        expect(timed.stderr).toContain("stopped after 0.3 s");

        const loud = fakeSwitchyard("yes x | head -c 300000");
        const capped = await runSwitchyardCommand({ agentId: "maya-chen", home: loud }, ["log"]);
        expect(capped.truncated).toBe(true);
        expect(capped.stdout.length).toBeLessThan(70_000);
    });
});

describe("SwitchyardModule", () => {
    it("gives a bound agent its identity and the Switchyard tool, and an unbound one neither", async () => {
        const hooks = new SwitchyardModule().beforeStart();
        const scope = {} as AgentModuleScope;
        const bound = withAgentConfig(createRootContext(), {
            modules: {
                switchyard: {
                    agentId: "maya-chen",
                    home: "/switchyard",
                    instructions: "You are Maya.",
                },
            },
        });
        expect(await hooks.instructions?.(bound, scope)).toBe("You are Maya.");
        expect((await hooks.tools?.(bound, scope))?.map((tool) => tool.name)).toEqual([
            "switchyard",
        ]);
        for (const config of [
            {},
            { modules: { switchyard: { agentId: "founder", home: "/switchyard" } } },
            { modules: { switchyard: { agentId: "maya-chen", home: "relative" } } },
        ]) {
            const ctx = withAgentConfig(createRootContext(), config);
            expect(await hooks.tools?.(ctx, scope)).toEqual([]);
            expect(await hooks.instructions?.(ctx, scope)).toBe("");
        }
    });

    it("stores the binding the Switchyard sends when it creates the agent, and refuses the founder's", async () => {
        const fixture = await diagnosticRuntime("[harnesses.codex_cli]\nenabled = false\n");
        try {
            const folder = mkdtempSync(join(tmpdir(), "switchyard-role-"));
            roots.push(folder);
            const project = await fixture.client.registerProject({ path: folder });
            const workspaceId = project.project.id;
            const binding = {
                agentId: "maya-chen",
                home: "/switchyard",
                stateDir: "/switchyard-scratch/state",
                instructions: "You are Maya.",
            };
            const created = await fixture.client.createAgent({ workspaceId, switchyard: binding });
            const config = await fixture.runtime.system.config(fixture.ctx, created.agent.id);
            expect(config?.modules?.["switchyard"]).toEqual(binding);
            await expect(
                fixture.client.createAgent({
                    workspaceId,
                    switchyard: { agentId: "founder", home: "/switchyard" },
                }),
            ).rejects.toThrow();
        } finally {
            await fixture.close();
        }
    }, 60_000);

    it("runs from a real agent turn in read_only, outside the sandbox, as the bound agent", async () => {
        const home = fakeSwitchyard();
        const instructions: string[] = [];
        let turns = 0;
        const provider: BaseProvider = CodexProvider.prototype;
        vi.spyOn(provider, "session").mockImplementation(async (id, options) => {
            const session = new ScriptedSession(id, [], options);
            vi.spyOn(session, "run").mockImplementation((_ctx, request) =>
                (async function* (): AsyncGenerator<SessionEvent> {
                    const tokens = { input: 0, output: 0 };
                    if (id.startsWith("naming:")) {
                        yield { type: "done", state: "normal", tokens };
                        return;
                    }
                    instructions.push(request.context.instructions ?? "");
                    if (turns++ === 0) {
                        yield { type: "toolcall_start", callId: "record", name: "switchyard" };
                        yield {
                            type: "toolcall_end",
                            callId: "record",
                            arguments: JSON.stringify({ args: ["say", "hub", "Parser done."] }),
                        };
                        yield { type: "done", state: "tool_call", tokens };
                        return;
                    }
                    yield { type: "done", state: "normal", tokens };
                })(),
            );
            return session;
        });
        const fixture = await diagnosticRuntime(
            [
                "[providers]",
                "default_enable = false",
                "[providers.key]",
                'type = "codex"',
                "enabled = true",
                "credential_isolation = true",
                'api_key = "synthetic-key"',
                "[harnesses.codex_cli]",
                "enabled = false",
            ].join("\n"),
        );
        try {
            const folder = mkdtempSync(join(tmpdir(), "switchyard-role-"));
            roots.push(folder);
            const project = await fixture.client.registerProject({ path: folder });
            const created = await fixture.client.createAgent({
                workspaceId: project.project.id,
                switchyard: { agentId: "maya-chen", home, instructions: "You are Maya Chen." },
            });
            await fixture.client.sendMessage(created.agent.id, {
                text: "Record that the parser is done.",
                mode: {
                    providerId: "key",
                    modelId: "openai/gpt-5.6-sol",
                    effort: "medium",
                    serviceTier: null,
                    permissionMode: "read_only",
                },
            });
            await vi.waitFor(() => expect(existsSync(join(home, "ran.json"))).toBe(true), {
                timeout: 20_000,
                interval: 50,
            });
            expect(JSON.parse(readFileSync(join(home, "ran.json"), "utf8"))).toMatchObject({
                args: ["say", "hub", "Parser done."],
                agent: "maya-chen",
                home,
            });
            expect(instructions[0]).toContain("You are Maya Chen.");
        } finally {
            await fixture.close();
        }
    }, 60_000);

    it("offers a bound session only its profile's tools and none of the person's skills (F9)", async () => {
        const home = fakeSwitchyard();
        const seen: { id: string; tools: string[]; instructions: string }[] = [];
        const provider: BaseProvider = CodexProvider.prototype;
        vi.spyOn(provider, "session").mockImplementation(async (id, options) => {
            const session = new ScriptedSession(id, [], options);
            vi.spyOn(session, "run").mockImplementation((_ctx, request) =>
                (async function* (): AsyncGenerator<SessionEvent> {
                    if (!id.startsWith("naming:")) {
                        seen.push({
                            id,
                            tools: (options.tools ?? []).map((tool) => tool.name),
                            instructions: request.context.instructions ?? "",
                        });
                    }
                    yield { type: "done", state: "normal", tokens: { input: 0, output: 0 } };
                })(),
            );
            return session;
        });
        const fixture = await diagnosticRuntime(
            [
                "[providers]",
                "default_enable = false",
                "[providers.key]",
                'type = "codex"',
                "enabled = true",
                "credential_isolation = true",
                'api_key = "synthetic-key"',
                "[harnesses.codex_cli]",
                "enabled = false",
            ].join("\n"),
        );
        const mode = (permissionMode: "read_only" | "workspace_write") => ({
            providerId: "key",
            modelId: "openai/gpt-5.6-sol",
            effort: "medium" as const,
            serviceTier: null,
            permissionMode,
        });
        try {
            // The person's own skill, where the machine's HOME keeps them.
            mkdirSync(join(fixture.home, ".agents", "skills", "decoy-skill"), { recursive: true });
            writeFileSync(
                join(fixture.home, ".agents", "skills", "decoy-skill", "SKILL.md"),
                "---\nname: decoy-skill\ndescription: The person's own skill.\n---\nDecoy.\n",
            );
            const folder = mkdtempSync(join(tmpdir(), "switchyard-role-"));
            roots.push(folder);
            const project = await fixture.client.registerProject({ path: folder });
            const tools = {
                readOnly: ["exec_command", "write_stdin", "request_user_input"],
                workspaceWrite: [
                    "exec_command",
                    "write_stdin",
                    "request_user_input",
                    "apply_patch",
                ],
            };
            const bound = await fixture.client.createAgent({
                workspaceId: project.project.id,
                switchyard: { agentId: "maya-chen", home, tools },
            });
            const legacy = await fixture.client.createAgent({
                workspaceId: project.project.id,
                switchyard: { agentId: "maya-chen", home },
            });
            const plain = await fixture.client.createAgent({ workspaceId: project.project.id });
            const send = async (
                agentId: string,
                permissionMode: "read_only" | "workspace_write",
            ) => {
                const before = seen.length;
                await fixture.client.sendMessage(agentId, {
                    text: "Hello.",
                    mode: mode(permissionMode),
                });
                await vi.waitFor(() => expect(seen.length).toBeGreaterThan(before), {
                    timeout: 20_000,
                    interval: 50,
                });
                return seen.at(-1)!;
            };
            const readOnly = await send(bound.agent.id, "read_only");
            expect(readOnly.tools.sort()).toEqual(["switchyard", ...tools.readOnly].sort());
            expect(readOnly.instructions).not.toContain("decoy-skill");
            const writable = await send(bound.agent.id, "workspace_write");
            expect(writable.tools.sort()).toEqual(["switchyard", ...tools.workspaceWrite].sort());
            // A binding without lists (created before them) gets the record and questions only.
            expect((await send(legacy.agent.id, "workspace_write")).tools.sort()).toEqual([
                "request_user_input",
                "switchyard",
            ]);
            // Sessions the Switchyard did not bind keep the whole surface and the person's skills.
            const open = await send(plain.agent.id, "read_only");
            expect(open.tools.length).toBeGreaterThan(40);
            expect(open.tools).toContain("create_agent");
            expect(open.instructions).toContain("decoy-skill");
        } finally {
            await fixture.close();
        }
    }, 90_000);
});
