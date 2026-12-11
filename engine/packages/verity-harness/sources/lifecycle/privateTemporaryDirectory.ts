import { chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where the temporary directory this process started with is kept, for files meant to be shared. */
export const SHARED_TEMPORARY_DIRECTORY_VARIABLE = "VERITY_HARNESS_SHARED_TMPDIR";

export interface PrivateTemporaryDirectory {
    readonly path: string;
    /** Remove what an earlier daemon left there. Call it only once this daemon owns its home. */
    removeLeftovers(): void;
    /** Remove the whole directory; this daemon's own exit. */
    remove(): void;
}

/**
 * Make `directory` (inside the daemon's private state, mode 0700) the temporary directory of this
 * process and of the programs it starts. Whatever stages files under the temporary directory then
 * stays inside the harness home: above all the Claude Agent SDK, which copies the person's Claude
 * login and `~/.claude.json` into `$TMPDIR/claude-resume-*` whenever it resumes a session, and
 * removes the copy only if the query is closed and its process exits before this one does.
 *
 * Nothing is removed here, so a second daemon that loses the race for the home cannot empty the
 * running one's directory. The caller removes the leftovers once it holds the home, and the whole
 * directory when it exits; the SDK still removes each copy when its session closes.
 */
export function usePrivateTemporaryDirectory(directory: string): PrivateTemporaryDirectory {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    const leftovers = readdirSync(directory);
    process.env[SHARED_TEMPORARY_DIRECTORY_VARIABLE] ??= tmpdir();
    process.env["TMPDIR"] = directory;
    if (process.platform === "win32") {
        process.env["TMP"] = directory;
        process.env["TEMP"] = directory;
    }
    return {
        path: directory,
        removeLeftovers: () => {
            for (const name of leftovers) {
                rmSync(join(directory, name), { recursive: true, force: true });
            }
        },
        remove: () => rmSync(directory, { recursive: true, force: true }),
    };
}
