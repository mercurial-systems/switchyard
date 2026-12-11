import {
    startVerityHarnessRuntime,
    type VerityHarnessRuntime,
    type PreparedVerityHarnessRuntime,
    type StartVerityHarnessRuntimeOptions,
} from "@verity-harness/modules";
import { withLogContext, type Context } from "@steve.kite/stdlib";
import type { DrainWaitingFor } from "@verity-harness/client";
import { dirname } from "node:path";

import { removeDaemonPid, writeDaemonPid } from "./lifecycle/daemonPid.js";
import { recordDaemonStopIntent } from "./lifecycle/daemonStopIntent.js";
import {
    bindAgentHttpServer,
    bindAgentSocket,
    removeInactiveAgentSocket,
    type BoundAgentHttpServer,
    type BoundAgentSocket,
} from "./socket/AgentSocket.js";
const SLOW_SHUTDOWN_STEP_MS = 1_000;

export interface StartVerityHarnessDaemonOptions extends Omit<
    StartVerityHarnessRuntimeOptions,
    "onPrepared"
> {
    /** Persist this dedicated daemon process's PID before the API reports ready. */
    readonly persistPid?: boolean;
}

export type VerityHarnessShutdownReason = "api" | "requested" | "sigint" | "sigterm";

export interface VerityHarnessDaemon {
    /** Settles after the graceful sequence and transport finalizers finish. */
    readonly closed: Promise<void>;
    /** Present only for a team deployment's TCP HTTP transport. */
    readonly httpUrl?: string;
    readonly socketPath: string;
    /** Present while the configured Tailcat transport is open. */
    readonly tailcat?: { readonly address: string; readonly port: number } | undefined;
    readonly tokenPath: string;
    /** Begin draining without closing transports or stopping background processes. */
    drain(): void;
    drainProgress(): readonly DrainWaitingFor[];
    close(reason?: VerityHarnessShutdownReason): Promise<void>;
}

/** Start the modules-owned runtime and bind its standalone socket or team HTTP transport. */
export async function startVerityHarnessDaemon(
    options: StartVerityHarnessDaemonOptions = {},
): Promise<VerityHarnessDaemon> {
    const { persistPid = false, ...runtimeOptions } = options;
    const startedAt = performance.now();
    let bound: BoundAgentSocket | BoundAgentHttpServer | undefined;
    let mobileBound: BoundAgentHttpServer | undefined;
    let preparedRuntime: Parameters<typeof bindAgentSocket>[0] | undefined;
    let unsubscribeShutdown: (() => void) | undefined;
    let closeDaemon: ((reason?: VerityHarnessShutdownReason) => Promise<void>) | undefined;
    let pidPath: string | undefined;
    let pidWritten = false;
    let shutdownRequested = false;
    let runtime: VerityHarnessRuntime | undefined;
    let resolveClosed!: () => void;
    let rejectClosed!: (error: unknown) => void;
    const closed = new Promise<void>((resolve, reject) => {
        resolveClosed = resolve;
        rejectClosed = reject;
    });
    void closed.catch(() => undefined);

    try {
        runtime = await startVerityHarnessRuntime({
            ...runtimeOptions,
            onPrepared: async (prepared) => {
                preparedRuntime = prepared;
                if (prepared.configuration.values.feature.team.enabled) {
                    // This removes an inactive socket left by an interrupted standalone daemon
                    // without ever opening a local connection surface for the team deployment.
                    await removeInactiveAgentSocket(prepared.configuration.paths.socketPath);
                } else {
                    bound = await bindAgentSocket(prepared);
                }
                if (persistPid) {
                    pidPath = prepared.configuration.paths.pidPath;
                    await writeDaemonPid(pidPath);
                    pidWritten = true;
                    withLogContext(prepared.context("daemon-pid"), {
                        module: "daemon",
                        pid: process.pid,
                    }).log.info(`daemon:pid:write pid=${String(process.pid)} path=${pidPath}`);
                }
                unsubscribeShutdown = prepared.api.onShutdown(async () => {
                    if (closeDaemon === undefined) {
                        shutdownRequested = true;
                        return;
                    }
                    await closeDaemon("api");
                });
            },
        });
        if (runtime.configuration.values.feature.team.enabled) {
            if (preparedRuntime === undefined) {
                throw new Error("The Verity Harness runtime did not prepare its team HTTP API.");
            }
            const { host, port } = runtime.configuration.values.feature.team;
            bound = await bindAgentHttpServer(preparedRuntime, host, port);
        }
        if (bound === undefined) {
            throw new Error("The Verity Harness API transport was not ready.");
        }
        await runtime.modules.tailcat.attachTransport(
            runtime.ctx.named("tailcat-transport"),
            "url" in bound
                ? { host: bound.host, port: bound.port }
                : { socketPath: bound.socketPath },
        );
        // No mobile connector listener: this build never serves phones (no relay, no Tailcat).
    } catch (error) {
        unsubscribeShutdown?.();
        await mobileBound?.close().catch(() => undefined);
        await bound?.close().catch(() => undefined);
        await runtime?.close().catch(() => undefined);
        if (pidWritten && pidPath !== undefined) {
            await removeDaemonPid(pidPath, process.pid).catch(() => undefined);
        }
        throw error;
    }

    if (bound === undefined || runtime === undefined) {
        await runtime?.close().catch(() => undefined);
        throw new Error("The Verity Harness runtime started without binding its API transport.");
    }

    let closing: Promise<void> | undefined;
    closeDaemon = (reason = "requested") => {
        if (closing === undefined) {
            const stopIntentDirectory =
                pidWritten && pidPath !== undefined ? dirname(pidPath) : undefined;
            // Every shutdown is intentional. Recording it first means a crash supervisor never
            // restarts this daemon, even when a caller kills it mid-shutdown.
            if (stopIntentDirectory !== undefined) {
                try {
                    recordDaemonStopIntent(stopIntentDirectory, process.pid);
                } catch {
                    // Without the record a forced kill reads as a crash; a clean exit still does not.
                }
            }
            closing = closeVerityHarnessDaemon(
                runtime,
                bound,
                mobileBound,
                unsubscribeShutdown,
                reason,
            );
            void closing.then(resolveClosed, rejectClosed);
        }
        return closing;
    };
    if (shutdownRequested) void closeDaemon("api");

    const startedRuntime = runtime;
    const drainContext = runtime.ctx.named("daemon-local-drain");
    withLogContext(runtime.ctx.named("daemon-start"), {
        module: "daemon",
        pid: process.pid,
    }).log.info(
        `daemon:ready pid=${String(process.pid)} durationMs=${String(Math.round(performance.now() - startedAt))}`,
    );
    return {
        close: closeDaemon,
        closed,
        drain: () => startedRuntime.api.beginDrain(drainContext),
        drainProgress: () => startedRuntime.api.drainProgress(drainContext),
        ...(runtime.configuration.values.feature.team.enabled && "url" in bound
            ? { httpUrl: bound.url }
            : {}),
        socketPath: runtime.configuration.paths.socketPath,
        get tailcat() {
            const status = startedRuntime.modules.tailcat.currentStatus();
            return status.state === "open" &&
                status.address !== undefined &&
                status.port !== undefined
                ? { address: status.address, port: status.port }
                : undefined;
        },
        tokenPath: runtime.configuration.paths.tokenPath,
    };
}

async function closeVerityHarnessDaemon(
    runtime: VerityHarnessRuntime,
    bound: BoundAgentSocket | BoundAgentHttpServer | undefined,
    mobileBound: BoundAgentHttpServer | undefined,
    unsubscribeShutdown: (() => void) | undefined,
    reason: VerityHarnessShutdownReason,
): Promise<void> {
    unsubscribeShutdown?.();
    const ctx = withLogContext(runtime.ctx.named("daemon-shutdown"), {
        module: "daemon",
        pid: process.pid,
    });
    const startedAt = performance.now();
    ctx.log.info(`daemon:shutdown:start pid=${String(process.pid)} reason=${reason}`);
    const failures: unknown[] = [];
    await runShutdownStep(
        ctx,
        "graceful-runtime",
        async () => {
            await runtime.shutdown();
        },
        failures,
    );
    if (mobileBound !== undefined) {
        await runShutdownStep(
            ctx,
            "mobile-transport",
            async () => await mobileBound.close(),
            failures,
        );
    }
    if (bound !== undefined) {
        await runShutdownStep(ctx, "transport", async () => await bound.close(), failures);
    }
    await runShutdownStep(ctx, "runtime-finalizers", async () => await runtime.close(), failures);
    if (failures.length > 0) {
        throw new AggregateError(failures, "The Verity Harness daemon did not close cleanly.");
    }
    ctx.log.info(
        `daemon:shutdown:finish pid=${String(process.pid)} durationMs=${String(Math.round(performance.now() - startedAt))}`,
    );
}

async function runShutdownStep(
    ctx: Context,
    step: string,
    work: () => Promise<void>,
    failures: unknown[],
): Promise<void> {
    const startedAt = performance.now();
    ctx.log.info(`daemon:shutdown:step:start pid=${String(process.pid)} step=${step}`);
    const slow = setTimeout(() => {
        ctx.log.warn(
            `daemon:shutdown:step:slow pid=${String(process.pid)} step=${step} durationMs=${String(SLOW_SHUTDOWN_STEP_MS)}`,
        );
    }, SLOW_SHUTDOWN_STEP_MS);
    slow.unref();
    try {
        await work();
        ctx.log.info(
            `daemon:shutdown:step:finish pid=${String(process.pid)} step=${step} durationMs=${String(Math.round(performance.now() - startedAt))}`,
        );
    } catch (error) {
        failures.push(error);
        ctx.log.error(
            `daemon:shutdown:step:fail pid=${String(process.pid)} step=${step} durationMs=${String(Math.round(performance.now() - startedAt))} error=${errorMessage(error)}`,
            {},
            error,
        );
    } finally {
        clearTimeout(slow);
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message.replaceAll(/\s+/g, " ") : String(error);
}
