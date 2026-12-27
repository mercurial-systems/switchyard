// Scripted ACP agent for the Switchyard fundraising checks. The temporary
// profile selects it through the Gemini fixture, streams scripted turns
// through the actual ACP transport and records the tool calls for assertions.
import { appendFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as acp from "@agentclientprotocol/sdk";

const { turns } = await import(process.env.RUNWAY_MOCK_SCENARIO ? pathToFileURL(process.env.RUNWAY_MOCK_SCENARIO).href : "./scenario.mjs");
const logFile = process.argv[2] || process.env.RUNWAY_MOCK_LOG;
const log = (entry) => { if (logFile) appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), ...entry })}\n`); };
const sleep = (ms, signal) => new Promise((resolve) => { const t = setTimeout(resolve, ms); signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true }); });

const model = { id: "model", name: "Model", category: "model", type: "select", currentValue: "scripted", options: [{ value: "scripted", name: "Scripted (test)" }] };

/** Match the latest request after removing hidden context. */
export function latestInput(text) {
    return text
        .replace(/<conversation-(?:so-far|elsewhere)>[\s\S]*?<\/conversation-(?:so-far|elsewhere)>/g, "")
        .replace(/<runway-context>[\s\S]*?<\/runway-context>/g, "")
        .trim();
}

function pickTurn(input, raw) {
    const hit = (t, text) => (typeof t.match === "function" ? t.match(text, raw) : t.match.test(text));
    const paragraphs = input.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    for (let i = paragraphs.length - 1; i >= 0; i--) {
        const text = paragraphs.slice(i).join("\n\n");
        const turn = turns.find((t) => hit(t, text));
        if (turn) return turn;
    }
    return turns.find((t) => hit(t, input));
}

class MockAgent {
    sessions = new Map();
    constructor(connection) { this.connection = connection; }

    async initialize() {
        return { protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: false, mcpCapabilities: { http: true }, promptCapabilities: {} }, authMethods: [] };
    }

    async newSession({ mcpServers }) {
        const sessionId = `mock-${Math.random().toString(36).slice(2, 10)}`;
        this.sessions.set(sessionId, { mcpServers, vars: {}, abort: undefined, mcp: undefined });
        return { sessionId, configOptions: [model] };
    }

    async setSessionConfigOption() { return { configOptions: [model] }; }
    async authenticate() { return {}; }

    async cancel({ sessionId }) {
        log({ type: "cancel", sessionId });
        this.sessions.get(sessionId)?.abort?.abort();
    }

    async prompt({ sessionId, prompt }) {
        const session = this.sessions.get(sessionId);
        const raw = prompt.filter((block) => block.type === "text").map((block) => block.text).join("\n");
        const input = latestInput(raw);
        session.abort = new AbortController();
        session.history = `${session.history ?? ""}\n${raw}`;
        const ctx = { input, raw, history: session.history, vars: session.vars, signal: session.abort.signal, call: (name, args) => this.callTool(session, name, args) };
        const turn = pickTurn(input, raw);
        log({ type: "prompt", sessionId, input, raw, turn: turn?.name ?? null });
        const steps = turn ? turn.steps : [{ text: `Mock agent: no scripted turn matches "${input.slice(0, 160)}".` }];
        try {
            await this.run(sessionId, ctx, steps);
        } catch (error) {
            if (!ctx.signal.aborted) {
                log({ type: "error", sessionId, message: String(error?.message ?? error) });
                await this.say(sessionId, `Mock agent error: ${error?.message ?? error}`, ctx);
            }
        }
        const stopReason = ctx.signal.aborted ? "cancelled" : "end_turn";
        log({ type: "done", sessionId, turn: turn?.name ?? null, stopReason });
        return { stopReason };
    }

    async run(sessionId, ctx, steps) {
        for (let step of steps) {
            if (ctx.signal.aborted) return;
            if (typeof step === "function") step = await step(ctx);
            if (!step) continue;
            if (Array.isArray(step)) { await this.run(sessionId, ctx, step); continue; }
            if (step.text !== undefined) await this.say(sessionId, step.text, ctx);
            else if (step.thought !== undefined) await this.update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: step.thought } });
            else if (step.plan) await this.update(sessionId, { sessionUpdate: "plan", entries: step.plan.map((content, i) => ({ content, priority: "medium", status: i === 0 ? "in_progress" : "pending" })) });
            else if (step.tool) await this.nativeTool(sessionId, ctx, step.tool);
            else if (step.mcp) {
                const args = typeof step.args === "function" ? step.args(ctx) : step.args ?? {};
                const result = await this.mcpTool(sessionId, ctx, step.mcp, args);
                if (step.as) ctx.vars[step.as] = result;
            } else if (step.wait !== undefined) await sleep(step.wait, ctx.signal);
            else if (step.hang) await sleep(600_000, ctx.signal);
        }
    }

    async update(sessionId, update) { await this.connection.sessionUpdate({ sessionId, update }); }

    /** Streams text in small chunks so the console's streaming path is exercised. */
    async say(sessionId, text, ctx) {
        for (let i = 0; i < text.length; i += 24) {
            if (ctx.signal.aborted) return;
            await this.update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: text.slice(i, i + 24) } });
            await sleep(15);
        }
    }

    /** A native (agent-side) tool: shown in the transcript, gated by the founder's permission answer. */
    async nativeTool(sessionId, ctx, { title, kind = "execute", input = {}, output = "done", permission = false }) {
        const toolCallId = `tool-${Math.random().toString(36).slice(2, 10)}`;
        await this.update(sessionId, { sessionUpdate: "tool_call", toolCallId, title, kind, status: "pending", rawInput: input });
        if (permission) {
            const answer = await this.connection.requestPermission({
                sessionId,
                toolCall: { toolCallId, title, kind, status: "pending", rawInput: input },
                options: [
                    { optionId: "allow", name: "Allow once", kind: "allow_once" },
                    { optionId: "reject", name: "Deny", kind: "reject_once" },
                ],
            });
            const allowed = answer.outcome.outcome === "selected" && answer.outcome.optionId === "allow";
            log({ type: "permission", sessionId, title, allowed });
            if (!allowed) {
                await this.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "failed", content: [{ type: "content", content: { type: "text", text: "Denied by the founder." } }] });
                ctx.vars.denied = true;
                return;
            }
        }
        await this.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress" });
        await sleep(50, ctx.signal);
        await this.update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: { output }, content: [{ type: "content", content: { type: "text", text: output } }] });
    }

    /** Call a fundraising tool on the session's own endpoint. */
    async mcpTool(sessionId, ctx, name, args) {
        const result = await this.callTool(this.sessions.get(sessionId), name, args);
        if (result.isError) throw new Error(`${name} failed: ${result.text}`);
        return result.value;
    }

    async callTool(session, name, args) {
        if (!session.mcp) {
            const server = session.mcpServers.find((s) => s.type === "http");
            if (!server) throw new Error("The session is missing a tool bridge.");
            // Loaded on first use: model discovery starts this agent too, and should answer fast.
            const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
            const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
            const client = new Client({ name: "switchyard-mock-agent", version: "0" });
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: Object.fromEntries(server.headers.map((h) => [h.name, h.value])) } }));
            const { tools } = await client.listTools();
            session.mcp = { client, names: tools.map((t) => t.name) };
        }
        // The bridge names fundraising tools with a namespace prefix (e.g. mcp__runway__company_get_profile).
        const full = session.mcp.names.find((n) => n === name || n.endsWith(`__${name}`));
        if (!full) throw new Error(`The bridge has no tool ${name} (has ${session.mcp.names.length} tools).`);
        // The SDK's 60 s default is too short for a PDF render on a loaded machine.
        const call = () => session.mcp.client.callTool({ name: full, arguments: args }, undefined, { timeout: 600_000 });
        // One retry on a dropped connection to the bridge (seen on heavily loaded machines).
        const result = await call().catch((error) => (/fetch failed|ECONNRESET|socket/i.test(String(error?.message ?? error)) ? call() : Promise.reject(error)));
        const text = result.content?.map((c) => c.text ?? "").join("\n") ?? "";
        let value = text;
        try { value = JSON.parse(text); } catch { /* plain text result */ }
        log({ type: "mcp", name, args, isError: Boolean(result.isError), text: text.slice(0, 50_000) });
        return { isError: Boolean(result.isError), text, value };
    }
}

const stream = acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
new acp.AgentSideConnection((connection) => new MockAgent(connection), stream);
