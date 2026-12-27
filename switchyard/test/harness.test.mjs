// Exercise the local runtime against temporary company records and a loopback model.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scratch } from './helpers.mjs';
import { CODE_ROOT, readRunLog, workPrompt } from '../core/runtime.mjs';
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
    assert.throws(() => t.put('founder', 'settings.updated', { key: 'hardLines.funds', value: false }), /nothing to switch/, 'review categories always go to the founder');
    assert.throws(() => t.put('harriet-stone', 'autonomy.paused', {}), /only the founder/);
    t.put('founder', 'settings.updated', { key: 'authority.charts', value: 'supervised' });
    const sa = t.snap().settings;
    assert.equal(sa.authority.charts, 'supervised');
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
  // Plan pause: the pool keeps running while either subscription has room
  const u = (a, b) => ({ providers: [{ providerId: 'claude', usage: { windows: { fiveHour: { usedPercent: a } } } }, { providerId: 'claude_two', usage: { windows: { fiveHour: { usedPercent: b } } } }] });
  const two = process.env.SWITCHYARD_CLAUDE_2_DIR; process.env.SWITCHYARD_CLAUDE_2_DIR = mkdtempSync(join(tmpdir(), 'c2-'));
  try {
    assert.equal(H.planPaused(u(95, 20), 'claude'), null);
    assert.match(H.planPaused(u(95, 90), 'claude'), /both Claude subscriptions/);
  } finally { if (two === undefined) delete process.env.SWITCHYARD_CLAUDE_2_DIR; else process.env.SWITCHYARD_CLAUDE_2_DIR = two; }
});


import { companyTool, serveCompany } from '../core/agent/company.mjs';

const op=(name,args,id='op')=>({type:'function',id,function:{name,arguments:JSON.stringify(args)}});
async function runtime(t, replies, settings={}) {
  const company=scratch();
  t.after(()=>company.cleanup());
  company.go();
  const role=join(company.home,harriet.dir);
  mkdirSync(role,{recursive:true});
  for (const [key,value] of Object.entries({'authority.default':'supervised',provider:'local',codingProvider:'local',...settings}))
    company.put('founder','settings.updated',{key,value});
  const requests=[];
  const server=http.createServer(async(req,res)=>{
    let body=''; for await(const b of req) body+=b;
    requests.push(JSON.parse(body));
    const answer=replies.shift();
    if (!answer) return;
    const message=typeof answer==='string'?{content:answer}:{tool_calls:answer};
    res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:7000,completion_tokens:20}}));
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>{server.close();server.closeAllConnections();});
  const engine={sources:{local:{id:'local',kind:'key',models:['fixture-coder'],apiKey:'test-secret',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'}}};
  const start=(params={})=>H.startHarnessRun({...company.opts,agentId:harriet.id,engine,...params});
  return {company,role,requests,start};
}

test('local coding session edits a real file, waits for a decision, accepts steering, and resumes', {timeout:10000}, async t=>{
  const {company,role,requests,start}=await runtime(t,[
    [op('read_file',{path:'hello.js'}),op('switchyard',{args:['help']},'help')],
    [op('ask_founder',{question:'Which greeting?'})],
    [op('edit_file',{path:'hello.js',before:'hello',after:'welcome'})],
    'Updated hello.js.', 'The greeting is welcome.',
  ]);
  writeFileSync(join(role,'hello.js'),'export const greeting = "hello";');
  const h=start({access:'workspace_write',prompt:'Change the greeting'});
  t.after(()=>h.stop());
  assert.throws(()=>start(),/live run/);
  await until(()=>h.question());
  assert.equal(h.question().title,'Which greeting?');
  assert.equal(h.answer('stale','no'),false);
  assert.equal(h.steer('Keep it lowercase.'),true);
  assert.equal(h.answer(h.question().id,'welcome'),true);
  assert.equal(h.question(),null);
  const result=await h.done;
  assert.equal(result.exitCode,0,result.summary);
  assert.equal(readFileSync(join(role,'hello.js'),'utf8'),'export const greeting = "welcome";');
  assert.equal(result.tokens,28080);
  assert.equal(requests[0].model,'fixture-coder');
  assert.match(requests[1].messages.at(-1).content,/switchyard/i);
  assert.ok(requests[2].messages.some(m=>m.content==='Keep it lowercase.'));
  const record=company.snap();
  assert.equal(record.byId.runs.get(h.runId).status,'finished');
  assert.equal(record.events.filter(e=>e.type==='harness.approval').length,1);
  const log=readRunLog({...company.opts,runId:h.runId});
  assert.equal(log.sessionId,h.sessionId);
  assert.equal(log.result.turns,4);
  assert.ok(log.lines.some(l=>l.startsWith('→ edit_file')));
  const edit=log.lines.find(l=>l.startsWith('← result {"type":"edit"'));
  assert.equal(JSON.parse(edit.slice('← result '.length)).after,'welcome');
  assert.deepEqual(log.userNotes,['Change the greeting','Keep it lowercase.','welcome']);
  assert.doesNotMatch(readFileSync(log.path,'utf8'),/test-secret/);
  assert.throws(()=>start({sessionId:'invented'}),/Session/);
  assert.throws(()=>start({sessionId:h.sessionId,agentId:thea.id}),/Session/);
  const next=start({sessionId:h.sessionId,prompt:'What did you change?'});
  assert.equal((await next.done).exitCode,0);
  assert.ok(requests.at(-1).messages.some(m=>m.role==='assistant'&&m.content===result.summary));
  assert.ok(!requests.at(-1).tools.some(tool=>tool.function.name==='edit_file'));
});

// Prior transcripts contain tool output and other text that must never be replayed.
function longSession(company,provider) {
  const sessionId='long-session', dir=join(company.stateDir,'runs');
  mkdirSync(dir,{recursive:true});
  let n=0;
  function prior(notes,summary,extra={},exitCode=0) {
    const id='R-'+String(++n).padStart(6,'0');
    company.put('system','run.started',{id,agentId:harriet.id,provider,runtime:'harness',sessionId,...extra});
    const log=[{type:'harness_session',sessionId:extra.sessionId??sessionId},
      {type:'switchyard_line',text:'← result private-tool-output'},
      ...notes.map(userNote=>({type:'switchyard_line',text:'You · '+userNote,userNote}))];
    writeFileSync(join(dir,id+'.jsonl'),log.map(x=>JSON.stringify(x)).join('\n')+'\n');
    company.put('system','run.finished',{id,exitCode,summary});
    return id;
  }
  prior(['Opening brief: keep the original blue sails.'],'Ready.');
  for (let i=0;i<32;i++) {
    const notes=['status '.repeat(1000)];
    if (i===0) notes.push('For the kestrel adapter use port 8437.');
    prior(notes,'Recorded update '+i);
  }
  const runId=prior(['Recent request: double check the rigging.','private-approval'],'Rigging checked.');
  company.put('founder','harness.approval',{runId,sessionId,question:'Allow once?',answer:'private-approval'});
  prior(['private-failed'],'private-error',{},1);
  prior(['private-agent'],'private-agent',{agentId:thea.id});
  prior(['private-source'],'private-source',{provider:'another'});
  prior(['private-session'],'private-session',{sessionId:'other'});
  return sessionId;
}

test('a resumed company session keeps the opening brief, relevant decisions and recent turns under compaction', {timeout:10000}, async t=>{
  const {company,requests,start}=await runtime(t,[[op('recall_context',{query:'private-'})],'Done.']);
  const sessionId=longSession(company,'local');
  const prompt='Check the kestrel adapter port.';
  const h=start({sessionId,prompt});
  const result=await h.done;
  assert.equal(result.exitCode,0,result.summary);
  assert.equal(requests.length,2);
  const {messages,tools}=requests[0];
  const sent=messages.map(m=>m.content).join('\n');
  assert.match(sent,/original blue sails/);
  assert.match(sent,/8437/);
  assert.match(sent,/Rigging checked/);
  assert.match(messages.at(-1).content,/Check the kestrel adapter port/);
  assert.doesNotMatch(sent,/private-(?:tool|failed|error|agent|source|session|approval)/);
  assert.deepEqual(JSON.parse(requests[1].messages.at(-1).content).matches,[]);
  assert.ok(!tools.some(tool=>tool.function.name==='edit_file'));
  const log=readRunLog({...company.opts,runId:h.runId});
  assert.ok(log.lines.some(l=>/^Context compacted · \d+ messages · ~\d+ → ~\d+ tokens/.test(l)));
  assert.deepEqual(log.userNotes,[prompt]);
  assert.equal(result.tokens,14040);
});

for (const kind of ['agent','builtin']) test(kind+' company steering preserves prior decisions across fresh CLI or ACP processes',
  {timeout:10000,skip:kind==='builtin' && process.platform==='win32'},async t=>{
    const provider=kind==='agent'?'local':'codex';
    const {company,start}=await runtime(t,[],{provider});
    const sessionId=longSession(company,provider);
    const program=join(company.home,'scripted-agent.cjs');
    writeFileSync(program,[
      '#!/usr/bin/env node',
      "const fs=require('node:fs'), file=__dirname+'/prompts.jsonl';",
      "const send=x=>console.log(JSON.stringify({jsonrpc:'2.0',...x}));",
      "function reply(prompt){",
      "  fs.appendFileSync(file,JSON.stringify(prompt)+'\\n');",
      "  return 'reply '+fs.readFileSync(file,'utf8').trim().split('\\n').length+'\\n';",
      "}",
      ...(kind==='agent'?[
        "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
        "  const {id,method,params}=JSON.parse(line),sessionId='test';",
        "  if(method==='initialize')return send({id,result:{protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true}}}});",
        "  if(method==='session/new')return send({id,result:{sessionId}});",
        "  if(method==='session/prompt'){",
        "    const text=reply(params.prompt[0].text);",
        "    send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});",
        "    send({id,result:{stopReason:'end_turn'}});",
        "  }",
        "});",
      ]:[
        "send({type:'item.completed',item:{type:'agent_message',text:reply(fs.readFileSync(0,'utf8'))}});",
        "send({type:'turn.completed'});",
      ]),
    ].join('\n'),{mode:0o700});
    const source=kind==='agent'?{kind,command:process.execPath,args:[program]}:{kind,command:program};
    const h=start({sessionId,engine:{sources:{[provider]:source}},prompt:'Review our plan.',onLine(line){
      if (line==='reply 1') h.steer('Keep the crew on deck.');
      if (line==='reply 2') h.steer('Verify the kestrel adapter port.');
    }});
    t.after(()=>h.stop());
    const result=await h.done;
    assert.equal(result.exitCode,0,result.summary);
    const sent=readFileSync(join(company.home,'prompts.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
    assert.equal(sent.length,3);
    for(const prompt of sent) {
      assert.match(prompt,/original blue sails/);
      assert.match(prompt,/Review our plan/);
      assert.match(prompt,/Rigging checked/);
      assert.doesNotMatch(prompt,/private-(?:tool|failed|error|agent|source|session|approval)/);
    }
    assert.match(sent[2],/8437/);
    assert.match(sent[2],/reply 1[\s\S]+Keep the crew on deck[\s\S]+reply 2[\s\S]+Verify the kestrel adapter port/);
    const log=readRunLog({...company.opts,runId:h.runId});
    assert.equal(log.lines.filter(line=>line.startsWith('Context compacted')).length,3);
  });

test('Stop immediately cancels both pending questions and blocked network reads', {timeout:7000}, async t=>{
  const {company,start,requests}=await runtime(t,[[op('ask_founder',{question:'Continue?'})]]);
  const h=start(); await until(()=>h.question());
  const q=h.question().id;
  assert.equal(h.stop('Paused'),true);
  assert.equal(h.stop(),false);
  assert.equal(h.answer(q,'yes'),false);
  assert.equal((await h.done).exitCode,130);
  assert.equal(company.snap().byId.runs.get(h.runId).stopped,'Paused');
  const blocked=start(); await until(()=>requests.length===2); blocked.stop();
  assert.equal((await blocked.done).exitCode,130);
  assert.equal(company.snap().runs.some(r=>r.live),false);
  assert.equal(company.snap().events.filter(e=>e.type==='run.finished').length,2);
});

test('token cap blocks the pending tool and unavailable sources leave a useful failure',async t=>{
  const {company,start,requests}=await runtime(t,[[op('roots',{})],[op('ask_founder',{question:'continue?'})]],{runTokenCap:10000});
  const h=start(), end=await h.done;
  assert.match(end.cap,/token cap/); assert.equal(end.exitCode,130);
  assert.equal(requests.length,2);
  const missing=await start({engine:{sources:{}}}).done;
  assert.equal(missing.exitCode,1); assert.match(missing.summary,/Models/);
  assert.equal(company.snap().byId.runs.get(missing.id).exitCode,1);
  assert.throws(()=>start({agentId:'founder'}),/founder/);
  assert.throws(()=>start({runId:'../invalid'}),/Invalid requested/);
  company.put('founder','autonomy.paused',{note:'Stop now'});
  assert.throws(()=>start(),/stopped|paused/i);
});

test('private MCP endpoint binds operations to one role and expires with its run', async t=>{
  const {company}=await runtime(t,[]);
  const ac=new AbortController();
  t.after(()=>ac.abort());
  const {signal}=ac, c=companyTool(company.opts,harriet.id,signal);
  await assert.rejects(c.call({args:['--as','founder','help']}),/Invalid/);
  assert.throws(()=>companyTool(company.opts,'founder',signal),/identity/);
  const m=await serveCompany(c,{signal,ask:()=>Promise.resolve('ok')});
  const call=(id,method,params,token=m.token)=>fetch(m.url,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({id,method,jsonrpc:'2.0',params})});
  assert.equal((await call(1,'tools/list',{},'wrong')).status,403);
  const list=await (await call(2,'tools/list')).json();
  assert.deepEqual(list.result.tools.map(t=>t.name),['switchyard','ask_founder']);
  const result=await (await call(3,'tools/call',{name:'switchyard',arguments:{args:['help']}})).json();
  assert.match(result.result.content[0].text,/switchyard/i);
  ac.abort();
  await assert.rejects(call(4,'tools/list'));
});

test('an external ACP session can invoke its own role-bound company tools and seek approval', {timeout:10000}, async t=>{
  const {company,start}=await runtime(t,[]);
  const program=join(company.home,'example-agent.cjs');
  writeFileSync(program, [
    "let endpoint;",
    "const send=x=>console.log(JSON.stringify({jsonrpc:'2.0',...x}));",
    "const sessionId='external-1';",
    "require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{",
    "  const {method,id,params,result}=JSON.parse(line);",
    "  if(method==='initialize')return send({id,result:{protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true}}}});",
    "  if(method==='session/new'){ endpoint=params.mcpServers[0]; return send({id,result:{sessionId}}); }",
    "  if(method==='session/prompt'){",
    "    const res=await fetch(endpoint.url,{method:'POST',headers:{authorization:endpoint.headers[0].value},body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'switchyard',arguments:{args:['help']}}})});",
    "    if(!(await res.json()).result.content[0].text.includes('switchyard'))throw Error('No role tools');",
    "    global.turn=id;",
    "    return send({id:'approval',method:'session/request_permission',params:{sessionId,toolCall:{toolCallId:'write',title:'Update a file?'},options:[{optionId:'yes',kind:'allow_once'},{optionId:'no',kind:'reject_once'}]}});",
    "  }",
    "  if(id==='approval'){",
    "    send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Decision: '+result.outcome.optionId}}}});",
    "    send({id:global.turn,result:{stopReason:'end_turn',usage:{inputTokens:25,outputTokens:4}}});",
    "  }",
    "});",
  ].join('\n'));
  const h=start({access:'workspace_write',engine:{sources:{local:{kind:'agent',command:process.execPath,args:[program]}}}});
  t.after(()=>h.stop());
  await until(()=>h.question());
  const q=h.question();
  assert.equal(h.answer(q.id,'allow_always'),false);
  assert.equal(h.answer(q.id,'no'),true);
  const result=await h.done;
  assert.equal(result.exitCode,0);
  assert.equal(result.summary,'Decision: no');
  assert.equal(result.tokens,29);
});
