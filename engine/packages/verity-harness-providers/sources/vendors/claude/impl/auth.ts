import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MACOS_KEYCHAIN_TIMEOUT_MS = 500;
const MACOS_KEYCHAIN_ATTEMPTS = 3;
const MACOS_KEYCHAIN_RETRY_DELAY_MS = 20;

export interface ClaudeCodeLoginOptions {
    env?: NodeJS.ProcessEnv;
}

export function getClaudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
    return env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), ".claude");
}

/**
 * Whether Claude Code has a stored sign-in, checked without reading it. The keychain lookup asks
 * only whether the item exists (no `-w`), so it neither decrypts the token nor prompts; the
 * credential itself stays with Claude Code, which reads it when the SDK starts it.
 */
export async function hasClaudeCodeLogin(
    options: ClaudeCodeLoginOptions = {},
    /** How long one `security` child may run, launch included; tests not about the deadline lift it. */
    attemptTimeoutMs = MACOS_KEYCHAIN_TIMEOUT_MS,
): Promise<boolean> {
    const env = options.env ?? process.env;
    const configDirectory = getClaudeConfigDir(env);
    if (
        process.platform === "darwin" &&
        (await hasMacOsKeychainItem(configDirectory, env, attemptTimeoutMs))
    ) {
        return true;
    }
    try {
        return (await stat(join(configDirectory, ".credentials.json"))).isFile();
    } catch {
        return false;
    }
}

export async function hasMacOsKeychainItem(
    configDirectory: string,
    env: NodeJS.ProcessEnv,
    attemptTimeoutMs = MACOS_KEYCHAIN_TIMEOUT_MS,
): Promise<boolean> {
    const defaultDirectory = env.CLAUDE_CONFIG_DIR === undefined;
    const directorySuffix = defaultDirectory
        ? ""
        : `-${createHash("sha256").update(configDirectory).digest("hex").slice(0, 8)}`;
    const oauthSuffix = env.CLAUDE_CODE_CUSTOM_OAUTH_URL ? "-custom-oauth" : "";
    const service = `Claude Code${oauthSuffix}-credentials${directorySuffix}`;
    const account = env.USER ?? userInfo().username;

    // Claude Code stores a refreshed token with `security add-generic-password -U`, which deletes
    // the item and adds it again. A lookup landing in that window fails with errSecItemNotFound for
    // a credential that is present, and `security` itself occasionally dies on a signal. Retry,
    // since the window closes within milliseconds.
    for (let attempt = 1; attempt <= MACOS_KEYCHAIN_ATTEMPTS; attempt++) {
        try {
            await execFileAsync(
                "security",
                ["find-generic-password", "-a", account, "-s", service],
                {
                    encoding: "utf8",
                    killSignal: "SIGKILL",
                    timeout: attemptTimeoutMs,
                },
            );
            return true;
        } catch {
            if (attempt < MACOS_KEYCHAIN_ATTEMPTS) {
                await delay(MACOS_KEYCHAIN_RETRY_DELAY_MS * attempt);
            }
        }
    }
    return false;
}
