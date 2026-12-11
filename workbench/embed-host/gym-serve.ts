/**
 * A stand-in engine for the render check: the real daemon from the engine's gym (real routes,
 * loop, tools, journal) with a scripted model and an emulated machine, so no vendor is called
 * and no process starts on this Mac. It writes `{ socketPath, token }` to the file named by
 * argv[2] and serves until SIGTERM.
 *
 * run (from the engine, which holds the gym and tsx):
 *   node --import <engine>/node_modules/tsx/dist/esm/index.mjs embed-host/gym-serve.ts <out.json>
 */
import { writeFileSync } from "node:fs";
import {
    createAgentGym,
    GYM_MODELS,
    type GymInferenceRequest,
    type GymTurn,
} from "../../engine/packages/verity-harness-gym/sources/index.ts";

const out = process.argv[2];
if (!out) throw new Error("usage: gym-serve.ts <out.json>");

const PATCH = [
    "*** Begin Patch",
    "*** Update File: README.md",
    "@@",
    " # Settlement notes",
    "-Teh batcher posts one commitment per window.",
    "+The batcher posts one commitment per window.",
    " It retries on a stale blockhash.",
    "*** End Patch",
].join("\n");

const scripts = new Map<string, readonly GymTurn[]>();
/** Token accounting for a scripted turn, so the usage panel has numbers to show. */
const usage = (input: number, output: number, cacheRead: number) => ({
    input,
    output,
    cacheRead,
    cacheWrite: 0,
    totalTokens: input + output,
});
const served = new Map<string, number>();
const titles = new Map<string, string>();

function scripted(request: GymInferenceRequest): GymTurn {
    if (request.instructions.includes("You name a piece of work"))
        return { content: [{ type: "text", text: titles.get(request.sessionId) ?? "Session" }] };
    const script = scripts.get(request.sessionId) ?? [
        { content: [{ type: "text", text: "Nothing more to do." }] },
    ];
    const index = served.get(request.sessionId) ?? 0;
    served.set(request.sessionId, index + 1);
    return script[Math.min(index, script.length - 1)]!;
}

const gym = await createAgentGym({
    files: {
        "README.md": "# Settlement notes\nTeh batcher posts one commitment per window.\nIt retries on a stale blockhash.\n",
        "AGENTS.md": "You are a scratch agent for the render check.\n",
    },
    inference: scripted,
    // The longest names the Switchyard shows (a Codex model with its service prefix, the widest
    // efforts), so the composer fit check measures real labels, not the gym's short ones.
    models: GYM_MODELS.map((model, index) => ({
        ...model,
        name: index === 0 ? "Codex · GPT-5.6-Luna" : "Codex · GPT-6.1-Sol",
        effortLevels: ["low", "medium", "high", "xhigh", "max"],
        defaultEffort: index === 0 ? "medium" : "xhigh",
    })),
    permissionMode: "workspace_write",
    // The engine built from source reports 0.0.0; the renderer accepts exactly that.
    version: "0.0.0",
});

const fix = gym.defaultSessionId;
titles.set(fix, "Fix the README typo");
scripts.set(fix, [
    {
        content: [
            { type: "reasoning", text: "Read the file first, then patch the typo." },
            { type: "tool_call", name: "exec_command", arguments: { cmd: "cat README.md" } },
        ],
        usage: usage(18_400, 220, 12_800),
    },
    {
        content: [{ type: "tool_call", name: "apply_patch", arguments: { patch: PATCH } }],
        usage: usage(19_100, 180, 18_300),
    },
    {
        content: [
            {
                type: "tool_call",
                name: "exec_command",
                arguments: { cmd: "grep -c commitment README.md && echo checks passed" },
            },
        ],
        usage: usage(19_600, 90, 19_000),
    },
    {
        content: [
            {
                type: "text",
                text: "Fixed the typo in `README.md` (**Teh → The**) and checked the file:\n\n- one line changed\n- the check passed",
            },
        ],
        usage: usage(19_900, 140, 19_500),
        // Streamed in small pieces, as a model would.
        textDeltaChunkSize: 6,
        textDeltaDelayMs: 15,
    },
]);
await gym.send("Fix the typo in README.md and check it.", { sessionId: fix });

const ask = await gym.createSession({ title: "Eng Lead · T-12" });
titles.set(ask.id, "Eng Lead · T-12");
scripts.set(ask.id, [
    {
        content: [
            {
                type: "tool_call",
                name: "request_user_input",
                arguments: {
                    context: "The settlement window can stay at 600 s or move to 300 s.",
                    questions: [
                        {
                            header: "Window",
                            question: "Which settlement window should the plan assume?",
                            options: [
                                { label: "600 s", description: "Keep the current window." },
                                { label: "300 s", description: "Halve it; needs the guest epoch." },
                            ],
                        },
                    ],
                },
            },
        ],
    },
    { content: [{ type: "text", text: "Noted." }] },
]);
// The question stays open, so the run waits for a person; do not wait for it to settle.
await gym.send("Draft the settlement plan for T-12.", { sessionId: ask.id, wait: false });

writeFileSync(out, JSON.stringify({ socketPath: gym.socketPath, token: gym.token, sessions: [fix, ask.id] }));
console.log(`gym serving at ${gym.socketPath}`);

const stop = async () => {
    await gym.dispose();
    process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
setInterval(() => undefined, 60_000);
