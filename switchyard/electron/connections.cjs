// Connections in the desktop app (core/connections.mjs holds the rules and the catalogue): connecting an app, keeping
// its key or approval in this computer's key vault, and the gateway that makes the calls. An agent never holds a
// secret: `switchyard use <app> <tool>` asks the gateway on 127.0.0.1, which checks the founder's rules for that
// connection (on/off, read-only, who may use it), makes the call and logs it.
const { ipcMain, shell, app } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const browserApproval = require("./oauth-return.cjs");

exports.create = function create({ SMOKE, send, stateDir, canWriteState, routes = {}, record = null }) {
  const DIR = path.join(app.getPath("userData"), "connections");
  const handle = (ch, fn) => ipcMain.handle(`switchyard:conn:${ch}`, (_e, arg) => fn(arg ?? {}));
  let modp = null;
  const C = () => (modp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "connections.mjs")).href));
  const vault = require("./vault.cjs").create({ dir: DIR, SMOKE });
  const secretsFile = vault.file("secrets.bin");
  const secrets = () => { try { return secretsFile.read(); } catch { return {}; } };
  const setSecret = (id, value) => { const all = secrets(); if (value == null) delete all[id]; else all[id] = value; secretsFile.write(all); };
  const noWrites = () => { if (SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT) throw new Error("smoke runs don't change connections"); };

  // ---------------------------------------------------------------- programs on this computer (npx, uvx …)
  const { userPath, which } = require("./userpath.cjs");
  const has = async (cmd) => Boolean(await which(cmd));
  const KEEP = ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "SystemRoot", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "NVM_DIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"];
  /** What a server on this computer is started with: the founder's PATH, a few plain variables and its own keys. Nothing else. */
  async function childEnv(extra) { const env = {}; for (const k of KEEP) if (process.env[k] != null) env[k] = process.env[k]; return { ...env, PATH: await userPath(), ...extra }; }

  // ---------------------------------------------------------------- live clients, one per connection
  const clients = new Map();   // id -> { client, timer }
  function drop(id) { const c = clients.get(id); if (c) { clearTimeout(c.timer); clients.delete(id); void c.client.close().catch(() => {}); } }
  async function freshOauth(c, conn, { force = false } = {}) {
    const all = secrets(); const o = all[conn.id]?.oauth; if (!o) throw Object.assign(new Error(`${conn.name} needs to be approved again`), { status: 401 });
    if (!force && !c.expiresSoon(o)) return o.access;
    if (!o.refresh) { if (force) throw Object.assign(new Error(`${conn.name} needs to be approved again`), { status: 401 }); return o.access; }
    try {
      const t = await c.refreshAccess({ fetch, tokenEndpoint: o.tokenEndpoint, client: o.client, refresh: o.refresh, resource: o.resource });
      setSecret(conn.id, { ...all[conn.id], oauth: { ...o, access: t.access, refresh: t.refresh ?? o.refresh, expiresAt: t.expiresAt } });
      return t.access;
    } catch (e) { throw Object.assign(new Error(`${conn.name} needs to be approved again (${e.message})`), { status: 401 }); }
  }
  async function clientFor(conn) {
    const c = await C(); const hit = clients.get(conn.id);
    const idle = () => setTimeout(() => drop(conn.id), 5 * 60_000);
    if (hit) { clearTimeout(hit.timer); hit.timer = idle(); return hit.client; }
    let client;
    if (conn.way.kind === "local") {
      const sec = secrets()[conn.id] ?? {};
      client = c.stdioClient({ spawn, command: conn.way.command, args: conn.way.args, env: await childEnv(sec.env ?? {}), cwd: os.homedir(), startMs: 120_000 });
    } else {
      const headers = async () => {
        if (conn.way.kind === "open") return {};
        if (conn.way.kind === "token") { const t = secrets()[conn.id]?.token; if (!t) throw new Error(`${conn.name} has no key saved`); return conn.way.header ? { [conn.way.header]: t } : { authorization: `Bearer ${t}` }; }
        return { authorization: `Bearer ${await freshOauth(c, conn)}` };
      };
      client = c.httpClient({ fetch, url: conn.way.url, headers });
    }
    clients.set(conn.id, { client, timer: idle() });
    return client;
  }
  /** Run f(client); when an approval has lapsed, renew it once and try again. */
  async function withClient(conn, f) {
    const c = await C();
    try { return await f(await clientFor(conn)); }
    catch (e) {
      if (e.status !== 401 || conn.way.kind !== "oauth") throw e;
      await freshOauth(c, conn, { force: true }); drop(conn.id);
      return f(await clientFor(conn));
    }
  }

  // ---------------------------------------------------------------- the record
  const read = async () => (await C()).readState(DIR);
  async function patch(id, change) { const c = await C(); const st = c.readState(DIR); if (!st.items[id]) throw new Error("no such connection"); st.items[id] = { ...st.items[id], ...change }; c.writeState(DIR, st); return st.items[id]; }
  async function state() {
    const c = await C(); const st = c.readState(DIR);
    const [npx, uvx] = await Promise.all([has("npx"), has("uvx")]);
    return { githubCode: pending?.githubCode, items: Object.values(st.items).map((x) => c.publicConn(x)), catalog: c.catalogView(), categories: c.CATEGORIES, uses: c.recentUses(DIR, 40), vault: vault.kind(), programs: { npx, uvx }, gateway: gate ? { port: gate.port } : null, returnAddress: browserApproval.redirect, readOnly: SMOKE && !process.env.SWITCHYARD_SMOKE_ACCOUNT };
  }
  const changed = async () => { const s = await state(); send("switchyard:conn:update", s); return s; };
  /** Ask the app for its tools and save what it answered (also the proof the connection works). */
  async function refreshTools(id) {
    const c = await C(); const conn = (await read()).items[id]; if (!conn) throw new Error("no such connection");
    try {
      const tools = (await withClient(conn, (cl) => cl.listTools())).map(c.toolView);
      await patch(id, { tools, toolsAt: new Date().toISOString(), status: "ok", error: null });
    } catch (e) { drop(id); await patch(id, { status: e.status === 401 ? "approve" : "error", error: String(e.message ?? e).slice(0, 400) }); throw e; }
  }

  // ---------------------------------------------------------------- connecting
  let pending = null;   // one approval in the browser at a time
  async function approve(c, { conn, way, fields }) {
    if (way.githubDevice) {
      pending?.cancel();
      const controller=new AbortController();
      const flow=pending={cancel:()=>controller.abort()};
      try {
        const result=await require("./github-device.cjs").githubDevice({
          fetch,signal:controller.signal,includePrivate:fields.includePrivate===true,
          show:async code=>{
            flow.githubCode=code;
            await changed();
            controller.signal.throwIfAborted();
            await shell.openExternal("https://github.com/login/device");
          }
        });
        app.focus({steal:true});
        return result;
      } finally {
        if(pending===flow) pending=null;
        void changed().catch(()=>{});
      }
    }
    const d = await c.discover({ fetch, url: way.url });
    if (d.open) return { kind: "open" };
    pending?.cancel();
    const p = c.pkce(); const wait = pending = browserApproval.begin(p.state);
    try {
      const redirect = browserApproval.redirect;
      const client = way.app
        ? { clientId: String(fields.clientId ?? "").trim() || (() => { throw new Error(`paste the client id of ${way.app.label}`); })(), clientSecret: String(fields.clientSecret ?? "").trim() || null }
        : await c.registerClient({ fetch, meta: d.meta, redirect });
      const scope = way.scope != null ? way.scope : d.scope;
      await shell.openExternal(c.authorizeUrl({ meta: d.meta, clientId: client.clientId, redirect, challenge: p.challenge, state: p.state, scope, resource: d.resource }));
      const code = await wait.code;
      const t = await c.exchangeCode({ fetch, tokenEndpoint: d.meta.token_endpoint, client, code, verifier: p.verifier, redirect, resource: d.resource });
      try { app.focus({ steal: true }); } catch { /* the window is still there */ }
      return { kind: "oauth", oauth: { ...t, tokenEndpoint: d.meta.token_endpoint, client, resource: d.resource } };
    } finally { wait.cancel(); if (pending===wait) pending=null; }
  }

  handle("state", state);
  handle("cancel", async () => { pending?.cancel(); pending = null; return true; });
  /**
   * Connect an app: { catalogId, way: <index> } from the catalogue, or { custom: { name, address | command } } for the
   * founder's own; fields carries what the way asks for (key, clientId, clientSecret, env{}, ask{}).
   */
  handle("connect", async ({ catalogId = null, way: wayIndex = 0, custom = null, fields = {} }) => {
    noWrites(); const c = await C(); const st = c.readState(DIR);
    let name, src;
    if (custom) {
      name = String(custom.name ?? "").trim() || "My app";
      if (custom.command) src = { kind: "local", ...c.splitCommand(custom.command), env: Object.keys(fields.env ?? {}).map((n) => ({ name: n })) };
      else src = { kind: fields.key ? "token" : "oauth", url: String(custom.address ?? "").trim(), header: custom.header || null };
    } else {
      const entry = c.catalogEntry(catalogId); if (!entry) throw new Error("that app is not in the catalogue");
      if (entry.closed && entry.ways[wayIndex]?.kind === "oauth") throw new Error(entry.closed);
      name = entry.name; src = entry.ways[wayIndex]; if (!src) throw new Error("that way to connect does not exist");
    }
    let conn, secret = null;
    if (src.kind === "local") {
      const env = {}; for (const e of src.env ?? []) { const v = String(fields.env?.[e.name] ?? "").trim(); if (v) env[e.name] = v; else if (e.secret) throw new Error(`${e.label ?? e.name} is needed`); }
      const extra = (src.ask ?? []).map((q) => String(fields.ask?.[q.name] ?? "").trim()).filter(Boolean);
      if ((src.ask ?? []).length && extra.length < src.ask.length) throw new Error(`${src.ask[0].label} is needed`);
      if (!(await has(src.command)) && !path.isAbsolute(src.command)) throw new Error(`"${src.command}" is not installed on this computer${src.command === "npx" ? " (it comes with Node.js: nodejs.org)" : src.command === "uvx" ? " (it comes with uv: docs.astral.sh/uv)" : ""}`);
      conn = c.newConnection({ id: catalogId ?? name, catalogId, name, way: { kind: "local", command: src.command, args: [...src.args, ...extra], envNames: Object.keys(env) } });
      secret = Object.keys(env).length ? { env } : null;
    } else if (src.kind === "token") {
      const key = String(fields.key ?? "").trim(); if (key.length < 8) throw new Error(`paste the ${src.label ?? "key"}`);
      conn = c.newConnection({ id: catalogId ?? name, catalogId, name, way: { kind: "token", url: src.url, header: src.header } }); secret = { token: key };
    } else if (src.kind === "open") {
      conn = c.newConnection({ id: catalogId ?? name, catalogId, name, way: { kind: "open", url: src.url } });
    } else {
      conn = c.newConnection({ id: catalogId ?? name, catalogId, name, way: { kind: "oauth", url: src.url } });
      const got = await approve(c, { conn, way: src, fields });
      if (got.kind === "open") conn.way = c.cleanWay({ kind: "open", url: src.url }); else secret = { oauth: got.oauth };
    }
    conn.id = c.uniqueId(st, conn.id);
    const fresh = c.readState(DIR); fresh.items[conn.id] = conn; c.writeState(DIR, fresh);
    if (secret) setSecret(conn.id, secret);
    // prove it works before calling it connected; a connection that cannot list its tools is not kept
    try { await refreshTools(conn.id); }
    catch (e) { const s2 = c.readState(DIR); delete s2.items[conn.id]; c.writeState(DIR, s2); setSecret(conn.id, null); drop(conn.id); throw new Error(`${name} did not connect: ${e.message}`); }
    return changed();
  });
  /** Approve again a connection whose approval lapsed (same app, same settings). */
  handle("reconnect", async ({ id, fields = {} }) => {
    noWrites(); const c = await C(); const conn = (await read()).items[id]; if (!conn || conn.way.kind !== "oauth") throw new Error("that connection has nothing to approve");
    const entry = conn.catalogId ? c.catalogEntry(conn.catalogId) : null; const src = entry?.ways.find((w) => w.kind === "oauth" && w.url === conn.way.url) ?? { kind: "oauth", url: conn.way.url };
    const old = secrets()[id]?.oauth?.client;
    const got = await approve(c, { conn, way: src, fields: { includePrivate: src.githubDevice && secrets()[id]?.oauth?.scope?.split(/[, ]+/).includes("repo"), clientId: fields.clientId ?? (src.app ? old?.clientId : undefined), clientSecret: fields.clientSecret ?? (src.app ? old?.clientSecret : undefined) } });
    if (got.kind === "oauth") setSecret(id, { oauth: got.oauth });
    await patch(id,{organization:null,connectedAt:new Date().toISOString()});
    drop(id); await refreshTools(id); return changed();
  });
  handle("disconnect", async ({ id }) => { noWrites(); const c = await C(); const st = c.readState(DIR); delete st.items[id]; c.writeState(DIR, st); setSecret(id, null); drop(id); return changed(); });
  handle("organizations", async ({id,connectedAt,select})=>{
    noWrites();
    const c=await C(),conn=(await read()).items[id];
    if(!conn?.enabled || conn.connectedAt!==connectedAt || !c.publicConn(conn).supportsOrganizations)
      throw Error("Check the connection and try again.");
    const rows=c.organizationChoices(await withClient(conn,cl=>cl.callTool("list_organizations",{})));
    if(select===undefined)return rows;
    const choice=rows.find(r=>r.id===select);
    const state=c.readState(DIR),current=state.items[id];
    if(!choice || !current?.enabled || current.connectedAt!==connectedAt)throw Error("Organization unavailable. Refresh the list.");
    current.organization=choice;
    c.writeState(DIR,state);
    await changed();
    return rows;
  });
  handle("toggle", async ({ id, enabled, changes, assistant, departments }) => {
    noWrites(); const ch = {};
    if (typeof enabled === "boolean") ch.enabled = enabled;
    if (typeof changes === "boolean") ch.changes = changes;
    if (typeof assistant === "boolean") ch.assistant = assistant;
    if (departments === null || Array.isArray(departments)) ch.departments = departments === null ? null : departments.map(String).slice(0, 200);
    await patch(id, ch); if (ch.enabled === false) drop(id); return changed();
  });
  handle("test", async ({ id }) => { noWrites(); try { await refreshTools(id); } catch { /* the saved status says why */ } return changed(); });
  handle("tools", async ({ id }) => { const c = await C(); const conn = (await read()).items[id]; if (!conn) throw new Error("no such connection"); return c.publicConn(conn, { withInput: true }); });
  handle("search", async ({ query }) => (await C()).searchRegistry({ fetch, query }));

  // ---------------------------------------------------------------- the gateway (for `switchyard connections` / `switchyard use`)
  let gate = null;
  const gateFile = stateDir ? path.join(stateDir, ".gateway.json") : null;
  async function use({ who, connection, tool, args, readOnly=false, expectedAccount, expectedOrganization }) {
    const c = await C(); const conn = (await read()).items[String(connection ?? "")];
    if(expectedAccount && conn?.connectedAt!==expectedAccount) return {ok:false,error:"Connection changed. Select the account again."};
    const no = c.refusal(conn, who, String(tool ?? ""));
    if (no) { const asked = conn && typeof who === "object" ? await askFor(conn, who, String(tool ?? ""), no).catch(() => null) : null; return { ok: false, error: asked ? `${no}. ${asked}` : no }; }
    if(readOnly && !conn.tools.find(t=>t.name===tool)?.readOnly) return {ok:false,error:"This tool is no longer read-only."};
    if(expectedOrganization!==undefined && expectedOrganization!==(conn.organization?.id??null))return {ok:false,error:"Organization changed. Review the target again."};
    try { args=c.organizationArgs(conn,tool,args); } catch(e){return {ok:false,error:e.message};}
    const t0 = Date.now(); const whoName = typeof who === "object" ? who.id : who;
    try {
      const r = await withClient(conn, (cl) => cl.callTool(tool, args && typeof args === "object" ? args : {}));
      c.logUse(DIR, { ts: new Date().toISOString(), who: whoName, connection: conn.id, tool, ok: !r?.isError, ms: Date.now() - t0 });
      send("switchyard:conn:used", { connection: conn.id });
      return { ok: !r?.isError, text: c.resultText(r), ...(r?.isError ? { error: "the app reported an error" } : {}) };
    } catch (e) {
      if (e.status === 401) await patch(conn.id, { status: "approve", error: String(e.message).slice(0, 300) }).then(changed, () => {});
      c.logUse(DIR, { ts: new Date().toISOString(), who: whoName, connection: conn.id, tool, ok: false, ms: Date.now() - t0, error: String(e.message).slice(0, 200) });
      return { ok: false, error: String(e.message ?? e) };
    }
  }
  // ---------------------------------------------------------------- asking instead of failing (core/rounds.mjs)
  // An agent refused by a connection it is not allowed to use asks the founder: a decision request "Allow" / "Not now".
  // A yes is applied by applyAsks (the app's pump), so the agent's next try works. Never while the app only reads.
  const R = () => (roundsp ??= import(pathToFileURL(path.join(__dirname, "..", "core", "rounds.mjs")).href));
  let roundsp = null;
  async function askFor(conn, who, tool, why) {
    if (!record || !canWriteState || !conn.enabled) return null;
    const changes = /read-only here/.test(why), closed = /not open to/.test(why);
    if (!changes && !closed) return null;
    const { store, loc } = await record(); const snap = store.load(loc); const r = await R();
    const data = r.connectionAsk(snap, { agentId: who.id, connection: conn.id, name: conn.name, tool, changes: changes && !closed, department: who.department });
    if (!data) return "The founder has already been asked; try again once they answer.";
    const ev = store.append({ actor: "system", type: "decision.requested", data }, loc);
    return `The founder has been asked (${ev.data.id}); try again once they answer.`;
  }
  async function applyAsks() {
    if (!record || !canWriteState) return 0;
    const { store, loc } = await record(); const r = await R(); const items = (await read()).items;
    const grants = r.connectionGrants(store.load(loc), items);
    for (const g of grants) {
      const conn = items[g.connection]; const ch = {};
      if (g.department && Array.isArray(conn.departments)) ch.departments = [...new Set([...conn.departments, g.department])];
      if (g.changes) ch.changes = true;
      if (Object.keys(ch).length) await patch(g.connection, ch);
    }
    if (grants.length) changed();
    return grants.length;
  }

  function startGateway() {
    if (gate || !gateFile || !canWriteState) return;
    const token = crypto.randomBytes(24).toString("base64url");
    const server = http.createServer(async (req, res) => {
      const json = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      try {
        const given = Buffer.from(String(req.headers.authorization ?? "")), want = Buffer.from(`Bearer ${token}`);
        if (given.length !== want.length || !crypto.timingSafeEqual(given, want) || req.headers.origin) return json(401, { ok: false, error: "not allowed" });
        let body = ""; for await (const chunk of req) { body += chunk; if (body.length > 1_000_000) return json(413, { ok: false, error: "too large" }); }
        const m = body ? JSON.parse(body) : {}; const c = await C();
        const who = m.who && typeof m.who === "object" ? { id: String(m.who.id), department: String(m.who.department ?? "") } : m.who === "assistant" ? "assistant" : "founder";
        if (req.method === "POST" && req.url === "/list") {
          const st = c.readState(DIR);
          return json(200, { ok: true, connections: Object.values(st.items).filter((x) => !c.refusal(x, who, null)).map((x) => ({ id: x.id, name: x.name, status: x.status, readOnly: !x.changes, tools: x.tools.filter((t) => x.changes || t.readOnly).map((t) => (m.connection === x.id ? t : { name: t.name, description: t.description, readOnly: t.readOnly })), hidden: x.changes ? 0 : x.tools.filter((t) => !t.readOnly).length })) });
        }
        if (req.method === "POST" && req.url === "/use") return json(200, await use({ who, connection: m.connection, tool: m.tool, args: m.args }));
        if (req.method === "POST" && Object.hasOwn(routes, req.url)) return json(200, await routes[req.url](m, who));
        return json(404, { ok: false, error: "not found" });
      } catch (e) { return json(400, { ok: false, error: String(e.message ?? e) }); }
    });
    server.on("error", () => { gate = null; });
    server.listen(0, "127.0.0.1", () => {
      gate = { server, port: server.address().port, token };
      try { fs.mkdirSync(path.dirname(gateFile), { recursive: true }); fs.writeFileSync(gateFile, JSON.stringify({ port: gate.port, token, pid: process.pid }), { mode: 0o600 }); } catch { /* the CLI will say the app is not open */ }
    });
  }
  function stop() {
    pending?.cancel();
    for (const id of [...clients.keys()]) drop(id);
    if (gate) { try { gate.server.close(); } catch { /* closing */ } try { const j = JSON.parse(fs.readFileSync(gateFile, "utf8")); if (j.pid === process.pid) fs.rmSync(gateFile, { force: true }); } catch { /* gone */ } gate = null; }
  }
  async function codeList(who) {
    const c=await C(),st=await read();
    return Object.values(st.items).filter(x=>!c.refusal(x,who,null))
      .map(x=>({id:x.id,name:x.name,connectedAt:x.connectedAt,organization:x.organization,changesDisabled:!x.changes && x.tools.some(t=>!t.readOnly),tools:x.tools.filter(t=>x.changes||t.readOnly)}));
  }
  return { state, startGateway, stop, use, applyAsks, codeList };
};
