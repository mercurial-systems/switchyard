// The app's agent endpoint (electron/bridge.cjs) outside Electron. One endpoint for every startup on the computer, on
// 127.0.0.1 only: a connection's key (in a header, never in the address) opens streamable-HTTP MCP and the JSON API for
// its own startup; OAuth 2.1 (dynamic registration, PKCE, the founder's approval in the app) signs Claude and ChatGPT in;
// keys never land in a startup's folder; remote setup never shows this computer's own address.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { scratch } from './helpers.mjs';

const a = scratch(), b = scratch();
const userData = mkdtempSync(join(tmpdir(), 'sy-bridge-'));
after(() => { a.cleanup(); b.cleanup(); rmSync(userData, { recursive: true, force: true }); });
const handlers = {};
let consent = 0;   // which button the founder presses on the sign-in question (0 = allow for the startup on screen)
const fake = { ipcMain: { handle: (ch, fn) => { handlers[ch] = (arg) => fn(null, arg); } }, app: { getPath: () => userData },
  dialog: { showMessageBox: async (_w, o) => ({ response: consent === 'deny' ? o.buttons.length - 1 : consent }) } };
const load0 = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fake : load0.call(this, req, ...rest); };
const require = createRequire(import.meta.url);
const bridge = require('../electron/bridge.cjs');
Module._load = load0;

const port = 47000 + Math.floor(Math.random() * 900);
let onScreen = a;
const host = bridge.create({ SMOKE: false, send: () => {}, active: () => ({ home: onScreen.home }), known: () => [a.home, b.home],
  askFor: (home) => async (m) => `${home === a.home ? 'A' : 'B'} heard: ${m}`, focus: () => null });
const op = (name, arg) => handlers[`switchyard:bridge:${name}`](arg);
after(() => host.stop());
const url = `http://127.0.0.1:${port}`;
const rpc = (body, h = {}) => fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
const ask = async (token, message) => (await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'switchyard_ask', arguments: { message } } }, { authorization: `Bearer ${token}` })).json()).result?.content?.[0]?.text;

test('a key opens its own startup over HTTPS setups; keys stay out of the folder and the address', async () => {
  await op('server', { port });
  for (let k = 0; k < 100 && !(await op('state')).listening; k++) await new Promise((ok) => setTimeout(ok, 20));
  const { id } = await op('add', { kind: 'hermes' });
  // no HTTPS address yet: no remote setup, and nothing ever offers http://127.0.0.1 for an agent elsewhere
  const before = await op('setup', { id });
  assert.equal(before.remote, null); assert.equal(before.hasKey, false);
  assert.ok(existsSync(before.launcher)); assert.match(before.local.hermes, /mcp_servers:\n {2}switchyard/);
  await assert.rejects(op('server', { ownUrl: 'http://agents.example.com' }), /https/);
  await op('server', { ownUrl: 'https://agents.example.com/mcp' });
  const setup = await op('key', { id });
  const token = setup.remote.key.text;
  assert.match(token, /^sy_/); assert.ok(!setup.remote.key.shown.includes(token.slice(5, -4)), 'the window shows it masked');
  assert.equal(setup.url, 'https://agents.example.com/mcp');
  assert.ok(!JSON.stringify(setup).includes('127.0.0.1'));
  assert.ok(!setup.remote.hermes.includes(token), 'the config refers to the key by name');
  assert.match(setup.remote.hermes, /Bearer \$\{SWITCHYARD_[A-Z_]+_KEY\}/);
  assert.ok(setup.remote.hermesEnv.text.includes(token) && !setup.remote.hermesEnv.shown.includes(token));

  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  const no = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'Bearer sy_wrong_wrong_wrong_wrong_wrong' });
  assert.equal(no.status, 401); assert.match(no.headers.get('www-authenticate'), /resource_metadata=".*\/\.well-known\/oauth-protected-resource"/);
  const init = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, { authorization: `Bearer ${token}` })).json();
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${token}` })).status, 202);
  // the key in the address is not a way in
  assert.equal((await fetch(`${url}/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status, 401);
  assert.equal(await ask(token, 'how is it going?'), 'A heard: how is it going?');
  const call = await (await fetch(`${url}/v1/call`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'switchyard_needs_me', arguments: {} }) })).json();
  assert.equal(call.ok, true);
  assert.ok(Number.isInteger((await (await fetch(`${url}/v1/updates`, { headers: { authorization: `Bearer ${token}` } })).json()).cursor));
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${token}`, origin: 'https://evil.example', 'sec-fetch-mode': 'cors' })).status, 403);
  assert.ok(!readFileSync(join(a.stateDir, 'bridge.json'), 'utf8').includes(token));
  assert.ok(readFileSync(join(userData, 'bridge-secrets.json'), 'utf8').includes(token));
  // another startup on screen: the key still opens its own startup, and that startup lists none of the other's connections
  onScreen = b;
  assert.equal(await ask(token, 'still you?'), 'A heard: still you?');
  assert.equal((await op('state')).agents.length, 0);
  onScreen = a;
  // a new key retires the old one; removing the connection shuts it out
  const fresh = (await op('key', { id })).remote.key.text;
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${token}` })).status, 401);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${fresh}` })).status, 200);
  await op('remove', { id });
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${fresh}` })).status, 401);
});

test('OAuth: Claude registers, the founder allows it for a startup, PKCE checks, refresh rotates', async () => {
  const meta = await (await fetch(`${url}/.well-known/oauth-protected-resource`, { headers: { 'x-forwarded-host': 'me.tail1234.ts.net' } })).json();
  assert.equal(meta.resource, 'https://me.tail1234.ts.net/mcp');   // a real host name is HTTPS behind its front
  const as = await (await fetch(`${url}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  assert.equal((await fetch(`${url}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: ['http://evil.example/cb'] }) })).status, 400);
  const reg = await (await fetch(`${url}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }) })).json();
  assert.match(reg.client_id, /^syc_/);
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = (extra = {}) => fetch(`${url}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', ...extra })}`, { redirect: 'manual' });
  // the founder says no
  consent = 'deny';
  const denied = new URL((await authorize()).headers.get('location'));
  assert.equal(denied.searchParams.get('error'), 'access_denied'); assert.equal(denied.searchParams.get('state'), 'st8');
  // a return address it did not register is not sent anywhere
  assert.equal((await authorize({ redirect_uri: 'https://evil.example/cb' })).status, 400);
  // the founder allows it for the second startup in the list (b)
  consent = 1;
  const code = new URL((await authorize()).headers.get('location')).searchParams.get('code'); assert.ok(code);
  const tokenCall = (body) => fetch(`${url}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  assert.equal((await tokenCall({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_verifier: 'wrong' })).status, 400);
  // a code works once: the failed try above spent it, so sign in again
  const code2 = new URL((await authorize()).headers.get('location')).searchParams.get('code');
  const tok = await (await tokenCall({ grant_type: 'authorization_code', code: code2, client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_verifier: verifier })).json();
  assert.equal(tok.token_type, 'Bearer'); assert.ok(tok.refresh_token);
  assert.equal(await ask(tok.access_token, 'hi'), 'B heard: hi');
  onScreen = b;
  const listed = (await op('state')).agents;
  assert.equal(listed.length, 1); assert.equal(listed[0].kind, 'claude'); assert.ok(listed[0].oauthClient);
  // refresh: a new access key, the old one retired; signing in again keeps one connection
  const t2 = await (await tokenCall({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).json();
  assert.ok(t2.access_token && t2.access_token !== tok.access_token);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${tok.access_token}` })).status, 401);
  assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).status, 400);
  assert.equal(await ask(t2.access_token, 'again'), 'B heard: again');
  assert.equal((await op('state')).agents.length, 1);
  assert.ok(!readFileSync(join(b.stateDir, 'bridge.json'), 'utf8').includes(t2.access_token));
  onScreen = a;
});

test('one connection per agent: a second Hermes opens the first; unused copies fold away; rename', async () => {
  const st = (await op('state')).agents.length;
  const one = await op('add', { kind: 'openclaw' });
  const again = await op('add', { kind: 'openclaw' });
  assert.equal(again.id, one.id); assert.equal(again.existing, true);
  assert.equal((await op('state')).agents.length, st + 1);
  // copies left by an older version: never used, so they fold into one
  const f = join(a.stateDir, 'bridge.json'); const j = JSON.parse(readFileSync(f, 'utf8'));
  j.agents.push({ ...j.agents.find((x) => x.id === one.id), id: 'ag-copy1' }, { ...j.agents.find((x) => x.id === one.id), id: 'ag-copy2', lastSeen: new Date().toISOString() });
  writeFileSync(f, JSON.stringify(j));
  const after = (await op('state')).agents.filter((x) => x.kind === 'openclaw');
  assert.deepEqual(after.map((x) => x.id).sort(), ['ag-copy2'], 'the used one stays, unused copies go');
  await op('set', { id: 'ag-copy2', name: 'My claw' });
  assert.equal((await op('state')).agents.find((x) => x.id === 'ag-copy2').name, 'My claw');
  await assert.rejects(op('set', { id: 'ag-copy2', name: '  ' }), /name/);
  await op('remove', { id: 'ag-copy2' });
  assert.ok(!(await op('state')).agents.some((x) => x.kind === 'openclaw'));
});
