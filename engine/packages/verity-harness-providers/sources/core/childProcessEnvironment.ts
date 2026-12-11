/**
 * The variables a child this engine starts (Claude Code, `codex app-server`, an ACP agent, an MCP
 * stdio server) may inherit from the daemon. Everything else stays behind: API keys and tokens,
 * cloud credentials, test hooks, and whatever else the daemon's own environment happens to hold.
 * Credentials a provider was configured with are added explicitly by the caller, never inherited.
 */
const INHERITED = new Set([
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "PATH",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LANGUAGE",
    "TERM",
    "COLORTERM",
    "TZ",
    "__CF_USER_TEXT_ENCODING",
    // Which of the vendor's own logins its program uses; the paths, never their contents.
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    // Network plumbing a person's machine may need for the vendors' own programs to connect.
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "all_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    // Windows needs these to start anything at all.
    "SystemRoot",
    "windir",
    "ComSpec",
    "PATHEXT",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
]);

export function childProcessEnvironment(
    source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = {};
    for (const [name, value] of Object.entries(source)) {
        if (value !== undefined && (INHERITED.has(name) || name.startsWith("LC_"))) {
            environment[name] = value;
        }
    }
    return environment;
}
