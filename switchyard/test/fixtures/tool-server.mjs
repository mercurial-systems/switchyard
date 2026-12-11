// A tiny tool server for tests, in both forms a connection can take.
//   node tool-server.mjs            speaks MCP on stdin/stdout (one JSON message per line)
//   startHttp({ auth })             the same tools over Streamable HTTP, optionally behind an approval (OAuth) stand-in
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const TOOLS = [
  { name: 'read_note', description: 'Read the note', inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'write_note', description: 'Change the note', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
];
let note = process.env.NOTE_SEED ?? 'hello';
export function answer(m) {
  if (m.method === 'initialize') return { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
  if (m.method === 'tools/list') return { tools: TOOLS };
  if (m.method === 'tools/call') {
    const { name, arguments: a = {} } = m.params ?? {};
    if (name === 'read_note') return { content: [{ type: 'text', text: note }] };
    if (name === 'write_note') { note = String(a.text); return { content: [{ type: 'text', text: 'saved' }] }; }
    throw Object.assign(new Error(`no tool ${name}`), { code: -32602 });
  }
  throw Object.assign(new Error('method not found'), { code: -32601 });
}
const reply = (m) => { try { return { jsonrpc: '2.0', id: m.id, result: answer(m) }; } catch (e) { return { jsonrpc: '2.0', id: m.id, error: { code: e.code ?? -32000, message: e.message } }; } };

/** { url, close(), seen: { tokens, registered } }. auth: null (open) or { expiresIn } for an approval stand-in; sse: answer as an event stream. */
export function startHttp({ auth = null, sse = false } = {}) {
  const seen = { registered: [], calls: 0, sessions: new Set() }; const codes = new Map(); const access = new Set(); const refresh = new Map(); let base = '';
  const json = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const read = async (req) => { let b = ''; for await (const c of req) b += c; return b; };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, base);
    if (auth) {
      if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/as`], scopes_supported: ['notes.read', 'notes.write'] });
      if (u.pathname === '/.well-known/oauth-authorization-server/as') return json(res, 200, { issuer: `${base}/as`, authorization_endpoint: `${base}/as/authorize`, token_endpoint: `${base}/as/token`, registration_endpoint: auth.noRegister ? undefined : `${base}/as/register`, code_challenge_methods_supported: ['S256'] });
      if (u.pathname === '/as/register' && req.method === 'POST') { const b = JSON.parse(await read(req)); const id = `client-${seen.registered.length + 1}`; seen.registered.push({ id, ...b }); return json(res, 201, { client_id: id }); }
      if (u.pathname === '/as/authorize') {   // the "approval page": approves at once and sends the browser back
        const code = randomBytes(8).toString('hex'); codes.set(code, { challenge: u.searchParams.get('code_challenge'), client: u.searchParams.get('client_id'), redirect: u.searchParams.get('redirect_uri'), resource: u.searchParams.get('resource') });
        const back = new URL(u.searchParams.get('redirect_uri')); back.searchParams.set('code', code); back.searchParams.set('state', u.searchParams.get('state'));
        res.writeHead(302, { location: back.toString() }); return res.end();
      }
      if (u.pathname === '/as/token' && req.method === 'POST') {
        const f = new URLSearchParams(await read(req)); let ok = false;
        if (f.get('grant_type') === 'authorization_code') { const c = codes.get(f.get('code')); codes.delete(f.get('code')); ok = Boolean(c) && c.client === f.get('client_id') && c.redirect === f.get('redirect_uri') && createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === c.challenge; }
        if (f.get('grant_type') === 'refresh_token') { ok = refresh.get(f.get('refresh_token')) === f.get('client_id'); refresh.delete(f.get('refresh_token')); }
        if (!ok) return json(res, 400, { error: 'invalid_grant' });
        const a = `at-${randomBytes(6).toString('hex')}`, r = `rt-${randomBytes(6).toString('hex')}`; access.add(a); refresh.set(r, f.get('client_id'));
        return json(res, 200, { access_token: a, refresh_token: r, expires_in: auth.expiresIn ?? 3600, token_type: 'Bearer' });
      }
    }
    if (u.pathname !== '/mcp') return json(res, 404, {});
    if (auth) { const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]; if (!t || !(access.has(t) || t === auth.key)) { res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }); return res.end(); } }
    if (req.method === 'DELETE') { seen.sessions.delete(req.headers['mcp-session-id']); res.writeHead(204); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const m = JSON.parse(await read(req)); seen.calls++;
    if (m.id == null) { res.writeHead(202); return res.end(); }
    const headers = {};
    if (m.method === 'initialize') { const sid = randomBytes(6).toString('hex'); seen.sessions.add(sid); headers['mcp-session-id'] = sid; }
    else if (!seen.sessions.has(req.headers['mcp-session-id'])) return json(res, 404, { error: 'no session' });
    const out = reply(m);
    if (!sse) return json(res, 200, out, headers);
    res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
    res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'working' } })}\n\n`);
    res.end(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; ok({ url: `${base}/mcp`, base, seen, access, dropSessions: () => seen.sessions.clear(), revoke: () => access.clear(), close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }); }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let buf = '';
  process.stdin.on('data', (d) => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1); if (!line) continue; const m = JSON.parse(line); if (m.id != null) process.stdout.write(`${JSON.stringify(reply(m))}\n`); } });
  process.stdin.on('end', () => process.exit(0));
}
