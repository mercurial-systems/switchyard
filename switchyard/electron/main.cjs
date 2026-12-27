// Switchyard desktop shell. Main is the only process that touches the disk: it loads core/ (plain ESM,
// Node built-ins) with dynamic import(), checks every renderer request, spawns agent runs through core/runtime.mjs and
// pushes switchyard:changed when state/events.jsonl moves. The renderer gets the narrow bridge in preload.cjs.
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, clipboard, protocol, session: esession, Tray, nativeImage, powerSaveBlocker } = require("electron");
const harnessHost = require("./harness.cjs");
const raise = require("./raise.cjs");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

// Deck origins must be registered before app readiness. Company data is
// resolved on demand against the active shell or the exporting startup.
protocol.registerSchemesAsPrivileged(["presenton", "runway-asset"].map(scheme => ({
  scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
})));

// The installed app's company folder: ~/Switchyard, which a new founder's first run creates (electron/setup.cjs).
// A restore or Open Company (electron/archive.cjs) writes which folder this install opens into <userData>/home.json; it wins.
const archiveHost = require("./archive.cjs");
const UDD_EARLY = app.commandLine.getSwitchValue("user-data-dir");
const HOME_FILE = path.join(UDD_EARLY ? path.resolve(UDD_EARLY) : path.join(app.getPath("appData"), "Switchyard Community"), "home.json");
// The frozen local desktop uses the same company and profile as live mode,
// but always loads its own verified core and bundled renderer.
const liveDesktop = !app.isPackaged && (
  (process.env.SWITCHYARD_LIVE === "1" && process.env.SWITCHYARD_DEV_URL === "http://127.0.0.1:5190/") ||
  (process.env.SY_LAB_CHANNEL === "stable" && !process.env.SWITCHYARD_DEV_URL && !!UDD_EARLY)
);
const CHOSEN = !process.env.SWITCHYARD_SMOKE ? archiveHost.readChoice(HOME_FILE) : null;
const REAL_HOME = path.resolve(!process.env.SWITCHYARD_SMOKE ? (CHOSEN?.home ?? path.join(os.homedir(), "Switchyard Community")) : path.join(__dirname, "..", ".."));
const HOME = path.resolve(process.env.SWITCHYARD_HOME || REAL_HOME);
const STATE = path.resolve(process.env.SWITCHYARD_STATE_DIR || path.join(HOME, "state"));
const LOC = { home: HOME, stateDir: STATE };
// One source of truth: core/ in the Switchyard folder (the files bin/switchyard runs), but only when it carries the same
// CORE_VERSION as the copy bundled in this app (core/store.mjs coreChoice): on any difference the app runs its own copy,
// which matches this main process, and says why. From source both are the same folder.
const HOME_CORE = path.join(HOME, "switchyard", "core");
const OWN_CORE = path.join(__dirname, "..", "core");
const versionOf = (dir) => { try { return Number(/export const CORE_VERSION = (\d+)/.exec(fs.readFileSync(path.join(dir, "store.mjs"), "utf8"))?.[1] ?? 0); } catch { return null; } };
const SMOKE = Boolean(process.env.SWITCHYARD_SMOKE);
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// A test window: a scratch state, a scratch switchyard home or a smoke run. It says so on every screen and in its title.
const TEST = SMOKE || realOr(STATE) !== realOr(path.join(HOME, "state")) || realOr(HOME) !== realOr(REAL_HOME);
// A smoke run never writes the real record: writes need an explicit scratch SWITCHYARD_STATE_DIR. It starts agent runs only
// with SWITCHYARD_SMOKE_RUNS=1 on top of that (and never from the queue).
const SMOKE_WRITES = SMOKE && Boolean(process.env.SWITCHYARD_STATE_DIR) && realOr(STATE) !== realOr(path.join(HOME, "state"));
const SMOKE_RUNS = SMOKE_WRITES && process.env.SWITCHYARD_SMOKE_RUNS === "1";
const DEV_URL = process.env.SWITCHYARD_DEV_URL || "";
// The public profile directory stays stable across product renames.
app.setName("Switchyard");
if (!UDD_EARLY) app.setPath("userData", path.dirname(HOME_FILE));
const ICON = path.join(__dirname, "..", "build", "icon.png");   // dock icon when run from source; the packaged app uses icon.icns
// --user-data-dir=<dir> keeps a test instance's browser profile apart from the real app's. Smoke runs without one get a
// fresh profile under switchyard/.tmp, so they never move the real app's saved view.
const UDD = app.commandLine.getSwitchValue("user-data-dir");
const SMOKE_PROFILE = SMOKE && !UDD ? path.join(HOME, "switchyard", ".tmp", "smoke-profile") : null;
if (UDD) app.setPath("userData", path.resolve(UDD));
else if (SMOKE_PROFILE) { fs.rmSync(SMOKE_PROFILE, { recursive: true, force: true }); app.setPath("userData", SMOKE_PROFILE); }
// A test window never checks out or cleans the real shared work area: its own, unless the caller names one.
if (TEST && !process.env.SWITCHYARD_WORK_ROOT) process.env.SWITCHYARD_WORK_ROOT = path.join(app.getPath("userData"), "work");

// Each startup's core: <home>/switchyard/core when it carries the app's CORE_VERSION, else the app's own copy.
const cores = new Map();   // home -> Promise<{ store, runtime, harness, assistant, plan }>
const coreInfos = new Map();   // home -> { dir, notice, version }
const coreFor = (home) => {
  if (!cores.has(home)) cores.set(home, import(pathToFileURL(path.join(OWN_CORE, "store.mjs")).href).then(async (own) => {
    const hc = path.join(home, "switchyard", "core");
    const c = own.coreChoice(fs.existsSync(path.join(hc, "store.mjs")) ? versionOf(hc) : null);
    const dir = !liveDesktop && c.use === "switchyard" ? hc : OWN_CORE;
    coreInfos.set(home, { dir, notice: c.notice, version: own.CORE_VERSION });
    console.log(`switchyard: core ${own.CORE_VERSION} for ${home} from ${dir}`);
    const [store, runtime, harness, assistant, plan] = await Promise.all(["store", "runtime", "harness", "assistant", "plan"].map((m) => import(pathToFileURL(path.join(dir, `${m}.mjs`)).href)));
    return { store, runtime, harness, assistant, plan };
  }).catch((e) => { cores.delete(home); throw e; }));
  return cores.get(home);
};
// The startup on screen: act. core() and LOC follow it; every startup also keeps its own (makeCtx below).
let act = null;
const core = () => coreFor(act ? act.home : HOME);
const coreInfoOf = () => coreInfos.get(act ? act.home : HOME) ?? { dir: null, notice: null, version: null };
const ACTIVE_LOC = { home: HOME, stateDir: STATE };   // the run controls follow the startup on screen

// ------------------------------------------------------------------ paths: SWITCHYARD_HOME only (and the go-to-market plan for reveal)
const SECRET = /(^|\/)(\.env[^/]*|[^/]*\.key|[^/]*keypair[^/]*|[^/]*passcode[^/]*)(\/|$)/i;
const TEXT_EXT = new Set([".md", ".markdown", ".txt", ".json", ".jsonl"]);
const inside = (root, p) => { const rel = path.relative(root, p); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
/** Resolve a renderer path (relative to HOME, or absolute) to its real path inside one of `roots`; refuses secrets. */
function resolveUnder(p, roots = [act.home]) {
  if (typeof p !== "string" || p.includes("\0")) throw new Error("bad path");
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(act.home, p);
  const r = real(abs); if (!r) throw new Error(`not found: ${p}`);
  const root = roots.map(real).find((x) => x && inside(x, r));
  if (!root) throw new Error(`outside the switchyard: ${p}`);
  if (SECRET.test(path.relative(root, r))) throw new Error(`refused: ${p} looks like secret material`);
  return { abs: r, rel: path.relative(real(act.home), r) };
}

// ------------------------------------------------------------------ IPC
const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
const str = (v, what) => { if (typeof v !== "string" || !v.trim()) throw new Error(`${what} is required`); return v.trim(); };

// The app is the founder's: what it writes carries the founder id of that startup's roster.
const founderId = async (c = act) => (await c.core()).store.founderId(c.home);
handle("switchyard:load", async () => (await core()).store.load(act.loc));
handle("switchyard:append", async (a) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const type = str(a && a.type, "event type");
  const data = a && a.data && typeof a.data === "object" && !Array.isArray(a.data) ? a.data : {};
  return (await core()).store.append({ actor: await founderId(), type, data }, act.loc);   // core/rules.mjs decides the rest
});
handle("switchyard:readFile", async (p) => {
  const { abs, rel } = resolveUnder(p);
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error(`not a file: ${rel}`);
  if (!TEXT_EXT.has(path.extname(abs).toLowerCase())) throw new Error(`only Markdown, JSON and text files open here: ${rel}`);
  if (st.size > 4 * 1024 * 1024) throw new Error(`too large to show (${Math.round(st.size / 1048576)} MB): ${rel}`);
  return { path: rel, text: fs.readFileSync(abs, "utf8"), size: st.size, mtime: st.mtimeMs };
});
handle("switchyard:listDir", async (p) => {
  const { abs, rel } = resolveUnder(p || ".");
  return fs.readdirSync(abs, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules" && !SECRET.test(e.name) && (e.isDirectory() || e.isFile()))
    .map((e) => { const st = fs.statSync(path.join(abs, e.name)); return { name: e.name, path: path.join(rel, e.name), dir: e.isDirectory(), size: st.size, mtime: st.mtimeMs }; })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
});
handle("switchyard:openPath", async (p) => { shell.showItemInFolder(resolveUnder(p).abs); return true; });
handle("switchyard:info", async () => { const { runtime } = await core(); const ci = coreInfoOf(); return { electron: true, home: act.home, stateDir: act.stateDir, version: app.getVersion(), core: ci.dir, coreVersion: ci.version, coreNotice: ci.notice, test: TEST, claude: runtime.resolveClaude(), packaged: app.isPackaged, needsSetup: act.sx.needsSetup(), harness: hx.status(), switchable: SWITCHABLE }; });

// ------------------------------------------------------------------ agent runs
// core/runtime.mjs startRun() spawns `claude -p`, writes state/runs/<runId>.jsonl and appends run.started/run.finished;
// it refuses a second live run for one agent and more than settings.maxConcurrentRuns. Main keeps the live handles and
// a short text tail per run, and pumps the queue (core/runtime.mjs pumpRuns): Start work clicks, department work queues
// (Start fixing) with their review chain, and run.requested events of departments whose autonomy is "auto".
const live = new Map();     // runId -> { id, ctx, agentId, taskId, pid, startedAt, tail, stop, runtime, sessionId, tokens, cacheRead }
// per startup (ctx.refused, ctx.waiting): why a queued run could not start / why each queued run waits
// Offscreen slide exports also use BrowserWindow. Shell events and commands
// belong to the founder's window alone.
let desktopWindow = null;
const send = (ch, m) => {
  desktopWindow?.webContents.send(ch, m);
  if (ch === "switchyard:harness:state" && m && m.state === "ready") pumpAll();   // runs held for the engine start now
};
// The in-process Harness shares the model registry across companies.
const mx = require("./models.cjs").create({ SMOKE, send, hx: () => hx, busy: () => live.size > 0 || code.busy() });
const hx = harnessHost.create({ busy: () => code.busy(), core, coreFor, LOC: ACTIVE_LOC, SMOKE, SMOKE_WRITES, send, extra: () => mx.extra(), onConnections: () => mx.publishConnections() });
const canRunSessions = () => !stopping && (!SMOKE || SMOKE_RUNS);
const code = require("./code-host.cjs").register({
  active: () => act, hx, userData: app.getPath("userData"), canRun: canRunSessions, onRelease: ctx => void pump(ctx), canWrite: !SMOKE || SMOKE_WRITES,
});
raise.register({ active: () => act, hx, canRun: canRunSessions, ask: askMember });
// The agents' browser and the company drive: `switchyard browser …` reaches the browser through the same local gateway.
const bx = require("./browser.cjs").create({ SMOKE, send, win: () => desktopWindow, home: () => act.home, canWrite: !SMOKE || SMOKE_WRITES, handle, userData: app.getPath("userData"),
  nameOf: async (id) => { try { return (await core()).store.loadRoster(act.home).agents.find((a) => a.id === id)?.name ?? id; } catch { return id; } } });

// ------------------------------------------------------------------ startups: one context each, all in this one app
// A startup's context holds what is its own: record location, core, setup, export/restore, connections and their gateway
// (its agents' CLI reaches it), memory review, imports, the assistant, its queue and its log watcher. The window shows one
// (act); IPC from the window goes to that one (ipcMain.handle is routed below); a startup that is not stopped keeps
// working while another is on screen. Switching is in place: no restart.
const SWITCHABLE = !SMOKE && !process.env.SWITCHYARD_HOME && !process.env.SWITCHYARD_STATE_DIR;
const ctxs = new Map();     // home -> ctx
let registering = null;
const routed = new Map();   // channel -> Map(ctx -> handler)
const realHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (ch, fn) => {
  if (!registering) return realHandle(ch, fn);
  if (!routed.has(ch)) { routed.set(ch, new Map()); realHandle(ch, (e, ...args) => { const f = routed.get(ch).get(act); if (!f) throw new Error("this is not available for the startup on screen"); return f(e, ...args); }); }
  routed.get(ch).set(registering, fn);
};
function makeCtx(home, stateDir = path.join(home, "state")) {
  home = path.resolve(home);
  if (ctxs.has(home)) return ctxs.get(home);
  const boot = home === path.resolve(HOME);
  const ctx = { home, stateDir: boot ? STATE : path.resolve(stateDir), waiting: new Map(), refused: new Map(), pumping: false, pumpAgain: false, watcher: null };
  ctx.loc = { home: ctx.home, stateDir: ctx.stateDir };
  ctx.core = () => coreFor(home);
  ctx.send = (ch, m) => { if (act === ctx) send(ch, m); };
  const canWrite = !SMOKE || SMOKE_WRITES || realOr(home) !== realOr(REAL_HOME);
  registering = ctx;
  try {
    ctx.sx = require("./setup.cjs").create({ core: ctx.core, LOC: ctx.loc, HOME: home, canWrite, send: ctx.send });
    ctx.ex = archiveHost.create({ SMOKE, HOME: home, userData: app.getPath("userData"), homeFile: path.join(app.getPath("userData"), "home.json"),
      canWrite, send: ctx.send, win: () => desktopWindow, coreDir: OWN_CORE, appInfo: () => ({ version: app.getVersion(), core: coreInfoOf().version }),
      cliOf: () => ({ exe: process.execPath, script: path.join(__dirname, "..", "cli", "switchyard.mjs"), asNode: true }), vault: (dir) => require("./vault.cjs").create({ dir, SMOKE }), running: () => code.busy(ctx.home) || [...live.values()].some((r) => r.ctx === ctx),
      switchTo: SWITCHABLE ? (dir) => switchTo(dir) : null, known: () => knownHomes() });
    ctx.cx = require("./connections.cjs").create({ SMOKE, send: ctx.send, stateDir: ctx.stateDir, canWriteState: !SMOKE || SMOKE_WRITES, record: async () => ({ store: (await ctx.core()).store, loc: ctx.loc }), routes: {
      "/assistant": async (m, who) => { if (who !== "founder") return { ok: false, error: "only the founder's own agent talks to the assistant" }; try { return { ok: true, text: await ctx.ax.ask(String(m.message ?? ""), typeof m.via === "string" ? m.via.slice(0, 60) : null) }; } catch (e) { return { ok: false, error: e.message }; } },
      "/browser": (m, who) => bx.command({ who, op: m.op, args: m.args }), "/archive": (m, who) => ctx.ex.command({ who, op: m.op, args: m.args }) } });
    ctx.memx = require("./memory.cjs").create({ core: ctx.core, LOC: ctx.loc, cx: ctx.cx, canWrite, send: ctx.send });
    ctx.ix = require("./intake.cjs").create({ core: ctx.core, LOC: ctx.loc, HOME: home, canWrite, send: ctx.send, afterWrite: () => void pump(ctx), which: require("./userpath.cjs").which });
    ctx.ax = require("./assistant.cjs").create({ core: ctx.core, LOC: ctx.loc, SMOKE, send: ctx.send, afterWrite: () => void pump(ctx) });
    // the founder's own sessions in Claude Code, Codex, Cursor and Gemini, kept in step with this startup's tasks
    ctx.ox = require("./outside.cjs").create({ core: ctx.core, LOC: ctx.loc, HOME: home, SMOKE, canWrite, send: ctx.send, afterWrite: () => void pump(ctx), announce: (text) => gx.announce(home, text), homes: () => knownHomes() });
  } finally { registering = null; }
  ctxs.set(home, ctx);
  return ctx;
}
/** Every startup this app knows: the ones it opened, the recent list, and folders under Documents/Switchyard. */
function knownHomes() {
  let j = {}; try { j = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "home.json"), "utf8")) ?? {}; } catch { /* none */ }
  let found = []; try { const base = path.join(app.getPath("documents"), "Switchyard Community"); found = fs.readdirSync(base).map((n) => path.join(base, n)); } catch { /* none */ }
  return [...ctxs.keys(), ...(Array.isArray(j.recent) ? j.recent : []), ...found].filter((p) => typeof p === "string" && path.isAbsolute(p)).map((p) => path.resolve(p))
    .filter((p, i, xs) => xs.indexOf(p) === i && (ctxs.has(p) || fs.existsSync(path.join(p, "org", "roster.json"))));
}
function startCtx(ctx) {
  if (ctx.started) return; ctx.started = true;
  if (!SMOKE || SMOKE_WRITES) watchLog(ctx);
  ctx.cx.startGateway();
  ctx.ox.start();
}
/** Put another startup on screen, in place. The one leaving keeps running unless it is stopped. */
async function switchTo(dir) {
  if (!SWITCHABLE) throw new Error("this window was started on one named folder and stays on it");
  dir = path.resolve(dir);
  if (!fs.existsSync(dir)) throw new Error("that startup's folder is gone");
  const ctx = makeCtx(dir); startCtx(ctx);
  raise.hide();
  code.closeTools();
  act = ctx; Object.assign(ACTIVE_LOC, ctx.loc);
  ctx.ex.remember?.();   // the next launch opens this one
  let coName = ""; try { coName = String(JSON.parse(fs.readFileSync(path.join(ctx.home, "org", "roster.json"), "utf8")).company || ""); } catch { try { coName = JSON.parse(fs.readFileSync(path.join(ctx.home, ".switchyard-new.json"), "utf8")).name ?? ""; } catch { /* unnamed */ } }
  send("switchyard:company", { home: ctx.home, company: coName });   // the window reloads into it behind its veil
  void ctx.ax.push?.();
  void pump(ctx);
  return { home: ctx.home };
}
act = makeCtx(HOME, STATE);
Object.assign(ACTIVE_LOC, act.loc);
// Messaging (electron/gateway.cjs): the founder talks to the assistant from Telegram, Discord, Slack, iMessage and Signal.
// While a channel is on, Switchyard stays in the menu bar with its window closed, so messages keep being answered.
let tray = null, awake = null, keepAlive = false;
function showWindow() { const w = desktopWindow ?? createWindow(); if (w.isMinimized()) w.restore(); w.show(); w.focus(); return w; }
/**
 * Open at login, quietly (--hidden: no window, the menu bar only). Each system's own per-user way, which can carry that
 * flag: a launch agent on a Mac, an autostart entry on Linux, the login items on Windows. Only for the installed app.
 */
function loginItem(on) {
  if (!app.isPackaged) return;
  const put = (f, text) => { let cur = null; try { cur = fs.readFileSync(f, "utf8"); } catch { /* none */ } if (on && cur !== text) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); } else if (!on && cur != null) fs.rmSync(f, { force: true }); };
  const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (process.platform === "darwin") put(path.join(app.getPath("home"), "Library", "LaunchAgents", "app.switchyard.login.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>app.switchyard.login</string>\n  <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>--hidden</string></array>\n  <key>RunAtLoad</key><true/>\n  <key>ProcessType</key><string>Interactive</string>\n</dict></plist>\n`);
  else if (process.platform === "linux") put(path.join(app.getPath("home"), ".config", "autostart", "switchyard.desktop"), `[Desktop Entry]\nType=Application\nName=Switchyard\nExec="${process.env.APPIMAGE || process.execPath}" --hidden\nX-GNOME-Autostart-enabled=true\n`);
  else if (app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin !== on) app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
}
function applyAlwaysOn({ openAtLogin, stayAwake, channels }) {
  if (SMOKE) return;
  keepAlive = channels > 0;
  try { loginItem(Boolean(openAtLogin)); } catch (e) { console.error("login item:", e.message); }
  if (stayAwake && awake == null) awake = powerSaveBlocker.start("prevent-app-suspension"); else if (!stayAwake && awake != null) { powerSaveBlocker.stop(awake); awake = null; }
  if (keepAlive && !tray) {
    const img = nativeImage.createFromPath(path.join(__dirname, "assets", process.platform === "darwin" ? "trayTemplate.png" : "tray.png"));
    if (process.platform === "darwin") img.setTemplateImage(true);
    tray = new Tray(img); tray.setToolTip("Switchyard");
    const WORD = { online: "connected", connecting: "connecting…", error: "needs attention", "needs-permission": "needs permission", "needs-link": "not linked yet", off: "off" };
    const NAME = { telegram: "Telegram", discord: "Discord", slack: "Slack", imessage: "iMessage", signal: "Signal" };
    const build = () => Menu.buildFromTemplate([
      { label: "Open Switchyard", click: () => showWindow() }, { type: "separator" },
      ...gx.summary().map((c) => ({ label: `${NAME[c.kind] ?? c.kind}: ${c.state === "online" && !c.paired ? "waiting for you to connect" : WORD[c.state] ?? c.state}`, enabled: false })),
      { type: "separator" }, { label: "Messaging…", click: () => { showWindow(); send("switchyard:navigate", "messaging"); } }, { type: "separator" }, { label: "Quit Switchyard", click: () => app.quit() },
    ]);
    if (process.platform === "darwin") { tray.on("click", () => tray.popUpContextMenu(build())); tray.on("right-click", () => tray.popUpContextMenu(build())); }
    else { tray.setContextMenu(build()); tray.on("click", () => showWindow()); setInterval(() => { try { tray?.setContextMenu(build()); } catch { /* gone */ } }, 15_000).unref?.(); }
  } else if (!keepAlive && tray) { tray.destroy(); tray = null; }
}
const gx = require("./gateway.cjs").create({ SMOKE, send, vault: require("./vault.cjs").create({ dir: path.join(app.getPath("userData"), "gateway"), SMOKE }), active: () => act, known: () => knownHomes(),
  ctxFor: async (home) => { const c = makeCtx(home); startCtx(c); return c; }, alwaysOn: applyAlwaysOn });
// Your agents: Hermes, OpenClaw, Grok, Claude, ChatGPT or any MCP client runs any of your startups from its own channels
// (electron/bridge.cjs). One endpoint for all of them: each connection's key belongs to one startup.
const yx = require("./bridge.cjs").create({ SMOKE, send, active: () => act, known: () => knownHomes(), askFor: (home) => { const c = ctxs.get(path.resolve(home)); return c ? (m, via) => c.ax.ask(m, via) : null; }, focus: () => { const w = desktopWindow; if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } return w ?? null; } });
const clip = (s, n = 400) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
function push(id, text, line) {
  const r = live.get(id); if (r) r.tail = [...r.tail, ...text.split("\n")].slice(-400);
  r?.ctx.send("switchyard:run:line", { runId: id, text, line: String(line).slice(0, 4000) });
}
const view = (r) => ({ id: r.id, agentId: r.agentId, taskId: r.taskId, state: "running", pid: r.pid, startedAt: r.startedAt, tail: r.tail, runtime: r.runtime ?? "claude-cli", sessionId: r.sessionId ?? null, tokens: r.tokens ?? null, cacheRead: r.cacheRead ?? null });

// Ordinary Code shares a company's run slots and roster. Its private project transcripts
// never enter the company log, so account for its reservations at dispatch.
function codeHold(snap, slots) {
  const full = slots.count && snap.runs.filter(r => r.live).length + slots.count >= (snap.settings.maxConcurrentRuns ?? 2);
  return agentId => {
    if (slots.hasAgent(agentId)) return "Waiting for this teammate’s Code session to finish.";
    if (full) return "Waiting for a free run slot. Code is using " + slots.count + ".";
    return null;
  };
}
function checkCodeSlot(ctx, store, agentId) {
  const slots = code.reservations(ctx.home);
  if (!slots.hasSessions) return;
  const note = codeHold(store.load(ctx.loc), slots)(agentId);
  if (note) throw Error(note);
}
// settings.runtime picks the path: "harness" (default) runs a Switchyard session, "claude-cli" the claude -p fallback.
async function launch(ctx, o, defer) {
  const { store } = await ctx.core();
  const snap = store.load(ctx.loc);
  const hold = codeHold(snap, code.reservations(ctx.home))(o.agentId);
  if (hold) {
    if (defer) return defer(hold); // A Code turn started during repo checkout.
    throw Error(hold);
  }
  return (snap.settings.runtime ?? "harness") === "harness" ? (await launchHarness(ctx, o)).view : launchCli(ctx, o);
}
// Advice must use the shared runtime's read-only tools, even if the startup
// has selected the direct CLI for other work. Keep normal limits and Stop.
async function askMember(ctx, agentId, prompt) {
  if (ctx !== act || !canRunSessions()) throw Error("Team runs are unavailable in this window.");
  const { runtime, harness, store } = await ctx.core();
  checkCodeSlot(ctx, store, agentId);
  if (!harness.supportsAdviceOnly) throw Error("Update the startup's Switchyard core to use read-only team advice.");
  await runtime.prepareDirectRun({ ...ctx.loc, agentId, taskId: null });
  if (ctx !== act || !canRunSessions()) throw Error("Startup changed. Ask again in the active workspace.");
  checkCodeSlot(ctx, store, agentId);
  const { done } = await launchHarness(ctx, { agentId, prompt, access: "read_only", adviceOnly: true });
  const result = await done;
  if (result.exitCode !== 0) throw Error(result.summary || "Team run stopped.");
  return result.summary || "Finished. See the run in Switchyard.";
}
async function launchHarness(ctx, { agentId, taskId, prompt, runId, access, sessionId, adviceOnly = false }) {
  let id = null, sid = null; const early = [];
  // A question in a Switchyard run also reaches the rail badge when the Harness page is not open.
  const notice = (kind) => sid && ctx.send("switchyard:harness:notice", { kind, sessionId: sid, title: null, agentId });
  const h = await hx.startRun({
    ...ctx.loc, agentId, taskId: taskId || null, runId: runId || undefined, prompt: prompt || "", access, sessionId, adviceOnly,
    onLine: (text) => { if (text.startsWith("? waiting on a person")) notice("question"); if (id) push(id, text, text); else early.push(text); },
    // Tokens counted toward the cap, live, for the task drawer's "Running as".
    onUsage: (u) => { const r = id && live.get(id); if (!r) return; r.tokens = u.tokens; r.cacheRead = u.cacheRead; ctx.send("switchyard:run:usage", { runId: id, tokens: u.tokens, cacheRead: u.cacheRead }); },
    onExit: () => { notice("finished"); if (!id) return; live.delete(id); void pushAfterRun(ctx, id, taskId).finally(() => void pump(ctx)); },
  });
  id = h.runId; sid = h.sessionId;
  const r = { id, ctx, agentId, taskId: taskId || null, pid: null, startedAt: Date.now(), tail: [], stop: (why) => h.stop(why), runtime: "harness", sessionId: h.sessionId };   // pid: the run lives in the engine, not in a child of ours
  live.set(id, r);
  for (const t of early) push(id, t, t);
  return { view: view(r), done: h.done };
}
async function launchCli(ctx, { agentId, taskId, prompt, runId }) {
  const { runtime } = await ctx.core();
  let id = null;
  const h = runtime.startRun({
    ...ctx.loc, agentId, taskId: taskId || null, runId: runId || undefined, prompt: prompt || "",
    onLine: (j, raw) => { const text = id && runtime.summarizeLine(j, raw); if (text) push(id, text, raw); },
    onExit: (d) => { if (!id) return; push(id, `finished · exit ${d.exitCode}${typeof d.costUsd === "number" ? ` · $${d.costUsd.toFixed(4)}` : ""}${d.summary ? ` · ${clip(d.summary, 200)}` : ""}`, JSON.stringify(d)); live.delete(id); void pushAfterRun(ctx, id, taskId).finally(() => void pump(ctx)); },
  });
  id = h.runId;
  const r = { id, ctx, agentId, taskId: taskId || null, pid: h.pid, startedAt: Date.now(), tail: [], stop: h.stop };
  live.set(id, r);
  return view(r);
}

handle("switchyard:run:start", async (o) => {
  if (SMOKE && !SMOKE_RUNS) throw new Error("smoke runs start agent runs only with SWITCHYARD_SMOKE_RUNS=1 on a scratch SWITCHYARD_STATE_DIR");
  const access = ["read_only", "workspace_write"].includes(o.access) ? o.access : undefined;   // harness runs only; else decided from the task
  const run = { agentId: str(o && o.agentId, "agentId"), taskId: o.taskId || null, prompt: typeof o.prompt === "string" ? o.prompt : "", runId: o.runId || null, access, sessionId: o.sessionId };
  // A direct start (Run on task…, the dock's Start now) keeps the same rules as the queue: refused while stopped, the SSD
  // floor and one task at a time per repo folder, then its repos are checked out on the task's branch.
  const ctx = act;
  const { runtime, store } = await ctx.core();
  checkCodeSlot(ctx, store, run.agentId);
  try { await runtime.prepareDirectRun({ ...ctx.loc, agentId: run.agentId, taskId: run.taskId, runId: run.runId }); return await launch(ctx, run); }
  finally { if (run.taskId) runtime.releaseRepos(run.taskId); }   // live in the record now, or not started
});

// ------------------------------------------------------------------ the master STOP (top bar, Founder's Office, Review Room)
// Company Stop holds department queues and cancels staff and Raise runs in this
// company. Project sessions have their own Stop in Code and end on app quit.
const stopLive = (ctx, why) => { let n = 0; for (const r of live.values()) { if (r.ctx !== ctx) continue; try { r.stop(why); n++; } catch (e) { console.error("stop", e.message); } } return n; };
handle("switchyard:stopAll", async (o) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const ctx = act; const { store, runtime } = await ctx.core();
  const where = ["the top bar", "the Founder's Office", "the Review Room"].includes(o && o.from) ? o.from : "the top bar";
  store.append({ actor: await founderId(ctx), type: "autonomy.paused", data: { note: `stopped from ${where}` } }, ctx.loc);
  const stopped = stopLive(ctx, runtime.PAUSE_REASON);
  try { await raise.interrupt(ctx.home); } catch (e) { console.error("Raise interrupt", e.message); }
  const aborted = 0; // Staff runs are already counted by stopLive.
  void pump(ctx);
  return { stopped, aborted };
});
// A saved run's output, parsed (core/runtime.mjs readRunLog: only <state>/runs/<R-id>.jsonl).
handle("switchyard:run:log", async (o) => (await core()).runtime.readRunLog({ ...act.loc, runId: o && o.runId }));
handle("switchyard:run:stop", async (id) => { const r = live.get(id); if (!r || r.ctx !== act) return false; r.stop(); return true; });
handle("switchyard:run:list", async () => {
  const ctx = act; const out = [...live.values()].filter((r) => r.ctx === ctx).map(view);
  try {
    const snap = (await ctx.core()).store.load(ctx.loc);
    for (const r of snap.runs.filter((x) => x.status === "requested")) {
      const w = ctx.waiting.get(r.id);
      const note = ctx.refused.get(r.id) || w?.note || (SMOKE ? "smoke run: the queue does not start runs" : "queued: waiting for the queue to look at it");
      out.push({ id: r.id, agentId: r.agentId, taskId: r.taskId, state: "queued", pid: null, startedAt: null, tail: [], note, place: w?.place ?? null, plan: Boolean(w?.plan), via: r.via ?? null, batchId: r.batchId ?? null });
    }
  } catch (e) { console.error("run:list", e.message); }
  return out;
});
// Start fixing: a department work queue (core/runtime.mjs startQueue, as the founder); the pump starts it.
handle("switchyard:queue:start", async (o) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const q = (await core()).runtime.startQueue({ ...act.loc, department: str(o && o.department, "department") });
  void pump(act);
  return q;
});

// The queue (core/runtime.mjs pumpRuns): chained review/rework runs, Start work clicks, department work queues, then
// "auto" departments, as slots free up. Never in smoke runs. Re-run on every log change, when a run ends, when the
// engine becomes ready, and every minute while something waits on a plan window or the engine. Never while the app
// quits: the runs the quit stops are resumed by the next start, so nothing new may start in the engine being stopped.

const pumpAll = () => { for (const c of ctxs.values()) if (c.started) void pump(c); };
async function pump(ctx = act) {
  if (SMOKE || stopping || !ctx) return;
  if (ctx.pumping) { ctx.pumpAgain = true; return; }
  if (!fs.existsSync(path.join(ctx.home, "org", "roster.json"))) return;   // a startup still in setup
  ctx.pumping = true;
  try {
    do {
      ctx.pumpAgain = false;
      const { runtime, harness, store } = await ctx.core();
      const snap = store.load(ctx.loc);
      const settings = snap.settings;
      const onHarness = (settings.runtime ?? "harness") === "harness";
      // A pause from the CLI also stops live department runs and holds the queue.
      if (settings.autonomyPaused) {
        for (const r of snap.runs.filter((x) => x.live)) { const h = live.get(r.id); if (h && h.ctx === ctx) { try { h.stop(runtime.PAUSE_REASON); } catch (e) { console.error("stop", e.message); } } }
      }
      // Hold requests before checkout, just for this pass. Release of any Code
      // slot triggers a fresh pass. No temporary hold is recorded as a refusal.
      const slots = code.reservations(ctx.home);
      const holds = new Map();
      if (slots.hasSessions && !settings.autonomyPaused) {
        const hold = codeHold(snap, slots);
        for (const r of snap.runs) {
          if (r.status !== "requested" || ctx.refused.has(r.id)) continue;
          const note = hold(r.agentId);
          if (note) holds.set(r.id, note);
        }
      }
      const refused = holds.size ? new Map([...ctx.refused, ...holds]) : ctx.refused;
      ctx.waiting = await runtime.pumpRuns({
        ...ctx.loc, refused, log: (m) => console.error(m),
        ready: () => !stopping && (!onHarness || hx.status().state === "ready"),   // a pass under way when the quit starts launches nothing more
        // Plan protection: queued runs wait while the run's subscription is at 80% of its 5-hour (else weekly) window.
        planPause: async (agent) => (onHarness && agent ? hx.planPause(harness.providerFor(settings, agent)) : null),
        launch: (r) => launch(ctx, { agentId: r.agentId, taskId: r.taskId, runId: r.id }, note => holds.set(r.id, note)),
      });
      for (const [id,note] of holds) {
        refused.delete(id);
        ctx.waiting.set(id, { place: null, note, plan: false });
      }
      ctx.refused = refused;
      // The founder's answers to connection asks (core/rounds.mjs): a yes opens the app to the agent's department.
      try { await ctx.cx.applyAsks(); } catch (e) { console.error("connection asks", e.message); }
      void ctx.memx.tick().catch((e) => console.error("memory review", e.message));
    } while (ctx.pumpAgain && !stopping);
  } catch (e) { console.error("pump", ctx.home, e.message); }
  finally { ctx.pumping = false; }
}
setInterval(() => { for (const c of ctxs.values()) if (c.started && [...c.waiting.values()].some((w) => w.plan || /Harness engine|SSD free/.test(w.note))) void pump(c); }, 60_000).unref?.();
// runs held for memory start as soon as the Mac has room (a finished run also pumps)
setInterval(() => { for (const c of ctxs.values()) if (c.started && [...c.waiting.values()].some((w) => /waiting for memory/.test(w.note))) void pump(c); }, 15_000).unref?.();
// rounds (core/rounds.mjs): agents on rounds look for work every hour, day or week, so the queue looks again every five minutes
setInterval(() => pumpAll(), 5 * 60_000).unref?.();

// After a code run: the Switchyard pushes the task's branch to GitHub (core/workdir.mjs pushTaskBranch). Agents commit in the
// sandbox, which cannot reach the keychain that holds the GitHub login. Recorded as an autonomy.action on the run.
async function pushAfterRun(ctx, runId, taskId) {
  if (!taskId || SMOKE) return;
  try {
    const { store, runtime } = await ctx.core();
    const snap = store.load(ctx.loc);
    const t = snap.byId.tasks.get(taskId), r = snap.byId.runs.get(runId);
    if (!t?.repos?.length || !r) return;
    for (const p of await runtime.pushTaskBranch({ repos: t.repos, taskId })) {
      if (p.note === "already on GitHub") continue;
      try { store.append({ actor: "system", type: "autonomy.action", data: { runId, agentId: r.agentId, kind: "code", summary: `${p.ok ? "" : "push refused: "}${p.repo}: ${p.note}`.slice(0, 500), target: `${p.repo}:switchyard/${taskId}` } }, ctx.loc); } catch (e) { console.error("push record", e.message); }
    }
  } catch (e) { console.error("pushAfterRun", e.message); }
}

// The work cleaner (core/workdir.mjs cleanWork): merged branches of finished tasks and stale build caches in the shared
// work area, a minute after start and every 6 h; never while stopped, never in a repo a live run holds.
async function cleanWork() {
  if (SMOKE || stopping) return;
  for (const ctx of ctxs.values()) try {
    if (!ctx.started || !fs.existsSync(path.join(ctx.home, "org", "roster.json"))) continue;
    const { store, runtime } = await ctx.core(); const snap = store.load(ctx.loc);
    if (snap.settings.autonomyPaused) continue;
    const r = await runtime.cleanWork({ snap, held: (repo) => Boolean(runtime.repoHolder(snap, repo)) });
    if (r.branches.length || r.caches.length || r.errors.length) console.log("work cleaner:", JSON.stringify(r));
  } catch (e) { console.error("work cleaner:", e.message); }
}
setTimeout(() => void cleanWork(), 60_000).unref?.();
setInterval(() => void cleanWork(), 6 * 3_600_000).unref?.();

// switchyard:changed: the event log moved (an agent's CLI, a run, our own append). Debounced; the renderer re-reads.
function watchLog(ctx) {
  fs.mkdirSync(ctx.stateDir, { recursive: true });
  let t = null;
  const fire = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      ctx.send("switchyard:changed");
      void pump(ctx);
    }, 150);
  };
  try { ctx.watcher = fs.watch(ctx.stateDir, (_ev, name) => { if (!name || name === "events.jsonl") fire(); }); } catch (e) { console.error("watch", e.message); }
}

// ------------------------------------------------------------------ window
function createWindow() {
  const index = path.join(process.env.SWITCHYARD_DIST || path.join(__dirname, "..", "dist"), "index.html");
  const indexUrl = pathToFileURL(index).href;
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1180, minHeight: 720, backgroundColor: "#050505", show: false, title: TEST ? "Switchyard (test)" : "Switchyard",
    // One shell on every system: no native title bar and no menu strip. macOS keeps its window buttons inset on the left;
    // Windows draws its own (minimise, maximise, close) over the app's top bar, top right, in the app's colours.
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : process.platform === "win32" ? "hidden" : "default", trafficLightPosition: { x: 16, y: 17 },
    ...(process.platform === "win32" ? { titleBarOverlay: { color: "#00000000", symbolColor: "#b9b5ab", height: 36 } } : {}),
    webPreferences: { preload: path.join(__dirname, "../dist/preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  desktopWindow = win;
  const shellURL = new URL(DEV_URL || indexUrl).href.split("#")[0];
  // The focused Switchyard shell can copy text. Never grant clipboard reads,
  // subframe access, or permissions to a preview or a navigated document.
  esession.defaultSession.setPermissionRequestHandler((wc,permission,reply,details)=>{
    reply(permission==="clipboard-sanitized-write" && win===desktopWindow && !win.isDestroyed()
      && wc===win.webContents && win.isFocused() && details?.isMainFrame===true
      && details.requestingUrl?.split("#")[0]===shellURL && wc.getURL().split("#")[0]===shellURL);
  });
  win.once("closed", () => { if (desktopWindow === win) desktopWindow = null; });
  hx.registerWindow(win);
  code.registerWindow(win, DEV_URL || indexUrl);
  raise.registerWindow(win, DEV_URL || indexUrl);
  // The menu's commands keep their keyboard shortcuts; the strip itself is shown only on macOS, where it lives in the system bar.
  if (process.platform !== "darwin") { win.setAutoHideMenuBar(false); win.setMenuBarVisibility(false); }
  win.once("ready-to-show", () => (SMOKE ? win.showInactive() : win.show()));
  // The window title is the app's, never the page's: a test window says so (TEST).
  win.on("page-title-updated", (e) => { e.preventDefault(); win.setTitle(TEST ? "Switchyard (test)" : "Switchyard"); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) void shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => {
    if (DEV_URL ? url.startsWith(DEV_URL) : url.split("#")[0] === indexUrl) return;
    e.preventDefault(); if (/^https?:/.test(url)) void shell.openExternal(url);
  });
  if (DEV_URL) void win.loadURL(DEV_URL); else void win.loadFile(index);
  return win;
}

let checkUpdate;
const buildMenu = () => Menu.buildFromTemplate([
  ...(process.platform === "darwin" ? [{ label: "Switchyard", submenu: [{ role: "about" }, ...(checkUpdate?[{label:"Check for Updates…",click:checkUpdate}]:[]), { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, { role: "quit" }] }] : []),
  { label: "File", submenu: [{ label: "Import…", accelerator: "CmdOrCtrl+I", click: () => send("switchyard:menu", "import") }, { label: "Export Company…", accelerator: "CmdOrCtrl+Shift+E", click: () => void act.ex.menuExport() }, { label: "Restore Company from Export…", click: () => send("switchyard:menu", "restore") }, { type: "separator" }, { label: "Open Company…", accelerator: "CmdOrCtrl+Shift+O", click: () => void act.ex.openCompany() }, ...(process.platform === "darwin" ? [] : [{ type: "separator" }, { role: "quit" }])] },
  { role: "editMenu" },
  { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
  { role: "windowMenu" },
  { role: "help", submenu: [
    { label: "Open Company Folder", click: () => void shell.openPath(act.home) },
    { label: "Third-Party Licenses", click: () => { const f = path.join(process.resourcesPath ?? "", "CREDITS.md"); void shell.openPath(fs.existsSync(f) ? f : path.join(__dirname, "..", "CREDITS.md")); } },
    { type: "separator" },
    { label: "Copy Diagnostics", click: () => { clipboard.writeText(diagnostics()); void dialog.showMessageBox({ type: "info", message: "Diagnostics copied", detail: "Paste them into your message when you report a problem. They hold versions and settings, never your company's content, keys or sign-in." }); } },
  ] },
]);
// What a problem report needs and nothing else: versions and switches, never content, paths inside the company, keys or sign-in.
const diagnostics = () => [`Switchyard ${app.getVersion()} (core ${coreInfoOf().version})`, `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
  `${process.platform} ${os.release()} ${process.arch}`, `packaged: ${app.isPackaged}`, `startups open: ${ctxs.size}`, `live runs: ${live.size}`, `last error: ${lastError ?? "none"}`].join("\n");
let lastError = null; let told = 0;
// A fault in the app's own process is written down and shown once a minute at most; the company on disk is append-only and is not harmed by it.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => {
  lastError = `${new Date().toISOString()} ${String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ").slice(0, 400)}`; console.error(`switchyard: ${ev}:`, e);
  if (SMOKE || !app.isReady() || Date.now() - told < 60000) return; told = Date.now();
  void dialog.showMessageBox({ type: "warning", message: "Something went wrong inside Switchyard", detail: `${String(e?.message ?? e).slice(0, 300)}\n\nYour company's files are safe. If things look stuck, quit and reopen Switchyard. Help > Copy Diagnostics collects what a report needs.`, buttons: ["OK"] });
});
app.on("render-process-gone", (_e, wc, d) => { lastError = `${new Date().toISOString()} window ${d.reason}`; if (!SMOKE && d.reason !== "clean-exit" && !wc.isDestroyed()) setTimeout(() => { try { wc.reload(); } catch { /* closed */ } }, 600); });

// Smoke: SWITCHYARD_SMOKE=1 [SWITCHYARD_SMOKE_ROUTES=map,ceo,dept:engineering,task:T-x] [SWITCHYARD_SMOKE_SHOTS=<dir>] [SWITCHYARD_SMOKE_PREFIX=shell-]
// [SWITCHYARD_SMOKE_SIZE=1280x800] [SWITCHYARD_SMOKE_WAIT=1500] [SWITCHYARD_SMOKE_EVAL='<js expression>'] electron .
// [SWITCHYARD_STATE_DIR=<scratch>] Visits each route, prints the eval result as JSON, writes <shots>/<prefix><route>.png,
// prints renderer errors, quits. Without a scratch SWITCHYARD_STATE_DIR the bridge refuses writes; runs start only with
// SWITCHYARD_SMOKE_RUNS=1 on a scratch state. --user-data-dir=<dir> gives the instance its own profile.
function smoke(win) {
  // A packaged app's __dirname is inside app.asar, which cannot hold new folders: default to the temp folder there.
  const shots = path.resolve(process.env.SWITCHYARD_SMOKE_SHOTS || (app.isPackaged ? path.join(app.getPath("temp"), "verity-switchyard-smoke") : path.join(__dirname, "..", ".tmp")));
  const routes = (process.env.SWITCHYARD_SMOKE_ROUTES || "map").split(",").map((s) => s.trim()).filter(Boolean);
  const prefix = process.env.SWITCHYARD_SMOKE_PREFIX || ""; const wait = Number(process.env.SWITCHYARD_SMOKE_WAIT || 1500);
  const [w, h] = String(process.env.SWITCHYARD_SMOKE_SIZE || "").split("x").map(Number);
  const sleep = (ms) => new Promise((z) => setTimeout(z, ms));
  win.webContents.once("did-finish-load", async () => {
    try {
      if (w && h) { win.setContentSize(w, h); await sleep(400); }
      fs.mkdirSync(shots, { recursive: true });
      // The shared entry point chooses the shell or print renderer on demand.
      // did-finish-load can precede evaluation of the shell's route module.
      const deadline = Date.now() + 15000;
      while (!await win.webContents.executeJavaScript("typeof window.__switchyard?.go === 'function'")) {
        if (Date.now() >= deadline) throw Error("Switchyard navigation did not initialize.");
        await sleep(40);
      }
      for (const r of routes) {
        // "task:T-x" opens the task drawer over the current view; any other route closes it and navigates
        const js = r.startsWith("task:") ? `window.__switchyard ? (window.__switchyard.task(${JSON.stringify(r.slice(5))}), true) : false`
          : `window.__switchyard ? (window.__switchyard.task(null), window.__switchyard.go(${JSON.stringify(r)})) : false`;
        const ok = await win.webContents.executeJavaScript(js);
        if (!ok) console.log(`smoke: unknown route "${r}"`);
        await sleep(wait);
        if (process.env.SWITCHYARD_SMOKE_EVAL) console.log(`eval ${r}:`, await win.webContents.executeJavaScript(`(async()=>{try{return JSON.stringify(await (${process.env.SWITCHYARD_SMOKE_EVAL}))}catch(e){return JSON.stringify(String(e))}})()`));
        const img = await win.webContents.capturePage();
        const file = path.join(shots, `${prefix}${r.replace(/[^a-z0-9]+/gi, "-")}.png`);
        fs.writeFileSync(file, img.toPNG()); console.log("smoke:", file, img.getSize());
      }
      const errs = await win.webContents.executeJavaScript("(window.__switchyardErrors || []).join('\\n')");
      if (errs) { console.log(`renderer errors:\n${errs}`); process.exitCode = 1; }
    } catch (e) { console.error("smoke failed:", e); process.exitCode = 1; }
    app.quit();
  });
}

// One Switchyard per user-data folder: a second launch (source or installed) focuses the first instead of running a
// second run queue. Smoke runs use their own --user-data-dir and skip the lock.
const PRIMARY = SMOKE || app.requestSingleInstanceLock();
if (!PRIMARY) app.quit();
const approval = require("./oauth-return.cjs");
app.on("open-url", (event,url) => {
  event.preventDefault();
  if (approval.accept(url) && app.isReady()) showWindow();
});
app.on("second-instance", (_event,args) => {
  args.some(approval.accept);
  if (app.isReady()) showWindow();
});

app.whenReady().then(() => {
  if (!PRIMARY) return;
  if (!SMOKE && app.isPackaged && process.platform!=="darwin") app.setAsDefaultProtocolClient(approval.scheme);
  if(!SMOKE && app.isPackaged && process.platform==="darwin" && require("../package.json").switchyardUpdateOrigin){
    checkUpdate=require("./updates.cjs").start({app,dialog,updater:require("electron").autoUpdater,
      feed:require("../package.json").switchyardUpdateOrigin});
  }
  Menu.setApplicationMenu(buildMenu());
  app.setAboutPanelOptions({ applicationName: "Switchyard", applicationVersion: app.getVersion(), version: `core ${coreInfoOf().version}`, copyright: "A company of AI agents, on your own computer.\n© Mercurial Systems", credits: "Third-party licenses: Help > Third-Party Licenses" });
  if (process.platform === "darwin" && !app.isPackaged && fs.existsSync(ICON)) app.dock?.setIcon(ICON);
  esession.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  core().then(({ runtime }) => console.log(`switchyard: claude CLI ${runtime.resolveClaude() ?? `NOT FOUND, runs will fail: ${runtime.claudeMissing()}`}`), (e) => console.error("switchyard: core failed to load:", e.message));
  startCtx(act);   // smoke runs on the real record read once and never create state/
  // other startups wake when the founder opens one (switchTo); after that they keep working in the background until stopped
  void hx.boot().then(() => pumpAll());
  yx.boot(); gx.boot();
  // opened at login (--hidden): stay in the menu bar and answer messages; the window opens when asked for
  const quiet = !SMOKE && process.argv.includes("--hidden") && keepAlive;
  const win = quiet ? null : createWindow();
  if (SMOKE) smoke(win); else pumpAll();
  app.on("activate", () => { if (!desktopWindow) createWindow(); });
});
// A run without its supervisor could never record run.finished: quitting stops every live run and waits (up to 5 s)
// for each to exit, so core records run.finished before the app goes. A run that outlives that shows as "lost".
// Then the engine stops too.
let stopping = false, stopped = false;
app.on("before-quit", (e) => {
  for (const c of ctxs.values()) { c.ax.stop(); c.ox.stop(); c.cx.stop(); c.ix.stop(); try { c.watcher?.close(); } catch { /* closed */ } } bx.stop(); yx.stop(); gx.stop();
  if (stopped) return;
  e.preventDefault();
  if (stopping) return;
  stopping = true;
  const workspaceShutdown = Promise.allSettled([raise.stopAll(), code.shutdown()]);
  // The reason marks these runs as interrupted, so their work queue runs them again after the restart.
  void core().then(({ runtime }) => { for (const r of live.values()) r.stop(runtime.QUIT_REASON); }, () => { for (const r of live.values()) r.stop(); });
  const t0 = Date.now();
  const t = setInterval(() => {
    if (live.size && Date.now() - t0 <= 5000) return;
    clearInterval(t);
    void Promise.allSettled([hx.shutdown(), workspaceShutdown]).finally(() => { stopped = true; app.quit(); });
  }, 100);
});
// With a messaging channel on, closing the window leaves Switchyard in the menu bar or tray (Quit is there).
app.on("window-all-closed", () => { if (SMOKE || (process.platform !== "darwin" && !keepAlive)) app.quit(); });

// sessions (Review Room) ------------------------------------------------------------------------------------------
handle("switchyard:sessions:questions", ids => hx.questions(ids));
