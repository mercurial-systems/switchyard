# Verity Harness gym scenarios

This package holds the end-to-end scenarios for the Verity Harness daemon. Every scenario starts the
real daemon through `createAgentGym` from [`@verity-harness/gym`](../verity-harness-gym/README.md)
and drives it over the daemon's own socket with `@verity-harness/client`. Only model inference
is scripted and the machine is emulated; the daemon, routes, agent loop, tools, permissions,
persistence and event journal are the product.

Read the `@verity-harness/gym` README for the harness API: `createAgentGym` options, scripting
the model, fixtures, waiting for state, and disposal.

## Layout

```text
packages/verity-harness-gym-tests/
├── runGym.ts                   Runs every scenario, isolating timing-sensitive files
├── scripts/runVerityApiSuite.ts Runs the exhaustive Verity Harness API gate
└── tests/                      One behavior per file, named after the behavior
```

Files named `verity_api_*` cover the Verity Harness API contract in
[`packages/verity-harness/API.md`](../verity-harness/API.md). The `verity_api_chaos_*` files replay
deterministic chaos seeds; each seed runs in its own process.

## Running scenarios

The daemon consumes two built packages, so build them first:

```sh
pnpm --filter @verity-harness/modules build
pnpm --filter @verity-harness/compute build
```

Run one file while developing:

```sh
pnpm --filter @verity-harness/gym-tests exec vitest run tests/verity_api_subtasks.test.ts
```

Run one chaos seed:

```sh
API_CHAOS_SEED=S007 pnpm --filter @verity-harness/gym-tests exec vitest run tests/verity_api_chaos_sync.test.ts
```

`cli_reload_reports_its_phases_and_releases_a_waiting_read.test.ts` runs the real CLI and daemon
as separate processes in a throwaway Verity Harness home, with inference served over the daemon's gym HTTP
seam. It uses `VERITY_HARNESS_RELOAD_GYM_BINARY` when set, else the binary from
`pnpm --filter @verity-harness/daemon build:bun` when present, else the built CLI under Node.

Run every scenario with `pnpm test:gym`. The exhaustive API gate, `pnpm test:gym:api`, also
verifies the minimum scenario count and every chaos seed; it takes a long time and runs only when a
human asks for it or a release or API-contract milestone closes.

## Writing a scenario

- Name the file after the behavior it proves, for example
  `verity_api_tasks_follow_per_user_order.test.ts`.
- Register each gym for disposal immediately after creating it.
- Wait for observable state instead of sleeping.
- Assert on API responses, events, files and inference requests rather than daemon internals.
- When fixing a bug, reproduce it here first, then make the same scenario pass unchanged.
