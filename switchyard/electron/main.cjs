// Switchyard desktop shell. Main is the only process that touches the disk: it loads core/ (plain ESM,
// Node built-ins) with dynamic import(), checks every renderer request, spawns agent runs through core/runtime.mjs and
// pushes switchyard:changed when state/events.jsonl moves. The renderer gets the narrow bridge in preload.cjs.
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, clipboard, session: esession } = require("electron");
const harnessHost = require("./harness.cjs");   // registers the verity-harness:// scheme, which must happen before ready
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

// The installed app's company folder: ~/Switchyard, which a new founder's first run creates (electron/setup.cjs).
// A restore or Open Company (electron/archive.cjs) writes which folder this install opens into <userData>/home.json; it wins.
const archiveHost = require("./archive.cjs");
const UDD_EARLY = app.commandLine.getSwitchValue("user-data-dir");
const HOME_FILE = path.join(UDD_EARLY ? path.resolve(UDD_EARLY) : path.join(app.getPath("appData"), "Switchyard"), "home.json");
const CHOSEN = app.isPackaged ? archiveHost.readChoice(HOME_FILE) : null;
const REAL_HOME = path.resolve(app.isPackaged ? (CHOSEN?.home ?? path.join(os.homedir(), "Switchyard")) : path.join(__dirname, "..", ".."));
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
app.setName("Switchyard");
const ICON = path.join(__dirname, "..", "build", "icon.png");   // dock icon when run from source; the packaged app uses icon.icns
// --user-data-dir=<dir> keeps a test instance's browser profile apart from the real app's. Smoke runs without one get a
// fresh profile under switchyard/.tmp, so they never move the real app's saved view.
const UDD = app.commandLine.getSwitchValue("user-data-dir");
const SMOKE_PROFILE = SMOKE && !UDD ? path.join(HOME, "switchyard", ".tmp", "smoke-profile") : null;
if (UDD) app.setPath("userData", path.resolve(UDD));
else if (SMOKE_PROFILE) { fs.rmSync(SMOKE_PROFILE, { recursive: true, force: true }); app.setPath("userData", SMOKE_PROFILE); }
// A test window never checks out or cleans the real shared work area: its own, unless the caller names one.
if (TEST && !process.env.SWITCHYARD_WORK_ROOT) process.env.SWITCHYARD_WORK_ROOT = path.join(app.getPath("userData"), "work");

let corep = null;
let coreInfo = { dir: null, notice: null, version: null };   // which core runs, and why (switchyard:info, the app banner)
const core = () => (corep ??= import(pathToFileURL(path.join(OWN_CORE, "store.mjs")).href).then(async (own) => {
  const c = own.coreChoice(fs.existsSync(path.join(HOME_CORE, "store.mjs")) ? versionOf(HOME_CORE) : null);
  const dir = c.use === "switchyard" ? HOME_CORE : OWN_CORE;
  coreInfo = { dir, notice: c.notice, version: own.CORE_VERSION };
  console.log(`switchyard: core ${own.CORE_VERSION} from ${dir} (${dir === HOME_CORE ? "the Switchyard folder, same files as the CLI" : c.notice ?? "bundled copy: the Switchyard folder has no core/"})`);
  const [store, runtime, harness, assistant, plan] = await Promise.all(["store", "runtime", "harness", "assistant", "plan"].map((m) => import(pathToFileURL(path.join(dir, `${m}.mjs`)).href)));
  return { store, runtime, harness, assistant, plan };
}).catch((e) => { corep = null; throw e; }));

// ------------------------------------------------------------------ paths: SWITCHYARD_HOME only (and the go-to-market plan for reveal)
const SECRET = /(^|\/)(\.env[^/]*|[^/]*\.key|[^/]*keypair[^/]*|[^/]*passcode[^/]*)(\/|$)/i;
const TEXT_EXT = new Set([".md", ".markdown", ".txt", ".json", ".jsonl"]);
const inside = (root, p) => { const rel = path.relative(root, p); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
/** Resolve a renderer path (relative to HOME, or absolute) to its real path inside one of `roots`; refuses secrets. */
function resolveUnder(p, roots = [HOME]) {
  if (typeof p !== "string" || p.includes("\0")) throw new Error("bad path");
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(HOME, p);
  const r = real(abs); if (!r) throw new Error(`not found: ${p}`);
  const root = roots.map(real).find((x) => x && inside(x, r));
  if (!root) throw new Error(`outside the switchyard: ${p}`);
  if (SECRET.test(path.relative(root, r))) throw new Error(`refused: ${p} looks like secret material`);
  return { abs: r, rel: path.relative(real(HOME), r) };
}

// ------------------------------------------------------------------ IPC
const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
const str = (v, what) => { if (typeof v !== "string" || !v.trim()) throw new Error(`${what} is required`); return v.trim(); };

// The app is the founder's: what it writes carries the founder id of this company's roster.
const founderId = async () => (await core()).store.founderId(HOME);
handle("switchyard:load", async () => (await core()).store.load(LOC));
handle("switchyard:append", async (a) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const type = str(a && a.type, "event type");
  const data = a && a.data && typeof a.data === "object" && !Array.isArray(a.data) ? a.data : {};
  return (await core()).store.append({ actor: await founderId(), type, data }, LOC);   // core/rules.mjs decides the rest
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
handle("switchyard:info", async () => { const { runtime } = await core(); return { electron: true, home: HOME, stateDir: STATE, version: app.getVersion(), core: coreInfo.dir, coreVersion: coreInfo.version, coreNotice: coreInfo.notice, test: TEST, claude: runtime.resolveClaude(), packaged: app.isPackaged, needsSetup: sx.needsSetup(), harness: hx.status() }; });

// ------------------------------------------------------------------ agent runs
// core/runtime.mjs startRun() spawns `claude -p`, writes state/runs/<runId>.jsonl and appends run.started/run.finished;
// it refuses a second live run for one agent and more than settings.maxConcurrentRuns. Main keeps the live handles and
// a short text tail per run, and pumps the queue (core/runtime.mjs pumpRuns): Start work clicks, department work queues
// (Start fixing) with their review chain, and run.requested events of departments whose autonomy is "auto".
const live = new Map();     // runId -> { id, agentId, taskId, pid, startedAt, tail, stop, runtime, sessionId, tokens, cacheRead }
const refused = new Map();  // runId -> why a queued run could not start (not retried until the app restarts)
let waiting = new Map();    // runId -> { place, note, plan } from the last pump: why each queued run waits
const send = (ch, m) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(ch, m);
  if (ch === "switchyard:harness:state" && m && m.state === "ready") void pump();   // runs held for the engine start now
};
// Verity Harness (electron/harness.cjs): the engine, the Workbench view and its door, and harness runs.
const mx = require("./models.cjs").create({ SMOKE, send, hx: () => hx, busy: () => live.size > 0 });
archiveHost.applyPending(app.getPath("userData"));   // a restored session history goes in before the engine opens its files
const hx = harnessHost.create({ core, LOC, HOME, SMOKE, SMOKE_WRITES, send, extra: () => mx.extra() });
// The founder's assistant in the Founder's Office (electron/assistant.cjs, core/assistant.mjs): chat, work plan, one-click proposals.
const sx = require("./setup.cjs").create({ core, LOC, HOME, canWrite: !SMOKE || SMOKE_WRITES || realOr(HOME) !== realOr(REAL_HOME), send });
const acct = require("./account.cjs").create({ SMOKE, send });
// The agents' browser and the company drive: `switchyard browser …` reaches the browser through the same local gateway.
const bx = require("./browser.cjs").create({ SMOKE, send, win: () => BrowserWindow.getAllWindows()[0] ?? null, home: HOME, canWrite: !SMOKE || SMOKE_WRITES, handle, userData: app.getPath("userData"),
  nameOf: async (id) => { try { return (await core()).store.loadRoster(HOME).agents.find((a) => a.id === id)?.name ?? id; } catch { return id; } } });
const ex = archiveHost.create({ SMOKE, HOME, userData: app.getPath("userData"), homeFile: path.join(app.getPath("userData"), "home.json"),
  canWrite: !SMOKE || SMOKE_WRITES || realOr(HOME) !== realOr(REAL_HOME), send, win: () => BrowserWindow.getAllWindows()[0] ?? null, coreDir: OWN_CORE, appInfo: () => ({ version: app.getVersion(), core: coreInfo.version }),
  cliOf: () => ({ exe: process.execPath, script: path.join(__dirname, "..", "cli", "switchyard.mjs"), asNode: true }), vault: (dir) => require("./vault.cjs").create({ dir, SMOKE }), running: () => live.size > 0 });
const cx = require("./connections.cjs").create({ SMOKE, send, stateDir: STATE, canWriteState: !SMOKE || SMOKE_WRITES, record: async () => ({ store: (await core()).store, loc: LOC }), routes: { "/browser": (m, who) => bx.command({ who, op: m.op, args: m.args }), "/archive": (m, who) => ex.command({ who, op: m.op, args: m.args }) } });
const memx = require("./memory.cjs").create({ core, LOC, cx, canWrite: !SMOKE || SMOKE_WRITES || realOr(HOME) !== realOr(REAL_HOME), send });
const ix = require("./intake.cjs").create({ core, LOC, HOME, canWrite: !SMOKE || SMOKE_WRITES || realOr(HOME) !== realOr(REAL_HOME), send, afterWrite: () => void pump(), which: require("./userpath.cjs").which });
const ax = require("./assistant.cjs").create({ core, LOC, SMOKE, send, afterWrite: () => void pump() });
const clip = (s, n = 400) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
function push(id, text, line) {
  const r = live.get(id); if (r) r.tail = [...r.tail, ...text.split("\n")].slice(-400);
  send("switchyard:run:line", { runId: id, text, line: String(line).slice(0, 4000) });
}
const view = (r) => ({ id: r.id, agentId: r.agentId, taskId: r.taskId, state: "running", pid: r.pid, startedAt: r.startedAt, tail: r.tail, runtime: r.runtime ?? "claude-cli", sessionId: r.sessionId ?? null, tokens: r.tokens ?? null, cacheRead: r.cacheRead ?? null });

// settings.runtime picks the path: "harness" (default) runs a Verity Harness session, "claude-cli" the claude -p fallback.
async function launch(o) {
  const { store } = await core();
  return (store.load(LOC).settings.runtime ?? "harness") === "harness" ? launchHarness(o) : launchCli(o);
}
async function launchHarness({ agentId, taskId, prompt, runId, access }) {
  let id = null, sid = null; const early = [];
  // A question in a Switchyard run also reaches the rail badge when the Workbench page is not open.
  const notice = (kind) => sid && send("switchyard:harness:notice", { kind, sessionId: sid, title: null, agentId });
  const h = await hx.startRun({
    agentId, taskId: taskId || null, runId: runId || undefined, prompt: prompt || "", access,
    onLine: (text) => { if (text.startsWith("? waiting on a person")) notice("question"); if (id) push(id, text, text); else early.push(text); },
    // Tokens counted toward the cap, live, for the task drawer's "Running as".
    onUsage: (u) => { const r = id && live.get(id); if (!r) return; r.tokens = u.tokens; r.cacheRead = u.cacheRead; send("switchyard:run:usage", { runId: id, tokens: u.tokens, cacheRead: u.cacheRead }); },
    onExit: () => { notice("finished"); if (!id) return; live.delete(id); void pushAfterRun(id, taskId).finally(() => void pump()); },
  });
  id = h.runId; sid = h.sessionId;
  const r = { id, agentId, taskId: taskId || null, pid: null, startedAt: Date.now(), tail: [], stop: (why) => h.stop(why), runtime: "harness", sessionId: h.sessionId };   // pid: the run lives in the engine, not in a child of ours
  live.set(id, r);
  for (const t of early) push(id, t, t);
  return view(r);
}
async function launchCli({ agentId, taskId, prompt, runId }) {
  const { runtime } = await core();
  let id = null;
  const h = runtime.startRun({
    ...LOC, agentId, taskId: taskId || null, runId: runId || undefined, prompt: prompt || "",
    onLine: (j, raw) => { const text = id && runtime.summarizeLine(j, raw); if (text) push(id, text, raw); },
    onExit: (d) => { if (!id) return; push(id, `finished · exit ${d.exitCode}${typeof d.costUsd === "number" ? ` · $${d.costUsd.toFixed(4)}` : ""}${d.summary ? ` · ${clip(d.summary, 200)}` : ""}`, JSON.stringify(d)); live.delete(id); void pushAfterRun(id, taskId).finally(() => void pump()); },
  });
  id = h.runId;
  const r = { id, agentId, taskId: taskId || null, pid: h.pid, startedAt: Date.now(), tail: [], stop: h.stop };
  live.set(id, r);
  return view(r);
}

handle("switchyard:run:start", async (o) => {
  if (SMOKE && !SMOKE_RUNS) throw new Error("smoke runs start agent runs only with SWITCHYARD_SMOKE_RUNS=1 on a scratch SWITCHYARD_STATE_DIR");
  const access = ["read_only", "workspace_write"].includes(o.access) ? o.access : undefined;   // harness runs only; else decided from the task
  const run = { agentId: str(o && o.agentId, "agentId"), taskId: o.taskId || null, prompt: typeof o.prompt === "string" ? o.prompt : "", runId: o.runId || null, access };
  // A direct start (Run on task…, the dock's Start now) keeps the same rules as the queue: refused while stopped, the SSD
  // floor and one task at a time per repo folder, then its repos are checked out on the task's branch.
  const { runtime } = await core();
  try { await runtime.prepareDirectRun({ ...LOC, agentId: run.agentId, taskId: run.taskId, runId: run.runId }); return await launch(run); }
  finally { if (run.taskId) runtime.releaseRepos(run.taskId); }   // live in the record now, or not started
});

// ------------------------------------------------------------------ the master STOP (top bar, Founder's Office, Review Room)
// One click: autonomy.paused as the founder ("stopped from the top bar"), then every live run this app holds is stopped and every
// busy Harness session is aborted (sweepSessions), whatever its department or authority. The pump holds everything
// while it is on (core/runtime.mjs pumpRuns, checkCanStart) and stops any run that still comes up. Resume is
// autonomy.resumed (an ordinary append).
const stopLive = (why) => { let n = 0; for (const r of live.values()) { try { r.stop(why); n++; } catch (e) { console.error("stop", e.message); } } return n; };
// Every busy session in the engine (a Switchyard run, a session the founder typed into, a personal one), read and aborted through the
// Workbench's own door, so harness.cjs's route list and token apply. Agent objects carry { id, status }.
async function sweepSessions() {
  if (hx.status().state !== "ready") return 0;
  const ses = esession.fromPartition("persist:verity-harness");
  let ids = [];
  try { ids = (await core()).runtime.busySessions(await (await ses.fetch("verity-harness://app/v0/bootstrap/desktop")).json()); } catch (e) { console.error("stop sweep:", e.message); }
  let n = 0;
  await Promise.all(ids.map(async (id) => { try { const r = await ses.fetch(`verity-harness://app/v0/agents/${id}/abort`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); if (r.ok) n++; } catch { /* gone meanwhile */ } }));
  return n;
}
handle("switchyard:stopAll", async (o) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const { store, runtime } = await core();
  const where = ["the top bar", "the Founder's Office", "the Review Room"].includes(o && o.from) ? o.from : "the top bar";
  store.append({ actor: await founderId(), type: "autonomy.paused", data: { note: `stopped from ${where}` } }, LOC);
  const stopped = stopLive(runtime.PAUSE_REASON);
  const aborted = await sweepSessions();
  void pump();
  return { stopped, aborted };
});
// A saved run's output, parsed (core/runtime.mjs readRunLog: only <state>/runs/<R-id>.jsonl).
handle("switchyard:run:log", async (o) => (await core()).runtime.readRunLog({ ...LOC, runId: o && o.runId }));
handle("switchyard:run:stop", async (id) => { const r = live.get(id); if (!r) return false; r.stop(); return true; });
handle("switchyard:run:list", async () => {
  const out = [...live.values()].map(view);
  try {
    const snap = (await core()).store.load(LOC);
    for (const r of snap.runs.filter((x) => x.status === "requested")) {
      const w = waiting.get(r.id);
      const note = refused.get(r.id) || w?.note || (SMOKE ? "smoke run: the queue does not start runs" : "queued: waiting for the queue to look at it");
      out.push({ id: r.id, agentId: r.agentId, taskId: r.taskId, state: "queued", pid: null, startedAt: null, tail: [], note, place: w?.place ?? null, plan: Boolean(w?.plan), via: r.via ?? null, batchId: r.batchId ?? null });
    }
  } catch (e) { console.error("run:list", e.message); }
  return out;
});
// Start fixing: a department work queue (core/runtime.mjs startQueue, as the founder); the pump starts it.
handle("switchyard:queue:start", async (o) => {
  if (SMOKE && !SMOKE_WRITES) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
  const q = (await core()).runtime.startQueue({ ...LOC, department: str(o && o.department, "department") });
  void pump();
  return q;
});

// The queue (core/runtime.mjs pumpRuns): chained review/rework runs, Start work clicks, department work queues, then
// "auto" departments, as slots free up. Never in smoke runs. Re-run on every log change, when a run ends, when the
// engine becomes ready, and every minute while something waits on a plan window or the engine. Never while the app
// quits: the runs the quit stops are resumed by the next start, so nothing new may start in the engine being stopped.
let pumping = false, pumpAgain = false, swept = null;
async function pump() {
  if (SMOKE || stopping) return;
  if (pumping) { pumpAgain = true; return; }
  pumping = true;
  try {
    do {
      pumpAgain = false;
      const { runtime, harness, store } = await core();
      const snap = store.load(LOC);
      const settings = snap.settings;
      const onHarness = (settings.runtime ?? "harness") === "harness";
      // The master STOP: every live run stops (queued ones are held by pumpRuns), whatever its department; once per engine
      // start, a session the engine itself brought back is aborted too.
      if (settings.autonomyPaused) {
        for (const r of snap.runs.filter((x) => x.live)) { const h = live.get(r.id); if (h) { try { h.stop(runtime.PAUSE_REASON); } catch (e) { console.error("stop", e.message); } } }
        const since = hx.status().state === "ready" ? hx.status().since : null;
        if (since && swept !== since) { swept = since; void sweepSessions(); }
      }
      waiting = await runtime.pumpRuns({
        ...LOC, refused, log: (m) => console.error(m),
        ready: () => !stopping && (!onHarness || hx.status().state === "ready"),   // a pass under way when the quit starts launches nothing more
        // Plan protection: queued runs wait while the run's subscription is at 80% of its 5-hour (else weekly) window.
        planPause: async (agent) => (onHarness && agent ? hx.planPause(harness.providerFor(settings, agent)) : null),
        launch: (r) => launch({ agentId: r.agentId, taskId: r.taskId, runId: r.id }),
      });
      // The founder's answers to connection asks (core/rounds.mjs): a yes opens the app to the agent's department.
      try { await cx.applyAsks(); } catch (e) { console.error("connection asks", e.message); }
      void memx.tick().catch((e) => console.error("memory review", e.message));
    } while (pumpAgain && !stopping);
  } catch (e) { console.error("pump", e.message); }
  finally { pumping = false; }
}
setInterval(() => { if ([...waiting.values()].some((w) => w.plan || /Harness engine|SSD free/.test(w.note))) void pump(); }, 60_000).unref?.();
// runs held for memory start as soon as the Mac has room (a finished run also pumps)
setInterval(() => { if ([...waiting.values()].some((w) => /waiting for memory/.test(w.note))) void pump(); }, 15_000).unref?.();
// rounds (core/rounds.mjs): agents on rounds look for work every hour, day or week, so the queue looks again every five minutes
setInterval(() => void pump(), 5 * 60_000).unref?.();

// After a code run: the Switchyard pushes the task's branch to GitHub (core/workdir.mjs pushTaskBranch). Agents commit in the
// sandbox, which cannot reach the keychain that holds the GitHub login. Recorded as an autonomy.action on the run.
async function pushAfterRun(runId, taskId) {
  if (!taskId || SMOKE) return;
  try {
    const { store, runtime } = await core();
    const snap = store.load(LOC);
    const t = snap.byId.tasks.get(taskId), r = snap.byId.runs.get(runId);
    if (!t?.repos?.length || !r) return;
    for (const p of await runtime.pushTaskBranch({ repos: t.repos, taskId })) {
      if (p.note === "already on GitHub") continue;
      try { store.append({ actor: "system", type: "autonomy.action", data: { runId, agentId: r.agentId, kind: "code", summary: `${p.ok ? "" : "push refused: "}${p.repo}: ${p.note}`.slice(0, 500), target: `${p.repo}:switchyard/${taskId}` } }, LOC); } catch (e) { console.error("push record", e.message); }
    }
  } catch (e) { console.error("pushAfterRun", e.message); }
}

// The work cleaner (core/workdir.mjs cleanWork): merged branches of finished tasks and stale build caches in the shared
// work area, a minute after start and every 6 h; never while stopped, never in a repo a live run holds.
async function cleanWork() {
  if (SMOKE || stopping) return;
  try {
    const { store, runtime } = await core(); const snap = store.load(LOC);
    if (snap.settings.autonomyPaused) return;
    const r = await runtime.cleanWork({ snap, held: (repo) => Boolean(runtime.repoHolder(snap, repo)) });
    if (r.branches.length || r.caches.length || r.errors.length) console.log("work cleaner:", JSON.stringify(r));
  } catch (e) { console.error("work cleaner:", e.message); }
}
setTimeout(() => void cleanWork(), 60_000).unref?.();
setInterval(() => void cleanWork(), 6 * 3_600_000).unref?.();

// switchyard:changed: the event log moved (an agent's CLI, a run, our own append). Debounced; the renderer re-reads.
function watchLog() {
  fs.mkdirSync(STATE, { recursive: true });
  let t = null;
  const fire = () => { clearTimeout(t); t = setTimeout(() => { send("switchyard:changed"); void pump(); }, 150); };
  try { fs.watch(STATE, (_ev, name) => { if (!name || name === "events.jsonl") fire(); }); } catch (e) { console.error("watch", e.message); }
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
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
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

const menu = Menu.buildFromTemplate([
  ...(process.platform === "darwin" ? [{ label: "Switchyard", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { type: "separator" }, { role: "quit" }] }] : []),
  { label: "File", submenu: [{ label: "Import…", accelerator: "CmdOrCtrl+I", click: () => send("switchyard:menu", "import") }, { label: "Export Company…", accelerator: "CmdOrCtrl+Shift+E", click: () => void ex.menuExport() }, { label: "Restore Company from Export…", click: () => send("switchyard:menu", "restore") }, { type: "separator" }, { label: "Open Company…", accelerator: "CmdOrCtrl+Shift+O", click: () => void ex.openCompany() }, ...(process.platform === "darwin" ? [] : [{ type: "separator" }, { role: "quit" }])] },
  { role: "editMenu" },
  { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
  { role: "windowMenu" },
  { role: "help", submenu: [
    { label: "Open Company Folder", click: () => void shell.openPath(HOME) },
    { label: "Third-Party Licenses", click: () => { const f = path.join(process.resourcesPath ?? "", "CREDITS.md"); void shell.openPath(fs.existsSync(f) ? f : path.join(__dirname, "..", "CREDITS.md")); } },
    { type: "separator" },
    { label: "Copy Diagnostics", click: () => { clipboard.writeText(diagnostics()); void dialog.showMessageBox({ type: "info", message: "Diagnostics copied", detail: "Paste them into your message when you report a problem. They hold versions and settings, never your company's content, keys or sign-in." }); } },
  ] },
]);
// What a problem report needs and nothing else: versions and switches, never content, paths inside the company, keys or sign-in.
const diagnostics = () => [`Switchyard ${app.getVersion()} (core ${coreInfo.version})`, `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
  `${process.platform} ${os.release()} ${process.arch}`, `packaged: ${app.isPackaged}`, `company folder: ${HOME === path.join(os.homedir(), "Switchyard") ? "default" : "chosen"}`, `live runs: ${live.size}`, `last error: ${lastError ?? "none"}`].join("\n");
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
        // The Workbench is a separate view over the window: capture it too when it is showing.
        const hv = hx.view();
        if (hv && hv.getVisible?.()) {
          if (process.env.SWITCHYARD_SMOKE_HARNESS_EVAL) console.log(`harness eval ${r}:`, await hv.webContents.executeJavaScript(`(async()=>{try{return JSON.stringify(await (${process.env.SWITCHYARD_SMOKE_HARNESS_EVAL}))}catch(e){return JSON.stringify(String(e))}})()`));
          const himg = await hv.webContents.capturePage(); const hf = file.replace(/\.png$/, "-workbench.png");
          fs.writeFileSync(hf, himg.toPNG()); console.log("smoke:", hf, himg.getSize(), hv.getBounds());
        }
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
app.on("second-instance", () => {
  const w = BrowserWindow.getAllWindows()[0];
  if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
});

app.whenReady().then(() => {
  if (!PRIMARY) return;
  Menu.setApplicationMenu(menu);
  app.setAboutPanelOptions({ applicationName: "Switchyard", applicationVersion: app.getVersion(), version: `core ${coreInfo.version}`, copyright: "A company of AI agents, on your own computer.\n© Mercurial Systems", credits: "Third-party licenses: Help > Third-Party Licenses" });
  if (process.platform === "darwin" && !app.isPackaged && fs.existsSync(ICON)) app.dock?.setIcon(ICON);
  esession.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  core().then(({ runtime }) => console.log(`switchyard: claude CLI ${runtime.resolveClaude() ?? `NOT FOUND, runs will fail: ${runtime.claudeMissing()}`}`), (e) => console.error("switchyard: core failed to load:", e.message));
  if (!SMOKE || SMOKE_WRITES) watchLog();   // smoke runs on the real record read once and never create state/
  void hx.boot().then(() => pump());
  cx.startGateway();
  const win = createWindow();
  if (SMOKE) smoke(win); else void pump();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
// A run without its supervisor could never record run.finished: quitting stops every live run and waits (up to 5 s)
// for each to exit, so core records run.finished before the app goes. A run that outlives that shows as "lost".
// Then the engine stops too (verity-harness stop drains it; about 2.5 s).
let stopping = false, stopped = false;
app.on("before-quit", (e) => {
  ax.stop(); cx.stop(); bx.stop(); ix.stop();
  if (stopped) return;
  e.preventDefault();
  if (stopping) return;
  stopping = true;
  // The reason marks these runs as interrupted, so their work queue runs them again after the restart.
  void core().then(({ runtime }) => { for (const r of live.values()) r.stop(runtime.QUIT_REASON); }, () => { for (const r of live.values()) r.stop(); });
  const t0 = Date.now();
  const t = setInterval(() => {
    if (live.size && Date.now() - t0 <= 5000) return;
    clearInterval(t);
    void hx.shutdown().finally(() => { stopped = true; app.quit(); });
  }, 100);
});
app.on("window-all-closed", () => { if (process.platform !== "darwin" || SMOKE) app.quit(); });

// sessions (Review Room) ------------------------------------------------------------------------------------------
// Which Harness sessions wait on a person now, for the Review Room's Sessions tab: each session's pending question,
// read through the Workbench's own door (verity-harness://app/v0/agents/<id>/question, so harness.cjs's route list and
// token apply; GET only, no write). ids: engine agent ids (run.sessionId), at most 32. -> { sessionId: question text }.
// ponytail: polled by the open tab every few seconds; a push from the run's event stream would replace it.
ipcMain.handle("switchyard:sessions:questions", async (_e, ids) => {
  if (hx.status().state !== "ready" || !Array.isArray(ids)) return {};
  const ses = esession.fromPartition("persist:verity-harness"); const out = {};
  await Promise.all(ids.filter((x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(x)).slice(0, 32).map(async (id) => {
    try {
      const r = await ses.fetch(`verity-harness://app/v0/agents/${id}/question`); if (!r.ok) return;
      const q = (await r.json())?.question;
      if (q?.status === "pending") out[id] = clip([q.context, ...(q.questions ?? []).map((x) => x.question)].filter(Boolean).join(" · "), 300) || "a question";
    } catch { /* not a session, or the engine is busy: no answer this time */ }
  }));
  return out;
});
