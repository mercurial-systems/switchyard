# Verity Harness

Verity Harness is the agent engine inside Switchyard. It is a local daemon that owns agents,
tools, permissions, durable sessions and the `/v0` API; Switchyard is its client and talks to it
through `@verity-harness/client` over a private Unix socket with a bearer token.

Every Switchyard agent run is a harness session that runs on the signed-in person's own subscriptions,
only through the official programs:

- **Claude**: the Claude Agent SDK, started on the person's own installed `claude` by absolute path.
  Usage windows come from the SDK's rate-limit events.
- **Codex**: the `codex_cli` harness, which runs the pinned official `codex app-server`. The engine
  never reads or rewrites `~/.codex/auth.json` itself.

Nothing else is contacted unless someone configures it: there is no relay sync, mobile connector,
Tailcat, menu bar, cloud account, telemetry or self-update.

## Safety defaults

- New sessions start in `read_only`. The machine ceiling `[permissions] max_permission_mode` is
  `workspace_write`; the API refuses `auto` and `full_access` with 403 until the machine
  configuration raises it, and a repository cannot raise it.
- Host folders listed in `[permissions] protected_paths` are readable, never writable. None is
  protected until the machine configuration names one.
- Repository setup commands do not run unless the machine allows them.
- Claude Code, `codex app-server` and MCP servers start with an environment allowlist.
- The engine creates no bot of its own (`[settings] seed_coordinator_bot` is off).

## Home and configuration

Everything lives under `VERITY_HARNESS_HOME` (default
`~/Library/Application Support/Switchyard/harness`): private state in `state/`, the user
configuration in `Verity/Config/verity-harness.toml`. The agent identity is set there:

```toml
[settings]
identity_name = "Verity"
identity_prompt = "You are a Verity agent working inside Switchyard"
```

See [docs/configuration.md](docs/configuration.md) for every setting and
[packages/verity-harness/API.md](packages/verity-harness/API.md) for the API contract.

## Commands

```sh
verity-harness start | stop | status | reload | run | --version
```

## Building

You need Node 24, pnpm 10.28 and Bun 1.4.3 (`mise.toml` pins Node and Bun), plus a Rust toolchain
for the native supervisor and libSQL builds. Then:

```sh
pnpm install --frozen-lockfile
pnpm build                      # every package from this workspace, plus the native supervisor
pnpm --filter @verity-harness/daemon build:native:libsql
pnpm build:bun                  # packages/verity-harness/dist/bin/verity-harness-darwin-arm64
pnpm test
```

Every `@verity-harness/*` package is private and built from this workspace; none comes from npm.
[DEVELOPMENT.md](DEVELOPMENT.md) describes the codebase.

## Credits

Verity Harness is derived from MIT-licensed open-source work and copies prompt text from the model
vendors' own agents. [CREDITS.md](CREDITS.md) keeps every notice.
