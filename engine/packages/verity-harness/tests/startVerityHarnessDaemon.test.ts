import { createRootContext } from "@steve.kite/stdlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    bindAgentHttpServer: vi.fn(),
    bindAgentSocket: vi.fn(),
    recordDaemonStopIntent: vi.fn(),
    removeInactiveAgentSocket: vi.fn(),
    removeDaemonPid: vi.fn(),
    startVerityHarnessRuntime: vi.fn(),
    writeDaemonPid: vi.fn(),
}));

vi.mock("@verity-harness/modules", () => ({
    startVerityHarnessRuntime: mocks.startVerityHarnessRuntime,
}));
vi.mock("../sources/lifecycle/daemonPid.js", () => ({
    removeDaemonPid: mocks.removeDaemonPid,
    writeDaemonPid: mocks.writeDaemonPid,
}));
vi.mock("../sources/lifecycle/daemonStopIntent.js", () => ({
    recordDaemonStopIntent: mocks.recordDaemonStopIntent,
}));
vi.mock("../sources/socket/AgentSocket.js", () => ({
    bindAgentHttpServer: mocks.bindAgentHttpServer,
    bindAgentSocket: mocks.bindAgentSocket,
    removeInactiveAgentSocket: mocks.removeInactiveAgentSocket,
}));
import { startVerityHarnessDaemon } from "../sources/main.js";

const closeMobile = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
});

/** Bind the main HTTP listener to `closeHttp`, and the mobile connector's loopback listener apart from it. */
function arrangeHttp(closeHttp: ReturnType<typeof vi.fn>): void {
    mocks.bindAgentHttpServer.mockImplementation(
        async (_prepared: unknown, host: string, port: number) =>
            port === 0
                ? { close: closeMobile, host, port: 45_678, url: "http://127.0.0.1:45678" }
                : { close: closeHttp, host, port, url: `http://${host}:${port}` },
    );
}

describe("startVerityHarnessDaemon", () => {
    it("uses the API drain barrier without shutting down either transport", async () => {
        const runtime = arrangeRuntime(true);
        const closeHttp = vi.fn();
        arrangeHttp(closeHttp);
        const daemon = await startVerityHarnessDaemon();
        daemon.drain();
        expect(runtime.beginDrain).toHaveBeenCalledOnce();
        expect(daemon.drainProgress()).toEqual([{ name: "agent-system", count: 1 }]);
        expect(runtime.shutdown).not.toHaveBeenCalled();
        expect(closeHttp).not.toHaveBeenCalled();
        await daemon.close();
    });
    it("records an intentional stop before a dedicated daemon begins shutting down", async () => {
        const runtime = arrangeRuntime(false);
        mocks.bindAgentSocket.mockResolvedValue({
            close: vi.fn(),
            socketPath: "/tmp/verity-team/server.sock",
        });
        arrangeHttp(vi.fn());

        const daemon = await startVerityHarnessDaemon({ persistPid: true });
        expect(mocks.recordDaemonStopIntent).not.toHaveBeenCalled();
        await daemon.close("api");

        // A caller may kill the daemon mid-shutdown; the crash supervisor must still let it go.
        expect(mocks.recordDaemonStopIntent).toHaveBeenCalledWith("/tmp/verity-team", process.pid);
        expect(mocks.recordDaemonStopIntent.mock.invocationCallOrder[0]).toBeLessThan(
            runtime.shutdown.mock.invocationCallOrder[0]!,
        );
    });

    it("records no stop intent for a daemon embedded without a PID file", async () => {
        arrangeRuntime(false);
        mocks.bindAgentSocket.mockResolvedValue({
            close: vi.fn(),
            socketPath: "/tmp/verity-team/server.sock",
        });
        arrangeHttp(vi.fn());

        const daemon = await startVerityHarnessDaemon();
        await daemon.close();

        expect(mocks.recordDaemonStopIntent).not.toHaveBeenCalled();
    });

    it("binds TCP HTTP instead of the local socket in team mode", async () => {
        const runtime = arrangeRuntime(true);
        const closeHttp = vi.fn();
        arrangeHttp(closeHttp);

        const daemon = await startVerityHarnessDaemon();

        expect(mocks.removeInactiveAgentSocket).toHaveBeenCalledWith(
            "/tmp/verity-team/server.sock",
        );
        expect(mocks.bindAgentSocket).not.toHaveBeenCalled();
        expect(mocks.bindAgentHttpServer).toHaveBeenCalledWith(
            expect.anything(),
            "127.0.0.1",
            3_000,
        );
        expect(daemon.httpUrl).toBe("http://127.0.0.1:3000");
        expect(daemon.socketPath).toBe("/tmp/verity-team/server.sock");
        await daemon.close();
        expect(closeHttp).toHaveBeenCalledOnce();
        expect(runtime.shutdown).toHaveBeenCalledOnce();
        expect(runtime.close).toHaveBeenCalledOnce();
    });

    it("continues to bind and close the local socket in standalone mode", async () => {
        const runtime = arrangeRuntime(false);
        const closeSocket = vi.fn();
        mocks.bindAgentSocket.mockResolvedValue({
            close: closeSocket,
            socketPath: "/tmp/verity-team/server.sock",
        });

        const daemon = await startVerityHarnessDaemon();

        expect(mocks.bindAgentSocket).toHaveBeenCalledOnce();
        // No mobile connector listener: this build never serves phones.
        expect(mocks.bindAgentHttpServer).not.toHaveBeenCalled();
        expect(runtime.attachMobileTransport).not.toHaveBeenCalled();
        expect(mocks.removeInactiveAgentSocket).not.toHaveBeenCalled();
        await daemon.close();
        expect(closeSocket).toHaveBeenCalledOnce();
        expect(runtime.close).toHaveBeenCalledOnce();
    });

    it("never opens a mobile connector listener beside the team transport", async () => {
        const runtime = arrangeRuntime(true);
        const closeHttp = vi.fn();
        arrangeHttp(closeHttp);

        const daemon = await startVerityHarnessDaemon();

        expect(mocks.bindAgentHttpServer).toHaveBeenCalledOnce();
        expect(runtime.attachMobileTransport).not.toHaveBeenCalled();
        expect(daemon.httpUrl).toBe("http://127.0.0.1:3000");
        await daemon.close();
        expect(closeHttp).toHaveBeenCalledOnce();
    });

    it("opens Tailcat around the active transport and closes it with the daemon", async () => {
        const runtime = arrangeRuntime(true, true);
        const closeHttp = vi.fn();
        arrangeHttp(closeHttp);
        const daemon = await startVerityHarnessDaemon();

        expect(runtime.attachTransport).toHaveBeenCalledWith(expect.anything(), {
            host: "127.0.0.1",
            port: 3_000,
        });
        expect(daemon.tailcat).toEqual({ address: "tcTailcatTestAddress", port: 43_210 });

        await daemon.close();
        expect(runtime.shutdown.mock.invocationCallOrder[0]).toBeLessThan(
            closeHttp.mock.invocationCallOrder[0]!,
        );
    });
});

function arrangeRuntime(
    teamModeEnabled: boolean,
    tailcatEnabled = false,
): {
    readonly attachMobileTransport: ReturnType<typeof vi.fn>;
    readonly attachTransport: ReturnType<typeof vi.fn>;
    readonly beginDrain: ReturnType<typeof vi.fn>;
    readonly close: ReturnType<typeof vi.fn>;
    readonly shutdown: ReturnType<typeof vi.fn>;
} {
    const ctx = createRootContext();
    const configuration = {
        paths: {
            pidPath: "/tmp/verity-team/daemon.pid",
            socketPath: "/tmp/verity-team/server.sock",
            tailcatAddressPath: "/tmp/verity-team/tailcat/address",
            tailcatHome: "/tmp/verity-team/tailcat",
            tailcatKeyPath: "/tmp/verity-team/tailcat/default.private.json",
            tailcatPortPath: "/tmp/verity-team/tailcat/port",
            tokenPath: "/tmp/verity-team/token",
        },
        values: {
            feature: {
                tailcat: { enabled: tailcatEnabled },
                team: {
                    enabled: teamModeEnabled,
                    host: "127.0.0.1",
                    port: 3_000,
                    workosClientId: "client_test123",
                },
            },
        },
    };
    const status = tailcatEnabled
        ? {
              address: "tcTailcatTestAddress",
              enabled: true,
              port: 43_210,
              state: "open",
          }
        : { enabled: false, state: "disabled" };
    const attachTransport = vi.fn(async () => status);
    const attachMobileTransport = vi.fn();
    const runtime = {
        api: {
            onShutdown: vi.fn(() => vi.fn()),
            beginDrain: vi.fn(),
            drainProgress: vi.fn(() => [{ name: "agent-system", count: 1 }]),
        },
        modules: {
            mobileConnector: { attachTransport: attachMobileTransport },
            tailcat: {
                attachTransport,
                currentStatus: vi.fn(() => status),
            },
        },
        close: vi.fn(async () => undefined),
        configuration,
        ctx,
        shutdown: vi.fn(async () => undefined),
    };
    mocks.startVerityHarnessRuntime.mockImplementation(
        async (options: {
            readonly onPrepared: (prepared: {
                readonly api: typeof runtime.api;
                readonly configuration: typeof configuration;
                context(name: string): ReturnType<typeof createRootContext>;
            }) => Promise<void>;
        }) => {
            await options.onPrepared({
                api: runtime.api,
                configuration,
                context: () => ctx,
            });
            return runtime;
        },
    );
    return {
        attachMobileTransport,
        attachTransport,
        beginDrain: runtime.api.beginDrain,
        close: runtime.close,
        shutdown: runtime.shutdown,
    };
}
