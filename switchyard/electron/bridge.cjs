// Your agents (core/bridge.mjs): the founder's own always-on agent (Hermes Agent, OpenClaw and the other claws, Grok,
// Claude, ChatGPT, any MCP client) runs any of their startups from wherever they talk to it.
//  - On this computer: the agent starts `<startup>/bin/switchyard-mcp --agent <id>` (stdio MCP). No network, no key.
//  - Anywhere else: one endpoint for every startup on this computer, on 127.0.0.1 only, reached through a TLS front the
//    founder picks: Tailscale (private to their own devices, or public with Funnel), their own HTTPS address, or a
//    temporary Cloudflare link for a quick try. Plain HTTP never leaves this computer.
//  - Auth: a key per connection (Authorization: Bearer, kept in the agent's own secret store), or OAuth 2.1 (PKCE, dynamic
//    client registration, RFC 9728/8414 metadata) for Claude and ChatGPT, where the founder approves each sign-in in the app.
//  - Push: what needs the founder is POSTed to the agent's webhook (OpenClaw /hooks/agent, or any URL, HMAC-signed).
// Per startup: <state>/bridge.json (connections, hashes only; travels with an export). On this computer only:
// <userData>/bridge.json (the endpoint), bridge-secrets.json (keys, 0600), bridge-oauth.json (registered OAuth clients).
const { ipcMain, app, dialog } = require("electron");
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { which } = require("./userpath.cjs");

const DEFAULT_PORT = 4717;
const TOKEN_DAYS = 30;
const KINDS = {
  hermes: { name: "Hermes Agent" }, openclaw: { name: "OpenClaw" }, claw: { name: "NanoClaw / PicoClaw / ZeroClaw" },
  grok: { name: "Grok" }, claude: { name: "Claude" }, chatgpt: { name: "ChatGPT" }, other: { name: "Another agent" },
};
const kindFromName = (n) => (/claude|anthropic/i.test(n) ? "claude" : /chatgpt|openai/i.test(n) ? "chatgpt" : /grok|xai/i.test(n) ? "grok" : /hermes|nous/i.test(n) ? "hermes" : /openclaw/i.test(n) ? "openclaw" : /claw/i.test(n) ? "claw" : "other");

exports.KINDS = KINDS;
exports.create = ({ SMOKE, send, active, known, askFor, focus }) => {
  const UD = app.getPath("userData");
  const GLOBAL = path.join(UD, "bridge.json"), SECRETS = path.join(UD, "bridge-secrets.json"), OAUTH = path.join(UD, "bridge-oauth.json");
  const hash = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
  const homeKey = (home) => crypto.createHash("sha256").update(path.resolve(home)).digest("hex").slice(0, 16);
  const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) ?? d; } catch { return d; } };
  const wj = (f, v, mode) => { if (SMOKE) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + "\n", mode ? { mode } : undefined); };
  let modp = null, clip = null;
  const B = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "bridge.mjs")).href));
  const CLI = () => (clip ??= import(pathToFileURL(path.join(__dirname, "..", "cli", "switchyard.mjs")).href));
  const CLI_SCRIPT = path.join(__dirname, "..", "cli", "switchyard.mjs");
  const changed = () => send("switchyard:bridge:changed");

  // ---------------------------------------------------------------- storage
  const settings = () => ({ port: DEFAULT_PORT, enabled: true, ownUrl: null, ...rj(GLOBAL, {}) });
  const saveSettings = (st) => wj(GLOBAL, st);
  const stateFile = (home) => path.join(home, "state", "bridge.json");
  const readCo = (home) => { const j = rj(stateFile(home), {}); return { ...j, agents: Array.isArray(j.agents) ? j.agents : [] }; };
  const writeCo = (home, st) => { if (SMOKE) return; fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true }); fs.writeFileSync(stateFile(home), JSON.stringify(st, null, 1) + "\n"); };
  const allSecrets = () => rj(SECRETS, {});
  const secrets = (home) => allSecrets()[homeKey(home)] ?? {};
  const saveSecrets = (home, mine) => { const all = allSecrets(); all[homeKey(home)] = mine; wj(SECRETS, all, 0o600); };
  const company = (home) => { try { return String(JSON.parse(fs.readFileSync(path.join(home, "org", "roster.json"), "utf8")).company || ""); } catch { return ""; } };
  const homes = () => [...new Set([active().home, ...known()])].filter((h) => fs.existsSync(path.join(h, "org", "roster.json")));
  const newToken = () => `sy_${crypto.randomBytes(24).toString("base64url")}`;
  const mask = (t) => (t ? `${t.slice(0, 3)}${"•".repeat(14)}${t.slice(-4)}` : "");

  /** The connection a key opens, in whichever startup it belongs to. OAuth keys expire; a refresh brings a new one. */
  function findAgent(token) {
    if (!token || token.length < 20) return null;
    const h = Buffer.from(hash(token));
    for (const home of homes()) for (const a of readCo(home).agents) {
      if (a.tokenHash && crypto.timingSafeEqual(Buffer.from(a.tokenHash), h)) return a.tokenExpires && Date.parse(a.tokenExpires) < Date.now() ? null : { home, a };
    }
    return null;
  }
  const seen = (home, id) => { const st = readCo(home); const a = st.agents.find((x) => x.id === id); if (a && (!a.lastSeen || Date.now() - Date.parse(a.lastSeen) > 60_000)) { a.lastSeen = new Date().toISOString(); writeCo(home, st); changed(); } };
  async function ctxFor(home, a) {
    const { run } = await CLI();
    const env = { ...process.env, SWITCHYARD_HOME: home, SWITCHYARD_STATE_DIR: path.join(home, "state") }; delete env.SWITCHYARD_AGENT_ID;
    const ask = askFor(home);
    return { loc: { home, stateDir: path.join(home, "state") }, company: company(home), canApprove: Boolean(a.canApprove), run: (argv) => run(argv, env), ask: ask ? (m) => ask(m, a.name) : null };
  }

  // ---------------------------------------------------------------- the local launcher (stdio MCP, this computer)
  const win = process.platform === "win32";
  function writeLauncher(home) {
    const L = path.join(home, "bin", win ? "switchyard-mcp.cmd" : "switchyard-mcp");
    if (SMOKE) return L;
    fs.mkdirSync(path.dirname(L), { recursive: true });
    const exe = process.execPath, q = (x) => `'${String(x).replace(/'/g, `'\\''`)}'`;
    fs.writeFileSync(L, win
      ? `@echo off\r\nrem Switchyard as an MCP server for your own agent (Hermes, OpenClaw, ...). Written by the Switchyard app.\r\nset ELECTRON_RUN_AS_NODE=1\r\nset "SWITCHYARD_HOME=${home}"\r\nset SWITCHYARD_AGENT_ID=\r\n"${exe}" "${CLI_SCRIPT}" mcp %*\r\n`
      : `#!/bin/sh\n# Switchyard as an MCP server for your own agent (Hermes, OpenClaw, ...). Written by the Switchyard app.\nunset SWITCHYARD_AGENT_ID\nELECTRON_RUN_AS_NODE=1 SWITCHYARD_HOME=${q(home)} exec ${q(exe)} ${q(CLI_SCRIPT)} mcp "$@"\n`, { mode: 0o755 });
    return L;
  }

  // ---------------------------------------------------------------- how the world reaches it (TLS fronts)
  const quick = { child: null, url: null, error: null, starting: false };
  const ts = { bin: null, status: null, checked: 0, error: null };
  async function tailscaleBin() {
    if (ts.bin) return ts.bin;
    const app_ = process.platform === "darwin" ? "/Applications/Tailscale.app/Contents/MacOS/Tailscale" : null;
    ts.bin = (await which("tailscale")) ?? (app_ && fs.existsSync(app_) ? app_ : null);
    return ts.bin;
  }
  const run = (bin, args, ms = 20_000) => new Promise((ok) => execFile(bin, args, { timeout: ms }, (e, out, err) => ok({ ok: !e, out: String(out ?? ""), err: String(err ?? "") || e?.message || "" })));
  /** Tailscale on this computer: installed, signed in, this machine's HTTPS name, and what Switchyard serves through it. */
  async function tailscale(force = false) {
    if (!force && ts.status && Date.now() - ts.checked < 15_000) return ts.status;
    const bin = await tailscaleBin();
    if (!bin) return (ts.status = { installed: false });
    const s = await run(bin, ["status", "--json"]);
    let j = null; try { j = JSON.parse(s.out); } catch { /* not running */ }
    const dns = j?.Self?.DNSName ? String(j.Self.DNSName).replace(/\.$/, "") : null;
    const out = { installed: true, running: j?.BackendState === "Running", state: j?.BackendState ?? "Stopped", host: dns, port: null, mode: null };
    if (out.running) {
      const sv = await run(bin, ["serve", "status", "--json"]);
      let c = null; try { c = JSON.parse(sv.out || "{}"); } catch { /* none */ }
      const mine = `127.0.0.1:${listening?.port ?? settings().port}`;
      for (const [hp, w] of Object.entries(c?.Web ?? {})) {
        const proxy = Object.values(w?.Handlers ?? {}).map((x) => x?.Proxy ?? "").join(" ");
        if (proxy.includes(mine)) { const port = Number(hp.split(":").pop()); out.port = port; out.mode = c?.AllowFunnel?.[hp] ? "public" : "private"; }
      }
      out.taken443 = Object.keys(c?.Web ?? {}).some((hp) => hp.endsWith(":443") && !Object.values(c.Web[hp]?.Handlers ?? {}).some((x) => String(x?.Proxy ?? "").includes(mine)));
    }
    ts.checked = Date.now(); return (ts.status = out);
  }
  async function tailscaleSet(mode) {
    const bin = await tailscaleBin(); if (!bin) throw new Error("Tailscale is not installed on this computer: get it at tailscale.com/download, sign in, then come back.");
    const t = await tailscale(true);
    if (!t.running) throw new Error("Tailscale is installed but not connected. Open Tailscale and sign in, then try again.");
    if (!listening) throw new Error("the endpoint is not running");
    const target = `http://127.0.0.1:${listening.port}`;
    if (t.port) { await run(bin, [t.mode === "public" ? "funnel" : "serve", `--https=${t.port}`, "off"]); }
    if (mode === "off") { await tailscale(true); changed(); return; }
    const port = t.taken443 ? 8443 : 443;
    const r = await run(bin, [mode === "public" ? "funnel" : "serve", "--bg", `--https=${port}`, target], 40_000);
    if (!r.ok) {
      const why = r.err.trim().split("\n").filter(Boolean).pop() ?? "it refused";
      throw new Error(/funnel/i.test(why) && /not (enabled|allowed)|policy|attribute/i.test(why) ? `Tailscale Funnel is not turned on for your tailnet yet. Turn it on in the Tailscale admin console (Access controls → Funnel), then try again. (${why})` : /https|cert/i.test(why) ? `HTTPS certificates are not turned on for your tailnet. Turn on MagicDNS and HTTPS in the Tailscale admin console (DNS), then try again. (${why})` : `Tailscale said: ${why}`);
    }
    await tailscale(true); changed();
  }
  async function quickOn() {
    if (quick.child || quick.starting) return;
    if (!listening) throw new Error("the endpoint is not running");
    const bin = await which("cloudflared");
    if (!bin) throw new Error("A temporary link uses Cloudflare's free cloudflared. Install it (on a Mac: brew install cloudflared), then try again.");
    quick.starting = true; quick.error = null; quick.url = null; changed();
    const child = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${listening.port}`], { stdio: ["ignore", "pipe", "pipe"] });
    quick.child = child;
    const look = (d) => { const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(d)); if (m && !quick.url) { quick.url = m[0]; quick.starting = false; changed(); } };
    child.stdout.on("data", look); child.stderr.on("data", look);
    child.on("exit", (code) => { if (quick.child === child) { quick.child = null; quick.url = null; quick.starting = false; if (code) quick.error = `the temporary link closed (cloudflared ${code})`; changed(); } });
    setTimeout(() => { if (quick.child === child && !quick.url) { quick.error = "cloudflared did not give a link within 40 seconds"; quickOff(); } }, 40_000);
  }
  function quickOff() { if (quick.child) { try { quick.child.kill(); } catch { /* gone */ } } quick.child = null; quick.url = null; quick.starting = false; changed(); }
  /** The HTTPS addresses this endpoint has now: private (your devices), public (anyone with a key or a sign-in). */
  async function addresses() {
    const t = await tailscale(); const st = settings();
    const tsUrl = t.running && t.port && t.host ? `https://${t.host}${t.port === 443 ? "" : `:${t.port}`}` : null;
    const pub = (t.mode === "public" && tsUrl) || st.ownUrl || quick.url || null;
    const priv = (t.mode === "private" && tsUrl) || null;
    return { private: priv, public: pub, best: pub ?? priv, tailscale: t, ownUrl: st.ownUrl, quick: { url: quick.url, starting: quick.starting, error: quick.error, on: Boolean(quick.child) } };
  }

  // ---------------------------------------------------------------- OAuth 2.1 (Claude, ChatGPT and any MCP client that signs in)
  const oauth = () => ({ clients: {}, ...rj(OAUTH, {}) });
  const codes = new Map();   // code -> { clientId, redirectUri, challenge, home, expires, resource }
  const b64url = (buf) => Buffer.from(buf).toString("base64url");
  const baseOf = (req) => {
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `127.0.0.1:${listening?.port}`).split(",")[0].trim();
    const local = /^(localhost|127\.|\[::1\])/.test(host);
    const proto = String(req.headers["x-forwarded-proto"] ?? (local ? "http" : "https")).split(",")[0].trim();
    return `${proto}://${host}`;
  };
  // One question at a time, and few of them: a public address must not let strangers pile prompts on the founder's screen.
  let asking = false; const asked = [];
  async function consent(clientName, redirect) {
    const hs = homes(); if (!hs.length || asking) return null;
    const now = Date.now(); while (asked.length && now - asked[0] > 600_000) asked.shift();
    if (asked.length >= 6) return null;
    asked.push(now); asking = true;
    try { return await consentNow(clientName, redirect, hs); } finally { asking = false; }
  }
  async function consentNow(clientName, redirect, hs) {
    const w = focus();
    const list = [active().home, ...hs.filter((h) => h !== active().home)].slice(0, 4);
    const host = (() => { try { return new URL(redirect).host; } catch { return "an unknown address"; } })();
    const r = await dialog.showMessageBox(w ?? undefined, {
      type: "question", message: `${clientName} wants to work with your startup`,
      detail: `${clientName} (returning to ${host}) asks to run a startup for you: read what needs you, give work, answer decisions and sign off, as you. Review items still need your approval in Switchyard unless you allow it for this connection.\n\nAllow only if you started connecting ${clientName} just now.`,
      buttons: [...list.map((h) => `Allow for ${company(h) || path.basename(h)}`), "Deny"], cancelId: list.length, defaultId: list.length, noLink: true,
    });
    return r.response < list.length ? list[r.response] : null;
  }
  function issue(home, { clientId, name, kind }) {
    const st = readCo(home); const token = newToken(), refresh = `syr_${crypto.randomBytes(24).toString("base64url")}`;
    let a = clientId ? st.agents.find((x) => x.oauthClient === clientId) : null;
    if (!a) { a = { id: `ag-${crypto.randomBytes(4).toString("hex")}`, kind, name: String(name).slice(0, 60), slug: slugOf(company(home)) || null, createdAt: new Date().toISOString(), canApprove: false, notify: null, lastSeen: null, oauthClient: clientId }; st.agents.push(a); }
    Object.assign(a, { tokenHash: hash(token), refreshHash: hash(refresh), tokenExpires: new Date(Date.now() + TOKEN_DAYS * 86_400_000).toISOString() });
    writeCo(home, st); changed();
    return { access_token: token, token_type: "Bearer", expires_in: TOKEN_DAYS * 86_400, refresh_token: refresh, scope: "switchyard" };
  }
  const readBody = async (req) => { let body = ""; for await (const c of req) { body += c; if (body.length > 1_000_000) throw Object.assign(new Error("too large"), { code: 413 }); } return body; };
  const formOrJson = (req, body) => { if (/json/.test(String(req.headers["content-type"] ?? ""))) { try { return JSON.parse(body || "{}"); } catch { return {}; } } return Object.fromEntries(new URLSearchParams(body)); };
  const page = (title, text) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#050505;color:#eee;font:15px/1.5 -apple-system,system-ui,sans-serif}main{max-width:420px;padding:32px;text-align:center}h1{font-weight:500;font-size:22px;margin:0 0 10px}p{color:#aaa;margin:0}</style><main><h1>${title}</h1><p>${text}</p></main>`;

  // ---------------------------------------------------------------- the endpoint (127.0.0.1 only)
  let server = null, listening = null, lastError = null;
  function start() {
    if (server || SMOKE) return;
    const st = settings(); if (!st.enabled) return;
    server = http.createServer(async (req, res) => {
      const json = (code, body, h = {}) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", ...h }); res.end(body === null ? "" : JSON.stringify(body)); };
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id", "access-control-allow-methods": "GET, POST, DELETE, OPTIONS", "access-control-expose-headers": "mcp-session-id, www-authenticate" };
      try {
        const url = new URL(req.url, "http://x"); const base = baseOf(req);
        if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
        if (url.pathname === "/health") return json(200, { ok: true, app: "switchyard" });
        // ---- OAuth discovery (RFC 9728 protected resource, RFC 8414 authorization server)
        if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return json(200, { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: ["switchyard"], resource_name: "Switchyard" }, cors);
        if (url.pathname.startsWith("/.well-known/oauth-authorization-server") || url.pathname.startsWith("/.well-known/openid-configuration"))
          return json(200, { issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["switchyard"] }, cors);
        if (url.pathname === "/oauth/register" && req.method === "POST") {
          const m = formOrJson(req, await readBody(req));
          const uris = Array.isArray(m.redirect_uris) ? m.redirect_uris.filter((u) => typeof u === "string" && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)/.test(u)) : [];
          if (!uris.length) return json(400, { error: "invalid_redirect_uri", error_description: "redirect_uris must be https (or http on localhost)" }, cors);
          const o = oauth(); const id = `syc_${crypto.randomBytes(12).toString("base64url")}`;
          o.clients[id] = { name: String(m.client_name ?? "An MCP client").slice(0, 60), redirect_uris: uris.slice(0, 10), createdAt: new Date().toISOString() };
          const ids = Object.keys(o.clients); if (ids.length > 200) for (const k of ids.slice(0, ids.length - 200)) delete o.clients[k];
          wj(OAUTH, o, 0o600);
          return json(201, { client_id: id, client_name: o.clients[id].name, redirect_uris: o.clients[id].redirect_uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, cors);
        }
        if (url.pathname === "/oauth/authorize" && req.method === "GET") {
          const q = url.searchParams; const c = oauth().clients[q.get("client_id") ?? ""];
          const ru = q.get("redirect_uri") ?? "";
          const html = (code, t, x) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(page(t, x)); };
          if (!c || !c.redirect_uris.includes(ru)) return html(400, "This sign-in is not valid", "The app that sent you here is not registered with Switchyard, or its return address changed. Start connecting again from that app.");
          const back = (p) => { const u = new URL(ru); for (const [k, v] of Object.entries(p)) if (v != null) u.searchParams.set(k, v); if (q.get("state")) u.searchParams.set("state", q.get("state")); res.writeHead(302, { location: u.toString(), "cache-control": "no-store" }); res.end(); };
          if (q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) return back({ error: "invalid_request", error_description: "authorization code with PKCE (S256) is required" });
          const home = await consent(c.name, ru);
          if (!home) return back({ error: "access_denied", error_description: "the founder did not allow it" });
          const code = b64url(crypto.randomBytes(24));
          for (const [k, c] of codes) if (c.expires < Date.now()) codes.delete(k);
          codes.set(code, { clientId: q.get("client_id"), redirectUri: ru, challenge: q.get("code_challenge"), home, expires: Date.now() + 300_000 });
          return back({ code });
        }
        if (url.pathname === "/oauth/token" && req.method === "POST") {
          const m = formOrJson(req, await readBody(req)); const bad = (e, d) => json(400, { error: e, error_description: d }, cors);
          if (m.grant_type === "authorization_code") {
            const c = codes.get(String(m.code ?? "")); codes.delete(String(m.code ?? ""));
            if (!c || c.expires < Date.now()) return bad("invalid_grant", "the code is unknown or expired");
            if (c.clientId !== m.client_id || c.redirectUri !== m.redirect_uri) return bad("invalid_grant", "client or redirect does not match");
            if (b64url(crypto.createHash("sha256").update(String(m.code_verifier ?? "")).digest()) !== c.challenge) return bad("invalid_grant", "PKCE verification failed");
            const cl = oauth().clients[c.clientId];
            return json(200, issue(c.home, { clientId: c.clientId, name: cl?.name ?? "An MCP client", kind: kindFromName(cl?.name ?? "") }), cors);
          }
          if (m.grant_type === "refresh_token") {
            const h = hash(String(m.refresh_token ?? ""));
            for (const home of homes()) { const a = readCo(home).agents.find((x) => x.refreshHash === h); if (a) return json(200, issue(home, { clientId: a.oauthClient, name: a.name, kind: a.kind }), cors); }
            return bad("invalid_grant", "the refresh token is unknown (the connection was removed)");
          }
          return bad("unsupported_grant_type", "authorization_code or refresh_token");
        }
        // ---- the tools: a key opens one startup
        const origin = req.headers.origin; if (origin && req.headers["sec-fetch-mode"] && !/^https:\/\/(claude\.ai|chatgpt\.com|chat\.openai\.com)$/.test(origin) && !/^https?:\/\/(localhost|127\.)/.test(origin)) return json(403, { error: "not from a browser page" });
        const m = /^\/mcp\/?$/.exec(url.pathname);   // the key travels in a header only: never in an address, where logs keep it
        const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ""))?.[1]?.trim();
        const hit = findAgent(bearer);
        if (!hit) return json(401, { error: "unauthorized", error_description: "a Switchyard key or sign-in is needed (Switchyard > Your agents)" }, { ...cors, "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` });
        seen(hit.home, hit.a.id);
        const ctx = await ctxFor(hit.home, hit.a); const b = await B();
        const body = req.method === "POST" ? await readBody(req) : "";
        if (m) {
          if (req.method === "GET") return json(405, { error: "this server answers POST only (no server-sent stream)" }, { ...cors, allow: "POST, DELETE" });
          if (req.method === "DELETE") return json(200, {}, cors);
          if (req.method !== "POST") return json(405, { error: "POST only" }, cors);
          let msg; try { msg = JSON.parse(body); } catch { return json(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, cors); }
          const many = Array.isArray(msg) ? msg : [msg];
          const out = (await Promise.all(many.map((x) => b.handleRpc(x, ctx)))).filter(Boolean);
          const sid = { ...cors, "mcp-session-id": req.headers["mcp-session-id"] || crypto.randomUUID() };
          if (!out.length) return json(202, null, sid);
          return json(200, Array.isArray(msg) ? out : out[0], sid);
        }
        if (url.pathname === "/skill.md" && req.method === "GET") { res.writeHead(200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" }); return res.end(b.skillMarkdown({ company: company(hit.home) || "your company" })); }
        if (url.pathname === "/v1/tools" && req.method === "GET") return json(200, { tools: b.toolList(ctx) });
        if (url.pathname === "/v1/updates" && req.method === "GET") { const s = url.searchParams.get("since"); const r = b.updates(ctx, s == null ? undefined : Number(s)); return json(200, { ok: true, ...r.json, text: r.text }); }
        if (url.pathname === "/v1/call" && req.method === "POST") {
          let m2; try { m2 = JSON.parse(body || "{}"); } catch { return json(400, { ok: false, error: "the body is one JSON object: {\"tool\": \"...\", \"arguments\": {...}}" }); }
          const r = await b.callTool(String(m2.tool ?? ""), m2.arguments ?? m2.args ?? {}, ctx);
          return json(r.isError ? 400 : 200, { ok: !r.isError, text: r.text, data: r.json ?? null });
        }
        if (url.pathname === "/v1/ask" && req.method === "POST") { let m3 = {}; try { m3 = JSON.parse(body || "{}"); } catch { /* empty */ } const r = await b.callTool("switchyard_ask", { message: m3.message }, ctx); return json(r.isError ? 400 : 200, { ok: !r.isError, text: r.text }); }
        return json(404, { error: "not found" });
      } catch (e) { try { json(e.code === 413 ? 413 : 500, { error: String(e?.message ?? e) }); } catch { /* sent */ } }
    });
    server.on("error", (e) => { lastError = e.code === "EADDRINUSE" ? `port ${st.port} is taken by another program; choose another` : e.message; try { server.close(); } catch { /* closed */ } server = null; listening = null; changed(); });
    server.listen(st.port, "127.0.0.1", () => { listening = { port: server.address().port }; lastError = null; changed(); });
  }
  function stopServer() { if (server) { try { server.close(); } catch { /* closed */ } server = null; listening = null; } }

  // ---------------------------------------------------------------- setup, per connection
  const slugOf = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24);
  async function setupFor(home, a, token) {
    const L = writeLauncher(home); const name = `switchyard${a.slug ? `-${a.slug}` : ""}`; const ad = await addresses();
    const base = ad.best; const url = base ? `${base}/mcp` : null; const envName = `SWITCHYARD_${(a.slug || "KEY").toUpperCase().replace(/-/g, "_")}_KEY`;
    const T = "\u0000KEY\u0000";   // where the key goes: the window shows it masked, the copy carries it
    const fill = (s) => ({ text: s.split(T).join(token ?? ""), shown: s.split(T).join(mask(token)) });
    return {
      name, envName, launcher: L, args: ["--agent", a.id], hasKey: Boolean(token), masked: mask(token), base, url, private: ad.private, public: ad.public, oauth: Boolean(a.oauthClient),
      local: {
        hermes: `mcp_servers:\n  ${name}:\n    command: ${JSON.stringify(L)}\n    args: ["--agent", "${a.id}"]\n`,
        openclaw: `openclaw mcp add ${name} --command ${JSON.stringify(L)} --arg --agent --arg ${a.id}`,
        openclawJson: JSON.stringify({ mcp: { servers: { [name]: { command: L, args: ["--agent", a.id] } } } }, null, 2),
        claw: JSON.stringify({ mcpServers: { [name]: { command: L, args: ["--agent", a.id] } } }, null, 2),
      },
      remote: url ? {
        hermesEnv: fill(`echo '${envName}=${T}' >> ~/.hermes/.env && chmod 600 ~/.hermes/.env`),
        hermes: `mcp_servers:\n  ${name}:\n    url: "${url}"\n    headers:\n      Authorization: "Bearer \${${envName}}"\n`,
        hermesSkill: `mkdir -p ~/.hermes/skills/productivity/switchyard && set -a && . ~/.hermes/.env && set +a && curl -fsS -H "Authorization: Bearer $${envName}" ${base}/skill.md -o ~/.hermes/skills/productivity/switchyard/SKILL.md`,
        openclawEnv: fill(`echo '${envName}=${T}' >> ~/.openclaw/.env && chmod 600 ~/.openclaw/.env`),
        openclaw: `{\n  mcp: {\n    servers: {\n      "${name}": {\n        url: "${url}",\n        transport: "streamable-http",\n        headers: { Authorization: "Bearer \${${envName}}" }\n      }\n    }\n  }\n}`,
        claw: `{\n  "mcpServers": {\n    "${name}": {\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer \${${envName}}" }\n    }\n  }\n}`,
        grok: fill(`import os\nfrom xai_sdk.tools import mcp\n\n# keep the key in your secret store; ${envName} here\ntools = [mcp(server_url="${url}", server_label="switchyard", authorization=os.environ["${envName}"])]`),
        rest: `curl -fsS ${base}/v1/call -H "Authorization: Bearer $${envName}" -H "content-type: application/json" -d '{"tool":"switchyard_needs_me","arguments":{}}'`,
        key: fill(T),
      } : null,
    };
  }
  const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  async function writeSkill(home, dir) { const b = await B(); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "SKILL.md"), b.skillMarkdown({ company: company(home) || "your company" })); return dir; }
  /** One click, for an agent on this computer: its MCP server entry (stdio, no key) and the Switchyard skill. */
  async function connect(home, a) {
    const sn = await setupFor(home, a, null); const h = os.homedir(); const done = [], todo = [];
    if (a.kind === "hermes") {
      const root = path.join(h, ".hermes"); const cfg = path.join(root, "config.yaml");
      if (!exists(root)) throw new Error("Hermes Agent is not set up on this computer (no ~/.hermes). Install it and run it once, then press Connect again. If it runs on a server, choose \"It runs on a server\".");
      done.push(`Skill installed: ${await writeSkill(home, path.join(root, "skills", "productivity", "switchyard"))}`);
      let y = exists(cfg) ? fs.readFileSync(cfg, "utf8") : "";
      if (new RegExp(`^\\s+${sn.name}:\\s*$`, "m").test(y)) done.push(`config.yaml already lists ${sn.name}`);
      else {
        const block = `  ${sn.name}:\n    command: ${JSON.stringify(sn.launcher)}\n    args: ["--agent", "${a.id}"]\n`;
        if (/^mcp_servers:\s*$/m.test(y)) y = y.replace(/^mcp_servers:\s*$/m, (x) => `${x}\n${block.replace(/\n$/, "")}`);
        else if (/^mcp_servers:/m.test(y)) { todo.push("Your config.yaml writes mcp_servers in a form Switchyard won't edit: add the block below by hand"); y = null; }
        else y = `${y.replace(/\s*$/, "\n")}\n# added by Switchyard\nmcp_servers:\n${block}`;
        if (y !== null) { if (exists(cfg)) fs.copyFileSync(cfg, `${cfg}.before-switchyard`); fs.writeFileSync(cfg, y); done.push(`MCP server ${sn.name} added to ${cfg} (the old file is beside it as config.yaml.before-switchyard)`); }
      }
      todo.push("Restart Hermes, or send it /reload-mcp. Then message it from any channel: \"what needs me in Switchyard?\"");
    } else if (a.kind === "openclaw") {
      const root = path.join(h, ".openclaw");
      if (!exists(root)) throw new Error("OpenClaw is not set up on this computer (no ~/.openclaw). Install it and run onboarding, then press Connect again. If it runs on a server, choose \"It runs on a server\".");
      done.push(`Skill installed: ${await writeSkill(home, path.join(root, "skills", "switchyard"))}`);
      const bin = await which("openclaw");
      if (bin) {
        const r = await run(bin, ["mcp", "add", sn.name, "--command", sn.launcher, "--arg", "--agent", "--arg", a.id], 30_000);
        if (!r.ok && !/exist/i.test(r.err + r.out)) todo.push(`openclaw mcp add did not finish (${r.err.trim().split("\n").pop()}): add it with the command below`); else done.push(`MCP server ${sn.name} added (openclaw mcp add)`);
      } else todo.push("The openclaw command is not on this computer's PATH: run the command below where it is");
      todo.push("Restart the gateway (openclaw gateway restart). Then message it on any channel: \"what needs me in Switchyard?\"");
    } else if (a.kind === "claude") {
      // the Claude desktop app runs local MCP servers from claude_desktop_config.json
      const dir = process.platform === "darwin" ? path.join(h, "Library", "Application Support", "Claude") : process.platform === "win32" ? path.join(process.env.APPDATA || path.join(h, "AppData", "Roaming"), "Claude") : path.join(h, ".config", "Claude");
      if (!exists(dir)) throw new Error("The Claude desktop app is not on this computer. Get it at claude.ai/download, open it once, then press Connect again.");
      const cfg = path.join(dir, "claude_desktop_config.json");
      let j = {}; if (exists(cfg)) { try { j = JSON.parse(fs.readFileSync(cfg, "utf8") || "{}"); } catch { throw new Error(`Claude's settings file is not valid JSON (${cfg}); fix it or add the entry below by hand.`); } }
      if (j.mcpServers?.[sn.name]) done.push(`Claude already lists ${sn.name}`);
      else { if (exists(cfg)) fs.copyFileSync(cfg, `${cfg}.before-switchyard`); j.mcpServers = { ...(j.mcpServers ?? {}), [sn.name]: { command: sn.launcher, args: ["--agent", a.id] } }; fs.writeFileSync(cfg, JSON.stringify(j, null, 2) + "\n"); done.push("Switchyard added to the Claude desktop app (its old settings are kept beside it)"); }
      todo.push("Quit Claude and open it again. Then ask it: \"what needs me in Switchyard?\"");
    } else throw new Error("one-click connect is for Hermes Agent, OpenClaw and the Claude desktop app on this computer");
    return { done, todo };
  }

  // ---------------------------------------------------------------- push: what needs the founder, to the agent's webhook
  async function notifyTick() {
    const b = await B();
    for (const home of homes()) {
      const st = readCo(home); const sec = secrets(home); let dirty = false;
      for (const a of st.agents.filter((x) => x.notify?.url)) {
        try {
          const r = b.updates({ loc: { home, stateDir: path.join(home, "state") } }, Number.isInteger(a.notify.cursor) ? a.notify.cursor : undefined).json;
          const items = Number.isInteger(a.notify.cursor) ? r.items.filter((x) => x.needsYou || x.type === "deliverable.submitted" || x.type === "decision.requested") : [];
          if (items.length) {
            const co = company(home); const text = `Switchyard${co ? ` · ${co}` : ""}: ${items.length === 1 ? items[0].text : `${items.length} updates\n${items.map((x) => `• ${x.text}`).join("\n")}`}`;
            const secret = sec[a.id]?.notifySecret ?? ""; const isClaw = a.notify.kind === "openclaw";
            const body = JSON.stringify(isClaw ? { message: `Tell the founder, briefly, on their usual channel:\n${text}`, name: "Switchyard", deliver: true, channel: "last" } : { source: "switchyard", company: co, text, items });
            const tsec = String(Math.floor(Date.now() / 1000));
            const headers = { "content-type": "application/json", ...(isClaw && secret ? { authorization: `Bearer ${secret}` } : {}), ...(!isClaw && secret ? { "x-switchyard-timestamp": tsec, "x-switchyard-signature": `sha256=${crypto.createHmac("sha256", secret).update(`${tsec}.${body}`).digest("hex")}` } : {}) };
            const res = await fetch(a.notify.url, { method: "POST", headers, body, signal: AbortSignal.timeout(15_000) });
            a.notify.last = { at: new Date().toISOString(), ok: res.ok, status: res.status, sent: items.length };
          }
          a.notify.cursor = r.cursor; dirty = true;
        } catch (e) { a.notify.last = { at: new Date().toISOString(), ok: false, error: String(e?.message ?? e).slice(0, 200) }; dirty = true; }
      }
      if (dirty) writeCo(home, st);
    }
    changed();
  }
  let timer = null;

  // ---------------------------------------------------------------- the window's calls (the startup on screen)
  const H = () => active().home;
  /** One connection per agent: copies of a kind that were never used, never connected and push nothing are folded away. */
  function tidy(home) {
    const st = readCo(home); const sec = secrets(home); const keep = []; const seenKind = new Set(); let gone = 0;
    const used = (a) => Boolean(a.lastSeen || a.oauthClient || a.notify || a.connectedAt || a.canApprove);
    const order = [...st.agents.filter(used), ...st.agents.filter((a) => !used(a))];
    for (const a of order) { if (!used(a) && seenKind.has(a.kind)) { gone++; delete sec[a.id]; continue; } seenKind.add(a.kind); keep.push(a); }
    if (gone) { st.agents = st.agents.filter((a) => keep.includes(a)); writeCo(home, st); saveSecrets(home, sec); }
    return st;
  }
  async function view() {
    const home = H(); const st = tidy(home); const sec = secrets(home); const s = settings(); const ad = await addresses();
    return {
      enabled: s.enabled, port: s.port, listening, error: lastError, company: company(home), addresses: ad,
      agents: st.agents.map((a) => ({ ...a, tokenHash: undefined, refreshHash: undefined, hasToken: Boolean(sec[a.id]?.token), notifySecretSet: Boolean(sec[a.id]?.notifySecret) })),
    };
  }
  const need = (id) => { const home = H(); const st = readCo(home); const a = st.agents.find((x) => x.id === id); if (!a) throw new Error("that connection is gone"); return { home, st, a }; };
  const ops = {
    state: view,
    add: async ({ kind }) => {
      if (!KINDS[kind]) throw new Error("pick an agent");
      const home = H(); const st = tidy(home);
      const had = st.agents.find((x) => x.kind === kind && !x.oauthClient); if (had) return { id: had.id, existing: true };   // one per agent: open the one there is
      const id = `ag-${crypto.randomBytes(4).toString("hex")}`;
      const a = { id, kind, name: KINDS[kind].name, slug: slugOf(company(home)) || null, createdAt: new Date().toISOString(), tokenHash: null, canApprove: false, notify: null, lastSeen: null };
      st.agents.push(a); writeCo(home, st); start(); changed();
      return { id };
    },
    setup: async ({ id }) => { const { home, a } = need(id); return setupFor(home, a, secrets(home)[id]?.token ?? null); },
    // A key only for an agent elsewhere: an agent on this computer needs none, Claude and ChatGPT sign in instead.
    key: async ({ id }) => { const { home, st, a } = need(id); const token = newToken(); a.tokenHash = hash(token); delete a.tokenExpires; writeCo(home, st); const sec = secrets(home); sec[id] = { ...(sec[id] ?? {}), token }; saveSecrets(home, sec); changed(); return setupFor(home, a, token); },
    connect: async ({ id }) => { const { home, a } = need(id); const r = await connect(home, a); const st = readCo(home); const x = st.agents.find((y) => y.id === id); if (x) { x.connectedAt = new Date().toISOString(); writeCo(home, st); changed(); } return r; },
    remove: async ({ id }) => { const home = H(); const st = readCo(home); st.agents = st.agents.filter((x) => x.id !== id); writeCo(home, st); const sec = secrets(home); delete sec[id]; saveSecrets(home, sec); changed(); return true; },
    set: async ({ id, canApprove, notify, name }) => {
      const { home, st, a } = need(id);
      if (typeof canApprove === "boolean") a.canApprove = canApprove;
      if (typeof name === "string") { const n = name.trim().slice(0, 60); if (!n) throw new Error("give it a name"); a.name = n; }
      if (notify === null) a.notify = null;
      else if (notify && typeof notify === "object") {
        const url = String(notify.url ?? "").trim();
        if (!/^https:\/\/\S+$/.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) throw new Error("the webhook address is https:// (or http:// on this computer)");
        a.notify = { url, kind: notify.kind === "openclaw" ? "openclaw" : "generic", cursor: a.notify?.cursor ?? null, last: a.notify?.last ?? null };
        if (typeof notify.secret === "string" && notify.secret.trim()) { const sec = secrets(home); sec[id] = { ...(sec[id] ?? {}), notifySecret: notify.secret.trim() }; saveSecrets(home, sec); }
      }
      writeCo(home, st); changed(); return view();
    },
    server: async ({ enabled, port, ownUrl }) => {
      const st = settings();
      if (typeof enabled === "boolean") st.enabled = enabled;
      if (port !== undefined) { const p = Number(port); if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error("the port is a number from 1024 to 65535"); st.port = p; }
      if (ownUrl !== undefined) {
        if (ownUrl === null || ownUrl === "") st.ownUrl = null;
        else { let u; try { u = new URL(String(ownUrl).trim()); } catch { throw new Error("that is not an address"); } if (u.protocol !== "https:") throw new Error("your own address must be https://"); st.ownUrl = `${u.origin}${u.pathname.replace(/\/(mcp)?\/?$/, "")}`; }
      }
      saveSettings(st); if (!st.enabled) { quickOff(); stopServer(); } else { stopServer(); start(); } changed(); return view();
    },
    tailscale: async ({ mode }) => { await tailscaleSet(mode === "public" ? "public" : mode === "private" ? "private" : "off"); return view(); },
    quick: async ({ on }) => { if (on) await quickOn(); else quickOff(); return view(); },
    test: async ({ id }) => {
      const { home, a } = need(id); const t = secrets(home)[id]?.token; if (!listening) throw new Error("the endpoint is not running");
      const ad = await addresses(); const base = ad.best ?? `http://127.0.0.1:${listening.port}`;
      if (!t) { const r = await fetch(`${base}/.well-known/oauth-protected-resource`, { signal: AbortSignal.timeout(15_000) }); return { ok: r.ok, via: base, tools: null }; }
      const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), signal: AbortSignal.timeout(15_000) }).then((x) => x.json());
      void a; return { ok: Boolean(r.result), tools: r.result?.tools?.length ?? 0, via: base };
    },
  };
  for (const [op, fn] of Object.entries(ops)) ipcMain.handle(`switchyard:bridge:${op}`, (_e, arg) => fn(arg ?? {}));

  function boot() { start(); if (!SMOKE && !timer) timer = setInterval(() => void notifyTick().catch(() => {}), 60_000); }
  function stop() { quickOff(); stopServer(); if (timer) clearInterval(timer); timer = null; }
  return { boot, stop };
};
