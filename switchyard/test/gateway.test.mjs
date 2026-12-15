// Messaging (core/gateway.mjs, core/channels/*.mjs, electron/gateway.cjs) with no real service: a stand-in Telegram
// (HTTP), stand-in Discord and Slack (HTTP + a WebSocket), a scratch Messages database, and a stand-in signal-cli.
// What must hold: one person commands a channel (a code, five tries, one use); a stranger learns nothing; the founder's
// plain order is done and a suggestion waits for a yes; tokens are sealed, never in the settings file or a folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { scratch } from './helpers.mjs';
import * as g from '../core/gateway.mjs';
import * as telegram from '../core/channels/telegram.mjs';
import * as discord from '../core/channels/discord.mjs';
import * as slack from '../core/channels/slack.mjs';
import * as imessage from '../core/channels/imessage.mjs';
import * as signal from '../core/channels/signal.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'sy-gw-'));
const closers = [];
after(async () => { for (const c of closers.reverse()) await c(); rmSync(tmp, { recursive: true, force: true }); });
const until = async (f, ms = 4000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise((ok) => setTimeout(ok, 15)); } };
const TG = '123456789:' + 'A'.repeat(35);

// ---------------------------------------------------------------- stand-ins
/** An HTTP server with JSON routes; route(req, body) -> [status, json] | a promise of it. Also speaks WebSocket on upgrade. */
async function server(route, onSocket = null) {
  const s = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    let body = {}; try { body = JSON.parse(raw || '{}'); } catch { /* not json */ }
    const [status, json] = await route(req, body);
    res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json));
  });
  const socks = new Set();
  s.on('upgrade', (req, sock) => {
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    socks.add(sock); sock.on('close', () => socks.delete(sock)); sock.on('error', () => {});
    const send = (obj) => { const p = Buffer.from(JSON.stringify(obj)); const h = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]); sock.write(Buffer.concat([h, p])); };
    let buf = Buffer.alloc(0); const got = [];
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4); const data = Buffer.from(buf.subarray(off + 4, off + 4 + len)); for (let i = 0; i < len; i++) data[i] ^= mask[i % 4];
        const op = buf[0] & 15; buf = buf.subarray(off + 4 + len);
        if (op === 8) { sock.end(); return; }
        if (op === 1) { const m = JSON.parse(data.toString()); got.push(m); onSocket?.message?.(m, send); }
      }
    });
    onSocket?.open?.(send, got);
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  closers.push(() => new Promise((ok) => { for (const k of socks) k.destroy(); s.closeAllConnections?.(); s.close(ok); }));
  return `http://127.0.0.1:${s.address().port}`;
}
/** Telegram's bot API: a queue of updates handed to the next getUpdates; everything sent is kept. */
async function fakeTelegram() {
  const t = { sent: [], queue: [], n: 0, waiting: null, refuseHtml: false };
  t.url = await server(async (req, body) => {
    const m = /\/bot([^/]+)\/(\w+)$/.exec(req.url);
    if (!m || m[1] !== TG) return [401, { ok: false, error_code: 401, description: 'Unauthorized' }];
    if (m[2] === 'getMe') return [200, { ok: true, result: { id: 1, first_name: 'Yard', username: 'yard_bot' } }];
    if (m[2] === 'getUpdates') {
      if (!t.queue.length) await new Promise((ok) => { t.waiting = ok; setTimeout(ok, 300); });
      return [200, { ok: true, result: t.queue.splice(0) }];
    }
    if (m[2] === 'sendMessage') { if (body.parse_mode && t.refuseHtml) return [400, { ok: false, error_code: 400, description: "can't parse entities" }]; t.sent.push(body); return [200, { ok: true, result: {} }]; }
    return [200, { ok: true, result: true }];
  });
  t.say = (from, text, chat = { id: from, type: 'private' }) => { t.queue.push({ update_id: ++t.n, message: { text, chat, from: { id: from, first_name: `user${from}` } } }); t.waiting?.(); };
  t.last = (chat) => t.sent.filter((x) => String(x.chat_id) === String(chat)).at(-1)?.text ?? null;
  return t;
}

// ---------------------------------------------------------------- the rules, pure
test('pairing: six digits, five tries a sender, one use, fifteen minutes', () => {
  assert.match(g.newPairCode(), /^\d{6}$/);
  assert.equal(g.codeIn('/start 483921'), '483921'); assert.equal(g.codeIn('483 921'), '483921'); assert.equal(g.codeIn('my number is 5551234567'), null);
  const pair = { code: '483921', expires: Date.now() + 60_000, tries: {} };
  assert.equal(g.tryPair(pair, 'x', 'hello'), 'none');
  for (let k = 0; k < 4; k++) assert.equal(g.tryPair(pair, 'x', '111111'), 'wrong');
  assert.equal(g.tryPair(pair, 'x', '111111'), 'locked');
  assert.equal(g.tryPair(pair, 'x', '483921'), 'locked', 'a locked sender stays out even with the right code');
  assert.equal(g.tryPair(pair, 'me', '/start 483921'), 'paired');
  assert.equal(g.tryPair(pair, 'late', '483921'), 'expired', 'the code works once');
  assert.equal(g.tryPair({ code: '483921', expires: Date.now() - 1 }, 'me', '483921'), 'expired');
});
test('commands, yes and no, and what is left for the assistant', () => {
  assert.deepEqual(g.parseCommand('/status@yard_bot'), { cmd: 'status' });
  assert.deepEqual(g.parseCommand('what needs me?'), { cmd: 'status' });
  assert.deepEqual(g.parseCommand('Stop.'), { cmd: 'stop' });
  assert.deepEqual(g.parseCommand('switch to Acme'), { cmd: 'switch', name: 'Acme' });
  assert.deepEqual(g.parseCommand('approve b-1a2b3c'), { cmd: 'approve', id: 'B-1A2B3C' });
  assert.equal(g.parseCommand('yes'), null, 'yes means nothing when nothing waits');
  assert.deepEqual(g.parseCommand('yes', { pending: 2 }), { cmd: 'yes', picks: null });
  assert.deepEqual(g.parseCommand('1 and 2', { pending: 2 }), { cmd: 'yes', picks: [1, 2] });
  assert.deepEqual(g.parseCommand('3', { pending: 2 }), null);
  assert.deepEqual(g.parseCommand('no', { pending: 1 }), { cmd: 'no' });
  assert.equal(g.parseCommand('stop the launch task and tell me why it is late'), null);
  assert.equal(g.parseCommand('have marketing write the launch post'), null);
});
test('a reply is written for each app, cut to fit, and a channel never answers itself', () => {
  const md = '## Launch\n- **Two** tasks <late>\n- see [the plan](https://x.test/p) and `T-1`';
  assert.equal(g.format(md, 'html'), '<b>Launch</b>\n• <b>Two</b> tasks &lt;late&gt;\n• see <a href="https://x.test/p">the plan</a> and <code>T-1</code>');
  assert.equal(g.format(md, 'mrkdwn'), '*Launch*\n• *Two* tasks <late>\n• see <https://x.test/p|the plan> and `T-1`');
  assert.equal(g.plain(md), 'Launch\n• Two tasks <late>\n• see the plan (https://x.test/p) and T-1');
  const parts = g.chunk(`${'a'.repeat(900)}\n\n${'b'.repeat(900)}\n\n${'c'.repeat(900)}`, 2000);
  assert.equal(parts.length, 2); assert.ok(parts.every((p) => p.length <= 2000));
  const guard = g.loopGuard();
  guard.sent('Two things need you.'); assert.ok(guard.mine('Two things  need you. ')); assert.ok(!guard.mine('status'));
  assert.ok(!guard.twice('status')); assert.ok(guard.twice('status'));
  assert.ok(g.sameHandle('+1 (555) 010-0000', '5550100000')); assert.ok(g.sameHandle('Me@iCloud.com', 'me@icloud.com')); assert.ok(!g.sameHandle('+15550100000', '+15550100001'));
  assert.equal(g.actionLine({ type: 'task', department: 'nope', title: 'Write the launch post' }, null), 'New task for nope: Write the launch post');
});

// ---------------------------------------------------------------- each app
test('Telegram: private chats only, formatted replies, plain words when the marks are refused', async () => {
  const t = await fakeTelegram(); const got = [], states = [];
  await assert.rejects(telegram.start({ secrets: { token: 'nope' }, on: {} }), /not a Telegram bot token/);
  const h = await telegram.start({ secrets: { token: TG }, apiBase: t.url, on: { message: (m) => got.push(m), status: (s) => states.push(s) } });
  closers.push(() => h.stop());
  assert.equal(states.find((s) => s.identity)?.identity.link, 'https://t.me/yard_bot');
  t.say(7, 'in a group', { id: -100, type: 'group' }); t.say(7, 'hello');
  await until(() => got.length);
  assert.deepEqual(got, [{ chatId: '7', senderId: '7', senderName: 'user7', text: 'hello' }]);
  await h.send('7', 'Two', { html: '<b>Two</b>' }); assert.equal(t.sent.at(-1).parse_mode, 'HTML');
  t.refuseHtml = true; await h.send('7', 'Two', { html: '<b>Two' }); assert.equal(t.sent.at(-1).text, 'Two'); assert.equal(t.sent.at(-1).parse_mode, undefined);
});
test('Discord: direct messages only, over its gateway', async () => {
  const got = [], posts = []; let identify = null, push = null;
  const url = await server((req, body) => {
    if (req.headers.authorization !== `Bot ${'d'.repeat(60)}`) return [401, { message: '401: Unauthorized' }];
    if (req.url.endsWith('/users/@me')) return [200, { id: '99', username: 'yard' }];
    if (req.url.endsWith('/oauth2/applications/@me')) return [200, { id: '4242' }];
    if (req.url.endsWith('/gateway/bot')) return [200, { url: url.replace('http', 'ws') }];
    if (req.url.endsWith('/messages')) { posts.push([req.url, body]); return [200, {}]; }
    return [200, {}];
  }, { open: (send) => { push = send; send({ op: 10, d: { heartbeat_interval: 60_000 } }); }, message: (m, send) => { if (m.op === 2) { identify = m.d; send({ op: 0, t: 'READY', s: 1, d: {} }); } } });
  const states = [];
  const h = await discord.start({ secrets: { token: 'd'.repeat(60) }, apiBase: url, on: { message: (m) => got.push(m), status: (s) => states.push(s) } });
  closers.push(() => h.stop());
  await until(() => states.some((s) => s.state === 'online'));
  assert.equal(identify.intents, 1 << 12, 'direct messages only: no privileged intent');
  assert.match(states.find((s) => s.identity).identity.link, /client_id=4242&scope=bot/);
  push({ op: 0, t: 'MESSAGE_CREATE', s: 2, d: { guild_id: '1', channel_id: 'srv', content: 'in a server', author: { id: '5', username: 'ann' } } });
  push({ op: 0, t: 'MESSAGE_CREATE', s: 3, d: { channel_id: 'dm1', content: 'status', author: { id: '5', username: 'ann' } } });
  await until(() => got.length);
  assert.deepEqual(got, [{ chatId: 'dm1', senderId: '5', senderName: 'ann', text: 'status' }]);
  await h.send('dm1', 'Nothing needs you.'); assert.match(posts[0][0], /\/channels\/dm1\/messages$/); assert.equal(posts[0][1].content, 'Nothing needs you.');
});
test('Slack: Socket Mode, direct messages to the app, every envelope acknowledged', async () => {
  const got = [], posts = [], acks = []; let push = null;
  const url = await server((req, body) => {
    const m = req.url.split('/').pop(); const tok = req.headers.authorization;
    if (m === 'auth.test') return [200, tok === 'Bearer xoxb-1' ? { ok: true, user: 'switchyard', user_id: 'UBOT', team: 'Acme', url: 'https://acme.slack.com/' } : { ok: false, error: 'invalid_auth' }];
    if (m === 'apps.connections.open') return [200, tok === 'Bearer xapp-1' ? { ok: true, url: url.replace('http', 'ws') } : { ok: false, error: 'invalid_auth' }];
    if (m === 'users.info') return [200, { ok: true, user: { real_name: 'Ann Lee' } }];
    if (m === 'chat.postMessage') { posts.push(body); return [200, { ok: true }]; }
    return [200, { ok: true }];
  }, { open: (send) => { push = send; send({ type: 'hello' }); }, message: (m) => acks.push(m.envelope_id) });
  await assert.rejects(slack.start({ secrets: { token: 'xoxb-1', appToken: 'nope' }, on: { status() {} } }), /xapp-/);
  const states = [];
  const h = await slack.start({ secrets: { token: 'xoxb-1', appToken: 'xapp-1' }, apiBase: url, on: { message: (m) => got.push(m), status: (s) => states.push(s) } });
  closers.push(() => h.stop());
  await until(() => states.some((s) => s.state === 'online'));
  push({ envelope_id: 'e1', type: 'events_api', payload: { event: { type: 'message', channel_type: 'channel', channel: 'C1', user: 'U1', text: 'in a channel' } } });
  push({ envelope_id: 'e2', type: 'events_api', payload: { event: { type: 'message', channel_type: 'im', channel: 'D1', user: 'U1', text: 'tasks &amp; <https://x.test|x>' } } });
  await until(() => got.length && acks.length === 2);
  assert.deepEqual(got, [{ chatId: 'D1', senderId: 'U1', senderName: 'Ann Lee', text: 'tasks & https://x.test' }]);
  await h.send('D1', '*Two* open'); assert.deepEqual([posts[0].channel, posts[0].text], ['D1', '*Two* open']);
  const man = JSON.parse(slack.MANIFEST); assert.equal(man.settings.socket_mode_enabled, true); assert.deepEqual(man.settings.event_subscriptions.bot_events, ['message.im']);
});
test('iMessage: only the conversation with yourself, from now on, and never its own replies', async () => {
  const dbPath = join(tmp, 'chat.db'); const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT); CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, style INTEGER, chat_identifier TEXT);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT, attributedBody BLOB, is_from_me INTEGER, handle_id INTEGER, associated_message_type INTEGER DEFAULT 0);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    INSERT INTO handle VALUES (1, '+15550100000'), (2, '+15559999999'); INSERT INTO chat VALUES (1, 45, '+15550100000'), (2, 45, '+15559999999'), (3, 43, 'chat-group');`);
  const put = (chat, handle, text, me = 0, extra = {}) => { const r = db.prepare('INSERT INTO message (text, attributedBody, is_from_me, handle_id, associated_message_type) VALUES (?, ?, ?, ?, ?)').run(text, extra.body ?? null, me, handle, extra.assoc ?? 0); db.prepare('INSERT INTO chat_message_join VALUES (?, ?)').run(chat, Number(r.lastInsertRowid)); };
  put(1, 1, 'an old message to myself');
  const got = [], out = [], states = [];
  const h = await imessage.start({ config: { handle: '+1 (555) 010-0000' }, dbPath, pollMs: 20, sendFn: async (to, text) => { out.push([to, text]); put(1, 1, text, 1); put(1, 1, text, 0); }, on: { message: (m) => got.push(m), status: (s) => states.push(s) } });
  closers.push(() => h.stop());
  assert.ok(states.some((s) => s.state === 'online'));
  put(2, 2, 'from a friend'); put(3, 1, 'in a group'); put(1, 1, 'liked it', 0, { assoc: 2000 });
  put(1, 1, 'status', 1); put(1, 1, 'status', 0);   // one text to yourself is two rows
  // text kept only in the attributed body (newer macOS): a typedstream with the string inside
  const body = Buffer.concat([Buffer.from('040b73747265616d747970656481e803840140848484124e5341747472696275746564537472696e67008484084e534f626a656374008592848484084e53537472696e67019484012b', 'hex'), Buffer.from([5]), Buffer.from('tasks'), Buffer.from('8684', 'hex')]);
  put(1, 1, null, 1, { body });
  await until(() => got.length >= 2);
  await h.send('+15550100000', 'Nothing needs you.');
  await new Promise((ok) => setTimeout(ok, 120));
  assert.deepEqual(got.map((m) => m.text), ['status', 'tasks'], 'not the old message, the friend, the group, the reaction, the second copy, or its own reply');
  assert.ok(got.every((m) => m.self && m.senderId === '+1 (555) 010-0000'));
  assert.equal(out.length, 1); assert.equal(out[0][0], '+1 (555) 010-0000'); assert.ok(out[0][1].endsWith('Nothing needs you.'));
  // a Mac that has not allowed reading Messages: said plainly, and it keeps trying
  const st2 = []; const h2 = await imessage.start({ config: { handle: 'me@icloud.com' }, dbPath: join(tmp, 'missing', 'chat.db'), pollMs: 1000, sendFn: async () => {}, on: { message() {}, status: (s) => st2.push(s) } });
  h2.stop(); assert.equal(st2.at(-1).state, 'needs-permission'); assert.match(st2.at(-1).detail, /Full Disk Access/);
  await assert.rejects(imessage.start({ config: { handle: 'x' }, dbPath, sendFn: async () => {}, on: { status() {} } }), /phone number or Apple ID/);
  db.close();
});
test('Signal: linked like a desktop, Note to Self only', async () => {
  const bin = join(tmp, 'signal-cli');
  writeFileSync(bin, `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === 'link') { console.log('sgnl://linkdevice?uuid=abc&pub_key=def'); setTimeout(() => { console.log('Associated with: +15550100000'); }, 80); }
else if (a.includes('jsonRpc')) {
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n'); let buf = '';
  const note = (to, message) => out({ jsonrpc: '2.0', method: 'receive', params: { envelope: { source: '+15550100000', syncMessage: { sentMessage: { destinationNumber: to, message } } } } });
  process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const j = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (j.method === 'version') { out({ jsonrpc: '2.0', id: j.id, result: { version: '0' } }); note('+15559999999', 'to a friend'); out({ jsonrpc: '2.0', method: 'receive', params: { envelope: { source: '+15559999999', dataMessage: { message: 'from a friend' } } } }); note('+15550100000', 'status'); }
    if (j.method === 'send') { out({ jsonrpc: '2.0', id: j.id, result: { timestamp: 1 } }); note(j.params.recipient[0], j.params.message); note('+15550100000', 'sent:' + j.params.recipient[0]); } } });
}
`); chmodSync(bin, 0o755);
  const linkStates = []; const l = signal.link({ bin, on: { status: (s) => linkStates.push(s) } });
  assert.equal(await l.done, '+15550100000'); assert.equal(linkStates[0].state, 'needs-link'); assert.match(linkStates[0].qr, /^sgnl:\/\/linkdevice/);
  await assert.rejects(signal.link({ bin: join(tmp, 'nope'), on: { status() {} } }).done, /signal-cli/);
  const got = [], states = [];
  const h = await signal.start({ config: { account: '+15550100000' }, bin, on: { message: (m) => got.push(m), status: (s) => states.push(s) } });
  closers.push(() => h.stop());
  await until(() => got.length, 6000);
  assert.deepEqual(got.map((m) => m.text), ['status'], 'not what was sent to a friend, nor what a friend sent');
  await h.send('+15550100000', 'Nothing needs you.');
  await until(() => got.length === 2);
  assert.equal(got[1].text, 'sent:+15550100000', 'the reply went to Note to Self and did not come back as a message');
});

// ---------------------------------------------------------------- the whole way: a message in, the company moved
test('the host: pair once, a stranger learns nothing, an order is done, a suggestion waits for a yes', async () => {
  const s = scratch(); const s2 = scratch(); const userData = join(tmp, 'ud'); const t = await fakeTelegram();
  closers.push(() => { s.cleanup(); s2.cleanup(); });
  const handlers = {}, sealed = { v: {} }; let always = null;
  const fake = { ipcMain: { handle: (ch, fn) => { handlers[ch] = (arg) => fn(null, arg); } }, app: { getPath: () => userData }, shell: { openExternal: async () => {} } };
  const load0 = Module._load; Module._load = function (req, ...rest) { return req === 'electron' ? fake : load0.call(this, req, ...rest); };
  const gateway = createRequire(import.meta.url)('../electron/gateway.cjs'); Module._load = load0;
  // the assistant, standing in: it proposes one move the founder ordered and one of its own
  const turns = [], applied = [];
  const store = await import('../core/store.mjs');
  const ctxOf = (home) => ({ loc: { home, stateDir: join(home, 'state') }, core: async () => ({ store }), ax: {
    busy: () => false, reset: async () => { turns.push(['reset', home]); },
    converse: async (text, o) => { turns.push([text, o.via, o.note, home]); return { text: 'On it. **Marketing** gets the post.', messageId: 'm1', actions: [{ type: 'task', department: 'marketing', title: 'Write the launch post', asked: true }, { type: 'resume' }] }; },
    applyAction: async (o) => { applied.push(o.index); return { ok: true, note: 'done' }; } } });
  const host = gateway.create({ SMOKE: false, send: () => {}, active: () => ({ home: s.home }), known: () => [s.home, s2.home], ctxFor: async (home) => ctxOf(home), alwaysOn: (o) => { always = o; }, tickMs: 3_600_000,
    vault: { kind: () => 'system', file: () => ({ read: () => JSON.parse(JSON.stringify(sealed.v)), write: (o) => { sealed.v = JSON.parse(JSON.stringify(o)); } }) },
    adapters: { telegram: { start: (o) => telegram.start({ ...o, apiBase: t.url }) } } });
  closers.push(() => host.stop());
  const op = (name, arg) => handlers[`switchyard:gateway:${name}`](arg);

  assert.deepEqual((await op('add', { kind: 'telegram', secrets: { token: TG.replace('A', 'B') } })).error && true, true, 'a token Telegram does not know is said at once');
  const { id } = await op('add', { kind: 'telegram', secrets: { token: TG } });
  const ch = await until(async () => (await op('state')).channels.find((c) => c.status === 'online' && c.pair));
  assert.equal((await op('state')).channels.length, 1, 'one channel per app');
  assert.match(ch.pair.code, /^\d{6}$/); assert.equal(ch.pair.link, `https://t.me/yard_bot?start=${ch.pair.code}`); assert.equal(always.channels, 1);
  // the token is sealed: not in the settings file, not in the answer to the window, not in a startup's folder
  assert.equal(sealed.v[id].token, TG); assert.ok(!readFileSync(join(userData, 'gateway.json'), 'utf8').includes(TG)); assert.ok(!JSON.stringify(await op('state')).includes(TG));
  assert.ok(!existsSync(join(s.home, 'state', 'gateway.json')));

  // a stranger: one short refusal, nothing about the company, and no second answer
  t.say(66, 'status'); await until(() => t.last(66));
  assert.match(t.last(66), /private assistant/); assert.doesNotMatch(t.last(66), /task|needs you/i);
  t.say(66, '000000'); t.say(66, 'hello?'); await new Promise((ok) => setTimeout(ok, 250));
  assert.equal(t.sent.filter((x) => x.chat_id === '66').length, 1);
  assert.equal(turns.length, 0);

  // the founder sends the code: paired, and from then on the only one answered
  t.say(7, `/start ${ch.pair.code}`); await until(() => /Connected/.test(t.last(7) ?? ''));
  const paired = (await op('state')).channels[0]; assert.equal(paired.owner.name, 'user7'); assert.equal(paired.pair, null);
  t.say(66, `/start ${ch.pair.code}`); await new Promise((ok) => setTimeout(ok, 200));
  assert.equal((await op('state')).channels[0].owner.name, 'user7', 'the code worked once');

  // an instant command reads the real record
  t.say(7, 'status'); await until(() => t.sent.filter((x) => x.chat_id === '7').length >= 2);
  assert.equal(turns.length, 0, 'no thinking for a command');
  t.say(7, 'stop'); await until(() => /Stop|stopped/i.test(t.last(7)));
  assert.equal(s.snap().settings.autonomyPaused, true);

  // plain words go to the assistant: the ordered move is done, its own idea waits
  t.say(7, 'have marketing write the launch post'); await until(() => /Shall I\?/.test(t.last(7) ?? ''));
  assert.equal(turns[0][0], 'have marketing write the launch post'); assert.equal(turns[0][1], 'Telegram'); assert.match(turns[0][2], /"asked": true/); assert.equal(turns[0][3], s.home);
  assert.deepEqual(applied, [0]);
  const said = t.sent.filter((x) => x.chat_id === '7').at(-1);
  assert.equal(said.parse_mode, 'HTML'); assert.match(said.text, /<b>Marketing<\/b>/); assert.match(said.text, /✓ New task for .*Write the launch post/); assert.match(said.text, /Resume: turn Stop off/);
  t.say(7, 'yes'); await until(() => applied.length === 2);
  assert.deepEqual(applied, [0, 1]); await until(() => /✓ Resume/.test(t.last(7)));
  // "ask first": nothing is done on a word alone
  await op('set', { id, autoApply: false }); applied.length = 0;
  t.say(7, 'have marketing write another'); await until(() => /Shall I do these\?/.test(t.last(7) ?? ''));
  assert.deepEqual(applied, []); t.say(7, 'no'); await until(() => /Left as it is/.test(t.last(7)));
  t.say(7, '2'); await new Promise((ok) => setTimeout(ok, 200)); assert.deepEqual(applied, [], 'a number means nothing once the offer is gone');

  // review items stay in the app unless this channel was allowed
  t.say(7, 'approve B-1A2B3C'); await until(() => /may not approve/.test(t.last(7) ?? ''));
  // another startup, by name
  const co2 = JSON.parse(readFileSync(join(s2.home, 'org', 'roster.json'), 'utf8')); co2.company = 'Second Co'; writeFileSync(join(s2.home, 'org', 'roster.json'), JSON.stringify(co2));
  t.say(7, 'switch second'); await until(() => /Now talking to Second Co/.test(t.last(7) ?? ''));
  assert.equal((await op('state')).channels[0].home, s2.home);
  t.say(7, 'new'); await until(() => turns.some((x) => x[0] === 'reset' && x[1] === s2.home)); await until(() => /Fresh chat for Second Co/.test(t.last(7) ?? ''));

  // told when something needs them: nothing old on the first look, then the new decision
  await op('set', { id, home: s.home }); await host.tick(); const before = t.sent.length;
  const ag = s.snap().roster.agents[0];
  const task = s.put('founder', 'task.created', { title: 'Wire the payment provider', outcome: 'payments live', doneCriteria: ['live'], department: ag.department, ownerId: ag.id });
  const blk = s.put(ag.id, 'blocker.raised', { taskId: task.id, summary: 'Needs the live payment key', needs: 'the founder approves using the live key', hardLine: 'payments' });
  await host.tick(); assert.equal(t.sent.length, before + 1); assert.match(t.last(7), /Needs the live payment key — waiting for you/);
  await host.tick(); assert.equal(t.sent.length, before + 1, 'told once');
  // approving it from the phone: only once the founder allowed this channel to
  t.say(7, `approve ${blk.id}`); await until(() => /may not approve/.test(t.last(7) ?? ''));
  assert.ok(s.snap().blockers.find((x) => x.id === blk.id).status !== 'resolved');
  await op('set', { id, canApprove: true }); t.say(7, `approve ${blk.id}`); await until(() => !/may not approve/.test(t.last(7) ?? ''));
  assert.equal(s.snap().blockers.find((x) => x.id === blk.id).status, 'resolved');

  // unpair: nobody is answered until a new code is sent; remove erases the token
  await op('unpair', { id }); t.say(7, 'status'); await until(() => /private assistant/.test(t.last(7) ?? ''));
  await op('remove', { id }); assert.equal(sealed.v[id], undefined); assert.equal((await op('state')).channels.length, 0); assert.equal(always.channels, 0);
});
