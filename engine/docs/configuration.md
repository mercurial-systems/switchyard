# Configuration

Verity Harness keeps everything under one home, `VERITY_HARNESS_HOME`, which defaults to
`~/Library/Application Support/Switchyard/harness` on macOS (`$XDG_DATA_HOME/verity-switchyard/harness`
on Linux). It never reads or writes another install's state.

| Path under the home                 | What                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| `state/agent/`                      | The private daemon state: databases, the API token and socket, `runtime.toml`, logs   |
| `state/docs/`                       | These pages, refreshed from the release at startup                                    |
| `Verity/Config/verity-harness.toml` | The user-wide configuration (`verity/config` on Linux)                                |
| `Verity/Config/mcp.toml`            | User-wide MCP servers                                                                 |
| `Verity/Config/AGENTS.md`           | Global instructions for every agent                                                   |
| `Verity/Workspaces/`                | Managed workspaces, unless `VERITY_HARNESS_WORKSPACES_DIRECTORY` names another folder |

When the socket path would be longer than the 104-byte macOS limit, the daemon and its clients use
`/tmp/verity-harness-<uid>/<digest>.sock` instead. On startup Verity Harness creates the
configuration folder, a commented `verity-harness.toml` template and an empty `AGENTS.md` when they
are missing; existing files are never replaced.

Repository settings come only from the repository's own `verity-harness.toml`, and repository values
win where both are allowed. Machine-only settings (providers, the permission ceiling, setup commands,
the agent identity, the coordinator bot and the other sections marked below) are ignored in a
repository file. MCP is separate: user-wide servers live in `mcp.toml` beside the configuration, and a
workspace can add servers in its root `mcp.toml`. Provider configuration files are not imported.

Every managed workspace's absolute path is saved in SQLite when it is created, so changing
`VERITY_HARNESS_WORKSPACES_DIRECTORY` affects only new workspaces.

A small project configuration might look like this:

```toml
[defaults]
permission_mode = "workspace_write"

[features]
workflows = true

[theme]
brand = "ansi:202"
accent = "cyan"
```

## Applying configuration changes

Some settings apply without a restart. Network policy is reread before every sandboxed command,
and MCP servers are reloaded online with `reload_mcp_servers` (see [MCP](MCP.md)). The daemon
reads everything else in the user `verity-harness.toml` only at startup. That includes providers and
their accounts, `hidden`, smart providers, the `[gemini]` key, the agent identity, the coordinator
bot, Ethan mode and heap snapshots. Reload the daemon after changing any of these:

```sh
verity-harness reload
```

Reload is graceful. It drains the daemon first: new mutations are rejected and running turns are
never cancelled. An inference already in flight finishes, and a tool batch already running
finishes and commits, but no further inference starts. Tool calls that have not started and
queued messages stay durable for the new daemon. The old daemon then shuts down. That stops
terminal processes and background shell commands, and disconnects clients.
Reload then starts a fresh daemon, which inherits the environment of the shell that ran the
command. `verity-harness status` reports whether the new daemon is running. A team or
other supervised deployment restarts through its supervisor instead, such as
`systemctl restart`.

An agent reloads the daemon it runs on only with `verity-harness reload --detach`, with host access.
It returns at once; the reload starts after the command exits and logs to `state/agent/reload.log`.
First validate `verity-harness.toml`, because a daemon cannot start with a file it cannot parse, and
tell the user which running work will be interrupted. Make it the turn's final tool call and never
poll or wait on it. A foreground reload from a session dies with its daemon, so `verity-harness reload`
without `--detach` refuses it. Under Switchyard the Switchyard supervises the daemon and restarts it
itself.

## Standalone profile bootstrap

For an unattended personal deployment, put the existing local name and email in the **remote
machine's global** `verity-harness.toml` before starting it:

```toml
[profile]
name = "Ada Lovelace"
email = "ada@example.com"
```

Both valid, nonempty fields are required when this section is present. Startup fills only missing
profile fields, creates a fresh installation-owned identity when needed, and preserves later
profile edits on restart. This satisfies the profile requirement without manual profile creation;
it is not a blanket onboarding bypass. Provider credentials and project setup still matter.

An active root admin bot can use `get_local_profile` to read the local name and email directly
from storage, with `null` for missing values. Deployment copies those values into config records,
not through a profile API call. The tool does not expose private profile identity or photo data.
Repository configuration cannot supply this section, and team deployments reject it because their
profiles belong to individual authenticated users.

## Ethan mode

Ethan mode is token-max mode. Enable it when you are token rich, expect the agent to keep consuming
tokens, and want progress to continue instead of accepting any error as final. It always retries,
forever, with backoff: there is no retry limit, and errors marked fatal do not stop it. This includes
provider, authentication, billing, context, policy, compaction, and internal run-stage failures.
In short, Ethan mode survives any failure the agent loop can recover from and keeps trying until it
works.

Only a deliberate stop ends it. Explicit cancellation, provider disablement, and daemon shutdown
still stop active work.

Enable it only in the user-wide configuration, then [reload the daemon](#applying-configuration-changes):

```toml
[settings.ethan]
enabled = true
```

A repository `verity-harness.toml` cannot enable Ethan mode.

## Agent identity and the coordinator bot

Every prompt opens with the agent's identity. Set it in the user `verity-harness.toml`; a repository
cannot change it, and a change applies on the next inference:

```toml
[settings]
identity_name = "Verity"
identity_prompt = "You are a Verity agent working inside Switchyard"
```

`identity_prompt` replaces the prompt's opening sentence and `identity_name` is the name the prompts
use. Both are the defaults shown.

The Switchyard brings its own organization, so the engine creates no bot of its own. Set
`seed_coordinator_bot = true` under `[settings]` to have it create one admin **Harness Coordinator**
bot on its next start; the setting is machine-only and off by default.

## Permission ceiling

`max_permission_mode` is the highest mode any request may run in on this machine. It defaults to
`workspace_write`, and the API refuses `auto` and `full_access` with 403 until the machine
configuration raises it. Work that never came through a request, such as an automatic reviewer's
grant, runs at the ceiling too. `allow_workspace_setup_commands` (off by default) decides whether a
repository's `[workspace] setup_commands` run at all. A repository's `verity-harness.toml` can
change neither.

```toml
[permissions]
max_permission_mode = "workspace_write"
allow_workspace_setup_commands = false
```

## Protected paths

Add existing workspace-relative files or directories to a project's
`verity-harness.toml` when modifying them should require Full access:

```toml
[permissions]
protected_paths = ["master-plans", ".env.production"]
```

The user-wide `verity-harness.toml` supports the same list, and Verity Harness merges the user and
project entries. Directory entries cover their descendants. Absolute host folders are accepted too:
every restricted mode can read them but never write them. No host folder is protected by default.
Missing entries are ignored when the session starts; recreating the session picks up paths that
were created later.

## Managed workspace setup

A repository can prepare every managed workspace before Verity Harness starts an agent in
it. Add ordered shell commands to the repository's protected `verity-harness.toml`:

```toml
[workspace]
setup_commands = [
  "pnpm install --frozen-lockfile",
  "pnpm build",
]
```

They run only when the machine configuration sets `[permissions] allow_workspace_setup_commands =
true`. Verity Harness creates the Git worktree, runs each command in order from the workspace
directory with the system login shell, and marks the workspace ready only after
all commands succeed. A failed or timed-out command leaves the workspace failed,
skips the remaining commands, and prevents sessions and inference from starting
there. These commands are trusted project lifecycle code and run with full
filesystem and network access. Each command has a 30-minute limit.
The same setting can provide a user-wide default in the user `verity-harness.toml`; a
repository list replaces that default for its workspaces. The daemon records
the list it reads from a project's own `verity-harness.toml` on that project
(`workspaceSetupCommands` in the API) and re-reads the file when it changes, so
a client such as Switchyard can show what a new workspace will run. The file stays
the source of truth; the API does not write it.

## Managed network access

Auto and Workspace write shell commands have no general network access. To let
those commands use a specific external service, add a managed network policy to
the user `verity-harness.toml` or the repository's root `verity-harness.toml`. Read only
always keeps shell networking disabled, even when a policy exists. Full access
is unrestricted and ignores the managed policy. The policy is
configuration-owned: it is not exposed as a shell-tool argument, so an agent
cannot request additional domains or ports for itself.

For example, allow CodeRabbit globally over HTTPS:

```toml
[network]
allowed_domains = [
  "coderabbit.ai",
  "*.coderabbit.ai",
]
allowed_ports = [443]
```

`allowed_domains` accepts exact domain names and `*.` subdomain patterns. A
wildcard does not include the root domain, so the example lists both
`coderabbit.ai` and `*.coderabbit.ai`. `allowed_ports` applies to every allowed
domain and defaults to `[443]` when omitted. `denied_domains` uses the same
matching syntax and takes precedence over the allowlist:

```toml
[network]
allowed_domains = ["*.example.com"]
denied_domains = ["uploads.example.com"]
allowed_ports = [443, 8443]
```

Local services are configured separately by port. This example allows a
sandboxed command to reach a Portless HTTPS listener on the Verity Harness host:

```toml
[network]
allowed_loopback_ports = [8443]
```

Host-loopback forwarding targets `127.0.0.1` specifically. A service listening
only on IPv6 `::1` is not reachable through `allowed_loopback_ports`; configure
it to listen on `127.0.0.1` as well. On Linux and in Docker, the relay also
remains subject to normal OS privileges for ports below 1024.

The settings can be combined:

```toml
[network]
allowed_domains = [
  "coderabbit.ai",
  "*.coderabbit.ai",
]
denied_domains = []
allowed_ports = [443]
allowed_loopback_ports = [8443]
allow_local_binding = true
```

On macOS, `allow_local_binding = true` lets an Auto or Workspace write command
bind any local TCP or UDP port and connect to loopback listeners. It is a
single all-ports switch, matching Codex; there is no per-bind-port list. The
listener uses the host loopback interface, while external inbound and outbound
traffic remains blocked. “All ports” removes Verity Harness's policy restriction; it does
not bypass normal OS privileges or an existing listener occupying the port.

On macOS, local unix sockets are handled separately and need no configuration. An
Auto or Workspace write command may always create and connect to unix sockets
inside the working directory and its Git control directory, which is where a
development server, language server, or test harness puts its socket. That is
deliberately narrower than writable space: sockets in temporary directories and
everywhere else on the host stay unreachable, so a sandboxed command cannot
reach the Docker daemon socket, the SSH agent, or Verity Harness's own control socket. The
home folder is never granted, because host agents keep their sockets under it, so
a session in the Home project creates no sockets. Read only creates none either.
Linux and Docker commands are confined by their mount and network namespaces
instead, so a socket there follows writable space rather than this rule.

Linux and Docker commands always retain loopback binding inside their isolated
network namespace, so `allow_local_binding` does not change their sandbox.
Those listeners are reachable only by processes in the same command namespace;
they are not published to the Verity Harness host, the container network, or other
commands. Proxy-aware clients automatically bypass the managed proxy for this
namespace-local loopback traffic.

Verity Harness rereads the global and project configuration before every Auto or Workspace
write shell command. Project policy replaces global policy.
`denied_domains` is the exception: global and project denies are combined, so a
repository cannot remove a machine-wide global denial. Runtime settings and
session state cannot define network policy. Changing a network policy therefore
does not require restarting Verity Harness. An existing root project `verity-harness.toml` is
protected from agent writes in Auto, Workspace write, and Read only modes;
explicit Full access can still modify it. If the file does not exist, it remains
absent before, during, and after restricted commands. Verity Harness never creates a
placeholder or other synthetic file at that path.

For allowed external domains, Verity Harness starts per-command HTTP CONNECT and SOCKS5
proxies, points common clients at them with standard proxy environment
variables, and closes them when the command finishes. The proxy resolves DNS
outside the sandbox with a two-second limit, treats lookup failures as policy
denials, rejects private or loopback resolutions, checks the destination domain
and port, and applies deny rules before allow rules. A blocked HTTP client still
receives a conventional `403`, but Verity Harness also attributes the blocked destination
to the owning command, stops it, and reports a clear sandbox-policy error to the
agent. Removing the managed proxy variables is not a fallback route. A command
that ignores them still cannot connect directly:

- On macOS, Seatbelt permits outbound connections only to the temporary proxy
  ports and configured loopback ports.
- On Linux, Bubblewrap removes the command's network namespace. `socat` bridges
  only the configured endpoints through temporary Unix sockets.
- Inside a Docker-backed session, the nested Bubblewrap sandbox uses the same
  Unix-socket bridge. Verity Harness keeps the sockets under an empty network
  runtime directory and remounts that directory read-only over the writable
  workspace in every restricted command. A neighboring command therefore
  cannot rename or replace a live socket to intercept authentication. Every
  bridge also requires a random per-command token, so finding and connecting
  to another command's socket is insufficient. Each restricted command also
  receives a private `/tmp`, hiding Verity Harness's outer process-control files and other
  commands' temporary state. Per-command directories are removed on completion;
  the empty root is harmless and is not tracked by Git. The container needs
  `bubblewrap` and `socat`, and its working directory must be a host bind mount
  so Verity Harness can share the temporary sockets without publishing a TCP proxy.

In restricted Docker sessions, `allowed_loopback_ports` refers to loopback on
the machine running Verity Harness, not an arbitrary container port. Full access remains
unrestricted and can bypass the managed proxy by design.

## Providers

Provider availability is machine-wide because the local daemon owns the model catalog and
authentication. Switchyard sessions run on the person's own subscriptions through the
`claude_code` and `codex_cli` [harnesses](#harnesses); the providers below are the accounts those
harnesses and the engine's own loop use. Configure them in the user `verity-harness.toml`:

```toml
[providers]
default_enable = false

[providers.claude]
enabled = true
```

`providers.default_enable` controls provider instances that do not set their own `enabled` value;
it is `false` in this build. The startup credential scan only checks that a Claude Code or Codex
sign-in exists (it never reads the token) and enables those accounts; API-key, Bedrock and
OpenAI-compatible accounts stay off until someone turns them on. Disabled providers remain in the
catalog with their models marked disabled, and they are left out of model pickers and the agent's
model guidance.

- **Claude** (`type = "claude"`) runs through the Claude Agent SDK on the person's own installed
  `claude`, found by absolute path. Instances accept `config_dir`, `executable` (an absolute path)
  and `oauth_token` (from `claude setup-token`, for a second account).
- **Codex** (`type = "codex"`) is the engine's own loop over the OpenAI API and needs `api_key`. A
  ChatGPT sign-in is used only through the `codex_cli` harness, which runs the official Codex.
- **Grok** (`type = "grok"`) needs `api_key` (or `XAI_API_KEY`) and talks to `https://api.x.ai/v1`.
- **Bedrock** and **OpenAI-compatible** endpoints are described below.

Every provider accepts an optional friendly `name`, `enabled`, `hidden`, `include_models`,
`exclude_models`, `include_subagent_models` and `exclude_subagent_models`. Filters use exact model
IDs; exclusions win. The subagent-specific pair only narrows which models agents may choose for new
subagents. Add named instances (`[providers.<id>]` with an explicit `type`) for separate accounts.
[Reload the daemon](#applying-configuration-changes) after changing providers. Repository
`verity-harness.toml` files cannot change these machine-level choices or credential paths.

A client may choose a different provider, model, effort, or permission mode when it creates a
session; the `[defaults]` values apply otherwise.

### Harnesses

A provider is an account; a harness is who runs the agent loop on it. `[harnesses.verity]`, Verity
Harness's own loop on every provider, and `[harnesses.codex_cli]` exist by default. `[harnesses.claude_code]` runs Claude Code itself
(through the Claude Agent SDK) and `[harnesses.codex_cli]` runs Codex itself (through
`codex app-server`, the pinned official binary, started by absolute path) on the `claude` or `codex`
providers they list, by default all of that type. Both start with an environment allowlist, not the
daemon's full environment.
`[harnesses.antigravity]`, `[harnesses.opencode]`, and any `type = "acp"` harness with a `command`
are agents with their own login, each offered as an account named after its harness. Every
harness accepts `enabled`, `include_models`, and `exclude_models`; `verity`, `claude_code`, and
`codex_cli` accept `providers`; the agents with their own login accept `name`, `hidden`,
`command`, `args`, and `api_key`, and `acp` harnesses `env`. Their models are the ones each agent
reports, under `<harness type>/<model>` IDs. The [harnesses recipe](recipe/harnesses.md)
covers setup, models, steering, and sub-agents.

A Gemini API key adds the universal `gemini_search`, `gemini_generate_image`,
`gemini_generate_music`, and `gemini_analyze_media` tools to every model; they need `auto` or
`full_access`, which the default ceiling refuses. Set
it in the user `verity-harness.toml`, or set `GEMINI_API_KEY` in the daemon environment;
the configured key wins when both are present:

```toml
[gemini]
api_key = "your-gemini-api-key"
```

Gemini powers these tools rather than chat models, so it has no `[providers.*]`
entry. No other Gemini or Google credential variable is used. Repository
`verity-harness.toml` files cannot set the key. These tools are additional to each
provider's native tools, including Claude's unchanged `WebSearch` tool. [Reload
the daemon](#applying-configuration-changes) after adding or changing the key.

## Extra skill folders

Skills are always discovered under `~/.agents/skills` and each project's
`.agents/skills`. To scan more folders, list them under `[skills]`. Each entry
is a container of skill directories, each holding a `SKILL.md`, exactly like the
standard roots.

```toml
# User verity-harness.toml: folders on this machine.
[skills]
directories = ["/opt/shared-skills", "/home/me/team-skills"]
```

```toml
# Project verity-harness.toml: folders that ship with the repository.
[skills]
directories = ["tools/skills"]
```

Prefer absolute paths. They mean the same thing wherever discovery runs and
never depend on which home or project a path happens to be resolved against.
Relative forms exist as a convenience with a fixed meaning: in the user file, an
entry starting with `~/` or a bare relative path is resolved against the home
folder; in a project file, a bare relative path is resolved against that
project's root. A project file should use a relative entry only for a folder
inside the repository itself; anything outside it should be absolute.

The two lists add together. A project cannot remove a machine folder, and a
machine folder cannot hide a project one. A skill in a configured folder ranks
below a skill of the same name in a standard root. Machine folders are scanned
only when the agent runs on the daemon's own filesystem, since they name paths
on this machine; a Docker or remote session sees only its project's folders.
A missing or invalid project file adds nothing and hides nothing.

### Hiding providers

To keep an account available behind a smart provider without allowing direct selection, set `hidden = true`
in its table in the user-wide `verity-harness.toml`, then [reload the daemon](#applying-configuration-changes):

```toml
[providers.codex]
enabled = true
hidden = true

[providers.router]
type = "smart"
providers = ["codex"]
enabled = true
```

`hidden` defaults to `false` and works for built-in, named, and smart providers. It is a
machine-wide, file-only setting: repository configuration cannot change it, and there is no
mutation for hiding. `GET /v0/config` reports it as each provider's `hidden` field.

Hiding is display-only. Clients omit a hidden provider and its models from model selection, the
daemon leaves it out of the model guidance and the model choices for new subagents, and a default
never falls back to it. `enabled` is unaffected: it says only whether the account is on and may be
routed to. Sessions already on a hidden provider keep running turns and compaction as before. In
the example above, select `router`: it routes through the hidden `codex` account. Set
`enabled = false` to stop both direct and routed inference through an account, and delete its table
to remove it entirely.

Account-quota polling and explicit provider verification continue normally for hidden accounts.
Vendor quota readings remain attached to concrete accounts; a smart provider does not synthesize a
combined quota. Consumed-token accounting is not duplicated between the smart provider and its
backing accounts.

Set `hidden = false` or remove the setting and reload the daemon to show the provider again.

The [accounts and models recipe](recipe/accounts-and-models.md) walks through adding an account and
pooling accounts behind a smart provider, and covers model filters, defaults, and switching sessions.

## MCP servers

Verity Harness supports local stdio servers and streamable HTTP:

```toml
[mcp_servers.docs]
command = "docs-mcp-server"
args = ["--stdio"]
tool_timeout_sec = 30

[mcp_servers.issues]
url = "https://example.com/mcp"
bearer_token_env_var = "ISSUES_MCP_TOKEN"
```

MCP tools, resources, resource templates, prompts, pagination, form elicitation,
bearer tokens, and OAuth client credentials are supported. Live tool discovery
lets a session use tools added after startup.

Put user-wide servers in `<harness home>/Verity/Config/mcp.toml`, or workspace servers in a root
`mcp.toml`. Matching configurations share one live process across workspaces. Reload reconciles
the current workspace by default and the user-wide catalog when called with `global = true`.

Only configure servers you trust. Stdio servers run as local processes, receive
the daemon environment, and are not restricted by the session filesystem
sandbox.

## Amazon Bedrock

Bedrock becomes available through either an `AWS_BEARER_TOKEN_BEDROCK` value or
the standard AWS credential chain. For a process-backed AWS profile, configure
the process in `~/.aws/config` using the normal AWS format:

```ini
[profile work-bedrock]
credential_process = /usr/local/bin/your-credential-helper --format aws
region = us-east-1
```

Then select that profile in the machine-wide `verity-harness.toml`:

```toml
[providers.bedrock]
enabled = true
profile = "work-bedrock"
```

The helper must print the AWS credential-process Version 1 JSON shape. Verity Harness
keeps the refreshable AWS provider rather than storing the returned access key,
so expiring credentials are renewed by the AWS SDK. To use a Bedrock bearer
token instead:

```sh
export AWS_BEARER_TOKEN_BEDROCK="your Bedrock API key"
export AWS_REGION="us-east-1"
```

To use Bedrock exclusively, disable the native authentication paths in the
machine-wide config and select a Bedrock default:

```toml
[defaults]
provider = "bedrock"
model = "openai/gpt-5.6-sol"

[providers]
default_enable = false

[providers.bedrock]
enabled = true
```

Verity Harness uses `AWS_REGION`, then `AWS_DEFAULT_REGION`, and otherwise defaults to
`us-east-1`. With no explicit Bedrock authentication setting, Verity Harness checks the
bearer token first and then the ambient AWS chain (`AWS_PROFILE`, environment
credentials, shared files, ECS, and EC2 metadata). Optional `config_file` and
`credentials_file` settings select nonstandard shared files; when `profile` is
omitted with either file, Verity Harness uses the `default` profile. [Reload an
already-running daemon](#applying-configuration-changes) after changing these settings or variables.
The available model list follows AWS regional availability. GPT-5.6 Sol, Terra,
and Luna use Amazon Bedrock's Responses API and its 272,000-token context limit.
Sol is available in `us-east-1` and `us-east-2`; Terra and Luna are also
available in `us-west-2`. See the current
[OpenAI Bedrock guide](https://developers.openai.com/api/docs/guides/amazon-bedrock)
and [AWS launch announcement](https://aws.amazon.com/about-aws/whats-new/2026/07/openai-gpt-sol-terra/).
Anthropic models use the native Messages API, prefer the Anthropic-compatible
Mantle endpoint where available, fall back to Bedrock Runtime, and support
Bedrock's native server-side compaction.

## OpenAI-compatible endpoints

Any vendor that serves OpenAI's Chat Completions API with a bearer key is configuration, not
code: OpenRouter, Together, Fireworks, DeepSeek, vLLM, LM Studio, and the like. Give each one a
`type = "openai_compatible"` table in the user `verity-harness.toml`:

```toml
[providers.openrouter]
type = "openai_compatible"
name = "OpenRouter"
enabled = true
base_url = "https://openrouter.ai/api/v1"
api_key_env = "OPENROUTER_API_KEY"
models = ["deepseek/deepseek-v4.1-flash-1017"]
reasoning_field = "reasoning"

# Sent with every request, verbatim.
[providers.openrouter.request]
reasoning = { enabled = true }

# Optional; each field overrides what the vendor reports.
[providers.openrouter.model_overrides."deepseek/deepseek-v4.1-flash-1017"]
name = "DeepSeek V4.1 Flash"
```

| Setting           | Meaning                                                                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base_url`        | The API base. Requests go to `<base_url>/chat/completions` with streaming and tool calls.                                                                                                                                                            |
| `api_key_env`     | The daemon environment variable holding the key, read when a session needs it. Prefer it to `api_key`, which stores the key in the file. Set exactly one.                                                                                            |
| `models`          | The chat models this account serves, by the vendor's own IDs. They become agent models as listed; Verity Harness never discovers models from the vendor.                                                                                             |
| `request`         | Extra top-level request fields passed through unchanged, such as OpenRouter's `reasoning`, `provider` routing, or `temperature`. Fields the protocol owns (`model`, `messages`, `stream`, `stream_options`, `tools`, `response_format`) are refused. |
| `headers`         | Extra request headers, such as OpenRouter's `HTTP-Referer` and `X-Title`.                                                                                                                                                                            |
| `reasoning_field` | Where earlier assistant reasoning is replayed: `"reasoning"` (OpenRouter), `"reasoning_content"` (DeepSeek and Kimi style), or `"none"`, the default, which leaves it off the wire. Streamed reasoning is read under either name.                    |
| `model_metadata`  | `false` stops Verity Harness from reading the vendor's `/models` details. Defaults to `true`.                                                                                                                                                        |

After the daemon starts, it asks `<base_url>/models` in the background about the configured models.
That only fills in each model's name, context window, image input, and reasoning efforts; it never
adds or removes a model and never blocks startup or a session. A vendor without the endpoint, or
with `model_metadata = false`, keeps the defaults: the model ID as its name, a 128,000-token window,
text-only input, and no effort sent. `model_overrides."<model>"` wins over both, field by field:
`name`, `context_window`, `auto_compact_window` (85% of the window by default), `input`
(`["text"]` or `["text", "image"]`), `efforts` and `default_effort` (from `off`, `minimal`, `low`,
`medium`, `high`, `xhigh`, `max`; sent as `reasoning_effort`, with `off` sent as `none`), and a
per-model `request` table merged over the provider's. A text-only model rejects images before the
request is sent.

These models run on Claude Code's harness shape: its non-Claude lean system prompt, its Bash,
Read, Edit, Write, Glob, and Grep function tools with a text-only reader, and its compaction
prompt. That applies even when a gateway model ID looks native, such as `openai/...` on OpenRouter.
Native Codex and Claude tools need their own protocols. Switching between two models on these
accounts starts a fresh context. Prices are not shown; run cost stays `null`, as for every other
provider.

Repository `verity-harness.toml` files cannot configure these providers. [Reload the
daemon](#applying-configuration-changes) after changing them, from a shell whose environment holds
the `api_key_env` variable.

## Theme and display

Verity Harness follows Codex-style terminal color semantics by default. Override individual
roles globally or per repository:

```toml
[theme]
primary = "default"
secondary = "dim"
accent = "cyan"
brand = "ansi:202"
success = "green"
warning = "yellow"
error = "red"
```

Roles accept `default`, `dim`, ANSI names such as `bright_cyan`, palette indexes
such as `ansi:202`, or true-color values such as `#D97706`. `/fast` toggles the
Codex fast service tier when the selected provider supports it; fast inference
uses twice the plan usage.

## Heap snapshots

Full heap snapshots near the memory limit are opt-in because they are large and
can contain prompts, tool results, credentials held in memory, and other
sensitive process data. Enable them only in the machine-level config and then
[reload the daemon](#applying-configuration-changes):

```toml
[settings]
daemon_heap_snapshots = true
```

Verity Harness retains at most two heap snapshots. Repository `verity-harness.toml` files cannot
enable this setting.

## Workflows and app event synchronization

Workflows are on by default. Disable them globally or per repository:

```toml
[features]
workflows = false
```

For client integrations, the daemon can keep an opt-in durable queue of session
and subagent lifecycle events:

```toml
[settings]
durable_global_event_queue = true
```

This setting is user-wide only. Authenticated daemon clients can read event
batches from `GET /events`, follow `GET /events/stream`, and acknowledge entries
with `POST /events/trim`. `API.md` describes the payloads and queue behavior.
