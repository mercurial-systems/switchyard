import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

import { localAgentSocketPath } from "@verity-harness/compute";

/** The one variable that moves everything the engine keeps. */
export const HARNESS_HOME_VARIABLE = "VERITY_HARNESS_HOME";

/**
 * The switchyard-owned root every file the engine keeps lives under: its private state, its public
 * folders (configuration, workspaces, generated files) and its socket. It is never the home folder
 * of another agent install, so the engine shares nothing with one on the same machine.
 */
export function resolveHarnessHome(
    environment: NodeJS.ProcessEnv = process.env,
    homeDirectory: string = homedir(),
    platform: NodeJS.Platform = process.platform,
): string {
    const configured = environment[HARNESS_HOME_VARIABLE]?.trim();
    if (configured !== undefined && configured.length > 0) {
        if (!isAbsolute(configured)) {
            throw new Error(`${HARNESS_HOME_VARIABLE} must be an absolute path.`);
        }
        return resolve(configured);
    }
    if (platform === "darwin") {
        return join(homeDirectory, "Library", "Application Support", "Switchyard", "harness");
    }
    if (platform === "win32") {
        const local = environment.LOCALAPPDATA?.trim() || join(homeDirectory, "AppData", "Local");
        return join(local, "Switchyard", "harness");
    }
    const data = environment.XDG_DATA_HOME?.trim() || join(homeDirectory, ".local", "share");
    return join(data, "verity-switchyard", "harness");
}

/** The engine's private state root; its public folders sit beside it. */
export function harnessStateHome(harnessHome: string): string {
    return join(harnessHome, "state");
}

/** macOS `sun_path` holds 104 bytes including the terminator. */
const MAX_UNIX_SOCKET_PATH_BYTES = 103;

/**
 * The daemon's socket for one private state directory. A deep home can push the path past the Unix
 * socket limit, so such a path is replaced by a short, per-user, per-home one; every caller derives
 * it the same way, so the daemon and its clients always agree.
 * ponytail: the short form lives in the user's /tmp folder, created 0700 by the socket binder.
 */
export function harnessSocketPath(
    agentDirectory: string,
    platform: NodeJS.Platform = process.platform,
): string {
    const path = localAgentSocketPath(agentDirectory, platform);
    if (platform === "win32" || Buffer.byteLength(path) <= MAX_UNIX_SOCKET_PATH_BYTES) return path;
    const userId = typeof process.getuid === "function" ? process.getuid() : 0;
    const digest = createHash("sha256").update(resolve(agentDirectory)).digest("hex").slice(0, 16);
    return join("/tmp", `verity-harness-${userId}`, `${digest}.sock`);
}
