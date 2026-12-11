import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createAgentGym, type AgentGym, clientFrameEvent } from "../sources/index.js";

const running = new Set<AgentGym>();
const temporaryRoots = new Set<string>();

afterEach(async () => {
    await Promise.all([...running].map(async (gym) => await gym.dispose()));
    running.clear();
    await Promise.all(
        [...temporaryRoots].map(async (root) => await rm(root, { force: true, recursive: true })),
    );
    temporaryRoots.clear();
});

describe("the public API gym harness", () => {
    it("drives the typed client over UDS, records SSE, restarts, and cleans up", async () => {
        const gym = await createAgentGym();
        running.add(gym);
        const root = gym.verityHome.slice(0, gym.verityHome.lastIndexOf("/"));
        const stream = gym.stream();
        await stream.opened();

        await expect(gym.client.getGreeting()).resolves.toMatchObject({
            text: "Welcome to Verity Harness!",
        });
        await expect(gym.client.getHealth()).resolves.toMatchObject({
            ready: true,
        });

        const childPath = join(gym.workspacePath, "registered-folder");
        await mkdir(childPath);
        const registered = await gym.client.registerProject({ path: childPath });
        const created = await gym.client.createAgent({
            workspaceId: registered.project.id,
        });
        const agentEvent = await stream.waitFor(
            (frame) => clientFrameEvent(frame)?.type === "agent.created",
            "the created agent event",
        );
        expect(clientFrameEvent(agentEvent)).toMatchObject({
            payload: { agent: { id: created.agent.id, workspaceId: registered.project.id } },
        });

        await gym.restart();
        const projects = await gym.client.listProjects();
        expect(projects.projects.map((project) => project.id)).toContain(registered.project.id);

        stream.close();
        await gym.dispose();
        running.delete(gym);
        await expect(access(root)).rejects.toMatchObject({ code: "ENOENT" });
    });

    it("cannot import Verity Harness credentials through an environment override", async () => {
        const externalVerityHome = await mkdtemp(join(tmpdir(), "verity-harness-gym-external-"));
        temporaryRoots.add(externalVerityHome);
        await writeFile(
            join(externalVerityHome, "access.key"),
            JSON.stringify({
                secret: Buffer.from(new Uint8Array(32).fill(7)).toString("base64"),
                token: "must-not-enter-the-gym",
            }),
        );
        await writeFile(
            join(externalVerityHome, "settings.json"),
            JSON.stringify({ serverUrl: "http://127.0.0.1:1" }),
        );

        const gym = await createAgentGym({
            environment: { VERITY_HARNESS_HOME_DIR: externalVerityHome },
        });
        running.add(gym);

        await expect(
            access(join(gym.verityHome, "agent", "verity", "access.key")),
        ).rejects.toMatchObject({ code: "ENOENT" });
    });
});
