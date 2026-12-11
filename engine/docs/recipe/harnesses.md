# Harnesses: Claude Code, Codex CLI, Antigravity, OpenCode, and ACP agents

Use this recipe when the user wants a Verity Harness to run on another vendor's whole agent rather
than on Verity Harness's own loop: Claude Code itself, Codex CLI itself, Google Antigravity, OpenCode, or
any agent with an [Agent Client Protocol](https://agentclientprotocol.com) server. Accounts and
their credentials stay in [Accounts and models](accounts-and-models.md); a harness only says who
runs the agent loop on them.

## What changes for the user

Verity Harness's own harness runs the loop with Verity Harness's prompt, tools, and compaction. The `claude_code`
harness runs Claude Code itself on a `claude` account: its own prompt, tools, settings, skills,
sub-agents, and compaction. `codex_cli` does the same for Codex on a `codex` account.
Antigravity, OpenCode, and other ACP agents sign in themselves, so each is offered as an account
of its own, named after its harness.

Either way the conversation stays a Verity Harness conversation. Verity Harness's history is the record, and the
agent's own session is kept in step with it. Verity Harness's tools (projects, sub-agents, artifacts,
messaging, and the rest) reach the agent over MCP, and Verity Harness's permission mode is mapped onto the
agent's own. Sending a message while the agent works steers it: Claude Code and Codex CLI take it
mid-turn; Antigravity, OpenCode, and other ACP agents are interrupted and continue from the new
message. Stop ends the agent's turn and the commands it was running.

| Harness       | Runs                                   | On                               | Needs on the machine                                                             |
| ------------- | -------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| `verity`      | Verity Harness's own loop              | every provider (default)         | nothing                                                                          |
| `claude_code` | Claude Code, through the Agent SDK     | `claude` providers (default all) | the person's own `claude`, signed in; none is bundled                            |
| `codex_cli`   | Codex, through `codex app-server`      | `codex` providers (default all)  | the pinned Codex 0.160.1; the single binary needs its absolute path as `command` |
| `antigravity` | Antigravity, through `antigravity-acp` | its own login                    | `agy` signed in, and the adapter installed and named by `command`                |
| `opencode`    | OpenCode, through `opencode acp`       | its own login                    | `opencode` signed in                                                             |
| any, `acp`    | any ACP agent, from its `command`      | its own login                    | that agent, installed and signed in                                              |

## Before editing

Follow [Accounts and models](accounts-and-models.md#before-editing): the file is the user
`verity-harness.toml`, read it with credentials redacted, back it up, and never print or copy credentials.

## Add harnesses

Accounts stay as they are. Add a `[harnesses.<id>]` table per harness; writing the table turns
it on, and `enabled = false` turns it off again. Built-in IDs need no `type`.

```toml
[providers.claude]                       # built-in; shows as "Current CLI"
enabled = true

[providers.claude_alex_acme]
type = "claude"
name = "alex acme"
oauth_token = "<from claude setup-token>"

[providers.codex]                        # built-in; shows as "Current CLI"
enabled = true

[harnesses.claude_code]                  # Claude Code on these accounts
providers = ["claude", "claude_alex_acme"]   # default: every type = "claude" provider

[harnesses.codex_cli]                    # Codex CLI on every codex account
# command = "/absolute/path/to/codex"    # an official Codex by absolute path; the single binary
# args = ["app-server"]                  # does not embed Codex, so it needs this

[harnesses.antigravity]                  # shows as "Antigravity"

[harnesses.opencode]                     # shows as "OpenCode"

[harnesses.goose]                        # any ACP agent
type = "acp"
name = "Goose"
command = "goose"
args = ["acp"]
env = { GOOSE_PROVIDER = "openai" }
```

`[harnesses.verity]` exists by default. Give it `providers = [...]` to keep Verity Harness's own loop to
those accounts, or `enabled = false` to leave only foreign agents.

Claude Code uses the account's `oauth_token`, `api_key`, `auth_token`, or `config_dir`, or the
machine's Claude Code login for the built-in `claude`. Codex CLI uses the account's `api_key`, or
the login in the folder holding its `auth_file` (which must be named `auth.json`), or in
`~/.codex` for the built-in `codex`.

Codex never runs on the person's own Codex setup. Each account's Codex runs with a `CODEX_HOME` of
the engine's own (`<state>/agent/foreign-agents/codex_cli/<account>/codex-home`, mode 0700),
rewritten at every start: no MCP servers, plugins, apps, browser or computer use, hooks, image or
voice features, update check or message history. Its `auth.json` is a link to the person's own
login, which the engine never reads or copies; Codex reads it and writes refreshed tokens through
the link. Codex's thread records stay in that home. A ChatGPT sign-in runs only through Codex, so a
`codex` account without an `api_key` offers only `codex-cli/*` models, never Verity Harness's own
`openai/*` ones. Antigravity and OpenCode use their own logins; set `api_key`
on their harness to use a key instead. A generic `acp` agent gets credentials only through `env`
or its own login.

Then [reload the daemon](../configuration.md#applying-configuration-changes).

## Models

Each agent decides which models exist. Each time the daemon starts, it starts every enabled
harness once per account in the background, opens an empty session without prompting it, reads
the models and efforts the agent offers, and keeps the answer. Model IDs are
`<harness type>/<the agent's own model value>`, such as `claude-code/opus`,
`codex-cli/gpt-6.1-sol`, `opencode/openai/gpt-5.5`, or `acp/goose/<model>` for a generic agent.

The picker lists each account's models from every harness on it: Verity Harness's models and, beside them,
`Claude Code · Opus` and the rest. Until an agent has answered once, Claude Code, Codex CLI, and
Antigravity offer a short built-in list; OpenCode and generic ACP agents offer nothing. If an
agent never answers, the daemon log says why, usually a missing login or command.

The harness picks, hides, and orders from what its agent offers:

```toml
[harnesses.claude_code]
include_models = ["claude-code/opus", "claude-code/sonnet"]   # only these, in this order
exclude_models = ["claude-code/haiku"]
```

IDs the agent does not offer are ignored, and `exclude_models` wins. An account's own
`include_models` and `exclude_models` still apply to every model on it, so list Claude Code models
there too when the account already filters. Smart pools never rotate foreign agents: a Claude Code
or Codex conversation stays on the account that started it. Switching a conversation between
Verity Harness's loop and a foreign agent starts a fresh context with a handoff.

## Sub-agents

Any Verity Harness creates sub-agents with `create_agent` and subtasks with `create_subtask`, on any
harness its own harness reaches. Both take `harness`, `provider`, `model`, and `effort`; an
omitted `harness` or `provider` is the creator's own when that serves the model, or the only one
that does. Their descriptions list the models the agent can start agents on, one line per model
with its harness, accounts, and efforts, as they were when the conversation began; they never
change, so the prompt cache holds. When the list changes, the agent gets a hidden system notice
with the lines removed and added. `agent_options` lists the current models, and
`agent_options({ usage: true })` adds each account's quota: the daemon's latest reading for
Claude, Codex, and Grok accounts, and what Antigravity reports for its own.

By default Verity Harness's own loop reaches only foreign harnesses whose models it cannot run itself,
which today is `antigravity`; Claude Code, Codex CLI, and OpenCode run models Verity Harness already runs.
A foreign harness reaches every other foreign harness but not Verity Harness's loop. Each harness always
reaches itself. `subagent_harnesses` replaces the default for one harness:

```toml
[harnesses.verity]
subagent_harnesses = ["antigravity", "claude_code"]   # Verity Harness may also start Claude Code agents

[harnesses.antigravity]
subagent_harnesses = []                               # Antigravity agents start only Antigravity
```

A sub-agent on a foreign harness is an ordinary Verity Harness with its own foreign session. The
foreign agent's own sub-agents (Claude Code's Task tool, Codex's agents) stay inside it; Verity Harness
shows each as one tool call.

## Antigravity from Verity Harness

To let a Verity Harness start Antigravity sessions on the user's Google account:

1. On the machine, install Antigravity's `agy`, Bun, and the `antigravity-acp` adapter, and name
   the adapter as the harness's `command` (nothing is fetched with `npx`). Have the user run `agy`
   once and sign in; Verity Harness never handles the Google login.
2. Add `[harnesses.antigravity]` and [reload the daemon](../configuration.md#applying-configuration-changes).
   The `Antigravity` account appears in the picker with its models, such as
   `antigravity/gemini-3.8-flash`.
3. From any Verity Harness session, ask for an Antigravity sub-agent or subtask. The agent calls
   Antigravity models in `create_agent`'s description (`agent_options({ usage: true })` adds
   the quota left in each window, from `agy -p /usage`, read at most every five minutes), and
   starts it with
   `model = "antigravity/gemini-3.8-flash"`.

The quota is shown to agents only; the app's usage panel does not show Antigravity yet.

## Generic ACP agents

A generic agent gets Verity Harness's tools only if it accepts HTTP MCP servers over ACP. Its model
selector must be an ACP session config option of category `model`. Verity Harness's permission mode
answers the agent's permission requests (Read only refuses them); everything the agent does
without asking follows its own settings, so set those to match what the user expects.

## Check

1. In a temporary project (see [Testing a deployed node](README.md#testing-a-deployed-node)),
   start a session on the new harness's model and confirm its models appear in the picker.
2. Ask it to create a file with its own tools and then call a Verity Harness tool, such as listing
   projects. Confirm both happen.
3. Send a second message while it runs a long command and confirm it steers.
4. From a Verity Harness session, ask it to call `agent_options` and confirm the new harness's models are listed
   when Verity Harness reaches it, then to create a sub-agent on it.
