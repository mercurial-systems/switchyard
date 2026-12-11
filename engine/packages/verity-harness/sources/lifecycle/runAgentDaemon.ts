import { startVerityHarnessDaemon, type VerityHarnessDaemon } from "../main.js";
import { syncVerityHarnessDocs } from "../documentation/syncVerityHarnessDocs.js";
import { removeDaemonPidSync } from "./daemonPid.js";
import { createGymInferenceFromEnvironment } from "./gymInference.js";
import { getDaemonIdentity } from "./getDaemonIdentity.js";
import { getVerityDaemonPaths } from "./getVerityDaemonPaths.js";
import { installDaemonDrainSignal } from "./installDaemonDrainSignal.js";
import { usePrivateTemporaryDirectory } from "./privateTemporaryDirectory.js";
import { join } from "node:path";

export interface RunAgentDaemonOptions {
    /** False only when a test embeds the daemon inside a process it must not kill. */
    readonly persistPid?: boolean;
    /** Hard-exit after graceful shutdown so unrelated dangling work cannot retain the process. */
    readonly hardExit?: boolean;
}

/**
 * Runs the daemon in the foreground of the current process: the complete Verity Harness behind its
 * private Unix socket. The process stays alive while the socket serves and exits once the daemon
 * closes after a shutdown request or a termination signal.
 */
export async function runAgentDaemon(
    options: RunAgentDaemonOptions = {},
): Promise<VerityHarnessDaemon> {
    const identity = getDaemonIdentity();
    const gymInference = createGymInferenceFromEnvironment();
    const paths = getVerityDaemonPaths();
    await syncVerityHarnessDocs(paths.verityHome);
    const persistPid = options.persistPid ?? true;
    const hardExit = options.hardExit ?? persistPid;
    if (persistPid) {
        process.once("exit", () => removeDaemonPidSync(paths.pidPath, process.pid));
    }
    // A daemon process keeps every temporary file in its private state, never the shared temp
    // folder; an embedded test daemon leaves its host process's environment alone.
    const temporary = persistPid
        ? usePrivateTemporaryDirectory(join(paths.directory, "tmp"))
        : undefined;
    const daemon = await startVerityHarnessDaemon({
        verityHome: paths.verityHome,
        persistPid,
        version: identity.version,
        ...(gymInference === undefined ? {} : { inference: gymInference }),
    });
    // The home is this daemon's now: what an earlier one left behind goes, and so does the whole
    // folder when this one exits, however it exits.
    if (temporary !== undefined) {
        temporary.removeLeftovers();
        process.once("exit", () => temporary.remove());
    }
    const stop = (signal: "SIGINT" | "SIGTERM") => {
        const reason = signal === "SIGINT" ? "sigint" : "sigterm";
        void daemon.close(reason).catch((error: unknown) => {
            if (hardExit) return;
            process.stderr.write(
                `Daemon shutdown failed after ${signal}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
            );
            process.exitCode = 1;
        });
    };
    const onInterrupt = () => stop("SIGINT");
    const onTerminate = () => stop("SIGTERM");
    const removeStopSignals = () => {
        process.removeListener("SIGINT", onInterrupt);
        process.removeListener("SIGTERM", onTerminate);
    };
    // A published drain record must also mean a subsequent SIGTERM can shut down gracefully.
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    let disposeDrain: (() => Promise<void>) | undefined;
    try {
        if (persistPid) disposeDrain = await installDaemonDrainSignal(daemon, paths.directory);
    } catch (error) {
        removeStopSignals();
        await daemon.close();
        throw error;
    }
    const cleaned = daemon.closed.finally(async () => {
        try {
            await disposeDrain?.();
        } finally {
            removeStopSignals();
        }
    });
    if (hardExit) {
        void cleaned.then(
            () => process.exit(0),
            (error: unknown) => {
                process.stderr.write(
                    `Daemon shutdown failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
                );
                process.exit(1);
            },
        );
    } else {
        void cleaned.catch(() => undefined);
    }
    return daemon;
}
