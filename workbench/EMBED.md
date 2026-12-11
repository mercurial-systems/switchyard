# Hosting the Workbench in Switchyard

The Workbench is a static renderer bundle, `packages/workbench-embed/dist-embed/`. The Switchyard owns
the Electron main process, the engine process and the engine's bearer token. It hosts the bundle
in a view of its own and gives it two doors, and only these two:

1. **The preload API**, `window.verityHarnessHost`, for the few things only the Switchyard can do.
2. **A same-origin custom scheme**, `workbench://app/`, which serves the bundle and forwards
   `/v0/*` to the engine. The renderer never sees the engine token.

A working reference host is in `embed-host/`. `test-host.cjs` is a plain Electron main and
`preload.cjs` is the preload. Run `embed-host/render-check.sh <electron-binary> <outDir>` to start
both against a scripted stand-in engine.

## Build

```sh
cd workbench
pnpm install                 # the engine client comes from ../engine (file:); re-run after the
                             # engine rebuilds packages/verity-harness-client/dist
pnpm build:embed             # → packages/workbench-embed/dist-embed/ (index.html, assets/, CREDITS.md)
pnpm typecheck && pnpm test && pnpm lint
pnpm census                  # exit 1 if happy/slopus/cluster-fluster appear outside CREDITS.md
```

Copy `dist-embed/` into the Switchyard app as it is, for example as `switchyard/dist-workbench/`. All
URLs in the bundle are relative, so any origin works. `CREDITS.md` is part of the bundle and must
ship with it.

## The preload API: `window.verityHarnessHost`

Expose it with `contextBridge.exposeInMainWorld("verityHarnessHost", …)`. The type is
`packages/workbench-embed/sources/embed/host.ts`.

```ts
interface VerityHarnessHostApi {
    readonly version: 1;
    readonly currentUser: { readonly id: string; readonly name: string }; // shown in the sidebar footer
    readonly theme: "dark";                                               // the Switchyard is dark only
    openAgent(sessionId: string): void;   // show the Agent profile of the Switchyard agent that owns
                                          // this session (engine agent id); the Switchyard maps it
                                          // through its run record
    notify(event: {
        kind: "finished" | "question";    // a turn ended / a session is now waiting on a person
        sessionId: string;                // engine agent id
        title?: string;
    }): void;
}
```

- `notify("question")` fires once each time a session's activity turns to `awaitingInput`. That
  covers a question and also an approval the engine is waiting on.
- `notify("finished")` fires when a top-level session finishes a turn while the page is
  connected.
- Treat every argument as untrusted. It comes from the page, so check the type and the length.
  The reference preload coerces both to strings.
- If the API is missing, for example when the page is opened in a plain browser, the renderer
  uses a stand-in that only logs.

## The scheme: `workbench://app/`

Register the scheme before `app.whenReady()`:

```js
protocol.registerSchemesAsPrivileged([{
    scheme: "workbench",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);
```

Then call `session.fromPartition("persist:workbench").protocol.handle("workbench", handler)`.
The host part is `app`. The handler routes on the path:

| Path | Who answers | Notes |
|---|---|---|
| `/v0/*` | the engine | Forward the method, path, query, headers and body to the engine's Unix socket. Replace `Authorization` with `Bearer <engine token>`; the renderer sends a placeholder, `verity-local-capability`. Stream the response back unbuffered: `GET /v0/events/stream` is SSE and stays open. Return status codes and the JSON error bodies as the engine sent them. |
| `/host/*` | the Switchyard | Optional host services, all JSON. Anything not implemented returns `404 {"error": "…"}`, and the UI shows that text where the action was. See the next table. |
| anything else | the bundle | Static files from `dist-embed/`. Refuse `..`, and send `index.html` for `/`. |

The engine routes the renderer uses are the typed client's `/v0` API (the engine's
`dist/docs/API.md`). They include health, bootstrap, the events stream, agents, send, abort,
answer, models, providers, usage, projects, workspaces and files.

**Host services** (`/host/*`): none of them are required for v1.

| Route | Used for |
|---|---|
| `POST /host/attachment {workspaceId, name, content}` → `{path}` | a file pasted or dropped into the composer, written into the session's workspace |
| `POST /host/attachment-source-reachable {workspaceId, sourcePath}` → `{reachable}` | never called; dropped files always travel by value |
| `GET /host/workspace-file-bytes?workspaceId&path` → bytes metadata | showing an image or video from the workspace |
| `GET /host/workspace-file-media?workspaceId&path&hash` → the bytes | ditto |
| `GET /host/open-in-targets`, `POST /host/open-in {workspaceId, target}` | the "Open in" menu (Finder, editors) |
| `GET /host/html-preview` | not used in v1, because no HTML preview renderer is passed |
| `GET /host/cast` → `{sessions: {<engineAgentId>: {name, title?, frames: {open, blink, talk}}}}` | the Switchyard agent behind a session: its transcript, working line, tab and composer use the agent's name and animated mascot (`CastMascot`; frame URLs are host paths such as `/host/cast/f/…`). Re-read every 15 s. Without it, sessions keep the generic agent identity. |

**View settings for the host.** These are what `test-host.cjs` uses:

- `webPreferences`: `partition: "persist:workbench"`, the preload above,
  `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` and `webSecurity: true`.
- No `webviewTag`. The bundle has no browser panel, terminals or artifact frames.
- `setWindowOpenHandler`: open `https:` links with `shell.openExternal` and deny everything
  else. The renderer opens every web link with `window.open`.
- `will-navigate`: allow only `workbench://app/`.
- Deny every permission request.

**The page's CSP** is in `index.html`:

```
default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:;
font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'
```

The page can reach only its own origin.

## Deep links

The host chooses the view through the URL fragment. It can load the URL, or change
`location.hash` on a page that is already loaded; the renderer listens for `hashchange`.

| Fragment | Shows |
|---|---|
| `#/sessions` (default) | the full Workbench: the Folders sidebar with every session, the open session, and Settings |
| `#/session/<engineAgentId>` | that one session, with the sidebar folded away and a bar on top with "All sessions" and "Agent profile" (calls `openAgent`). Use it inside the Switchyard Agent profile or Task drawer. |
| `#/settings` | Settings: General, Providers, Usage |

`<engineAgentId>` is the engine agent id, which the Switchyard records as the run's `sessionId`.
Encode it with `encodeURIComponent`. The link takes effect once the engine has answered; until
then the page shows "Connecting to Harness…".

## What is in the bundle, and what is not

- **Kept:** the session list (Folders), the transcript with tool calls, diffs, Markdown, math
  and diagrams, questions and approvals (`request_user_input` and the permission prompts), the
  composer with steer and stop, the model, effort and access pickers, the usage panel,
  Settings (General, Providers, Usage), and the command palette.
- **Access modes:** `read_only` and `workspace_write` only. The default is `read_only`, the
  engine's ceiling.
- **Removed:** terminals, voice (GPT-Live), the phone and mobile pairing, Grok onboarding, bots
  and the coordinator, tasks, worktrees and adding projects (the Switchyard chooses folders), the
  browser panel, the document editor, Surfaces, Spaces, artifacts and live pages, cloud sign-in
  and teams, onboarding slides, the legacy CLI bridge, analytics (PostHog), auto-update, the
  hosted (Nightly) renderer, device bridges, keep-awake, and the profiler and debug tools.
- **Still in the source, but not reachable:** the state package still has stores for engine
  features the UI no longer offers (spaces, surfaces, artifacts, cloud, teams, mobile
  integration, voice settings). The strings of those stores are in the bundle, and the engine
  still has their modules, switched off by force.
