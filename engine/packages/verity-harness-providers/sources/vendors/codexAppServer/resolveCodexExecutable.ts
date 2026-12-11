import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";

import type { AcpAgentLaunch } from "@/protocol/acp/AcpProvider.js";

const require = createRequire(import.meta.url);

/** The official Codex release this engine pins (`@openai/codex`, exact version in the lockfile). */
export const CODEX_PINNED_VERSION = "0.160.1";

const TARGETS: Readonly<Record<string, readonly [triple: string, platformPackage: string]>> = {
    "darwin-arm64": ["aarch64-apple-darwin", "@openai/codex-darwin-arm64"],
    "darwin-x64": ["x86_64-apple-darwin", "@openai/codex-darwin-x64"],
    "linux-arm64": ["aarch64-unknown-linux-musl", "@openai/codex-linux-arm64"],
    "linux-x64": ["x86_64-unknown-linux-musl", "@openai/codex-linux-x64"],
    "win32-arm64": ["aarch64-pc-windows-msvc", "@openai/codex-win32-arm64"],
    "win32-x64": ["x86_64-pc-windows-msvc", "@openai/codex-win32-x64"],
};

/**
 * How to start `codex app-server`: only the pinned official release installed with this package,
 * by absolute path, with its bundled tools on PATH as Codex's own launcher does. There is no PATH
 * lookup and no `npx` download; a harness `command` (an absolute path) replaces this explicitly.
 */
export function codexAppServerLaunch(env: NodeJS.ProcessEnv = {}): AcpAgentLaunch {
    const pinned = pinnedCodexExecutable();
    if (pinned === undefined) {
        throw new Error(
            `The pinned Codex ${CODEX_PINNED_VERSION} is not installed for ${process.platform}-${process.arch}.`,
        );
    }
    return withCodexTools({ command: pinned, args: ["app-server"], env });
}

/**
 * The helpers an official Codex release bundles beside its `bin/` (`codex-path`, holding `rg`)
 * first on PATH, as Codex's own launcher puts them, for the pinned binary and a configured one
 * alike. A layout without that folder is left as it is.
 */
export function withCodexTools(launch: AcpAgentLaunch): AcpAgentLaunch {
    const tools = join(dirname(dirname(launch.command)), "codex-path");
    if (!existsSync(tools)) return launch;
    const env = launch.env ?? {};
    const path = env["PATH"] ?? process.env["PATH"] ?? "";
    return { ...launch, env: { ...env, PATH: path ? `${tools}${delimiter}${path}` : tools } };
}

/** The pinned Codex binary's absolute path, or nothing when it is not installed here. */
export function pinnedCodexExecutable(): string | undefined {
    const target = TARGETS[`${process.platform}-${process.arch}`];
    if (target === undefined) return undefined;
    const [triple, platformPackage] = target;
    try {
        const codex = createRequire(require.resolve("@openai/codex/package.json"));
        const root = dirname(codex.resolve(`${platformPackage}/package.json`));
        const executable = join(
            root,
            "vendor",
            triple,
            "bin",
            process.platform === "win32" ? "codex.exe" : "codex",
        );
        return existsSync(executable) ? executable : undefined;
    } catch {
        return undefined;
    }
}
