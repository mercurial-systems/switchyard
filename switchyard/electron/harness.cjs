// Verity Harness inside the Switchyard. Main-process host for:
// - the engine: core/harness.mjs supervises one daemon in <userData>/harness (never the upstream install's home), restarts it with backoff
//   and stops it when the app quits;
// - the Workbench: its bundle (dist-workbench/) is served at verity-harness://app/, and /v0/* is forwarded to the engine
//   socket by core/harness.mjs workbenchCall (route list, token added here, answers recorded as harness.approval);
// - one WebContentsView over the Switchyard window that the renderer places (Harness space, Agent profile panel);
// - harness runs (core/harness.mjs startHarnessRun) for main.cjs's launch().
// main.cjs requires this file before app.whenReady(), because the scheme must be registered before ready.
const { app, protocol, session, WebContentsView, ipcMain, shell, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { Readable } = require("node:stream");

const SCHEME = "verity-harness";
const ORIGIN = `${SCHEME}://app`;
const PARTITION = "persist:verity-harness";
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const TYPES = { ".webp": "image/webp", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm", ".json": "application/json", ".md": "text/markdown; charset=utf-8" };
const HASH = /^#\/(sessions|settings|session\/[A-Za-z0-9_-]{1,128})$/;
const HOP = new Set(["connection", "keep-alive", "transfer-encoding"]);
const inside = (root, p) => { const rel = path.relative(root, p); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };

/**
 * create({ core, LOC, HOME, SMOKE, SMOKE_WRITES, send, extra }) -> { boot, reboot, engineConfig, status, providers, startRun, planPause, shutdown }.
 * extra() gives the founder's own model sources as engine config ({ extraToml, extraEnv }, electron/models.cjs).
 * core: main's loader (resolves { store, runtime, harness }); send(channel, payload) pushes to the Switchyard windows.
 */
function create({ core, LOC, HOME, homes = () => [HOME], SMOKE, SMOKE_WRITES, send, extra = null }) {
  const userData = app.getPath("userData");
  const home = path.resolve(process.env.SWITCHYARD_HARNESS_HOME || path.join(userData, "harness"));
  const settingsFile = path.join(userData, "harness.json");
  const DIST = path.resolve(process.env.SWITCHYARD_WORKBENCH_DIST || path.join(__dirname, "..", "dist-workbench"));
  // The Switchyard renderer's own build: the cast's mascot frames are served from it to the Workbench (/host/cast/f/*).
  const APP_DIST = path.join(__dirname, "..", "dist");
  // Every agent's name and mascot frames (paths inside APP_DIST), pushed by the Switchyard renderer (switchyard:harness:cast).
  let castAgents = {};
  let engine = null, sup = null, own = false, bins = { engine: null, codex: null, file: settingsFile };
  let state = { state: "off", error: null, since: Date.now() };
  const setState = (s) => { state = { ...s, since: s.since ?? Date.now() }; console.log(`harness: ${state.state}${state.error ? ` (${state.error})` : ""}`); send("switchyard:harness:state", status()); if (state.state !== "ready") hide(); };
  const status = () => ({ ...state, home, engine: bins.engine, codex: bins.codex, settingsFile, workbench: fs.existsSync(path.join(DIST, "index.html")) ? DIST : null });

  // Agents may not write any startup's record, roster, app or CLI (every startup this app runs shares the one engine).
  const protects = (harness) => [...new Set(homes().flatMap((h) => harness.protectedPathsFor({ home: h, stateDir: LOC.stateDir })))];
  let protectedAtBoot = [];
  // ---------------------------------------------------------------- engine
  async function boot() {
    const { harness, store } = await core();
    bins = harness.resolveHarnessBins({ file: settingsFile, bundled: app.isPackaged ? path.join(process.resourcesPath, "harness") : null });
    if (!bins.engine) { setState({ state: "missing", error: `no Verity Harness engine: set SWITCHYARD_HARNESS_BIN or "engine" in ${settingsFile}` }); return; }
    // Agents may not write the record, the roster, the app or its CLI from a shell (core names the folders; the machine
    // config adds the shared code root).
    const protectedPaths = protects(harness); protectedAtBoot = protectedPaths;
    // The ceiling is always workspace_write: autonomous runs are sandboxed workspace_write with network and read grants
    // carried in their switchyard binding, so nothing the Switchyard starts needs full_access, and a higher ceiling would let a
    // shell start an unsandboxed engine session. 
    const maxPermissionMode = "workspace_write";
    // Smoke on a scratch state only: SWITCHYARD_SMOKE_READ_FENCE (absolute paths, ":"-separated) adds decoy folders to the
    // read fence for a fence test; it can only add to READ_FENCE, never remove from it.
    const extraFence = SMOKE_WRITES ? String(process.env.SWITCHYARD_SMOKE_READ_FENCE || "").split(":").filter((p) => path.isAbsolute(p)) : [];
    // The model sources the founder turned on in Models (their own agent programs and keys), as engine config.
    let more = {}; try { more = (await extra?.()) ?? {}; } catch (e) { console.error("harness: model sources not applied:", e.message); }
    try { engine = harness.createEngine({ home, switchyardHome: HOME, bins, protectedPaths, maxPermissionMode, ...(more.extraToml ? { extraToml: more.extraToml, extraEnv: more.extraEnv ?? {} } : {}), ...(extraFence.length ? { readFence: [...harness.READ_FENCE, ...extraFence] } : {}) }); }
    catch (e) { setState({ state: "down", error: e.message }); return; }
    if (SMOKE && process.env.SWITCHYARD_SMOKE_HARNESS !== "1") { // a smoke run uses an engine that is already up, never starts one
      setState((await engine.healthy()) ? { state: "ready", attached: true } : { state: "off", error: "smoke run: no engine is running in this profile's harness home" });
      return;
    }
    own = true;
    sup = harness.supervise(engine, { onState: setState });
  }
  async function shutdown() {
    sup?.stop(); sup = null;
    if (own && engine) { console.log("harness: stopping the engine"); await engine.stop().catch((e) => console.error("harness stop:", e.message)); }
  }
  /** Stop the engine and start it again with the current config (Models → Apply). Only the app's own engine. */
  async function reboot() {
    if (!own || !engine) throw new Error("the engine is not running from this window");
    sup?.stop(); sup = null; setState({ state: "starting" });
    await engine.stop().catch((e) => console.error("harness stop:", e.message));
    own = false; engine = null;
    await boot();
  }
  /** The engine's own view of its accounts (GET /v0/config), or null while it is not up. */
  async function engineConfig() {
    if (!engine || state.state !== "ready") return null;
    try { const r = await engine.api.request("GET", "/v0/config", undefined, { timeoutMs: 5000 }); return r.status === 200 ? r.body?.config ?? null : null; } catch { return null; }
  }
  const ready = () => { if (!engine || state.state !== "ready") throw new Error(`The Harness engine is not running${state.error ? `: ${state.error}` : ` (${state.state})`}`); return engine; };

  /** Claude and Codex sign-ins on this computer (existence only, from the engine's provider scan) and their plan windows
   * (Claude's from every response; Codex's from its account/rateLimits/updated). */
  async function providers() {
    const e = ready();
    const { harness } = await core();
    const scan = await e.api.request("POST", "/v0/providers/scan", {});
    let usage = null; try { usage = (await e.api.request("GET", "/v0/usage")).body; } catch { /* windows are optional */ }
    return ["claude", "codex"].map((id) => {
      const p = (scan.body?.providers ?? []).find((x) => x.providerId === id) ?? null;
      return { providerId: id, credentials: p?.credentials ?? "unknown", enabled: Boolean(p?.enabled), ...harness.planWindows(usage, id) };
    });
  }
  /** The reason the auto-queue waits for this provider (its 5-hour window, else its weekly one, at 80% or more), or null. */
  async function planPause(providerId) {
    if (!engine || state.state !== "ready") return null;
    try { const { harness } = await core(); return harness.planPaused((await engine.api.request("GET", "/v0/usage", undefined, { timeoutMs: 4000 })).body, providerId); } catch { return null; }
  }
  async function startRun(opts) { const { harness } = await core(); return harness.startHarnessRun({ ...LOC, engine: ready(), ...opts }); }

  // ---------------------------------------------------------------- the Workbench page and its door to the engine
  async function handle(request) {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/v0/")) {
      if (!engine || state.state !== "ready") return Response.json({ error: "The Harness engine is not running.", code: "unavailable" }, { status: 503 });
      const { harness } = await core();
      const body = ["GET", "HEAD"].includes(request.method) ? undefined : Buffer.from(await request.arrayBuffer());
      const r = await harness.workbenchCall({ engine, loc: LOC, canWrite: !SMOKE || SMOKE_WRITES, method: request.method, pathname: url.pathname, search: url.search, headers: Object.fromEntries(request.headers.entries()), body });
      const headers = new Headers();
      for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k)) headers.set(k, v);
      const empty = r.status === 204 || r.status === 304 || request.method === "HEAD";
      if (empty) r.stream?.resume();
      return new Response(empty ? null : r.stream ? Readable.toWeb(r.stream) : r.body, { status: r.status, headers });
    }
    // The cast: which switchyard agent owns each engine session (the run record), with its name and mascot frames, so the
    // Workbench's transcript shows the same character the Switchyard does. Personal sessions are not listed.
    if (url.pathname === "/host/cast" && request.method === "GET") {
      const sessions = {};
      try {
        for (const r of (await core()).store.load(LOC).runs) {
          const a = r.sessionId && castAgents[r.agentId];
          if (a) sessions[r.sessionId] = { name: a.name, title: a.title, frames: Object.fromEntries(Object.entries(a.frames).map(([k, f]) => [k, `/host/cast/s/${encodeURIComponent(r.agentId)}/${k}.${f.ext}?v=${a.v}`])) };
        }
      } catch (e) { return Response.json({ error: e.message }, { status: 500 }); }
      return Response.json({ sessions });
    }
    // A character's still frame: the picture the renderer drew for this agent (checked when it arrived, below).
    if (url.pathname.startsWith("/host/cast/s/") && request.method === "GET") {
      const m = /^\/host\/cast\/s\/([^/]+)\/(open|blink|talk)\.(svg|png)$/.exec(url.pathname); const f = m && castAgents[decodeURIComponent(m[1])]?.frames[m[2]];
      if (!f) return new Response(null, { status: 404 });
      return new Response(f.body, { headers: { "content-type": f.type, "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff", "cache-control": "max-age=86400" } });
    }
    if (url.pathname.startsWith("/host/cast/f/") && request.method === "GET") {
      const file = path.resolve(APP_DIST, `.${decodeURIComponent(url.pathname.slice("/host/cast/f".length))}`);
      if (!inside(APP_DIST, file) || path.extname(file) !== ".webp") return new Response(null, { status: 400 });
      try { return new Response(fs.readFileSync(file), { headers: { "content-type": "image/webp", "cache-control": "max-age=31536000, immutable" } }); }
      catch { return new Response(null, { status: 404 }); }
    }
    if (url.pathname.startsWith("/host/")) return Response.json({ error: "The Switchyard does not offer this here yet." }, { status: 404 });
    const file = path.resolve(DIST, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
    if (!inside(DIST, file)) return new Response(null, { status: 400 });
    try { return new Response(fs.readFileSync(file), { headers: { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" } }); }
    catch { return new Response(null, { status: 404 }); }
  }

  let view = null;   // { v: WebContentsView, win, hash }
  // The Workbench page's current user is the founder of this company (the roster's ceo.id; "founder" before setup).
  const founderId = () => { try { const id = JSON.parse(fs.readFileSync(path.join(HOME, "org", "roster.json"), "utf8")).ceo?.id; return typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ? id : "founder"; } catch { return "founder"; } };
  function ensureView(win) {
    if (view && view.win === win && !view.v.webContents.isDestroyed()) return view;
    const v = new WebContentsView({ webPreferences: { partition: PARTITION, preload: path.join(__dirname, "harness-preload.cjs"), additionalArguments: [`--switchyard-founder=${founderId()}`], contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false } });
    v.setBackgroundColor("#05070a"); v.setVisible(false);
    win.contentView.addChildView(v);
    const wc = v.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) void shell.openExternal(url); return { action: "deny" }; });
    const pin = (e, url) => { if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault(); };
    wc.on("will-navigate", pin); wc.on("will-redirect", pin);
    wc.on("render-process-gone", () => { if (view?.v === v) view.hash = null; });
    win.once("closed", () => { if (view?.v === v) view = null; });
    view = { v, win, hash: null };
    return view;
  }
  function show(win, b, hash) {
    if (!engine || state.state !== "ready" || !HASH.test(hash)) return hide();
    const vw = ensureView(win); const z = win.webContents.getZoomFactor() || 1;
    vw.v.setBounds({ x: Math.round(b.x * z), y: Math.round(b.y * z), width: Math.round(b.width * z), height: Math.round(b.height * z) });
    if (vw.hash == null) void vw.v.webContents.loadURL(`${ORIGIN}/index.html${hash}`);
    else if (vw.hash !== hash) void vw.v.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => {});
    vw.hash = hash;
    // Match the app's own scale (theme.css: html { zoom: .78 } from 1024 CSS px wide): without it the embedded session
    // renders at 100% inside a 78% app and its text and controls look oversized next to everything around it.
    const appScale = win.getContentBounds().width / z >= 1024 ? 0.78 : 1;
    if (Math.abs(vw.v.webContents.getZoomFactor() - appScale * z) > 0.001) vw.v.webContents.setZoomFactor(appScale * z);
    if (!vw.zoomHook) { vw.zoomHook = true; vw.v.webContents.on("did-finish-load", () => vw.v.webContents.setZoomFactor(vw.scale ?? 1)); }
    vw.scale = appScale * z;
    vw.v.setVisible(true);
  }
  function hide() { view?.v.setVisible(false); }

  const fromSwitchyard = (e) => { const w = BrowserWindow.fromWebContents(e.sender); return w && e.sender === w.webContents ? w : null; };
  const fromView = (e) => view && e.sender === view.v.webContents;
  const box = (b) => b && ["x", "y", "width", "height"].every((k) => Number.isFinite(b[k]) && b[k] >= 0 && b[k] < 20_000) ? b : null;
  ipcMain.on("switchyard:harness:show", (e, a) => { const w = fromSwitchyard(e); const b = box(a?.bounds); if (w && b && typeof a.hash === "string") show(w, b, a.hash); else hide(); });
  ipcMain.on("switchyard:harness:hide", (e) => { if (fromSwitchyard(e)) hide(); });
  ipcMain.on("switchyard:harness:cast", (e, a) => {
    if (!fromSwitchyard(e) || !a || typeof a.agents !== "object") return;
    // Frames are pictures the renderer drew (src/lib/cast3d.ts): PNG data, or the flat SVG drawing (shapes only,
    // nothing that loads or runs) where there is no WebGL.
    const SVG = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">[^]{20,3000}<\/svg>$/, BAD = /<\s*(script|foreignObject|image|use|a|style|iframe|animate|set)\b|\bon\w+\s*=|href|url\(|javascript:|<!|&#/i;
    const PNG = /^data:image\/png;base64,([A-Za-z0-9+/]{200,160000}={0,2})$/;
    const picture = (x) => {
      if (typeof x !== "string") return null;
      const m = PNG.exec(x); if (m) { const body = Buffer.from(m[1], "base64"); return body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? { type: "image/png", ext: "png", body } : null; }
      return SVG.test(x) && !BAD.test(x) ? { type: "image/svg+xml", ext: "svg", body: x } : null;
    };
    const s = (v) => String(v ?? "").slice(0, 200); const next = {};
    for (const [id, v] of Object.entries(a.agents).slice(0, 2000)) {
      const f = { open: picture(v?.frames?.open), blink: picture(v?.frames?.blink), talk: picture(v?.frames?.talk) };
      if (f.open && f.blink && f.talk) next[s(id)] = { name: s(v.name), title: s(v.title), frames: f, v: require("node:crypto").createHash("sha1").update(f.open.body).digest("hex").slice(0, 8) };
    }
    castAgents = next;
  });
  ipcMain.handle("switchyard:harness:status", () => status());
  ipcMain.handle("switchyard:harness:providers", () => providers());
  ipcMain.handle("switchyard:harness:restart", () => { if (sup) sup.restart(); else void boot(); return true; });
  // From the Workbench page (its preload): open the Switchyard agent behind a session; a session finished or waits on a person.
  ipcMain.on("harness:openAgent", async (e, sessionId) => {
    if (!fromView(e) || typeof sessionId !== "string") return;
    try { const run = (await core()).store.load(LOC).runs.filter((r) => r.sessionId === sessionId).at(-1); if (run) send("switchyard:navigate", `agent:${run.agentId}`); } catch (err) { console.error("openAgent:", err.message); }
  });
  ipcMain.on("harness:notify", async (e, n) => {
    if (!fromView(e) || !n || typeof n.sessionId !== "string") return;
    let agentId = null;
    try { agentId = (await core()).store.load(LOC).runs.filter((r) => r.sessionId === n.sessionId).at(-1)?.agentId ?? null; } catch { /* a personal session */ }
    send("switchyard:harness:notice", { kind: n.kind === "question" ? "question" : "finished", sessionId: n.sessionId, title: typeof n.title === "string" ? n.title.slice(0, 200) : null, agentId });
  });

  app.whenReady().then(() => {
    const ses = session.fromPartition(PARTITION);
    ses.protocol.handle(SCHEME, (req) => handle(req).catch((err) => Response.json({ error: err.message }, { status: 500 })));
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(verity-harness:\/\/app\/|data:|blob:|devtools:)/.test(d.url) }));
  });

  return { boot, reboot, engineConfig, status, providers, startRun, planPause, shutdown, protects: () => protectedAtBoot, view: () => view?.v ?? null };
}

module.exports = { create, SCHEME, ORIGIN };
