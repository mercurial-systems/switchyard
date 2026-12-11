# Switchyard

Makes a session a Switchyard agent's session. The Switchyard sets a binding once, when it creates
the agent (`POST /v0/agents` with `switchyard`); it is stored in the agent's configuration under
`modules.switchyard`, inherited by the agent's sub-agents and subtasks, and nothing the model does can
change it.

```json
{
    "agentId": "maya-chen",
    "home": "/Users/me/Switchyard",
    "stateDir": "/Users/me/Switchyard/state",
    "instructions": "You are Maya Chen, ...",
    "tools": {
        "readOnly": ["Read", "Grep", "Bash", "..."],
        "workspaceWrite": ["...", "Edit", "Write"]
    },
    "writableRoots": ["/Users/me/Switchyard/departments/product/workspace"]
}
```

- `agentId` — the roster id the CLI runs as (`SWITCHYARD_AGENT_ID`); `founder` and `system` are refused (a run never
  works as the founder; the Switchyard does not bind a run to its roster's founder id).
- `home` — the Switchyard folder (`SWITCHYARD_HOME`); the CLI is `<home>/bin/switchyard`.
- `stateDir` — the record's folder (`SWITCHYARD_STATE_DIR`), `<home>/state` when omitted.
- `instructions` — the agent's identity and standing instructions, added to the system prompt
  after the engine's own (and, for Codex, replayed into its first prompt).
- `tools` — the engine tools the session is offered, by the mode a message runs in (`read_only`
  takes `readOnly`, anything else `workspaceWrite`). `switchyard` is always offered. The list is
  applied to the final tool surface, after every module has contributed, so sub-agent, MCP, web,
  terminal, skill and project tools are left out unless named. Without `tools` a bound session
  gets `switchyard` and `request_user_input` only. A bound session is also offered none of the
  person's own skills (`~/.agents/skills`, configured global folders), as instructions, tools or
  slash commands; skills in the agent's own folder remain.
- `writableRoots` — folders the session may write besides its own, in `workspace_write` only:
  added to the engine's file tools and shell (`allowedWritePaths`) and to Codex's sandbox
  (`writableRoots`, through `_meta["verity/writableRoots"]` on the ACP session). Protected paths
  win: a root inside or around a `protected_paths` or `protected_read_paths` entry is dropped
  whole, since Codex's sandbox cannot carve a denied folder out of a root.

A bound session gets one tool, `switchyard`, taking `{ "args": string[] }`. It runs `<home>/bin/switchyard`
in the daemon, outside every sandbox (the record is a file no agent shell may write), with the
engine's environment allowlist plus the three `SWITCHYARD_*` variables from the binding, the Switchyard
folder as working directory, a 30 s limit (SIGKILL) and 64 KiB of each stream shown to the model
(256 KiB read at most). Before it runs anything it refuses `--as` in any form and any first
argument that is not a Switchyard command; `goal`, `task`, `decision` and `run` also need a known
second word. Every Switchyard command is read-only or record-keeping; the Switchyard rules decide what
this agent may record. A call cut off by a restart is reported as failed, never run twice.

The tool needs no MCP server, so it works in `read_only` and `workspace_write`, on the engine's
own loop (Claude) and through the tool bridge (Codex, as `mcp__verity__switchyard`). `node` must be on
the daemon's `PATH` for the CLI's wrapper.
