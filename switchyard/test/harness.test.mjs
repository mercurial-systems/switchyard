// Verity Harness in the Switchyard (core/harness.mjs): the Workbench's route list and door, run mapping, caps and abort,
// and the approval record. A fake engine (HTTP over a Unix socket in a scratch home, SSE included) stands in for the
// daemon; nothing here starts the real engine or calls a model.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { scratch } from './helpers.mjs';
import { load } from '../core/store.mjs';
import { CODE_ROOT, WORK_ROOT, checkCanStart, isReservedRunId, readRunLog, startRun, workPrompt } from '../core/runtime.mjs';
import * as H from '../core/harness.mjs';
import * as P from '../core/modelPolicy.mjs';

const s = scratch(); s.go();   // a fresh log opens stopped: Resume
after(() => s.cleanup());
// These tests cover the supervised path (workspace_write, read-only reviews); authority.default is autonomous out of
// the box, so pin this scratch to supervised. The autonomous full-access profile has its own test below.
s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' });
const harriet = s.snap().byId.agents.get('harriet-stone');
const thea = s.snap().byId.agents.get('thea-marsh');
for (const a of [harriet, thea]) mkdirSync(join(s.home, a.dir), { recursive: true });
const harrietWs = join(s.home, 'departments', harriet.department, 'workspace');
mkdirSync(harrietWs, { recursive: true });   // Thea's department has none here: her sessions get no extra root
const sleep = (ms) => new Promise((z) => setTimeout(z, ms));
const until = async (f, ms = 5000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) throw new Error('timed out'); await sleep(20); } };

// ---------------------------------------------------------------- a fake engine
function fakeEngine(home) {
  const p = H.harnessPaths(home);
  mkdirSync(p.agent, { recursive: true });
  writeFileSync(p.token, 'tok\n');
  const e = { calls: [], frames: [], clients: new Set(), usage: 0, cache: 0, script: 'finish', question: null, run: null };
  const emit = (event, payload) => {
    const id = `k${String(e.frames.length + 1).padStart(6, '0')}`;
    const f = { id, event, data: { cursor: id, occurredAt: Date.now(), payload, type: event } };
    e.frames.push(f);
    for (const res of e.clients) res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(f.data)}\n\n`);
  };
  e.emit = emit;
  // input already includes the cache reads (the engine's ModelUsage), so the cache moves both.
  const usageOf = () => ({ claude: { 'anthropic/sonnet-5-5': { input: e.usage + 1000 + e.cache, output: 10, cacheRead: 1000 + e.cache, cacheWrite: 0 } } });
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  e.server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x'); const body = raw ? JSON.parse(raw) : undefined;
      e.calls.push({ method: req.method, path: url.pathname, body, auth: req.headers.authorization, headers: req.headers });
      if (req.headers.authorization !== 'Bearer tok') return json(res, 401, { error: 'no', code: 'unauthorized' });
      const m = url.pathname.match(/^\/v0\/agents\/([a-z0-9]+)(\/.*)?$/);
      const route = `${req.method} ${m ? `/v0/agents/:id${m[2] ?? ''}` : url.pathname}`;
      if (route === 'GET /v0/health') return json(res, 200, { healthy: true, ready: true });
      if (route === 'GET /v0/config') return json(res, 200, { config: {
        defaults: { providerId: 'claude', modelId: 'anthropic/sonnet-5-5', effort: 'medium', permissionMode: 'read_only' },
        providers: { claude: { models: [{ id: 'anthropic/opus-5-5', enabled: true }, { id: 'anthropic/sonnet-5-5', enabled: true }, { id: 'anthropic/haiku-5-5', enabled: true }] }, codex: { models: [{ id: 'codex-cli/gpt-5.6-luna', enabled: true }, { id: 'openai/gpt-5.6-luna', enabled: false }] } },
        models: { 'anthropic/sonnet-5-5': { efforts: ['low', 'medium', 'high'], defaultEffort: 'high' }, 'codex-cli/gpt-5.6-luna': { efforts: ['low', 'medium'], defaultEffort: 'medium' } } } });
      if (route === 'POST /v0/projects') return json(res, 200, { project: { id: 'p0workspace', compute: { path: body.path } } });
      if (route === 'POST /v0/agents') return json(res, 201, { agent: { id: body.id, status: 'idle' } });
      if (route === 'GET /v0/agents/:id/usage') return json(res, 200, { usage: usageOf() });
      if (route === 'GET /v0/agents/:id/question') return json(res, 200, { question: e.question });
      if (route === 'POST /v0/agents/:id/send') {
        const at = e.frames.at(-1)?.id ?? null;
        json(res, 202, { message: { id: body.id, status: 'pending' }, cursor: at });
        const agentId = m[1]; e.run = { id: body.id, agentId };
        setTimeout(() => {
          emit('run.started', { agentId, run: { id: body.id, status: 'running', usage: {}, costUsd: null }, acceptedMessageIds: [body.id] });
          emit('message.updated', { agentId, runId: body.id, message: { id: 'a1', role: 'agent', content: [{ type: 'tool_call', id: 't1', name: 'switchyard', status: 'completed', arguments: { args: ['whoami', '--json'] }, result: { output: '{"id":"harriet-stone"}' } }] } });
          emit('message.delta', { agentId, runId: body.id, messageId: 'a2', blockIndex: 0, offset: 0, append: 'Done' });
          emit('message.updated', { agentId, runId: body.id, message: { id: 'a2', role: 'agent', content: [{ type: 'text', text: 'Recorded on the switchyard.' }] } });
          if (e.script === 'jump') { e.usage += 2_000_000; emit('agent.context.updated', { agentId, context: { contextTokens: 2_000_000 } }); }
          if (e.script === 'finish') { e.usage += 5000; e.cache += 2000; emit('run.finished', { agentId, run: { id: body.id, status: 'completed', reason: 'completed', startedAt: 1, endedAt: 2, usage: usageOf(), costUsd: null } }); e.run = null; }
          if (e.script === 'slow') e.grow = setInterval(() => { e.usage += 400_000; }, 20);
        }, 30);
        return;
      }
      if (route === 'POST /v0/agents/:id/abort') {
        if (!e.run || body.expectedRunId !== e.run.id) return json(res, 409, { error: 'A different run is active.', code: 'conflict' });
        json(res, 202, { agent: { id: m[1] } });
        clearInterval(e.grow);
        const r = e.run; e.run = null;
        setTimeout(() => emit('run.finished', { agentId: r.agentId, run: { id: r.id, status: 'aborted', reason: 'abort', usage: usageOf(), costUsd: null } }), 20);
        return;
      }
      if (route === 'POST /v0/agents/:id/question/:qid/answer' || /^POST \/v0\/agents\/:id\/question\/[a-z0-9]+\/answer$/.test(route)) {
        const qid = url.pathname.split('/')[5];
        if (!e.question || e.question.id !== qid) return json(res, 409, { error: 'resolved', code: 'conflict' });
        const q = { ...e.question, status: 'answered', answers: body.answers }; e.question = null;
        return json(res, 200, { question: q });
      }
      if (route === 'GET /v0/events/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`event: hello\ndata: ${JSON.stringify({ cursor: e.frames.at(-1)?.id ?? null, gap: false, daemonId: 'd1' })}\n\n`);
        const after = url.searchParams.get('after');
        for (const f of e.frames.filter((x) => !after || x.id > after)) res.write(`id: ${f.id}\nevent: ${f.event}\ndata: ${JSON.stringify(f.data)}\n\n`);
        e.clients.add(res); res.on('close', () => e.clients.delete(res));
        return;
      }
      return json(res, 404, { error: 'no route', code: 'not_found' });
    });
  });
  e.listen = () => new Promise((z) => e.server.listen(p.socket, z));
  e.close = () => { clearInterval(e.grow); for (const c of e.clients) c.destroy(); return new Promise((z) => e.server.close(z)); };
  e.engine = { api: H.engineClient(home) };
  return e;
}
const fake = fakeEngine(join(s.home, 'h'));
await fake.listen();
after(() => fake.close());

// ---------------------------------------------------------------- the Workbench's door
test('proxyRoute: the Workbench reaches what it uses and nothing else', () => {
  const ok = [['GET', '/v0/health'], ['GET', '/v0/bootstrap/desktop'], ['GET', '/v0/events/stream'], ['GET', '/v0/config'], ['PATCH', '/v0/config'],
    ['GET', '/v0/usage'], ['POST', '/v0/usage/refresh'], ['POST', '/v0/agents/abc123/send'], ['POST', '/v0/agents/abc123/abort'],
    ['GET', '/v0/agents/abc123/bootstrap'], ['GET', '/v0/agents/abc123/messages'], ['POST', '/v0/agents/abc123/read'], ['PUT', '/v0/agents/abc123/draft'],
    ['POST', '/v0/agents/abc123/slash-commands/compact'], ['DELETE', '/v0/agents/abc123/processes/p1'], ['GET', '/v0/workspaces/w1/file'], ['GET', '/v0/projects/p1']];
  for (const [m, p] of ok) assert.equal(H.proxyRoute(m, p)?.kind, 'engine', `${m} ${p}`);
  assert.equal(H.proxyRoute('POST', '/v0/agents')?.kind, 'create');
  const ans = H.proxyRoute('POST', '/v0/agents/abc123/question/q9/answer');
  assert.equal(ans?.kind, 'answer'); assert.equal(ans.match[1], 'abc123'); assert.equal(ans.match[2], 'q9');
  const no = [['POST', '/v0/projects'], ['POST', '/v0/projects/clone'], ['PUT', '/v0/workspaces/w1/file'], ['POST', '/v0/workspaces/w1/terminals'],
    ['POST', '/v0/workspaces'], ['GET', '/v0/secrets'], ['POST', '/v0/secrets'], ['POST', '/v0/shutdown'], ['POST', '/v0/drain'], ['POST', '/v0/debug/inspector'],
    ['GET', '/v0/connections/c1/api/v0/health'], ['POST', '/v0/cloud/auth/start'], ['PUT', '/v0/config/instructions'], ['PUT', '/v0/config/security'],
    ['GET', '/v0/mobile-connector'], ['POST', '/v0/live/sessions'], ['PATCH', '/v0/profile'], ['POST', '/v0/integrations/verity/start'], ['POST', '/v0/bots'],
    ['POST', '/v0/tasks'], ['GET', '/v0/spaces/sidebar'], ['POST', '/v0/surfaces'], ['POST', '/v0/artifacts'], ['GET', '/v0/agents/%2e%2e/config'],
    ['GET', '/v0/agents/abc123/../../secrets'], ['DELETE', '/v0/agents/abc123'], ['POST', '/v0/providers/scan'], ['GET', '/v1/health'], ['GET', '/v0/healthz']];
  for (const [m, p] of no) assert.equal(H.proxyRoute(m, p), null, `${m} ${p} is refused`);
});

const call = (o) => H.workbenchCall({ engine: fake.engine, loc: s.opts, method: 'GET', ...o });
const text = async (r) => (r.body ? r.body.toString() : await new Promise((z) => { let t = ''; r.stream.on('data', (c) => (t += c)); r.stream.on('end', () => z(t)); }));

test('workbenchCall: refused routes never reach the engine; the token is added in main, other headers dropped', async () => {
  const n = fake.calls.length;
  const r = await call({ method: 'POST', pathname: '/v0/shutdown', body: Buffer.from('{}') });
  assert.equal(r.status, 403); assert.match(JSON.parse(r.body).error, /does not offer/);
  const c = await call({ method: 'POST', pathname: '/v0/agents', body: Buffer.from(JSON.stringify({ workspaceId: 'w', switchyard: { agentId: 'mara-okafor', home: '/x' } })) });
  assert.equal(c.status, 403, 'only Run on task binds a session to a Switchyard agent');
  assert.equal(fake.calls.length, n, 'nothing was forwarded');
  const ok = await call({ pathname: '/v0/health', headers: { authorization: 'Bearer verity-local-capability', cookie: 'a=b', 'x-verity-dev-user': 'mallory', accept: 'application/json' } });
  assert.equal(ok.status, 200); assert.equal(JSON.parse(await text(ok)).ready, true);
  const sent = fake.calls.at(-1);
  assert.equal(sent.auth, 'Bearer tok', 'the page placeholder is replaced by the real token');
  assert.equal(sent.headers.cookie, undefined); assert.equal(sent.headers['x-verity-dev-user'], undefined);
});

test('workbenchCall: an answer is the founder\'s only, checked first and recorded as harness.approval once the engine takes it', async () => {
  const sid = H.harnessAgentId('harriet-stone', 'T-AAAAAA');
  s.put('system', 'run.started', { id: 'R-APPRV1', agentId: 'harriet-stone', taskId: null, sessionId: sid, pid: 1, runtime: 'harness' });
  s.put('system', 'run.finished', { id: 'R-APPRV1', exitCode: 0 });
  fake.question = { id: 'q1', status: 'pending', context: 'Two ways to finish the parser.', questions: [{ id: 'question_1', header: 'Approach', question: 'Which approach?', options: [{ label: 'Small' }, { label: 'Full' }] }] };
  const answer = (o = {}) => call({ method: 'POST', pathname: `/v0/agents/${sid}/question/q1/answer`, body: Buffer.from(JSON.stringify({ answers: { question_1: ['Small'] } })), ...o });
  const n = fake.calls.length;
  assert.equal((await answer({ human: 'thea-marsh' })).status, 403, 'an agent cannot answer');
  assert.equal((await answer({ canWrite: false })).status, 403, 'a read-only window cannot answer');
  assert.ok(!fake.calls.slice(n).some((c) => c.path.endsWith('/answer')), 'refused answers never reach the engine');
  assert.equal(load(s.opts).approvals.length, 0);
  const r = await answer();
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.body).question.status, 'answered');
  const [a] = load(s.opts).approvals;
  assert.deepEqual({ actor: a.actor, agentId: a.agentId, runId: a.runId, sessionId: a.sessionId, questionId: a.questionId }, { actor: 'founder', agentId: 'harriet-stone', runId: 'R-APPRV1', sessionId: sid, questionId: 'q1' });
  assert.equal(a.question, 'Two ways to finish the parser. | Approach: Which approach?');
  assert.equal(a.answer, 'Approach: Small');
  assert.equal((await answer()).status, 409, 'a question already answered is not answered again');
  assert.equal(load(s.opts).approvals.length, 1);
});

// ---------------------------------------------------------------- the record: rules and fold
test('rules: harness.approval and the harness settings', () => {
  const t = scratch(); t.go();
  try {
    const q = { sessionId: 'cabc', question: 'Which approach?', answer: 'Small' };
    assert.throws(() => t.put('harriet-stone', 'harness.approval', q), /only the founder/);
    assert.throws(() => t.put('system', 'harness.approval', q), /may not write harness\.approval/);
    assert.throws(() => t.put('founder', 'harness.approval', { ...q, question: ' ' }), /question is required/);
    assert.throws(() => t.put('founder', 'harness.approval', { ...q, sessionId: '' }), /session id is required/);
    assert.throws(() => t.put('founder', 'harness.approval', { ...q, runId: 'R-NOPE00' }), /run R-NOPE00 not found/);
    t.put('system', 'run.started', { id: 'R-THEA01', agentId: 'thea-marsh', sessionId: 'cabc', pid: 1 });
    assert.throws(() => t.put('founder', 'harness.approval', { ...q, agentId: 'harriet-stone', runId: 'R-THEA01' }), /belongs to/);
    const ok = t.put('founder', 'harness.approval', { ...q, runId: 'R-THEA01' });
    assert.equal(ok.agentId, 'thea-marsh', 'the run names the agent');
    for (const [key, value, re] of [['runtime', 'docker', /runtime must be one of/], ['provider', 'Not A Source', /a provider is claude, codex, or a model source/], ['defaultModels.local', 'fable-5', /Fable/], ['providerDept.nope', 'codex', /unknown department/],
      ['providerAgent.nobody', 'codex', /unknown agent/], ['runTokenCap', 500, /runTokenCap/], ['runMinutes', 0, /runMinutes/]]) assert.throws(() => t.put('founder', 'settings.updated', { key, value }), re, key);
    assert.throws(() => t.put('harriet-stone', 'settings.updated', { key: 'runtime', value: 'claude-cli' }), /only the founder/);
    const d = t.snap().settings;
    assert.deepEqual([d.runtime, d.provider, d.runTokenCap, d.runMinutes, d.runBudgetUsd, d.providerDept, d.providerAgent], ['harness', 'claude', null, null, null, {}, {}], 'limits off by default');
    assert.deepEqual([d.authority, d.hardLines, d.autonomyPaused, d.planPause], [{ default: 'autonomous' }, { funds: true, destructive: true, secrets: true, humanAccess: true, outbound: true }, false, false], 'autonomy defaults');
    // Null turns a cap off; a value still has to be valid, and the limits stay the founder-only.
    for (const key of ['runBudgetUsd', 'runTokenCap', 'runMinutes']) t.put('founder', 'settings.updated', { key, value: null });
    assert.throws(() => t.put('founder', 'settings.updated', { key: 'runBudgetUsd', value: 0 }), /runBudgetUsd/);
    assert.throws(() => t.put('founder', 'settings.updated', { key: 'authority.default', value: 'loose' }), /authority/);
    assert.throws(() => t.put('founder', 'settings.updated', { key: 'hardLines.funds', value: 'yes' }), /on \(true\) or off/);
    assert.throws(() => t.put('harriet-stone', 'autonomy.paused', {}), /only the founder/);
    t.put('founder', 'settings.updated', { key: 'authority.charts', value: 'supervised' });
    t.put('founder', 'settings.updated', { key: 'hardLines.funds', value: false });
    const sa = t.snap().settings;
    assert.equal(sa.authority.charts, 'supervised'); assert.equal(sa.hardLines.funds, false);
    t.put('founder', 'settings.updated', { key: 'runtime', value: 'claude-cli' });
    t.put('founder', 'settings.updated', { key: 'providerDept.charts', value: 'codex' });
    t.put('founder', 'settings.updated', { key: 'providerAgent.thea-marsh', value: 'claude' });
    t.put('founder', 'settings.updated', { key: 'runTokenCap', value: 200_000 });
    assert.deepEqual([d.defaultModelClaude, d.defaultModelCodex], [null, null], 'per-subscription models default to the balanced one');
    assert.throws(() => t.put('founder', 'settings.updated', { key: 'defaultModelCodex', value: 7 }), /defaultModelCodex is a model name or null/);
    assert.throws(() => t.put('harriet-stone', 'settings.updated', { key: 'defaultModelClaude', value: 'opus' }), /only the founder/);
    t.put('founder', 'settings.updated', { key: 'defaultModelClaude', value: 'sonnet' });
    t.put('founder', 'settings.updated', { key: 'defaultModelCodex', value: 'codex-cli/gpt-6-luna' });
    let st = t.snap().settings;
    assert.deepEqual([st.defaultModelClaude, st.defaultModelCodex], ['sonnet', 'codex-cli/gpt-6-luna']);
    assert.equal(st.runtime, 'claude-cli'); assert.equal(st.providerDept.charts, 'codex'); assert.equal(st.providerAgent['thea-marsh'], 'claude'); assert.equal(st.runTokenCap, 200_000);
    t.put('founder', 'settings.updated', { key: 'providerAgent.thea-marsh', value: null });
    st = t.snap().settings;
    assert.equal('thea-marsh' in st.providerAgent, false, 'null clears an override');
    assert.equal(t.snap().approvals.length, 1);
  } finally { t.cleanup(); }
});

// ---------------------------------------------------------------- mapping
test('run mapping: session ids, subscription, access, model, identity, prompt', () => {
  const id = H.harnessAgentId('harriet-stone', 'T-ABC123');
  assert.match(id, /^[a-z][a-z0-9]+$/); assert.equal(id.length, 24);
  assert.equal(id, H.harnessAgentId('harriet-stone', 'T-ABC123'), 'the same task resumes the same session');
  assert.notEqual(id, H.harnessAgentId('harriet-stone', 'T-ABC124'));
  const st = { provider: 'claude', providerDept: { charts: 'codex' }, providerAgent: { 'thea-marsh': 'claude' } };
  assert.equal(H.providerFor(st, harriet), 'claude');
  assert.equal(H.providerFor(st, { id: 'x', department: 'charts' }), 'codex', 'department override');
  assert.equal(H.providerFor(st, thea), 'claude', 'agent override beats department');
  assert.equal(H.providerFor({}, harriet), 'claude', 'Claude by default');
  assert.equal(H.accessFor({ task: { id: 'T' } }), 'workspace_write'); assert.equal(H.accessFor({ task: null }), 'read_only');
  assert.equal(H.accessFor({ task: { id: 'T' }, choice: 'read_only' }), 'read_only'); assert.equal(H.accessFor({ task: null, choice: 'full_access' }), 'read_only', 'nothing above the profile');
  const config = { defaults: { providerId: 'claude', modelId: 'anthropic/sonnet-5-5' }, providers: { claude: { models: [{ id: 'anthropic/opus-5-5', enabled: true }, { id: 'anthropic/sonnet-5-5', enabled: true }] }, codex: { models: [{ id: 'openai/gpt-5.6-luna', enabled: true }, { id: 'codex-cli/gpt-5.6-luna', enabled: true }] } }, models: { 'anthropic/opus-5-5': { defaultEffort: 'high' } } };
  assert.deepEqual(H.pickModel(config, 'claude', 'opus'), { providerId: 'claude', modelId: 'anthropic/opus-5-5', effort: 'high', serviceTier: null });
  assert.equal(H.pickModel(config, 'claude', null).modelId, 'anthropic/sonnet-5-5', 'the balanced default, not the engine\'s Opus');
  assert.equal(H.pickModel(config, 'codex', 'opus').modelId, 'codex-cli/gpt-5.6-luna', 'Codex runs only codex-cli models, never a Claude alias');
  assert.throws(() => H.pickModel({ providers: {} }, 'codex'), /codex login/);
  assert.throws(() => H.pickModel(config, 'codex', 'codex-cli/gpt-9-unlisted'), /not available in the Harness right now/, 'a named model that is not listed is refused, not swapped');
  // Per-provider defaults: balanced and plan-friendly, never the flagship; the model setting chain.
  const codexIds = ['codex-cli/gpt-6.1-sol', 'codex-cli/gpt-6-astra', 'codex-cli/gpt-6-sol', 'codex-cli/gpt-6-luna', 'codex-cli/gpt-5.6-sol', 'codex-cli/gpt-5.6-terra', 'codex-cli/gpt-5.6-luna'];
  const claudeIds = ['anthropic/opus-5-5', 'anthropic/opus-5', 'anthropic/sonnet-5-5', 'anthropic/haiku-5-5', 'anthropic/sonnet-5', 'anthropic/fable-5-1'];
  assert.equal(H.balancedModel('codex', codexIds), 'codex-cli/gpt-6.1-sol', 'Codex: the newest workhorse, not Astra');
  assert.equal(H.balancedModel('claude', claudeIds), 'anthropic/sonnet-5-5', 'Claude: the newest Sonnet, not Opus or Fable');
  assert.equal(H.balancedModel('codex', ['codex-cli/gpt-6-astra', 'codex-cli/gpt-5.6-luna']), 'codex-cli/gpt-5.6-luna');
  const cfg2 = { providers: { claude: { models: [{ id: 'anthropic/opus-5-5', enabled: true }] }, codex: { models: codexIds.map((id) => ({ id, enabled: true })) } } };
  assert.equal(H.pickModel(cfg2, 'claude', null).modelId, 'anthropic/opus-5-5', 'non-coding: Sonnet 5.5 when listed, else Opus 5.5 (both allowed)');
  assert.equal(H.pickModel(cfg2, 'codex', null).modelId, 'codex-cli/gpt-6.1-sol');
  assert.equal(H.pickModel(cfg2, 'codex', 'codex-cli/gpt-6-luna').modelId, 'codex-cli/gpt-6-luna');
  const set = { defaultModel: 'old', defaultModelClaude: 'haiku', defaultModelCodex: 'codex-cli/gpt-6-luna' };
  assert.equal(H.modelWanted(set, { model: 'opus' }, 'claude'), 'opus', 'the agent\'s own model wins');
  assert.equal(H.modelWanted(set, {}, 'claude'), 'haiku'); assert.equal(H.modelWanted(set, {}, 'codex'), 'codex-cli/gpt-6-luna');
  assert.equal(H.modelWanted({ defaultModel: 'old' }, {}, 'codex'), 'old', 'the older shared setting still counts');
  assert.equal(H.modelWanted({}, {}, 'claude'), null);
  // Stage 2f: a per-subscription setting is read as that provider's model; never silently the balanced one.
  assert.equal(H.pickModel(cfg2, 'codex', 'gpt-6-luna', { strict: true }).modelId, 'codex-cli/gpt-6-luna', 'a bare Codex name in the Codex setting');
  assert.equal(H.pickModel(cfg2, 'codex', 'gpt-6-luna').modelId, 'codex-cli/gpt-6.1-sol', 'the shared setting still ignores a bare name for Codex');
  assert.throws(() => H.pickModel(cfg2, 'codex', 'gpt-9-unlisted', { strict: true }), /not available in the Harness right now/);
  assert.throws(() => H.pickModel(cfg2, 'codex', 'anthropic/haiku-5-5', { strict: true }), /not a Codex model/);
  assert.throws(() => H.pickModel(config, 'claude', 'codex-cli/gpt-5.6-luna', { strict: true }), /not a Claude model/);
  assert.equal(H.modelStrict(set, {}, 'codex'), true); assert.equal(H.modelStrict({ defaultModel: 'old' }, {}, 'codex'), false);
  assert.equal(H.modelStrict(set, { model: 'opus' }, 'claude'), false, 'the agent\'s own model keeps the old reading');
  assert.match(H.harnessInstructions({ home: s.home, agent: harriet, roster: s.snap().roster, writable: true, workspace: harrietWs }), /role folder .* and your department workspace \(.*workspace\)/);
  assert.equal(H.departmentWorkspace(s.home, harriet), harrietWs); assert.equal(H.departmentWorkspace(s.home, thea), thea.department === harriet.department ? harrietWs : null);
  const ins = H.harnessInstructions({ home: s.home, agent: harriet, roster: s.snap().roster, writable: false });
  for (const w of ['Harriet Stone', '@harriet-stone', 'AGENT.md', 'company/RULES.md', 'switchyard kb read', '`switchyard` tool', 'read-only', CODE_ROOT]) assert.ok(ins.includes(w), `instructions name ${w}`);
  const wp = workPrompt({ home: s.home, agent: harriet, task: { id: 'T-ABC123', title: 'x' }, harness: { writable: true } });
  assert.match(wp, /switchyard task show T-ABC123/); assert.match(wp, /with your `switchyard` tool/); assert.match(wp, /only inside your role folder in this run/);
  assert.match(workPrompt({ home: s.home, agent: harriet, task: null, harness: { writable: true, workspace: harrietWs } }), /role folder and your department workspace/);
  assert.match(workPrompt({ home: s.home, agent: harriet, task: null, harness: { writable: false } }), /read-only: you cannot change files/);
});

test('engine environment, home and machine config', () => {
  const parent = { HOME: '/Users/x', USER: 'x', PATH: `/usr/bin:${join(s.home, 'bin')}`, TMPDIR: '/tmp/x', LANG: 'en_US.UTF-8', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_CONFIG_DIR: '/c', OPENAI_API_KEY: 'k', CODEX_HOME: '/c', SSH_AUTH_SOCK: '/s', AWS_SECRET_ACCESS_KEY: 'k', VERITY_HARNESS_GYM_INFERENCE_URL: 'http://evil', VERITY_HARNESS_HOME: '/elsewhere', GEMINI_API_KEY: 'k', HTTPS_PROXY: 'http://p' };
  const env = H.engineEnv({ home: '/h', switchyardHome: s.home, parent });
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'OPENAI_API_KEY', 'CODEX_HOME', 'SSH_AUTH_SOCK', 'AWS_SECRET_ACCESS_KEY', 'VERITY_HARNESS_GYM_INFERENCE_URL', 'GEMINI_API_KEY']) assert.equal(env[k], undefined, `${k} never reaches the engine`);
  assert.equal(env.VERITY_HARNESS_HOME, '/h'); assert.equal(env.HOME, '/Users/x'); assert.equal(env.HTTPS_PROXY, 'http://p');
  assert.ok(!env.PATH.split(':').includes(join(s.home, 'bin')), 'no switchyard CLI on the sessions\' PATH (it would act as the founder)');
  assert.ok(env.PATH.split(':').includes('/usr/bin'));
  const h = homedir();
  assert.throws(() => H.checkHome(join(h, '.happy', 'x')), /share state/); assert.throws(() => H.checkHome(join(h, 'Happy')), /share state/);
  assert.throws(() => H.checkHome(h), /share state/, 'a home that contains ~/.happy');
  assert.throws(() => H.checkHome(`/tmp/${'x'.repeat(90)}`), /too deep/); assert.throws(() => H.checkHome('rel/path'), /absolute/);
  assert.equal(H.checkHome(join(h, 'Library', 'Application Support', 'Switchyard', 'harness')), join(h, 'Library', 'Application Support', 'Switchyard', 'harness'));
  const toml = H.machineConfig({ codexBin: '/abs/codex', protectedPaths: ['/switchyard/state', '/switchyard/state'] });
  for (const line of ['permission_mode = "read_only"', 'max_permission_mode = "workspace_write"', 'allow_workspace_setup_commands = false', 'verity_integration = false', 'menu_bar = false', 'traces = false', 'command = "/abs/codex"', 'args = ["app-server"]', `protected_paths = [${JSON.stringify(CODE_ROOT)}, "/switchyard/state"]`]) assert.ok(toml.includes(line), line);
  assert.match(H.machineConfig({ codexBin: null }), /\[harnesses\.codex_cli\]\nenabled = false/);
  // The engine protects no folder by itself: Switchyard names the record, the roster, the app and its CLI, and the code root.
  const guarded = H.protectedPathsFor({ home: '/co', stateDir: '/elsewhere/state' });
  assert.deepEqual(guarded, ['/elsewhere/state', '/co/state', '/co/org', '/co/switchyard', '/co/bin']);
  assert.deepEqual(H.protectedPathsFor({ home: '/co', stateDir: '/co/state' }), ['/co/state', '/co/org', '/co/switchyard', '/co/bin']);
  assert.ok(H.machineConfig({ codexBin: null, protectedPaths: guarded }).includes(`protected_paths = [${[CODE_ROOT, ...guarded].map((x) => JSON.stringify(x)).join(', ')}]`));
  assert.ok(H.machineConfig({ codexBin: null }).includes(`protected_paths = [${JSON.stringify(CODE_ROOT)}]`), 'the list is always written, never left to an engine default');
  // The ceiling: workspace_write by default, full_access when the app raises it for an autonomous department.
  assert.match(H.machineConfig({ codexBin: null, maxPermissionMode: 'full_access' }), /max_permission_mode = "full_access"/);
  assert.match(H.machineConfig({ codexBin: null, maxPermissionMode: 'bogus' }), /max_permission_mode = "workspace_write"/, 'an unknown ceiling falls back to workspace_write');
  // The read fence: key material, by pattern, in the machine file only; Codex is out of it (its reads run in its own sandbox).
  const fence = /^protected_read_paths = (\[.*\])$/m.exec(toml)?.[1];
  assert.ok(fence, 'protected_read_paths is written');
  const paths = JSON.parse(fence);
  for (const p of ['~/.ssh', '~/.aws', '~/.claude*', '~/.codex', '~/Library/Keychains', ...[`${CODE_ROOT}/**/*.key`, `${CODE_ROOT}/**/.env*`, `${CODE_ROOT}/**/*keypair*.json`].map((x) => H.fencePath(x))]) assert.ok(paths.includes(p), `fenced: ${p}`);
  assert.match(toml, /Codex sessions are not fenced/);
  const f = join(s.home, 'harness.json');
  writeFileSync(f, JSON.stringify({ engine: '/bin/sh', codex: 'off' }));
  assert.deepEqual(H.resolveHarnessBins({ env: {}, file: f }), { engine: '/bin/sh', codex: null, file: f }, 'a teammate\'s settings file: their engine, no Codex');
  assert.equal(H.resolveHarnessBins({ env: { SWITCHYARD_HARNESS_BIN: 'relative/bin', SWITCHYARD_HARNESS_CODEX_BIN: 'off' }, file: null }).engine, existsSync(H.DEV_ENGINE_BIN) ? H.DEV_ENGINE_BIN : null, 'only absolute executables count');
  assert.ok(!/full_access|auto"/.test(toml));
  // The app bundle: Resources/harness/verity-harness and the Codex release layout under harness/codex.
  const b = join(s.home, 'bundle'); mkdirSync(join(b, 'codex', 'bin'), { recursive: true });
  for (const p of [join(b, 'verity-harness'), join(b, 'codex', 'bin', 'codex')]) { writeFileSync(p, '#!/bin/sh\n'); chmodSync(p, 0o755); }
  assert.deepEqual(H.resolveHarnessBins({ env: {}, file: null, bundled: b }), { engine: join(b, 'verity-harness'), codex: join(b, 'codex', 'bin', 'codex'), file: null }, 'the bundled engine and Codex win over the SSD build');
});

test('caps and plan protection', () => {
  const caps = { usd: 3, tokens: 1_500_000, minutes: 45 };
  assert.equal(H.capHit({ tokens: 10, elapsedMs: 1000, caps }), null);
  assert.match(H.capHit({ tokens: 1_500_000, caps }), /token cap: 1,500,000 of 1,500,000/);
  assert.match(H.capHit({ costUsd: 3.2, caps }), /budget cap: \$3\.20 of \$3/);
  assert.match(H.capHit({ elapsedMs: 45 * 60_000, caps }), /time cap: 45 min/);
  assert.equal(H.capHit({ costUsd: null, tokens: 0, caps }), null, 'subscriptions report no cost');
  // Limits off by default: capsFrom({}) is all null and nothing is ever capped, however large the run.
  const off = H.capsFrom({});
  assert.deepEqual(off, { usd: null, tokens: null, minutes: null });
  assert.equal(H.capHit({ tokens: 9_999_999_999, costUsd: 9999, elapsedMs: 10 * 60 * 60_000, caps: off }), null, 'no cap when all are null');
  assert.deepEqual(H.capsFrom({ runBudgetUsd: 5, runTokenCap: 20_000, runMinutes: 30 }), { usd: 5, tokens: 20_000, minutes: 30 }, 'the caps the founder sets are enforced');
  assert.equal(H.usageTokens({ claude: { m: { input: 100_000, cacheRead: 90_000, output: 500 } }, codex: { n: { input: 10, output: 1 } } }), 10_511, 'input already includes cache reads');
  const usage = { providers: [{ providerId: 'claude', usage: { windows: { fiveHour: { usedPercent: 81 } } } }, { providerId: 'codex', usage: null }] };
  assert.match(H.planPaused(usage, 'claude'), /Claude 5-hour window is at 81%/);
  assert.equal(H.planPaused(usage, 'codex'), null, 'no Codex reading yet');
  // Codex reports its windows now; a Pro plan has only a weekly one, and that one counts.
  const codexWeek = (pct) => ({ providers: [{ providerId: 'codex', usage: { windows: { fiveHour: null, weekly: { usedPercent: pct } } } }] });
  assert.match(H.planPaused(codexWeek(85), 'codex'), /Codex weekly window is at 85%/);
  assert.equal(H.planPaused(codexWeek(23), 'codex'), null);
  assert.equal(H.planPaused({ providers: [{ providerId: 'claude', usage: { windows: { fiveHour: { usedPercent: 10 }, weekly: { usedPercent: 95 } } } }] }, 'claude'), null, 'the 5-hour window decides when there is one');
  assert.deepEqual(H.planWindows(codexWeek(23), 'codex'), { reported: true, fiveHour: null, weekly: 23 });
  assert.deepEqual(H.planWindows(usage, 'codex'), { reported: false, fiveHour: null, weekly: null });
  assert.equal(H.usageCacheRead({ claude: { m: { input: 100_000, cacheRead: 90_000, output: 500 } }, codex: { n: { input: 10, cacheRead: 4, output: 1 } } }), 90_004);
  assert.equal(H.planPaused({ providers: [{ providerId: 'claude', usage: { windows: { fiveHour: { usedPercent: 79 } } } }] }, 'claude'), null);
});

// ---------------------------------------------------------------- one run, end to end against the fake engine
test('startHarnessRun: session bound to the agent, run on the record, transcript mirrored', async () => {
  s.put('founder', 'task.created', { id: 'T-HARN01', title: 'Harness check', outcome: 'x', doneCriteria: ['y'], department: harriet.department, ownerId: 'harriet-stone' });
  fake.script = 'finish'; fake.calls.length = 0;
  let exit; const lines = [];
  const h = await H.startHarnessRun({ ...s.opts, engine: fake.engine, agentId: 'harriet-stone', taskId: 'T-HARN01', onLine: (t) => lines.push(t), onExit: (d) => (exit = d) });
  assert.equal(h.sessionId, H.harnessAgentId('harriet-stone', 'T-HARN01'));
  const create = fake.calls.find((c) => c.method === 'POST' && c.path === '/v0/agents').body;
  assert.equal(create.id, h.sessionId); assert.equal(create.title, 'Harriet Stone · T-HARN01');
  assert.deepEqual({ ...create.switchyard, instructions: undefined }, { agentId: 'harriet-stone', home: s.home, stateDir: s.stateDir, instructions: undefined, tools: H.TOOL_PROFILES, writableRoots: [harrietWs, join(s.home, 'drive', 'desks', 'harriet-stone'), join(s.home, 'drive', 'shared'), join(s.home, 'drive', 'browser')] });   // the department workspace, then the agent's own desk and the shared drive
  assert.match(create.switchyard.instructions, /You are Harriet Stone/);
  assert.match(create.switchyard.instructions, /and your department workspace/);
  // The profiles offer files, search, a shell and the question tool; never web, MCP, sub-agents or terminals.
  for (const name of ['Read', 'Grep', 'Glob', 'Bash', 'exec_command', 'request_user_input']) assert.ok(H.TOOL_PROFILES.readOnly.includes(name), name);
  for (const name of ['Edit', 'Write', 'apply_patch']) assert.ok(!H.TOOL_PROFILES.readOnly.includes(name) && H.TOOL_PROFILES.workspaceWrite.includes(name), name);
  for (const name of ['web_fetch', 'WebFetch', 'WebSearch', 'claude_web_search', 'codex_web_search', 'create_agent', 'create_subtask', 'send_agent_message', 'list_mcp_servers', 'configure_mcp_server', 'list_skills', 'read_skill', 'BashInput', 'ToolSearch', 'run_workflow']) assert.ok(!H.TOOL_PROFILES.workspaceWrite.includes(name), `${name} is not offered`);
  assert.equal(fake.calls.find((c) => c.path === '/v0/projects').body.path, join(s.home, harriet.dir));
  const send = fake.calls.find((c) => c.path.endsWith('/send')).body;
  assert.deepEqual(send.mode.modelId, 'anthropic/opus-5-5', 'a task run touches code: Opus 5.5 (The founder\'s rule)');
  assert.equal(send.mode.providerId, 'claude');
  assert.equal(send.delivery, 'queue'); assert.match(send.text, /switchyard task show T-HARN01/);
  let r = load(s.opts).runs.find((x) => x.id === h.runId);
  assert.deepEqual([r.status, r.live, r.runtime, r.provider, r.model, r.permissionMode, r.sessionId, r.pid], ['running', true, 'harness', 'claude', 'anthropic/opus-5-5', 'workspace_write', h.sessionId, process.pid]);
  assert.equal(load(s.opts).presence['harriet-stone'].state, 'working');
  await until(() => exit);
  r = load(s.opts).runs.find((x) => x.id === h.runId);
  // The fake's run.finished carries the session's whole usage (5,010 counted, 3,000 cache reads), and the larger of
  // that and the polled delta is recorded, as for the tokens.
  assert.deepEqual([r.status, r.exitCode, r.summary, r.tokens, r.cacheRead], ['finished', 0, 'Recorded on the switchyard.', 5010, 3000]);
  const log = readRunLog({ ...s.opts, runId: h.runId });
  assert.equal(log.sessionId, h.sessionId); assert.equal(log.model, 'anthropic/opus-5-5'); assert.equal(log.result.subtype, 'completed');
  for (const want of ['→ switchyard switchyard whoami --json', 'Recorded on the switchyard.']) assert.ok(log.lines.some((l) => l.includes(want)), `log shows ${want}`);
  assert.ok(!readFileSync(join(s.stateDir, 'runs', `${h.runId}.jsonl`), 'utf8').includes('message.delta'), 'deltas are not mirrored');
  assert.ok(lines.some((l) => l.startsWith('finished')));
  // A second run on the same task continues the same session.
  const h2 = await H.startHarnessRun({ ...s.opts, engine: fake.engine, agentId: 'harriet-stone', taskId: 'T-HARN01', access: 'read_only', onExit: (d) => (exit = d) });
  assert.equal(h2.sessionId, h.sessionId);
  assert.equal(fake.calls.filter((c) => c.path.endsWith('/send')).at(-1).body.mode.permissionMode, 'read_only');
  // The same session on the same task: the steps are already in its context, so only a short continue prompt is sent.
  const again = fake.calls.filter((c) => c.path.endsWith('/send')).at(-1).body.text;
  assert.match(again, /^Continue task T-HARN01/); assert.match(again, /read-only/); assert.doesNotMatch(again, /memory\/CONTEXT\.md \(your own notes\)/);
  await until(() => load(s.opts).runs.find((x) => x.id === h2.runId).status === 'finished');
});

test('startHarnessRun: an autonomous department runs sandboxed (workspace_write) with the repos\' shared folders, the network allowlist, the usable-read grants and the autonomy prompt', async () => {
  const t = scratch(); t.go();   // authority.default autonomous out of the box -> Charts (Thea's department) is autonomous
  try {
    mkdirSync(join(t.home, thea.dir), { recursive: true });
    mkdirSync(join(t.home, 'departments', thea.department, 'workspace'), { recursive: true });
    t.put('founder', 'task.created', { id: 'T-AUTON1', title: 'Ship the fix', outcome: 'x', doneCriteria: ['y'], department: thea.department, ownerId: 'thea-marsh', repos: ['charts-app'] });
    // The built-in network list has no raw port; the founder adds the deploy host's ssh port.
    t.put('founder', 'settings.updated', { key: 'autonomyNetwork', value: [...H.DEFAULT_AUTONOMY_NETWORK, 'deploy.example.com:22'] });
    clearInterval(fake.grow); fake.script = 'finish'; fake.calls.length = 0; fake.usage = 0; fake.cache = 0;
    let exit;
    const h = await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', taskId: 'T-AUTON1', onExit: (d) => (exit = d) });
    const create = fake.calls.find((c) => c.method === 'POST' && c.path === '/v0/agents').body;
    assert.ok(create.switchyard.writableRoots.includes(join(WORK_ROOT, 'charts-app')) && create.switchyard.writableRoots.includes(join(WORK_ROOT, '.cache')), 'the shared repo folder and the build cache are writable roots');
    assert.ok(!create.switchyard.writableRoots.some((r) => r.includes('T-AUTON1')), 'no copy per task');
    // The sandbox stays ON: the profile is workspace_write, not full_access, with the network allowlist and the usable
    // credential reads carried in the binding (the engine's protected paths and funds-key fence win over both).
    assert.equal(create.switchyard.network.egress, true, 'network on');
    assert.ok(create.switchyard.network.allowedHosts.includes('github.com') && create.switchyard.network.allowedHosts.includes('*.vercel.app'), 'deploy hosts proxied');
    assert.ok(create.switchyard.network.directTcpPorts.includes(22), 'ssh port allowed raw');
    assert.ok(create.switchyard.allowedReadPaths.includes(join(homedir(), '.ssh')), '~/.ssh is usable');
    assert.ok(!create.switchyard.allowedReadPaths.some((p) => /\.key$|keypair/.test(p)), 'no funds key granted');
    const send = fake.calls.find((c) => c.path.endsWith('/send')).body;
    assert.equal(send.mode.permissionMode, 'workspace_write', 'the autonomous profile keeps the sandbox on');
    assert.match(send.text, /AUTONOMOUS/); assert.match(send.text, /work\/charts-app \(branch switchyard\/T-AUTON1\)/); assert.match(send.text, /Hard lines still need the founder/);
    assert.match(send.text, /never a copy per task/); assert.doesNotMatch(send.text, /git clone/);
    assert.equal(load(t.opts).runs.find((x) => x.id === h.runId).permissionMode, 'workspace_write');
    await until(() => exit);
    // The founder steering that autonomous session (Review Room → Sessions, the dock) sends the run's own workspace_write mode,
    // which the door accepts; a Workbench send that asks for full access is always refused.
    const steer = (mode) => H.workbenchCall({ engine: fake.engine, loc: t.opts, method: 'POST', pathname: `/v0/agents/${h.sessionId}/send`, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ id: 'msteer', text: 'ship it behind the preview host', delivery: 'steer', mode })) });
    const ok = await steer({ ...send.mode }); ok.stream?.resume();
    assert.notEqual(ok.status, 403, 'The founder may type into an autonomous run the Switchyard started');
    await until(() => fake.frames.some((f) => f.event === 'run.finished' && f.data.payload.run.id === 'msteer'));   // the fake's run for it, so later tests start clean
    assert.equal((await steer({ ...send.mode, permissionMode: 'full_access' })).status, 403, 'a full-access Workbench send is refused');
  } finally { t.cleanup(); fake.usage = 0; fake.cache = 0; fake.script = 'finish'; }
});

test('workbenchCall: a Workbench send with full access is refused even when the ceiling is raised', async () => {
  const sid = H.harnessAgentId('harriet-stone', 'T-WB');
  const r = await H.workbenchCall({ engine: fake.engine, loc: s.opts, method: 'POST', pathname: `/v0/agents/${sid}/send`, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ id: 'mx', text: 'x', delivery: 'queue', mode: { providerId: 'claude', modelId: 'anthropic/sonnet-5-5', permissionMode: 'full_access' } })) });
  assert.equal(r.status, 403); assert.match(JSON.parse(r.body).error, /full access/);
});

test('no run or session is ever bound to the founder, whatever id the roster gives them', async () => {
  const t = scratch();
  try {
    // A company whose founder has another id, and a roster that (wrongly) lists agents under the reserved ids.
    const file = join(t.home, 'org', 'roster.json');
    const roster = JSON.parse(readFileSync(file, 'utf8'));
    roster.ceo.id = 'maya';
    for (const a of roster.agents) if (a.reportsTo === 'founder') a.reportsTo = 'maya';
    for (const d of roster.departments) if (d.executive === 'founder') d.executive = 'maya';
    const like = roster.agents.find((a) => a.id === 'thea-marsh');
    for (const id of ['maya', 'founder', 'system']) roster.agents.push({ ...like, id, name: `Agent ${id}` });
    writeFileSync(file, JSON.stringify(roster, null, 1));
    const { append } = await import('../core/store.mjs');
    append({ actor: 'maya', type: 'autonomy.resumed', data: { note: 'test: resumed' } }, t.opts);
    const snap = t.snap();
    assert.equal(snap.founderId, 'maya');
    mkdirSync(join(t.home, like.dir), { recursive: true });
    fake.calls.length = 0;
    for (const id of ['maya', 'founder', 'system']) {
      assert.equal(isReservedRunId(snap, id), true);
      assert.throws(() => checkCanStart(snap, id), /no run starts as/);
      assert.throws(() => startRun({ ...t.opts, agentId: id, spawn: () => { throw new Error('spawned'); } }), /no run starts as/);
      await assert.rejects(H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: id }), /no run starts as/);
    }
    assert.equal(fake.calls.length, 0, 'the engine is never asked');
    assert.equal(t.snap().runs.length, 0, 'and nothing is put on the record as a run');
    assert.equal(isReservedRunId(snap, 'thea-marsh'), false);
    // An agent's run is bound to the agent's own id.
    clearInterval(fake.grow); fake.script = 'finish'; fake.usage = 0; fake.cache = 0;
    let exit = null;
    await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', onExit: (d) => (exit = d) });
    await until(() => exit, 8000);
    const bound = fake.calls.filter((c) => c.method === 'POST' && c.path === '/v0/agents').map((c) => c.body.switchyard.agentId);
    assert.deepEqual(bound, ['thea-marsh']);
  } finally { t.cleanup(); fake.script = 'finish'; }
});

test('startHarnessRun: the token cap aborts the run with expectedRunId and says so on the record', async () => {
  const t = scratch(); t.go();
  try {
    mkdirSync(join(t.home, thea.dir), { recursive: true });
    t.put('founder', 'settings.updated', { key: 'runTokenCap', value: 1_000_000 });
    clearInterval(fake.grow); fake.script = 'slow'; fake.calls.length = 0; fake.usage = 0; fake.cache = 0;
    let exit = null;
    const h = await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', pollMs: 25, onExit: (d) => (exit = d) });
    await assert.rejects(H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh' }), /already has a live run/);
    await until(() => exit, 8000);
    const abort = fake.calls.find((c) => c.path.endsWith('/abort'));
    assert.ok(abort, 'aborted'); assert.equal(abort.body.expectedRunId, fake.calls.find((c) => c.path.endsWith('/send')).body.id, 'the abort names the run it stops');
    const r = t.snap().runs.find((x) => x.id === h.runId);
    assert.equal(r.exitCode, 130); assert.match(r.summary, /token cap/); assert.match(r.cap, /token cap: .* of 1,000,000 tokens/);
    assert.ok(r.tokens >= 1_000_000);
    assert.ok(readRunLog({ ...t.opts, runId: h.runId }).lines.some((l) => /stopping: token cap/.test(l)));
  } finally { t.cleanup(); fake.script = 'finish'; }
});

test('startHarnessRun: the cap is checked on the usage event itself, not one poll later', async () => {
  const t = scratch(); t.go();
  try {
    mkdirSync(join(t.home, thea.dir), { recursive: true });
    t.put('founder', 'settings.updated', { key: 'runTokenCap', value: 1_000_000 });
    clearInterval(fake.grow); fake.script = 'jump'; fake.usage = 0; fake.calls.length = 0; fake.cache = 0;
    let exit = null;
    // The fallback poll is a minute away: only the usage event can stop this run in time.
    const h = await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', pollMs: 60_000, onExit: (d) => (exit = d) });
    const t0 = Date.now();
    await until(() => exit, 3000);
    assert.ok(Date.now() - t0 < 3000, 'stopped well inside the poll interval');
    const r = t.snap().runs.find((x) => x.id === h.runId);
    assert.equal(r.exitCode, 130); assert.match(r.cap, /token cap: 2,000,000 of 1,000,000 tokens/);
  } finally { t.cleanup(); fake.script = 'finish'; fake.usage = 0; }
});

test('startHarnessRun: the time cap and Stop abort too; an engine that refuses the start is on the record', async () => {
  const t = scratch(); t.go();
  try {
    mkdirSync(join(t.home, thea.dir), { recursive: true });
    clearInterval(fake.grow); fake.script = 'slow'; fake.usage = 0; fake.cache = 0;
    let clock = Date.now(); let exit = null;
    t.put('founder', 'settings.updated', { key: 'runTokenCap', value: 10_000_000_000 });
    t.put('founder', 'settings.updated', { key: 'runMinutes', value: 45 });   // the time cap is off by default; this test sets it
    const h = await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', pollMs: 25, now: () => clock, onExit: (d) => (exit = d) });
    await sleep(100); clock += 46 * 60_000;
    await until(() => exit, 8000);
    assert.match(t.snap().runs.find((x) => x.id === h.runId).summary, /time cap: 45 min/);
    exit = null; fake.usage = 0; clock = Date.now();
    const h2 = await H.startHarnessRun({ ...t.opts, engine: fake.engine, agentId: 'thea-marsh', pollMs: 25, onExit: (d) => (exit = d) });
    await until(() => fake.run);
    await sleep(80);
    h2.stop();
    await until(() => exit, 8000);
    const r2 = t.snap().runs.find((x) => x.id === h2.runId);
    assert.equal(r2.exitCode, 130); assert.match(r2.summary, /stopped from the switchyard/i);
    // An engine that is not there: the attempt is recorded with the reason, like a missing claude CLI.
    const gone = { api: H.engineClient(join(t.home, 'nothing-here')) };
    await assert.rejects(H.startHarnessRun({ ...t.opts, engine: gone, agentId: 'thea-marsh' }), /not reachable|no token/);
    const r3 = t.snap().runs.at(-1);
    assert.deepEqual([r3.status, r3.exitCode, r3.runtime], ['finished', -1, 'harness']); assert.match(r3.summary, /engine/);
  } finally { t.cleanup(); fake.script = 'finish'; }
});

test('supervise: starts the engine, restarts it with backoff when it stops answering', async () => {
  const states = []; let up = false, starts = 0, failNext = 1;
  const engine = { healthy: async () => up, start: async () => { starts++; if (failNext-- > 0) throw new Error('boom'); up = true; return { attached: false }; } };
  const sup = H.supervise(engine, { onState: (x) => states.push(x.state), intervalMs: 30, backoff: [20, 40] });
  await until(() => states.includes('ready'));
  assert.deepEqual(states.slice(0, 4), ['starting', 'down', 'starting', 'ready']);
  up = false; await until(() => starts === 3);
  sup.stop();
  assert.ok(!existsSync(join(homedir(), '.happy', 'verity-switchyard')), 'nothing written near a Happy install');
});

test('model rule: never Fable, coding on Opus 5.5 only, Sonnet 5.5 for non-coding, both subscriptions pooled', () => {
  const ids = ['anthropic/opus-5-5', 'anthropic/opus-5', 'anthropic/sonnet-5-5', 'anthropic/haiku-5-5', 'anthropic/fable-5-1', 'anthropic/fable-5'];
  const cfg = { providers: { claude: { models: ids.map((id) => ({ id, enabled: true })) }, codex: { models: [{ id: 'codex-cli/gpt-6-sol', enabled: true }] } } };
  assert.equal(H.pickModel(cfg, 'claude', null, { coding: true }).modelId, 'anthropic/opus-5-5');
  assert.equal(H.pickModel(cfg, 'claude', 'sonnet', { coding: true }).modelId, 'anthropic/opus-5-5', 'a Sonnet setting never reaches code');
  assert.equal(H.pickModel(cfg, 'codex', null, { coding: true }).modelId, 'anthropic/opus-5-5', 'coding leaves Codex for Claude Opus');
  assert.equal(H.pickModel(cfg, 'claude', null).modelId, 'anthropic/sonnet-5-5');
  assert.equal(H.pickModel(cfg, 'claude', 'opus').modelId, 'anthropic/opus-5-5');
  for (const w of ['fable', 'anthropic/fable-5-1', 'claude-fable-5-2']) {
    assert.throws(() => H.pickModel(cfg, 'claude', w), /Fable/);
    assert.throws(() => H.pickModel(cfg, 'codex', w), /Fable/);
  }
  assert.throws(() => H.pickModel(cfg, 'claude', 'haiku'), /not allowed/);
  assert.throws(() => H.pickModel(cfg, 'claude', 'anthropic/opus-5'), /not allowed/);
  const noOpus = { providers: { claude: { models: [{ id: 'anthropic/sonnet-5-5', enabled: true }, { id: 'anthropic/fable-5-1', enabled: true }] } } };
  assert.throws(() => H.pickModel(noOpus, 'claude', null, { coding: true }), /Opus 5.5 is not available/, 'never falls back to Sonnet or Fable for code');
  const onlyFable = { providers: { claude: { models: [{ id: 'anthropic/fable-5-1', enabled: true }] } } };
  assert.throws(() => H.pickModel(onlyFable, 'claude', null), /no allowed Claude model/);
  const pooled = { providers: { ...cfg.providers, claude_pool: { models: [{ id: 'anthropic/opus-5-5', enabled: true }, { id: 'anthropic/sonnet-5-5', enabled: true }] } } };
  assert.equal(H.pickModel(pooled, 'claude', null, { coding: true }).providerId, 'claude_pool', 'runs go to the two-subscription pool');
  // What counts as coding
  const code = { id: 'charts' }, words = { id: 'outreach', code: false };
  assert.equal(P.isCodingRun({ department: code, task: { id: 'T' }, access: 'workspace_write' }), true);
  assert.equal(P.isCodingRun({ department: code, task: null, access: 'read_only' }), false, 'inbox triage is not coding');
  assert.equal(P.isCodingRun({ department: code, review: { id: 'D' }, access: 'read_only' }), true, 'a code review is coding');
  assert.equal(P.isCodingRun({ department: words, task: { id: 'T' }, access: 'workspace_write' }), false, 'a department the roster marks code: false');
  assert.equal(P.isCodingRun({ department: words, task: { id: 'T', repos: ['launch-plan'] }, access: 'workspace_write' }), true, 'a task naming a repo is coding in any department');
  assert.equal(P.isCodingRun({ task: { id: 'T' }, access: 'workspace_write' }), true, 'no department named: counts as code');
  // Settings refuse Fable and anything outside Opus 5.5 / Sonnet 5.5
  assert.match(P.modelSettingProblem('claude-fable-5-2'), /Fable/);
  assert.match(P.modelSettingProblem('haiku'), /not allowed/);
  assert.equal(P.modelSettingProblem('opus'), null); assert.equal(P.modelSettingProblem('anthropic/sonnet-5-5'), null);
  // Engine config: both accounts, the pool, and model allowlists (Fable can't be picked even in the Workbench)
  const toml = H.machineConfig({ codexBin: null, accounts: [{ id: 'claude', name: 'Claude (main)', configDir: null }, { id: 'claude_two', name: 'Claude 2', configDir: '/x/Claude 2/claude-config' }] });
  assert.match(toml, /\[providers\.claude\]\ntype = "claude"/);
  assert.match(toml, /\[providers\.claude_two\][^[]*config_dir = "\/x\/Claude 2\/claude-config"/);
  assert.match(toml, /\[providers\.claude_pool\]\ntype = "smart"[^[]*providers = \["claude", "claude_two"\]/);
  assert.doesNotMatch(toml, /anthropic\/fable/);
  assert.equal((toml.match(/include_models = \["anthropic\/opus-5-5", "anthropic\/sonnet-5-5"\]/g) ?? []).length, 3);
  assert.equal((toml.match(/include_subagent_models = \["anthropic\/opus-5-5"\]/g) ?? []).length, 3);
  // Plan pause: the pool keeps running while either subscription has room
  const u = (a, b) => ({ providers: [{ providerId: 'claude', usage: { windows: { fiveHour: { usedPercent: a } } } }, { providerId: 'claude_two', usage: { windows: { fiveHour: { usedPercent: b } } } }] });
  const two = process.env.SWITCHYARD_CLAUDE_2_DIR; process.env.SWITCHYARD_CLAUDE_2_DIR = mkdtempSync(join(tmpdir(), 'c2-'));
  try {
    assert.equal(H.planPaused(u(95, 20), 'claude'), null);
    assert.match(H.planPaused(u(95, 90), 'claude'), /both Claude subscriptions/);
  } finally { if (two === undefined) delete process.env.SWITCHYARD_CLAUDE_2_DIR; else process.env.SWITCHYARD_CLAUDE_2_DIR = two; }
});

test('read-fence paths are written the way the engine accepts them on every platform', async () => {
  const { fencePath, machineConfig } = await import('../core/harness.mjs');
  assert.equal(fencePath('C:\\Users\\sam\\Documents\\code/**/*.key', 'C:\\Users\\sam'), '~/Documents/code/**/*.key');
  assert.equal(fencePath('/Users/sam/code/**/.env*', '/Users/sam'), '~/code/**/.env*');
  assert.equal(fencePath('/srv/code/**/*.key', '/home/sam'), '/srv/code/**/*.key');
  assert.equal(fencePath('D:\\code\\**\\*.key', 'C:\\Users\\sam'), null);
  assert.equal(fencePath('~/.ssh', 'C:\\Users\\sam'), '~/.ssh');
  const toml = machineConfig({ codexBin: 'codex', readFence: ['C:\\x\\y', '~/.ssh', '/a/b'] });
  const line = toml.split('\n').find((l) => l.startsWith('protected_read_paths'));
  for (const m of line.matchAll(/"([^"]+)"/g)) assert.match(m[1], /^(?:\/|~\/)[^\\]+$/);
  const pp = toml.split('\n').find((l) => l.startsWith('protected_paths'));
  assert.ok(!pp.includes('\\'));
});
