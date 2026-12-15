// Export a whole company to one zip and bring one back on a new install (core/archive.mjs does the files).
// This side adds what only the app knows: the sign-in file and its sealed vault, the engine's session history, and
// which folder the app opens next time.
const { ipcMain, app, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

const ENGINE_DBS = ["agent.sqlite", "auto-agent.sqlite"];
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

/** <userData>/home.json: the folder a restore chose for this install ({ home, recent? }), or null. */
exports.readChoice = (file) => {
  try { const j = JSON.parse(fs.readFileSync(file, "utf8")); return j && typeof j.home === "string" && path.isAbsolute(j.home) && fs.existsSync(j.home) ? j : null; } catch { return null; }
};

/** Before the engine starts: move a restored session history into place (the engine's own new files step aside). */
exports.applyPending = (userData) => {
  const from = path.join(userData, "harness.restore");
  if (!fs.existsSync(from)) return null;
  const to = path.join(userData, "harness", "state", "agent"); const aside = path.join(userData, `harness.replaced-${stamp()}`); const moved = [];
  try {
    fs.mkdirSync(to, { recursive: true });
    for (const n of ENGINE_DBS) {
      if (!fs.existsSync(path.join(from, n))) continue;
      for (const x of [n, `${n}-wal`, `${n}-shm`]) { const p = path.join(to, x); if (fs.existsSync(p)) { fs.mkdirSync(aside, { recursive: true }); fs.renameSync(p, path.join(aside, x)); } }
      fs.renameSync(path.join(from, n), path.join(to, n)); moved.push(n);
    }
    fs.rmSync(from, { recursive: true, force: true });
    if (moved.length) console.log(`restore: engine history put back (${moved.join(", ")})`);
  } catch (e) { console.error("restore: engine history not put back:", e.message); }
  return moved;
};

exports.create = ({ SMOKE, HOME, userData, homeFile, canWrite, send, win, coreDir, appInfo, cliOf, vault, running = () => false, switchTo = null, known = null }) => {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
  let modp = null;
  const A = () => (modp ??= import(pathToFileURL(path.join(coreDir, "archive.mjs")).href));
  const setup = () => import(pathToFileURL(path.join(coreDir, "setup.mjs")).href);
  const hasCompany = (dir) => fs.existsSync(path.join(dir, "org", "roster.json"));
  const pretty = (p) => (p.startsWith(os.homedir() + path.sep) ? `~/${p.slice(os.homedir().length + 1)}` : p);
  let busy = false;

  // The engine keeps its sessions in two database files. Copy each with its journal, fold the journal in on the copy and
  // check it; a copy that does not check out is left out rather than carried damaged.
  function engineCopies(tmp) {
    const out = []; const dir = path.join(userData, "harness", "state", "agent");
    let sqlite = null; try { sqlite = require("node:sqlite"); } catch { /* this build has none: the plain copy is checked by size only */ }
    for (const n of ENGINE_DBS) {
      const src = path.join(dir, n); if (!fs.existsSync(src)) continue;
      try {
        const dst = path.join(tmp, n);
        for (const x of ["", "-wal", "-shm"]) if (fs.existsSync(src + x)) fs.copyFileSync(src + x, dst + x);
        if (sqlite) {
          const db = new sqlite.DatabaseSync(dst);
          try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); const ok = db.prepare("PRAGMA quick_check").get(); if (Object.values(ok ?? {})[0] !== "ok") throw new Error("the copy did not pass its check"); } finally { db.close(); }
        } else if (fs.existsSync(dst + "-wal") && fs.statSync(dst + "-wal").size > 0) continue;   // a journal we cannot fold in
        out.push({ name: `app/harness/${n}`, abs: dst, note: "the engine's session history" });
      } catch (e) { console.error(`export: engine history ${n} left out:`, e.message); }
    }
    return out;
  }

  async function doExport(out) {
    if (busy) throw new Error("an export or a restore is already running");
    busy = true; try { return await exportNow(out); } finally { busy = false; }
  }
  async function exportNow(out) {
    if (!hasCompany(HOME)) throw new Error("there is no company to export yet");
    const tmp = path.join(userData, `export-tmp-${stamp()}`);
    try {
      const a = await A(); fs.mkdirSync(tmp, { recursive: true });
      const extra = [];
      for (const n of ["account.json", "vault.bin"]) { const p = path.join(userData, "account", n); if (fs.existsSync(p)) extra.push({ name: `app/account/${n}`, abs: p, note: n === "vault.bin" ? "sealed by this computer's key vault; it opens only on this computer" : "who is signed in" }); }
      extra.push(...engineCopies(tmp));
      const r = a.exportWorkspace({ home: HOME, out, extra, app: appInfo() });
      return { ...r, file: r.file, pretty: pretty(r.file) };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  const defaultName = async () => {
    let company = "company"; try { company = String(JSON.parse(fs.readFileSync(path.join(HOME, "org", "roster.json"), "utf8")).company || "company"); } catch { /* named plainly */ }
    return `${company.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-") || "company"}-switchyard-export-${new Date().toISOString().slice(0, 10)}.zip`;
  };
  function freeName(p) { if (!fs.existsSync(p)) return p; const ext = path.extname(p), base = p.slice(0, -ext.length); for (let i = 2; i < 200; i++) if (!fs.existsSync(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`; throw new Error("too many exports with this name here"); }

  handle("switchyard:archive:plan", async () => {
    const a = await A(); const p = a.planExport(HOME);
    return { home: HOME, files: p.files.length, bytes: p.files.reduce((n, f) => n + f.size, 0), left: p.left.slice(0, 100), suggested: path.join(app.getPath("documents"), await defaultName()) };
  });
  handle("switchyard:archive:export", async (o) => {
    let out = typeof o?.out === "string" && path.isAbsolute(o.out) ? o.out : null;
    if (!out) {
      const r = await dialog.showSaveDialog(win() ?? undefined, { title: "Export this company", defaultPath: path.join(app.getPath("documents"), await defaultName()), filters: [{ name: "Switchyard export", extensions: ["zip"] }] });
      if (r.canceled || !r.filePath) return null; out = r.filePath;
      if (fs.existsSync(out)) fs.rmSync(out);   // the save dialog already asked before replacing
    }
    if (!/\.zip$/i.test(out)) out += ".zip";
    return doExport(out);
  });
  handle("switchyard:archive:reveal", async (p) => { if (typeof p === "string" && path.isAbsolute(p) && fs.existsSync(p)) shell.showItemInFolder(p); return true; });

  handle("switchyard:archive:pick", async () => {
    const r = await dialog.showOpenDialog(win() ?? undefined, { title: "Choose a Switchyard export", properties: ["openFile"], filters: [{ name: "Switchyard export", extensions: ["zip"] }] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });

  // Where a restore may land. On a new Switchyard: its own folder, or the folder the export came from. Inside a running
  // company: beside it in a folder of its own (the app switches to it and the current company is untouched), back where it
  // was, or in place of the current company (which is exported and moved aside first, never deleted).
  const slug = (x) => String(x || "company").replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-") || "company";
  const currentCompany = () => { try { return String(JSON.parse(fs.readFileSync(path.join(HOME, "org", "roster.json"), "utf8")).company || ""); } catch { return ""; } };
  const docs = () => (SMOKE && process.env.SWITCHYARD_SMOKE_DOCS) || app.getPath("documents");
  const hasRuns = () => { try { return fs.readdirSync(path.join(HOME, "state", "runs")).some((n) => !n.startsWith(".")); } catch { return false; } };
  function besidePath(company) { const base = path.join(docs(), "Switchyard"); let p = path.join(base, slug(company)); for (let i = 2; fs.existsSync(p) && i < 300; i++) p = path.join(base, `${slug(company)}-${i}`); return p; }
  function targets(m) {
    const has = hasCompany(HOME); const pinned = Boolean(process.env.SWITCHYARD_HOME);   // a window started on a named folder stays on it
    const list = [];
    if (!has) list.push({ id: "here", path: HOME, pretty: pretty(HOME), ok: true, why: null });
    const from = typeof m.home === "string" && path.isAbsolute(m.home) ? path.resolve(m.home) : null;
    if (from && from !== path.resolve(HOME) && !pinned && from.startsWith(os.homedir() + path.sep) && !from.includes(".app/") && !hasCompany(from)) {
      let parentOk = false; try { parentOk = fs.statSync(path.dirname(from)).isDirectory(); } catch { /* the place it lived is not on this computer */ }
      if (parentOk) list.push({ id: "origin", path: from, pretty: pretty(from), ok: true, why: null, same: true });
    }
    if (has && !pinned) { const p = besidePath(m.summary?.company); list.push({ id: "beside", path: p, pretty: pretty(p), ok: true, why: null }); }
    if (has) { const work = running(); list.push({ id: "replace", path: HOME, pretty: pretty(HOME), ok: !work, why: work ? "agents are working right now: stop everything first" : null, replace: true }); }
    return list;
  }
  handle("switchyard:archive:inspect", async (file) => {
    if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("no file was chosen");
    const a = await A(); const v = a.inspectExport(file);
    return { ...v, targets: targets(v), needsSetup: !hasCompany(HOME), current: hasCompany(HOME) ? { company: currentCompany(), home: HOME, pretty: pretty(HOME), hasRuns: hasRuns() } : null, history: (v.appFiles ?? []).some((f) => ENGINE_DBS.includes(path.basename(f))) };
  });

  const writeChoice = (home) => {
    let old = {}; try { old = JSON.parse(fs.readFileSync(homeFile, "utf8")) ?? {}; } catch { /* first choice */ }
    const recent = [home, HOME, ...(Array.isArray(old.recent) ? old.recent : [])].filter((p, i, xs) => typeof p === "string" && xs.indexOf(p) === i && hasCompany(p)).slice(0, 12);
    fs.mkdirSync(path.dirname(homeFile), { recursive: true });
    fs.writeFileSync(homeFile, JSON.stringify({ home, recent, changedAt: new Date().toISOString() }, null, 1) + "\n", { mode: 0o600 });
  };
  // In place when the app can (main.cjs switchTo: no restart); a restart only where it cannot.
  const relaunchSoon = (dir = null) => { if (switchTo && dir) { setTimeout(() => void switchTo(dir).catch((e) => console.error("switch", e.message)), 300); return; } setTimeout(() => { app.relaunch(); app.quit(); }, 2500); };

  handle("switchyard:archive:restore", async (o) => {
    if (!canWrite) throw new Error("this window cannot restore a company (a smoke run on the real folder)");
    if (busy) throw new Error("an export or a restore is already running");
    const file = String(o?.file ?? ""); if (!path.isAbsolute(file)) throw new Error("no file was chosen");
    busy = true;
    try {
      const a = await A(); const s = await setup(); const v = a.inspectExport(file);
      const had = hasCompany(HOME); const pinned = Boolean(process.env.SWITCHYARD_HOME);
      const wantHistory = !had || o?.history === true;   // with a company already open, its engine history is only swapped when the founder says so
      const want = ["here", "origin", "beside", "replace"].includes(o?.target) ? o.target : had ? null : "here";
      const t = targets(v).find((x) => x.id === want); if (!t) throw new Error("choose where the company should go"); if (!t.ok) throw new Error(t.why ?? "that folder cannot take the company");
      const notes = []; let safety = null, aside = null; const moved = [];
      if (t.id === "replace") {
        if (o?.confirm !== true) throw new Error("replacing the company that is open needs your yes");
        // 1. the company that is open is exported first, whole, so nothing about it can be lost
        const was = currentCompany();
        safety = await exportNow(freeName(path.join(docs(), `${slug(was)}-before-restore-${new Date().toISOString().slice(0, 10)}.zip`)));
        // 2. its files step aside into a folder next to this one (moved, never deleted)
        const plan = a.planExport(HOME); const tops = [...new Set([...plan.files.map((f) => f.rel.split("/")[0]), ...plan.dirs.map((d) => d.split("/")[0])])];
        aside = `${HOME}-replaced-${stamp()}`; fs.mkdirSync(aside);
        try { for (const top of tops) { fs.renameSync(path.join(HOME, top), path.join(aside, top)); moved.push(top); } }
        catch (e) { for (const top of moved.reverse()) { try { fs.renameSync(path.join(aside, top), path.join(HOME, top)); } catch { /* reported below */ } } try { fs.rmdirSync(aside); } catch { /* not empty: left for the founder */ } throw new Error(`the open company could not be moved aside (${e.message}); nothing was changed`); }
        notes.push(`${was || "The company that was open"} was exported to ${safety.pretty} and its files were moved to ${pretty(aside)}.`);
      }
      const staging = path.join(userData, `restore-staging-${stamp()}`);
      const cli = cliOf(); let r;
      try {
        // back in the folder that also holds the product's code, the company's own launcher (which runs that code) is kept as it was
        r = a.restoreWorkspace({ file, home: t.path, appDir: !had || wantHistory ? staging : null, launcher: (home) => (fs.existsSync(path.join(home, "switchyard", "cli", "switchyard.mjs")) ? null : s.launcherText(home, cli)) });
      } catch (e) {
        if (t.id === "replace") {
          // put the open company back exactly as it was; whatever the failed restore wrote goes into the aside folder
          const partial = path.join(aside, ".failed-restore"); fs.mkdirSync(partial, { recursive: true });
          for (const top of fs.readdirSync(HOME)) { if (moved.includes(top) || (v.tops ?? []).includes(top)) { try { fs.renameSync(path.join(HOME, top), path.join(partial, top)); } catch { /* left */ } } }
          for (const top of moved) { try { fs.renameSync(path.join(aside, top), path.join(HOME, top)); } catch { /* left in the aside folder */ } }
          throw new Error(`${e.message}. The company that was open has been put back as it was.`);
        }
        throw e;
      }
      if (!had) {
        // sign-in: only a vault this computer can open comes back; otherwise the sign-in made on this install stays
        try {
          const acc = path.join(staging, "account");
          if (fs.existsSync(path.join(acc, "account.json")) && !SMOKE) {
            let opens = true;
            if (fs.existsSync(path.join(acc, "vault.bin"))) { try { vault(acc).file("vault.bin").read(); } catch { opens = false; } }
            if (opens) {
              const live = path.join(userData, "account");
              if (fs.existsSync(live)) fs.renameSync(live, path.join(userData, `account.before-restore-${stamp()}`));
              fs.renameSync(acc, live); notes.push("Your sign-in came back with the company.");
            } else notes.push("The export's sign-in was sealed on another computer, so the sign-in on this one is kept.");
          }
        } catch (e) { notes.push(`The sign-in was left as it is (${e.message}).`); }
      } else notes.push("You stay signed in as you are.");
      if (wantHistory) {
        // engine history: put in place before the engine next starts (exports.applyPending); what was there is set aside, not deleted
        try {
          const eng = path.join(staging, "harness"); const hold = path.join(userData, "harness.restore");
          if (fs.existsSync(eng) && fs.readdirSync(eng).some((n) => ENGINE_DBS.includes(n))) { fs.rmSync(hold, { recursive: true, force: true }); fs.renameSync(eng, hold); notes.push(had ? "Its session history returns when the app reopens; the history that was here is set aside in the app's data folder." : "Session history returns when the app reopens."); }
        } catch (e) { notes.push(`Session history was not carried over (${e.message}).`); }
      } else notes.push("This install keeps the session history it has; the export's was not brought in.");
      fs.rmSync(staging, { recursive: true, force: true });
      // which folder the app opens from now on
      if (!pinned && t.id !== "replace") writeChoice(t.path);
      if (had && t.id !== "replace") notes.push(`${currentCompany() || "The company that was open"} is untouched in ${pretty(HOME)}: File > Open Company… switches back to it.`);
      const relaunch = !SMOKE && (had || !pinned || fs.existsSync(path.join(userData, "harness.restore")));
      send("switchyard:changed");
      if (relaunch) relaunchSoon((t.id === "beside" || t.id === "origin") && !fs.existsSync(path.join(userData, "harness.restore")) ? t.path : null);
      return { ...r, target: t, notes, relaunch, pretty: pretty(t.path), safety: safety ? safety.pretty : null, aside: aside ? pretty(aside) : null };
    } finally { busy = false; }
  });

  // File > Open Company…: point this install at another company folder on this computer.
  async function openCompany(dir = null) {
    const w = win() ?? undefined;
    if (process.env.SWITCHYARD_HOME) { await dialog.showMessageBox(w, { type: "info", message: "This window was started on one named folder and stays on it." }); return false; }
    if (!dir) { const r = await dialog.showOpenDialog(w, { title: "Open a company folder", properties: ["openDirectory"], defaultPath: path.dirname(HOME) }); if (r.canceled || !r.filePaths[0]) return false; dir = r.filePaths[0]; }
    dir = path.resolve(dir);
    if (!hasCompany(dir)) { await dialog.showMessageBox(w, { type: "info", message: "That folder holds no Switchyard company", detail: "Choose the folder that has the company's org, departments and state folders in it." }); return false; }
    if (dir === path.resolve(HOME)) return false;
    if (switchTo) { writeChoice(dir); await switchTo(dir); return true; }   // the startup leaving keeps working unless it is stopped
    if (running()) { await dialog.showMessageBox(w, { type: "info", message: "Agents are working right now", detail: "Stop everything first, then switch companies." }); return false; }
    writeChoice(dir); app.relaunch(); app.quit(); return true;
  }
  handle("switchyard:archive:companies", async () => {
    let j = {}; try { j = JSON.parse(fs.readFileSync(homeFile, "utf8")) ?? {}; } catch { /* none yet */ }
    const name = (p) => { try { return String(JSON.parse(fs.readFileSync(path.join(p, "org", "roster.json"), "utf8")).company || ""); } catch { return ""; } };
    let found = []; try { const base = path.join(docs(), "Switchyard"); found = fs.readdirSync(base).map((n) => path.join(base, n)); } catch { /* none yet */ }
    if (known) found = [...known(), ...found];
    const back = (() => { try { return JSON.parse(fs.readFileSync(path.join(HOME, ".switchyard-new.json"), "utf8")).from; } catch { return null; } })();
    return [HOME, ...(Array.isArray(j.recent) ? j.recent : []), ...(back ? [back] : []), ...found].map((p) => (typeof p === "string" ? path.resolve(p) : p)).filter((p, i, xs) => typeof p === "string" && xs.indexOf(p) === i && (hasCompany(p) || p === path.resolve(HOME)))
      .map((p) => ({ path: p, pretty: pretty(p), company: name(p) || (p === path.resolve(HOME) ? "New startup" : path.basename(p)), current: p === path.resolve(HOME) }));
  });
  handle("switchyard:archive:open", async (dir) => openCompany(typeof dir === "string" && path.isAbsolute(dir) ? dir : null));
  // New startup: an empty folder of its own under Documents/Switchyard; the app switches to it and its first-run setup
  // builds the company there. The current company is untouched and stays one click away (companies, open).
  handle("switchyard:archive:create", async (o) => {
    const name = String(o?.name ?? "").trim().slice(0, 80);
    if (!name) throw new Error("name the new startup");
    if (process.env.SWITCHYARD_HOME || !switchTo) throw new Error("this window was started on one named folder and stays on it");
    if (SMOKE) throw new Error("smoke runs don't create companies");
    const dir = besidePath(name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".switchyard-new.json"), JSON.stringify({ name, createdAt: new Date().toISOString(), from: HOME }) + "\n");
    writeChoice(dir, { pendingName: name });
    await switchTo(dir);   // in place: the setup screens open in this window, and the startup leaving keeps working
    return { path: dir, pretty: pretty(dir) };
  });

  // The switchyard CLI asks the open app for an export, so the app's own files travel too. The founder only.
  async function command({ who, op, args = [] }) {
    if (who !== "founder") return { ok: false, error: "only the founder exports the company" };
    try {
      if (op === "export") {
        const out = args[0] && path.isAbsolute(String(args[0])) ? String(args[0]) : freeName(path.join(app.getPath("documents"), await defaultName()));
        const r = await doExport(/\.zip$/i.test(out) ? out : `${out}.zip`);
        return { ok: true, ...r, text: `Exported ${r.summary.company}: ${r.summary.departments} departments, ${r.summary.agents} agents, ${r.files} files, ${(r.bytes / 1048576).toFixed(1)} MB\n${r.file}` };
      }
      return { ok: false, error: `unknown export call "${op}"` };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  // File > Export Company…: the same export, asked for from the menu bar.
  async function menuExport() {
    const w = win() ?? undefined;
    try {
      if (!hasCompany(HOME)) { await dialog.showMessageBox(w, { type: "info", message: "There is no company to export yet." }); return; }
      const r = await dialog.showSaveDialog(w, { title: "Export this company", defaultPath: path.join(app.getPath("documents"), await defaultName()), filters: [{ name: "Switchyard export", extensions: ["zip"] }] });
      if (r.canceled || !r.filePath) return;
      if (fs.existsSync(r.filePath)) fs.rmSync(r.filePath);
      const x = await doExport(/\.zip$/i.test(r.filePath) ? r.filePath : `${r.filePath}.zip`);
      const b = await dialog.showMessageBox(w, { type: "info", message: `${x.summary.company} was exported`, detail: `${x.summary.departments} departments, ${x.summary.agents} agents, ${x.files} files (${(x.bytes / 1048576).toFixed(1)} MB).\n\n${x.pretty}\n\nOn a new Switchyard, choose "Restore a company from an export" on the first screen.`, buttons: ["Show in Finder", "Done"], defaultId: 1 });
      if (b.response === 0) shell.showItemInFolder(x.file);
    } catch (e) { await dialog.showMessageBox(w, { type: "error", message: "The export did not finish", detail: e.message }); }
  }

  /** The next launch opens this startup (main.cjs switchTo). */
  const remember = () => { if (!SMOKE) { try { writeChoice(path.resolve(HOME)); } catch (e) { console.error("remember", e.message); } } };
  return { command, doExport, menuExport, openCompany, remember };
};
