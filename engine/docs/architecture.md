# Verity Harness architecture

This document describes how Verity Harness is put together: the processes it runs, the
protocol between them, how inference and tools work, what is stored on disk, and
which package owns what. It is written for coding agents running inside Verity Harness and
for developers changing it.

It describes the behavior that is actually implemented. Where Verity Harness's stated
direction runs ahead of what ships today, that is called out explicitly in
[Where the product runs ahead of the code](#where-the-product-runs-ahead-of-the-code).

## 1. The core idea

Verity Harness is one harness that recreates several first-party coding agents on top of a single
runtime. In Switchyard it runs for one person on their machine. GPT models receive Codex-shaped prompts and tools,
Claude models receive Claude Code-shaped prompts and tools, and Grok receives the
Grok Build prompt and tool contracts. Everything around inference — sessions,
permissions, sandboxing, persistence, subagents, MCP, the terminal — is shared.

Two consequences shape the whole system:

- **Provider access has no Verity Harness account.** Verity Harness authenticates to model providers as
  the user's existing installations do: Claude runs through the Claude Agent SDK on the person's
  own `claude`, and a ChatGPT sign-in is used only by the official Codex through `codex app-server`.
  API-key accounts (OpenAI, xAI, Bedrock, OpenAI-compatible) are used only once someone configures
  them. The daemon only checks whether a provider credential is present locally, and never asks a
  provider server which models exist.
- **Provider differences are confined to inference and the tool surface.** They
  are not allowed to create a second security path, a second session model, or a
  second persistence path. Every provider is routed through the same
  `AgentContext`, `PermissionContext`, filesystem boundary, and shell sandbox.

Verity Harness's inference is implemented by the separately published, Node-only
`@verity-harness/providers` library.

## 2. Process architecture

Verity Harness is the long-lived headless daemon. Clients connect to it through the public API.
The Switchyard app is one such client.

```text
   standalone client                         team client
   desktop or local client                   web or service client
          |                                         |
          | HTTP + SSE + WebSocket                  | HTTP + SSE + WebSocket
          | Unix socket + local token               | TCP + WorkOS access token
          +--------------------+--------------------+
                               |
                               v
                 verity-harness run  (sessions, agents, tools, SQLite)
                               |
                               +-- provider inference
                               +-- sandboxed shell, files, Docker, MCP, terminals
```

### The daemon

In standalone mode, the daemon:

- creates its private runtime directory at `<harness home>/state/agent` (the home is
  `VERITY_HARNESS_HOME`), holding `server.sock`, `token`, `daemon.pid`, `daemon.log`,
  the SQLite stores, and `observation/agent.log`;
- listens on the Unix socket only, with the socket `chmod`ed to `0600`, and
  authorizes every request against the token file;
- can be located, started, and stopped through the `verity-harness` lifecycle commands.

In team mode, the daemon instead:

- listens over TCP at the globally configured host and port;
- creates neither the local API socket nor its bearer-token file;
- verifies WorkOS access tokens for one configured organization and maps them to durable users;
- runs in the foreground under an external process supervisor rather than the socket-based local
  daemon lifecycle.

In either mode it:

- serves the protocol HTTP routes and WebSocket terminals;
- streams events as `text/event-stream`;
- owns the SQLite database and the domain modules for sessions, projects, Git,
  users and profiles, the model catalog, file search, MCP, and scheduling.

Relay sync, the mobile connector, Tailcat exposure, the menu bar and trace export are always off in
this build, whatever any configuration file says.

The daemon holds the agent loop, tool execution, and the sandbox. Clients hold no agent logic;
if one disconnects, the session keeps running.

### The lifecycle CLI

The daemon is the standalone `verity-harness` CLI: `start`, `stop`, `kill`, `status`, `reload`, and
`run`. Graceful stop waits for the daemon PID to exit; `kill` uses the persisted PID when a daemon
cannot shut down cleanly. A local client talks HTTP over the Unix socket. These local lifecycle
commands are not used in team mode, whose clients connect to the deployment's HTTP endpoint
directly.

### The protocol between them

The protocol covers sessions, projects, the timeline, global security, project
files, and a version handshake. Its shape is deliberately two mechanisms:

- **Request/response** carries entities: sessions, projects, workspaces, models,
  transcripts, usage, secrets, subagents, MCP status.
- **An event stream** carries light, ordered updates. Cursors are monotonic
  UUIDv7 values, so events always sort. Three queues serve it: a live queue with
  bounded replay for local clients, an in-memory queue, and a persistent queue
  that writes durable entries and publishes only after the transaction commits.
  A client that reconnects presents its last cursor and either resumes or is
  told a gap occurred and it should re-fetch.

`@verity-harness/client` is the typed client for this protocol. It exposes
the documented request, SSE, and resource contracts over a caller-supplied
Fetch implementation, so Node, browser, and Unix-socket hosts share one API
surface without carrying daemon code.

### Remote terminals

Separately from the agent protocol, Verity Harness can remote a real terminal. Both ends run
libghostty: the daemon holds the canonical emulator and the client holds a
replica, and the ordered terminal bytes themselves are the delta — there is no
diffing step. Snapshot first, deltas afterwards. Reconnection, packet loss, and
state recovery are part of the protocol rather than session-ending failures.

## 3. Sessions

A session is one conversation with an agent, and it is the unit of durability.
The essentials:

- `InMemorySession` is the model. It runs turns, streams output, handles
  permissions, aborts, rewinds, goals, subagents, and metadata.
- `SessionEventLog` is the per-session append-only event history, plus the
  derived indexes a session needs to answer questions quickly (message identity,
  permission reviews, shell command state, provider quotas, retention window).
- Two stores implement the same `SessionStore` interface:
  `PersistentSessionStore` (the daemon's durable store, which also implements
  `InMemorySessionPersistence`) and `InMemorySessionStore` (a private in-memory
  SQLite database used by tests, so they exercise the real
  persistence contract without leaving state behind).
- **Database first, memory second.** Every change writes through persistence and
  only then updates in-memory state. This is not optional.

Because sessions live in the daemon and are persisted as they go, they survive a
disconnected client and a daemon restart.

Subagents are sessions too, with their transcripts saved and readable from the
parent.

## 4. Inference

### The layers

```text
verity-harness-base          the durable turn: inference, tools, compaction
        |
verity-harness-modules       reusable tools, hooks, and product capabilities
        |
verity-harness-providers            the network: transports, framing, retries, errors, credentials
        |
vendor APIs              Codex, Claude Agent SDK, xAI Responses, Bedrock
```

### The turn

The agent loop runs one turn: build the provider prompt and message list, stream
inference, then execute every tool the model called — in parallel — and write all
tool results. Only after every tool call is closed may compaction run. Two
invariants hold throughout and are relied on by the provider layer:

- Nothing runs in parallel with an inference on the same session — not a second
  inference, not a compaction.
- No tool call is ever left open across an inference boundary.

The conversation Verity Harness keeps is richer than what goes to the model.
`isExcludedFromModelContext` separates the durable transcript from the model
context, so Verity Harness can show a user things the provider never sees. Opaque provider
data — `vendor`, `responseItems`, `encryptedReasoning` — is persisted verbatim and
passed back unchanged, which is what makes reasoning and parallel tool calls
replay correctly.

### Context and instructions

The system prompt is assembled per model family — Claude, Codex, Grok — and
extended by Verity Harness with the environment description, project instructions, and the
content of the project's `AGENTS.md` files. Verity Harness discovers those files,
fingerprints them, and re-delivers their content to the model when they change.

### Compaction

Compaction is a message, not a side effect. Verity Harness decides _when_; the provider
decides _how_.

- The auto-compact threshold compares an estimate of the current context against
  provider-reported usage, using the model's `autoCompactWindow` from the
  catalog.
- Verity Harness refuses to compact a conversation with unanswered tool calls — in either
  the summarized prefix or the retained tail — because that would hand the
  provider a broken history.
- Compaction is requested from the provider session itself, which uses the
  vendor's **native** compaction wherever one exists and the vendor's own
  compaction prompt where it does not. Verity Harness never substitutes a generic summary.
- The result is a `CompactionMessage` in the transcript recording the IDs of the
  messages it replaces, the provider-shaped replacement context, and before/after
  statistics. The "after" size starts as a local estimate and is rewritten as
  exact from the provider-reported usage of the first inference that follows.

`/compact` forces the same path immediately.

## 5. Providers

`@verity-harness/providers` is the only place that talks to a vendor.

### The interface

```text
BaseProvider -> .session(id, options) -> BaseSession -> .run(request) -> SessionStream
                                                     -> .compact(options)
                                                     -> .destroy()
```

Verity Harness installs this package as a normal npm runtime dependency. The package is kept in the same
workspace for development, but it is built, versioned, tagged, and published independently rather
than compiled into the Verity Harness bundle.

Providers are **stateful**: a session is created once and used for many turns, so
connection reuse, prompt caching, sticky turn state, and native compaction are
possible. `run` is exclusive, and the caller supplies the complete durable
transcript on each turn while the session retains provider-native continuation
state.

Exported provider classes: `AnthropicProvider`, `CodexProvider`, `GrokProvider`, and
`ResponsesProvider`. `AnthropicProvider` selects its Claude Agent SDK or Bedrock Messages
implementation from the credential. Each provider follows the same fixed shape: a provider, a
session, credentials, native prompts, native tool definitions, and error parsing.

### Fidelity

The package's entire purpose is that a Verity Harness request looks like the native
client's request, in this priority order: prompt-cache prefix stability, system
prompts, tool definitions, message ordering. The caller supplies prompt and tool
_content_; the package must reproduce the _envelope_ — field names and nesting,
ordering, cache-control placement, headers, framing. The native prompts and tool
definitions of each vendor are kept verbatim; they are internal and never
exported, kept so golden-trace tests can reproduce real requests and so a reader
can check what the native client actually does.

Caller history is immutable here. A provider may make an ephemeral projection
while serializing one request (dropping reasoning blocks a vendor would reject),
but it must never return a rewritten history.

### Provider keys and configuration

Canonical provider keys are `codex` (OpenAI/GPT), `claude` (Anthropic),
`grok` (xAI), and `bedrock`. These are the `type` values in configuration and the
built-in instance IDs. SDK or transport names never leak into a provider key.

Configured provider entries are turned into executor provider definitions —
`codexExecution`, `claudeExecution`, `grokExecution`,
`configuredBedrockExecution` — and Verity Harness reports which configured providers lack
local credentials. Users can declare any number
of named instances (`[providers.work_codex]`) for separate accounts; a custom
instance must state its `type`, and the section suffix becomes the provider ID.

### Model catalogs

Catalogs are hardcoded in Verity Harness: model ID, display name, thinking levels, default
thinking level, context window, and auto-compact window. The catalog a user sees
combines that curated list with configuration and local credential presence. The
daemon never
discovers or fetches models from a provider API — startup must not wait on the
network — and a provider that is disabled or unauthenticated stays in the catalog
as a disabled entry with no models and a human-readable reason.

### Retries and errors

Retry semantics belong to the provider, never the outer loop. Everything
retryable is retried inside `verity-harness-providers` and surfaced as `retrying` events; an
error that reaches the agent loop is terminal by definition and is displayed, not
replayed. Errors are parsed into a typed `SessionProviderError`
(`authentication`, `out_of_tokens`, `rate_limit`, `server_overloaded`,
`internal_server_error`, `unclassified`), and recorded real failure responses are
replayed through the real transport to keep the parsers honest.

### Usage and accounts

`SessionCacheUsage` reports `input` (always uncached), `output`, `cacheRead`,
`cacheWrite`, and `totalTokens`, normalized so each prompt token is counted once.
Quota observation is best-effort, bounded, and cached, and surfaces through
`/usage`, the `get_provider_usage` tool, `GET /v0/usage`, and the pushed
`provider.usage.updated` event. Claude and Codex measure the account on every
response; an hourly poll covers cold starts and idle accounts, and a blocked account
is read again just after its blocking window resets.

Smart providers route across multiple accounts of the same vendor automatically.
A `type = "smart"` provider with `strategy = "round_robin"` lists concrete
accounts of one kind. Each agent starts on a random compatible member, stays on
it across turns, and moves to the next member only after a typed authentication
or quota-exhaustion failure; a failure after visible output is never replayed on
another account. Members of another kind, members without the model, and
Bedrock accounts in another region are skipped. `hidden = true` is display-only:
it keeps an account out of model selection and new-subagent choices while smart
providers can still route to it, and `enabled = false` turns the account off
entirely. See [Hiding providers](configuration.md#hiding-providers) and the
[accounts and models recipe](recipe/accounts-and-models.md).

## 6. Tools

### Vendor tools versus common tools

- **Vendor tools** are the provider's own surface — native names, argument
  schemas, and model guidance — one set each for Claude, Codex, and Grok. A
  Bedrock provider picks the Claude or Codex surface based on the model ID
  prefix.
- **Common tools** belong to Verity Harness itself and are identical for every model:
  scheduling (`wait`, `wait_until`, `schedule_message`), agent-tree usage,
  provider usage, plugin tools, and user-input cancellation. They are assembled
  in exactly one place, so a model added later picks them up with no
  per-provider work.
- Collaboration tools (subagents, workflows, messaging) are selected the same
  way, in the vendor's shape.
- Optional universal tools are additive: the Gemini tools when a Gemini API key
  is configured, and image generation behind a vendor-shaped surface.

Both entry points are routed from the same place. A model's tools are never
assembled by branching on a provider key or a tool-name list elsewhere.

Different names, one implementation: Claude's `Bash` and Codex's `exec_command`
run the same sandboxed shell, and Claude's `Read`/`Write` and Codex's
`apply_patch` cross the same filesystem boundary.

### Permissions

There is one permission model for every provider. The modes are **Read only**,
**Workspace write** (the default for new sessions), **Auto**, and
**Full access**; see [permissions-and-sandbox.md](permissions-and-sandbox.md).

Every tool definition owns its Auto behavior. `shouldReviewInAutoMode` is
required; `shouldRunInFullAccessInAutoMode` is defined only for reviewed actions
that genuinely must cross the sandbox; `requiresAutoOrFullAccess` marks tools such
as MCP whose external boundary Verity Harness cannot enforce locally. Review is automatic and
never becomes a question to the user: it ends in allow or deny, it covers only the
proposed action, and it never becomes a durable command policy. A denial that was
never actually made — a timeout, an unavailable reviewer — must tell the agent the
action is _unproven_ rather than unsafe, and a turn that keeps being refused has
to stop itself.

Escalation syntax is provider-shaped but requests the same runtime behavior:
Codex `exec_command` uses `sandbox_permissions: "require_escalated"` with a
`justification`, Claude `Bash` uses `dangerouslyDisableSandbox: true`, Grok
`run_terminal_command` uses `sandbox_permissions` with a `description`. In Auto,
an allowed escalation scopes only that one tool execution to full access and
restores Auto immediately afterwards. In Read only or Workspace write, the field
cannot bypass the selected mode.

Restricted shell commands use macOS Seatbelt or Linux Bubblewrap; managed network
access, when configured, goes through per-command HTTP CONNECT and SOCKS5 proxies
that are torn down with the command. Docker-backed sessions nest the same
Bubblewrap sandbox inside the container. Full details are in
[permissions-and-sandbox.md](permissions-and-sandbox.md).

## 7. Persistence

Everything durable is one asynchronous SQLite database under `<harness home>/state/agent` by default.
`VERITY_HARNESS_HOME` moves the `.verity` root.

### Rules

One persistence layer owns every read and every mutation. No SQL — raw or
through the query builder — exists anywhere else. Reads are operations prefixed
with `query`. Every operation takes the transaction first and awaits one when it
needs it, which is a no-op inside an existing transaction, so each operation is
a complete consistency boundary that still composes. Each connection serializes
access through `asyncLock`; transaction-scoped work reuses its transaction
without reacquiring the lock. A database failure is fatal by policy: Verity Harness is
local, and continuing after one is not an option.

### What is stored

The schema holds projects, project workspaces and avatar assets, profiles and team users with their
photo assets, sessions, session events, session messages, session context messages,
session turns, queued runs, durable user inputs, durable waits, scheduled
messages, secret registrations and their environment variables,
project secret attachments, Verity Harness sync sessions and outbox, and the durable
global-event stream with its cursor state.

Secrets are stored as plaintext JSON in this database. The file is mode `0600`
and its directory `0700`, which is access control, not encryption: replaced values
may persist in SQLite pages and the WAL.

Non-database daemon state under `<harness home>/state/agent` includes runtime settings, Verity Harness credentials, and
logs. Standalone mode also stores its socket and authentication token there; team mode keeps both
absent. User configuration is separate, in `<harness home>/Verity/Config/verity-harness.toml` (macOS) or
`<harness home>/verity/config/verity-harness.toml` (Linux), with repository settings in `verity-harness.toml`.

### Migrations

Verity Harness applies an ordered list of migration functions inside one immediate
transaction, advancing `PRAGMA user_version` after each one and stamping
`PRAGMA application_id`.

- **Migrations are immutable.** Once a migration exists, its contents and version
  never change, because a released Verity Harness may already have applied it. Every
  subsequent schema change is a new file.
- **Generations reset.** A database whose `application_id` does not match the
  current Verity Harness generation is dropped and rebuilt from the initial migration, which
  therefore contains the complete current schema with no backfill path. That is
  the early-stage policy: discard the old schema rather than carry compatibility
  code forward.
- A database from a _newer_ schema version than the running Verity Harness is an error, not
  a downgrade.

## 8. Package layout

`packages/` in a pnpm TypeScript workspace. Source lives in `sources/`, with
`sources/main.ts` for an executable and `sources/index.ts` for a library.

| Package                             | What it is                                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/verity-harness`           | `@verity-harness/daemon` — the headless daemon executable and lifecycle used by every client.                                                                                   |
| `packages/verity-harness-base`      | `@verity-harness/base` — the minimal durable agent loop, provider routing, persistence, and feature hooks.                                                                      |
| `packages/verity-harness-modules`   | `@verity-harness/modules` — reusable agent tools, hooks, and product capabilities composed by Verity Harness.                                                                   |
| `packages/verity-harness-providers` | `@verity-harness/providers` — the separately published, Node-only vendor library: stateful sessions, transports, retries, error parsing, credentials, and native compaction.    |
| `packages/verity-harness-client`    | `@verity-harness/client` — the typed request and SSE client for the public Verity Harness API.                                                                                  |
| `packages/ghostty-wasm`             | `@verity-harness/ghostty-wasm` — the Ghostty terminal emulator compiled to WebAssembly, usable from Node and the browser.                                                       |
| `packages/ghostty-web`              | `@verity-harness/ghostty-web` — the client/server protocol for remoting a Ghostty-backed terminal: snapshot, VT replay, semantic-grid recovery, flow control, paged scrollback. |
| `packages/verity-harness-plugins`   | The typed API available to TypeScript plugins running inside Verity Harness, plus the development runner.                                                                       |
| `packages/verity-harness-gym`       | Private end-to-end harness that starts the real daemon with scripted inference on an emulated machine.                                                                          |
| `packages/verity-harness-gym-tests` | Private black-box scenarios that drive the daemon through its API.                                                                                                              |

Inside a package, code is organized by domain module (`git`, `fs`, `sandbox`,
`docker`, `secrets`, `session`, `server`, `persistence`, …). A module's top level
holds what a reader needs; secondary helpers go in `impl/` with entity-then-
operation names; tests live in a nearby `tests/` directory rather than beside the
source; every directory carries a `README.md`. `verity-harness-providers` is the deliberate
exception to one-function-per-file: it keeps larger files so a whole network path
stays readable in one place.

## 9. Testing

- Unit and integration tests run with Vitest next to the code they cover.
- Golden-trace tests in `verity-harness-providers` compare reconstructed requests against
  real captured vendor traffic; recorded-response tests replay real HTTP failures
  through the real transport. Both are deterministic and need no credentials.
- Live tests are named `*.live.test.ts` and gated behind an explicit opt-in environment variable.
- The **gym** (`pnpm test:gym`) starts the real daemon and drives it through its API. Only
  inference is scripted and the machine is emulated; the daemon, routes, tools, permissions, and
  persistence are real. Use it for anything spanning the API, inference, tools, processes,
  filesystem effects, interruption, or concurrency.

For a bug fix, add the smallest deterministic test that reproduces the failure at
the layer where the broken contract is observable, keep that test unchanged while
fixing production code, and only then add lower-level tests.

## 10. Where the product runs ahead of the code

Some of Verity Harness's stated direction is ahead of what ships today. Where that gap
matters in practice, it is worth naming:

- **Pi as a tool surface.** A Pi `bash` tool is sometimes described alongside the
  Codex, Claude, and Grok surfaces. The implemented vendor tool surfaces are
  Claude, Codex, and Grok; Pi is not a provider or toolset.
- **Account routing** ships as round-robin smart providers. Weights, usage-aware
  or priority routing, time windows, and a UI or API for pools do not exist yet.
- **`fork` on `BaseSession`** is part of the provider contract but is not yet
  implemented, so there is currently no supported way to branch a provider
  session — including the compact-on-a-fork flow that motivates it.
  ivates it.
