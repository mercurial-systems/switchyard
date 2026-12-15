// The founder's assistant in the Founder's Office (core/assistant.mjs): main-process host. One conversation at a time; each turn runs
// the claude CLI (Opus 5.5, read-only) on a Claude sign-in of this computer and streams its reply to the
// window. If that sign-in is at its limit and there is a second one, the turn is retried once on it, in a fresh session that gets the
// full briefing and a recap. Proposed moves are applied only when the founder clicks them, recorded as the founder.
const { ipcMain } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

/** create({ core, LOC, HOME, SMOKE, send, afterWrite }) -> { stop } ; core() resolves { store, runtime, assistant, plan }. */
function create({ core, LOC, SMOKE, send, afterWrite = () => {} }) {
  let turn = null;   // { chat, child, partial, activity, messageId, stopped }: one answer at a time, in the conversation it was asked in
  let rev = 0;       // goes up when the list of conversations may have changed
  const view = async () => {
    const { assistant } = await core();
    const cur = assistant.currentChat(LOC); const here = Boolean(turn) && turn.chat === cur;
    const s = assistant.readSession(LOC, cur);
    return { messages: assistant.readChat(LOC, cur), busy: here, partial: here ? turn.partial ?? "" : "", activity: here ? turn.activity ?? null : null, account: s?.accountId ?? null, model: assistant.ASSISTANT_MODEL,
      chat: assistant.chatInfo(LOC, cur), elsewhere: turn && !here ? { id: turn.chat, title: assistant.chatInfo(LOC, turn.chat).title } : null, rev };
  };
  const push = async () => { try { send("switchyard:assistant:update", await view()); } catch (e) { console.error("assistant view", e.message); } };
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));

  async function runTurn(message, { chat, switchAccount = false, avoid = null } = {}) {
    const { store, runtime, assistant } = await core();
    const snap = store.load(LOC);
    const claudeBin = runtime.resolveClaude();
    if (!claudeBin) throw new Error(runtime.claudeMissing());
    const history = assistant.readChat(LOC, chat).filter((m) => m.role === "founder" || m.role === "assistant");
    const t = assistant.buildTurn({
      home: LOC.home, stateDir: LOC.stateDir, snap, message, session: assistant.readSession(LOC, chat), history: history.slice(0, -1), claudeBin,
      env: runtime.agentEnv(), switchAccount, avoid, agentPath: runtime.agentPath, secretDeny: runtime.secretReadDeny(LOC.home),
    });
    fs.mkdirSync(t.cwd, { recursive: true });
    return await new Promise((resolve) => {
      const child = spawn(t.cmd, t.args, { cwd: t.cwd, env: t.env, stdio: ["ignore", "pipe", "pipe"] });
      turn = { ...(turn ?? {}), child, partial: "", activity: switchAccount ? "the other subscription is taking over" : "reading the briefing" };
      void push();
      let buf = "", err = "", result = null, last = 0;
      child.stdout.on("data", (d) => {
        buf += d; let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let j; try { j = JSON.parse(line); } catch { continue; }
          const r = assistant.readStreamLine(j); if (!r) continue;
          if (r.text) turn.partial = (turn.partial ? turn.partial + "\n\n" : "") + r.text;
          if (r.activity) turn.activity = r.activity;
          if ("result" in r) result = r;
          if (Date.now() - last > 250) { last = Date.now(); void push(); }
        }
      });
      child.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
      child.on("error", (e) => resolve({ ok: false, error: e.message }));
      child.on("close", (code) => {
        if (turn?.stopped) return resolve({ ok: false, error: "stopped" });
        if (result && !result.isError) { assistant.writeSession(LOC, t.session, chat); return resolve({ ok: true, text: result.result, costUsd: result.costUsd, account: t.session.accountId }); }
        const why = result?.result || err.trim().split("\n").slice(-3).join(" ") || `claude exited with ${code}`;
        resolve({ ok: false, error: why, limit: Boolean(result?.limit) || /limit|quota|429|usage/i.test(err), account: t.session.accountId });
      });
    });
  }

  handle("switchyard:assistant:state", view);
  // Sign in to Claude: opens Terminal on Claude Code's own sign-in, which the person completes in their browser.
  handle("switchyard:assistant:signIn", async () => {
    if (SMOKE) throw new Error("smoke runs don't sign in");
    const { runtime } = await core();
    const claudeBin = runtime.resolveClaude(); if (!claudeBin) throw new Error(runtime.claudeMissing());
    const dir = path.join(require("electron").app.getPath("userData"), "setup"); fs.mkdirSync(dir, { recursive: true });
// Claude Code's own sign-in runs in a terminal window: Terminal on a Mac, a console on Windows, the desktop's terminal on Linux.
    if (process.platform === "win32") {
      const file = path.join(dir, "Sign in to Claude.cmd");
      fs.writeFileSync(file, `@echo off\r\nset CLAUDE_CONFIG_DIR=\r\ncls\r\necho Signing in to Claude for Switchyard. A browser window will open.\r\necho.\r\n"${claudeBin}" auth login\r\necho.\r\necho Done. You can close this window and go back to Switchyard.\r\npause >nul\r\n`);
      spawn("cmd.exe", ["/c", "start", "", file], { stdio: "ignore", detached: true, windowsHide: false }).unref();
      return true;
    }
    const q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
    const file = path.join(dir, process.platform === "darwin" ? "Sign in to Claude.command" : "sign-in-to-claude.sh");
    fs.writeFileSync(file, `#!/bin/sh\nunset CLAUDE_CONFIG_DIR\nclear\necho "Signing in to Claude for Switchyard. A browser window will open."\necho\n${q(claudeBin)} auth login\necho\necho "Done. You can close this window and go back to Switchyard."\n${process.platform === "darwin" ? "" : "printf 'Press Enter to close. '; read _\n"}`, { mode: 0o755 });
    if (process.platform === "darwin") { spawn("open", [file], { stdio: "ignore", detached: true }).unref(); return true; }
    const { which } = require("./userpath.cjs");
    for (const [term, args] of [["x-terminal-emulator", ["-e", file]], ["gnome-terminal", ["--", file]], ["konsole", ["-e", file]], ["xfce4-terminal", ["-e", file]], ["xterm", ["-e", file]]]) {
      const bin = await which(term); if (!bin) continue;
      spawn(bin, args, { stdio: "ignore", detached: true }).unref(); return true;
    }
    throw new Error(`no terminal program was found to run the sign-in. Run this in a terminal: ${claudeBin} auth login`);
    return true;
  });
  // One turn, from the window or from the founder's own agent (electron/bridge.cjs: via names it in the chat). Resolves with
  // the reply text once the turn ends.
  const ask = (text, via = null) => converse(text, { via, thread: via ? `agent:${via}` : null }).then((r) => r.text + (r.actions.length ? `\n\nProposed in the app (Home): ${r.actions.map((x) => x.label ?? x.type).join("; ")}` : ""));
  /**
   * One turn. via: who sent it, shown in the chat (an agent's name, "Telegram"). note: words for the assistant only, sent
   * with the message and not kept in the chat (core/gateway.mjs chatNote). onActivity: what it is doing, as it works.
   * thread: an outside source's own conversation ("Telegram", "agent:Hermes"), so it never lands in the middle of the
   * one open in the window; left out, the one open in the window. -> { text, actions, messageId, chat }.
   */
  function converse(text, { via = null, note = null, onActivity = null, thread = null } = {}) {
    if (SMOKE) return Promise.reject(new Error("smoke runs don't talk to the assistant"));
    text = typeof text === "string" ? text.trim() : "";
    if (!text) return Promise.reject(new Error("write a message"));
    if (turn) return Promise.reject(Object.assign(new Error("the assistant is still answering; ask again in a moment"), { busy: true }));
    return (async () => {
      const { assistant } = await core();
      const chat = thread ? assistant.threadChat(LOC, thread, { source: via }) : assistant.currentChat(LOC);
      assistant.addChat(LOC, { role: "founder", text: text.slice(0, 20000), ...(via ? { via } : {}) }, chat);
      turn = { chat, partial: "", activity: "starting" }; rev++;
      void push();
      const sent = note ? `${note}\n\n${text}` : text;
      let r, lastAct = null;
      const watch = onActivity ? setInterval(() => { const a = turn?.activity; if (a && a !== lastAct) { lastAct = a; try { onActivity(a); } catch { /* the channel's own trouble */ } } }, 1500) : null;
      try {
        r = await runTurn(sent, { chat });
        // a subscription at its limit (or a session that no longer resumes): once more on the other one, fresh
        if (!r.ok && !turn?.stopped && (r.limit || assistant.signedOut(r.error) || /session|resume|No conversation/i.test(r.error))) { const again = await runTurn(sent, { chat, switchAccount: true, avoid: r.account }); r = again.ok || !assistant.signedOut(r.error) ? again : { ...again, error: r.error }; }
      } catch (e) { r = { ok: false, error: e.message }; }
      clearInterval(watch);
      const stopped = turn?.stopped;
      turn = null; rev++;
      let reply;
      if (r.ok) { const p = assistant.parseReply(r.text); const m = assistant.addChat(LOC, { role: "assistant", text: p.text, actions: p.actions, applied: {}, account: r.account, costUsd: r.costUsd ?? null }, chat); reply = { text: p.text, actions: p.actions ?? [], messageId: m.id, chat }; }
      else if (!stopped && assistant.signedOut(r.error)) { assistant.addChat(LOC, { role: "note", signIn: true, text: "Claude is signed out on this Mac, so the assistant can't answer yet. Sign in, then send your message again." }, chat); reply = null; r.error = "Claude is signed out on the Switchyard computer"; }
      else { assistant.addChat(LOC, { role: "note", text: stopped ? "Stopped." : `The assistant couldn't answer: ${r.error}` }, chat); reply = null; }
      void push();
      if (reply == null) throw new Error(stopped ? "stopped" : r.error);
      return reply;
    })();
  }
  handle("switchyard:assistant:send", async (o) => {
    if (SMOKE) throw new Error("smoke runs don't talk to the assistant");
    if (!(typeof o?.text === "string" && o.text.trim())) throw new Error("write a message");
    if (turn) throw new Error("the assistant is still answering");
    converse(o.text).catch(() => { /* shown in the chat */ });
    return true;
  });
  handle("switchyard:assistant:stop", async () => { if (turn?.child) { turn.stopped = true; try { turn.child.kill("SIGTERM"); } catch { /* gone */ } } return true; });
  // A new conversation. An answer still being written goes on in its own conversation. thread: an outside source's.
  const reset = async ({ thread = null, source = null } = {}) => { if (SMOKE) throw new Error("smoke runs are read-only"); (await core()).assistant.newChat(LOC, { thread, source }); rev++; void push(); return true; };
  handle("switchyard:assistant:reset", () => reset());
  // The conversations (core/assistant.mjs): list and search read; the rest are the founder's clicks in Home.
  handle("switchyard:assistant:chats", async (o) => {
    const { assistant } = await core(); const op = o?.op;
    if (op === "list") return assistant.listChats(LOC).map((c) => ({ ...c, live: turn?.chat === c.id }));
    if (op === "search") return assistant.searchChats(LOC, String(o.q ?? "").slice(0, 200));
    if (SMOKE) throw new Error("smoke runs are read-only");
    if (op === "open") assistant.openChat(LOC, o.id);
    else if (op === "rename") assistant.renameChat(LOC, o.id, String(o.title ?? ""));
    else if (op === "pin") assistant.pinChat(LOC, o.id, Boolean(o.pinned));
    else if (op === "remove") { if (turn?.chat === o.id) throw new Error("it is still answering there; stop it first"); assistant.removeChat(LOC, o.id); }
    else throw new Error("unknown call");
    rev++; void push(); return true;
  });
  handle("switchyard:assistant:apply", (o) => applyAction(o));
  /** Applies one proposed move, as the founder: their click in the window, or their yes in a message (electron/gateway.cjs). */
  async function applyAction(o) {
    if (SMOKE) throw new Error("smoke runs write only to a scratch SWITCHYARD_STATE_DIR");
    const { store, runtime, assistant } = await core();
    // the message is in the conversation named, else the one on screen, else wherever it is
    let chat = o?.chat ?? assistant.currentChat(LOC); let msgs = assistant.readChat(LOC, chat);
    if (!msgs.some((x) => x.id === o?.messageId)) for (const c of assistant.listChats(LOC)) { const ms = assistant.readChat(LOC, c.id); if (ms.some((x) => x.id === o?.messageId)) { chat = c.id; msgs = ms; break; } }
    const m = msgs.find((x) => x.id === o?.messageId);
    const i = Number(o?.index);
    const a = m?.actions?.[i];
    if (!a) throw new Error("that proposal is gone");
    if (m.applied?.[i]?.ok) throw new Error("already applied");
    let note;
    try {
      const ev = assistant.toEvent(a, store.load(LOC));
      if (ev.org) {
        // growing the company: the roster and the role folders (core/setup.mjs), on the founder's click
        const setup = await import(pathToFileURL(path.join(__dirname, "..", "core", "setup.mjs")).href);
        if (ev.org === "department") { const r = setup.addDepartment(LOC.home, ev.spec, { staffed: false }); note = `created ${r.department.name} with ${r.agents.length} people`;
          for (const mgr of r.agents.filter((x) => x.level === "manager")) { const roles = r.wanted[mgr.id] ?? []; try { store.append({ actor: store.founderId(LOC.home), type: "task.created", data: { title: `Staff your team: hire the people ${mgr.title.replace(/ Manager$/i, "")} needs`, outcome: `Your team has the people its work needs. Hire with: switchyard hire --title "<role>" --focus "<what they own>".${roles.length ? ` Roles to consider: ${roles.map((x) => `${x.title} (${x.focus})`).join("; ")}.` : ""} Hire only who the work in front of you needs.`, doneCriteria: ["Each hire has a title and a focus that match real work waiting for the team", "A short note says who was hired and why"], department: r.department.id, ownerId: mgr.id, priority: "P2" } }, LOC); } catch { /* the department stands */ } } }
        else { const r = setup.hireAgent(LOC.home, ev.spec); note = `hired ${r.agent.name} as ${r.agent.title}, reporting to ${r.boss.name}`; }
      }
      else if (ev.queue) { const q = runtime.startQueue({ ...LOC, department: ev.queue }); note = `queue ${q.id}: ${q.taskIds.length} task(s)${q.errors?.length ? `; ${q.errors.length} refused` : ""}`; }
      else { const e = store.append({ actor: store.founderId(LOC.home), type: ev.type, data: ev.data }, LOC); note = `${ev.type}${e.data?.id ? ` ${e.data.id}` : ""}`; }
      m.applied = { ...(m.applied ?? {}), [i]: { ok: true, note, ts: new Date().toISOString() } };
    } catch (e) {
      m.applied = { ...(m.applied ?? {}), [i]: { ok: false, note: e.message, ts: new Date().toISOString() } };
    }
    assistant.writeChat(LOC, msgs, chat); rev++;
    afterWrite();
    void push();
    return m.applied[i];
  }
  handle("switchyard:assistant:plan", async () => { const { store, plan } = await core(); return plan.planWork(store.load(LOC)); });

  return { ask, converse, applyAction, reset, busy: () => Boolean(turn), push, stop: () => { if (turn?.child) { turn.stopped = true; try { turn.child.kill("SIGTERM"); } catch { /* gone */ } } } };
}

module.exports = { create };
