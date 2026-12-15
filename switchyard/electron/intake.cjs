// electron/intake.cjs — what the founder brings in, and the company's own drive. The renderer picks or drops files,
// folders and zips (or names a GitHub repository); core/intake.mjs takes them in safely and proposes what to do; the
// founder's click applies it: imported agents join the roster, each department gets its files as owned tasks, and a
// department nobody covers yet is created with its managers, who then hire their own team.
// Nothing imported is ever run. The assistant's sorting is optional: without a signed-in model the built-in sorting stands.
const { ipcMain, app, dialog, shell, BrowserWindow } = require("electron");
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

exports.create = ({ core, LOC, HOME, canWrite, send, afterWrite = () => {}, which = async () => null }) => {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
  const own = (f) => import(pathToFileURL(path.join(__dirname, "..", "core", f)).href);
  let mods = null;
  const M = () => (mods ??= Promise.all([own("intake.mjs"), own("drive.mjs"), own("setup.mjs"), own("jobs.mjs")]).then(([intake, drive, setup, jobs]) => ({ intake, drive, setup, jobs })));
  const hasCompany = () => fs.existsSync(path.join(HOME, "org", "roster.json"));
  const roster = () => JSON.parse(fs.readFileSync(path.join(HOME, "org", "roster.json"), "utf8"));
  const guard = () => { if (!canWrite) throw new Error("this window cannot change the company (a smoke run on the real folder)"); };
  let thinking = null;

  // What the renderer shows for one import: the manifest's counts, what was left out, and the plan.
  async function view(m) {
    const { intake } = await M();
    const base = { id: m.id, name: m.name, at: m.at, files: m.files.map((f) => ({ path: f.path, kind: f.kind, size: f.size })), skipped: m.skipped, ignored: m.ignored, bytes: m.bytes, applied: m.applied ?? null, folder: path.join(intake.importsDir(HOME), m.id) };
    if (!hasCompany()) {
      // No company yet: say which kinds of work the files hold, so setup can start from them.
      const found = {}; for (const f of m.files) { const p = intake.placeFile(f, { departments: [], agents: [] }); if (p.fn) found[p.fn] = (found[p.fn] ?? 0) + 1; }
      return { ...base, plan: null, functions: Object.entries(found).sort((a, b) => b[1] - a[1]).map(([fn, n]) => ({ fn, lib: intake.FUNCTIONS[fn].lib, name: intake.FUNCTIONS[fn].name, files: n })) };
    }
    const r = roster(); const plan = intake.planImport(HOME, m, r);
    return { ...base, plan: {
      smart: plan.smart, unsorted: plan.unsorted,
      agents: plan.agents.map((a) => ({ key: a.key, name: a.name, title: a.title, department: a.department, files: a.files.length, persona: a.persona.slice(0, 600) })),
      departments: plan.departments.map((d) => ({ id: d.id, name: d.name, files: d.files, tasks: d.tasks.map((t) => ({ title: t.title, outcome: t.outcome })) })),
      suggest: plan.suggest.map((s) => ({ key: s.key, name: s.name, smart: s.smart, files: s.files, mission: s.spec.mission, lead: s.spec.lead?.title, teams: (s.spec.teams ?? []).map((t) => ({ title: t.title, roles: (t.roles ?? []).map((x) => x.title) })), tasks: s.tasks.map((t) => ({ title: t.title, outcome: t.outcome })) })),
    } };
  }

  handle("switchyard:intake:pick", async (o) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const r = await dialog.showOpenDialog(win, { title: "Import into Switchyard", buttonLabel: "Import", message: "Choose files, folders or a zip. Nothing is run; programs and keys are left out.",
      properties: o?.folders === false ? ["openFile", "multiSelections"] : ["openFile", "openDirectory", "multiSelections"] });
    return r.canceled ? [] : r.filePaths;
  });
  handle("switchyard:intake:stage", async (o) => {
    guard();
    const paths = (Array.isArray(o?.paths) ? o.paths : []).map(String).filter((p) => path.isAbsolute(p)).slice(0, 60);
    if (!paths.length) throw new Error("nothing was chosen");
    const { intake, drive } = await M();
    // A whole exported company is not material for this one: it is restored on a new, empty Switchyard.
    if (paths.length === 1 && /\.zip$/i.test(paths[0])) { const arch = await import(pathToFileURL(path.join(__dirname, "..", "core", "archive.mjs")).href); if (arch.isExport(paths[0])) throw new Error("This is a whole exported company, not material for this one. Restore it with File > Restore Company from Export…."); }
    drive.ensureDrive(HOME);
    const m = intake.stageImport({ home: HOME, sources: paths, name: typeof o?.name === "string" ? o.name : null });
    send("switchyard:intake:changed");
    return view(m);
  });
  handle("switchyard:intake:list", async () => (await M()).intake.listImports(HOME));
  handle("switchyard:intake:show", async (id) => { const { intake } = await M(); return view(intake.readManifest(HOME, String(id))); });

  // ---------------------------------------------------------------- a GitHub repository, read (never cloned, never run)
  const ghBin = which("gh").catch(() => null);
  async function gh(apiPath, raw = false) {
    const headers = { "user-agent": "switchyard-desktop", accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json" };
    let r = null; try { r = await fetch(`https://api.github.com/${apiPath}`, { headers, signal: AbortSignal.timeout(20_000) }); } catch { /* fall through to the founder's own gh */ }
    if (r?.ok) return raw ? r.text() : r.json();
    const bin = await ghBin;   // a private repository: the founder's own signed-in `gh` reads it; Switchyard never sees the login
    if (!bin) throw new Error(r?.status === 404 ? "that repository was not found (if it is private, sign in to the GitHub command line: gh auth login)" : r?.status === 403 ? "GitHub is limiting requests from this network; try again in a few minutes" : "GitHub could not be reached");
    const out = await new Promise((resolve, reject) => execFile(bin, ["api", apiPath, "-H", `Accept: ${headers.accept}`], { maxBuffer: 24 * 1024 * 1024, timeout: 30_000 }, (e, so, se) => (e ? reject(new Error(String(se || e.message).trim().split("\n").pop().slice(0, 200))) : resolve(so))));
    return raw ? out : JSON.parse(out);
  }
  handle("switchyard:intake:github", async (o) => {
    guard();
    const m = /(?:github\.com[/:])?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:[/#?].*)?$/.exec(String(o?.url ?? "").trim());
    if (!m) throw new Error("give a repository like github.com/owner/name");
    const [, owner, repo] = m; const base = `repos/${owner}/${repo}`;
    const info = await gh(base);
    const tree = await gh(`${base}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`).catch(() => ({ tree: [] }));
    const blobs = (tree.tree ?? []).filter((t) => t.type === "blob");
    const rank = (p) => (/^readme/i.test(p) ? 0 : !p.includes("/") ? 1 : /^(docs?|documentation|specs?|design|rfcs?|adr|notes|plans?|roadmap)\//i.test(p) ? 2 : 3);
    const docs = blobs.filter((b) => /\.(md|markdown|txt|rst|csv)$/i.test(b.path) && (b.size ?? 0) < 300_000 && !/(^|\/)(node_modules|vendor|dist|build|\.github)\//.test(b.path)).sort((a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length).slice(0, 60);
    const texts = [];
    for (let i = 0; i < docs.length; i += 6) {
      const got = await Promise.all(docs.slice(i, i + 6).map((d) => gh(`${base}/contents/${d.path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(info.default_branch)}`, true).then((text) => ({ path: `${repo}/${d.path}`, text }), () => null)));
      texts.push(...got.filter(Boolean));
    }
    const top = [...new Set(blobs.map((b) => b.path.split("/")[0]))].slice(0, 80);
    const langs = await gh(`${base}/languages`).catch(() => ({}));
    texts.unshift({ path: `${repo}/REPOSITORY.md`, text: [`# ${info.full_name}`, "", info.description ?? "", "", `- Address: ${info.html_url}`, `- Main branch: ${info.default_branch}`, `- Languages: ${Object.keys(langs).slice(0, 8).join(", ") || "not reported"}`, `- Files: ${blobs.length}`, `- Open issues: ${info.open_issues_count ?? 0}`, info.homepage ? `- Site: ${info.homepage}` : null, "", "## Top of the repository", "", ...top.map((t) => `- ${t}`), "", "This is a summary Switchyard wrote from the repository's own listing. The code itself was not copied; documents were."].filter((x) => x != null).join("\n") });
    const { intake, drive } = await M(); drive.ensureDrive(HOME);
    const man = intake.stageTexts({ home: HOME, name: info.full_name, texts });
    send("switchyard:intake:changed");
    return view(man);
  });

  // ---------------------------------------------------------------- the assistant reads it (optional)
  handle("switchyard:intake:think", async (id) => {
    guard();
    const [{ intake }, c] = await Promise.all([M(), core()]);
    const m = intake.readManifest(HOME, String(id)); const r = roster();
    const claudeBin = c.runtime.resolveClaude(); if (!claudeBin) throw new Error("the assistant needs Claude signed in on this computer; the built-in sorting is used instead");
    if (thinking) { try { thinking.kill(); } catch { /* gone */ } }
    const skip = new Set(intake.findAgents(HOME, m, r).flatMap((a) => a.files));
    const cwd = path.join(app.getPath("userData"), "setup"); fs.mkdirSync(cwd, { recursive: true });
    const args = ["-p", intake.thinkPrompt(m, r, { skip }), "--output-format", "text", "--model", c.assistant.ASSISTANT_MODEL, "--max-turns", "1", "--permission-mode", "dontAsk",
      "--settings", JSON.stringify({ permissions: { allow: [], deny: ["Bash", "Edit", "Write", "Read", "Grep", "Glob", "NotebookEdit", "WebFetch", "WebSearch"] } }), "--setting-sources", "local", "--strict-mcp-config"];
    const env = { ...c.runtime.agentEnv() }; delete env.SWITCHYARD_AGENT_ID;
    const text = await new Promise((resolve, reject) => {
      const child = spawn(claudeBin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); thinking = child;
      let out = "", err = "";
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error("the assistant took too long; the built-in sorting stands")); }, 180_000);
      child.stdout.on("data", (d) => { out += d; if (out.length > 400_000) child.kill(); });
      child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => { clearTimeout(timer); if (thinking === child) thinking = null; code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `the assistant stopped (${code})`)); });
    });
    m.smart = intake.parseThought(text, m, r);
    intake.writeManifest(HOME, m);
    return view(m);
  });

  // ---------------------------------------------------------------- do it
  // choice = { id, agents: [{ key, department? }], departments: [ids that get their tasks], create: [suggest keys] }
  handle("switchyard:intake:apply", async (choice) => {
    guard();
    if (!hasCompany()) throw new Error("set up the company first");
    const [{ intake, setup }, c] = await Promise.all([M(), core()]);
    const m = intake.readManifest(HOME, String(choice?.id));
    const plan = intake.planImport(HOME, m, roster());
    const done = { departments: [], agents: [], tasks: [], errors: [] };
    const founder = (type, data) => c.store.append({ actor: c.store.founderId(HOME), type, data }, LOC);
    const task = (t, department, ownerId) => { try { const ev = founder("task.created", { title: t.title, outcome: t.outcome, doneCriteria: t.doneCriteria, department, ownerId, priority: "P2" }); done.tasks.push({ id: ev.data.id, title: t.title, department }); } catch (e) { done.errors.push(`${t.title}: ${e.message}`); } };

    // 1. departments nobody covers yet: an executive and managers. The managers hire their own team.
    for (const key of (Array.isArray(choice.create) ? choice.create : []).map(String)) {
      const s = plan.suggest.find((x) => x.key === key); if (!s) continue;
      try {
        const r = setup.addDepartment(HOME, s.spec, { staffed: false });
        done.departments.push({ id: r.department.id, name: r.department.name, people: r.agents.length });
        for (const mgr of r.agents.filter((a) => a.level === "manager")) {
          const roles = r.wanted[mgr.id] ?? [];
          task({ title: `Staff your team: hire the people ${mgr.title.replace(/ Manager$/i, "")} needs`, outcome: `Your team has the people its work needs, each hired with a clear title and what they own. Read the tasks and files waiting for ${r.department.name} first, then hire with: switchyard hire --title "<role>" --focus "<what they own>".${roles.length ? ` Roles to consider: ${roles.map((x) => `${x.title} (${x.focus})`).join("; ")}.` : ""} Hire only who the work in front of you needs.`, doneCriteria: ["Each hire has a title and a focus that match real work waiting for the team", "Nobody was hired for work that does not exist yet", "A short note says who was hired and why"] }, r.department.id, mgr.id);
        }
        for (const t of s.tasks) task(t, r.department.id, r.department.executive);
      } catch (e) { done.errors.push(`${s.name}: ${e.message}`); }
    }
    // 2. the agents someone packaged
    for (const pick of Array.isArray(choice.agents) ? choice.agents : []) {
      const a = plan.agents.find((x) => x.key === pick?.key); if (!a) continue;
      try {
        const department = roster().departments.some((d) => d.id === pick.department) ? pick.department : a.department;
        const first = a.persona.split(/\n/).map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find((l) => l.length > 20) ?? "";
        const r = setup.hireAgent(HOME, { name: a.name, title: a.title || "Specialist", focus: a.title ? first.slice(0, 180) || a.title : first.slice(0, 180) || "the work described in your persona", department, level: "employee", persona: a.persona, source: `import ${m.id}` });
        // their own files come along as reference (documents only; an import never holds a program, and nothing is run)
        const dest = path.join(HOME, r.agent.dir, "imported");
        for (const rel of a.files.slice(0, 200)) { try { const to = path.join(dest, rel.split("/").slice(a.dir ? a.dir.split("/").length : 0).join("/") || path.basename(rel)); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(intake.fileAbs(HOME, m.id, rel), to, fs.constants.COPYFILE_EXCL); } catch { /* skip that file */ } }
        done.agents.push({ id: r.agent.id, name: r.agent.name, title: r.agent.title, department: r.department.name, boss: r.boss.name });
      } catch (e) { done.errors.push(`${a.name}: ${e.message}`); }
    }
    // 3. each department's files, as work its executive owns
    const now = roster();
    for (const id of (Array.isArray(choice.departments) ? choice.departments : []).map(String)) {
      const d = plan.departments.find((x) => x.id === id), dep = now.departments.find((x) => x.id === id); if (!d || !dep) continue;
      for (const t of d.tasks) task(t, id, dep.executive);
    }
    if (done.tasks.length || done.agents.length || done.departments.length) {
      const bits = [done.departments.length ? `${done.departments.length} new department${done.departments.length === 1 ? "" : "s"} (${done.departments.map((d) => d.name).join(", ")})` : null, done.agents.length ? `${done.agents.map((a) => `${a.name} joined ${a.department}`).join("; ")}` : null, done.tasks.length ? `${done.tasks.length} task${done.tasks.length === 1 ? "" : "s"} handed out` : null].filter(Boolean).join(". ");
      try { founder("message.posted", { channel: "townhall", text: `Imported “${m.name}”: ${m.files.length} file${m.files.length === 1 ? "" : "s"}. ${bits}. The files are in the company drive under imports/${m.id}.` }); } catch (e) { done.errors.push(e.message); }
    }
    m.applied = { at: new Date().toISOString(), ...done };
    intake.writeManifest(HOME, m);
    afterWrite(); send("switchyard:changed"); send("switchyard:intake:changed");
    return m.applied;
  });

  // ---------------------------------------------------------------- growing the company by hand
  handle("switchyard:org:library", async () => { const { setup } = await M(); const have = new Set(hasCompany() ? roster().departments.map((d) => d.name.toLowerCase()) : []); return setup.libraryKeys().map((k) => setup.libraryDepartment(k)).filter((d) => !have.has(d.name.toLowerCase())).map((d) => ({ key: d.key, name: d.name, group: d.group, mission: d.mission, lead: d.lead.title, teams: d.teams.map((t) => ({ title: t.title, roles: t.roles.map((r) => r.title) })) })); });
  handle("switchyard:org:addDepartment", async (o) => {
    guard(); const { setup } = await M();
    const spec = o?.key ? setup.libraryDepartment(String(o.key)) : o?.spec; if (!spec) throw new Error("no such department");
    const r = setup.addDepartment(HOME, spec, { staffed: Boolean(o?.staffed) });
    send("switchyard:changed");
    return { id: r.department.id, name: r.department.name, people: r.agents.length };
  });
  // Hire for a job (core/jobs.mjs): mission, first-month goals, an onboarding task and rounds, recorded as the founder.
  handle("switchyard:org:jobs", async () => { const { jobs } = await M(); return hasCompany() ? jobs.jobsFor(roster()) : []; });
  handle("switchyard:org:hireJob", async (o) => {
    guard(); const { jobs } = await M(); const { store } = await core(); const f = roster().ceo?.id ?? "founder";
    const spec = o && typeof o === "object" ? o : {};
    const r = jobs.hireForJob(HOME, { job: spec.job, title: spec.title, mission: spec.mission, goals: spec.goals, watches: spec.watches, department: spec.department, name: spec.name, every: spec.every },
      { by: f, append: (type, data) => store.append({ actor: f, type, data }, LOC) });
    try { store.append({ actor: f, type: "message.posted", data: { channel: `dept:${r.department.id}`, text: `${r.agent.name} joined ${r.department.name} as ${r.agent.title}. Mission: ${r.agent.focus}` } }, LOC); } catch { /* a courtesy */ }
    send("switchyard:changed");
    return { id: r.agent.id, name: r.agent.name, title: r.agent.title, department: r.department.name, boss: r.boss.name, task: r.task };
  });
  handle("switchyard:org:hire", async (o) => { guard(); const { setup } = await M(); const r = setup.hireAgent(HOME, o ?? {}); send("switchyard:changed"); return { id: r.agent.id, name: r.agent.name, boss: r.boss.name, department: r.department.name }; });

  // ---------------------------------------------------------------- the drive
  handle("switchyard:drive:list", async (rel) => { const { drive } = await M(); return drive.listDrive(HOME, typeof rel === "string" ? rel : ""); });
  handle("switchyard:drive:open", async (rel) => (await M()).drive.openDriveFile(HOME, String(rel ?? "")));
  handle("switchyard:drive:usage", async () => { const { drive } = await M(); return { ...drive.driveUsage(HOME), root: drive.driveRoot(HOME) }; });
  handle("switchyard:drive:reveal", async (rel) => { const { drive } = await M(); const { abs } = drive.insideDrive(HOME, String(rel ?? "")); if (fs.existsSync(abs)) shell.showItemInFolder(abs); return true; });

  return { stop: () => { if (thinking) { try { thinking.kill(); } catch { /* gone */ } } } };
};
