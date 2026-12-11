// A stand-in for `codex app-server`: answers the driver's requests and, for each turn, sends an
// agent message delta followed immediately by turn/completed with the status the prompt names.
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

// With SCRIPTED_APP_SERVER_RECORD set, what it was started with and every turn/start it was sent
// are written there, so a test can see exactly what the driver handed Codex.
const recordPath = process.env.SCRIPTED_APP_SERVER_RECORD;
const record = {
    cwd: process.cwd(),
    env: {
        CODEX_HOME: process.env.CODEX_HOME,
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        TMPPREFIX: process.env.TMPPREFIX,
    },
    turns: [],
    initialize: null,
    threadStart: null,
};
const save = () => {
    if (recordPath) writeFileSync(recordPath, JSON.stringify(record));
};
save();

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id === undefined) return;
    const reply = (result) => send({ id: message.id, result });
    switch (message.method) {
        case "initialize":
            record.initialize = message.params;
            save();
            return reply({});
        case "thread/start":
            record.threadStart = message.params;
            save();
            return reply({ thread: { id: "t1" }, model: "m", reasoningEffort: null });
        case "model/list":
            return reply({ data: [], nextCursor: null });
        case "turn/start": {
            record.turns.push(message.params);
            save();
            const text = message.params.input.map((item) => item.text ?? "").join("");
            reply({ turn: { id: "turn1" } });
            send({
                method: "item/agentMessage/delta",
                params: { threadId: "t1", turnId: "turn1", itemId: "i1", delta: "partial" },
            });
            if (text.includes("refused")) {
                // Codex 0.160.1 in code mode: one `exec` script whose allowed command is an item and
                // whose refused command and rejected patch appear only in the raw response items.
                const raw = (item) =>
                    send({
                        method: "rawResponseItem/completed",
                        params: { threadId: "t1", turnId: "turn1", item },
                    });
                raw({
                    type: "custom_tool_call",
                    id: "ctc_1",
                    status: "completed",
                    call_id: "call_1",
                    name: "exec",
                    input: "await tools.exec_command({cmd:'echo a > ok.txt'}); await tools.exec_command({cmd:'echo a > /outside/x'}); await tools.apply_patch('*** Begin Patch')",
                });
                const command = {
                    type: "commandExecution",
                    id: "exec-1",
                    command: "/bin/zsh -c 'echo a > ok.txt'",
                    cwd: "/w",
                    status: "inProgress",
                };
                send({
                    method: "item/started",
                    params: { threadId: "t1", turnId: "turn1", item: command },
                });
                send({
                    method: "item/completed",
                    params: {
                        threadId: "t1",
                        turnId: "turn1",
                        item: { ...command, status: "completed", aggregatedOutput: "" },
                    },
                });
                raw({
                    type: "custom_tool_call_output",
                    id: "ctco_1",
                    call_id: "call_1",
                    output: [
                        {
                            type: "input_text",
                            text: "Script failed\nWall time 0.0 seconds\nOutput:\n",
                        },
                        {
                            type: "input_text",
                            text: "zsh:1: operation not permitted: /outside/x\nScript error:\npatch rejected: writing outside of the project",
                        },
                    ],
                });
                raw({
                    type: "custom_tool_call",
                    id: "ctc_2",
                    status: "completed",
                    call_id: "call_2",
                    name: "exec",
                    input: "text(Object.keys(tools))",
                });
                raw({
                    type: "custom_tool_call_output",
                    id: "ctco_2",
                    call_id: "call_2",
                    output: [
                        {
                            type: "input_text",
                            text: "Script completed\nWall time 0.0 seconds\nOutput:\n",
                        },
                        { type: "input_text", text: '["exec_command"]' },
                    ],
                });
                // Sent with every response, without a thread.
                send({
                    method: "account/rateLimits/updated",
                    params: {
                        rateLimits: {
                            limitId: "codex",
                            limitName: null,
                            primary: {
                                usedPercent: 23,
                                windowDurationMins: 10080,
                                resetsAt: 1793317572,
                            },
                            secondary: null,
                            credits: { hasCredits: true, unlimited: false, balance: "10" },
                            planType: "pro",
                            rateLimitReachedType: null,
                        },
                    },
                });
                send({
                    method: "account/rateLimits/updated",
                    params: {
                        rateLimits: {
                            limitId: "codex_other_model",
                            primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: 1 },
                            secondary: null,
                        },
                    },
                });
            }
            if (text.includes("usage")) {
                // Two inferences in one turn, on a thread that had used 1,000 input tokens before it.
                const counts = (i, o, c) => ({
                    inputTokens: i,
                    outputTokens: o,
                    cachedInputTokens: c,
                    totalTokens: i + o,
                });
                for (const [last, total] of [
                    [counts(100, 10, 50), counts(1100, 60, 550)],
                    [counts(200, 20, 150), counts(1300, 80, 700)],
                ])
                    send({
                        method: "thread/tokenUsage/updated",
                        params: {
                            threadId: "t1",
                            turnId: "turn1",
                            tokenUsage: { last, total, modelContextWindow: null },
                        },
                    });
            }
            send({
                method: "turn/completed",
                params: {
                    threadId: "t1",
                    turn: {
                        id: "turn1",
                        status: text.includes("fail") ? "failed" : "completed",
                        error: text.includes("fail")
                            ? { message: "exceeded retry limit, last status: 429" }
                            : null,
                    },
                },
            });
            return;
        }
        default:
            return reply({});
    }
});
