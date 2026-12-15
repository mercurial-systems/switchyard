// The memory review (core/memoryReview.mjs), the app half: gathers what the record cannot hold (the founder's assistant
// chat, the feeds the founder picked in connected apps), asks a tool-less Claude for the changes, checks them and appends
// them. Runs once a day by itself while the Switchyard is not stopped, or now when the founder asks.
// Settings live with this computer's connections: <userData>/memory.json { chat: true, feeds: [{ id, connection, tool, args, label }] }.
const { ipcMain, app } = require("electron");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");

const FEED_CHARS = 6000, MAX_FEEDS = 6;

exports.create = ({ core, LOC, cx, canWrite: writable, send }) => {
  const canWrite = () => (typeof writable === "function" ? writable() : Boolean(writable));
  const file = path.join(app.getPath("userData"), "memory.json");
  const R = (() => { let p = null; return () => (p ??= import(pathToFileURL(path.join(__dirname, "..", "core", "memoryReview.mjs")).href)); })();
  const read = () => { try { const j = JSON.parse(fs.readFileSync(file, "utf8")); return { chat: j.chat !== false, feeds: Array.isArray(j.feeds) ? j.feeds.slice(0, MAX_FEEDS) : [] }; } catch { return { chat: true, feeds: [] }; } };
  const write = (s) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s, null, 2), { mode: 0o600 }); };
  let running = null, lastError = null;

  async function readOnlyTools() {
    const st = await cx.state();
    return st.items.filter((c) => c.enabled && c.status === "ok").map((c) => ({ id: c.id, name: c.name, tools: c.tools.filter((t) => t.readOnly).map((t) => ({ name: t.name, description: t.description })) })).filter((c) => c.tools.length);
  }

  /** The feeds as review items: each picked read-only tool's answer, cut to FEED_CHARS. A feed that fails is skipped. */
  async function feedItems(feeds, until) {
    const st = await cx.state(); const out = [];
    for (const f of feeds) {
      const conn = st.items.find((c) => c.id === f.connection); const t = conn?.tools.find((x) => x.name === f.tool);
      if (!conn || !t?.readOnly) continue;   // reading memory never changes anything in an app
      const r = await cx.use({ who: "founder", connection: f.connection, tool: f.tool, args: f.args ?? {} }).catch((e) => ({ ok: false, error: String(e.message ?? e) }));
      if (!r.ok || !r.text) continue;
      out.push({ ref: `app:${f.id}`, kind: "app", at: until, who: null, whoName: conn.name, where: `${conn.name}${f.label ? ` (${f.label})` : ` ${f.tool}`}`, text: r.text.replace(/\s+/g, " ").slice(0, FEED_CHARS) });
    }
    return out;
  }

  function ask(c, prompt) {
    const claudeBin = c.runtime.resolveClaude();
    if (!claudeBin) return Promise.reject(new Error("Claude is not signed in on this computer"));
    const cwd = path.join(app.getPath("userData"), "memory-review"); fs.mkdirSync(cwd, { recursive: true });
    const args = ["-p", "--output-format", "text", "--model", c.assistant.ASSISTANT_MODEL, "--max-turns", "1", "--permission-mode", "dontAsk",
      "--settings", JSON.stringify({ permissions: { allow: [], deny: ["Bash", "Edit", "Write", "Read", "Grep", "Glob", "NotebookEdit", "WebFetch", "WebSearch"] } }), "--setting-sources", "local", "--strict-mcp-config"];
    const env = { ...c.runtime.agentEnv() }; delete env.SWITCHYARD_AGENT_ID;
    return new Promise((resolve, reject) => {
      const child = spawn(claudeBin, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let out = "", err = "";
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error("the memory review took too long")); }, 300_000);
      child.stdout.on("data", (d) => { out += d; if (out.length > 400_000) child.kill(); });
      child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      child.on("error", (e) => { clearTimeout(timer); reject(e); });
      child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `the review stopped (${code})`)); });
      child.stdin.end(prompt);   // on stdin: the material is too long for a Windows command line
    });
  }

  /** One review. `by` is "system" (the daily run) or the founder's id (Review now). */
  async function review({ by = "system" } = {}) {
    if (running) return running;
    running = (async () => {
      const [c, M] = await Promise.all([core(), R()]);
      const snap = c.store.load(LOC);
      const until = new Date().toISOString();
      const since = M.lastReview(snap)?.until ?? new Date(Date.now() - M.FIRST_LOOKBACK_MS).toISOString();
      const s = read();
      let chat = [];
      if (s.chat) { try { chat = c.assistant.readChat(LOC); } catch { chat = []; } }
      const items = M.capItems([...M.recordItems(snap, since), ...M.chatItems(chat, since, snap.founderId), ...(await feedItems(s.feeds, until))]);
      const actor = by === snap.founderId ? by : "system";
      const manual = actor !== "system";
      const liveLessons = snap.lessons.filter((l) => l.status === "active");
      // The daily run with nothing new and nothing raw records that and stops. Review now always does real work:
      // with nothing new it is a tidy pass over the lessons already kept (merge, rewrite, retire, settle conflicts).
      if (!items.length && (manual ? !liveLessons.length : !liveLessons.some((l) => l.needsRewrite))) {
        const note = liveLessons.length ? "Nothing new to learn from." : "Nothing to learn from yet: no conversations, decisions or work since the company started.";
        c.store.append({ actor, type: "memory.reviewed", data: { since, until, items: 0, note } }, LOC);
        return { items: 0, added: 0, merged: 0, rewritten: 0, retired: 0, repeats: 0, tidy: false, note };
      }
      const tidy = !items.length;
      const answer = M.parseReview(await ask(c, M.reviewPrompt(snap, items, { tidy })));
      if (!answer) throw new Error("the model's answer was not readable");
      const { events, counts } = M.applyReview(snap, answer, items, { since, until, model: c.assistant.ASSISTANT_MODEL });
      for (const e of events) { try { c.store.append(e.type === "memory.reviewed" ? { ...e, actor } : e, LOC); } catch { /* one refused change does not stop the rest */ } }
      lastError = null;
      const done = events.find((e) => e.type === "memory.reviewed");
      return { ...counts, items: items.length, tidy, lessons: liveLessons.length, note: done?.data?.note ?? "" };
    })().catch(async (e) => {
      lastError = String(e.message ?? e).slice(0, 300);
      throw e;
    }).finally(() => { running = null; send?.("switchyard:memory:changed", {}); });
    return running;
  }

  /** The pump's daily check: a review when one is due, nothing while stopped or when the app only reads. */
  async function tick() {
    if (running || !canWrite()) return;
    const [c, M] = await Promise.all([core(), R()]);
    const snap = c.store.load(LOC);
    if (snap.settings?.stop || !M.reviewDue(snap) || !c.runtime.resolveClaude()) return;
    if (lastError && Date.now() - (tick.failedAt ?? 0) < 3 * 3_600_000) return;   // after a failure, wait before trying again
    await review().catch(() => { tick.failedAt = Date.now(); });
  }

  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg ?? {}));
  handle("switchyard:memory:state", async () => ({ ...read(), running: Boolean(running), lastError, apps: await readOnlyTools().catch(() => []) }));
  handle("switchyard:memory:set", async ({ chat, feeds }) => {
    const s = read();
    if (typeof chat === "boolean") s.chat = chat;
    if (Array.isArray(feeds)) s.feeds = feeds.slice(0, MAX_FEEDS).filter((f) => f && typeof f.connection === "string" && typeof f.tool === "string")
      .map((f, i) => ({ id: String(f.id ?? `f${Date.now().toString(36)}${i}`), connection: f.connection, tool: f.tool, label: String(f.label ?? "").slice(0, 60), args: f.args && typeof f.args === "object" && !Array.isArray(f.args) ? f.args : {} }));
    write(s);
    return { ...s, running: Boolean(running), lastError, apps: await readOnlyTools().catch(() => []) };
  });
  handle("switchyard:memory:review", async () => {
    if (!canWrite()) throw new Error("this window only reads");
    const snap = (await core()).store.load(LOC);
    return review({ by: snap.founderId });
  });
  return { tick, review };
};
