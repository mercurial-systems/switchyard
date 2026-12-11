// Connections (core/connections.mjs): the approval flow against a stand-in app, both kinds of tool server, the
// read-only rule, the catalogue's shape and the registry search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../core/connections.mjs';
import { startHttp } from './fixtures/tool-server.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/tool-server.mjs', import.meta.url));
/** Do what the founder's browser does on the approval page: follow it and return where it sends them back. */
const approveInBrowser = async (url) => { const r = await fetch(url, { redirect: 'manual' }); return new URL(r.headers.get('location')); };

test('an open tool server: list its tools and call one, as JSON and as an event stream', async () => {
  for (const sse of [false, true]) {
    const s = await startHttp({ sse });
    try {
      assert.deepEqual(await C.discover({ fetch, url: s.url }), { open: true });
      const c = C.httpClient({ fetch, url: s.url });
      const tools = (await c.listTools()).map(C.toolView);
      assert.deepEqual(tools.map((t) => [t.name, t.readOnly]), [['read_note', true], ['write_note', false]]);
      assert.equal(C.resultText(await c.callTool('read_note', {})), 'hello');
      await assert.rejects(c.callTool('nope', {}), /no tool nope/);
      s.dropSessions();                                  // the app forgot the session: the client starts a new one by itself
      assert.equal(C.resultText(await c.callTool('read_note', {})), 'hello');
      await c.close();
    } finally { await s.close(); }
  }
});

test('approving on the app\'s own page: discover, register, approve, exchange, use, refresh', async () => {
  const s = await startHttp({ auth: { expiresIn: 30 } });
  try {
    const d = await C.discover({ fetch, url: s.url });
    assert.equal(d.open, false); assert.equal(d.resource, s.url); assert.equal(d.scope, 'notes.read notes.write');
    assert.equal(d.meta.token_endpoint, `${s.base}/as/token`);
    const redirect = 'http://127.0.0.1:59999/callback';
    const client = await C.registerClient({ fetch, meta: d.meta, redirect });
    assert.equal(s.seen.registered[0].client_name, 'Switchyard'); assert.deepEqual(s.seen.registered[0].redirect_uris, [redirect]);
    const p = C.pkce();
    const back = await approveInBrowser(C.authorizeUrl({ meta: d.meta, clientId: client.clientId, redirect, challenge: p.challenge, state: p.state, scope: d.scope, resource: d.resource }));
    assert.equal(back.searchParams.get('state'), p.state);
    await assert.rejects(C.exchangeCode({ fetch, tokenEndpoint: d.meta.token_endpoint, client, code: back.searchParams.get('code'), verifier: 'wrong', redirect, resource: d.resource }), /did not give access/);
    const back2 = await approveInBrowser(C.authorizeUrl({ meta: d.meta, clientId: client.clientId, redirect, challenge: p.challenge, state: p.state, scope: d.scope, resource: d.resource }));
    let tok = await C.exchangeCode({ fetch, tokenEndpoint: d.meta.token_endpoint, client, code: back2.searchParams.get('code'), verifier: p.verifier, redirect, resource: d.resource });
    assert.ok(tok.access && tok.refresh); assert.ok(C.expiresSoon(tok));           // 30 s left counts as soon
    const c = C.httpClient({ fetch, url: s.url, headers: async () => ({ authorization: `Bearer ${tok.access}` }) });
    assert.equal(C.resultText(await c.callTool('read_note', {})), 'hello');
    s.revoke();                                                                     // the approval lapses
    await assert.rejects(c.callTool('read_note', {}), (e) => e.status === 401);
    tok = await C.refreshAccess({ fetch, tokenEndpoint: d.meta.token_endpoint, client, refresh: tok.refresh, resource: d.resource });
    assert.equal(C.resultText(await c.callTool('read_note', {})), 'hello');
  } finally { await s.close(); }
});

test('an app that only accepts clients it knows says so plainly', async () => {
  const s = await startHttp({ auth: { noRegister: true } });
  try { const d = await C.discover({ fetch, url: s.url }); await assert.rejects(C.registerClient({ fetch, meta: d.meta, redirect: 'http://127.0.0.1:1/callback' }), /only lets apps it already knows/); }
  finally { await s.close(); }
});

test('a tool server on this computer: started, used, stopped; a missing command is named', async () => {
  const c = C.stdioClient({ spawn, command: process.execPath, args: [FIXTURE], env: { ...process.env, NOTE_SEED: 'from stdio' } });
  assert.equal((await c.initialize()).server.name, 'fixture');
  assert.equal((await c.listTools()).length, 2);
  assert.equal(C.resultText(await c.callTool('write_note', { text: 'x' })), 'saved');
  assert.equal(C.resultText(await c.callTool('read_note', {})), 'x');
  await c.close();
  const gone = C.stdioClient({ spawn, command: 'definitely-not-installed-xyz', args: [], env: process.env });
  await assert.rejects(gone.listTools(), /is not installed on this computer/);
});

test('a connection starts read-only, and the founder decides who may use it', () => {
  let conn = C.newConnection({ name: 'Notes App', way: { kind: 'open', url: 'https://notes.example/mcp' } });
  assert.equal(conn.id, 'notes-app'); assert.equal(conn.changes, false);
  conn = { ...conn, tools: [{ name: 'read_note', description: '', readOnly: true }, { name: 'write_note', description: '', readOnly: false }] };
  const agent = { id: 'mara', department: 'growth' };
  assert.equal(C.refusal(conn, agent, 'read_note'), null);
  assert.match(C.refusal(conn, agent, 'write_note'), /read-only here/);
  assert.equal(C.refusal({ ...conn, changes: true }, agent, 'write_note'), null);
  assert.match(C.refusal(conn, agent, 'other'), /no tool called/);
  assert.match(C.refusal({ ...conn, departments: ['sales'] }, agent, 'read_note'), /not open to the growth department/);
  assert.match(C.refusal({ ...conn, assistant: false }, 'assistant', 'read_note'), /not let the assistant/);
  assert.match(C.refusal({ ...conn, enabled: false }, 'founder', 'read_note'), /switched off/);
  assert.ok(!JSON.stringify(C.publicConn(conn)).includes('secret'));
});

test('ways to connect are checked: secure addresses only, commands split with quotes', () => {
  assert.throws(() => C.cleanWay({ kind: 'oauth', url: 'http://example.com/mcp' }), /https/);
  assert.equal(C.cleanWay({ kind: 'open', url: 'http://127.0.0.1:3845/mcp' }).url, 'http://127.0.0.1:3845/mcp');
  assert.throws(() => C.cleanWay({ kind: 'token', url: 'nope' }), /web address/);
  assert.deepEqual(C.splitCommand('npx -y "@scope/pkg" --dir \'/Users/a b/c\' ""'), { command: 'npx', args: ['-y', '@scope/pkg', '--dir', '/Users/a b/c', ''] });
  assert.deepEqual(C.cleanWay({ kind: 'local', command: 'npx', args: ['-y', 'x'], envNames: ['A_B', 'bad name'] }), { kind: 'local', command: 'npx', args: ['-y', 'x'], envNames: ['A_B'] });
});

test('the record of connections is saved without secrets; uses are logged newest first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sy-conn-'));
  try {
    const st = C.readState(dir); const c = C.newConnection({ name: 'Linear', catalogId: 'linear', way: { kind: 'oauth', url: 'https://mcp.linear.app/mcp' } });
    st.items[c.id] = c; C.writeState(dir, st); assert.deepEqual(C.readState(dir).items.linear.way, { kind: 'oauth', url: 'https://mcp.linear.app/mcp' });
    assert.equal(C.uniqueId(st, 'linear'), 'linear-2');
    C.logUse(dir, { ts: 1, who: 'mara', tool: 'a' }); C.logUse(dir, { ts: 2, who: 'mara', tool: 'b' });
    assert.deepEqual(C.recentUses(dir).map((u) => u.tool), ['b', 'a']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the catalogue: every app has a way in, secure addresses, and a known category', () => {
  const cats = new Set(C.CATEGORIES.map(([id]) => id)); const ids = new Set();
  for (const a of C.CATALOG) {
    assert.ok(!ids.has(a.id), a.id); ids.add(a.id); assert.ok(cats.has(a.cat), `${a.id} category`); assert.ok(a.ways.length > 0 && a.blurb.length > 8, a.id);
    for (const w of a.ways) { if (w.kind === 'local') assert.ok(w.command, a.id); else C.cleanWay(w.kind === 'token' ? { kind: 'token', url: w.url, header: w.header } : { kind: w.kind, url: w.url }); }
  }
  const v = C.catalogView(); assert.equal(v.find((a) => a.id === 'gmail').ways[0].kind, 'app'); assert.equal(v.find((a) => a.id === 'notion').ways[0].kind, 'approve');
  assert.ok(v.length >= 40);
});

test('the open registry: hosted and package entries become ways to connect; odd ones are left out', async () => {
  const body = { servers: [
    { server: { name: 'io.example/notes', title: 'Notes', description: 'd', version: '1.2.0', remotes: [{ type: 'streamable-http', url: 'https://notes.example/mcp', headers: [{ name: 'Authorization', isSecret: true }] }, { type: 'sse', url: 'https://notes.example/sse' }], packages: [{ registryType: 'npm', identifier: '@example/notes-mcp', version: '1.2.0', transport: { type: 'stdio' }, environmentVariables: [{ name: 'NOTES_KEY', description: 'key', isSecret: true, isRequired: true }, { name: 'bad name' }] }] }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } } },
    { server: { name: 'io.example/gone', packages: [{ registryType: 'npm', identifier: 'x' }] }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deleted' } } },
    { server: { name: 'io.example/docker', packages: [{ registryType: 'oci', identifier: 'ghcr.io/x/y' }] } },
    { server: { name: 'io.example/evil', packages: [{ registryType: 'npm', identifier: 'x; rm -rf ~' }] } },
  ] };
  let asked; const out = await C.searchRegistry({ fetch: async (u) => { asked = u; return { ok: true, json: async () => body }; }, query: 'notes' });
  assert.ok(asked.includes('search=notes') && asked.includes('version=latest'));
  assert.deepEqual(out.map((o) => o.name), ['io.example/notes']);
  assert.deepEqual(out[0].ways, [{ kind: 'remote', url: 'https://notes.example/mcp', needsKey: true }, { kind: 'local', command: 'npx -y @example/notes-mcp@1.2.0', env: [{ name: 'NOTES_KEY', label: 'key', secret: true, required: true }] }]);
  assert.deepEqual(await C.searchRegistry({ fetch: async () => { throw new Error('not called'); }, query: 'ab' }), []);
});
