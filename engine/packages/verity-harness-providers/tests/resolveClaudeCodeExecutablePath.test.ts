import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveClaudeCodeExecutablePath } from "@/index.js";

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function root(): string {
    const directory = mkdtempSync(join(tmpdir(), "claude-resolve-"));
    roots.push(directory);
    return directory;
}

function fakeClaude(directory: string, executable = true): string {
    mkdirSync(directory, { recursive: true });
    const path = join(directory, "claude");
    writeFileSync(path, "#!/bin/sh\necho '2.1.291 (Claude Code)'\n");
    chmodSync(path, executable ? 0o755 : 0o644);
    return path;
}

describe.skipIf(process.platform === "win32")("resolveClaudeCodeExecutablePath", () => {
    it("returns the absolute path of the claude on PATH", () => {
        const home = root();
        const bin = join(home, "bin");
        const expected = fakeClaude(bin);

        expect(resolveClaudeCodeExecutablePath({ PATH: `relative:${bin}` }, home)).toBe(expected);
    });

    it("finds the native installer's claude when PATH lacks it", () => {
        const home = root();
        const expected = fakeClaude(join(home, ".local", "bin"));

        expect(resolveClaudeCodeExecutablePath({ PATH: join(home, "empty") }, home)).toBe(expected);
    });

    it("skips a file that is not executable", () => {
        const home = root();
        fakeClaude(join(home, "bin"), false);
        const expected = fakeClaude(join(home, ".local", "bin"));

        expect(resolveClaudeCodeExecutablePath({ PATH: join(home, "bin") }, home)).toBe(expected);
    });

    it.skipIf(existsSync("/opt/homebrew/bin/claude") || existsSync("/usr/local/bin/claude"))(
        "refuses to fall back to a bundled Claude Code when none is installed",
        () => {
            const home = root();

            expect(() =>
                resolveClaudeCodeExecutablePath({ PATH: join(home, "empty") }, home),
            ).toThrow(/Claude Code is not installed/);
        },
    );
});
