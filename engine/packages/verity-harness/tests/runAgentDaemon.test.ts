import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createGymInferenceFromEnvironment: vi.fn(() => undefined),
    getDaemonIdentity: vi.fn(() => ({ version: "test" })),
    getVerityDaemonPaths: vi.fn(() => ({
        verityHome: "/tmp/verity-harness-test",
        pidPath: "/tmp/verity-harness-test/daemon.pid",
    })),
    removeDaemonPidSync: vi.fn(),
    startVerityHarnessDaemon: vi.fn(),
    syncVerityHarnessDocs: vi.fn(),
}));

vi.mock("../sources/main.js", () => ({
    startVerityHarnessDaemon: mocks.startVerityHarnessDaemon,
}));
vi.mock("../sources/lifecycle/daemonPid.js", () => ({
    removeDaemonPidSync: mocks.removeDaemonPidSync,
}));
vi.mock("../sources/lifecycle/gymInference.js", () => ({
    createGymInferenceFromEnvironment: mocks.createGymInferenceFromEnvironment,
}));
vi.mock("../sources/lifecycle/getDaemonIdentity.js", () => ({
    getDaemonIdentity: mocks.getDaemonIdentity,
}));
vi.mock("../sources/lifecycle/getVerityDaemonPaths.js", () => ({
    getVerityDaemonPaths: mocks.getVerityDaemonPaths,
}));
vi.mock("../sources/documentation/syncVerityHarnessDocs.js", () => ({
    syncVerityHarnessDocs: mocks.syncVerityHarnessDocs,
}));

import { runAgentDaemon } from "../sources/lifecycle/runAgentDaemon.js";

const signalListeners = {
    SIGINT: new Set(process.rawListeners("SIGINT")),
    SIGTERM: new Set(process.rawListeners("SIGTERM")),
};

afterEach(() => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        for (const listener of process.rawListeners(signal)) {
            if (!signalListeners[signal].has(listener)) process.removeListener(signal, listener);
        }
    }
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe("runAgentDaemon", () => {
    it("synchronizes docs before starting the runtime", async () => {
        mocks.startVerityHarnessDaemon.mockResolvedValue({
            close: vi.fn(),
            closed: new Promise<void>(() => undefined),
            socketPath: "/tmp/verity-harness-test/daemon.sock",
            tokenPath: "/tmp/verity-harness-test/token",
        });

        await runAgentDaemon({ hardExit: false, persistPid: false });

        expect(mocks.syncVerityHarnessDocs).toHaveBeenCalledWith("/tmp/verity-harness-test");
        expect(mocks.syncVerityHarnessDocs.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.startVerityHarnessDaemon.mock.invocationCallOrder[0]!,
        );
    });

    it("hard-exits after the daemon's graceful close barrier settles", async () => {
        let resolveClosed!: () => void;
        const closed = new Promise<void>((resolve) => {
            resolveClosed = resolve;
        });
        mocks.startVerityHarnessDaemon.mockResolvedValue({
            close: vi.fn(),
            closed,
            socketPath: "/tmp/verity-harness-test/daemon.sock",
            tokenPath: "/tmp/verity-harness-test/token",
        });
        const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

        await runAgentDaemon({ hardExit: true, persistPid: false });
        expect(exit).not.toHaveBeenCalled();
        resolveClosed();

        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    });

    it("keeps temporary files, such as the SDK's login copies, in a private folder it clears", async () => {
        const home = mkdtempSync(join(tmpdir(), "verity-daemon-tmp-"));
        const shared = tmpdir();
        const saved = {
            TMPDIR: process.env["TMPDIR"],
            VERITY_HARNESS_SHARED_TMPDIR: process.env["VERITY_HARNESS_SHARED_TMPDIR"],
        };
        delete process.env["VERITY_HARNESS_SHARED_TMPDIR"];
        const directory = join(home, "agent");
        const private_ = join(directory, "tmp");
        // A copy an earlier daemon left behind, as the Claude Agent SDK stages it on resume.
        mkdirSync(join(private_, "claude-resume-left"), { recursive: true });
        writeFileSync(join(private_, "claude-resume-left", ".credentials.json"), "{}");
        mocks.getVerityDaemonPaths.mockReturnValue({
            verityHome: home,
            pidPath: join(directory, "daemon.pid"),
            directory,
        } as never);
        let seenAtStart: { tmpdir: string; leftover: boolean } | undefined;
        mocks.startVerityHarnessDaemon.mockImplementation(async () => {
            seenAtStart = {
                tmpdir: tmpdir(),
                leftover: existsSync(join(private_, "claude-resume-left")),
            };
            // This daemon's own staging, made after it owns the home.
            mkdirSync(join(private_, "claude-resume-mine"));
            return {
                close: vi.fn(),
                closed: new Promise<void>(() => undefined),
                socketPath: join(directory, "daemon.sock"),
                tokenPath: join(directory, "token"),
            };
        });
        const once = vi.spyOn(process, "once");
        try {
            await runAgentDaemon({ hardExit: false, persistPid: true });
            // Started inside the private folder; the old copy stayed until the home was its own.
            expect(seenAtStart).toEqual({ tmpdir: private_, leftover: true });
            expect(statSync(private_).mode & 0o777).toBe(0o700);
            expect(existsSync(join(private_, "claude-resume-left"))).toBe(false);
            expect(existsSync(join(private_, "claude-resume-mine"))).toBe(true);
            expect(process.env["VERITY_HARNESS_SHARED_TMPDIR"]).toBe(shared);
            // Exiting, however it happens, removes the folder.
            for (const [event, listener] of once.mock.calls) {
                if (event === "exit") (listener as () => void)();
            }
            expect(existsSync(private_)).toBe(false);
        } finally {
            for (const [name, value] of Object.entries(saved)) {
                if (value === undefined) delete process.env[name];
                else process.env[name] = value;
            }
            rmSync(home, { recursive: true, force: true });
        }
    });
});
