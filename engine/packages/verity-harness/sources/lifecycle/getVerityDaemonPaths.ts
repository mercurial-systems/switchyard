// The light subpath, not the package root: path resolution must not load every module.
import {
    harnessSocketPath,
    harnessStateHome,
    resolveHarnessHome,
} from "@verity-harness/modules/harnessHome";
import { homedir } from "node:os";
import { join } from "node:path";

/** Filesystem locations of the local agent daemon. */
export interface VerityDaemonPaths {
    /** The daemon's private state directory, `<verityHome>/agent`. */
    readonly directory: string;
    /** The engine's private root: `<VERITY_HARNESS_HOME>/state`. */
    readonly verityHome: string;
    /** Where the launcher captures the spawned daemon's stdout and stderr. */
    readonly logPath: string;
    /** Structured runtime and shutdown-step records. */
    readonly observationLogPath: string;
    /** The exact daemon process ID, persisted for status and forced termination. */
    readonly pidPath: string;
    readonly socketPath: string;
    readonly tokenPath: string;
}

/**
 * Everything lives under the switchyard-owned home that `VERITY_HARNESS_HOME` names (by default
 * `~/Library/Application Support/Switchyard/harness` on macOS). `VERITY_HARNESS_HOME_DIR` is not read,
 * so the daemon never shares a root, socket or token with a vendor install on the same machine.
 */
export function getVerityDaemonPaths(
    environment: NodeJS.ProcessEnv = process.env,
    homeDirectory: string = homedir(),
): VerityDaemonPaths {
    const verityHome = harnessStateHome(resolveHarnessHome(environment, homeDirectory));
    const directory = join(verityHome, "agent");
    return {
        directory,
        verityHome,
        logPath: join(directory, "daemon.log"),
        observationLogPath: join(directory, "observation", "agent.log"),
        pidPath: join(directory, "daemon.pid"),
        socketPath: harnessSocketPath(directory),
        tokenPath: join(directory, "token"),
    };
}
