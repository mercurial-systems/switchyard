import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

/**
 * The person's own Claude Code: the `claude` they installed and signed in with. This build ships
 * no Claude Code binary, so the Agent SDK always starts this one, by absolute path.
 *
 * PATH is searched first, then the places Claude Code's installers put it, because a daemon
 * started from a GUI app rarely inherits the login shell's PATH.
 */
export function resolveClaudeCodeExecutablePath(
    env: NodeJS.ProcessEnv = process.env,
    home: string = env.HOME?.trim() || homedir(),
): string {
    const name = process.platform === "win32" ? "claude.exe" : "claude";
    const directories = [
        ...(env.PATH ?? "").split(delimiter).filter((directory) => isAbsolute(directory)),
        join(home, ".local", "bin"),
        join(home, ".claude", "local"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ];
    for (const directory of directories) {
        const candidate = join(directory, name);
        if (isExecutableFile(candidate)) return candidate;
    }
    throw new Error(
        "Claude Code is not installed. Install it, sign in with `claude`, and try again.",
    );
}

function isExecutableFile(path: string): boolean {
    try {
        if (!statSync(path).isFile()) return false;
        accessSync(path, constants.X_OK);
        return true;
    } catch {
        return false;
    }
}
