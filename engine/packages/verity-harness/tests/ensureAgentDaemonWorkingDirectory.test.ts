import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    getVerityDaemonPaths: vi.fn(),
    loadVerityHarnessConfiguration: vi.fn(),
    readDaemonTokenIfPresent: vi.fn(),
    readOrCreateDaemonToken: vi.fn(),
    spawn: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => ({
    ...(await importOriginal<typeof import("node:child_process")>()),
    spawn: mocks.spawn,
}));
vi.mock("@verity-harness/modules", () => ({
    loadVerityHarnessConfiguration: mocks.loadVerityHarnessConfiguration,
}));
vi.mock("../sources/lifecycle/daemonToken.js", () => ({
    readDaemonToken: vi.fn(),
    readDaemonTokenIfPresent: mocks.readDaemonTokenIfPresent,
    readOrCreateDaemonToken: mocks.readOrCreateDaemonToken,
}));
vi.mock("../sources/lifecycle/getDaemonIdentity.js", () => ({
    getDaemonIdentity: vi.fn(() => ({ version: "test" })),
}));
vi.mock("../sources/lifecycle/getVerityDaemonPaths.js", () => ({
    getVerityDaemonPaths: mocks.getVerityDaemonPaths,
}));

import { ensureAgentDaemon } from "../sources/lifecycle/ensureAgentDaemon.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    vi.clearAllMocks();
    await Promise.all(
        temporaryDirectories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
    );
});

describe("ensureAgentDaemon working directory", () => {
    // A desktop app launched from Finder starts in `/`. The daemon must not inherit that, since
    // everything it runs without its own directory would start reading at the root of the disk.
    it("starts the daemon in the harness home instead of the launcher's or the person's home", async () => {
        const verityHome = await mkdtemp(join(tmpdir(), "verity-harness-cwd-ensure-"));
        temporaryDirectories.push(verityHome);
        const directory = join(verityHome, "agent");
        mocks.getVerityDaemonPaths.mockReturnValue({
            directory,
            verityHome,
            logPath: join(directory, "daemon.log"),
            observationLogPath: join(directory, "observation", "agent.log"),
            pidPath: join(directory, "daemon.pid"),
            socketPath: join(directory, "server.sock"),
            tokenPath: join(directory, "token"),
        });
        mocks.readDaemonTokenIfPresent.mockResolvedValue(undefined);
        mocks.readOrCreateDaemonToken.mockResolvedValue("token");
        mocks.loadVerityHarnessConfiguration.mockResolvedValue({
            values: { feature: { team: { enabled: false } } },
        });
        // Only the launch is under test; stopping there keeps the daemon from ever starting.
        mocks.spawn.mockImplementation(() => {
            throw new Error("Spawn recorded.");
        });

        await expect(ensureAgentDaemon({ entrypoint: "daemon.js" })).rejects.toThrow(
            "Spawn recorded.",
        );
        expect(mocks.spawn).toHaveBeenCalledOnce();
        // The daemon reads ./verity-harness.toml from its working directory, so it starts in the
        // switchyard-owned harness home, never the person's home.
        expect(mocks.spawn.mock.calls[0]?.[2]).toMatchObject({
            cwd: dirname(verityHome),
            detached: true,
            windowsHide: true,
        });
    });

    // The spawned `run` becomes a crash supervisor on macOS and Linux; Windows stays unsupervised.
    it("asks the spawned process to supervise the daemon outside Windows", async () => {
        const verityHome = await mkdtemp(join(tmpdir(), "verity-harness-supervise-ensure-"));
        temporaryDirectories.push(verityHome);
        const directory = join(verityHome, "agent");
        mocks.getVerityDaemonPaths.mockReturnValue({
            directory,
            verityHome,
            logPath: join(directory, "daemon.log"),
            observationLogPath: join(directory, "observation", "agent.log"),
            pidPath: join(directory, "daemon.pid"),
            socketPath: join(directory, "server.sock"),
            tokenPath: join(directory, "token"),
        });
        mocks.readDaemonTokenIfPresent.mockResolvedValue(undefined);
        mocks.readOrCreateDaemonToken.mockResolvedValue("token");
        mocks.loadVerityHarnessConfiguration.mockResolvedValue({
            values: { feature: { team: { enabled: false } } },
        });
        mocks.spawn.mockImplementation(() => {
            throw new Error("Spawn recorded.");
        });

        await expect(ensureAgentDaemon({ entrypoint: "daemon.js" })).rejects.toThrow(
            "Spawn recorded.",
        );
        const options = mocks.spawn.mock.calls[0]?.[2] as { env: NodeJS.ProcessEnv } | undefined;
        expect(options?.env.VERITY_HARNESS_SUPERVISE).toBe(
            process.platform === "win32" ? undefined : "1",
        );
        expect(process.env.VERITY_HARNESS_SUPERVISE).toBeUndefined();
    });
});
