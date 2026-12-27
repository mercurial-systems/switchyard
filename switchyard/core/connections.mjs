// Connections: the apps a founder connects so the company's agents can read and act in them (electron/connections.cjs
// keeps them and runs the local gateway; views/Connections.tsx is the store; `switchyard connections` / `switchyard use`
// is how an agent reaches one). Node built-ins only.
//
// Every connection is a tool server that speaks MCP, reached one of three ways: the app's own hosted server after the
// founder approves on the app's own page (OAuth, with Switchyard as the client), the hosted server with a key the
// founder made, or a server that runs on this computer. Secrets stay in this computer's key vault; an agent never sees
// them, it asks the gateway to make the call. A connection starts read-only: only tools its server marks as read-only
// run until the founder allows changes.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROTOCOL = '2025-06-18';
export const CLIENT = { name: 'Switchyard', version: '1' };
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// ------------------------------------------------------------------ the record of what is connected (no secrets)
export const connPaths = (dir) => ({ dir, file: join(dir, 'connections.json'), vault: join(dir, 'secrets.bin'), uses: join(dir, 'uses.jsonl') });
export function readState(dir) {
  try { const s = JSON.parse(readFileSync(connPaths(dir).file, 'utf8')); if (s?.version === 1 && s.items && typeof s.items === 'object') return s; } catch { /* first run */ }
  return { version: 1, items: {} };
}
export function writeState(dir, state) {
  const p = connPaths(dir); mkdirSync(dir, { recursive: true });
  const tmp = `${p.file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(state, null, 1), { mode: 0o600 }); renameSync(tmp, p.file);
  return state;
}
export function logUse(dir, entry) { try { mkdirSync(dir, { recursive: true }); appendFileSync(connPaths(dir).uses, `${JSON.stringify(entry)}\n`, { mode: 0o600 }); } catch { /* the log is a convenience */ } }
export function recentUses(dir, n = 200) {
  try { return readFileSync(connPaths(dir).uses, 'utf8').trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse(); } catch { return []; }
}

/** Check a way to connect that a person typed or the catalogue offers. Returns the cleaned way or throws the reason. */
export function cleanWay(way) {
  const kind = way?.kind;
  if (kind === 'oauth' || kind === 'token' || kind === 'open') {
    let u; try { u = new URL(String(way.url ?? '').trim()); } catch { throw new Error('that is not a web address'); }
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('a connection address must start with https://');
    u.hash = '';
    return { kind, url: u.toString(), ...(kind === 'token' ? { header: way.header ? String(way.header).slice(0, 60) : null } : {}), ...(way.clientId ? { clientId: String(way.clientId).slice(0, 200) } : {}), ...(way.scope ? { scope: String(way.scope).slice(0, 400) } : {}) };
  }
  if (kind === 'local') {
    const command = String(way.command ?? '').trim(); if (!command || /[\n\r\0]/.test(command)) throw new Error('give the command that starts the server');
    const args = (Array.isArray(way.args) ? way.args : []).map((a) => String(a)).filter((a) => !/\0/.test(a)).slice(0, 40);
    return { kind, command, args, envNames: (Array.isArray(way.envNames) ? way.envNames : []).map((n) => String(n)).filter((n) => /^[A-Za-z_][A-Za-z0-9_]{0,80}$/.test(n)).slice(0, 20) };
  }
  throw new Error('unknown way to connect');
}
/** Split a typed command line into the command and its arguments (quotes respected). */
export function splitCommand(line) {
  const out = []; let cur = '', q = null, any = false;
  for (const ch of String(line ?? '').trim()) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return { command: out[0] ?? '', args: out.slice(1) };
}
export function newConnection({ id, catalogId = null, name, way, now = new Date().toISOString() }) {
  return { id: slug(id || name) || `app-${randomBytes(3).toString('hex')}`, catalogId, name: clip(name, 60), way: cleanWay(way), enabled: true, changes: false, assistant: true, departments: null,
    connectedAt: now, status: 'new', error: null, tools: [], toolsAt: null, who: null };
}
export const uniqueId = (state, id) => { let k = id, n = 2; while (state.items[k]) k = `${id}-${n++}`; return k; };

/** May `who` ('founder', 'assistant', or an agent { id, department }) use this tool on this connection? Returns null or the reason not. */
export function refusal(conn, who, tool) {
  if (!conn) return 'no such connection';
  if (!conn.enabled) return `${conn.name} is switched off`;
  if (who === 'assistant' && !conn.assistant) return `the founder has not let the assistant use ${conn.name}`;
  if (who && typeof who === 'object' && conn.departments && !conn.departments.includes(who.department)) return `${conn.name} is not open to the ${who.department} department`;
  if (tool) {
    const t = conn.tools.find((x) => x.name === tool);
    if (!t) return `${conn.name} has no tool called "${tool}" (run: switchyard connections ${conn.id})`;
    if (!conn.changes && !t.readOnly) return `${conn.name} is read-only here and "${tool}" can change things. The founder can allow changes in Connections.`;
  }
  return null;
}
export const toolView = (t) => ({ name: String(t.name), description: clip(t.description ?? t.title ?? '', 400), readOnly: t.annotations?.readOnlyHint === true, input: t.inputSchema ?? null });
/** What the app and the CLI may show of a connection: never a secret. */
export function publicConn(c, { withInput = false } = {}) {
  const { id, catalogId, name, way, enabled, changes, assistant, departments, connectedAt, status, error, tools, toolsAt, who } = c;
  const w = way.kind === 'local' ? { kind: 'local', command: way.command, args: way.args, envNames: way.envNames } : { kind: way.kind, url: way.url };
  return { organization:c.organization, supportsOrganizations:tools.some(t=>t.name==='list_organizations' && t.readOnly) && tools.some(organizationField), id, catalogId, name, way: w, enabled, changes, assistant, departments, connectedAt, status, error, toolsAt, who, tools: tools.map((t) => (withInput ? t : { name: t.name, description: t.description, readOnly: t.readOnly })) };
}
/** A tool result as text an agent can read: text parts joined, other parts named, cut to `max` characters. */
export function resultText(result, max = 48_000) {
  const parts = [];
  for (const c of result?.content ?? []) {
    if (c.type === 'text') parts.push(c.text);
    else if (c.type === 'resource' && c.resource?.text) parts.push(c.resource.text);
    else if (c.type === 'resource_link') parts.push(`[link: ${c.uri}]`);
    else parts.push(`[${c.type ?? 'content'}${c.mimeType ? ` ${c.mimeType}` : ''} left out]`);
  }
  if (!parts.length && result?.structuredContent != null) parts.push(JSON.stringify(result.structuredContent, null, 1));
  const text = parts.join('\n');
  return text.length > max ? `${text.slice(0, max)}\n… (cut: ${text.length - max} more characters; ask for less)` : text;
}

// ------------------------------------------------------------------ approving on the app's own page (MCP authorization, OAuth 2.1 + PKCE)
const j = async (r) => { try { return await r.json(); } catch { return null; } };
const getJson = async (fetch, url) => { try { const r = await fetch(url, { headers: { accept: 'application/json', 'MCP-Protocol-Version': PROTOCOL }, redirect: 'follow' }); return r.ok ? await j(r) : null; } catch { return null; } };
/** The well-known addresses to try for a base address and a name, most specific first. */
export function wellKnown(base, name) {
  const u = new URL(base); const path = u.pathname.replace(/\/+$/, '');
  const out = []; if (path) out.push(`${u.origin}/.well-known/${name}${path}`); out.push(`${u.origin}/.well-known/${name}`);
  return out;
}
export function parseChallenge(header) {
  const out = {}; for (const m of String(header ?? '').matchAll(/([a-z_]+)="([^"]*)"/gi)) out[m[1].toLowerCase()] = m[2]; return out;
}
/**
 * Find how a tool server wants to be approved. Returns { resource, issuer, meta, scope } where meta has
 * authorization_endpoint, token_endpoint and (when any client may register) registration_endpoint.
 * Throws 'open' style info as { open: true } when the server answers without any approval.
 */
export async function discover({ fetch, url }) {
  let challenge = {}, open = false;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } }) });
    if (r.status === 401) challenge = parseChallenge(r.headers.get('www-authenticate')); else if (r.ok) open = true;
    try { await r.body?.cancel(); } catch { /* done with it */ }
  } catch (e) { throw new Error(`could not reach ${new URL(url).host} (${e.cause?.code ?? e.message})`); }
  if (open) return { open: true };
  let prm = challenge.resource_metadata ? await getJson(fetch, challenge.resource_metadata) : null;
  for (const u of prm ? [] : wellKnown(url, 'oauth-protected-resource')) { prm = await getJson(fetch, u); if (prm) break; }
  const issuer = prm?.authorization_servers?.[0] ?? new URL(url).origin;
  let meta = null;
  const tries = [...wellKnown(issuer, 'oauth-authorization-server'), ...wellKnown(issuer, 'openid-configuration'), `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`];
  for (const u of tries) { const m = await getJson(fetch, u); if (m?.authorization_endpoint && m?.token_endpoint) { meta = m; break; } }
  if (!meta) throw new Error(`${new URL(url).host} did not say how to approve a connection`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) if (meta[k] && !/^https:\/\//.test(meta[k]) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(meta[k])) throw new Error('the approval page is not on a secure address');
  if (Array.isArray(meta.code_challenge_methods_supported) && !meta.code_challenge_methods_supported.includes('S256')) throw new Error('this app does not support the secure approval Switchyard needs (PKCE)');
  const scope = challenge.scope || (Array.isArray(prm?.scopes_supported) ? prm.scopes_supported.join(' ') : '') || '';
  return { open: false, resource: prm?.resource ?? url, issuer, scope, meta: { authorization_endpoint: meta.authorization_endpoint, token_endpoint: meta.token_endpoint, registration_endpoint: meta.registration_endpoint ?? null } };
}
/** Register Switchyard as a client for one connection (only where the app lets any client register). */
export async function registerClient({ fetch, meta, redirect }) {
  if (!meta.registration_endpoint) throw new Error('this app only lets apps it already knows connect this way. Use a key instead, if it offers one.');
  const r = await fetch(meta.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ client_name: CLIENT.name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native' }) });
  const b = await j(r); if (!r.ok || !b?.client_id) throw new Error(`the app would not register Switchyard (${b?.error_description || b?.error || r.status})`);
  return { clientId: b.client_id, clientSecret: b.client_secret ?? null };
}
export function pkce() { const verifier = randomBytes(48).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), state: randomBytes(16).toString('base64url') }; }
export function authorizeUrl({ meta, clientId, redirect, challenge, state, scope, resource }) {
  const u = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state, ...(scope ? { scope } : {}), ...(resource ? { resource } : {}) })) u.searchParams.set(k, v);
  return u.toString();
}
async function tokenCall({ fetch, tokenEndpoint, client, body }) {
  const form = new URLSearchParams({ ...body, client_id: client.clientId, ...(client.clientSecret ? { client_secret: client.clientSecret } : {}) });
  const r = await fetch(tokenEndpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString() });
  const b = await j(r); if (!r.ok || !b?.access_token) { const e = new Error(`the app did not give access (${b?.error_description || b?.error || r.status})`); e.code = b?.error; throw e; }
  return { access: b.access_token, refresh: b.refresh_token ?? null, expiresAt: b.expires_in ? Date.now() + Number(b.expires_in) * 1000 : null, scope: b.scope ?? null };
}
export const exchangeCode = ({ fetch, tokenEndpoint, client, code, verifier, redirect, resource }) => tokenCall({ fetch, tokenEndpoint, client, body: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect, ...(resource ? { resource } : {}) } });
export const refreshAccess = ({ fetch, tokenEndpoint, client, refresh, resource }) => tokenCall({ fetch, tokenEndpoint, client, body: { grant_type: 'refresh_token', refresh_token: refresh, ...(resource ? { resource } : {}) } });
export const expiresSoon = (oauth, now = Date.now()) => oauth?.expiresAt != null && oauth.expiresAt - now < 60_000;

// ------------------------------------------------------------------ talking to a tool server
const rpcError = (e) => { const err = new Error(clip(e?.message ?? 'the app refused the call', 600)); err.rpc = e?.code; return err; };
/** Read a text/event-stream body until the JSON-RPC answer with this id arrives. */
async function answerFromStream(body, id, signal) {
  const reader = body.getReader(); const dec = new TextDecoder(); let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, k); buf = buf.slice(k).replace(/^\r?\n\r?\n/, '');
        const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue;
        let m; try { m = JSON.parse(data); } catch { continue; }
        for (const one of Array.isArray(m) ? m : [m]) if (one && one.id === id && ('result' in one || 'error' in one)) return one;
      }
      if (signal?.aborted) break;
    }
  } finally { try { await reader.cancel(); } catch { /* closed */ } }
  throw new Error('the app closed the connection before answering');
}
/**
 * A client for a hosted tool server (Streamable HTTP). headers(): the request's extra headers, read at each call so a
 * refreshed approval is used. Throws an Error with .status 401 when the server wants (new) approval.
 */
export function httpClient({ fetch, url, headers = async () => ({}), timeoutMs = 25_000 }) {
  let session = null, ready = false, seq = 1, version = PROTOCOL;
  async function post(msg, { expect = true } = {}) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(ready ? { 'MCP-Protocol-Version': version } : {}), ...(session ? { 'Mcp-Session-Id': session } : {}), ...(await headers()) }, body: JSON.stringify(msg) });
      if (r.status === 401 || r.status === 403) { const e = new Error(r.status === 401 ? 'the app wants you to approve the connection again' : 'the app refused: this connection is not allowed to do that'); e.status = r.status; e.challenge = r.headers.get('www-authenticate'); try { await r.body?.cancel(); } catch { /* done */ } throw e; }
      if (r.status === 404 && session) { const e = new Error('the session ended'); e.status = 404; throw e; }
      if (!r.ok) { const t = clip(await r.text().catch(() => ''), 300); const e = new Error(`the app answered ${r.status}${t ? `: ${t}` : ''}`); e.status = r.status; throw e; }
      const sid = r.headers.get('mcp-session-id'); if (sid) session = sid;
      if (!expect) { try { await r.body?.cancel(); } catch { /* done */ } return null; }
      const type = r.headers.get('content-type') ?? '';
      const ans = type.includes('text/event-stream') ? await answerFromStream(r.body, msg.id, ctl.signal) : await r.json();
      const one = Array.isArray(ans) ? ans.find((a) => a.id === msg.id) : ans;
      if (!one) throw new Error('the app sent no answer');
      if (one.error) throw rpcError(one.error);
      return one.result;
    } catch (e) { if (e.name === 'AbortError') throw new Error('the app took too long to answer'); throw e; }
    finally { clearTimeout(timer); }
  }
  const call = (method, params) => post({ jsonrpc: '2.0', id: seq++, method, ...(params ? { params } : {}) });
  async function initialize() {
    session = null; ready = false;
    const r = await call('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT });
    version = r?.protocolVersion ?? PROTOCOL; ready = true;
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { expect: false }).catch(() => {});
    return { server: r?.serverInfo ?? null, instructions: r?.instructions ?? null };
  }
  async function withSession(f) {
    if (!ready) await initialize();
    try { return await f(); } catch (e) { if (e.status !== 404) throw e; await initialize(); return f(); }
  }
  return {
    initialize,
    listTools: () => withSession(async () => { const out = []; let cursor; for (let n = 0; n < 20; n++) { const r = await call('tools/list', cursor ? { cursor } : undefined); out.push(...(r?.tools ?? [])); cursor = r?.nextCursor; if (!cursor) break; } return out; }),
    callTool: (name, args) => withSession(() => call('tools/call', { name, arguments: args ?? {} })),
    close: async () => { if (session) { try { const r = await fetch(url, { method: 'DELETE', headers: { 'Mcp-Session-Id': session, ...(await headers()) } }); await r.body?.cancel(); } catch { /* best effort */ } } session = null; ready = false; },
  };
}
/** A client for a tool server that runs on this computer (stdio: one JSON message per line). spawn = child_process.spawn. */
export function stdioClient({ spawn, command, args = [], env = {}, cwd, timeoutMs = 25_000, startMs = 60_000 }) {
  let child = null, ready = null, seq = 1, buf = '', err = '';
  const waiting = new Map();
  function start() {
    child = spawn(command, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const fail = (why) => { for (const w of waiting.values()) w.no(new Error(why)); waiting.clear(); child = null; ready = null; };
    child.on('error', (e) => fail(e.code === 'ENOENT' ? `"${command}" is not installed on this computer` : `could not start ${command}: ${e.message}`));
    child.on('exit', (code) => fail(`the server stopped${code ? ` (exit ${code})` : ''}${err ? `: ${clip(err.trim().split('\n').slice(-3).join(' '), 300)}` : ''}`));
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      buf += d; let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1); if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.id != null && waiting.has(m.id) && ('result' in m || 'error' in m)) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.no(rpcError(m.error)) : w.ok(m.result); }
        else if (m.id != null && m.method) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported by this client' } });   // a request from the server
      }
    });
  }
  const send = (m) => { try { child?.stdin.write(`${JSON.stringify(m)}\n`); } catch { /* the exit handler reports it */ } };
  const call = (method, params, ms = timeoutMs) => new Promise((ok, no) => {
    if (!child) return no(new Error('the server is not running'));
    const id = seq++; const timer = setTimeout(() => { waiting.delete(id); no(new Error('the server took too long to answer')); }, ms);
    waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } });
    send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
  });
  async function initialize() {
    if (!child) start();
    ready ??= call('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT }, startMs).then((r) => { send({ jsonrpc: '2.0', method: 'notifications/initialized' }); return { server: r?.serverInfo ?? null, instructions: r?.instructions ?? null }; });
    try { return await ready; } catch (e) { ready = null; throw e; }
  }
  return {
    initialize,
    listTools: async () => { await initialize(); const out = []; let cursor; for (let n = 0; n < 20; n++) { const r = await call('tools/list', cursor ? { cursor } : undefined); out.push(...(r?.tools ?? [])); cursor = r?.nextCursor; if (!cursor) break; } return out; },
    callTool: async (name, args) => { await initialize(); return call('tools/call', { name, arguments: args ?? {} }); },
    close: async () => { const c = child; child = null; ready = null; if (c) { try { c.stdin.end(); } catch { /* gone */ } setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 1500).unref?.(); } },
    get running() { return Boolean(child); },
  };
}

// ------------------------------------------------------------------ the catalogue
// Every address and command here was read on the app's own documentation. Ways, in the order offered:
//   approve  the app's hosted server; the founder approves on the app's own page and any client may register
//   app      the same, but the app only accepts a client the founder registered with it (they paste its id and secret)
//   key      the hosted server with a key the founder made in the app
//   local    a server that runs on this computer
// `closed` marks an app whose hosted server only accepts clients it has approved, which Switchyard is not yet.
const approve = (url, extra = {}) => ({ kind: 'oauth', url, ...extra });
const withApp = (url, app, extra = {}) => ({ kind: 'oauth', url, app, ...extra });
const key = (url, label, where, extra = {}) => ({ kind: 'token', url, label, where, ...extra });
const local = (line, env = [], extra = {}) => ({ kind: 'local', ...splitCommand(line), env, ...extra });
const secret = (name, label, where = '') => ({ name, label, where, secret: true });
export const CATEGORIES = [
  ['work', 'Docs and planning'], ['talk', 'Mail, calendar and chat'], ['code', 'Code and shipping'], ['customers', 'Customers and sales'],
  ['money', 'Money'], ['numbers', 'Numbers'], ['design', 'Design and web'], ['research', 'Search and research'], ['computer', 'On this computer'],
];
const GOOGLE_APP = { label: 'a Google Cloud OAuth client', where: 'Google Cloud console → APIs & Services → Credentials → Create OAuth client (Desktop app), with the Workspace MCP APIs turned on for the project', secret: true };
export const CATALOG = [
  // ---- docs and planning
  { id: 'notion', name: 'Notion', cat: 'work', blurb: 'Search, read and write pages and databases.', ways: [approve('https://mcp.notion.com/mcp'), local('npx -y @notionhq/notion-mcp-server', [secret('NOTION_TOKEN', 'Integration token', 'notion.so/profile/integrations')])] },
  { id: 'linear', name: 'Linear', cat: 'work', blurb: 'Issues, projects and cycles.', ways: [approve('https://mcp.linear.app/mcp'), key('https://mcp.linear.app/mcp', 'API key', 'Linear → Settings → Security & access → Personal API keys')] },
  { id: 'atlassian', name: 'Jira and Confluence', cat: 'work', blurb: 'Atlassian issues, boards and pages.', ways: [approve('https://mcp.atlassian.com/v2/mcp')] },
  { id: 'asana', name: 'Asana', cat: 'work', blurb: 'Tasks, projects and goals.', ways: [withApp('https://mcp.asana.com/v2/mcp', { label: 'an Asana MCP app', where: 'Asana developer console → Create new app → MCP app', secret: true }, { scope: '' })] },
  { id: 'monday', name: 'monday.com', cat: 'work', blurb: 'Boards, items and updates.', ways: [approve('https://mcp.monday.com/mcp'), local('npx -y @mondaydotcomorg/monday-api-mcp@latest', [secret('MONDAY_TOKEN', 'Access token', 'monday.com → your picture → Developers → My access tokens')])] },
  { id: 'clickup', name: 'ClickUp', cat: 'work', blurb: 'Tasks, lists and docs.', ways: [approve('https://mcp.clickup.com/mcp')] },
  { id: 'airtable', name: 'Airtable', cat: 'work', blurb: 'Bases, tables and records.', ways: [approve('https://mcp.airtable.com/mcp')] },
  { id: 'granola', name: 'Granola', cat: 'work', blurb: 'Meeting notes and transcripts.', ways: [approve('https://mcp.granola.ai/mcp')] },
  { id: 'calendly', name: 'Calendly', cat: 'work', blurb: 'Event types, bookings and availability.', ways: [approve('https://mcp.calendly.com')] },
  { id: 'zapier', name: 'Zapier', cat: 'work', blurb: 'Reach thousands of other apps through your Zapier account.', ways: [approve('https://mcp.zapier.com/api/v1/connect'), key('https://mcp.zapier.com/api/v1/connect', 'Connection token', 'mcp.zapier.com')] },
  // ---- mail, calendar and chat
  { id: 'gmail', name: 'Gmail', cat: 'talk', blurb: 'Read, search and draft email.', ways: [withApp('https://gmailmcp.googleapis.com/mcp/v1', GOOGLE_APP)] },
  { id: 'google-calendar', name: 'Google Calendar', cat: 'talk', blurb: 'Events and free time.', ways: [withApp('https://calendarmcp.googleapis.com/mcp/v1', GOOGLE_APP)] },
  { id: 'google-drive', name: 'Google Drive', cat: 'talk', blurb: 'Find and read files.', ways: [withApp('https://drivemcp.googleapis.com/mcp/v1', GOOGLE_APP)] },
  { id: 'slack', name: 'Slack', cat: 'talk', blurb: 'Channels, messages and search.', closed: 'Slack only sends people back to an https address, and a desktop app has none. It opens up once Switchyard has its own return address.', ways: [withApp('https://mcp.slack.com/mcp', { label: 'a Slack app', where: 'api.slack.com/apps → Create an app for your own workspace (an internal app), then its Client ID and Client Secret', secret: true })] },
  { id: 'microsoft-365', name: 'Outlook and Teams', cat: 'talk', blurb: 'Microsoft 365 mail, calendar, Teams and files (work or school accounts).', ways: [local('npx -y @microsoft/workiq mcp', [], { note: 'An admin has to turn Work IQ on for your organisation first.' })] },
  { id: 'intercom', name: 'Intercom', cat: 'talk', blurb: 'Conversations and contacts.', ways: [approve('https://mcp.intercom.com/mcp'), key('https://mcp.intercom.com/mcp', 'Access token', 'Intercom → Settings → Developer Hub → your app → Authentication')] },
  // ---- code and shipping
  { id: 'github', name: 'GitHub', cat: 'code', blurb: 'Repositories, issues, pull requests and actions.', ways: [approve('https://api.githubcopilot.com/mcp/', { githubDevice: true })] },
  { id: 'gitlab', name: 'GitLab', cat: 'code', blurb: 'Projects, merge requests and pipelines.', ways: [approve('https://gitlab.com/api/v4/mcp', { scope: 'mcp' }), key('https://gitlab.com/api/v4/mcp', 'Fine-grained personal access token', 'GitLab → Preferences → Access tokens (with the MCP tool resource)')] },
  { id: 'sentry', name: 'Sentry', cat: 'code', blurb: 'Errors, issues and releases.', ways: [approve('https://mcp.sentry.dev/mcp')] },
  { id: 'vercel', name: 'Vercel', cat: 'code', blurb: 'Projects, deployments and logs.', closed: 'Vercel only connects apps it has reviewed. Switchyard is not on its list yet.', ways: [approve('https://mcp.vercel.com')] },
  { id: 'supabase', name: 'Supabase', cat: 'code', blurb: 'Database, auth and storage.', ways: [approve('https://mcp.supabase.com/mcp'), key('https://mcp.supabase.com/mcp', 'Personal access token', 'supabase.com/dashboard/account/tokens')] },
  { id: 'cloudflare', name: 'Cloudflare', cat: 'code', blurb: 'Workers, DNS, storage and the rest of the Cloudflare API.', ways: [approve('https://mcp.cloudflare.com/mcp'), key('https://mcp.cloudflare.com/mcp', 'API token', 'dash.cloudflare.com/profile/api-tokens')] },
  { id: 'neon', name: 'Neon', cat: 'code', blurb: 'Postgres projects and branches (for development).', ways: [approve('https://mcp.neon.tech/mcp'), key('https://mcp.neon.tech/mcp', 'API key', 'console.neon.tech → Account settings → API keys')] },
  { id: 'datadog', name: 'Datadog', cat: 'code', blurb: 'Logs, metrics, traces and monitors.', ways: [approve('https://mcp.datadoghq.com/v1/mcp'), key('https://mcp.datadoghq.com/v1/mcp', 'Personal access token', 'Datadog → Personal settings → Access tokens')] },
  { id: 'pagerduty', name: 'PagerDuty', cat: 'code', blurb: 'Incidents, on-call and services.', ways: [local('uvx pagerduty-mcp', [secret('PAGERDUTY_USER_API_KEY', 'User API token', 'PagerDuty → My profile → User settings → API access')])] },
  { id: 'huggingface', name: 'Hugging Face', cat: 'code', blurb: 'Models, datasets, Spaces and papers.', ways: [approve('https://huggingface.co/mcp?login'), key('https://huggingface.co/mcp', 'Access token', 'huggingface.co/settings/tokens'), { kind: 'open', url: 'https://huggingface.co/mcp' }] },
  // ---- customers and sales
  { id: 'hubspot', name: 'HubSpot', cat: 'customers', blurb: 'Contacts, companies and deals.', ways: [withApp('https://mcp.hubspot.com', { label: 'a HubSpot MCP connector', where: 'HubSpot → Development → MCP Connectors → Create', secret: true })] },
  { id: 'attio', name: 'Attio', cat: 'customers', blurb: 'People, companies and lists.', ways: [approve('https://mcp.attio.com/mcp')] },
  { id: 'pipedrive', name: 'Pipedrive', cat: 'customers', blurb: 'Deals, people and activities.', ways: [approve('https://mcp.pipedrive.ai/mcp')] },
  // ---- money
  { id: 'stripe', name: 'Stripe', cat: 'money', blurb: 'Customers, payments, invoices and subscriptions.', ways: [approve('https://mcp.stripe.com'), key('https://mcp.stripe.com', 'Agent API key', 'dashboard.stripe.com → Developers → API keys → Agent keys')] },
  { id: 'mercury', name: 'Mercury', cat: 'money', blurb: 'Accounts and transactions. Agents can ask for a payment; only you approve one.', ways: [approve('https://mcp.mercury.com/mcp')] },
  { id: 'square', name: 'Square', cat: 'money', blurb: 'Orders, catalog and customers.', ways: [local('npx -y square-mcp-server start', [secret('ACCESS_TOKEN', 'Access token', 'developer.squareup.com → your application → Credentials'), { name: 'PRODUCTION', label: 'Use live data ("true") or leave empty for the sandbox', secret: false }])] },
  // ---- numbers
  { id: 'posthog', name: 'PostHog', cat: 'numbers', blurb: 'Product analytics, flags and experiments.', ways: [approve('https://mcp.posthog.com/mcp'), key('https://mcp.posthog.com/mcp', 'Personal API key (MCP Server preset)', 'us.posthog.com/settings/user-api-keys?preset=mcp_server')] },
  { id: 'mixpanel', name: 'Mixpanel', cat: 'numbers', blurb: 'Events, funnels and retention.', ways: [approve('https://mcp.mixpanel.com/mcp')] },
  { id: 'amplitude', name: 'Amplitude', cat: 'numbers', blurb: 'Charts, cohorts and experiments.', ways: [approve('https://mcp.amplitude.com/mcp')] },
  // ---- design and web
  { id: 'figma', name: 'Figma', cat: 'design', blurb: 'Read designs and components.', closed: 'Figma only connects apps in its own catalogue. Switchyard is not in it yet.', ways: [approve('https://mcp.figma.com/mcp'), { kind: 'open', url: 'http://127.0.0.1:3845/mcp', note: 'The Figma desktop app serves this when Dev Mode\'s MCP server is on.' }] },
  { id: 'canva', name: 'Canva', cat: 'design', blurb: 'Find, make and export designs.', ways: [approve('https://mcp.canva.com/mcp')] },
  { id: 'webflow', name: 'Webflow', cat: 'design', blurb: 'Sites, pages and the CMS.', ways: [approve('https://mcp.webflow.com/mcp')] },
  { id: 'shopify-dev', name: 'Shopify (developer docs)', cat: 'design', blurb: 'Shopify\'s API docs and schemas for building a store or app. Not your store\'s data.', ways: [local('npx -y @shopify/dev-mcp@latest')] },
  // ---- search and research
  { id: 'exa', name: 'Exa', cat: 'research', blurb: 'Web search and page reading made for agents.', ways: [{ kind: 'open', url: 'https://mcp.exa.ai/mcp', note: 'Works without a key at a free rate limit.' }, key('https://mcp.exa.ai/mcp', 'API key', 'dashboard.exa.ai/api-keys', { header: 'x-api-key' })] },
  { id: 'firecrawl', name: 'Firecrawl', cat: 'research', blurb: 'Scrape, crawl and extract from websites.', ways: [approve('https://mcp.firecrawl.dev/v2/mcp-oauth'), key('https://mcp.firecrawl.dev/v2/mcp', 'API key', 'firecrawl.dev/app/api-keys')] },
  { id: 'perplexity', name: 'Perplexity', cat: 'research', blurb: 'Answers with sources.', ways: [approve('https://api.perplexity.ai/mcp'), key('https://api.perplexity.ai/mcp', 'API key', 'console.perplexity.ai → API keys')] },
  { id: 'brave', name: 'Brave Search', cat: 'research', blurb: 'Web, news and image search.', ways: [local('npx -y @brave/brave-search-mcp-server', [secret('BRAVE_API_KEY', 'API key', 'api-dashboard.search.brave.com')])] },
  // ---- on this computer
  { id: 'browser', name: 'A browser', cat: 'computer', blurb: 'Open pages, click and read them in a real browser (Playwright).', ways: [local('npx -y @playwright/mcp@latest --headless')] },
  { id: 'files', name: 'A folder of files', cat: 'computer', blurb: 'Read and write files in one folder you choose.', ways: [local('npx -y @modelcontextprotocol/server-filesystem', [], { ask: [{ name: 'folder', label: 'Folder (full path)', arg: true }] })] },
  { id: 'fetch', name: 'Web pages', cat: 'computer', blurb: 'Fetch a web page and read it as text.', ways: [local('uvx mcp-server-fetch')] },
];
export const catalogEntry = (id) => CATALOG.find((c) => c.id === id) ?? null;
/** The catalogue as the store shows it (no functions, ways described). */
export const catalogView = () => CATALOG.map((c) => ({ id: c.id, name: c.name, cat: c.cat, blurb: c.blurb, closed: c.closed ?? null, ways: c.ways.map((w) => ({ kind: w.kind === 'oauth' ? (w.app ? 'app' : 'approve') : w.kind === 'token' ? 'key' : w.kind, host: w.url ? new URL(w.url).host : null, command: w.command ? [w.command, ...w.args].join(' ') : null, label: w.label ?? null, where: w.where ?? null, app: w.app ? { label: w.app.label, where: w.app.where, secret: Boolean(w.app.secret) } : null, env: (w.env ?? []).map((e) => ({ ...e })), ask: (w.ask ?? []).map((e) => ({ ...e })), note: w.note ?? null })) }));

// ------------------------------------------------------------------ the open registry (registry.modelcontextprotocol.io)
export const REGISTRY = 'https://registry.modelcontextprotocol.io';
/** Search the official registry. Anyone can publish there, so results are shown as unchecked. */
export async function searchRegistry({ fetch, query, limit = 24 }) {
  const q = String(query ?? '').trim(); if (q.length < 3) return [];
  const r = await fetch(`${REGISTRY}/v0.1/servers?search=${encodeURIComponent(q)}&version=latest&limit=${limit}`, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`the registry answered ${r.status}`);
  const b = await r.json().catch(() => ({})); const out = [];
  for (const row of b.servers ?? []) {
    const s = row.server ?? row; if (!s?.name) continue;
    const meta = row._meta?.['io.modelcontextprotocol.registry/official']; if (meta && meta.status && meta.status !== 'active') continue;
    const ways = [];
    for (const rem of s.remotes ?? []) if (rem.type === 'streamable-http' && /^https:\/\//.test(rem.url ?? '') && !/\{[^}]+\}/.test(rem.url)) ways.push({ kind: 'remote', url: rem.url, needsKey: (rem.headers ?? []).some((h) => h.isSecret || /authorization/i.test(h.name ?? '')) });
    for (const p of s.packages ?? []) {
      if ((p.transport?.type ?? 'stdio') !== 'stdio') continue;
      const run = p.registryType === 'npm' ? `npx -y ${p.identifier}${p.version ? `@${p.version}` : ''}` : p.registryType === 'pypi' ? `uvx ${p.identifier}${p.version ? `==${p.version}` : ''}` : null;
      if (!run || !/^[@A-Za-z0-9._/=-]+$/.test(`${p.identifier}${p.version ?? ''}`)) continue;
      ways.push({ kind: 'local', command: run, env: (p.environmentVariables ?? []).filter((e) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name ?? '')).slice(0, 12).map((e) => ({ name: e.name, label: clip(e.description || e.name, 120), secret: e.isSecret === true, required: e.isRequired === true })) });
    }
    if (!ways.length) continue;
    out.push({ name: s.name, title: clip(s.title || s.name.split('/').pop(), 60), description: clip(s.description ?? '', 240), version: s.version ?? null, source: s.repository?.url ?? s.websiteUrl ?? null, ways });
  }
  return out;
}

// Only bind explicit organization fields advertised by the service.
export function organizationField(tool) {
  return ['org_id','organization_id','organizationId','orgId'].find(k=>tool?.input?.properties?.[k]?.type==='string');
}
export function organizationChoices(reply){
  if(reply?.isError)throw Error('Organization lookup failed. Check connection access.');
  const data=reply?.structuredContent ?? JSON.parse(resultText(reply,500000));
  const rows=data?.organizations ?? data?.data?.organizations ?? data?.data ?? data;
  if(!Array.isArray(rows))throw Error('No organization list returned.');
  const choices=new Map();
  for(const row of rows){
    if(typeof row?.id!=='string'||!/^[\w.-]{1,160}$/.test(row.id)||typeof row.name!=='string')continue;
    choices.set(row.id,{id:row.id,name:row.name.slice(0,120),plan:typeof row.plan==='string'?row.plan.slice(0,40):''});
  }
  return [...choices.values()];
}
export function organizationArgs(conn,tool,args){
  const spec=conn.tools.find(t=>t.name===tool);
  const key=organizationField(spec);
  if(!key || !conn.tools.some(t=>t.name==='list_organizations' && t.readOnly))return args;
  const target=conn.organization?.id;
  if(!target){
    if(!spec.readOnly && !args?.[key])throw Error('Choose an organization in Connections first.');
    return args;
  }
  if(args?.[key]!=null && args[key]!==target)throw Error('Organization differs from the selected connection.');
  return {...args,[key]:target};
}
