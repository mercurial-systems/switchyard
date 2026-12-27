import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vendorModels,codexChoices } from '../core/agent/code-models.mjs';
import { codeProviders,prepareCode } from '../core/agent/code.mjs';

const fixture=(name,fn)=>test(name,{skip:process.platform==='win32'},fn);
function probe(t,id,body,signal,cache) {
  const dir=mkdtempSync(join(tmpdir(),'sy-picker-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const command=join(dir,'vendor');
  writeFileSync(command,`#!/usr/bin/env node
    const send=o=>console.log(JSON.stringify(o));
    require('readline').createInterface({input:process.stdin}).on('line',line=>{
      const msg=JSON.parse(line);
      ${body}
    });`,{mode:0o700});
  if(cache) writeFileSync(join(dir,'models_cache.json'),JSON.stringify(cache));
  return vendorModels({id,command,PATH:process.env.PATH,signal,codexHome:dir});
}

fixture('Claude initialization extracts only public model choices and never prompts', async t=>{
  const rows=await probe(t,'claude',`
    if (msg.request.subtype!=='initialize') process.exit(1);
    send({type:'control_response',response:{request_id:msg.request_id,response:{
      account:{private:'fixture'},models:[{value:'default'},{value:'fable',displayName:'Fable'},{value:'--invalid'}]
    }}});
  `);
  assert.deepEqual(rows.map(m=>m.value),['default','fable']);
  assert.ok(!JSON.stringify(rows).includes('fixture'));
});

fixture('Codex follows cursors, keeps supported effort and excludes hidden entries', async t=>{
  const rows=await probe(t,'codex',`
    if(msg.method==='initialize')send({id:msg.id,result:{}});
    else if(msg.method==='model/list')send({id:msg.id,result:msg.params.cursor==='next'
      ? {data:[{id:'gpt-next',supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}
      : {data:[{id:'internal',hidden:true},{id:'light',supportedReasoningEfforts:[]}],nextCursor:'next'}});
    else if(msg.method!=='initialized')process.exit(1);
  `);
  assert.deepEqual(rows.map(m=>[m.value,m.high]),[['light',false],['gpt-next',true]]);
});
fixture('Discovery handles a stuck or invalid provider',async t=>{
  await assert.rejects(probe(t,'codex','',AbortSignal.timeout(250)));
  await assert.rejects(probe(t,'claude','console.log("bad")'));
});
test('Only current provider model IDs can start a Code turn',()=>{
  const engine={sources:{
    claude:{id:'claude',kind:'builtin',enabled:true,command:process.execPath,models:['old'],codeCatalogue:[{value:'fable',label:'Fable'}]},
    acp:{id:'acp',kind:'agent',enabled:true,command:process.execPath,models:['new','new']},
  }};
  const settings={maxConcurrentRuns:2};
  const prepare=model=>prepareCode({engine,snap:{settings,runs:[]},project:{path:tmpdir()},providerId:'claude',model,access:'read_only',active:[]});
  assert.deepEqual(codeProviders(engine,settings).map(p=>p.models),[['fable'],['new']]);
  assert.equal(prepare('fable').model,'fable');
  assert.throws(()=>prepare('new'),/offered/);
  engine.sources.claude.codeCatalogue=[];
  assert.throws(()=>prepare('fable'),/offered/);
  assert.equal(prepare('').model,undefined);
});

test('Opus versions follow the CLI resolution, distinguish unverified pins and remain scoped to Claude',()=>{
  const source={id:'claude',kind:'builtin',command:process.execPath,enabled:true,codeCatalogue:[
    {value:'opus',label:'Opus',resolved:'claude-opus-5-5'},
    {value:'sonnet',label:'Sonnet',resolved:'claude-sonnet-5-5'}
  ]};
  const engine={sources:{claude:source}};
  const get=()=>codeProviders(engine,{})[0];
  const rows=get().versions.opus;
  assert.deepEqual(rows.map(v=>v.version),['5.6','5.5','5','4.8','4.6']);
  assert.deepEqual(rows.filter(v=>v.current).map(v=>v.version),['5.5']);
  assert.equal(rows[0].listed,false);
  assert.equal(get().versions.sonnet.length,1);
  source.codeCatalogue[0].resolved='claude-opus-6-1';
  assert.equal(get().versions.opus[0].version,'6.1');
  const prepare=model=>prepareCode({engine,snap:{settings:{maxConcurrentRuns:1},runs:[]},project:{path:tmpdir()},providerId:'claude',model,access:'read_only',active:[]});
  for (const {id} of rows) assert.equal(prepare(id).model,id);
  assert.throws(()=>prepare('claude-opus-99'),/offered/);
});

test('Numbered provider variants never mix distinct agent families',()=>{
  const engine={sources:{demo:{kind:'agent',id:'demo',enabled:true,command:process.execPath,
    models:['gpt-5.5-mini','gpt-5.6-mini','gpt-5.6-pro']}}};
  const {versions}=codeProviders(engine,{})[0];
  assert.deepEqual(versions['gpt-5.5-mini'].map(row=>row.id),['gpt-5.6-mini','gpt-5.5-mini']);
  assert.equal(versions['gpt-5.6-pro'].length,1);
});

fixture('Codex merges recent visible desktop choices with paged CLI metadata and honors hidden flags',async t=>{
  const cache={fetched_at:new Date().toISOString(),models:[
    {slug:'gpt-new',visibility:'list',display_name:'New',supported_reasoning_levels:[{effort:'high'}],instructions:'private'},
    {slug:'gpt-old',visibility:'list'},{slug:'retired',visibility:'list'},
    {slug:'hidden',visibility:'hide'},{slug:'--unsafe',visibility:'list'}]};
  const rows=await probe(t,'codex',`
    if(msg.method==='initialize')send({id:1,result:{}});
    if(msg.method==='model/list')send({id:msg.id,result:{data:[
      {model:'gpt-old',displayName:'Old'},{model:'retired',hidden:true},{model:'extra'}]}});
  `,undefined,cache);
  assert.deepEqual(rows.map(r=>r.value),['gpt-new','gpt-old','extra']);
  assert.deepEqual(rows[0].efforts,['high']);
  assert.equal(rows[1].label,'Old');
  assert.ok(!JSON.stringify(rows).includes('private'));
  const dir=mkdtempSync(join(tmpdir(),'sy-stale-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const data of ['{',JSON.stringify({...cache,fetched_at:'2000-01-01'})]){
    writeFileSync(join(dir,'models_cache.json'),data);
    assert.deepEqual(await codexChoices(dir),[]);
  }
});

test('Code scopes thinking and permissions to each provider and selected model',()=>{
  const source=(id,kind,extra)=>({id,kind,command:process.execPath,enabled:true,...extra});
  const engine={sources:{
    codex:source('codex','builtin',{codeCatalogue:[
      {value:'fast',efforts:['low','high'],isDefault:true},{value:'large',efforts:['high','ultra']},
      {value:'unknown'}]}),
    claude:source('claude','builtin',{codeCatalogue:[
      {value:'opus',resolved:'claude-opus-5-6',efforts:['medium','max']},
      {value:'sonnet',efforts:['low','high']}]}),
    deepseek:source('deepseek','key',{models:['deepseek-v4-pro','legacy'],baseUrl:'https://api.deepseek.com/v1'}),
    ...Object.fromEntries(['gemini','devin','grok','kimi','qwen','copilot','kilo'].map(id=>[id,source(id,'agent',{
      models:['a','b'],efforts:{a:['low','max'],b:['medium','ultra']}})]))
  }};
  const snap={settings:{maxConcurrentRuns:3},runs:[]};
  const prepare=(providerId,model,reasoningEffort,access='workspace_write')=>prepareCode({
    engine,snap,project:{path:tmpdir()},providerId,model,reasoningEffort,access,active:[]}).reasoningEffort;
  assert.equal(prepare('codex','','high'),'high');
  assert.equal(prepare('codex','large','ultra'),'ultra');
  assert.equal(prepare('codex','large','max'),undefined);
  assert.equal(prepare('codex','unknown','medium'),undefined);
  assert.equal(prepare('claude','claude-opus-5-6','max'),'max');
  assert.equal(prepare('claude','claude-opus-5-5','max'),undefined);
  assert.equal(prepare('claude','sonnet','max'),undefined);
  assert.equal(prepare('claude','opus','ultra'),undefined);
  assert.equal(prepare('deepseek','deepseek-v4-pro','max'),'max');
  assert.equal(prepare('deepseek','legacy','max'),undefined);
  for(const {id,kind} of Object.values(engine.sources)){
    if(kind!=='agent')continue;
    assert.equal(prepare(id,'a','max'),'max');
    assert.equal(prepare(id,'b','max'),undefined);
    assert.equal(prepare(id,'b','ultra','full_access'),'ultra');
    assert.throws(()=>prepare(id,'b','ultra','read_only'),/read-only/);
  }
});

