import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { defineAgentTool } from "@verity-harness/base";
import { childProcessEnvironment } from "@verity-harness/providers";
import { Type, type Static } from "@sinclair/typebox";

import type { SwitchyardBinding } from "./SwitchyardBinding.js";

export const SWITCHYARD_TOOL_TIMEOUT_MS = 30_000;
/** What the model is shown of each stream; the CLI itself may print at most four times this. */
export const SWITCHYARD_TOOL_OUTPUT_CHARS = 64 * 1024;

/**
 * The Switchyard subcommands an agent may run: the read-only ones and the record-keeping ones, which is
 * every command the CLI has. `null` means any arguments, which the CLI and the Switchyard rules check;
 * a list names the only second words allowed.
 */
const COMMANDS: Readonly<Record<string, readonly string[] | null>> = {
    help: null,
    whoami: null,
    inbox: null,
    team: null,
    brief: null,
    log: null,
    goal: ["list", "show", "create"],
    task: ["list", "show", "create", "assign", "status", "handoff"],
    say: null,
    deliver: null,
    review: null,
    decision: ["request"],
    decide: null,
    block: null,
    escalate: null,
    resolve: null,
    state: null,
    run: ["request"],
    // The autonomy record: a privileged step an autonomous run took (the Switchyard rules check the kind and the actor).
    autonomy: ["action"],
    // Read on demand instead of preloading: charter and company docs by section, a long message by its reference, earlier related work.
    kb: ["toc", "read"],
    handoff: ["read"],
    prior: null,
    // Connected apps: the Switchyard app's gateway makes the call and applies the founder's rules for the connection.
    connections: null,
    use: null,
    // Growing the team (a manager hires under themselves; the Switchyard rules check who may), the agents' own
    // browser inside the Switchyard app, and the company drive (their own file space and the founder's imports).
    hire: null,
    browser: null,
    drive: null,
    // Company memory (lessons learned from corrections and from the work), proposals of work nobody asked for, the job
    // library and rounds (who looks for work on their own). The Switchyard rules check who may do what.
    lesson: ["list", "add", "rewrite", "retire"],
    propose: null,
    jobs: null,
    rounds: null,
};

export const switchyardToolArgumentsSchema = Type.Object(
    {
        args: Type.Array(Type.String({ maxLength: 16_384 }), { minItems: 1, maxItems: 64 }),
    },
    { additionalProperties: false },
);

export const switchyardToolResultSchema = Type.Object({
    refused: Type.Optional(Type.String()),
    exitCode: Type.Union([Type.Integer(), Type.Null()]),
    stdout: Type.String(),
    stderr: Type.String(),
    timedOut: Type.Boolean(),
    truncated: Type.Boolean(),
});
export type SwitchyardToolResult = Static<typeof switchyardToolResultSchema>;

/** Why these arguments may not run, or nothing when they may. */
export function switchyardRefusal(args: readonly string[]): string | undefined {
    if (args.some((arg) => arg.includes("\0"))) return "Arguments may not contain NUL.";
    if (args.some((arg) => arg === "--as" || arg.startsWith("--as="))) {
        return "--as is refused: the Switchyard tool always acts as the agent this session belongs to.";
    }
    const [command, subcommand] = args;
    if (command === undefined || !Object.hasOwn(COMMANDS, command)) {
        return `"${command ?? ""}" is not a Switchyard command. The first argument must be one of: ${Object.keys(COMMANDS).join(", ")}.`;
    }
    const allowed = COMMANDS[command]!;
    if (allowed !== null && (subcommand === undefined || !allowed.includes(subcommand))) {
        return `switchyard ${command} takes one of: ${allowed.join(", ")}.`;
    }
    return undefined;
}

/**
 * Run the Switchyard CLI as the bound agent, in the daemon (outside any sandbox): it appends to the
 * switchyard record, which no agent's own shell may write. The identity and the record's location come
 * from the binding the Switchyard set when it created the session, never from the model.
 */
export async function runSwitchyardCommand(
    binding: SwitchyardBinding,
    args: readonly string[],
    timeoutMs = SWITCHYARD_TOOL_TIMEOUT_MS,
): Promise<SwitchyardToolResult> {
    const empty = { exitCode: null, stdout: "", stderr: "", timedOut: false, truncated: false };
    const refused = switchyardRefusal(args);
    if (refused !== undefined) return { ...empty, refused };
    const cli = join(binding.home, "bin", "switchyard");
    if (!existsSync(cli)) return { ...empty, refused: `The Switchyard CLI is not at ${cli}.` };
    const env = {
        ...childProcessEnvironment(),
        SWITCHYARD_AGENT_ID: binding.agentId,
        SWITCHYARD_HOME: binding.home,
        SWITCHYARD_STATE_DIR: binding.stateDir ?? join(binding.home, "state"),
    };
    return await new Promise((resolve) => {
        execFile(
            cli,
            [...args],
            {
                cwd: binding.home,
                env,
                timeout: timeoutMs,
                killSignal: "SIGKILL",
                maxBuffer: 4 * SWITCHYARD_TOOL_OUTPUT_CHARS,
                encoding: "utf8",
            },
            (error, stdout, stderr) => {
                const failure = error as (Error & { code?: unknown; killed?: boolean }) | null;
                const overflow = failure?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
                const timedOut = failure?.killed === true && !overflow;
                const exitCode =
                    failure === null ? 0 : typeof failure.code === "number" ? failure.code : null;
                const out = cap(stdout);
                const err = cap(
                    timedOut
                        ? `${stderr}\nswitchyard: stopped after ${timeoutMs / 1000} s.`
                        : exitCode === null && !overflow && failure !== null
                          ? `${stderr}\nswitchyard: ${failure.message}`
                          : stderr,
                );
                resolve({
                    exitCode,
                    stdout: out.text,
                    stderr: err.text,
                    timedOut,
                    truncated: overflow || out.truncated || err.truncated,
                });
            },
        );
    });
}

function cap(text: string): { text: string; truncated: boolean } {
    return text.length <= SWITCHYARD_TOOL_OUTPUT_CHARS
        ? { text, truncated: false }
        : {
              text: `${text.slice(0, SWITCHYARD_TOOL_OUTPUT_CHARS)}\n[output truncated]`,
              truncated: true,
          };
}

export function switchyardTool(binding: SwitchyardBinding) {
    return defineAgentTool({
        name: "switchyard",
        defer: false,
        description: [
            `Read and record your work on the Switchyard: goals, tasks, messages, deliverables, reviews, decisions, blockers and your state. Runs the Switchyard CLI with the given arguments; you always act as @${binding.agentId}, and --as is refused.`,
            "args[0] is the command: whoami, inbox, team [dept], brief [dept], log [N], goal list|show|create, task list|show|create|assign|status|handoff, say, deliver, review, decision request, decide, block, escalate, resolve, state, run request, autonomy action, kb toc|read <doc> [--section words] [--page N], handoff read <ref>, prior [task], connections [app] (the apps the founder connected and their tools), use <app> <tool> ['{json arguments}'], hire --title <role> --focus <what they own> (a manager or executive adds a report), browser open <url>|read|links|click <n>|type <n> <text>|back|shot|close (your web browser inside the Switchyard app), drive (your own file space and the founder's imports), lesson list|add|rewrite|retire (company memory: what the company learned), propose (suggest work nobody assigned: --why --outcome --done), jobs, rounds, help. Add --json for JSON output.",
            'Example: {"args": ["task", "status", "T-ABC123", "in_progress", "--note", "Started on the parser."]}',
        ].join("\n"),
        parameters: switchyardToolArgumentsSchema,
        returnType: switchyardToolResultSchema,
        capabilities: ["Read and record work on the Switchyard record."],
        // A Switchyard write is not repeatable (a message would be posted twice), so a call cut off by
        // a restart is reported as failed instead of being run again.
        durable: false,
        shouldReviewInAutoMode: () => false,
        execute: async (_ctx, { args }) => await runSwitchyardCommand(binding, args),
        isError: (result) => result.refused !== undefined || result.exitCode !== 0,
        toLLM: (result) => [
            {
                type: "text",
                text:
                    result.refused ??
                    ([result.stdout.trimEnd(), result.stderr.trimEnd()]
                        .filter(Boolean)
                        .join("\n") ||
                        `switchyard exited with ${result.exitCode ?? "no status"}.`),
            },
        ],
    });
}
