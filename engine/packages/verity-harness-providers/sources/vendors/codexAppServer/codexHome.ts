import {
    chmodSync,
    lstatSync,
    mkdirSync,
    readlinkSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The whole configuration every Codex session here runs on. It is Codex itself and nothing of the
 * person's own Codex setup: no MCP servers, plugins, apps, connectors, browser or computer use,
 * hooks, skills (neither the person's ~/.agents/skills nor Codex's bundled ones are offered to the
 * model), sub-agents, goals, terminal (tty) sessions, image or voice features, background daemon
 * or update check, and no message history. Codex keeps its own thread records (rollouts) in this home so threads can be
 * resumed; they never reach the person's Codex history.
 */
export const CODEX_HOME_CONFIG = `# Written by Verity Harness at every Codex start; edits are overwritten.
cli_auth_credentials_store = "file"
check_for_update_on_startup = false
# Commands run in a plain (not login) shell, with the environment the engine started Codex with.
allow_login_shell = false
web_search = "disabled"
include_apps_instructions = false

[history]
persistence = "none"

# No skill catalog in the model's instructions (the person's ~/.agents/skills are listed otherwise),
# and none of Codex's bundled skills (skill-installer fetches from the network).
[skills]
include_instructions = false

[skills.bundled]
enabled = false

# No sub-agents. Every model the ChatGPT login serves is multi_agent_version "v2", which offers
# spawn_agent (with a model override) whatever features.multi_agent says, and a sub-agent's tokens
# belong to another thread, outside the session's usage and its caps. Off, a call is "unsupported".
[agents]
enabled = false

[analytics]
enabled = false

[feedback]
enabled = false

[shell_environment_policy]
inherit = "all"
experimental_use_profile = false

[features]
apps = false
browser_use = false
browser_use_external = false
browser_use_full_cdp_access = false
# Every model the ChatGPT login serves is tool_mode "code_mode_only": its only tool is \`exec\`, which runs the
# model's script in the release's own codex-code-mode-host and reaches shell, patch and engine tools from there.
# Without the host every tool call fails with "code-mode host is disabled".
code_mode_host = true
computer_use = false
daemon_auto_start = false
goals = false
hooks = false
image_generation = false
in_app_browser = false
in_app_chat = false
in_app_dictation = false
in_app_local_automation = false
in_app_updates = false
memories = false
# No sub-agents (spawn_agent): a Switchyard session is one agent, under one cap.
multi_agent = false
plugin_sharing = false
plugins = false
realtime_conversation = false
remote_plugin = false
shell_snapshot = false
skill_mcp_dependency_install = false
skill_search = false
tool_suggest = false
# Commands run without a terminal: no interactive (tty) sessions.
unified_exec_tty = false
workspace_dependencies = false
worktrees = false
`;

/**
 * The Codex home holding the person's own sign-in: the account's configured `CODEX_HOME`, else the
 * engine's own `CODEX_HOME`, else `~/.codex`.
 */
export function personalCodexHome(env: NodeJS.ProcessEnv = {}): string {
    const configured = (env["CODEX_HOME"] ?? process.env["CODEX_HOME"])?.trim();
    return configured ? configured : join(homedir(), ".codex");
}

/**
 * Make `directory` the Codex home a session runs on, owned by this engine (mode 0700), with
 * {@link CODEX_HOME_CONFIG} as its whole configuration. The person's existing Codex login is reused
 * by reference only: `auth.json` here is a symbolic link to `<personal>/auth.json`. Nothing reads
 * or copies the file; Codex itself reads it, and a token refresh writes through the link into the
 * person's own file. Anything else found at that name — an older link or a file — is replaced.
 */
export function prepareCodexHome(directory: string, personal: string): string {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    writeFileSync(join(directory, "config.toml"), CODEX_HOME_CONFIG, { mode: 0o600 });
    const link = join(directory, "auth.json");
    const target = join(personal, "auth.json");
    let current: ReturnType<typeof lstatSync> | undefined;
    try {
        current = lstatSync(link);
    } catch {
        current = undefined;
    }
    if (current?.isSymbolicLink() === true && readlinkSync(link) === target) return directory;
    if (current !== undefined) unlinkSync(link);
    symlinkSync(target, link);
    return directory;
}
