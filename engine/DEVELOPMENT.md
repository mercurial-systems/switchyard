# Developing Verity Harness

Thanks for helping improve Verity Harness. This guide contains the repository-specific setup,
testing, and release details that contributors need. For product usage and configuration, start
with the [README](README.md).

## Repository layout

This repository is a pnpm TypeScript workspace.

- `packages/verity-harness` contains the headless Verity Harness daemon and lifecycle entry points.
- `packages/verity-harness-modules` contains the daemon's tools and product features.
- `packages/verity-harness-gym` contains the end-to-end harness that starts the real daemon with
  scripted inference on an emulated machine.
- `packages/verity-harness-gym-tests` contains the black-box scenarios that drive the daemon through
  its API.
- `scripts` contains shared test setup and the Windows signing helper.

Shared TypeScript and code-quality configuration lives at the workspace root.
Root commands run the relevant package scripts.

## Setup

Install dependencies from the repository root:

```sh
pnpm install --frozen-lockfile
```

Build every package:

```sh
pnpm build
```

## Validation

Run these checks separately from the repository root:

```sh
pnpm run check
pnpm test
pnpm run build
pnpm run format:check
pnpm run lint
```

Use a check that is proportionate to the change, and run all relevant checks
before publishing.

## End-to-end gym

The gym starts the real Verity Harness daemon on a throwaway installation and drives it over its own
socket. Only inference is scripted and the machine is emulated; the daemon, routes, tools,
permissions, persistence, interruption, and concurrency are real.

Read [packages/verity-harness-gym/README.md](packages/verity-harness-gym/README.md) and
[packages/verity-harness-gym-tests/README.md](packages/verity-harness-gym-tests/README.md) before
creating or debugging a gym test. They are the source of truth for `createAgentGym`, fixtures,
scripted inference, targeted commands, and cleanup.

Run the complete suite with:

```sh
pnpm test:gym
```

For a behavior regression, first reproduce the failure in
`packages/verity-harness-gym-tests/tests`, then make the same scenario pass without weakening it.
Name scenarios for the behavior they prove, interact at the API boundary, wait for observable
state instead of sleeping, and dispose every gym instance.

## Provider reference sources

The Codex and Claude Code providers follow the behavior of the vendors' own agents. Consult a
local checkout of those sources when implementing or comparing provider-aligned behavior. Preserve
the useful model-facing semantics while adapting them to Verity Harness's simpler product model.

## Code organization

Favor one function per file when adding or reshaping source code. Keep all
user-facing strings human-readable, and translate protocol values or internal
identifiers into natural English before rendering them.
