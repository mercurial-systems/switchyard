// Messaging (core/gateway.mjs, core/channels/*.mjs): the founder talks to their Switchyard assistant from Telegram,
// Discord, Slack, iMessage and Signal. This is the host: it keeps the channels, starts them, lets exactly one person
// command each (pairing), turns a message into a quick command, a yes / no to what the assistant proposed, or a turn
// with the assistant, writes the reply for that app, and tells the founder when something needs them.
//
// Every channel dials out from this computer. Nothing listens for the internet and no service of ours is in between.
// On this computer only: <userData>/gateway.json (the channels) and gateway/secrets.bin (bot tokens, sealed by the
// operating system's key vault). Nothing of it is in a startup's folder.
const { ipcMain, app, shell } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { which } = require("./userpath.cjs");

exports.create = ({ SMOKE, send, vault, active, known, ctxFor, alwaysOn = null, adapters = null, tickMs = 45_000 }) => {
  const FILE = path.join(app.getPath("userData"), "gateway.json");
  const secretsFile = vault.file("secrets.bin");
  const imp = (rel) => import(pathToFileURL(path.join(__dirname, "..", rel)).href);
  let gp = null, bp = null, clip = null;
  const G = () => (gp ??= imp("core/gateway.mjs"));
  const B = () => (bp ??= imp("core/bridge.mjs"));
  const CLI = () => (clip ??= imp("cli/switchyard.mjs"));
  const adapter = (kind) => (adapters?.[kind] ? Promise.resolve(adapters[kind]) : imp(`core/channels/${kind}.mjs`));
  const changed = () => send("switchyard:gateway:changed");

  // ---------------------------------------------------------------- what is kept
  const read = () => { let j = {}; try { j = JSON.parse(fs.readFileSync(FILE, "utf8")) ?? {}; } catch { /* none yet */ } return { openAtLogin: false, stayAwake: false, ...j, channels: Array.isArray(j.channels) ? j.channels : [] }; };
  let st = read();
  const save = () => { if (SMOKE) return; fs.mkdirSync(path.dirname(FILE), { recursive: true }); const tmp = `${FILE}.tmp`; fs.writeFileSync(tmp, JSON.stringify(st, null, 1) + "\n", { mode: 0o600 }); fs.renameSync(tmp, FILE); };
  const secrets = () => { try { return secretsFile.read(); } catch (e) { console.error("gateway secrets:", e.message); return {}; } };
  const company = (home) => { try { return String(JSON.parse(fs.readFileSync(path.join(home, "org", "roster.json"), "utf8")).company || ""); } catch { return ""; } };
  const homes = () => [...new Set([active().home, ...known()])].filter((h) => fs.existsSync(path.join(h, "org", "roster.json")));
  const homeKey = (home) => crypto.createHash("sha256").update(path.resolve(home)).digest("hex").slice(0, 12);
  const homeOf = (ch) => (ch.home && fs.existsSync(path.join(ch.home, "org", "roster.json")) ? ch.home : active().home);

  // ---------------------------------------------------------------- what is running
  const rt = new Map();   // channel id -> { handle, status, pair, pending, chain, told, linker, starting }
  const R = (id) => { if (!rt.has(id)) rt.set(id, { handle: null, status: { state: "off" }, pair: null, pending: null, chain: Promise.resolve(), told: new Map(), linker: null }); return rt.get(id); };
  const setStatus = (id, s) => { const r = R(id); const was = JSON.stringify(r.status); r.status = { ...r.status, ...s, ...(s.state && !("detail" in s) ? { detail: null } : {}), ...(s.state && s.state !== "needs-link" ? { qr: null } : {}) }; if (JSON.stringify(r.status) !== was) { changed(); sync(); } };
  const sync = () => alwaysOn?.({ openAtLogin: Boolean(st.openAtLogin), stayAwake: Boolean(st.stayAwake), channels: st.channels.filter((x) => x.enabled).length });

  async function startChannel(ch) {
    const r = R(ch.id);
    if (r.handle || r.starting || SMOKE || !ch.enabled) return;
    const { KINDS } = await G(); const K = KINDS[ch.kind];
    if (K.mac && process.platform !== "darwin") { setStatus(ch.id, { state: "error", detail: `${K.name} works on a Mac.` }); return; }
    if (ch.kind === "signal" && !ch.config?.account) { setStatus(ch.id, { state: "needs-link", detail: "Link Signal to finish." }); return; }
    r.starting = true;
    try {
      const mod = await adapter(ch.kind);
      const bin = ch.kind === "signal" ? (await which("signal-cli")) ?? "signal-cli" : undefined;
      r.handle = await mod.start({ config: ch.config ?? {}, secrets: secrets()[ch.id] ?? {}, ...(bin ? { bin } : {}), on: {
        status: (s) => setStatus(ch.id, s),
        message: (m) => { r.chain = r.chain.then(() => inbound(ch.id, m)).catch((e) => console.error(`gateway ${ch.kind}:`, e.message)); },
      } });
    } catch (e) { setStatus(ch.id, { state: "error", detail: e.message }); }
    r.starting = false;
  }
  function stopChannel(id) { const r = rt.get(id); if (!r) return; try { r.handle?.stop(); } catch { /* gone */ } try { r.linker?.stop(); } catch { /* gone */ } r.handle = null; r.linker = null; r.status = { state: "off" }; }

  // ---------------------------------------------------------------- out
  async function say(ch, text) {
    const r = R(ch.id); if (!r.handle || !ch.owner?.chatId || !String(text ?? "").trim()) return false;
    const { KINDS, format, chunk, plain } = await G(); const K = KINDS[ch.kind];
    for (const part of chunk(text, K.max)) {
      if (K.style === "html") await r.handle.send(ch.owner.chatId, plain(part), { html: format(part, "html") });
      else await r.handle.send(ch.owner.chatId, format(part, K.style));
    }
    return true;
  }
  const sayTo = async (ch, chatId, text) => { const r = R(ch.id); if (!r.handle) return; const { plain } = await G(); try { await r.handle.send(chatId, plain(text)); } catch (e) { console.error("gateway send:", e.message); } };

  // ---------------------------------------------------------------- in
  async function toolCtx(home, ch) {
    const { run } = await CLI();
    const env = { ...process.env, SWITCHYARD_HOME: home, SWITCHYARD_STATE_DIR: path.join(home, "state") }; delete env.SWITCHYARD_AGENT_ID;
    return { loc: { home, stateDir: path.join(home, "state") }, company: company(home), canApprove: Boolean(ch.canApprove), run: (argv) => run(argv, env), ask: null };
  }
  const tool = async (home, ch, name, args = {}) => { const b = await B(); const r = await b.callTool(name, args, await toolCtx(home, ch)); return r.text || (r.isError ? "That did not work." : "Done."); };

  async function inbound(id, m) {
    const ch = st.channels.find((x) => x.id === id); if (!ch || !ch.enabled) return;
    const r = R(id); const g = await G(); const K = g.KINDS[ch.kind];
    const text = String(m.text ?? "").trim().slice(0, 8000); if (!text) return;

    // who may talk: the one person this channel is paired with
    if (!ch.owner) {
      if (K.pair === "self" && m.self) { ch.owner = { chatId: m.chatId, senderId: m.senderId, name: "you" }; ch.pairedAt = new Date().toISOString(); save(); changed(); }
      else {
        const res = g.tryPair(r.pair, m.senderId, text);
        if (res === "paired") {
          ch.owner = { chatId: m.chatId, senderId: m.senderId, name: String(m.senderName ?? "you").slice(0, 60) }; ch.pairedAt = new Date().toISOString(); r.pair = null; save(); changed();
          const home = homeOf(ch); const co = company(home) || "your startup";
          await say(ch, `Connected. I'm the chief of staff for ${co}, and from now on I only answer you.\n\nAsk me anything, hand out work, or say "status" to hear what needs you. "help" lists the quick commands.`);
          return;
        }
        // a stranger, or a wrong code: one short answer an hour, nothing about the company
        const last = r.told.get(m.senderId) ?? 0;
        if (Date.now() - last > 3_600_000) { if (r.told.size > 500) r.told.clear(); r.told.set(m.senderId, Date.now()); await sayTo(ch, m.chatId, res === "locked" ? "Too many tries. Ask for a new code in Switchyard." : res === "wrong" || res === "expired" ? "That code is not right, or it ran out. Open Switchyard → Messaging for the current one." : "This is a private assistant. If it is yours, open Switchyard → Messaging and send the code shown there."); }
        return;
      }
    }
    if (m.senderId !== ch.owner.senderId) return;   // not the founder: nothing, not even a refusal
    if (ch.owner.chatId !== m.chatId) { ch.owner.chatId = m.chatId; }
    ch.lastAt = new Date().toISOString(); save(); changed();

    const home = homeOf(ch); const co = company(home) || "your startup";
    const cmd = g.parseCommand(text, { pending: r.pending?.home === home ? r.pending.items.length : 0 });
    try {
      if (cmd) return void (await say(ch, await command(ch, r, home, co, cmd, g)));
      await converse(ch, r, home, text, g, K);
    } catch (e) { await say(ch, `That did not work: ${String(e?.message ?? e).replace(/^Error: /, "")}`); }
  }

  async function command(ch, r, home, co, cmd, g) {
    switch (cmd.cmd) {
      case "help": return g.HELP;
      case "status": return tool(home, ch, "switchyard_needs_me");
      case "overview": return tool(home, ch, "switchyard_overview");
      case "tasks": return tool(home, ch, "switchyard_tasks");
      case "team": return tool(home, ch, "switchyard_team");
      case "stop": return tool(home, ch, "switchyard_stop", { note: `stopped from ${g.KINDS[ch.kind].name}` });
      case "resume": return tool(home, ch, "switchyard_resume", { note: `resumed from ${g.KINDS[ch.kind].name}` });
      case "approve": return tool(home, ch, "switchyard_approve_review", { id: cmd.id, note: `approved by the founder from ${g.KINDS[ch.kind].name}` });
      case "new": { const ctx = await ctxFor(home); await ctx.ax.reset({ thread: g.KINDS[ch.kind].name, source: g.KINDS[ch.kind].name }); r.pending = null; return `Fresh chat for ${co}. What's on your mind?`; }
      case "startups": { const hs = homes(); return hs.length < 2 ? `You have one startup here: ${co}.` : `Your startups:\n${hs.map((h) => `• ${company(h) || path.basename(h)}${h === home ? " (talking to this one)" : ""}`).join("\n")}\n\nSay "switch <name>" to talk to another.`; }
      case "switch": {
        const want = cmd.name.toLowerCase(); const hs = homes();
        const hit = hs.find((h) => company(h).toLowerCase() === want) ?? hs.find((h) => path.basename(h).toLowerCase() === want) ?? hs.find((h) => company(h).toLowerCase().includes(want) || path.basename(h).toLowerCase().includes(want));
        if (!hit) return `I don't have a startup called "${cmd.name}". Say "startups" to see them.`;
        ch.home = hit; r.pending = null; save(); changed(); await ctxFor(hit);
        return `Now talking to ${company(hit) || path.basename(hit)}.`;
      }
      case "no": { const p = r.pending; r.pending = null; if (p?.outside) { const ctx = await ctxFor(home); await ctx.ox.dismiss({ ids: p.items.map((x) => x.id) }); return "Left as it is. I won't ask about those again."; } return "Left as it is."; }
      // what the founder did in their own coding agents, against the open tasks (electron/outside.cjs)
      case "sync": {
        const ctx = await ctxFor(home); let res = null, why = null;
        try { res = await ctx.ox.sync(); } catch (e) { why = e.message; }
        const v = await ctx.ox.view(); const open = v.items.filter((x) => x.state === "open").slice(0, 12);
        if (!open.length) return why ? (/pick the folders/.test(why) ? "Outside work is not set up yet. Open Switchyard, Home, and choose the folders your agents work in." : `I couldn't read your sessions: ${why}`) : res?.read ? `Read ${res.read} ${res.read === 1 ? "session" : "sessions"}. ${res.summary || ""} Nothing to change on the task list.` : `Nothing new outside since I last looked${res?.stillWorking ? ` (${res.stillWorking} still being worked in)` : ""}.`;
        const o = await imp("core/outside.mjs");
        r.pending = { home, outside: true, items: open.map((x) => ({ id: x.id, line: o.itemLine(x) })) };
        return `${v.summary ? `${v.summary}\n\n` : ""}${open.map((x, k) => `${k + 1}. ${o.itemLine(x)}${x.sure ? "" : " (have a look first)"}\n   ${x.text}`).join("\n")}\n\nReply yes for all, numbers for some, or no.`;
      }
      case "yes": {
        const p = r.pending; r.pending = null; if (!p) return "Nothing is waiting for a yes.";
        const picks = cmd.picks ? p.items.filter((_x, k) => cmd.picks.includes(k + 1)) : p.items;
        const ctx = await ctxFor(home); const out = [];
        if (p.outside) { const done = await ctx.ox.apply({ ids: picks.map((x) => x.id) }); return done.map((x) => `${x.ok ? "✓" : "✗"} ${x.line}${x.ok ? "" : ` — ${x.note}`}`).join("\n") || "Nothing to do."; }
        for (const it of picks) { const a = await ctx.ax.applyAction({ messageId: p.messageId, index: it.index, chat: p.chat }).catch((e) => ({ ok: false, note: e.message })); out.push(`${a.ok ? "✓" : "✗"} ${it.line}${a.ok ? "" : ` — ${a.note}`}`); }
        return out.join("\n") || "Nothing to do.";
      }
      default: return g.HELP;
    }
  }

  async function converse(ch, r, home, text, g, K) {
    const ctx = await ctxFor(home);
    // the assistant holds one conversation per startup: wait for a turn that is in flight (the window, or another channel)
    for (let k = 0; ctx.ax.busy() && k < 120; k++) await new Promise((ok) => setTimeout(ok, 2000));
    const typing = r.handle?.typing ? setInterval(() => void r.handle?.typing?.(ch.owner.chatId), 4500) : null;
    void r.handle?.typing?.(ch.owner.chatId);
    let res;
    try { res = await ctx.ax.converse(text, { via: K.name, thread: K.name, note: g.chatNote(K.name, { auto: ch.autoApply !== false }) }); }
    catch (e) {
      clearInterval(typing);
      const why = String(e?.message ?? e);
      return void (await say(ch, /signed out/i.test(why) ? "Claude is signed out on the Switchyard computer, so I can't think right now. Open Switchyard there and sign in." : e.busy ? "I'm still answering something else. Send that again in a moment." : `I couldn't answer: ${why}`));
    }
    clearInterval(typing);
    const { store } = await ctx.core(); const snap = store.load(ctx.loc);
    const done = [], wait = [];
    for (const [index, a] of res.actions.entries()) {
      const line = g.actionLine(a, snap);
      if (a.asked === true && ch.autoApply !== false) { const x = await ctx.ax.applyAction({ messageId: res.messageId, index, chat: res.chat }).catch((e) => ({ ok: false, note: e.message })); done.push(`${x.ok ? "✓" : "✗"} ${line}${x.ok ? "" : ` — ${x.note}`}`); }
      else wait.push({ index, line });
    }
    r.pending = wait.length ? { home, messageId: res.messageId, chat: res.chat, items: wait } : null;
    const parts = [res.text];
    if (done.length) parts.push(done.join("\n"));
    if (wait.length) parts.push(`${wait.length === 1 ? "Shall I?" : "Shall I do these?"}\n${wait.map((w, k) => `${wait.length > 1 ? `${k + 1}. ` : ""}${w.line}`).join("\n")}\n\n${wait.length === 1 ? "Reply yes or no." : "Reply yes for all, a number for one, or no."}`);
    await say(ch, parts.filter(Boolean).join("\n\n"));
  }

  // ---------------------------------------------------------------- telling the founder: what needs them, as it happens
  async function tick() {
    const b = await B(); let dirty = false;
    for (const ch of st.channels) {
      const r = rt.get(ch.id); if (!ch.enabled || !ch.owner || ch.notify === false || !r?.handle || r.status.state !== "online") continue;
      const home = homeOf(ch); const key = homeKey(home);
      try {
        const cur = ch.cursors?.[key];
        const u = b.updates({ loc: { home, stateDir: path.join(home, "state") } }, Number.isInteger(cur) ? cur : undefined).json;
        const items = Number.isInteger(cur) ? u.items.filter((x) => x.needsYou || x.type === "deliverable.submitted" || x.type === "decision.requested") : [];
        if (items.length) { const co = company(home); await say(ch, `${co ? `${co}: ` : ""}${items.length === 1 ? items[0].text : `${items.length} things for you\n${items.map((x) => `• ${x.text}`).join("\n")}`}`); }
        if (u.cursor !== cur) { ch.cursors = { ...(ch.cursors ?? {}), [key]: u.cursor }; dirty = true; }
      } catch (e) { console.error("gateway notify:", e.message); }
    }
    if (dirty) save();
  }
  let timer = null;

  // ---------------------------------------------------------------- the window's calls
  async function view() {
    const { KINDS, newPairCode, PAIR_MINUTES } = await G();
    const sec = secrets(); const signalCli = Boolean(await which("signal-cli"));
    const channels = st.channels.map((ch) => {
      const r = R(ch.id); const K = KINDS[ch.kind];
      // a code is made while someone is looking at the screen and the channel waits for its person
      if (K.pair === "code" && !ch.owner && r.status.state === "online" && (!r.pair?.code || Date.now() > r.pair.expires)) r.pair = { code: newPairCode(), expires: Date.now() + PAIR_MINUTES * 60_000, tries: {} };
      const code = !ch.owner && r.pair?.code && Date.now() < r.pair.expires ? r.pair.code : null;
      const id = r.status.identity ?? null;
      return { id: ch.id, kind: ch.kind, name: K.name, enabled: ch.enabled, home: homeOf(ch), owner: ch.owner ? { name: ch.owner.name } : null, pairedAt: ch.pairedAt ?? null, lastAt: ch.lastAt ?? null,
        notify: ch.notify !== false, autoApply: ch.autoApply !== false, canApprove: Boolean(ch.canApprove), config: ch.config ?? {}, hasSecrets: Boolean(sec[ch.id] && Object.keys(sec[ch.id]).length),
        status: r.status.state, detail: r.status.detail ?? null, identity: id, qr: r.status.qr ?? null, pairMode: K.pair,
        pair: code ? { code, expires: r.pair.expires, link: ch.kind === "telegram" && id?.username ? `https://t.me/${id.username}?start=${code}` : null } : null };
    });
    return { platform: process.platform, channels, signalCli, homes: homes().map((h) => ({ home: h, company: company(h) || path.basename(h) })), openAtLogin: Boolean(st.openAtLogin), stayAwake: Boolean(st.stayAwake), vault: vault.kind() !== "none" };
  }
  const need = (id) => st.channels.find((x) => x.id === id) ?? (() => { throw new Error("that channel is gone"); })();
  const ops = {
    state: view,
    slackManifest: async () => (await adapter("slack")).MANIFEST,
    // One channel per app. secrets: the bot's tokens; config: what is not secret (the iMessage handle).
    add: async ({ kind, secrets: given = {}, config = {} }) => {
      const { KINDS } = await G(); const K = KINDS[kind]; if (!K) throw new Error("pick an app");
      if (K.mac && process.platform !== "darwin") throw new Error(`${K.name} works on a Mac`);
      let ch = st.channels.find((x) => x.kind === kind);
      const sec = secrets(); const mine = {};
      for (const k of K.secrets) { const v = String(given[k] ?? "").trim(); if (v) mine[k] = v; else if (!sec[ch?.id]?.[k]) throw new Error(k === "appToken" ? "the app token is missing" : "the token is missing"); }
      if (!ch) { ch = { id: `ch-${crypto.randomBytes(4).toString("hex")}`, kind, enabled: true, home: active().home, owner: null, notify: true, autoApply: true, canApprove: false, config: {}, createdAt: new Date().toISOString() }; st.channels.push(ch); }
      else if (Object.keys(mine).length) { ch.owner = null; ch.pairedAt = null; }   // a different bot: pair again
      // texting yourself needs no pairing: the conversation with your own number is the only one read
      if (kind === "imessage") { const h = String(config.handle ?? "").trim(); if (!h) throw new Error("enter the phone number or Apple ID email you use for iMessage"); ch.config = { ...ch.config, handle: h }; ch.owner = { chatId: h, senderId: h, name: "you" }; ch.pairedAt ??= new Date().toISOString(); }
      ch.enabled = true;
      if (Object.keys(mine).length) { if (vault.kind() === "none") throw new Error("this computer has no key vault available, so a token cannot be kept safely here"); sec[ch.id] = { ...(sec[ch.id] ?? {}), ...mine }; secretsFile.write(sec); }
      save(); stopChannel(ch.id); await startChannel(ch); changed();
      const r = R(ch.id); if (r.status.state === "error" && !ch.owner && Object.keys(mine).length) { const why = r.status.detail; return { id: ch.id, error: why }; }
      return { id: ch.id };
    },
    remove: async ({ id }) => { stopChannel(id); rt.delete(id); st.channels = st.channels.filter((x) => x.id !== id); const sec = secrets(); if (sec[id]) { delete sec[id]; try { secretsFile.write(sec); } catch { /* no vault */ } } save(); changed(); sync(); return true; },
    set: async ({ id, enabled, notify, autoApply, canApprove, home }) => {
      const ch = need(id);
      if (typeof notify === "boolean") ch.notify = notify;
      if (typeof autoApply === "boolean") ch.autoApply = autoApply;
      if (typeof canApprove === "boolean") ch.canApprove = canApprove;
      if (typeof home === "string") { if (!homes().includes(home)) throw new Error("that startup is not on this computer"); ch.home = home; R(id).pending = null; }
      if (typeof enabled === "boolean" && enabled !== ch.enabled) { ch.enabled = enabled; save(); if (enabled) await startChannel(ch); else stopChannel(id); }
      save(); changed(); return true;
    },
    // someone else gets in only through a new code: unpair forgets the person, pair makes a fresh code
    unpair: async ({ id }) => { const ch = need(id); ch.owner = null; ch.pairedAt = null; const r = R(id); r.pair = null; r.pending = null; save(); changed(); return true; },
    pair: async ({ id }) => { need(id); R(id).pair = null; changed(); return true; },
    retry: async ({ id }) => { const ch = need(id); stopChannel(id); await startChannel(ch); changed(); return true; },
    test: async ({ id }) => { const ch = need(id); if (!ch.owner) throw new Error("connect your account first"); if (!(await say(ch, `It works. This is Switchyard for ${company(homeOf(ch)) || "your startup"}.`))) throw new Error("the channel is not connected right now"); return true; },
    signalLink: async ({ id }) => {
      const ch = need(id); const r = R(id); if (ch.kind !== "signal") throw new Error("that is not Signal");
      const bin = await which("signal-cli"); const mod = await adapter("signal"); if (!bin && !adapters) throw new Error(mod.INSTALL);
      try { r.linker?.stop(); } catch { /* gone */ }
      stopChannel(id); setStatus(id, { state: "connecting", detail: "Asking Signal for a link…" });
      const l = mod.link({ bin: bin ?? "signal-cli", on: { status: (s) => setStatus(id, s) } }); r.linker = l;
      l.done.then(async (account) => { r.linker = null; ch.config = { ...ch.config, account }; ch.owner = { chatId: account, senderId: account, name: "you" }; ch.pairedAt = new Date().toISOString(); save(); await startChannel(ch); changed(); }, (e) => { if (r.linker === l) { r.linker = null; setStatus(id, { state: "error", detail: e.message }); } });
      return true;
    },
    openPrivacy: async ({ what }) => { if (process.platform === "darwin") await shell.openExternal(what === "automation" ? "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation" : "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"); return true; },
    alwaysOn: async ({ openAtLogin, stayAwake }) => {
      if (typeof openAtLogin === "boolean") st.openAtLogin = openAtLogin;
      if (typeof stayAwake === "boolean") st.stayAwake = stayAwake;
      save(); sync(); changed(); return view();
    },
  };
  for (const [op, fn] of Object.entries(ops)) ipcMain.handle(`switchyard:gateway:${op}`, (_e, arg) => fn(arg ?? {}));

  function boot() {
    if (SMOKE) return;
    for (const ch of st.channels) void startChannel(ch);
    sync();
    if (!timer) timer = setInterval(() => void tick().catch((e) => console.error("gateway tick:", e.message)), tickMs);
  }
  function stop() { for (const id of rt.keys()) stopChannel(id); if (timer) clearInterval(timer); timer = null; }
  /** Tells the founder something about one startup on every paired channel that talks to it (and wants to be told). */
  function announce(home, text) {
    for (const ch of st.channels) { const r = rt.get(ch.id); if (!ch.enabled || !ch.owner || ch.notify === false || !r?.handle || r.status.state !== "online" || path.resolve(homeOf(ch)) !== path.resolve(home)) continue; void say(ch, text).catch((e) => console.error("gateway announce:", e.message)); }
  }
  /** Enabled channels, for the menu bar: [{ name, state, owner }]. */
  const summary = () => st.channels.filter((x) => x.enabled).map((ch) => ({ kind: ch.kind, state: rt.get(ch.id)?.status.state ?? "off", paired: Boolean(ch.owner) }));
  return { boot, stop, summary, tick, announce, ops, _inbound: inbound };
};
