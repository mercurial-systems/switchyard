# Codex app-server driver

Drives Codex through `codex app-server` (JSON-RPC over stdio) and presents it to
[`protocol/acp`](../../protocol/acp/README.md) as an `AcpAgentConnection`.

- Sessions are threads (`thread/start`, `thread/resume`); prompts are `turn/start` with the
  selected model, effort and sandbox policy. Workspace write lets commands write the agent's
  folder and the Codex process's own private `$TMPDIR` (a `codex-*` folder in the daemon's private
  temp, removed when Codex exits; zsh here-documents use it through `TMPPREFIX`), never `/tmp`, and
  turns the network off. Commands run in a plain shell (`allow_login_shell = false`, no shell
  snapshot) with the environment the engine started Codex with.
- `steer` is `turn/steer` against the running turn; `cancel` is `turn/interrupt`.
- Models and efforts come from `model/list`.
- Verity Harness tools are an `mcp_servers` entry in the thread config, pre-approved; command and file
  approvals go to the client's `requestPermission`.
- Every command, file change and MCP call Codex reports is a tool call. Codex reports no item for one
  its sandbox refuses, so threads are started with `experimentalRawEvents` (under the experimental
  API capability) and each code-mode `exec` script is recorded as well, with its output and outcome
  ("Script failed" is a failed call). `thread/resume` has no such switch: a thread resumed in a new
  app-server reports only its items.
- The account's plan windows arrive with every response (`account/rateLimits/updated`) and go to the
  provider-usage module through `onAccountUsage`, each window placed by its length.
- Codex never runs on the person's own Codex setup. `codex-cli` starts it with `CODEX_HOME` set to
  a home of the engine's own (`<route state>/codex-home`, mode 0700) whose whole configuration is
  `CODEX_HOME_CONFIG`: no MCP servers, plugins, apps, browser or computer use, hooks, image or
  voice features, background daemon or update check, and no message history. The person's login
  is reused by reference only: `auth.json` there is a symbolic link to their own, never read or
  copied by the engine; Codex reads it and writes a refreshed token through the link. Codex's
  thread records stay in that home, out of the person's Codex history.

## Files

- `codexAppServerConnect.ts` — the app-server process, its threads and turns.
- `impl/codexItemUpdates.ts` — app-server items (and raw `exec` script items) → ACP tool call updates.
- `impl/codexRateLimits.ts` — `account/rateLimits/updated` → a provider-usage reading.
- `codexHome.ts` — the engine-owned Codex home and its configuration.
- `resolveCodexExecutable.ts` — the pinned `codex` to start, with its bundled tools on PATH.
