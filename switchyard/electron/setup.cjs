// First run (core/setup.mjs): a Switchyard folder with no company yet. The renderer shows the setup screens; these
// handlers draft the company from the founder's answers, optionally ask a signed-in Claude to tailor it, and create it.
// The setup core is always the app's own copy: a new folder has no switchyard/core of its own.
const { ipcMain, app } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

exports.create = ({ core, LOC, HOME, canWrite, send }) => {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
  let modp = null;
  const mod = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "setup.mjs")).href));
  const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
  let tailoring = null;

  const needsSetup = () => !fs.existsSync(path.join(HOME, "org", "roster.json"));

  handle("switchyard:setup:options", async () => {
    const [s, c] = await Promise.all([mod(), core()]);
    let pendingName = null; try { pendingName = JSON.parse(fs.readFileSync(path.join(HOME, ".switchyard-new.json"), "utf8")).name ?? null; } catch { /* the first company */ }
    return { ...s.options(), home: HOME, needsSetup: needsSetup(), pendingName, claude: Boolean(c.runtime.resolveClaude()), user: os.userInfo().username };
  });
  handle("switchyard:setup:draft", async (answers) => (await mod()).draftOrg(obj(answers)));

  // One short, tool-less question to Claude: which departments and roles fit this company. Any failure falls back to
  // the built-in draft in the renderer, so setup never depends on it.
  handle("switchyard:setup:tailor", async (answers) => {
    const [s, c] = await Promise.all([mod(), core()]);
    const claudeBin = c.runtime.resolveClaude();
    if (!claudeBin) throw new Error("Claude is not signed in on this computer");
    if (tailoring) { try { tailoring.kill(); } catch { /* gone */ } }
    const cwd = path.join(app.getPath("userData"), "setup"); fs.mkdirSync(cwd, { recursive: true });
    const args = ["-p", s.tailorPrompt(obj(answers)), "--output-format", "text", "--model", c.assistant.ASSISTANT_MODEL, "--max-turns", "1",
      "--permission-mode", "dontAsk", "--settings", JSON.stringify({ permissions: { allow: [], deny: ["Bash", "Edit", "Write", "Read", "Grep", "Glob", "NotebookEdit", "WebFetch", "WebSearch"] } }), "--setting-sources", "local", "--strict-mcp-config"];
    const env = { ...c.runtime.agentEnv() }; delete env.SWITCHYARD_AGENT_ID;
    const text = await new Promise((resolve, reject) => {
      const child = spawn(claudeBin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); tailoring = child;
      let out = "", err = "";
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error("the assistant took too long")); }, 150_000);
      child.stdout.on("data", (d) => { out += d; if (out.length > 200_000) child.kill(); });
      child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => { clearTimeout(timer); if (tailoring === child) tailoring = null; code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `the assistant stopped (${code})`)); });
    });
    return s.parseTailored(text, obj(answers));
  });

  handle("switchyard:setup:create", async (plan) => {
    if (!canWrite) throw new Error("this window cannot create a company (a smoke run on the real folder)");
    const [s, c] = await Promise.all([mod(), core()]);
    fs.mkdirSync(HOME, { recursive: true });
    const r = s.createWorkspace(HOME, obj(plan), { cli: { exe: process.execPath, script: path.join(__dirname, "..", "cli", "switchyard.mjs"), asNode: true } });
    const goal = String(r.plan.goal ?? "").trim();
    if (goal) {
      try { c.store.append({ actor: c.store.founderId(HOME), type: "goal.created", data: { title: goal.length > 90 ? `${goal.slice(0, 87)}…` : goal, outcome: goal, level: "company", note: "set at setup" } }, LOC); }
      catch (e) { console.error("setup: first goal not recorded:", e.message); }
    }
    send("switchyard:changed");
    return { company: r.roster.company, departments: r.roster.departments.length, agents: r.roster.agents.length, files: r.written, home: HOME };
  });

  return { needsSetup };
};
