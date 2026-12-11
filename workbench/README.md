# Verity Workbench

The session UI of Verity Harness, built as a static renderer bundle that Switchyard hosts in
its **Harness** space. It shows and drives the engine's sessions: the session list, the
transcript with tool calls and diffs, questions and approvals, the Claude Code / Codex model
picker, steer and stop, usage, and the settings those need.

- How the Switchyard hosts it (preload API, `workbench://` scheme, deep links, build): [EMBED.md](EMBED.md)
- Notices: [CREDITS.md](CREDITS.md)

Build the engine first (`../engine`, at least `pnpm --filter @verity-harness/client build`): the
Workbench takes `@verity-harness/client` from it as a `file:` dependency. Then:

```sh
pnpm install
pnpm build:embed        # → packages/workbench-embed/dist-embed/
pnpm typecheck && pnpm test && pnpm lint
pnpm census             # brand and removed-feature census of the bundle
```

Packages: `workbench-state` (framework-free stores over the engine client),
`workbench-ui` (props-only React components and the theme), `workbench-app` (routing and
glue), `workbench-embed` (the hosted entry and its adapters).
