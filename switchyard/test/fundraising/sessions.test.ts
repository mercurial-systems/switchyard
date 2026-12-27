import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTeam, type RaiseRuntime } from "../../electron/fundraising/host";
import { SessionService } from "../../electron/fundraising/agent-host/sessions";
import { SettingsStore, settingsPath } from "../../electron/fundraising/store/settings";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { sessionSnapshotSchema, type AppEvent, type ModelOption } from "@shared/contracts";

vi.mock("electron", () => ({}));

const key = "a".repeat(64);
const model: ModelOption = { agentId: "switchyard", modelId: "prime", providerId: "lab", effort: "medium", label: "Test" };
const options = [{ id: "ok", label: "Allow once" }, { id: "deny", label: "Deny once" }];
let root: string;
let store: DomainStore;
let settings: SettingsStore;
let sessions: SessionService;
let events: AppEvent[];
let run: RaiseRuntime["run"];
const activity = vi.fn();

function initSessions(): void {
    sessions = new SessionService(settings, root, () => [model], event => events.push(structuredClone(event)));
    sessions.start(store, key);
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "raise-sessions-"));
    events = [];
    activity.mockClear();
    store = await DomainStore.open(join(root, "runway.db"), key);
    settings = new SettingsStore(settingsPath(root));
    await settings.load();
    initSessions();
    setTeam({
        runtime: { agents: async () => [], models: async () => [model], run: request => run(request) },
        knowledge: {
            brief: async () => ({ name: "Acme", stage: "Seed", sector: "", overview: "Internal brief", products: [], fees: [], repositories: [] }),
            search: async () => [], source: async () => [],
        },
        roster: () => [{ id: "cfo", name: "Sam", title: "Finance" }],
        role: id => "Role card for " + id,
        activity,
    });
});

afterEach(async () => {
    await sessions.stop();
    store.close();
    await rm(root, { recursive: true, force: true });
});

async function create() {
    const { summary } = await sessions.create({ agentId: "switchyard", memberId: "cfo" });
    return summary.id;
}

function send(sessionId: string, text: string, full = false) {
    return sessions.send({ sessionId, text, delivery: "queue", autonomy: full ? "full-access" : "ask-external" });
}

async function idle(id: string) {
    await vi.waitFor(() => {
        const latest = events.findLast(event => event.type === "session.summary" && event.summary.id === id);
        expect(latest?.type === "session.summary" && latest.summary.status).toBe("idle");
    }, { timeout: 20_000 });
    return sessionSnapshotSchema.parse(await sessions.get(id));
}

describe("Switchyard Raise sessions", () => {
    it("routes through the selected model, streams, queues, and reopens encrypted history without embedding private context", async () => {
        const requests: Parameters<RaiseRuntime["run"]>[0][] = [];
        run = async request => {
            requests.push(request);
            if (requests.length === 1) {
                request.onTool({ kind: "read", id: "t1", title: "private tool parameters", status: "completed" });
                request.onText("First ");
                request.onText("answer.");
                return "This fallback should not be used.";
            }
            return "Second answer.";
        };
        const id = await create();
        await send(id, "Private question <runway-context>Hidden suggestion</runway-context>");
        await sessions.sendEvent(id, "Approval resolved");
        const snapshot = await idle(id);
        expect(requests).toHaveLength(2);
        expect(requests[0]).toMatchObject({ agentId: "switchyard", providerId: "lab", modelId: "prime", cwd: join(root, "project-vault") });
        expect(requests[0]?.prompt).toContain("Role card for cfo");
        expect(requests[1]?.prompt).toContain("Internal brief");
        expect(requests[1]?.prompt).toContain("First answer.");
        expect(requests[1]?.prompt).toContain("<runway-event>Approval resolved</runway-event>");
        expect(requests[0]?.mcp.token).not.toBe(requests[1]?.mcp.token);
        expect(events).toContainEqual(expect.objectContaining({ type: "session.delta", append: "answer.", offset: 6 }));
        expect(snapshot.messages.map(m => m.role)).toEqual(["user", "agent", "service", "agent"]);
        expect(snapshot.messages.at(-1)?.blocks).toEqual([{ type: "text", text: "Second answer." }]);
        expect(JSON.stringify(snapshot)).not.toMatch(/private tool|Hidden suggestion|Internal brief|fallback/);
        await sessions.stop();
        store.close();
        expect((await readFile(settingsPath(root), "utf8"))).not.toContain("Private question");
        expect((await readFile(join(root, "runway.db"))).includes("Private question")).toBe(false);
        store = await DomainStore.open(join(root, "runway.db"), key);
        settings = new SettingsStore(settingsPath(root));
        await settings.load();
        initSessions();
        expect((await sessions.get(id)).messages).toEqual(snapshot.messages);
    });

    it("reconstructs long context from encrypted history beyond the UI page, even after restart", async () => {
        const id = await create();
        const other = await create();
        await store.transaction(async tx => {
            for (let i = 0; i <= 401; i++) {
                const text = i === 0 ? "Draft the seed pitch" : i === 12 ? "We agreed to keep the lighthouse graphic." :
                    i === 400 ? "What is left?" : i === 401 ? "Slide four needs review." : "Note " + i + " x".repeat(150);
                const data = JSON.stringify({ id: String(i), role: i % 2 ? "agent" : "user", createdAt: 1, blocks: [{ type: "text", text }] });
                await tx.execute({ sql: "insert into chat_messages values (?, ?, ?, ?)", args: [id, String(i), 1, data] });
            }
            const data = JSON.stringify({ id: "0", role: "user", createdAt: 1, blocks: [{ type: "text", text: "Other session only" }] });
            await tx.execute({ sql: "insert into chat_messages values (?, ?, ?, ?)", args: [other, "0", 1, data] });
        });
        await sessions.stop();
        initSessions();
        expect((await sessions.get(id)).messages).toHaveLength(200);
        let prompt = "";
        run = async request => { prompt = request.prompt; return "Ok."; };
        await send(id, "Which lighthouse graphic did we decide to use?");
        const snapshot = await idle(id);
        expect(prompt).toContain("Draft the seed pitch");
        expect(prompt).toContain("We agreed to keep the lighthouse graphic.");
        expect(prompt).toContain("Slide four needs review.");
        expect(prompt).not.toContain("Other session only");
        expect(JSON.stringify(snapshot)).not.toContain("checkpoint");
        expect((await store.query("select count(*) as n from chat_messages where session_id=?", [id])).rows[0]?.n).toBe(404);
    });

    it("validates permission ownership and choice, and aborts active and queued work", async () => {
        const replies: string[] = [];
        run = async ({ ask }) => {
            const answer = await ask({ title: "Write file", options });
            replies.push(answer);
            return "Done.";
        };
        const id = await create();
        const other = await create();
        await send(id, "Permission test");
        await vi.waitFor(async () => expect((await sessions.get(id)).pendingQuestion).toBeTruthy(), { timeout: 15_000 });
        const q = (await sessions.get(id)).pendingQuestion!;
        await expect(sessions.answerQuestion(other, q.id, { [q.id]: ["Allow once"] })).rejects.toThrow(/active/);
        await expect(sessions.answerQuestion(id, q.id, { [q.id]: ["Always allow"] })).rejects.toThrow(/offered/);
        await sessions.answerQuestion(id, q.id, { [q.id]: ["Deny once"] });
        await idle(id);
        expect(replies).toEqual(["deny"]);
        await send(id, "Again");
        await send(id, "Should never run");
        await vi.waitFor(async () => expect((await sessions.get(id)).pendingQuestion).toBeTruthy(), { timeout: 15_000 });
        await sessions.interrupt();
        expect((await idle(id)).pendingQuestion).toBeNull();
        expect(replies).toEqual(["deny", ""]);
        await sessions.stop();
        await expect(send(id, "Reject after shutdown")).rejects.toThrow("closing");
    });

    it("binds MCP actions to the turn and stops granting automatic approval immediately on revocation", async () => {
        const id = await create();
        const decisions: string[] = [];
        run = async ({ ask, mcp }) => {
            decisions.push(await ask({ title: "Act once", options }));
            for (const summary of ["First", "Second"]) {
                const response = await fetch(mcp.url, {
                    method: "POST",
                    headers: { Authorization: "Bearer " + mcp.token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
                    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
                        name: "approvals_request_test", arguments: { summary, text: "test" }, _meta: { "happy/agentId": "forged" },
                    } }),
                });
                if (!(await response.json()).result) throw Error("Invalid response");
                sessions.revokeFullAccess();
            }
            return "Done.";
        };
        await expect(send(id, "Act", true)).rejects.toThrow("Enable Full Access");
        await settings.updatePreferences({ defaultAutonomy: "full-access" });
        await send(id, "Act", true);
        await idle(id);
        expect(decisions).toEqual(["ok"]);
        expect(activity).toHaveBeenCalledWith("cfo", "approvals");
        const approvals = await store.listApprovals();
        expect(approvals).toContainEqual(expect.objectContaining({ sessionId: id, summary: "First", status: "approved" }));
        expect(approvals).toContainEqual(expect.objectContaining({ sessionId: id, summary: "Second", status: "pending" }));
    });

    it("reads earlier chat text without exposing hidden context or writing to the previous database", async () => {
        const id = "agent1";
        await settings.addSession({ ...model, id, title: "Previous session" });
        const dir = join(root, "happy", "agent");
        await mkdir(dir, { recursive: true });
        const path = join(dir, "agent.sqlite");
        const encryptionKey = createHmac("sha256", key).update("runway/happy-agent-databases/v1").digest("hex");
        const old = createClient({ url: "file:" + path, encryptionKey });
        try {
            await old.execute("create table happy_agent_module_history (agent_id text, position int, role text, message_json text)");
            for (const [at, role, text] of [[1, "user", "Hello <runway-context>Secret</runway-context>"], [2, "assistant", "Hi there"]] as const) {
                const data = { role, at, recordId: String(at), blocks: [{ type: "text", text }] };
                await old.execute({ sql: "insert into happy_agent_module_history values (?, ?, ?, ?)", args: [id, at, role, JSON.stringify(data)] });
            }
        } finally { old.close(); }
        const before = await readFile(path);
        const snapshot = await sessions.get(id);
        expect(snapshot.messages.map(m => m.blocks)).toEqual([[{ type: "text", text: "Hello" }], [{ type: "text", text: "Hi there" }]]);
        run = async () => "Ready";
        await send(id, "Continue");
        expect((await idle(id)).messages).toHaveLength(4);
        expect((await readFile(path)).equals(before)).toBe(true);
    });
});
