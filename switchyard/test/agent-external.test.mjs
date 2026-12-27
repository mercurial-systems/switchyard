import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codingDefault, discover, inspectAgent, runExternal } from '../core/agent/external.mjs';

// Exercise actual pipes and subprocess lifetime. No installed agent, account,
// network connection, shared engine, or company directory is involved.
const agent = String.raw`
const { appendFileSync } = require('node:fs');
const mode = process.argv[2];
const sessionId = 'scripted';
const send = message => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...message})+'\n');
const update = (update, sid = sessionId) => send({method:'session/update',params:{sessionId:sid,update}});
const text = (text, sid) => update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}},sid);
const option = value => ({id:'model_picker',category:'model',name:'Model',type:'select',currentValue:value,
  options:[{name:'One',value:'one'},{group:'Other',options:[{name:'Two',value:'two'}]}]});
const effort = value => ({id:'reasoning_effort',category:'thought_level',name:'Effort',type:'select',
  currentValue:value,options:[{name:'Low',value:'low'},{name:'High',value:'high'}]});
function config(model='one', value='low') {
  const select=effort(value);
  const options=[option(model)];
  if (mode==='effort-switch' && model==='one') return options;
  if (mode==='effort-switch') select.options=[{group:'Levels',options:select.options}];
  if (mode==='effort-stale' && model==='two') select.options=[{name:'High',value:'low'}];
  if (mode==='effort-wrong-id') select.id='custom';
  if (mode==='effort-no-category') { select.id='thinking_level'; delete select.category; }
  if (mode==='effort-category') select.category='reasoning_effort';
  if (mode==='effort-wrong-category') select.category='mode';
  if (mode==='effort-wrong-type') select.type='text';
  if (mode==='effort-already') select.currentValue='high';
  if (mode==='effort-ambiguous') options.push(effort('low'));
  return [...options,select];
}
let turn;
const done = () => send({id:turn,result:{stopReason:'end_turn',usage:{inputTokens:12,outputTokens:4}}});
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {method,params,id,result,error} = JSON.parse(line);
  appendFileSync('received',line+'\n');
  const reply = result => send({id,result});
  if (method === 'initialize') {
    if (mode === 'broken') return console.log('broken secret=do-not-expose');
    if (mode === 'exit') return process.exit(1);
    if (mode === 'oversize') return process.stdout.write('x'.repeat(5*1024*1024));
    reply({protocolVersion:mode==='v2'?2:1,agentCapabilities:{promptCapabilities:{image:mode==='vision'},mcpCapabilities:{http:mode!=='stdio'}}});
  } else if (method === 'session/new') {
    if (mode === 'login') return send({id,error:{code:-32000,message:'secret=do-not-expose'}});
    if (mode === 'legacy') return reply({sessionId,models:{availableModels:[{modelId:'two'}],currentModelId:'initial'}});
    if (mode.startsWith('effort')) return reply({sessionId,configOptions:config()});
    reply({sessionId,configOptions:[option('one')]});
  } else if (method === 'session/set_config_option') {
    if (mode.startsWith('effort')) {
      if (params.configId==='model_picker') return reply({configOptions:config(params.value)});
      if (mode==='effort-reject') return send({id,error:{code:-32602,message:'secret=do-not-expose'}});
      if (mode==='effort-ignore') return reply({configOptions:config()});
      if (mode==='effort-empty') return reply({});
      return reply({configOptions:config(['effort-switch','effort-changed'].includes(mode)?'two':'one',params.value)});
    }
    reply({configOptions:[option(mode==='ignore'?'one':params.value)]});
  } else if (method === 'session/set_model') {
    reply({});
  } else if (method === 'session/prompt') {
    turn=id;
    if (mode.startsWith('prompt-')) {
      if (mode==='prompt-streamed-auth') text('Error (auth_failed): secret=do-not-expose');
      if (mode==='prompt-tool-auth') update({sessionUpdate:'tool_call',toolCallId:'w',kind:'edit',title:'Write',status:'completed'});
      const reason={'prompt-auth':'Your authentication token is invalid. Please sign in again. do-not-expose','prompt-tool-auth':'invalid x-api-key',
        'prompt-plan':'subscription required. sign in do-not-expose','prompt-access':'not eligible do-not-expose',
        'prompt-credits':'Add credits to continue, or switch to a free model do-not-expose','prompt-limit':'429 rate limit do-not-expose'}[mode]??'Internal do-not-expose';
      return send({id,error:{code:-32603,message:reason}});
    }
    if (mode === 'report-limit') return reply({stopReason:'max_tokens'});
    if (mode === 'refusal') return reply({stopReason:'refusal'});
    if (mode === 'permission' || mode === 'cancel' || mode === 'execute') {
      update({sessionUpdate:'tool_call',toolCallId:'tool1',kind:mode==='execute'?'execute':'edit',title:'Update hello.txt',status:'pending'});
      return send({method:'session/request_permission',id:turn,params:{sessionId,toolCall:{toolCallId:'tool1'},
        options:[{optionId:'always',kind:'allow_always',name:'Allow all'},{optionId:'no',kind:'reject_once',name:'No'},{optionId:'yes',kind:'allow_once',name:'Yes'}]}});
    }
    if (mode === 'unsupported') return send({method:'terminal/create',id:9,params:{sessionId,command:'random'}});
    if (mode === 'environment') {
      text(JSON.stringify({leak:process.env.ACP_SECRET,other:process.env.OPENAI_API_KEY,home:process.env.HOME}));
      return done();
    }
    text('wrong session','elsewhere');
    update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'ignored'}});
    text('hello ');
    const bytes = Buffer.from(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{sessionId,
      update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'🌐'}}}})+'\n');
    const split = bytes.indexOf('🌐')+1;
    process.stdout.write(bytes.subarray(0,split));
    setImmediate(() => { process.stdout.write(bytes.subarray(split)); done(); });
  } else if (method === 'session/cancel') {
    if (mode === 'cancel') return;
  } else if (result || error) {
    if (mode === 'cancel') return;
    if (result) {
      text(result.outcome.optionId || result.outcome.outcome);
      update({sessionUpdate:'tool_call_update',toolCallId:'tool1',status:'completed'});
    } else text(String(error.code));
    done();
  }
});
if (mode === 'cancel') {
  process.on('SIGTERM',()=>{});
  setInterval(()=>{},1000);
}
`;

const bridge = { url: 'http://127.0.0.1:12345/secret/mcp', token: 'private-token-never-logged' };
function fixture(t, mode = 'stream') {
  const cwd = mkdtempSync(join(tmpdir(), 'acp-agent-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const requests = () => readFileSync(join(cwd, 'received'), 'utf8').trim().split('\n').map(row => JSON.parse(row));
  const file = join(cwd,'agent.cjs');
  writeFileSync(file,agent);
  const opts = { command: process.execPath, args: [file,mode], cwd, prompt: 'hello' };
  return { requests, opts };
}

test('Swarm ACP permits file edits but declines execution permission',async t=>{
  for(const mode of ['permission','execute']) {
    const {opts}=fixture(t,mode);
    const result=await runExternal({...opts,access:'full_access',codeFullAccess:true,codeSession:true,swarmRole:'worker',ask:async()=>assert.fail()});
    assert.equal(result.text,mode==='permission'?'yes':'cancelled');
  }
});

test('ACP discovery flattens grouped model options without a prompt or any bridge', async t => {
  const { opts, requests } = fixture(t);
  assert.deepEqual(await discover({ ...opts, switchyardMcp: bridge }), ['one','two']);
  assert.deepEqual(requests().map(r => r.method), ['initialize','session/new']);
  assert.deepEqual(requests()[1].params, { cwd:opts.cwd, mcpServers:[] });
});

test('ACP selects the advertised model, streams only assistant text for this session and reports usage', async t => {
  const { opts, requests } = fixture(t);
  const chunks = [];
  const result = await runExternal({ ...opts, switchyardMcp: bridge, model:'two', onText: t => chunks.push(t) });
  assert.deepEqual(result, { text: 'hello 🌐', sessionId:'scripted', usage:{input:12,output:4} });
  assert.deepEqual(chunks, ['hello ','🌐']);
  const sent = requests();
  assert.deepEqual(sent.map(r => r.method), ['initialize','session/new','session/set_config_option','session/prompt']);
  assert.deepEqual(sent[1].params.mcpServers, [{name:'switchyard',type:'http',url:bridge.url,headers:[{name:'Authorization',value:'Bearer '+bridge.token}]}]);
  assert.deepEqual(sent[2].params, {sessionId:'scripted',configId:'model_picker',value:'two'});
  assert.deepEqual(sent[3].params.prompt, [{type:'text',text:'hello'}]);
});

test('ACP with no HTTP MCP capability sees no bridge credentials and reports the limitation', async t => {
  const { opts, requests } = fixture(t, 'stdio');
  const events = [];
  await runExternal({ ...opts, switchyardMcp: bridge, onTool:e=>events.push(e) });
  assert.equal(events[0].status, 'unavailable');
  assert.deepEqual(requests()[1].params.mcpServers, []);
  assert.ok(!JSON.stringify([requests(),events]).includes(bridge.token));
});

test('ACP honors legacy model selection and rejects unsupported or unconfirmed models before prompting', async t => {
  const legacy = fixture(t, 'legacy');
  await runExternal({ ...legacy.opts, model:'two' });
  assert.equal(legacy.requests()[2].method,'session/set_model');
  for (const [mode,model] of [['stream','three'],['ignore','two']]) {
    const { opts, requests } = fixture(t, mode);
    await assert.rejects(runExternal({ ...opts,model }),/model/);
    assert.ok(!requests().some(r=>r.method==='session/prompt'));
  }
});

test('explicit high reasoning uses only the selected ACP model’s current advertised options', async t => {
  for (const [mode,model] of [['effort','one'],['effort-switch','two'],['effort',undefined],['effort-wrong-id','one'],['effort-no-category','one'],['effort-category','one']]) {
    const { opts, requests } = fixture(t,mode);
    const result = await runExternal({ ...opts, model, reasoningEffort:'high' });
    assert.equal(result.text,'hello 🌐');
    const sent = requests();
    const changes = sent.filter(r=>r.method==='session/set_config_option').map(r=>r.params);
    assert.deepEqual(changes,[
      ...(model==='two' ? [{sessionId:'scripted',configId:'model_picker',value:'two'}] : []),
      {sessionId:'scripted',configId:{'effort-wrong-id':'custom','effort-no-category':'thinking_level'}[mode]??'reasoning_effort',value:'high'},
    ]);
    assert.equal(sent.at(-1).method,'session/prompt');
    assert.deepEqual(sent.at(-1).params.prompt,[{type:'text',text:'hello'}]);
  }
});

test('current effort, discovery, company defaults and an already high model need no extra ACP request', async t => {
  for (const [mode,options] of [['effort',{}],['effort',{switchyardMcp:bridge}],['effort-already',{reasoningEffort:'high'}]]) {
    const { opts, requests } = fixture(t,mode);
    await runExternal({ ...opts, ...options });
    assert.deepEqual(requests().map(r=>r.method),['initialize','session/new','session/prompt']);
  }
  const { opts, requests } = fixture(t,'effort');
  assert.deepEqual(await discover({ ...opts, reasoningEffort:'high' }),['one','two']);
  assert.deepEqual(requests().map(r=>r.method),['initialize','session/new']);
  await assert.rejects(runExternal({ ...opts, reasoningEffort:'bad\nvalue' }),/Unsupported ACP reasoning effort/);
  assert.equal(requests().length,2);
});

test('ACP keeps the agent default on a stale, missing, ambiguous or unrelated selector', async t => {
  for (const mode of ['legacy','stream','effort-stale','effort-wrong-category','effort-wrong-type','effort-ambiguous']) {
    const { opts, requests } = fixture(t,mode);
    const model = ['legacy','effort-stale'].includes(mode) ? 'two' : 'one';
    const events=[];
    const result=await runExternal({ ...opts, model, reasoningEffort:'high', onTool:e=>events.push(e) });
    assert.equal(result.text,'hello 🌐',mode);
    assert.equal(events.filter(e=>e.notice===true && /doesn’t offer high/.test(e.title)).length,1,mode);
    assert.ok(!requests().some(r=>r.params?.value==='high'),mode);
  }
});

test('an unconfirmed level never loses the task, but a changed model stops before any prompt', async t => {
  for (const mode of ['effort-reject','effort-ignore','effort-empty']) {
    const { opts, requests } = fixture(t,mode);
    const events=[];
    const result=await runExternal({ ...opts, model:'one', reasoningEffort:'high', onTool:e=>events.push(e) });
    assert.equal(result.text,'hello 🌐',mode);
    assert.equal(events.filter(e=>e.notice).length,1,mode);
    assert.ok(!JSON.stringify(events).includes('secret'));
    assert.equal(requests().at(-1).method,'session/prompt');
  }
  const { opts, requests } = fixture(t,'effort-changed');
  await assert.rejects(runExternal({ ...opts, model:'one', reasoningEffort:'high' }),e=>/changed models/.test(e.message) && e.unstarted===true);
  assert.deepEqual(requests().map(r=>r.method),['initialize','session/new','session/set_config_option']);
});

test('an image or audio default is replaced with a coding model',()=>{
  assert.equal(codingDefault('kilo/google/gemini-3-pro-image',['a/image','a/b','kilo/kilo-auto/balanced']),'kilo/kilo-auto/balanced');
  assert.equal(codingDefault('openai/gpt-audio',['openai/gpt-audio','a/b']),'a/b');
  assert.equal(codingDefault('anthropic/claude-sonnet-5-5',['x']),'anthropic/claude-sonnet-5-5');
  assert.equal(codingDefault(undefined,[]),undefined);
});

test('Autohand without a model key is reported as needing setup, before any message is sent', async t => {
  const agent=fixture(t), home=agent.opts.cwd;
  const check=() => inspectAgent({...agent.opts,id:'autohand',env:{...agent.opts.env,HOME:home}});
  const save=value => writeFileSync(join(home,'.autohand','config.json'),JSON.stringify(value));
  mkdirSync(join(home,'.autohand'));
  save({provider:'openrouter',openrouter:{apiKey:''}});
  await assert.rejects(check(),/Sign in to Autohand/);
  save({provider:'openrouter',openrouter:{apiKey:'fixture'}});
  assert.ok((await check()).models.length);
  save({provider:'ollama',ollama:{}});
  assert.ok((await check()).models.length);
});
test('discovery reports the levels of the model it was asked about', async t => {
  const first=fixture(t,'effort-switch');
  assert.deepEqual(await inspectAgent(first.opts),{models:['one','two'],current:'one',levels:[],images:false,authMethods:0});
  const second=fixture(t,'effort-switch');
  assert.deepEqual((await inspectAgent({...second.opts,model:'two'})).levels,['low','high']);
  assert.ok(!second.requests().some(r=>r.method==='session/prompt'));
});

test('a refused prompt is sorted into a known kind without relaying provider text', async t => {
  for (const [mode,code,unstarted] of [['prompt-auth','AGENT_SIGN_IN',true],['prompt-streamed-auth','AGENT_SIGN_IN',true],
    ['prompt-plan','AGENT_PLAN',true],['prompt-access','AGENT_ACCESS',true],['prompt-limit','AGENT_LIMIT',true],['prompt-credits','AGENT_CREDITS',true],['prompt-crash',undefined,undefined],['prompt-tool-auth','AGENT_SIGN_IN',undefined]]) {
    const { opts } = fixture(t,mode);
    await assert.rejects(runExternal(opts),e=>{
      assert.equal(e.code,code,mode);
      assert.equal(e.unstarted,unstarted,mode);
      assert.doesNotMatch(e.message,/do-not-expose/);
      return true;
    });
  }
});

test('ACP approvals are one-shot, scoped to write-enabled sessions and closed by default', async t => {
  const events = [];
  let count = 0;
  const ask = async ({ title,options }) => {
    assert.equal(title,'Update hello.txt');
    assert.deepEqual(options.map(o=>o.id).sort(),['no','yes']);
    count++;
    return 'yes';
  };
  for (const [access,decide,expect] of [['read_only',ask,'no'],[undefined,ask,'no'],['workspace_write',undefined,'no'],
    ['workspace_write',()=>null,'no'],['workspace_write',()=> 'always','no'],['workspace_write',ask,'yes']]) {
    const { opts } = fixture(t, 'permission');
    const out = await runExternal({ ...opts, access, ask:decide, onTool:e=>events.push(e) });
    assert.equal(out.text,expect);
  }
  assert.equal(count,1);
  assert.deepEqual(events.at(-1), {id:'tool1', title:'Update hello.txt',kind:'edit', status:'completed'});
});

test('ACP cancellation answers a pending permission and stops a non-cooperating subprocess', { timeout: 4000 }, async t => {
  const { opts, requests } = fixture(t,'cancel');
  const controller = new AbortController();
  await assert.rejects(runExternal({ ...opts, access:'workspace_write', signal:controller.signal, ask:()=>{
    controller.abort();
    return new Promise(()=>{});
  }}), { name:'AbortError' });
  const sent = requests();
  assert.equal(sent.at(-2).method,'session/cancel');
  assert.deepEqual(sent.at(-1).result, { outcome:{outcome:'cancelled'} });
});

test('ACP never accepts client-side shell requests or inherits unrelated credentials', async t => {
  const unsupported = fixture(t,'unsupported');
  assert.equal((await runExternal(unsupported.opts)).text,'-32601');
  const { opts } = fixture(t,'environment');
  const env = { HOME:opts.cwd, ACP_SECRET:'secret', OPENAI_API_KEY:'another-secret' };
  assert.deepEqual(JSON.parse((await runExternal({...opts,env})).text),{ home:opts.cwd });
  await assert.rejects(discover({...opts,command:'untrusted'}),/executable/);
  await assert.rejects(runExternal({...opts,switchyardMcp:{...bridge,url:'https://example.com'}}),/bridge/);
});

test('ACP failures, oversized output and interrupted prompts do not become successes or expose raw responses', async t => {
  for (const [mode,expected] of [['login',/Sign in/],['v2',/ACP v1/],['exit',/disconnect/],['refusal',/stopped/],['oversize',/too large/],['broken',/Invalid JSON/]]) {
    const { opts } = fixture(t,mode);
    await assert.rejects(runExternal(opts),e=>expected.test(e.message) && !e.message.includes('secret'));
  }
});

test('ACP website review sends only approved local captures to an image-capable Code session',async t=>{
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from('fixture capture')]);
  const grant={codeSession:true,access:'full_access',codeFullAccess:true,shareImages:true,reviewImages:[png,png]};
  for(const [mode,changes,allowed] of [
    ['vision',{},true],['stream',{},false],['vision',{shareImages:false},false],
    ['vision',{codeSession:false},false],['vision',{codeFullAccess:false},false],
    ['vision',{switchyardMcp:bridge},false],['vision',{reviewImages:[Buffer.from('bad')]},false],
  ]) {
    const {opts,requests}=fixture(t,mode);
    await runExternal({...opts,...grant,...changes});
    const sent=requests(), blocks=sent.at(-1).params.prompt;
    assert.equal(blocks.length,allowed?3:1);
    assert.equal(JSON.stringify(sent).includes(png.toString('base64')),allowed);
    if(allowed)assert.deepEqual(blocks[1],{type:'image',mimeType:'image/png',data:png.toString('base64')});
    else assert.match(blocks[0].text,/No screenshots/);
  }
});

test('team members must confirm explicit thinking before receiving a prompt',async t=>{
  const {opts,requests}=fixture(t,'effort-ignore');
  await assert.rejects(runExternal({...opts,model:'one',reasoningEffort:'high',requireEffort:true}),/did not confirm high/);
  assert.ok(!requests().some(r=>r.method==='session/prompt'));
});

test('ACP reports clean read-only Mega Cook cutoffs only',async t=>{
  const {opts}=fixture(t,'report-limit');
  const request={...opts,codeSession:true,access:'read_only'};
  assert.equal((await runExternal({...request,swarmRole:'planner'})).cutoff,true);
  assert.equal((await runExternal({...request,access:'full_access',codeFullAccess:true,allowCutoff:true,swarmRole:'worker'})).cutoff,true);
  await assert.rejects(runExternal(request),/stopped before/);
});

test('ACP Code gets scoped session references even without HTTP MCP support',async t=>{
  const {runCode}=await import('../core/agent/code.mjs');
  for(const mode of ['stream','stdio']){
    const {opts,requests}=fixture(t,mode);
    await runCode({engine:{},source:{kind:'agent',id:'fixture',command:opts.command,args:opts.args},
      cwd:opts.cwd,system:'Inspect only.',access:'workspace_write',caps:{},
      recall:{id:'fixture',ranked:[{n:7,role:'user',kind:'Decision',text:'Lunar dial'}]}},
      {controller:new AbortController(),prompt:'Explain the previous decision.'});
    const sent=requests();
    assert.match(sent.find(r=>r.method==='session/prompt').params.prompt[0].text,/Lunar dial/);
    assert.equal(sent.find(r=>r.method==='session/new').params.mcpServers.length,mode==='stdio'?0:1);
  }
});
