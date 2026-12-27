import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {engineeringSkills,stackIssue} from '../core/agent/engineering-skills.mjs';
import {codeConnections,connectionBridge,isCodeBridge} from '../core/agent/code-connections.mjs';
test('routes by project and discipline, with typed game defaults and explicit stack overrides',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'route-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const route=text=>engineeringSkills(dir,text);
  const game=await route('Build a 3D Roman strategy browser game');
  assert.equal(game.newWeb,true);
  for(const match of [/WebGPU/,/React TSX/,/Tangerine/,/economy/,/Playtest/])assert.match(game.instructions,match);
  assert.ok(stackIssue(['index.html','game.js']));
  assert.equal(stackIssue(['package.json','tsconfig.json','src/main.tsx']),'');
  assert.equal((await route('Create a vanilla JavaScript game')).newWeb,false);
  for(const [prompt,expected] of [['Build a C++ game',/RAII/],['Java',/JDK/],['C#',/nullable/],['database',/isolation/],['training dataset',/leakage/],['enterprise service',/tenant/],['CRM dashboard',/MarketBreadth/]]) assert.match((await route(prompt)).instructions,expected);
  await writeFile(join(dir,'Cargo.toml'),'');
  assert.equal((await route('build a game')).newWeb,false);
  assert.match((await route('fix bug')).instructions,/cargo test/);
});
test('connection permissions are live, mutation is confirmed, MCP bridge is scoped and expires',async()=>{
  let available=true,used=0;
  const gateway={list:async()=>available?[{id:'demo',name:'App',tools:[{name:'send',readOnly:false},{name:'view',readOnly:true}]}]:[],use:async()=>{used++;return {ok:true,text:'ok'};}};
  const signal=new AbortController().signal;
  const read=await codeConnections(gateway,{signal});
  const request={connection:'demo',tool:'send'};
  await assert.rejects(read.call(request));
  const deny=await codeConnections(gateway,{signal,write:true,ask:async()=>'deny'});
  await assert.rejects(deny.call(request));
  assert.equal(used,0);
  const write=await codeConnections(gateway,{signal,write:true,ask:async()=>'allow'});
  await write.call(request);
  assert.equal(used,1);
  const calls=[];
  const bridge=await connectionBridge(read,signal,event=>calls.push(event));
  try {
    assert.ok(isCodeBridge(bridge));
    assert.ok(!isCodeBridge({...bridge}));
    const response=await fetch(bridge.url,{method:'POST',headers:{authorization:'Bearer '+bridge.token},body:JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'switchyard',arguments:{connection:'demo',tool:'view'}}})});
    assert.equal((await response.json()).result.content[0].text,'ok');
    assert.deepEqual(calls.map(e=>e.title),['App · view','App · view']);
    available=false;
    await assert.rejects(write.call(request));
  } finally {bridge.close();}
});

test('games select relevant production skills and keep non-web requests independent',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'games-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const [request,patterns] of [
    ['2D multiplayer platformer game',[/Phaser/,/authoritative/,/tunneling/]],
    ['3D racing game',[/WebGL2/,/braking/,/LOD/]],
    ['rhythm game',[/audio clock/]],
    ['RPG with boss combat',[/quest flags/,/damage windows/]],
    ['procedural puzzle game',[/unwinnable/]]
  ]){
    const result=await engineeringSkills(dir,request);
    assert.equal(result.newWeb,true);
    for(const pattern of patterns) assert.match(result.instructions,pattern);
  }
  for(const prompt of ['Build a native C++ game','Create a SQL migration','Make a terminal game in C']){
    const result=await engineeringSkills(dir,prompt);
    assert.equal(result.newWeb,false);
    assert.doesNotMatch(result.instructions,/React TSX|Tangerine/);
  }
});

test('explicit selection fails closed across accounts, revocation and unselected services',async()=>{
  const refs=new Map([['a',{id:'a',handle:'App',connectedAt:'then'}]]);
  let stamp='then';
  const gateway={list:async()=>['a','b'].map(id=>({id,name:'App',connectedAt:stamp,tools:[{name:'get',readOnly:true}]})),use:()=>assert.fail('wrong service')};
  const bridge=await codeConnections(gateway,{signal:new AbortController().signal,refs});
  await assert.rejects(bridge.call({connection:'b',tool:'get'}),/unavailable/);
  stamp='now';
  await assert.rejects(bridge.call({connection:'a',tool:'get'}),/changed/);
});

test('a disconnected account is excluded and uncertain writes cannot be repeated',async()=>{
  const signal=new AbortController().signal,issues=new Map();
  const refs=new Map(['a','b'].map(id=>[id,{id,handle:id,connectedAt:'old'}]));
  let calls=0;
  const gateway={list:async()=>['a','b'].map(id=>({id,name:id,connectedAt:id==='a'?'other':'old',tools:[{name:'save',readOnly:false}]})),
    use:async()=>{calls++;throw Error('disconnected');}};
  const connection=await codeConnections(gateway,{signal,issues,refs,write:true,ask:async()=>'allow'});
  await assert.rejects(connection.call({connection:'a',tool:'save'}),/unavailable/);
  await assert.rejects(connection.call({connection:'b',tool:'save'}),/disconnected/);
  await assert.rejects(connection.call({connection:'b',tool:'save'}),/unconfirmed/);
  assert.equal(calls,1);
  assert.equal(issues.size,2);
});

test('a connected read-only account explains the setting and large catalogs remain inspectable',async()=>{
  const ref={id:'db',handle:'Database',connectedAt:'one'};
  const specs=Array.from({length:147},(_,i)=>({name:'list_'+i,readOnly:true,description:'x'.repeat(320)}));
  const db={...ref,name:ref.handle,changesDisabled:true,tools:specs};
  const api=await codeConnections({list:async()=>[db],use:()=>assert.fail('unexpected invocation')},
    {signal:new AbortController().signal,refs:new Map([['db',ref]]),write:true});
  assert.match(api.context,/Allow changes is off/);
  assert.equal(JSON.parse(await api.call({connection:'db'})).tools.length,147);
  assert.deepEqual(JSON.parse(await api.call({connection:'db',describe:'list_146'})),specs[146]);
  await assert.rejects(api.call({connection:'db',describe:'create_project'}));
  await assert.rejects(api.call({connection:'db',describe:'list_146',tool:'list_146'}));
});

test('organization selection validates scope without granting writes',async()=>{
  const {organizationArgs,organizationChoices,refusal}=await import('../core/connections.mjs');
  const [org]=organizationChoices({structuredContent:{data:[{id:'org-test',name:'Test',privateField:'hidden'}]}});
  assert.deepEqual(org,{name:'Test',id:'org-test',plan:''});
  const conn={name:'Service',enabled:true,organization:org,changes:false,tools:[
    {name:'list_organizations',readOnly:true},{name:'create_project',input:{properties:{org_id:{type:'string'}}}}]};
  assert.match(refusal(conn,'founder','create_project'),/read-only/);
  assert.deepEqual(organizationArgs(conn,'create_project',{name:'new'}),{name:'new',org_id:'org-test'});
  assert.throws(()=>organizationArgs(conn,'create_project',{org_id:'wrong'}));
  assert.deepEqual(organizationArgs(conn,'list_organizations',{}),{});
});
