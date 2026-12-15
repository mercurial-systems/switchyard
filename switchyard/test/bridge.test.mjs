// The agent bridge (core/bridge.mjs, `switchyard mcp`): the founder's own agent (Hermes, OpenClaw, Grok, Claude, any MCP
// client) runs the company through MCP. A real stdio handshake against a scratch company, the rules still applying,
// approving review items only when the connection is allowed to, and the updates feed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratch, SWITCHYARD } from './helpers.mjs';
import { handleRpc, toolList, callTool, updates, skillMarkdown, TOOLS } from '../core/bridge.mjs';
import { run } from '../cli/switchyard.mjs';

const s = scratch();
after(() => s.cleanup());
const env = { ...process.env, SWITCHYARD_HOME: s.home, SWITCHYARD_STATE_DIR: s.stateDir }; delete env.SWITCHYARD_AGENT_ID;
const ctx = (o = {}) => ({ loc: s.opts, company: 'Test Co', canApprove: false, run: (a) => run(a, env), ...o });
const dept = () => s.snap().roster.departments[0].id;

test('mcp handshake: initialize, tools/list, tools/call over stdio', async () => {
  const child = spawn(process.execPath, [join(SWITCHYARD, 'cli', 'switchyard.mjs'), 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const replies = []; let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { replies.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  const wait = async (id) => { for (let k = 0; k < 200; k++) { const r = replies.find((x) => x.id === id); if (r) return r; await new Promise((ok) => setTimeout(ok, 25)); } throw new Error(`no reply ${id}`); };
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'hermes', version: '1.0' } } });
  const init = await wait(1);
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'switchyard');
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const list = await wait(2);
  const names = list.result.tools.map((t) => t.name);
  assert.ok(names.includes('switchyard_needs_me') && names.includes('switchyard_create_task'));
  assert.ok(!names.includes('switchyard_approve_review'), 'approving review items is hidden unless the connection may');
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'switchyard_needs_me', arguments: {} } });
  const r = await wait(3);
  assert.equal(r.result.isError, false);
  assert.match(r.result.content[0].text, /Nothing needs you|waiting on you/);
  child.stdin.end(); child.kill();
});

test('an agent cannot start the founder\'s MCP server', async () => {
  const child = spawn(process.execPath, [join(SWITCHYARD, 'cli', 'switchyard.mjs'), 'mcp'], { env: { ...env, SWITCHYARD_AGENT_ID: s.snap().roster.agents[0].id }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = ''; child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((ok) => child.on('close', ok));
  assert.equal(code, 1); assert.match(err, /speaks for the founder/);
});

test('tools run as the founder through the record\'s rules', async () => {
  const c = ctx();
  const made = await callTool('switchyard_create_task', { title: 'Ship the pricing page', outcome: 'pricing page live', department: dept(), priority: 'P1' }, c);
  assert.ok(!made.isError, made.text);
  const t = s.snap().tasks.find((x) => x.title === 'Ship the pricing page');
  assert.ok(t); assert.equal(t.createdBy ?? s.snap().events.at(-1).actor, 'founder');
  const bad = await callTool('switchyard_create_task', { title: 'x', outcome: 'y', department: 'no-such-dept' }, c);
  assert.ok(bad.isError); assert.match(bad.text, /unknown department/);
  const missing = await callTool('switchyard_decide', { id: 'Q-x' }, c);
  assert.ok(missing.isError); assert.match(missing.text, /choice is required/);
  const stop = await callTool('switchyard_resume', {}, c); assert.match(stop.text, /Resumed/);
  assert.equal(s.snap().settings.autonomyPaused, false);
  await callTool('switchyard_stop', { note: 'from my phone' }, c);
  assert.equal(s.snap().settings.autonomyPaused, true);
  const ask = await callTool('switchyard_ask', { message: 'hi' }, c);
  assert.ok(ask.isError); assert.match(ask.text, /app is open/);
});

test('review items: approving needs the connection to be allowed', async () => {
  const snap = s.snap(); const ag = snap.roster.agents.find((a) => a.department === dept()) ?? snap.roster.agents[0];
  const t = s.put('founder', 'task.created', { title: 'Wire the payment provider', outcome: 'payments live', doneCriteria: ['live'], department: ag.department, ownerId: ag.id });
  const b = s.put(ag.id, 'blocker.raised', { taskId: t.id, summary: 'Needs the live payment key', needs: 'the founder approves using the live key', hardLine: 'payments' });
  const no = await callTool('switchyard_approve_review', { id: b.id, note: 'ok' }, ctx());
  assert.ok(no.isError); assert.match(no.text, /may not approve/);
  const needs = await callTool('switchyard_needs_me', {}, ctx());
  assert.match(needs.text, new RegExp(`REVIEW ${b.id} \\[Payments`));
  assert.ok(toolList({ canApprove: true }).some((x) => x.name === 'switchyard_approve_review'));
  const yes = await callTool('switchyard_approve_review', { id: b.id, note: 'approved from WhatsApp' }, ctx({ canApprove: true }));
  assert.ok(!yes.isError, yes.text);
  assert.equal(s.snap().byId.blockers.get(b.id).status, 'resolved');
});

test('updates: a cursor, and what needs the founder marked', () => {
  const first = updates({ loc: s.opts });
  assert.ok(Number.isInteger(first.json.cursor));
  const ag = s.snap().roster.agents[0];
  const t = s.put('founder', 'task.created', { title: 'Key rotation', outcome: 'rotated', doneCriteria: ['done'], department: ag.department, ownerId: ag.id });
  const b = s.put(ag.id, 'blocker.raised', { taskId: t.id, summary: 'Rotate the signing key', needs: 'approval to rotate', hardLine: 'keys' });
  const next = updates({ loc: s.opts }, first.json.cursor);
  const it = next.json.items.find((x) => x.text.includes(b.id));
  assert.ok(it && it.needsYou, next.text);
  assert.match(next.text, /NEEDS YOU/);
  assert.equal(updates({ loc: s.opts }, next.json.cursor).json.items.length, 0);
});

test('json-rpc details: unknown method, notifications, batch-safe errors', async () => {
  const c = ctx();
  assert.equal((await handleRpc({ jsonrpc: '2.0', id: 9, method: 'nope' }, c)).error.code, -32601);
  assert.equal(await handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, c), null);
  assert.equal((await handleRpc({ id: 1 }, c)).error.code, -32600);
  const unknown = await handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'rm_rf', arguments: {} } }, c);
  assert.equal(unknown.result.isError, true);
});

test('the skill and every tool schema are well formed', () => {
  const md = skillMarkdown({ company: 'Test Co' });
  assert.match(md, /^---\nname: switchyard\ndescription: /);
  for (const t of TOOLS) { assert.equal(t.input.type, 'object'); for (const r of t.input.required ?? []) assert.ok(t.input.properties[r], `${t.name}.${r}`); }
});

test('the mcp server reads the connection\'s approve permission from state/bridge.json', async () => {
  writeFileSync(join(s.stateDir, 'bridge.json'), JSON.stringify({ agents: [{ id: 'ag-1', name: 'Hermes', canApprove: true }] }));
  const child = spawn(process.execPath, [join(SWITCHYARD, 'cli', 'switchyard.mjs'), 'mcp', '--agent', 'ag-1'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = ''; child.stdout.on('data', (d) => { buf += d; });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  for (let k = 0; k < 200 && !buf.includes('\n'); k++) await new Promise((ok) => setTimeout(ok, 25));
  assert.ok(JSON.parse(buf.split('\n')[0]).result.tools.some((t) => t.name === 'switchyard_approve_review'));
  child.kill();
});
