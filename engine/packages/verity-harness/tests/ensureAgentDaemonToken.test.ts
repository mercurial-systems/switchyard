import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { VERITY_HARNESS_PROTOCOL_VERSION } from "@verity-harness/client";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    createClient: vi.fn(),
    getVerityDaemonPaths: vi.fn(),
    loadVerityHarnessConfiguration: vi.fn(),
    readDaemonToken: vi.fn(),
    readOrCreateDaemonToken: vi.fn(),
    runAgentDaemon: vi.fn(),
}));

vi.mock("@verity-harness/client", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@verity-harness/client")>()),
    VerityHarnessClient: class {
        constructor(options: unknown) {
            mocks.createClient(options);
        }
        async getHealth() {
            return {
                ready: true,
                version: { protocol: VERITY_HARNESS_PROTOCOL_VERSION, daemon: "test" },
            };
        }
    },
}));
vi.mock("@verity-harness/modules", () => ({
    loadVerityHarnessConfiguration: mocks.loadVerityHarnessConfiguration,
}));
vi.mock("../sources/lifecycle/daemonToken.js", () => ({
    readDaemonToken: mocks.readDaemonToken,
    readDaemonTokenIfPresent: vi.fn(async () => undefined),
    readOrCreateDaemonToken: mocks.readOrCreateDaemonToken,
}));
vi.mock("../sources/lifecycle/getDaemonIdentity.js", () => ({
    getDaemonIdentity: vi.fn(() => ({ version: "test" })),
}));
vi.mock("../sources/lifecycle/getVerityDaemonPaths.js", () => ({
    getVerityDaemonPaths: mocks.getVerityDaemonPaths,
}));
vi.mock("../sources/lifecycle/runAgentDaemon.js", () => ({
    runAgentDaemon: mocks.runAgentDaemon,
}));

import { ensureAgentDaemon } from "../sources/lifecycle/ensureAgentDaemon.js";

const roots: string[] = [];
afterEach(async () => {
    vi.clearAllMocks();
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it.each([true, false])(
    "authenticates startup readiness with the served token (fixed: %s)",
    async (fixed) => {
        const verityHome = await mkdtemp(join(tmpdir(), "verity-startup-token-"));
        roots.push(verityHome);
        const directory = join(verityHome, "agent");
        const tokenPath = join(directory, "token");
        mocks.getVerityDaemonPaths.mockReturnValue({
            directory,
            verityHome,
            tokenPath,
            socketPath: join(directory, "server.sock"),
        });
        const configuredToken = "c".repeat(43);
        const generatedToken = "g".repeat(43);
        const servedToken = fixed ? configuredToken : generatedToken;
        mocks.loadVerityHarnessConfiguration.mockResolvedValue({
            values: {
                feature: { team: { enabled: false } },
                ...(fixed ? { api: { token: configuredToken } } : {}),
            },
        });
        mocks.readOrCreateDaemonToken.mockResolvedValue(generatedToken);
        mocks.readDaemonToken.mockResolvedValue(servedToken);
        mocks.runAgentDaemon.mockResolvedValue(undefined);

        const connection = await ensureAgentDaemon({ runInProcess: true });

        expect(mocks.createClient).toHaveBeenCalledTimes(1);
        expect(mocks.createClient).toHaveBeenCalledWith(
            expect.objectContaining({ token: servedToken }),
        );
        expect(connection.token).toBe(servedToken);
        if (fixed) {
            expect(mocks.readOrCreateDaemonToken).not.toHaveBeenCalled();
        } else {
            expect(mocks.readOrCreateDaemonToken).toHaveBeenCalledWith(tokenPath);
        }
    },
);
