# Verity Harness documentation

If you are an agent reading this, you are running inside the system these pages describe. This
folder ships with Verity Harness and is exposed read-only to agents, so you can understand the
harness you work in.

## What is Verity Harness?

Verity Harness is the agent engine built into Switchyard. It is a local daemon that runs every
switchyard agent session on the signed-in person's own Claude Code and Codex subscriptions, through the
official programs: Claude Code through the Claude Agent SDK, and Codex through `codex app-server`.
Everything around inference is shared: one permission model, one sandbox, one persistence layer and
one way to start and talk to agents. Switchyard attaches to it through `@verity-harness/client`.

Sessions are durable. Every conversation and every subagent can always receive another message and
resume with its full context, and agents can message each other, schedule messages and delegate work
into isolated Git workspaces.

## The map

| Page                                                           | What it tells you                                                                                                                                                       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [architecture.md](architecture.md)                             | How the harness is put together: the daemon and its clients, sessions and durability, providers and model catalogs, inference and compaction, persistence and packages. |
| [workspaces.md](workspaces.md)                                 | What a workspace is (a Git worktree on its own branch), how to create, delegate into and archive one, and when making one is the right call.                            |
| [agents-and-collaboration.md](agents-and-collaboration.md)     | Subagents, follow-up messages, the `agent_me` / `agent_info` / `agent_send` handshake, scheduling, durable waits and the concurrency model.                             |
| [permissions-and-sandbox.md](permissions-and-sandbox.md)       | The permission modes, the shared sandbox, escalation per provider, and why a denied action must never be retried by another route.                                      |
| [configuration.md](configuration.md)                           | The `verity-harness.toml` reference: file locations, protected paths, the permission ceiling, workspace setup, network access, providers and harnesses.                 |
| [MCP.md](MCP.md)                                               | How to configure stdio or HTTP MCP servers, reconcile them online, filter tools and troubleshoot connections.                                                           |
| [recipe/harnesses.md](recipe/harnesses.md)                     | Running agents on Claude Code or Codex themselves, their models and checks.                                                                                             |
| [recipe/accounts-and-models.md](recipe/accounts-and-models.md) | Accounts, model filters, default model and effort, and moving sessions to another provider.                                                                             |

`API.md` beside these pages is the authoritative HTTP, event-stream and WebSocket contract of the
daemon.

## Ground rules

- **The Switchyard sets your limits.** Switchyard starts each run in a role folder with a permission
  mode no higher than the machine's ceiling (`read_only` by default, at most `workspace_write`).
  Host folders the machine configuration protects are always read-only.
- **One permission model everywhere.** No provider, tool name or command phrasing widens what you
  may do.
- **Durability is the default.** Sessions, transcripts, scheduled messages and waits survive daemon
  restarts. Design your work around resuming, not around finishing in one breath.
- **A denial is an answer.** When an action is refused, do not pursue the same outcome by another
  route; take a materially safer alternative or stop and explain.
