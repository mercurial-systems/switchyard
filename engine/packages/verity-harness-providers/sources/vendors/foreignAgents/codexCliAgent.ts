import {
    foreignAgentLaunch,
    foreignAgentModelName,
    foreignModelsWithEfforts,
    type ForeignAgent,
    type ForeignAgentModel,
} from "@/vendors/foreignAgents/ForeignAgent.js";
import { codexAppServerConnect } from "@/vendors/codexAppServer/codexAppServerConnect.js";
import {
    codexAppServerLaunch,
    withCodexTools,
} from "@/vendors/codexAppServer/resolveCodexExecutable.js";
import { personalCodexHome, prepareCodexHome } from "@/vendors/codexAppServer/codexHome.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const models: readonly ForeignAgentModel[] = [
    model("gpt-6.1-sol", "Codex · GPT-6.1 Sol", "high"),
    model("gpt-6-sol", "Codex · GPT-6 Sol", "high"),
    model("gpt-6-luna", "Codex · GPT-6 Luna", "medium"),
    model("gpt-5.6-sol", "Codex · GPT-5.6 Sol", "medium"),
];

/**
 * Unmodified Codex through `codex app-server`, the typed API the Codex apps use: Codex's own
 * prompt, tools, sandbox and subagents, with Verity Harness's tools bridged over MCP, real mid-turn
 * steering, and the models the signed-in account serves. It runs only the pinned official release
 * installed with this engine, by absolute path; a configured `command` must be an absolute path to
 * another official Codex binary, and its `args` must start the app-server. Nothing is looked up on
 * PATH or fetched with `npx`.
 */
export const codexCliAgent: ForeignAgent = {
    type: "codex-cli",
    modelPrefix: "codex-cli",
    label: "Codex CLI",
    connect: (start) => {
        if (start.command !== undefined && !isAbsolute(start.command)) {
            throw new Error("harnesses.codex_cli.command must be an absolute path to Codex.");
        }
        // Never the person's own Codex setup: a home of this engine's, signed in by reference.
        if (start.stateDirectory === undefined) {
            throw new Error("Codex runs only in a Codex home of its own.");
        }
        const home = join(start.stateDirectory, "codex-home");
        const personal = personalCodexHome(start.env);
        const launch =
            start.command === undefined
                ? codexAppServerLaunch(start.env)
                : withCodexTools(foreignAgentLaunch(start, undefined));
        return async (cwd, client) => {
            prepareCodexHome(home, personal);
            // Commands may write the agent's folder and one private temporary folder of this
            // process's own (inside the daemon's private temp), never the shared /tmp. zsh keeps
            // here-documents under TMPPREFIX, so it points there too.
            const temporary = mkdtempSync(join(tmpdir(), "codex-"));
            try {
                const connection = await codexAppServerConnect(
                    {
                        ...launch,
                        env: {
                            ...launch.env,
                            CODEX_HOME: home,
                            TMPDIR: temporary,
                            TMPPREFIX: join(temporary, "zsh"),
                        },
                    },
                    start.onAccountUsage === undefined
                        ? {}
                        : { onAccountUsage: start.onAccountUsage },
                )(cwd, client);
                void connection.exited.finally(() =>
                    rmSync(temporary, { recursive: true, force: true }),
                );
                return connection;
            } catch (error) {
                rmSync(temporary, { recursive: true, force: true });
                throw error;
            }
        };
    },
    models,
    modelsFromSelector: (values) =>
        foreignModelsWithEfforts("codex-cli", values, (_value, name) => ({
            name: `Codex · ${name}`,
            contextWindow: 272_000,
        })),
    profile: {
        modelOptions: (selected, effort) => {
            const name = foreignAgentModelName("codex-cli", selected);
            if (name === undefined) return [];
            return [
                { configId: "model", value: name },
                ...(effort === undefined || !(EFFORTS as readonly string[]).includes(effort)
                    ? []
                    : [{ configId: "reasoning_effort", value: effort }]),
            ];
        },
        // Codex's sandbox; Codex never stops to ask, so the sandbox is the whole policy.
        permissionOptions: (mode) => [
            {
                configId: "mode",
                value:
                    mode === "read_only"
                        ? "read-only"
                        : mode === "full_access"
                          ? "danger-full-access"
                          : "workspace-write",
            },
        ],
    },
    credentialEnvironment: (credentials) => ({
        ...(credentials.apiKey === undefined ? {} : { OPENAI_API_KEY: credentials.apiKey }),
        ...(credentials.configDir === undefined ? {} : { CODEX_HOME: credentials.configDir }),
    }),
};

function model(
    name: string,
    label: string,
    defaultEffort: ForeignAgentModel["defaultEffort"],
): ForeignAgentModel {
    return {
        id: `codex-cli/${name}`,
        name: label,
        effortLevels: EFFORTS,
        defaultEffort,
        contextWindow: 272_000,
    };
}
