import { createServer, type RequestListener, type Server, type ServerResponse } from "node:http";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { mkdir, readFile, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { clientFrameEvent, createAgentGym, type AgentGym } from "@verity-harness/gym";
import nacl from "tweetnacl";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";

const gyms = new Set<AgentGym>();
/** The agent a published session mirrors; its tag is `verity:<agent id>#<key digest>`. */
const agentOf = (tag: string) => tag.slice("verity:".length).split("#")[0]!;
const execFile = promisify(execFileCallback);
const servers = new Set<Server>();
const webSocketServers = new Set<WebSocketServer>();

afterEach(async () => {
    await Promise.all([...gyms].map(async (gym) => await gym.dispose()));
    gyms.clear();
    await Promise.all(
        [...webSocketServers].map(
            async (server) =>
                await new Promise<void>((resolve) => {
                    for (const socket of server.clients) socket.terminate();
                    server.close(() => resolve());
                }),
        ),
    );
    webSocketServers.clear();
    await Promise.all(
        [...servers].map(
            async (server) =>
                await new Promise<void>((resolve) => {
                    server.closeAllConnections();
                    server.close(() => resolve());
                }),
        ),
    );
    servers.clear();
});

describe("Verity Harness integration API", () => {
    it("creates a mobile bot at the session limit by replacing a conversation before any bot", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            inference: [
                { content: [{ type: "text", text: "Saved earlier answer." }] },
                { content: [{ type: "text", text: "Reactivated conversation." }] },
            ],
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        // One built-in bot and the gym's ordinary conversation already exist.
        for (let index = 0; index < 62; index += 1) {
            await gym.client.createBot({ name: `Capacity bot ${index}` });
        }
        const before = await gym.client.listBots();
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        await gym.waitUntil(
            () =>
                (verity.sessions.length === 64 &&
                    verity.sessions.every((session) => verity.hasRpc(`${session.id}:abort`))) ||
                undefined,
            "all 64 mobile sessions to connect",
            30_000,
        );
        // Deliberately make the newest bot the least recently updated conversation, proving
        // replacement follows durable updates rather than creation or connection order.
        const oldest = verity.sessions.find(
            (session) => session.metadata.bot?.id === before.bots.at(-1)!.id,
        )!;
        const conversation = verity.sessions.find((session) => session.metadata.bot === undefined)!;
        await gym.send("Save this conversation before replacing its subscription.", {
            sessionId: agentOf(oldest.tag),
        });
        for (const session of verity.sessions) {
            if (session.id === oldest.id) continue;
            await gym.client.saveAgentDraft(agentOf(session.tag), {
                draft: { ...gym.selection, permissionMode: "auto", text: "Refreshed on desktop." },
                updatedAt: Date.now(),
            });
        }
        const oldHistory = await gym.history(agentOf(oldest.tag));
        expect(JSON.stringify(oldHistory)).toContain("Saved earlier answer.");
        const request = {
            type: "verity-harness-spawn",
            clientRequestId: "capacity-bot-request",
            target: { kind: "bot", name: "Blocked bot" },
        };
        const result = await verity.spawn(request);
        expect(result).toMatchObject({ type: "success", sessionId: expect.any(String) });
        const after = await gym.client.listBots();
        expect(after.bots).toHaveLength(before.bots.length + 1);
        expect(after.bots.filter((bot) => bot.name === "Blocked bot")).toHaveLength(1);
        expect(await verity.spawn(request)).toEqual(result);
        expect(verity.sessions).toHaveLength(65);
        await gym.waitUntil(
            () => verity.connectedSessions.length === 64 || undefined,
            "the mobile subscription count to remain at 64",
        );
        expect(verity.endedSessions).toEqual([]);
        // A bot is never pushed out while a conversation can make room, however old the bot.
        expect(verity.connectedSessions).not.toContain(conversation.id);
        expect(verity.connectedSessions).toContain(oldest.id);
        for (const bot of before.bots) {
            expect(await gym.client.getBot(bot.id)).toMatchObject({ bot: { status: "active" } });
        }
        const concurrent = await Promise.all(
            ["one", "two"].map((suffix) =>
                verity.spawn({
                    ...request,
                    clientRequestId: `capacity-concurrent-${suffix}`,
                    target: { kind: "bot", name: `Concurrent bot ${suffix}` },
                }),
            ),
        );
        expect(concurrent).toEqual([
            { type: "success", sessionId: expect.any(String) },
            { type: "success", sessionId: expect.any(String) },
        ]);
        await gym.waitUntil(
            () => verity.connectedSessions.length === 64 || undefined,
            "64 subscriptions after concurrent creation",
        );
        // Every slot now holds a bot, so a new bot replaces the least recently updated one.
        expect(verity.connectedSessions).not.toContain(oldest.id);
        expect((await gym.history(agentOf(oldest.tag))).runs).toEqual(oldHistory.runs);
        // A new local event reactivates the same relay identity and resumes its durable history.
        await gym.send("Reactivate this conversation.", { sessionId: agentOf(oldest.tag) });
        await gym.waitUntil(
            () => verity.hasRpc(`${oldest.id}:abort`) || undefined,
            "the evicted conversation to reconnect",
        );
        expect(JSON.stringify(await gym.history(agentOf(oldest.tag)))).toContain(
            "Reactivated conversation.",
        );
        expect(new Set(verity.sessions.map((session) => session.id)).size).toBe(67);
        expect(verity.endedSessions).toEqual([]);
    }, 90_000);

    it("distinguishes unborn and clean native comparisons without widening a subfolder project", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            files: { "outside.txt": "outside", "selected/inside.txt": "inside" },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const git = async (...args: string[]) =>
            (
                await execFile("git", args, { cwd: gym.workspacePath, timeout: 10_000 })
            ).stdout.trim();
        await git("init", "--initial-branch=main");
        await git("config", "user.name", "Gym");
        await git("config", "user.email", "gym@example.test");
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === gym.workspacePath),
            "the unborn repository session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:gitState`) || undefined,
            "native Git registration",
        );
        const unborn = await gym.waitUntil(async () => {
            const result = (await verity.rpc(session.id, "gitState", {})) as {
                git?: { comparison: string };
            };
            return result.git?.comparison === "ready" ? result : undefined;
        }, "an unborn repository compared with the empty tree");
        expect(unborn).toMatchObject({
            success: true,
            git: {
                base: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
                files: expect.arrayContaining([
                    expect.objectContaining({ path: "outside.txt", status: "untracked" }),
                    expect.objectContaining({ path: "selected/inside.txt", status: "untracked" }),
                ]),
            },
        });
        await git("add", ".");
        await git("commit", "-m", "base");
        const base = await git("rev-parse", "HEAD");
        await git("update-ref", "refs/remotes/origin/main", base);
        const clean = await gym.waitUntil(async () => {
            const result = (await verity.rpc(session.id, "gitState", {})) as {
                git?: { base: string | null; comparison: string };
            };
            return result.git?.comparison === "ready" && result.git.base === base
                ? result
                : undefined;
        }, "a ready clean comparison");
        expect(clean).toMatchObject({
            success: true,
            git: { base, changedFiles: 0, countsExact: true, files: [] },
        });
        const selected = join(gym.workspacePath, "selected");
        await gym.createSession({ cwd: selected });
        const nested = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === selected),
            "the subfolder session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${nested.id}:gitState`) || undefined,
            "subfolder Git registration",
        );
        expect(await verity.rpc(nested.id, "gitState", {})).toMatchObject({
            success: false,
            code: "unsupported",
        });
        expect(await verity.rpc(nested.id, "readFile", { path: "inside.txt" })).toMatchObject({
            success: true,
            content: Buffer.from("inside").toString("base64"),
        });
        expect(
            await verity.rpc(nested.id, "readFileAtRevision", {
                path: "inside.txt",
                revision: base,
            }),
        ).toMatchObject({ success: true, content: Buffer.from("inside").toString("base64") });
        expect(
            await verity.rpc(nested.id, "readFileAtRevision", {
                path: "../outside.txt",
                revision: base,
            }),
        ).toMatchObject({ success: false, code: "invalid" });
    }, 60_000);

    it("reads each native bot's own workspace and refuses reads while it is being archived", async () => {
        const archiveRequested = new Set<string>();
        let releaseArchive!: () => void;
        const archiveReleased = new Promise<void>((resolve) => {
            releaseArchive = resolve;
        });
        const verity = await startProtocolVerityServer({
            authorizePairing: true,
            beforeArchive: async (id) => {
                archiveRequested.add(id);
                await archiveReleased;
            },
        });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        try {
            const first = (await gym.client.createBot({ name: "First Viewer" })).bot;
            const second = (await gym.client.createBot({ name: "Second Viewer" })).bot;
            if (first.compute.type !== "host" || second.compute.type !== "host")
                throw new Error("Bot workspaces must be local.");
            await writeFile(join(first.compute.path, "same.txt"), "first");
            await writeFile(join(second.compute.path, "same.txt"), "second");
            await gym.client.startVerityIntegration();
            await waitForIntegration(gym, "connected");
            const session = await gym.waitUntil(
                () => verity.sessions.find((item) => item.metadata.bot?.id === first.id),
                "the first bot session",
            );
            await gym.waitUntil(
                () => verity.hasRpc(`${session.id}:readFile`) || undefined,
                "bot read registration",
            );
            expect(
                await verity.rpc(session.id, "readFile", {
                    path: "same.txt",
                    cwd: second.compute.path,
                    workspaceId: second.workspaceId,
                }),
            ).toMatchObject({ success: true, content: Buffer.from("first").toString("base64") });
            expect(
                await verity.rpc(session.id, "readFile", {
                    path: join(second.compute.path, "same.txt"),
                }),
            ).toMatchObject({ success: false, code: "forbidden" });
            await gym.client.archiveBot(first.id, { ifMatch: first.version });
            await gym.waitUntil(
                () => archiveRequested.has(session.id) || undefined,
                "the held bot archive request",
            );
            expect(await verity.rpc(session.id, "readFile", { path: "same.txt" })).toMatchObject({
                success: false,
                code: "missing",
            });
        } finally {
            releaseArchive();
        }
    }, 60_000);

    it("reads a native child workspace without falling back to its parent folder", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            files: { "same.txt": "parent" },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const root = (await gym.client.listProjects()).projects.find(
            (project) =>
                project.compute.type === "host" && project.compute.path === gym.workspacePath,
        )!;
        await gym.waitForEvent(
            (event) =>
                event.type === "workspace.updated" &&
                event.payload.workspaceId === root.id &&
                event.payload.changes.initialization?.status === "ready",
            "the root workspace initialization",
        );
        const created = await gym.client.createWorkspace({
            agentId: gym.defaultSessionId,
            name: "Native child",
            parentId: root.id,
        });
        await gym.waitForEvent(
            (event) =>
                event.type === "workspace.updated" &&
                event.payload.workspaceId === created.workspace.id &&
                event.payload.changes.initialization?.status === "ready",
            "the child workspace initialization",
        );
        const child = (await gym.client.getWorkspace(created.workspace.id)).workspace;
        if (child.compute.type !== "host") throw new Error("The child workspace must be local.");
        const childPath = child.compute.path;
        await writeFile(join(childPath, "same.txt"), "child");
        await gym.client.createAgent({ id: "nativechildviewer", workspaceId: child.id });
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === childPath),
            "the child session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:readFile`) || undefined,
            "child read registration",
        );
        expect(await verity.rpc(session.id, "readFile", { path: "same.txt" })).toMatchObject({
            success: true,
            content: Buffer.from("child").toString("base64"),
        });
        expect(
            await verity.rpc(session.id, "readFile", { path: join(gym.workspacePath, "same.txt") }),
        ).toMatchObject({ success: false, code: "forbidden" });
    }, 60_000);

    it("compares native changes with origin/main's merge base and reads pinned before bytes", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            files: {
                "old.txt": "rename me\n",
                "modified.txt": "before\n",
                "deleted.txt": "delete me\n",
                "large.bin": Buffer.alloc(512 * 1024 + 1),
            },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const git = async (...args: string[]) =>
            (
                await execFile("git", args, { cwd: gym.workspacePath, timeout: 10_000 })
            ).stdout.trim();
        await git("init", "--initial-branch=main");
        await git("config", "user.name", "Gym");
        await git("config", "user.email", "gym@example.test");
        await git("add", ".");
        await git("commit", "-m", "base");
        const base = await git("rev-parse", "HEAD");
        await git("update-ref", "refs/remotes/origin/main", base);
        await git("checkout", "-b", "topic");
        await git("mv", "old.txt", "new.txt");
        await git("commit", "-m", "committed rename");
        await git("branch", "-f", "main", "HEAD");
        await gym.writeFile("modified.txt", "after\n");
        await unlink(join(gym.workspacePath, "deleted.txt"));
        await gym.writeFile("untracked.txt", "untracked\n");
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === gym.workspacePath),
            "the repository session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:gitState`) || undefined,
            "native Git RPC registration",
        );
        const state = await verity.rpc(session.id, "gitState", {});
        expect(state).toMatchObject({
            success: true,
            git: {
                base,
                comparison: "ready",
                changedFiles: 4,
                countsExact: true,
                filesTruncated: false,
                files: expect.arrayContaining([
                    expect.objectContaining({
                        path: "new.txt",
                        previousPath: "old.txt",
                        status: "renamed",
                    }),
                    expect.objectContaining({
                        path: "modified.txt",
                        status: "modified",
                        unstaged: true,
                    }),
                    expect.objectContaining({ path: "deleted.txt", status: "deleted" }),
                    expect.objectContaining({ path: "untracked.txt", status: "untracked" }),
                ]),
            },
        });
        expect(
            await verity.rpc(session.id, "readFileAtRevision", { path: "old.txt", revision: base }),
        ).toEqual({ success: true, content: Buffer.from("rename me\n").toString("base64") });
        expect(await verity.rpc(session.id, "readFile", { path: "new.txt" })).toMatchObject({
            success: true,
            content: Buffer.from("rename me\n").toString("base64"),
        });
        expect(
            await verity.rpc(session.id, "readFileAtRevision", {
                path: "untracked.txt",
                revision: base,
            }),
        ).toMatchObject({ success: false, code: "missing" });
        expect(
            await verity.rpc(session.id, "readFileAtRevision", {
                path: "large.bin",
                revision: base,
            }),
        ).toMatchObject({ success: false, code: "too_large" });
        expect(
            await verity.rpc(session.id, "readFileAtRevision", {
                path: "old.txt",
                revision: "f".repeat(40),
            }),
        ).toMatchObject({ success: false, code: "unavailable" });
        expect(
            await verity.rpc(session.id, "readFileAtRevision", {
                path: "old.txt",
                revision: "HEAD",
            }),
        ).toMatchObject({ success: false, code: "invalid" });
        // Without origin/main, the moved local main becomes the base.
        const topic = await git("rev-parse", "HEAD");
        await git("update-ref", "-d", "refs/remotes/origin/main");
        await gym.waitUntil(async () => {
            const result = (await verity.rpc(session.id, "gitState", {})) as {
                success: boolean;
                git?: { base: string | null; comparison: string };
            };
            return result.git?.comparison === "ready" && result.git.base === topic
                ? result
                : undefined;
        }, "missing origin/main to fall back to local main");
    }, 60_000);

    it("bounds native reads and refuses symlink escapes and FIFOs without blocking", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            files: {
                "maximum.bin": Buffer.alloc(512 * 1024, 255),
                "oversized.bin": Buffer.alloc(512 * 1024 + 1),
                "empty.txt": "",
            },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const outside = join(dirname(gym.workspacePath), "private.txt");
        await writeFile(outside, "outside");
        await symlink(outside, join(gym.workspacePath, "escape"));
        await execFile("mkfifo", [join(gym.workspacePath, "pipe")], { timeout: 10_000 });
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === gym.workspacePath),
            "the workspace session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:readFile`) || undefined,
            "native file RPC registration",
        );
        expect(await verity.rpc(session.id, "gitState", {})).toMatchObject({
            success: false,
            code: "unsupported",
        });
        expect(await verity.rpc(session.id, "readFile", { path: "maximum.bin" })).toMatchObject({
            success: true,
            content: Buffer.alloc(512 * 1024, 255).toString("base64"),
        });
        expect(await verity.rpc(session.id, "readFile", { path: "oversized.bin" })).toMatchObject({
            success: false,
            code: "too_large",
        });
        for (const path of [outside, "escape"])
            expect(await verity.rpc(session.id, "readFile", { path })).toMatchObject({
                success: false,
                code: "forbidden",
            });
        expect(await verity.rpc(session.id, "readFile", { path: "pipe" })).toMatchObject({
            success: false,
            code: "invalid",
        });
        expect(
            await verity.rpc(session.id, "readFile", {
                path: join(gym.workspacePath, "empty.txt"),
                cwd: dirname(gym.workspacePath),
            }),
        ).toMatchObject({ success: true, content: "" });
        expect(await readFile(outside, "utf8")).toBe("outside");
    }, 60_000);

    it("reads native session files over encrypted RPC without shell access", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            files: { "native.txt": "Native changes\n" },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === gym.workspacePath),
            "the workspace session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:abort`) || undefined,
            "session RPC registration",
        );
        expect(await verity.rpc(session.id, "readFile", { path: "native.txt" })).toMatchObject({
            success: true,
            content: Buffer.from("Native changes\n").toString("base64"),
        });
        expect(session.metadata.capabilities).toMatchObject({
            files: { read: true, write: false },
            shell: false,
        });
        expect(await verity.rpc(session.id, "readFile", { path: "absent.txt" })).toMatchObject({
            success: false,
            code: "missing",
        });
        expect(await verity.rpc(session.id, "readFile", { path: "../outside.txt" })).toMatchObject({
            success: false,
            code: "invalid",
        });
    }, 60_000);

    it.each(["immediate", "in-flight"] as const)(
        "restores a bot during %s relay archival",
        async (timing) => {
            const archiveRequested = new Set<string>();
            let releaseArchive!: () => void;
            const archiveReleased = new Promise<void>((resolve) => {
                releaseArchive = resolve;
            });
            const verity = await startProtocolVerityServer({
                authorizePairing: true,
                beforeArchive: async (sessionId) => {
                    archiveRequested.add(sessionId);
                    await archiveReleased;
                },
            });
            const gym = await createAgentGym({
                environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
                inference: [{ content: [{ type: "text", text: "Restored bot reply." }] }],
                timeoutMs: 20_000,
            });
            gyms.add(gym);
            let bot = (await gym.client.createBot({ name: "Race Bot" })).bot;
            await gym.client.startVerityIntegration();
            await waitForIntegration(gym, "connected");
            const published = await gym.waitUntil(
                () => verity.sessions.find((session) => session.metadata.bot?.id === bot.id),
                "the bot session",
            );
            try {
                bot = (await gym.client.archiveBot(bot.id, { ifMatch: bot.version })).bot;
                if (timing === "in-flight") {
                    await gym.waitUntil(
                        () => (archiveRequested.has(published.id) ? true : undefined),
                        "the held relay archive request",
                    );
                }
                bot = (await gym.client.unarchiveBot(bot.id, { ifMatch: bot.version })).bot;
                expect(
                    verity.sessions.filter((session) => session.tag === published.tag),
                ).toHaveLength(1);
            } finally {
                releaseArchive();
            }
            // A later name update is an observable barrier even if the immediate archive was
            // coalesced away before reaching the relay. Checking just 'active' could pass too soon.
            bot = (
                await gym.client.renameBot(
                    bot.id,
                    { name: "Restored Race Bot" },
                    { ifMatch: bot.version },
                )
            ).bot;
            await gym.waitUntil(
                () =>
                    verity.metadata.get(published.id)?.name === bot.name &&
                    verity.metadata.get(published.id)?.lifecycleState === "active"
                        ? true
                        : undefined,
                "the restored bot projection",
            );
            expect(verity.metadata.get(published.id)).not.toHaveProperty("archivedBy");
            expect(
                new Set(
                    verity.sessions
                        .filter((session) => session.tag === published.tag)
                        .map((session) => session.id),
                ),
            ).toEqual(new Set([published.id]));
            verity.deliver(published.id, {
                role: "user",
                content: { type: "text", text: "Are you still there?" },
                meta: {
                    model: gym.selection.modelId,
                    modelProviderId: gym.selection.providerId,
                    effort: gym.selection.effort,
                },
            });
            await gym.waitUntil(
                () =>
                    JSON.stringify(verity.outgoing.get(published.id) ?? []).includes(
                        "Restored bot reply.",
                    )
                        ? true
                        : undefined,
                "a phone reply after racing archive and restore",
            );
        },
        60_000,
    );

    it("reserves startup sync slots for bots before filling the 64-session cap with project chats", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        for (let index = 0; index < 64; index += 1) await gym.createSession();
        const bot = (await gym.client.createBot({ name: "Priority Bot" })).bot;
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        await gym.waitUntil(
            () => (verity.sessions.length === 64 ? true : undefined),
            "the full connection budget",
        );
        expect(verity.sessions.some((session) => session.metadata.bot?.id === bot.id)).toBe(true);
        expect(new Set(verity.sessions.map((session) => session.tag)).size).toBe(64);
    }, 60_000);

    it("keeps bot identity and conversation through relay messages, rename, archive and restore", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            inference: [{ content: [{ type: "text", text: "Mobile bot answer." }] }],
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        let bot = (await gym.client.createBot({ name: "Mobile Lifecycle Bot" })).bot;
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const published = await gym.waitUntil(
            () => verity.sessions.find((session) => session.metadata.bot?.id === bot.id),
            "the bot session",
        );
        verity.deliver(published.id, {
            role: "user",
            content: { type: "text", text: "Answer from mobile." },
            meta: {
                model: gym.selection.modelId,
                modelProviderId: gym.selection.providerId,
                effort: gym.selection.effort,
            },
        });
        await gym.waitUntil(
            () =>
                JSON.stringify(verity.outgoing.get(published.id) ?? []).includes(
                    "Mobile bot answer.",
                )
                    ? true
                    : undefined,
            "the bot's reply to reach the phone",
        );
        expect(JSON.stringify(await gym.history(bot.agent.id))).toContain("Answer from mobile.");
        bot = (
            await gym.client.renameBot(
                bot.id,
                { name: "Renamed Mobile Bot" },
                { ifMatch: bot.version },
            )
        ).bot;
        await gym.waitUntil(
            () => (verity.metadata.get(published.id)?.name === bot.name ? true : undefined),
            "the bot name to update on mobile",
        );
        bot = (await gym.client.archiveBot(bot.id, { ifMatch: bot.version })).bot;
        await gym.waitUntil(
            () =>
                verity.metadata.get(published.id)?.lifecycleState === "archived" ? true : undefined,
            "the bot to be archived on mobile",
        );
        bot = (await gym.client.unarchiveBot(bot.id, { ifMatch: bot.version })).bot;
        await gym.waitUntil(
            () =>
                verity.metadata.get(published.id)?.lifecycleState === "active" ? true : undefined,
            "the same conversation to be restored on mobile",
        );
        expect(verity.metadata.get(published.id)).not.toHaveProperty("archivedBy");
        expect(
            new Set(
                verity.sessions
                    .filter((session) => session.metadata.bot?.id === bot.id)
                    .map((session) => session.id),
            ),
        ).toEqual(new Set([published.id]));
        expect(JSON.stringify(await gym.history(bot.agent.id))).toContain("Answer from mobile.");
    }, 60_000);

    it("syncs idle and newly created bots without projects and reuses their sessions after restart", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const bot = (await gym.client.createBot({ name: "Mobile Assistant" })).bot;
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const published = await gym.waitUntil(
            () => verity.sessions.find((session) => session.metadata.bot?.id === bot.id),
            "the idle bot to appear on mobile",
        );
        expect(published.metadata).toMatchObject({
            bot: { id: bot.id, name: bot.name, workspaceId: bot.workspaceId },
        });
        expect(published.metadata).not.toHaveProperty("project");
        expect(published.metadata).not.toHaveProperty("workspace");
        const next = (await gym.client.createBot({ name: "New Mobile Bot" })).bot;
        await gym.waitUntil(
            () => verity.sessions.find((session) => session.metadata.bot?.id === next.id),
            "the new bot to appear without sending it a message",
        );
        await gym.restart();
        await waitForIntegration(gym, "connected");
        await gym.waitUntil(
            () =>
                verity.sessions.filter((session) => session.metadata.bot?.id === bot.id).length >= 2
                    ? true
                    : undefined,
            "the same bot to reconnect",
        );
        expect(
            new Set(
                verity.sessions
                    .filter((session) => session.metadata.bot?.id === bot.id)
                    .map((session) => session.tag),
            ),
        ).toEqual(new Set([published.tag]));
    }, 60_000);

    it("syncs flat composer metadata with the public draft API in both directions", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            inference: [{ content: [{ text: "Sent from desktop.", type: "text" }] }],
            timeoutMs: 15_000,
        });
        gyms.add(gym);
        await gym.client.startVerityIntegration();
        await waitForIntegration(gym, "connected");
        const session = await gym.waitUntil(
            () => verity.sessions.find((item) => item.metadata.path === gym.workspacePath),
            "the workspace session",
        );
        await gym.waitUntil(
            () => verity.hasRpc(`${session.id}:abort`) || undefined,
            "the Verity Harness session socket",
        );
        const remote = () => verity.metadata.get(session.id);

        const draft = {
            ...gym.selection,
            permissionMode: "auto" as const,
            text: "  Written on desktop\n",
        };
        const at = Date.now();
        await gym.client.saveAgentDraft(gym.defaultSessionId, { draft, updatedAt: at });
        await gym.waitUntil(
            () => (remote()?.draftUpdatedAt === at ? true : undefined),
            "the desktop draft on Verity Harness",
        );
        expect(remote()).toMatchObject({ draft, draftUpdatedAt: at, lastMode: null });
        expect(remote()).not.toHaveProperty("modelMode");
        const settled = verity.metadataVersion(session.id);

        const stream = gym.stream();
        try {
            await stream.opened();
            const phoneDraft = {
                ...draft,
                text: "  Finished on phone\n",
            };
            verity.updateMetadata(
                session.id,
                { draft: phoneDraft, draftUpdatedAt: at + 1 },
                inAnotherKeyOrder,
            );
            await stream.waitFor((frame) => {
                const event = clientFrameEvent(frame);
                return (
                    event?.type === "agent.draft.updated" &&
                    event.payload.draft.updatedAt === at + 1
                );
            }, "the phone draft on the desktop event stream");
            await expect(gym.client.getAgentDraft(gym.defaultSessionId)).resolves.toEqual({
                draft: { value: phoneDraft, updatedAt: at + 1 },
            });

            // A real edit publishes once; parsing the phone's key order must not add a write-back.
            const desktopDraft = {
                ...phoneDraft,
                permissionMode: "workspace_write" as const,
                text: "Back on desktop",
            };
            await gym.client.saveAgentDraft(gym.defaultSessionId, {
                draft: desktopDraft,
                updatedAt: at + 2,
            });
            await gym.waitUntil(
                () => (remote()?.draftUpdatedAt === at + 2 ? true : undefined),
                "the continued desktop draft on Verity Harness",
            );
            expect(verity.metadataVersion(session.id)).toBe(settled + 2);

            verity.updateMetadata(session.id, { lastMode: gym.selection });
            await gym.waitUntil(
                () => (remote()?.lastMode === null ? true : undefined),
                "Verity Harness to reject a client-written lastMode",
            );

            const version = verity.metadataVersion(session.id);
            verity.updateMetadata(session.id, { draft, draftUpdatedAt: at });
            await gym.waitUntil(
                () => (verity.metadataVersion(session.id) > version + 1 ? true : undefined),
                "a stale phone draft to be corrected",
            );
            expect(remote()).toMatchObject({ draft: desktopDraft, draftUpdatedAt: at + 2 });

            verity.updateMetadata(session.id, { draft: null, draftUpdatedAt: at + 3 });
            await gym.waitUntil(async () => {
                const current = (await gym.client.getAgentDraft(gym.defaultSessionId)).draft;
                return current.updatedAt === at + 3 ? current : undefined;
            }, "the phone clear on desktop");
            await expect(gym.client.getAgentDraft(gym.defaultSessionId)).resolves.toEqual({
                draft: { value: null, updatedAt: at + 3 },
            });
            await gym.client.saveAgentDraft(gym.defaultSessionId, {
                draft: null,
                updatedAt: at + 4,
            });
            await gym.waitUntil(
                () => (remote()?.draftUpdatedAt === at + 4 ? true : undefined),
                "the desktop clear on Verity Harness",
            );

            await gym.send("Keep this mode after sending.", { permissionMode: "read_only" });
            const lastMode = (await gym.client.getAgentMode(gym.defaultSessionId)).mode;
            await gym.waitUntil(
                () =>
                    JSON.stringify(remote()?.lastMode) === JSON.stringify(lastMode)
                        ? true
                        : undefined,
                "the last sent mode on Verity Harness",
            );
            expect(lastMode?.permissionMode).toBe("read_only");
            await gym.restart();
            await expect(gym.client.getAgentDraft(gym.defaultSessionId)).resolves.toEqual({
                draft: { value: null, updatedAt: at + 4 },
            });
            await expect(gym.client.getAgentMode(gym.defaultSessionId)).resolves.toEqual({
                mode: lastMode,
            });
            expect(gym.errors).toEqual([]);
        } finally {
            stream.close();
        }
    }, 45_000);

    it("returns pairing data and streams complete pairing and failure snapshots", async () => {
        let requests = 0;
        const serverUrl = await startVerityServer((_request, response) => {
            requests += 1;
            sendJson(
                response,
                requests === 1 ? { state: "requested" } : { state: "not-a-verity-state" },
            );
        });
        const gym = await createAgentGym({
            environment: {
                VERITY_HARNESS_RELAY_SERVER_URL: serverUrl,
            },
            timeoutMs: 15_000,
        });
        gyms.add(gym);

        const initial = await gym.client.getVerityIntegration();
        expect(initial.integration).toMatchObject({
            authorization: null,
            configured: false,
            error: null,
            status: "disconnected",
        });
        await expect(gym.client.getDesktopBootstrap()).resolves.toMatchObject({
            verityIntegration: initial.integration,
        });

        const stream = gym.stream();
        try {
            await stream.opened();
            const startedAt = Date.now();
            const started = await gym.client.startVerityIntegration();
            expect(started.integration).toMatchObject({
                authorization: {
                    data: expect.stringMatching(/^verity:\/\/terminal\?[A-Za-z0-9_-]+$/u),
                    expiresAt: expect.any(Number),
                    kind: "qr",
                },
                configured: false,
                error: null,
                status: "pairing",
            });
            expect(started.integration.authorization?.expiresAt).toBeGreaterThanOrEqual(
                startedAt + 110_000,
            );
            expect(started.integration.authorization?.expiresAt).toBeLessThanOrEqual(
                Date.now() + 120_000,
            );

            const pairingFrame = await stream.waitFor((frame) => {
                const event = clientFrameEvent(frame);
                return (
                    event?.type === "verity.integration.updated" &&
                    event.payload.integration.status === "pairing"
                );
            }, "the Verity Harness pairing event");
            const pairingEvent = clientFrameEvent(pairingFrame);
            expect(pairingEvent?.type).toBe("verity.integration.updated");
            if (pairingEvent?.type !== "verity.integration.updated") {
                throw new Error(
                    "The pairing update was not a typed Verity Harness integration event.",
                );
            }
            expect(pairingEvent.payload.integration).toEqual(started.integration);

            const failedFrame = await stream.waitFor((frame) => {
                const event = clientFrameEvent(frame);
                return (
                    event?.type === "verity.integration.updated" &&
                    event.payload.integration.status === "failed"
                );
            }, "the Verity Harness authorization failure event");
            const failedEvent = clientFrameEvent(failedFrame);
            expect(failedEvent?.type).toBe("verity.integration.updated");
            if (failedEvent?.type !== "verity.integration.updated") {
                throw new Error(
                    "The failure update was not a typed Verity Harness integration event.",
                );
            }
            expect(failedEvent.payload.integration).toMatchObject({
                authorization: null,
                configured: false,
                error: {
                    code: "invalid_response",
                    message: expect.any(String),
                },
                status: "failed",
            });
            await expect(gym.client.getVerityIntegration()).resolves.toEqual({
                integration: failedEvent.payload.integration,
            });
        } finally {
            stream.close();
        }
    }, 30_000);

    it("keeps disconnected state when Verity Harness cannot create an authorization request", async () => {
        const serverUrl = await startVerityServer((_request, response) => {
            sendJson(response, { error: "unavailable" }, 503);
        });
        const gym = await createAgentGym({
            environment: {
                VERITY_HARNESS_RELAY_SERVER_URL: serverUrl,
            },
            timeoutMs: 15_000,
        });
        gyms.add(gym);
        const before = await gym.client.getVerityIntegration();
        const eventsBefore = (await gym.events()).filter(
            (event) => event.type === "verity.integration.updated",
        );

        let caught: unknown;
        try {
            await gym.client.startVerityIntegration();
        } catch (error: unknown) {
            caught = error;
        }
        expect(caught).toMatchObject({
            body: { integration: before.integration },
            code: "verity_unavailable",
            status: 503,
        });
        await expect(gym.client.getVerityIntegration()).resolves.toEqual(before);
        expect(
            (await gym.events()).filter((event) => event.type === "verity.integration.updated"),
        ).toEqual(eventsBefore);
    }, 30_000);

    it("reports a disabled integration and refuses to start it", async () => {
        const gym = await createAgentGym({
            config: "[settings]\nverity_integration = false\n",
            timeoutMs: 15_000,
        });
        gyms.add(gym);
        const before = await gym.client.getVerityIntegration();
        expect(before.integration).toMatchObject({
            authorization: null,
            configured: false,
            error: null,
            status: "disabled",
        });

        let caught: unknown;
        try {
            await gym.client.startVerityIntegration();
        } catch (error: unknown) {
            caught = error;
        }
        expect(caught).toMatchObject({
            body: { integration: before.integration },
            code: "unsupported",
            status: 503,
        });
        await expect(gym.client.getVerityIntegration()).resolves.toEqual(before);
    }, 30_000);

    it("joins concurrent starts and exposes idempotent cancel, re-pair, and unlink controls", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: false });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 15_000,
        });
        gyms.add(gym);

        const [first, joined] = await Promise.all([
            gym.client.startVerityIntegration(),
            gym.client.startVerityIntegration(),
        ]);
        expect(joined).toEqual(first);
        expect(verity.authorizationRequests).toBe(1);

        const cancelled = await gym.client.cancelVerityIntegration();
        expect(cancelled.integration).toMatchObject({
            authorization: null,
            configured: false,
            error: null,
            status: "disconnected",
        });
        await expect(gym.client.cancelVerityIntegration()).resolves.toEqual(cancelled);

        const replacement = await gym.client.rePairVerityIntegration();
        expect(replacement.integration.status).toBe("pairing");
        if (
            first.integration.status !== "pairing" ||
            replacement.integration.status !== "pairing"
        ) {
            throw new Error("Verity Harness did not return the two pairing authorizations.");
        }
        expect(replacement.integration.authorization.data).not.toBe(
            first.integration.authorization.data,
        );

        const unlinked = await gym.client.disconnectVerityIntegration();
        expect(unlinked.integration).toMatchObject({
            authorization: null,
            configured: false,
            error: null,
            status: "disconnected",
        });

        const externalHome = join(dirname(gym.verityHome), "credentials", "verity");
        await writeLegacyCredentials(externalHome, "changed-after-unlink", verity.url, 9);
        await expect(gym.client.disconnectVerityIntegration()).resolves.toEqual(unlinked);
        await gym.restart();
        await expect(waitForIntegration(gym, "connected")).resolves.toMatchObject({
            configured: true,
        });
    }, 30_000);

    it("authorizes, connects an existing agent, and preserves ordered state across restart", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: true });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);

        const started = await gym.client.startVerityIntegration();
        expect(started.integration.status).toBe("pairing");
        const connected = await waitForIntegration(gym, "connected");
        expect(connected.configured).toBe(true);
        expect(verity.machineRegistrations).toBe(1);
        await gym.waitUntil(
            () => (verity.sessionCreations > 0 ? verity.sessionCreations : undefined),
            "the existing agent to be attached to Verity Harness",
        );

        const publicSnapshot = JSON.stringify(connected);
        expect(publicSnapshot).not.toContain("verity-authorized-token");
        expect(publicSnapshot).not.toContain(Buffer.alloc(32, 7).toString("base64"));
        const settingsPath = join(gym.verityHome, "agent", "verity", "settings.json");
        await expect(readFile(settingsPath, "utf8")).resolves.toContain(verity.url);

        await gym.restart();
        const restarted = await waitForIntegration(gym, "connected");
        expect(restarted.version > connected.version).toBe(true);
        expect(verity.machineRegistrations).toBeGreaterThanOrEqual(2);
        expect(verity.authorizationRequests).toBe(2);
    }, 45_000);

    it("suppresses rejected imported credentials across restart and accepts a changed login", async () => {
        const verity = await startProtocolVerityServer({
            authorizePairing: false,
            registrationStatus: (token) => (token === "rejected-token" ? 401 : 200),
        });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const externalHome = join(dirname(gym.verityHome), "credentials", "verity");
        await writeLegacyCredentials(externalHome, "rejected-token", verity.url, 3);

        await gym.restart();
        const rejected = await waitForIntegration(gym, "failed");
        expect(rejected).toMatchObject({
            configured: false,
            error: { code: "credentials_rejected" },
        });
        const daemonCredentialPath = join(gym.verityHome, "agent", "verity", "access.key");
        await expect(stat(daemonCredentialPath)).rejects.toMatchObject({ code: "ENOENT" });
        const registrationsAfterRejection = verity.machineRegistrations;

        await gym.restart();
        const suppressed = await gym.client.getVerityIntegration();
        expect(suppressed.integration).toMatchObject({
            configured: false,
            status: "disconnected",
        });
        expect(verity.machineRegistrations).toBe(registrationsAfterRejection);
        const pairing = await gym.client.startVerityIntegration();
        expect(pairing.integration.status).toBe("pairing");
        await gym.client.cancelVerityIntegration();

        await writeLegacyCredentials(externalHome, "replacement-token", verity.url, 4);
        await gym.restart();
        const restored = await waitForIntegration(gym, "connected");
        expect(restored.configured).toBe(true);
        expect(verity.machineRegistrations).toBeGreaterThan(registrationsAfterRejection);
    }, 60_000);

    it("revalidates a failed socket handshake and invalidates credentials rejected by HTTP", async () => {
        const verity = await startProtocolVerityServer({
            authorizePairing: false,
            registrationStatus: (_token, attempt) => (attempt === 1 ? 200 : 401),
            socketMode: "reject",
        });
        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 20_000,
        });
        gyms.add(gym);
        const externalHome = join(dirname(gym.verityHome), "credentials", "verity");
        await writeLegacyCredentials(externalHome, "socket-token", verity.url, 5);

        await gym.restart();
        const failed = await waitForIntegration(gym, "failed");
        expect(failed).toMatchObject({
            configured: false,
            error: { code: "credentials_rejected" },
        });
        expect(verity.machineRegistrations).toBe(2);
        expect(verity.socketConnections).toBeGreaterThanOrEqual(1);
    }, 45_000);

    it("does not inspect or copy external credentials while the integration is disabled", async () => {
        const verity = await startProtocolVerityServer({ authorizePairing: false });
        const gym = await createAgentGym({
            config: "[settings]\nverity_integration = false\n",
            environment: { VERITY_HARNESS_RELAY_SERVER_URL: verity.url },
            timeoutMs: 15_000,
        });
        gyms.add(gym);
        const externalHome = join(dirname(gym.verityHome), "credentials", "verity");
        await writeLegacyCredentials(externalHome, "private-disabled-token", verity.url, 6);

        await gym.restart();
        const state = await gym.client.getVerityIntegration();
        expect(state.integration).toMatchObject({ configured: false, status: "disabled" });
        expect(verity.machineRegistrations).toBe(0);
        await expect(
            stat(join(gym.verityHome, "agent", "verity", "access.key")),
        ).rejects.toMatchObject({ code: "ENOENT" });
        await expect(
            stat(join(gym.verityHome, "agent", "verity", "machine.json")),
        ).rejects.toMatchObject({ code: "ENOENT" });
    }, 30_000);
});

async function startVerityServer(handler: RequestListener): Promise<string> {
    const server = createServer(handler);
    servers.add(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    return `http://127.0.0.1:${String(address.port)}`;
}

function sendJson(response: ServerResponse, body: unknown, status = 200): void {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
}

interface ProtocolVerityServer {
    hasRpc(method: string): boolean;
    rpc(sessionId: string, method: string, params: unknown): Promise<unknown>;
    spawn(params: unknown): Promise<unknown>;
    readonly connectedSessions: readonly string[];
    readonly endedSessions: readonly string[];
    readonly metadata: ReadonlyMap<string, Record<string, unknown>>;
    metadataVersion(sessionId: string): number;
    /** Writes merged metadata as a phone would; `shape` may re-serialize it the way another client would. */
    updateMetadata(
        sessionId: string,
        patch: Record<string, unknown>,
        shape?: (metadata: Record<string, unknown>) => Record<string, unknown>,
    ): void;
    readonly outgoing: ReadonlyMap<string, readonly unknown[]>;
    deliver(sessionId: string, message: unknown): void;
    readonly sessions: readonly {
        id: string;
        tag: string;
        metadata: { bot?: { id: string }; [key: string]: unknown };
    }[];
    readonly url: string;
    readonly authorizationRequests: number;
    readonly machineRegistrations: number;
    readonly sessionCreations: number;
    readonly socketConnections: number;
}

async function startProtocolVerityServer(options: {
    authorizePairing: boolean;
    beforeArchive?: (sessionId: string) => Promise<void>;
    registrationStatus?: (token: string, attempt: number) => number;
    socketMode?: "connect" | "reject";
}): Promise<ProtocolVerityServer> {
    let authorizationRequests = 0;
    let machineRegistrations = 0;
    let sessionCreations = 0;
    let socketConnections = 0;
    const rpcSockets = new Map<string, WebSocket>();
    const rpcAnswers = new Map<string, (value: string) => void>();
    let nextRpc = 0;
    let machineId: string | undefined;
    const endedSessions: string[] = [];
    const sessions: {
        id: string;
        tag: string;
        metadata: { bot?: { id: string }; [key: string]: unknown };
    }[] = [];
    const sessionIds = new Map<string, string>();
    const metadata = new Map<string, Record<string, unknown>>();
    const metadataVersions = new Map<string, number>();
    const outgoing = new Map<string, unknown[]>();
    const incoming = new Map<
        string,
        {
            seq: number;
            id: string;
            createdAt: number;
            updatedAt: number;
            localId: null;
            content: { t: string; c: string };
        }[]
    >();
    const secret = new Uint8Array(32).fill(7);
    const encode = (value: unknown): string => {
        const nonce = nacl.randomBytes(24);
        return Buffer.concat([
            Buffer.from(nonce),
            Buffer.from(nacl.secretbox(Buffer.from(JSON.stringify(value)), nonce, secret)),
        ]).toString("base64");
    };
    const decode = (value: string): Record<string, unknown> | undefined => {
        const bytes = Buffer.from(value, "base64");
        const plaintext = nacl.secretbox.open(bytes.subarray(24), bytes.subarray(0, 24), secret);
        // Credential-adoption scenarios deliberately use another account key. Those payloads
        // stay opaque to this fixture, just as they do to the real relay.
        if (!plaintext) return undefined;
        return JSON.parse(Buffer.from(plaintext).toString("utf8"));
    };
    const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://verity.test");
        void readRequestBody(request).then(
            (body) => {
                if (request.method === "POST" && url.pathname === "/v1/auth/request") {
                    authorizationRequests += 1;
                    const parsed = JSON.parse(body) as { publicKey: string };
                    if (!options.authorizePairing || authorizationRequests === 1) {
                        sendJson(response, { state: "requested" });
                        return;
                    }
                    sendJson(response, {
                        response: sealVerityAuthorization(secret, parsed.publicKey),
                        state: "authorized",
                        token: "verity-authorized-token",
                    });
                    return;
                }
                if (request.method === "POST" && url.pathname === "/v1/machines") {
                    machineRegistrations += 1;
                    machineId = (JSON.parse(body) as { id: string }).id;
                    const token = bearerToken(request.headers.authorization);
                    const status = options.registrationStatus?.(token, machineRegistrations) ?? 200;
                    if (status !== 200) {
                        sendJson(response, { error: "registration rejected" }, status);
                        return;
                    }
                    sendJson(response, {
                        machine: { daemonStateVersion: 1, metadataVersion: 1 },
                    });
                    return;
                }
                if (request.method === "POST" && url.pathname === "/v1/sessions") {
                    sessionCreations += 1;
                    const parsed = JSON.parse(body) as { metadata?: string; tag: string };
                    const id =
                        sessionIds.get(parsed.tag) ?? `verity-session-${sessionIds.size + 1}`;
                    sessionIds.set(parsed.tag, id);
                    if (parsed.metadata !== undefined) {
                        const decoded = decode(parsed.metadata);
                        if (decoded !== undefined) {
                            sessions.push({ id, tag: parsed.tag, metadata: decoded });
                            if (!metadata.has(id)) metadata.set(id, decoded);
                        }
                    }
                    sendJson(response, {
                        session: {
                            agentState: null,
                            agentStateVersion: 0,
                            id,
                            metadata: metadata.has(id) ? encode(metadata.get(id)) : parsed.metadata,
                            metadataVersion: metadataVersions.get(id) ?? 0,
                        },
                    });
                    return;
                }
                const messagesMatch = /^\/v3\/sessions\/([^/]+)\/messages$/.exec(url.pathname);
                if (request.method === "GET" && messagesMatch) {
                    sendJson(response, {
                        hasMore: false,
                        messages: (incoming.get(messagesMatch[1]!) ?? []).filter(
                            (message) =>
                                message.seq > Number(url.searchParams.get("after_seq") ?? 0),
                        ),
                    });
                    return;
                }
                if (request.method === "POST" && messagesMatch) {
                    const parsed = JSON.parse(body) as { messages: { content: string }[] };
                    outgoing.set(messagesMatch[1]!, [
                        ...(outgoing.get(messagesMatch[1]!) ?? []),
                        ...parsed.messages.map((message) => decode(message.content)),
                    ]);
                    sendJson(response, { success: true });
                    return;
                }
                if (
                    request.method === "POST" &&
                    /^\/v1\/sessions\/[^/]+\/archive$/.test(url.pathname)
                ) {
                    const finish = () => sendJson(response, { success: true });
                    if (options.beforeArchive) {
                        void options
                            .beforeArchive(url.pathname.split("/")[3]!)
                            .then(finish, () =>
                                sendJson(response, { error: "archive failed" }, 500),
                            );
                    } else {
                        finish();
                    }
                    return;
                }
                sendJson(response, { error: "not found" }, 404);
            },
            () => sendJson(response, { error: "invalid request" }, 400),
        );
    });
    servers.add(server);
    const webSockets = new WebSocketServer({ noServer: true });
    webSocketServers.add(webSockets);
    server.on("upgrade", (request, socket, head) => {
        const url = new URL(request.url ?? "/", "http://verity.test");
        if (url.pathname !== "/v1/updates/") {
            socket.destroy();
            return;
        }
        webSockets.handleUpgrade(request, socket, head, (webSocket) => {
            webSockets.emit("connection", webSocket, request);
        });
    });
    webSockets.on("connection", (socket: WebSocket) => {
        socketConnections += 1;
        socket.send(
            `0${JSON.stringify({
                maxPayload: 1_000_000,
                pingInterval: 25_000,
                pingTimeout: 20_000,
                sid: `engine-${String(socketConnections)}`,
                upgrades: [],
            })}`,
        );
        socket.on("message", (value) => {
            const packet = value.toString();
            const answerMatch = /^43(\d+)(\[.*)$/s.exec(packet);
            if (answerMatch) {
                rpcAnswers.get(answerMatch[1]!)?.(JSON.parse(answerMatch[2]!)[0]);
                return;
            }
            const eventMatch = /^42(\d*)(\[.*)$/s.exec(packet);
            if (eventMatch) {
                const [event, payload] = JSON.parse(eventMatch[2]!) as [
                    string,
                    { sid?: string; metadata?: string; expectedVersion?: number; method?: string },
                ];
                if (event === "rpc-register" && payload.method)
                    rpcSockets.set(payload.method, socket);
                if (event === "session-end" && payload.sid) endedSessions.push(payload.sid);
                let answer: Record<string, unknown> = {
                    result: "success",
                    version: (payload.expectedVersion ?? 0) + 1,
                };
                if (event === "update-metadata" && payload.sid && payload.metadata) {
                    // Compare-and-set like the real relay: a phone write in between conflicts.
                    const version = metadataVersions.get(payload.sid) ?? 0;
                    const current = metadata.get(payload.sid);
                    if (current !== undefined && payload.expectedVersion !== version) {
                        answer = { result: "version-mismatch", metadata: encode(current), version };
                    } else {
                        const decoded = decode(payload.metadata);
                        if (decoded !== undefined) metadata.set(payload.sid, decoded);
                        metadataVersions.set(payload.sid, version + 1);
                        answer = { result: "success", version: version + 1 };
                    }
                }
                if (eventMatch[1]) socket.send(`43${eventMatch[1]}${JSON.stringify([answer])}`);
                return;
            }
            if (!packet.startsWith("40")) return;
            if (options.socketMode === "reject") {
                socket.send(`44${JSON.stringify({ message: "Unauthorized" })}`);
                return;
            }
            socket.send(`40${JSON.stringify({ sid: `socket-${String(socketConnections)}` })}`);
        });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    return {
        hasRpc: (method) => rpcSockets.get(method)?.readyState === 1,
        get connectedSessions() {
            return [...rpcSockets]
                .filter(([method, socket]) => method.endsWith(":abort") && socket.readyState === 1)
                .map(([method]) => method.slice(0, -6));
        },
        endedSessions,
        spawn: async (params) => {
            const method = `${machineId}:spawn-verity-session`;
            const socket = rpcSockets.get(method);
            if (!socket) throw new Error("The machine RPC socket is not connected.");
            const id = String(++nextRpc);
            return await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    rpcAnswers.delete(id);
                    reject(new Error("The machine RPC timed out."));
                }, 20_000);
                rpcAnswers.set(id, (answer) => {
                    clearTimeout(timeout);
                    rpcAnswers.delete(id);
                    resolve(decode(answer));
                });
                socket.send(
                    `42${id}${JSON.stringify(["rpc-request", { method, params: encode(params) }])}`,
                );
            });
        },
        rpc: async (sessionId, method, params) => {
            const socket = rpcSockets.get(`${sessionId}:abort`);
            if (!socket) throw new Error("The session RPC socket is not connected.");
            const id = String(++nextRpc);
            return await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    rpcAnswers.delete(id);
                    reject(new Error("The session RPC timed out."));
                }, 10_000);
                rpcAnswers.set(id, (answer) => {
                    clearTimeout(timeout);
                    rpcAnswers.delete(id);
                    resolve(decode(answer));
                });
                socket.send(
                    `42${id}${JSON.stringify(["rpc-request", { method: `${sessionId}:${method}`, params: encode(params) }])}`,
                );
            });
        },
        metadata,
        metadataVersion: (sessionId) => metadataVersions.get(sessionId) ?? 0,
        updateMetadata: (sessionId, patch, shape = (merged) => merged) => {
            const merged = shape({ ...metadata.get(sessionId), ...patch });
            const version = (metadataVersions.get(sessionId) ?? 0) + 1;
            metadata.set(sessionId, merged);
            metadataVersions.set(sessionId, version);
            const update = {
                body: {
                    t: "update-session",
                    id: sessionId,
                    metadata: { value: encode(merged), version },
                },
            };
            for (const socket of webSockets.clients)
                socket.send(`42${JSON.stringify(["update", update])}`);
        },
        outgoing,
        deliver: (sessionId, message) => {
            const messages = incoming.get(sessionId) ?? [];
            const seq = messages.length + 1;
            messages.push({
                seq,
                id: `phone-${seq}`,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                localId: null,
                content: { t: "encrypted", c: encode(message) },
            });
            incoming.set(sessionId, messages);
            for (const socket of webSockets.clients) socket.send('42["update",{}]');
        },
        sessions,
        get authorizationRequests() {
            return authorizationRequests;
        },
        get machineRegistrations() {
            return machineRegistrations;
        },
        get sessionCreations() {
            return sessionCreations;
        },
        get socketConnections() {
            return socketConnections;
        },
        url: `http://127.0.0.1:${String(address.port)}`,
    };
}

/** The same value with every object's keys in reverse order, as another client would write it. */
function inAnotherKeyOrder(value: Record<string, unknown>): Record<string, unknown> {
    const reorder = (one: unknown): unknown => {
        if (Array.isArray(one)) return one.map(reorder);
        if (one === null || typeof one !== "object") return one;
        return Object.fromEntries(
            Object.entries(one)
                .reverse()
                .map(([key, entry]) => [key, reorder(entry)]),
        );
    };
    return reorder(value) as Record<string, unknown>;
}

function sealVerityAuthorization(secret: Uint8Array, publicKeyBase64: string): string {
    const recipient = new Uint8Array(Buffer.from(publicKeyBase64, "base64"));
    const ephemeral = nacl.box.keyPair();
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const ciphertext = nacl.box(secret, nonce, recipient, ephemeral.secretKey);
    return Buffer.concat([
        Buffer.from(ephemeral.publicKey),
        Buffer.from(nonce),
        Buffer.from(ciphertext),
    ]).toString("base64");
}

async function readRequestBody(request: import("node:http").IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
}

function bearerToken(value: string | undefined): string {
    return value?.startsWith("Bearer ") === true ? value.slice("Bearer ".length) : "";
}

async function waitForIntegration(
    gym: AgentGym,
    status: "connected" | "failed",
): Promise<Awaited<ReturnType<AgentGym["client"]["getVerityIntegration"]>>["integration"]> {
    return await gym.waitUntil(async () => {
        const integration = (await gym.client.getVerityIntegration()).integration;
        return integration.status === status ? integration : undefined;
    }, `the Verity Harness integration to become ${status}`);
}

async function writeLegacyCredentials(
    directory: string,
    token: string,
    serverUrl: string,
    fill: number,
): Promise<void> {
    await mkdir(directory, { recursive: true });
    await writeFile(
        join(directory, "access.key"),
        JSON.stringify({ secret: Buffer.alloc(32, fill).toString("base64"), token }),
    );
    await writeFile(join(directory, "settings.json"), JSON.stringify({ serverUrl }));
}
