// Outside work (core/outside.mjs): the founder's own sessions in Claude Code, Codex, Cursor and Gemini, kept in step
// with this startup's tasks. Host for one startup: it looks for new sessions in the founder's folders every few
// minutes, asks the founder's model what they mean for the open tasks, keeps the proposals, and applies them as the
// founder on a click (or on its own, for the sure ones, when the founder turned that on). It reads; it never writes
// to another app's files, and it never reads Switchyard's own agents' runs.
const { ipcMain, app, dialog, BrowserWindow } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

exports.create = ({ core, LOC, HOME, SMOKE, canWrite, send, afterWrite = () => {}, announce = () => {}, homes = () => [HOME], ask = null, checkMs = 5 * 60_000, gapMs = 15 * 60_000, scratchDirs = [os.tmpdir(), "/tmp", "/private/tmp", "/private/var/folders"] }) => {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg ?? {}));
  let mod = null; const O = () => (mod ??= import(pathToFileURL(path.join(__dirname, "..", "core", "outside.mjs")).href));
  let running = null, step = null, lastError = null, lastRun = 0, folderCache = null; const children = new Set();
  const BATCH = 30, AT_ONCE = 3;   // a long look back is read in batches of sessions, a few at a time
  // never read as "outside": Switchyard's own agents (every startup's folder, the shared work area, this app's data) and scratch folders
  const skip = async () => { let work = null; try { work = (await import(pathToFileURL(path.join(__dirname, "..", "core", "workdir.mjs")).href)).WORK_ROOT; } catch { /* none */ }
    return [...new Set([...homes(), app.getPath("userData"), work, ...scratchDirs].filter(Boolean))]; };
  const push = async () => { try { send("switchyard:outside:update", await view()); } catch (e) { console.error("outside view", e.message); } };

  async function view() {
    if (SMOKE && process.env.SWITCHYARD_SMOKE_OUTSIDE) { try { return JSON.parse(fs.readFileSync(process.env.SWITCHYARD_SMOKE_OUTSIDE, "utf8")); } catch { /* the real view */ } }   // screenshots of a filled sheet
    const o = await O(); const s = o.readState(LOC); const r = o.readReview(LOC);
    const open = r.items.filter((x) => x.state === "open");
    return { on: s.on, folders: s.folders, auto: s.auto, days: s.days, lastSyncAt: s.lastSyncAt, lastCheckAt: s.lastCheckAt, by: r.by ?? null, running: Boolean(running), step, error: lastError,
      summary: r.summary, sessions: r.sessions ?? [], items: [...open, ...r.items.filter((x) => x.state !== "open").slice(-12).reverse()], waiting: open.length, tally: o.tally(open), sources: o.SOURCES, canWrite: Boolean(canWrite) && !SMOKE };
  }

  let stopped = false; const killAll = () => { stopped = true; for (const c of children) { try { c.kill(); } catch { /* gone */ } } };
  // The founder's model reads the digests (one question, no tools). Resolves with its text.
  async function think(prompt) {
    if (ask) return ask(prompt);
    const c = await core(); const claudeBin = c.runtime.resolveClaude(); if (!claudeBin) throw Object.assign(new Error("no model is signed in on this computer"), { noModel: true });
    const cwd = path.join(app.getPath("userData"), "setup"); fs.mkdirSync(cwd, { recursive: true });
    const args = ["-p", prompt, "--output-format", "text", "--model", c.assistant.ASSISTANT_MODEL, "--max-turns", "1", "--permission-mode", "dontAsk",
      "--settings", JSON.stringify({ permissions: { allow: [], deny: ["Bash", "Edit", "Write", "Read", "Grep", "Glob", "NotebookEdit", "WebFetch", "WebSearch"] } }), "--setting-sources", "local", "--strict-mcp-config"];
    const env = { ...c.runtime.agentEnv() }; delete env.SWITCHYARD_AGENT_ID;
    return await new Promise((resolve, reject) => {
      const me = spawn(claudeBin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); children.add(me);
      let out = "", err = "";
      const timer = setTimeout(() => { try { me.kill(); } catch { /* gone */ } reject(new Error("the model took too long")); }, 300_000);
      me.stdout.on("data", (d) => { out += d; if (out.length > 600_000) me.kill(); });
      me.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      me.on("error", (e) => { clearTimeout(timer); children.delete(me); reject(e); });
      me.on("close", (code) => { clearTimeout(timer); children.delete(me); if (stopped) return reject(new Error("stopped")); if (code === 0) resolve(out); else reject(Object.assign(new Error(err.trim().split("\n").pop() || out.trim().split("\n").pop() || `the model stopped (${code})`), { noModel: c.assistant.signedOut(err + out) })); });
    });
  }

  /**
   * Read what is new and say what it means. quiet: a background look (no error shown when there is nothing).
   * -> { read: sessions read, added: new proposals, applied: n, waiting: n, summary }
   */
  function sync({ quiet = false } = {}) {
    if (running) return running;
    if (SMOKE || !canWrite) return Promise.reject(new Error("this window is read-only"));
    running = (async () => {
      const o = await O(); const { store } = await core(); const state = o.readState(LOC);
      if (!state.folders.length) throw new Error("pick the folders this startup's work happens in first");
      lastError = null; step = "Looking for new sessions"; void push();
      const g = o.gather(LOC, { state, skip: await skip() });
      const now = new Date().toISOString();
      const quiet = (snap0, old, fresh) => o.quietTasks(snap0, { touched: new Set([...old.items.filter((x) => x.state === "open"), ...fresh].map((x) => x.taskId).filter(Boolean)) });
      if (!g.sessions.length) { if (state.lastSyncAt && !g.waiting) { const old = o.readReview(LOC); const q = quiet(store.load(LOC), old, []); const r = o.mergeReview(old, { summary: old.summary, items: q }, [], { by: old.by ?? "model", now }); if (r.added) o.writeReview(LOC, { ...r, sessions: old.sessions ?? [] }); }
        o.writeState(LOC, { ...state, files: g.files, lastCheckAt: now, lastSyncAt: state.lastSyncAt ?? (g.waiting ? null : now) }); return { read: 0, added: 0, applied: 0, waiting: o.readReview(LOC).items.filter((x) => x.state === "open").length, stillWorking: g.waiting, summary: "" }; }
      lastRun = Date.now();
      const snap = store.load(LOC);
      step = `Reading ${g.sessions.length} ${g.sessions.length === 1 ? "session" : "sessions"} against ${snap.tasks.filter((t) => !["done", "cancelled"].includes(t.status)).length} open tasks`; void push();
      let fresh, by = "model"; stopped = false;
      try {
        const batches = []; for (let i = 0; i < g.sessions.length; i += BATCH) batches.push(g.sessions.slice(i, i + BATCH));
        const parts = new Array(batches.length); let next = 0, doneN = 0;
        const worker = async () => { while (next < batches.length) { const k = next++; parts[k] = o.parseReconcile(await think(o.reconcilePrompt(snap, batches[k])), snap, batches[k]); doneN++;
          if (batches.length > 1) { step = `Read ${Math.min(doneN * BATCH, g.sessions.length)} of ${g.sessions.length} sessions`; void push(); } } };
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, batches.length) }, worker));
        fresh = o.combine(parts);
      } catch (e) { if (!e.noModel) throw e; fresh = o.byWords(snap, g.sessions); by = "words"; }
      const before = o.readReview(LOC); fresh.items.push(...quiet(snap, before, fresh.items));
      const review = o.mergeReview(before, fresh, g.sessions, { by, now });
      o.writeReview(LOC, review);
      const p = o.outsidePaths(LOC); fs.writeFileSync(p.latest, `# Outside work, read ${now}\n\n${fresh.summary}\n\n${g.sessions.map((s) => `## ${o.sessionLabel(s)}, ${s.updatedAt}${s.title ? `: ${s.title}` : ""}\n\n${o.digest(s, 4000)}`).join("\n\n")}\n`);
      o.writeState(LOC, { ...state, files: g.files, lastSyncAt: now, lastCheckAt: now });
      // on its own: only what the model was sure of, and never a task thrown out
      let applied = 0;
      if (state.auto && by === "model") { const ids = review.items.filter((x) => x.state === "open" && x.sure && !["outdated", "stale"].includes(x.kind)).map((x) => x.id); if (ids.length) applied = (await apply({ ids, auto: true })).filter((x) => x.ok).length; }
      const open = o.readReview(LOC).items.filter((x) => x.state === "open");
      if (review.added && (open.length || applied)) announce(`Your work outside Switchyard${review.sessions.length ? ` (${[...new Set(review.sessions.map((s) => o.SOURCES[s.source] ?? s.source))].join(", ")})` : ""}: ${fresh.summary}${applied ? `\n\nApplied on its own: ${applied}.` : ""}${open.length ? `\n\nWaiting for you: ${o.tally(open)}. Say "sync" to go through them here, or open Home.` : ""}`);
      return { read: g.sessions.length, added: review.added, applied, waiting: open.length, stillWorking: g.waiting, summary: fresh.summary };
    })().catch((e) => { if (!quiet || !/pick the folders/.test(e.message)) lastError = String(e.message ?? e); throw e; }).finally(() => { running = null; step = null; void push(); });
    return running;
  }

  /** Carries out proposals as the founder. -> [{ id, ok, note, line }] */
  async function apply({ ids, auto = false }) {
    if (SMOKE || !canWrite) throw new Error("this window is read-only");
    const o = await O(); const { store } = await core(); const r = o.readReview(LOC); const out = [];
    for (const id of [].concat(ids ?? [])) {
      const it = r.items.find((x) => x.id === id && x.state === "open"); if (!it) continue;
      try { const notes = []; for (const ev of o.toEvents(it, store.load(LOC))) { const e = store.append({ actor: store.founderId(LOC.home), type: ev.type, data: ev.data }, LOC); notes.push(e.data?.id ?? ev.type); }
        Object.assign(it, { state: "applied", appliedAt: new Date().toISOString(), note: notes.join(", "), auto }); out.push({ id, ok: true, note: it.note, line: o.itemLine(it) }); }
      catch (e) { const gone = /already|is gone/.test(e.message); Object.assign(it, gone ? { state: "dismissed", note: e.message } : { failed: e.message }); out.push({ id, ok: false, note: e.message, line: o.itemLine(it) }); }
    }
    o.writeReview(LOC, r); if (out.some((x) => x.ok)) afterWrite(); void push();
    return out;
  }
  async function dismiss({ ids }) {
    if (SMOKE || !canWrite) throw new Error("this window is read-only");
    const o = await O(); const r = o.readReview(LOC); const set = new Set([].concat(ids ?? []));
    for (const it of r.items) if (set.has(it.id) && it.state === "open") Object.assign(it, { state: "dismissed", dismissedAt: new Date().toISOString() });
    o.writeReview(LOC, r); void push(); return true;
  }

  handle("switchyard:outside:state", view);
  // the folders the founder's agents worked in lately, for the picker (a scan of every session folder: kept for a minute)
  handle("switchyard:outside:folders", async () => {
    if (folderCache && Date.now() - folderCache.at < 60_000) return folderCache.list;
    const o = await O(); const list = o.activeFolders({ days: 45, skip: await skip() }); folderCache = { at: Date.now(), list }; return list;
  });
  handle("switchyard:outside:pick", async () => {
    const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0], { title: "A folder this startup's work happens in", properties: ["openDirectory", "multiSelections"] });
    return r.canceled ? [] : r.filePaths;
  });
  handle("switchyard:outside:set", async ({ folders, auto, days, on }) => {
    if (SMOKE || !canWrite) throw new Error("this window is read-only");
    const o = await O(); const s = o.readState(LOC);
    if (Array.isArray(folders)) { const bad = await skip(); s.folders = [...new Set(folders.map((f) => path.resolve(String(f))).filter((f) => fs.existsSync(f) && !bad.some((b) => f === path.resolve(b))))].slice(0, 40); }
    if (typeof auto === "boolean") s.auto = auto;
    if ([7, 14, 30, 60].includes(days)) s.days = days;
    if (typeof on === "boolean") s.on = on;
    o.writeState(LOC, s); void push(); return view();
  });
  handle("switchyard:outside:sync", async () => { sync().catch(() => { /* shown in the view */ }); return true; });
  handle("switchyard:outside:apply", apply);
  handle("switchyard:outside:dismiss", dismiss);
  handle("switchyard:outside:stop", async () => { killAll(); return true; });

  // every few minutes: is there anything new? (file sizes only; the model is asked at most every gapMs)
  let timer = null;
  async function tick() {
    if (SMOKE || !canWrite || running) return;
    try {
      const o = await O(); const s = o.readState(LOC); if (!s.on || !s.folders.length || Date.now() - lastRun < gapMs) return;
      const since = s.lastSyncAt ? Date.parse(s.lastSyncAt) - 3_600_000 : Date.now() - s.days * 86_400_000;
      if (!o.findSessions({ since, folders: s.folders }).some((f) => f.size > (s.files[f.file] ?? 0) && Date.now() - f.mtimeMs >= 120_000)) return;
      await sync({ quiet: true });
    } catch (e) { console.error("outside:", e.message); }
  }
  const start = () => { if (!timer && !SMOKE) { timer = setInterval(() => void tick(), checkMs); timer.unref?.(); setTimeout(() => void tick(), 20_000).unref?.(); } };
  const stop = () => { if (timer) clearInterval(timer); timer = null; killAll(); };
  return { view, sync, apply, dismiss, tick, start, stop };
};
