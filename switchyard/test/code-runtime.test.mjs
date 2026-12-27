import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as store from '../core/store.mjs';
import { create } from '../electron/code.cjs';
import { scratch } from './helpers.mjs';

const turn = { prompt:'Fix the example', projectId:'demo', providerId:'local', model:'small', access:'read_only' };
const call = (name, args) => ({tool_calls:[{id:'call_'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const context = s => ({...s.opts,loc:s.opts,core:async()=>({store})});

// Exercise the same transport, streaming loop, project tools and cancellation
// as the desktop app, with a local scripted endpoint and a disposable company.
async function setup(t, replies) {
  const s = scratch();
  const requests = [], changes = [];
  const server = createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    const reply = replies.shift();
    if (typeof reply === 'function') return reply(res);
    if (!reply) return res.writeHead(400).end();
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ choices:[{message:reply,finish_reason:reply.tool_calls?'tool_calls':'stop'}],
      usage:{prompt_tokens:4,completion_tokens:1} }));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const ctx = context(s), userData = join(s.home,'profile'), path = join(s.home,'project');
  mkdirSync(join(path,'sub'),{recursive:true});
  const local = {id:'local',kind:'key',enabled:true,models:['small','big'],apiKey:'fixture-secret',
    baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'};
  const engine = { sources:{ local,
    remote:{...local,id:'remote'}, disabled:{...local,id:'disabled',enabled:false},
    claude:{id:'claude',kind:'builtin',command:process.execPath,enabled:true},
    codex:{id:'codex',kind:'builtin',command:process.execPath,enabled:true},
    other:{id:'other',kind:'agent',command:process.execPath,enabled:true},
  }};
  const config = {
    active:()=>ctx,canRun:()=>true,userData,
    hx:{engineForSession:async()=>engine,planPause:async()=>null},
    projects:{get:async(c,id)=>{
      if (id!=='demo' && id!=='sub') throw Error('No project grant');
      return {id,path:id==='demo'?path:join(path,'sub')};
    }},
    send:(c,change)=>changes.push(change),
  };
  const sessions = create(config);
  t.after(async()=>{
    await sessions.shutdown();
    server.close();
    server.closeAllConnections();
    s.cleanup();
  });
  const invoke = (op,args) => sessions.invoke(ctx,op,args);
  const wait = async (id, state, timeout=15000) => {
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline) {
      const detail = await invoke('thread',{id});
      if (detail.state===state) return detail;
      if (!['running','waiting'].includes(detail.state)) assert.fail(JSON.stringify(detail.events));
      await delay(10);
    }
    assert.fail('Timed out waiting for '+state);
  };
  return {s,invoke,ctx,config,requests,changes,path,sessions,wait};
}

test('Code uses the chosen persona, answers questions, edits the grant and resumes after restart', async t=>{
  const {s,path,invoke,ctx,config,sessions,requests,changes,wait} = await setup(t,[
    call('read_file',{path:'test.js'}), call('ask_founder',{question:'What value?'}),
    call('edit_file',{path:'test.js',before:'1',after:'2'}), call('check_syntax',{path:'test.js'}),
    {content:'Changed the value.'}, {content:'I checked.'}, {content:'Fresh provider.'},
  ]);
  // A company disk floor above the project volume's free space must not block Code edits.
  s.put('founder','settings.updated',{key:'diskFloorGb',value:4000});
  const file = join(path,'test.js');
  writeFileSync(file,'const answer = 1;');
  const state = await invoke('state');
  assert.doesNotMatch(JSON.stringify(state), /fixture-secret|127\.0|disabled/);
  assert.deepEqual(state.providers.find(p=>p.id==='claude').models,[]);
  assert.deepEqual(state.providers.find(p=>p.id==='codex').models,[]);
  // Even a named teammate can start and take follow-ups while the company is stopped.
  assert.equal(store.load(ctx.loc).settings.autonomyPaused,true);
  const {id} = await invoke('send',{...turn,access:'workspace_write',agentId:'harriet-stone'});
  const {question} = await wait(id,'waiting');
  assert.equal(question.title,'What value?');
  assert.match(requests[0].messages[0].content, /Harriet Stone/);
  assert.equal(requests[0].tools.some(tool=>tool.function.name==='switchyard'),false);
  await assert.rejects(invoke('answer',{id,questionId:'stale',value:'3'}),/longer waiting/);
  await invoke('answer',{id,questionId:question.id,value:'2'});
  const result = await wait(id,'idle');
  assert.equal(readFileSync(file,'utf8'),'const answer = 2;');
  assert.equal(result.events.filter(e=>e.type==='tool' && e.status==='completed').length,4);
  assert.equal(result.events.at(-1).text,'Changed the value.');
  assert.equal(result.events.at(-1).agentId,'harriet-stone');
  assert.ok(changes.length && changes.every(e=>Object.keys(e).join()==='id' && e.id===id));
  await invoke('rename',{id,title:'Recheck'});
  await invoke('send',{...turn,id,model:'big'});
  const next = await wait(id,'idle');
  assert.equal(next.agentId,undefined);
  assert.equal(next.title,'Recheck');
  assert.equal(requests.at(-1).model,'big');
  assert.doesNotMatch(requests.at(-1).messages[0].content,/Harriet Stone/);
  assert.equal(requests.at(-1).tools.some(t=>t.function.name==='edit_file'),false);
  assert.ok(requests.at(-1).messages.some(m=>m.content==='Changed the value.'));
  await invoke('send',{...turn,id,providerId:'remote'});
  await wait(id,'idle');
  assert.equal(requests.at(-1).messages.length,2);
  await sessions.shutdown();
  const reopened = create(config);
  const list = await reopened.invoke(ctx,'state');
  assert.equal(list.threads[0].title,'Recheck');
  assert.equal(list.threads[0].events,undefined);
  const detail = await reopened.invoke(ctx,'thread',{id});
  assert.equal(detail.history,undefined);
  assert.equal(detail.events.at(-1).text,'Fresh provider.');
  await reopened.invoke(ctx,'delete',{id});
  assert.deepEqual((await reopened.invoke(ctx,'state')).threads,[]);
  await reopened.shutdown();
});

test('Code preserves in-flight streaming and consumes steering before completing a turn', async t=>{
  let finish;
  const {s,invoke,requests,wait} = await setup(t,[res=>{
    res.setHeader('Content-Type','text/event-stream');
    res.write('data: '+JSON.stringify({choices:[{delta:{content:'First words'}}]})+'\n\n');
    finish = () => res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  },{content:'Updated answer'}]);
  s.go();
  const {id} = await invoke('send',turn);
  for(let i=0;i<400;i++) {
    if ((await invoke('thread',{id})).events.length>1) break;
    await delay(10);
  }
  const detail = await invoke('thread',{id});
  assert.equal(detail.state,'running');
  assert.equal(detail.events.at(-1).text,'First words');
  await invoke('steer',{id,text:'Use the second option'});
  finish();
  const result = await wait(id,'idle');
  assert.equal(result.events.at(-1).text,'Updated answer');
  assert.equal(requests.at(-1).messages.at(-1).content,'Use the second option');
});

test('Code protects workspace and company boundaries, permits parallel reads, and stops blocked turns',async t=>{
  const ask = call('ask_founder',{question:'Continue?'});
  const {s,ctx,config,invoke,sessions,wait} = await setup(t,[ask,ask,ask]);
  s.go();
  for (const opts of [{access:'full_access'}, {agentId:'founder'}, {model:'bad'},
    {projectId:'../demo'}, {providerId:'other',model:''}, {providerId:'disabled'}]) {
    await assert.rejects(invoke('send',{...turn,...opts}));
  }
  const writer = {...turn,access:'workspace_write',agentId:'harriet-stone'};
  const {id} = await invoke('send',writer);
  await wait(id,'waiting');
  assert.ok(sessions.busy(ctx.home,'demo'));
  assert.equal(sessions.reservations(ctx.home).count,1);
  assert.ok(sessions.reservations(ctx.home).hasAgent(writer.agentId));
  await assert.rejects(invoke('send',{...writer,projectId:'sub'}),/editing this project/);
  await assert.rejects(invoke('send',{...turn,agentId:writer.agentId}),/already has/);
  await assert.rejects(invoke('delete',{id}),/Stop/);
  await invoke('stop',{id});
  assert.equal((await invoke('thread',{id})).state,'stopped');
  assert.equal(sessions.busy(),false);
  await assert.rejects(invoke('send',{...turn,id,projectId:'sub'}),/another project/);
  const reads = await Promise.all([invoke('send',turn), invoke('send',turn)]);
  await Promise.all(reads.map(thread=>wait(thread.id,'waiting')));
  await assert.rejects(invoke('send',turn),/simultaneous/);
  await sessions.interrupt(ctx.home);
  assert.ok((await invoke('state')).threads.every(thread=>thread.state==='stopped'));
  const another = scratch();
  t.after(()=>another.cleanup());
  const other = context(another);
  const switched = create({...config,active:()=>other});
  await assert.rejects(switched.invoke(ctx,'state'),/active company/);
  await assert.rejects(switched.invoke(other,'thread',{id}),/not found/);
  assert.deepEqual((await switched.invoke(other,'state')).threads,[]);
  await switched.shutdown();
});

test('A stop or company change during permission lookup prevents launch',async t=>{
  const {s,config,ctx,requests} = await setup(t,[]);
  s.go();
  let active = ctx;
  const deferred = Promise.withResolvers();
  const sessions = create({...config,active:()=>active,projects:{get:()=>deferred.promise}});
  const pending = sessions.invoke(ctx,'send',turn);
  assert.ok(sessions.busy(ctx.home,'demo'));
  await sessions.interrupt(ctx.home);
  deferred.resolve({id:'demo',path:s.home});
  await assert.rejects(pending,/stopped/);
  const changed = sessions.invoke(ctx,'send',turn);
  active = null;
  await assert.rejects(changed,/active company/);
  assert.deepEqual(requests,[]);
  await sessions.shutdown();
});

test('External ACP programs get no company tools and can ask for one-time decisions only',async t=>{
  const {s,ctx,config,sessions,invoke,wait} = await setup(t,[]);
  s.go();
  const fixture = join(s.home,'test-agent.cjs');
  // No installed third-party program or account is used.
  writeFileSync(fixture,`
    const send = data=>console.log(JSON.stringify({jsonrpc:'2.0',...data}));
    const sessionId = 'example';
    let turn;
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id,params,result} = JSON.parse(line);
      if (method==='initialize') send({id,result:{protocolVersion:1}});
      if (method==='session/new') {
        if (params.mcpServers.length || params.cwd!==process.cwd()) process.exit(1);
        send({id,result:{sessionId}});
      }
      if (method==='session/prompt') {
        turn=id;
        send({id:44,method:'session/request_permission',params:{sessionId,toolCall:{toolCallId:'edit',title:'Edit example?'},
          options:[{optionId:'allow',kind:'allow_once'},{optionId:'deny',kind:'reject_once'},{optionId:'all',kind:'allow_always'}]}});
      }
      if (id===44 && result) {
        send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:result.outcome.optionId}}}});
        send({id:turn,result:{stopReason:'end_turn'}});
      }
    });
  `);
  (await config.hx.engineForSession()).sources.other.args=[fixture];
  const {id} = await invoke('send',{...turn,providerId:'other',model:'',access:'workspace_write'});
  const {question} = await wait(id,'waiting');
  assert.deepEqual(question.options.map(o=>o.id),['allow','deny']);
  await assert.rejects(invoke('answer',{id,questionId:question.id,value:'all'}),/listed response/);
  await invoke('answer',{id,questionId:question.id,value:'deny'});
  const result = await wait(id,'idle');
  assert.equal(result.events.at(-1).text,'deny');
  const scope = {grants:new Map(),current:()=>true,confirm:async()=>true};
  const full = await sessions.invoke(ctx,'send',{...turn,providerId:'other',model:'',access:'full_access'},scope);
  const allowed = await wait(full.id,'idle');
  assert.equal(allowed.events.at(-1).text,'allow', 'Full access chooses allow_once, never allow_always');
});

test('Code runs while the company is paused and full access requires a native session grant', async t=>{
  const {ctx,config,sessions,invoke,wait,path,requests} = await setup(t,[
    call('run_command',{command:'echo full-access > command.txt'}), {content:'Ready.'},
    {content:'Done.'}, {content:'Read only.'},
  ]);
  const full = {...turn,access:'full_access'};
  let prompts = 0, approve = false;
  const authority = {grants:new Map(),current:()=>true,confirm:async info=>{
    assert.equal(info.project.path,path);
    prompts++;
    return approve;
  }};
  const send = args=>sessions.invoke(ctx,'send',args,authority);
  await assert.rejects(invoke('send',{...full,codeFullAccess:true,confirmed:true}),/Confirm full access/);
  await assert.rejects(send(full),/canceled/);
  assert.equal(requests.length,0);
  approve = true;
  const {id} = await send(full);
  await wait(id,'idle');
  assert.equal(readFileSync(join(path,'command.txt'),'utf8').trim(),'full-access');
  const names = requests[0].tools.map(t=>t.function.name);
  assert.ok(names.includes('edit_file') && names.includes('run_command') && !names.includes('switchyard'));
  assert.equal((await sessions.invoke(ctx,'thread',{id},authority)).access,'full_access');
  await send({...full,id});
  await wait(id,'idle');
  assert.equal(prompts,2,'same active session keeps its approval');
  assert.equal((await invoke('thread',{id})).access,'read_only','other windows do not inherit an approval');
  approve = false;
  for (const opts of [{model:'big'},{providerId:'remote'},{agentId:'harriet-stone'}]) {
    await assert.rejects(send({...full,id,...opts}),/canceled/);
  }
  await send({...turn,id});
  await wait(id,'idle');
  assert.ok(!requests.at(-1).tools.some(t=>t.function.name==='run_command'));
  await assert.rejects(send({...full,id}),/canceled/);
  assert.equal(authority.grants.size,0);
  assert.equal(store.load(ctx.loc).settings.autonomyPaused,true);
  await sessions.shutdown();
  const reopened = create(config);
  await assert.rejects(reopened.invoke(ctx,'send',{...full,id}),/Confirm full access/);
  await reopened.shutdown();
});

test('Full access rechecks the current window and overlapping projects after confirmation', async t=>{
  const {ctx,sessions,invoke,wait,requests} = await setup(t,[call('ask_founder',{question:'Ready?'})]);
  const full = {...turn,access:'full_access'};
  let current = true;
  const authority = {grants:new Map(),current:()=>current,confirm:async()=>{current=false;return true;}};
  await assert.rejects(sessions.invoke(ctx,'send',full,authority),/Confirm full access/);
  current = true;
  authority.confirm = async()=>{
    const {id} = await invoke('send',{...turn,projectId:'sub',access:'workspace_write'});
    await wait(id,'waiting');
    return true;
  };
  await assert.rejects(sessions.invoke(ctx,'send',full,authority),/editing this project/);
  assert.equal(requests.length,1);
  assert.equal(authority.grants.size,0);
});

test('Long Code sessions preserve the brief and recent file activity, and reset across providers',async t=>{
  const {path,invoke,requests,wait} = await setup(t,[
    call('read_file',{path:'test.js'}),...Array.from({length:8},(_,i)=>({content:'Answer '+i})),
  ]);
  writeFileSync(join(path,'test.js'),'/* private body */');
  const {id} = await invoke('send',{...turn,prompt:'Keep all calendar navigation keyboard accessible.'});
  await wait(id,'idle');
  for (let i=1;i<=6;i++) {
    await invoke('send',{...turn,id,prompt:'Follow up '+i});
    await wait(id,'idle');
  }
  const messages=requests.at(-1).messages;
  assert.equal(messages.length,15);
  assert.doesNotMatch(messages[0].content,/read_file test.js completed/);
  assert.match(messages.at(-2).content,/read_file test.js completed/);
  assert.match(messages[1].content,/calendar navigation/);
  assert.equal(messages[3].content,'Follow up 1'); // No reason to drop short exchanges.
  assert.doesNotMatch(JSON.stringify(messages),/private body/);
  await invoke('send',{...turn,id,providerId:'remote'});
  await wait(id,'idle');
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages),/calendar navigation|read_file test.js|Follow up/);
});

test('Code restores exact compacted text on restart, without carrying it across provider switches', async t=>{
  const replies=Array.from({length:9},(_,i)=>({content:'Answer '+i+'\n'+'sample material '.repeat(360)}));
  replies.push(call('recall_context',{query:'lookup-marker-'}),{content:'Found it.'},{content:'Switched.'},{content:'Back.'});
  const {invoke,wait,requests,sessions,config,ctx}=await setup(t,replies);
  const {id}=await invoke('send',{...turn,prompt:'Keep the existing calendar.'});
  await wait(id,'idle');
  for(let i=1;i<9;i++){
    const prompt=i===2 ? 'Never change the date format. Do not preview the website.\nlookup-marker-8135' : 'Follow up '+i;
    await invoke('send',{...turn,id,prompt});
    await wait(id,'idle');
  }
  await sessions.shutdown();
  const restored=create(config);
  t.after(()=>restored.shutdown());
  async function send(providerId,prompt) {
    await restored.invoke(ctx,'send',{...turn,id,providerId,prompt});
    for(let i=0;i<200;i++) {
      const thread=await restored.invoke(ctx,'thread',{id});
      if(thread.state==='idle') return thread;
      if(thread.state!=='running') assert.fail(JSON.stringify(thread.events.slice(-1)));
      await delay(10);
    }
    assert.fail('Timed out resuming thread');
  }
  const detail=await send('local','Look up our calendar decision.');
  const previous=requests.at(-2);
  assert.ok(previous.tools.some(t=>t.function.name==='recall_context'));
  assert.ok(previous.messages.some(m=>m.role==='assistant' && /Switchyard checkpoint/.test(m.content) && /Never change the date format/.test(m.content)));
  const checkpoint=previous.messages.find(m=>m.content?.startsWith('Switchyard checkpoint'));
  const original=(await restored.invoke(ctx,'recall',{id,projectId:'demo',providerId:'local',action:'search',q:'lookup-marker-8135'})).rows.find(r=>r.role==='user');
  assert.ok(checkpoint.content.includes('[event #'+original.n+' user] Never change the date format'));
  assert.doesNotMatch(checkpoint.content,/\[h\d+ /);
  assert.match(previous.messages[1].content,/existing calendar/);
  assert.ok(previous.messages.some(m=>m.content?.includes('Follow up 8')));
  assert.match(requests.at(-1).messages.at(-1).content,/lookup-marker-8135/);
  assert.ok(detail.events.some(e=>e.type==='note' && e.text.includes('Context compacted')));
  assert.ok(!('history' in detail) && !('previewOptOut' in detail));
  assert.doesNotMatch(JSON.stringify(detail.events.filter(e=>e.type==='tool')),/8135/);
  for(const provider of ['remote','local']){
    await send(provider,'New request');
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/lookup-marker|date format|Follow up|recall_context/);
  }
});

test('An HTTP context rejection can shrink an active turn without repeating an edit',async t=>{
  const {invoke,wait,path,requests}=await setup(t,[
    call('read_file',{path:'test.txt'}),
    call('edit_file',{path:'test.txt',before:'Draft title',after:'New title'}),
    res=>res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({
      error:{code:'context_length_exceeded',message:'private model details'},
    })),
    {content:'Change saved.'},
  ]);
  writeFileSync(join(path,'test.txt'),'Draft title\n'+'abc'.repeat(4500));
  const {id}=await invoke('send',{...turn,access:'workspace_write'});
  const result=await wait(id,'idle');
  assert.equal(requests.length,4);
  assert.ok(JSON.stringify(requests[3]).length<JSON.stringify(requests[2]).length);
  assert.ok(requests[3].max_tokens<requests[2].max_tokens);
  assert.equal(result.events.filter(e=>e.name==='edit_file').length,1);
  assert.ok(result.events.some(e=>e.text?.includes('Context compacted')));
  assert.doesNotMatch(JSON.stringify(result),/private model details/);
  assert.match(readFileSync(join(path,'test.txt'),'utf8'),/^New title/);
});

test('Swarm uses independent slots, requires fresh approval and persists the board', async t=>{
  const {execFileSync}=await import('node:child_process');
  const task={id:'change',files:['a.js'],goal:'Update the value',depends:[]};
  const {ctx,path,sessions,wait,invoke}=await setup(t,[
    {content:JSON.stringify({brief:'update a.js',tasks:[task]})},
    call('read_file',{path:'a.js'}), call('edit_file',{path:'a.js',before:'1',after:'2'}), {content:'Changed.'},
    {content:JSON.stringify({pass:true,summary:'Checked.'})},
  ]);
  writeFileSync(join(path,'a.js'),'const x = 1;\n');
  for(const args of [['init','-q'],['add','.'],['commit','-qm','baseline']])
    execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost','-c','commit.gpgsign=false',...args],{cwd:path});
  const authority={grants:new Map(),current:()=>true,confirm:async info=>info.swarm.width===48};
  const send=args=>sessions.invoke(ctx,'send',{...turn,swarm:true,access:'full_access',...args},authority);
  await assert.rejects(send({access:'read_only'}),/Full access/);
  const {id}=await send({prompt:'Do not stop after writing tests. Start. '+'Detailed instructions. '.repeat(3000)+'Final criterion.'});
  assert.equal(sessions.reservations(ctx.home).count,0);
  const result=await wait(id,'idle');
  assert.equal(result.swarm.phase,'Applied');
  assert.ok(result.events[0].text.endsWith('Final criterion.'));
  assert.equal(readFileSync(join(path,'a.js'),'utf8'),'const x = 2;\n');
  assert.equal(sessions.reservations(ctx.home).count,0);
  authority.confirm=async()=>false;
  const token=await sessions.invoke(ctx,'prepareSwarm',{...turn,id},authority);
  assert.ok(token);
  await sessions.invoke(ctx,'cancelSwarm',{token},authority);
  await assert.rejects(send({id,swarmApproval:token}),/approval changed/);
  await sessions.invoke(ctx,'lowerAccess',{id,projectId:turn.projectId,access:'workspace_write'},authority);
  await assert.rejects(send({id}),/canceled/);
});

test('Swarm continue recovers a failed goal, reuses Full access and repairs an empty plan once',async t=>{
  const empty={content:JSON.stringify({tasks:[]})};
  const {ctx,path,sessions,wait,requests}=await setup(t,[
    empty,empty,empty,
    {content:JSON.stringify({brief:'finish',tasks:[{id:'change',files:['a.js'],goal:'Update value'}]})},
    call('read_file',{path:'a.js'}),call('edit_file',{path:'a.js',before:'1',after:'2'}),{content:'Done'},
    {content:JSON.stringify({pass:true,summary:'Verified'})},
  ]);
  writeFileSync(join(path,'a.js'),'const x = 1;\n');
  const approvals=[];
  const authority={grants:new Map(),current:()=>true,confirm:async info=>{approvals.push(info.prompt);return true;}};
  const send=args=>sessions.invoke(ctx,'send',{...turn,swarm:true,access:'full_access',...args},authority);
  const {id}=await send({prompt:'Finish the orbital calendar.'});
  await wait(id,'error');
  assert.equal(requests.length,2);
  // The composer resets its toggle after sending the first prompt.
  await send({id,swarm:false,prompt:'continue'});
  const result=await wait(id,'idle');
  assert.deepEqual(approvals,["Finish the orbital calendar."]);
  assert.match(JSON.stringify(requests[2]),/orbital calendar/);
  assert.ok(requests[2].tools.some(t=>t.function.name==="search_session"));
  assert.match(JSON.stringify(requests[3]),/Correct your previous plan/);
  assert.equal(result.swarm.phase,'Applied');
  assert.equal(readFileSync(join(path,'a.js'),'utf8'),'const x = 2;\n');
});

test('child assignments carry scoped context, keep their own title and persist organization',async t=>{
  const {invoke,wait,requests}=await setup(t,[{content:'Parent done'},{content:'Child done'}]);
  const {id}=await invoke('send',{...turn,prompt:'Investigate the calendar'});
  await wait(id,'idle');
  for(const opts of [{projectId:'sub'},{providerId:'remote'},{id}])
    await assert.rejects(invoke('send',{...turn,parentId:id,...opts}));
  const child=await invoke('send',{...turn,parentId:id,prompt:'Trace date parsing'});
  const result=await wait(child.id,'idle');
  assert.equal(result.parentId,id);
  assert.equal(result.title,'Trace date parsing');
  assert.match(requests.at(-1).messages[0].content,/Investigate the calendar/);
  assert.ok(requests.at(-1).messages[0].content.includes(id));
  assert.match(requests.at(-1).messages[0].content,/"event":0/);
  for(const field of ['pinned','archived']){
    await invoke('organize',{id:child.id,field,value:true});
    assert.equal((await invoke('thread',{id:child.id}))[field],true);
  }
  await assert.rejects(invoke('organize',{id,field:'access',value:true}));
});

test('Code reaches approved tools through the same assistant gateway and does not expose credentials',async t=>{
  const {ctx,invoke,wait,requests}=await setup(t,[
    call('switchyard',{connection:'calendar',tool:'today',args:{}}),{content:'Resolved.'}
  ]);
  let calls=0;
  ctx.cx={codeList:async who=>{
    assert.equal(who,'assistant');
    return [{id:'calendar',tools:[{name:'today',readOnly:true}]}];
  },use:async q=>{
    assert.equal(q.who,'assistant');
    assert.equal(q.readOnly,true);
    calls++;
    return {ok:true,text:'Calendar event'};
  }};
  const {id}=await invoke('send',turn);
  await wait(id,'idle');
  assert.equal(calls,1);
  assert.match(JSON.stringify(requests[1]),/Calendar event/);
});

test('stop here and give me a final report cancels in-flight work without spawning a writer',async t=>{
  const {invoke,requests}=await setup(t,[res=>res.writeHead(200)]);
  const {id}=await invoke('send',turn);
  for(let i=0;i<400 && !requests.length;i++) await delay(10);
  await invoke('steer',{id,text:'Progress report'});
  const progress=await invoke('thread',{id});
  assert.equal(progress.state,'running');
  assert.equal(progress.events.at(-1).name,'progress');
  await invoke('steer',{id,text:'Stop here and give me a final report'});
  const thread=await invoke('thread',{id});
  assert.equal(thread.state,'stopped');
  assert.equal(thread.report.final,true);
  assert.match(thread.events.at(-1).text,/Final report/);
  assert.equal(requests.length,1);
});

test('a report on an existing session needs no provider, confirmation or patch',async t=>{
  const {invoke,requests,wait}=await setup(t,[{content:'Verified the search field.'}]);
  const {id}=await invoke('send',turn);
  await wait(id,'idle');
  await invoke('send',{...turn,id,swarm:true,access:'full_access',prompt:'Stop here and give me a final report'});
  const detail=await invoke('thread',{id});
  assert.equal(detail.state,'idle');
  assert.match(detail.events.at(-1).text,/Verified the search field/);
  assert.equal(detail.report.final,true);
  assert.equal(requests.length,1);
});

test('previous failed no-patch reports recover their saved excerpt without fabricating edits',async()=>{
  const {request,finish}=await import('../electron/code-report.cjs');
  assert.equal(request('Build an app and give me a final report'),undefined);
  const thread={state:'error',title:'Test game',checkpoint:{goal:'Stop here and give me a final report',completed:[]},
    swarm:{phase:'Failed',nodes:[{role:'worker',result:'Found three levels.'}]},
    events:[{type:'error',text:'Workers produced no changes to review.'}]};
  finish(thread,'Final report',1);
  assert.match(thread.events.at(-1).text,/Found three levels/);
  assert.equal(thread.state,'idle');
  assert.equal(thread.swarm,undefined);
  finish(thread,'Final report',2);
  assert.equal(thread.events.at(-1).text,thread.events.at(-3).text);
});

test('Swarm dispatch includes detailed design and backend skills and a local final report needs no further call',async t=>{
  const {ctx,path,sessions,wait,requests}=await setup(t,[
    {content:JSON.stringify({brief:'dashboard',tasks:[{id:'ui',files:['app.tsx'],goal:'Update the frontend dashboard'}]})},
    call('read_file',{path:'app.tsx'}),call('edit_file',{path:'app.tsx',before:'1',after:'2'}),{content:'Updated'},
    {content:JSON.stringify({pass:true,summary:'Checked the dashboard. '+'evidence '.repeat(90)+'Last line.'})}
  ]);
  writeFileSync(join(path,'app.tsx'),'export const count=1;\n');
  const authority={grants:new Map(),current:()=>true,confirm:async()=>true};
  const send=args=>sessions.invoke(ctx,'send',{...turn,swarm:true,access:'full_access',...args},authority);
  const {id}=await send({prompt:'Update the full-stack dashboard, backend APIs and SQL database.'});
  await wait(id,'idle');
  assert.doesNotMatch(requests[0].messages[0].content,/explore three structurally distinct compositions/);
  const instructions=requests[1].messages[0].content;
  assert.match(instructions,/explore three structurally distinct compositions/);
  for(const pattern of [/Tangerine/,/Art direction/,/Data graphics/,/Service architecture/,/Data integrity/]) assert.match(instructions,pattern);
  const before=requests.length;
  await send({id,prompt:'Stop here and give me a final report'});
  const result=await wait(id,'idle');
  assert.equal(requests.length,before);
  assert.equal(result.swarm.phase,'Applied');
  assert.match(result.events.at(-1).text,/Checked the dashboard.*Last line/);
  assert.deepEqual(result.report.files,['app.tsx']);
});

test("automatic import stores a private copy with logs, then continues with chat context only",async t=>{
  const {s,config,ctx,path,requests}=await setup(t,[{content:"Welcome back"}]);
  const dir=join(s.home,".codex","sessions","2026","01","01");
  mkdirSync(dir,{recursive:true});
  const file=join(dir,"rollout-a.jsonl");
  const data=[{type:"session_meta",payload:{cwd:path}},
    {type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text:"Build a lunar clock"}]}},
    {type:"response_item",payload:{type:"function_call_output",output:"log-only-text token=private-test"}},
    {type:"response_item",payload:{type:"message",role:"assistant",content:[{type:"output_text",text:"The dial is ready."}]}},
    ...['{"type":"send_user_message_question_reply","answer":"private-answer"}','Approval: private-approval','</image>','Continue']
      .map(text=>({type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text}]}}))].map(x=>JSON.stringify(x)).join("\n");
  writeFileSync(file,data);
  const {symlinkSync}=await import("node:fs");
  symlinkSync(file,join(dir,"rollout-link.jsonl"));
  const service=create({...config,importHome:s.home});
  t.after(()=>service.shutdown());
  const call=(op,args)=>service.invoke(ctx,op,args);
  await call("importSources");
  const rows=await call("importList",{key:":local"});
  assert.equal(rows.length,1);
  assert.equal(rows[0].cwd,path);
  assert.equal(rows[0].title,"Build a lunar clock");
  await assert.rejects(call("importSession",{...turn,token:file}));
  const args={...turn,token:rows[0].token};
  const {id}=await call("importSession",args);
  assert.equal((await call("importSession",args)).id,id);
  assert.equal(requests.length,0);
  assert.equal(readFileSync(file,"utf8"),data);
  const again=create(config);
  t.after(()=>again.shutdown());
  const saved=await again.invoke(ctx,"thread",{id});
  assert.equal(saved.state,"idle");
  const search=await again.invoke(ctx,"recall",{id,providerId:turn.providerId,projectId:turn.projectId,action:"search",q:"lunar clock"});
  assert.equal(search.rows[0].n,0);
  assert.match(saved.events[1].text,/log-only-text token=\[redacted\]/);
  await again.invoke(ctx,"send",{...turn,id,prompt:"Continue"});
  for(let n=0;n<500 && !requests.length;n++) await delay(10);
  assert.match(JSON.stringify(requests[0]),/lunar clock/);
  assert.match(JSON.stringify(requests[0]),/dial is ready/);
  assert.ok(requests[0].messages.some(m=>m.content.includes('"handoff"') && m.content.includes('"event":0')));
  assert.doesNotMatch(JSON.stringify(requests[0]),/log-only-text|private-answer|private-approval|<\/image>/);
  assert.match(saved.events[3].text,/private-answer/);
  await again.shutdown();
  await service.shutdown();
});

test("a first import with no project grants opens a dedicated chat without Finder",async t=>{
  const {s,config,ctx,requests}=await setup(t,[]);
  const {createProjects}=await import('../electron/code-projects.cjs');
  const projects=createProjects({userData:config.userData,dialog:{showOpenDialog:()=>assert.fail('Unexpected Finder prompt')}});
  const archive=join(s.home,'.claude','projects','demo');
  mkdirSync(archive,{recursive:true});
  writeFileSync(join(archive,'demo.jsonl'),JSON.stringify({type:'user',cwd:join(s.home,'deleted'),message:{role:'user',content:'Archive example'}}));
  const service=create({...config,projects,importHome:s.home});
  t.after(()=>service.shutdown());
  const ask=(op,args)=>service.invoke(ctx,op,args);
  await ask('importSources');
  const [{token}]=await ask('importList',{key:':local'});
  assert.equal(await ask('importTarget',{token}),null);
  assert.deepEqual(await projects.list(ctx),[]);
  const imported=await ask('importSession',{token,providerId:'local'});
  assert.equal(imported.title,'Archive example');
  assert.equal((await projects.get(ctx,imported.projectId)).id,imported.projectId);
  assert.equal(requests.length,0);
  await service.shutdown();
});

for (const missing of [false,true]) test('Stop during review, restart Code and Continue restores the actual merged files without repeating work, missing board '+missing,{timeout:90000},async t=>{
  let started;
  const reviewing=new Promise(resolve=>{started=resolve;});
  const {ctx,path,config,sessions,invoke,requests,wait}=await setup(t,[
    {content:JSON.stringify({brief:'change',tasks:[{id:'edit',files:['a.js'],goal:'Change value'}]})},
    call('read_file',{path:'a.js'}),call('edit_file',{path:'a.js',before:'1',after:'2'}),{content:'Edited'},
    ()=>started(),
    {content:JSON.stringify({pass:true,summary:'Verified'})},
  ]);
  writeFileSync(join(path,'a.js'),'const x = 1;\n');
  const authority={grants:new Map(),current:()=>true,confirm:async()=>true};
  const args={...turn,access:'full_access',swarm:true};
  const appRefs=[{id:'test-drive',handle:'Drive',connectedAt:'original'}];
  ctx.cx={codeList:async()=>[{...appRefs[0],name:'Drive',tools:[{name:'list',readOnly:true}]}]};
  const {id}=await sessions.invoke(ctx,'send',{...args,prompt:'Check @Drive and change value',appRefs},authority);
  await reviewing;
  await invoke('stop',{id});
  const stopped=await wait(id,'stopped');
  assert.match(stopped.events.at(-1).text,/saved privately/);
  assert.equal(readFileSync(join(path,'a.js'),'utf8'),'const x = 1;\n');
  await sessions.shutdown();
  if(missing){
    const {readdirSync}=await import('node:fs');
    const dir=join(config.userData,'code');
    const file=join(dir,readdirSync(dir)[0],'threads',id+'.json');
    const saved=JSON.parse(readFileSync(file,'utf8'));
    delete saved.swarm;
    writeFileSync(file,JSON.stringify(saved));
  }
  const next=create(config);
  try {
    const before=requests.length;
    await next.invoke(ctx,'send',{...args,swarm:false,id,prompt:missing?'continue, move on':'Continue'},authority);
    let result;
    for(let i=0;i<1500;i++){
      result=await next.invoke(ctx,'thread',{id});
      if(result.state!=='running') break;
      await delay(20);
    }
    assert.equal(result.swarm.phase,'Applied',JSON.stringify(result.events.slice(-2)));
    assert.equal(requests.length,before+1);
    if(!missing)assert.deepEqual(result.swarm.appRefs,appRefs);
    if(!missing)assert.match(JSON.stringify(requests.at(-1)),/test-drive/);
    assert.equal(readFileSync(join(path,'a.js'),'utf8'),'const x = 2;\n');
  } finally { await next.shutdown(); }
});

test('live profile is validated and switches at dispatch boundaries in both directions',async t=>{
  const ask=()=>call('ask_founder',{question:'Ready?'});
  const {sessions,invoke,ctx,wait,requests}=await setup(t,[ask(),ask(),{content:'Finished.'}]);
  const {id}=await invoke('send',turn);
  const auth={current:()=>true,confirmProfile:async()=>true};
  const select=(model,extra={})=>sessions.invoke(ctx,'profile',{...turn,id,model,...extra},auth);
  const answer=async()=>invoke('answer',{id,questionId:(await wait(id,'waiting')).question.id,value:'yes'});
  await wait(id,'waiting');
  assert.equal(await select('small',{providerId:'remote'}),'turn');
  await assert.rejects(select('unknown'),/model/);
  await assert.rejects(select('big',{reasoningEffort:'bogus'}),/thinking/);
  await assert.rejects(select('big',{projectId:'sub'}),/changed/);
  assert.equal(await select('big',{agentId:'harriet-stone'}),'call');
  await answer();
  await wait(id,'waiting');
  assert.equal(await select('small'),'call');
  await answer();
  await wait(id,'idle');
  assert.deepEqual(requests.map(r=>r.model),['small','big','small']);
  assert.match(requests[1].messages[0].content,/Harriet Stone/);
  assert.doesNotMatch(requests[2].messages[0].content,/Harriet Stone/);
});

test('connection mention targets one account, obtains approval, calls the service and checks the result',async t=>{
  const {ctx,sessions,invoke,wait,requests}=await setup(t,[
    call('switchyard',{}),
    call('switchyard',{connection:'supabase-demo',tool:'create_table',args:{table:'profiles'}}),
    call('switchyard',{connection:'supabase-demo',tool:'list_tables',args:{}}),
    {content:'Profiles verified.'}
  ]);
  const refs=[{id:'supabase-demo',handle:'Supabase',connectedAt:'test-account'}];
  const calls=[];
  ctx.cx={codeList:async()=>['supabase-demo','other-account'].map(id=>({id,name:'Supabase',connectedAt:'test-account',
    tools:[{name:'create_table',readOnly:false},{name:'list_tables',readOnly:true}]})),
    use:async input=>{calls.push(input);return {ok:true,text:'profiles'};}};
  const {id}=await sessions.invoke(ctx,'send',{...turn,prompt:'Add auth with @Supabase',appRefs:refs,access:'full_access'},
    {grants:new Map(),current:()=>true,confirm:async()=>true});
  const {question}=await wait(id,'waiting');
  assert.match(question.title,/supabase-demo.*create_table/);
  assert.equal(calls.length,0);
  assert.match(JSON.stringify(requests[0]),/supabase-demo/);
  assert.doesNotMatch(JSON.stringify(requests[1]),/other-account|test-account/);
  await invoke('answer',{id,questionId:question.id,value:'allow'});
  const result=await wait(id,'idle');
  assert.deepEqual(calls.map(x=>[x.connection,x.readOnly,x.expectedAccount]),[['supabase-demo',false,'test-account'],['supabase-demo',true,'test-account']]);
  assert.match(result.events.at(-1).text,/Profiles verified/);
});

test('offline connection keeps the isolated local swarm running and reports setup',async t=>{
  const {ctx,path,sessions,wait}=await setup(t,[
    {content:JSON.stringify({brief:'change',tasks:[{id:'edit',files:['a.js'],goal:'Edit with local tests'}]})},
    call('read_file',{path:'a.js'}),call('edit_file',{path:'a.js',before:'1',after:'2'}),{content:'Edited'},
    {content:JSON.stringify({pass:false,localPass:true,repairs:[],externalSetup:['Select the workspace and enable sign-in.'],summary:'Local change checked'})}
  ]);
  writeFileSync(join(path,'a.js'),'const x = 1;\n');
  ctx.cx={codeList:async()=>{throw Error('account unavailable');}};
  const appRefs=[{id:'db',handle:'Data',connectedAt:'original'}];
  const authority={grants:new Map(),current:()=>true,confirm:async()=>true};
  const {id}=await sessions.invoke(ctx,'send',{...turn,prompt:'Check @Data and change value',appRefs,access:'full_access',swarm:true},authority);
  const result=await wait(id,'idle');
  assert.equal(result.swarm.phase,'Applied');
  assert.equal(readFileSync(join(path,'a.js'),'utf8'),'const x = 2;\n');
  assert.match(result.events.at(-1).text,/Select the workspace.*reconnect/s);
});

test('snapshot recovery keeps the chat, changes folder only through the picker and reconfirms Continue',async t=>{
  const {ctx,path,sessions,wait,requests}=await setup(t,[]);
  mkdirSync(join(path,'.git'));
  const auth={current:()=>true,grants:new Map(),confirm:async()=>true,pickFolder:async()=>null};
  const send=args=>sessions.invoke(ctx,'send',{...turn,access:'full_access',...args},auth);
  const {id}=await send({prompt:'Polish the timeline',swarm:true});
  const failed=await wait(id,'error');
  assert.equal(failed.swarm.peak,0);
  const change=()=>sessions.invoke(ctx,'retarget',{id,projectId:'demo'},auth);
  assert.equal(await change(),null);
  auth.pickFolder=async()=>({id:'sub'});
  const moved=await change();
  assert.equal(moved.projectId,'sub');
  assert.equal(moved.access,'read_only');
  assert.equal(auth.grants.has(id),false);
  await assert.rejects(change(),/before planning/);
  let approval;
  auth.confirm=async info=>{approval=info;return false;};
  await assert.rejects(send({id,projectId:'sub',prompt:'Continue'}),/canceled/);
  assert.equal(approval.project.path,join(path,'sub'));
  assert.match(approval.prompt,/Polish the timeline/);
  assert.ok(approval.swarm);
  assert.equal(requests.length,0);
});

test('Full access survives a fresh Code host only for its approved session until downgraded',async t=>{
  const {ctx,config,sessions,wait,requests}=await setup(t,[{content:'First.'},{content:'Second.'}]);
  const full={...turn,access:'full_access'};
  const original={current:()=>true,grants:new Map(),confirm:async()=>true};
  const {id}=await sessions.invoke(ctx,'send',full,original);
  await wait(id,'idle');
  await sessions.shutdown();
  const host=create(config);
  t.after(()=>host.shutdown());
  const auth={current:()=>true,grants:new Map(),confirm:async()=>false};
  const invoke=(op,args)=>host.invoke(ctx,op,args,auth);
  for(const op of ['thread','threadSummary']) assert.equal((await invoke(op,{id})).access,'full_access');
  const token=await invoke('prepareSwarm',{...turn,id});
  assert.ok(token);
  assert.equal(await invoke('prepareSwarm',{...turn,id,model:'big'}),null);
  assert.equal(await invoke('prepareSwarm',turn),null);
  await assert.rejects(invoke('send',full),/canceled/);
  await assert.rejects(invoke('send',{...full,id,model:'big'}),/canceled/);
  await invoke('send',{...full,id});
  for(let n=0;n<500 && (await invoke('thread',{id})).state==='running';n++) await delay(10);
  assert.equal(requests.length,2);
  await assert.rejects(invoke('lowerAccess',{id,projectId:turn.projectId,access:'full_access'}),/Cannot change/);
  await invoke('lowerAccess',{id,projectId:turn.projectId,access:'read_only'});
  assert.equal((await invoke('thread',{id})).access,'read_only');
  assert.equal(await invoke('prepareSwarm',{...turn,id}),null);
  await assert.rejects(invoke('send',{...full,id}),/canceled/);
});

test('live guidance carries two screenshots and text through a pending model response',async t=>{
  let finish;
  const {s,invoke,requests,wait}=await setup(t,[res=>{
    finish=()=>res.end(JSON.stringify({choices:[{message:{content:'First pass'},finish_reason:'stop'}]}));
  },{content:'Updated icons'}]);
  s.go();
  const {id}=await invoke('send',turn);
  for(let i=0;i<400&&!finish;i++) await delay(10);
  const image=Uint8Array.from([137,80,78,71,13,10,26,10,0]);
  await invoke('steer',{id,text:'Use the right icons',attachments:[{name:'old.png',image},{name:'new.png',image},{name:'spec.txt',text:'use outlined icons'}]});
  assert.equal(requests.length,1);
  finish();
  const result=await wait(id,'idle');
  assert.equal(result.events.at(-1).text,'Updated icons');
  const blocks=requests[1].messages.at(-1).content;
  assert.match(blocks[0].text,/use outlined icons/);
  assert.equal(blocks.filter(x=>x.type==='image_url').length,2);
  assert.doesNotMatch(JSON.stringify(result),/data:image/);
});

test('a separate follow-up waits for work to finish and starts automatically in the same session',async t=>{
  let finish;
  const {s,invoke,requests,wait}=await setup(t,[res=>{
    finish=()=>res.end(JSON.stringify({choices:[{message:{content:'First pass'},finish_reason:'stop'}]}));
  },{content:'Second pass'}]);
  s.go();
  const {id}=await invoke('send',turn);
  for(let i=0;i<400&&!finish;i++) await delay(10);
  await invoke('steer',{id,text:'/next Write the documentation'});
  assert.equal(requests.length,1);
  finish();
  for(let i=0;i<500 && requests.length<2;i++) await delay(10);
  assert.equal(requests.length,2);
  const result=await wait(id,'idle');
  assert.equal(result.events.at(-1).text,'Second pass');
  assert.match(JSON.stringify(requests[1].messages),/Write the documentation/);
  assert.ok(result.events.some(e=>e.type==='assistant' && e.text==='First pass'));
});

test('a nested writer appears immediately, waits for the parent, and accepts guidance',async t=>{
  let finish;
  const {s,invoke,requests,wait}=await setup(t,[res=>{
    finish=()=>res.end(JSON.stringify({choices:[{message:{content:'Parent done'},finish_reason:'stop'}]}));
  },{content:'Child done'}]);
  s.go();
  const edit={...turn,access:'workspace_write'};
  const parent=await invoke('send',edit);
  for(let i=0;i<400&&!finish;i++) await delay(10);
  const child=await invoke('send',{...edit,parentId:parent.id,prompt:'Update the landing page'});
  const queued=await invoke('thread',{id:child.id});
  assert.equal(queued.parentId,parent.id);
  assert.equal(queued.queuedForEdits,true);
  await invoke('steer',{id:child.id,text:'Use blue'});
  const stopped=await invoke('send',{...edit,parentId:parent.id,prompt:'Cancel this'});
  await invoke('stop',{id:stopped.id});
  assert.equal(requests.length,1);
  finish();
  const done=await wait(child.id,'idle');
  assert.equal(done.queuedForEdits,undefined);
  assert.equal(done.events.at(-1).text,'Child done');
  assert.equal(requests.length,2);
  assert.match(JSON.stringify(requests[1]),/Use blue/);
});

test('two lookups answer inline, including after reopening the session',async t=>{
  const {invoke,path,wait,sessions,config,ctx}=await setup(t,[
    call('read_file',{path:'today.txt'}),call('read_file',{path:'tomorrow.txt'}),
    {content:'Rain, then clear skies.'},
  ]);
  writeFileSync(join(path,'today.txt'),'Rain');
  writeFileSync(join(path,'tomorrow.txt'),'Clear');
  const {id}=await invoke('send',{...turn,prompt:"What's the weather in St. Louis?"});
  const reply=await wait(id,'idle');
  assert.equal(reply.events.filter(e=>e.type==='tool').length,2);
  assert.equal(reply.events.at(-1).text,'Rain, then clear skies.');
  assert.equal(reply.report,undefined);
  await sessions.shutdown();
  const reopened=create(config);
  t.after(()=>reopened.shutdown());
  assert.equal((await reopened.invoke(ctx,'thread',{id})).report,undefined);
});

test('report presentation follows completed work, including legacy turns',async()=>{
  const {present}=await import('../electron/code-report.cjs');
  const lookup={goal:'Check the forecast',seconds:110,actions:21,files:[]};
  assert.equal(present(lookup),false);
  assert.equal(present({...lookup,card:{}}),false);
  assert.equal(present({...lookup,files:['app.tsx']}),true);
  assert.equal(present(lookup,{phase:'Applied'}),true);
  assert.equal(present(lookup,{phase:'Failed'}),false);
  assert.equal(present({...lookup,final:true}),true);
});

test('auto routing falls back only to an approved loopback before dispatch and records the actual route',async t=>{
  const {invoke,config,wait,requests}=await setup(t,[{content:'Local answer.'}]);
  const {sources}=await config.hx.engineForSession();
  sources.local.keyless=true;
  sources.remote.catalogueError=true;
  const args={...turn,providerId:'remote',routing:'auto',prompt:'What is this?'};
  await assert.rejects(invoke('send',args),/No authorized route/);
  assert.equal(requests.length,0);
  const {id}=await invoke('send',{...args,localFallback:true});
  const result=await wait(id,'idle');
  assert.equal(result.providerId,'local');
  assert.equal(requests.length,1);
  assert.ok(result.events.some(e=>e.text?.includes('Approved local fallback')));
  await assert.rejects(invoke('send',{...args,id,localFallback:true}),/No authorized route/);
});

test('Code exposes actionable managed agent failures before a send or Mega Cook opens a thread',async t=>{
  const {invoke,config}=await setup(t,[]);
  const engine=await config.hx.engineForSession();
  const source=engine.sources.other;
  source.managed=true;
  const args={...turn,providerId:'other',model:'',access:'workspace_write'};
  for(const readiness of ['needs sign-in','unavailable']){
    source.readiness=readiness;
    source.error='private diagnostic';
    for(const op of ['send','prepareSwarm'])await assert.rejects(invoke(op,args),/Sign in|Retry in Models/);
    const state=await invoke('state');
    assert.equal(state.threads.length,0);
    assert.equal(state.providers.find(p=>p.id==='other').readiness,readiness);
    assert.ok(!JSON.stringify(state).includes(source.error));
  }
  source.readiness='session ready';
  assert.equal((await invoke('state')).providers.find(p=>p.id==='other').readiness,'session ready');
});

test('team grant cannot be replayed for a different model, missing member or ordinary chat',async t=>{
  const {ctx,sessions,requests}=await setup(t,[]);
  const authority={current:()=>true,grants:new Map(),confirm:async info=>{
    assert.equal(info.swarm.labels.length,2);
    assert.ok(!JSON.stringify(info).includes('fixture-secret'));
    return true;
  }};
  const roster=[{providerId:'remote',model:'small'}];
  const prepare=roster=>sessions.invoke(ctx,'prepareSwarm',{...turn,roster},authority);
  await assert.rejects(prepare([{providerId:'local',model:'small'}]),/different model/);
  await assert.rejects(prepare([{providerId:'disabled',model:'small'}]),/unavailable/);
  await assert.rejects(prepare([{...roster[0],reasoningEffort:'ultra'}]),/thinking level/);
  const swarmApproval=await prepare(roster);
  const send=(roster,swarm=true)=>sessions.invoke(ctx,'send',{...turn,roster,swarm,swarmApproval,access:'full_access'},authority);
  await assert.rejects(send([{providerId:'remote',model:'big'}]),/approval changed/);
  await assert.rejects(send(undefined),/approval changed/);
  await assert.rejects(send(roster,false),/Mega Cook/);
  assert.equal(requests.length,0);
});

test('one Mega Cook send survives all four worker faults through the desktop transport',async t=>{
  const task={id:'impl',files:['src/first.js','src/next.js'],goal:'Write both modules',depends:[]};
  const truncate=res=>{
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:'partial'},finish_reason:'length'}],
      usage:{prompt_tokens:4,completion_tokens:1}}));
  };
  const replies=[
    {content:JSON.stringify({brief:'Two modules',tasks:[task]})},
    call('edit_file',{path:'src/first.js',before:'',after:'module.exports=42;'}),
    truncate,truncate,truncate,
    ...Array.from({length:3},()=>call('not_available',{})),
    ...Array.from({length:6},()=>call('read_file',{path:'other/parallel.js'})),
    call('edit_file',{path:'src/next.js',before:'',after:'module.exports=43;'}),
    {content:'Both modules written.'},
    {content:JSON.stringify({pass:true,summary:'Reviewed both files.'})},
  ];
  const {ctx,path,sessions,wait}=await setup(t,replies);
  let approvals=0;
  const {id}=await sessions.invoke(ctx,'send',{...turn,prompt:'Create both modules',swarm:true,access:'full_access'},
    {grants:new Map(),current:()=>true,confirm:async()=>{approvals++;return true;}});
  // This integration case creates and verifies multiple real Git worktrees.
  const result=await wait(id,'idle',60000);
  assert.equal(approvals,1);
  assert.equal(result.swarm.phase,'Applied');
  assert.equal(replies.length,0);
  assert.equal(readFileSync(join(path,'src/first.js'),'utf8'),'module.exports=42;');
  assert.equal(readFileSync(join(path,'src/next.js'),'utf8'),'module.exports=43;');
});

test('native chat corrections govern local API history and both recall tools across restart',async t=>{
  const {sessions,invoke,ctx,config,wait,requests}=await setup(t,[
    {content:'Noted.'},call('search_session',{query:'lunar'}),call('session_range',{first:0,last:1}),
    {content:'Recalled.'},{content:'Excluded.'},{content:'Switched.'}
  ]);
  const {id}=await invoke('send',{...turn,prompt:'Use solar instead.'});
  await wait(id,'idle');
  const scope={id,projectId:turn.projectId,providerId:turn.providerId};
  await assert.rejects(invoke('recall',{...scope,action:'search',projectId:'sub'}));
  await assert.rejects(invoke('recall',{...scope,action:'search',providerId:'remote'}));
  const row=(await invoke('recall',{...scope,action:'inspect',n:0})).rows[0];
  await invoke('recall',{...scope,action:'correct',n:0,hash:row.hash,value:'Use lunar instead.'});
  const corrections=await invoke('recall',{...scope,action:'search',filter:'corrections'});
  assert.equal(corrections.rows[0].text,'Use lunar instead.');
  assert.ok(Number.isSafeInteger(corrections.rows[0].at));
  assert.equal(corrections.coverage.through,corrections.coverage.total);
  await assert.rejects(invoke('recall',{...scope,action:'coverage',providerId:'remote'}));
  await invoke('recall',{...scope,action:'rebuild'});
  await sessions.shutdown();
  let next=create(config);
  t.after(()=>next.shutdown());
  const send=async providerId=>{
    await next.invoke(ctx,'send',{...turn,id,providerId,prompt:'Check the choice'});
    for(let i=0;i<500;i++){
      const detail=await next.invoke(ctx,'thread',{id});
      if(detail.state==='idle')return detail;
      assert.equal(detail.state,'running');
      await delay(10);
    }
    assert.fail('Turn timed out');
  };
  const detail=await send('local');
  for(const i of [1,2,3]){
    assert.match(JSON.stringify(requests[i].messages),/lunar/);
    assert.doesNotMatch(JSON.stringify(requests[i].messages),/solar/);
  }
  for(const i of [2,3])assert.match(requests[i].messages.at(-1).content,/lunar/);
  assert.doesNotMatch(JSON.stringify(detail.events.filter(e=>e.type==='tool')),/lunar/);
  await next.invoke(ctx,'recall',{...scope,action:'exclude',n:0,hash:row.hash,value:true});
  assert.deepEqual((await next.invoke(ctx,'recall',{...scope,action:'search',filter:'corrections'})).rows,[]);
  await next.invoke(ctx,'recall',{...scope,action:'rebuild'});
  await next.shutdown();
  next=create(config);
  await send('local');
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/lunar|solar/);
  await send('remote');
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/lunar|solar|Noted|Recalled/);
  await assert.rejects(next.invoke(ctx,'recall',{...scope,action:'search'}));
});

test('Mega Cook reports a real verification restriction before any model dispatch',async t=>{
  const {sessions,ctx,wait,requests}=await setup(t,[]);
  const auth={grants:new Map(),current:()=>true,confirm:async()=>true};
  const {id}=await sessions.invoke(ctx,'send',{...turn,access:'full_access',swarm:true,prompt:'Edit the project. Do not run tests.'},auth);
  const failed=await wait(id,'error');
  assert.equal(failed.events.at(-1).name,'mega-preflight');
  assert.match(failed.events.at(-1).text,/verify changes/);
  assert.equal(failed.recovery,undefined);
  assert.equal(failed.swarm.peak,0);
  assert.equal(requests.length,0);
});

test('a hidden learned preference stays out of side chats and fresh project turns',async t=>{
  const {invoke,wait,requests}=await setup(t,[{content:'Saved.'},{content:'Child.'},{content:'Fresh.'}]);
  const {id}=await invoke('send',{...turn,prompt:'I prefer violet navigation.'});
  await wait(id,'idle');
  const scope={id,projectId:turn.projectId,providerId:turn.providerId,n:0};
  const {hash}=(await invoke('recall',{...scope,action:'inspect'})).rows[0];
  await invoke('recall',{...scope,action:'exclude',hash,value:true});
  for(const args of [{parentId:id},{}]){
    const child=await invoke('send',{...turn,...args,prompt:'Review navigation.'});
    await wait(child.id,'idle');
    assert.doesNotMatch(JSON.stringify(requests.at(-1)),/violet/);
  }
});

test('Mega Cook honors an earlier restriction on an unrelated request',async t=>{
  const {sessions,ctx,invoke,wait,requests}=await setup(t,[{content:'Understood.'}]);
  const {id}=await invoke('send',{...turn,prompt:'Never run tests.'});
  await wait(id,'idle');
  const auth={grants:new Map(),current:()=>true,confirm:async()=>true};
  await sessions.invoke(ctx,'send',{...turn,id,access:'full_access',swarm:true,prompt:'Update the clock.'},auth);
  const failed=await wait(id,'error');
  assert.equal(failed.events.at(-1).name,'mega-preflight');
  assert.equal(requests.length,1);
});

async function appendFixtureEvents(config,id,events){
  const {readdirSync}=await import('node:fs');
  const dir=join(config.userData,'code');
  const file=join(dir,readdirSync(dir)[0],'threads',id+'.json');
  const snapshot=JSON.parse(readFileSync(file,'utf8'));
  snapshot.events.push(...events);
  writeFileSync(file,JSON.stringify(snapshot));
}

test('side chat uses the indexed parent goal across pages and ignores imported envelopes',async t=>{
  const {invoke,wait,requests,config}=await setup(t,[{content:'Understood.'},{content:'Child reply.'}]);
  const {id}=await invoke('send',{...turn,prompt:'Build an orbital calendar.'});
  await wait(id,'idle');
  await appendFixtureEvents(config,id,[
    ...Array.from({length:600},()=>({type:'note',text:'Synthetic activity'})),
    {type:'user',text:'[{"questionItemId":"send_user_message_question_reply","answer":"hidden-answer"}]'},
    {type:'user',text:'Approval: hidden-action'},{type:'user',text:'<image>'},{type:'user',text:'Continue'}]);
  await invoke('rename',{id,title:'Paged parent'});
  assert.ok((await invoke('thread',{id})).earlier>0);
  const child=await invoke('send',{...turn,parentId:id,prompt:'Inspect the date parser.'});
  await wait(child.id,'idle');
  const wire=JSON.stringify(requests.at(-1).messages);
  assert.match(wire,/orbital calendar/);
  assert.doesNotMatch(wire,/hidden-answer|hidden-action|<image>|send_user_message_question_reply/);
});

test('retry without a plan honors the scoped original event and its override, never steering or approval',async t=>{
  const {sessions,ctx,invoke,config,wait,requests}=await setup(t,[]);
  const auth={grants:new Map(),current:()=>true,confirm:async()=>true};
  const send=args=>sessions.invoke(ctx,'send',{...turn,swarm:true,access:'full_access',...args},auth);
  const {id}=await send({prompt:'Build the sundial. Do not run tests.'});
  await wait(id,'error');
  await appendFixtureEvents(config,id,[{type:'user',text:'Only update spacing.',inTurn:true},
    {type:'user',text:'Approval: private choice'},{type:'user',text:'Continue'}]);
  const scope={id,projectId:'demo',providerId:'local',n:0};
  const {hash}=(await invoke('recall',{...scope,action:'inspect'})).rows[0];
  await invoke('recall',{...scope,action:'correct',hash,value:'Build the lunar clock.'});
  auth.grants=new Map();
  let approval;
  auth.confirm=async info=>{approval=info;return false;};
  // A different lead cannot inherit the original task. The correction
  // itself requires a fresh preview even with the original solo model.
  await assert.rejects(send({id,prompt:'Continue',model:'big'}),/Restore the original/);
  const retry=()=>send({id,prompt:'Continue'});
  await assert.rejects(retry(),/canceled/);
  assert.match(approval.prompt,/lunar clock/);
  assert.doesNotMatch(approval.prompt,/sundial|spacing|private choice/);
  await invoke('recall',{...scope,action:'exclude',hash,value:true});
  await assert.rejects(retry(),/Describe the task again/);
  assert.equal(requests.length,0);
});

test('live model switch defers smaller windows and same-ID provider changes even during a first turn',async t=>{
  const {ctx,config,invoke,sessions,wait,requests}=await setup(t,[
    call('ask_founder',{question:'Ready?'}),{content:'Finished.'},{content:'Fresh scope.'}]);
  const engine=await config.hx.engineForSession();
  const source=engine.sources.local;
  source.codeCatalogue=[{value:'small',contextWindow:32000},{value:'big',contextWindow:4096}];
  const {id}=await invoke('send',{...turn,prompt:'private sundial goal'});
  const {question}=await wait(id,'waiting');
  const select=model=>sessions.invoke(ctx,'profile',{...turn,id,model},{current:()=>true});
  assert.equal(await select('big'),'turn');
  source.baseUrl+='/another';
  assert.equal(await select('small'),'turn');
  source.baseUrl=source.baseUrl.slice(0,-8);
  source.owner='another-account';
  assert.equal(await select('small'),'turn');
  await invoke('answer',{id,questionId:question.id,value:'yes'});
  await wait(id,'idle');
  await invoke('send',{...turn,id,prompt:'Fresh request'});
  await wait(id,'idle');
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/sundial|Finished/);
});

test('bounded session inspections age out of the repeated action guard',async t=>{
  const reads=Array.from({length:4},()=>[call('search_session',{query:'calendar'}),
    ...Array.from({length:17},(_,first)=>call('session_range',{first,last:first}))]).flat();
  const {invoke,wait,requests}=await setup(t,[{content:'Ready'},...reads,{content:'Recovered.'}]);
  const {id}=await invoke('send',{...turn,prompt:'Use the calendar'});
  await wait(id,'idle');
  await invoke('send',{...turn,id,prompt:'Find the last choice.'});
  await wait(id,'idle',45000);
  assert.equal(requests.length,reads.length+2);
});

test('a failed planner can retry after restart only with the granted ordered team and original request',async t=>{
  const empty={content:JSON.stringify({tasks:[]})};
  const {ctx,sessions,wait,requests,config,invoke}=await setup(t,[{content:'Private reply.'},empty,empty,empty,empty]);
  const engine=await config.hx.engineForSession();
  const {id}=await invoke('send',{...turn,prompt:'Keep the amethyst notebook private.'});
  await wait(id,'idle');
  const roster=[{providerId:'remote',model:'small'},{providerId:'remote',model:'big'}];
  const auth={current:()=>true,grants:new Map(),confirm:async info=>{
    assert.equal(info.swarm.labels.length,3);
    return true;
  }};
  const args={...turn,id,access:'full_access'};
  await sessions.invoke(ctx,'send',{...args,swarm:true,roster,prompt:'Finish the orbital calendar.'},auth);
  const failed=await wait(id,'error');
  assert.equal(failed.swarm.nodes[0].status,'failed');
  assert.equal(requests.length,3);
  const n=failed.events.findIndex(e=>e.type==='user' && e.text==='Finish the orbital calendar.');
  assert.ok(n>0);
  await sessions.shutdown();
  const next=create(config);
  t.after(()=>next.shutdown());
  const authority={current:()=>true,grants:new Map(),confirm:async()=>assert.fail('Unexpected replacement grant')};
  const retry=(patch={})=>next.invoke(ctx,'send',{...args,prompt:'Continue',...patch},authority);
  for(const patch of [{model:'big'},{roster:[...roster].reverse()},{roster:roster.slice(1)},
    {roster:[{providerId:'local',model:'big'}]},{roster:[{...roster[0],reasoningEffort:'high'}]},
    {reasoningEffort:'high'}]){
    await assert.rejects(retry(patch),/Restore the original|thinking level/);
  }
  const remote=engine.sources.remote;
  for(const key of ['owner','baseUrl','binaryHash']){
    const value=remote[key];
    remote[key]='changed';
    await assert.rejects(retry(),/Restore the original/);
    remote[key]=value;
  }
  remote.codeCatalogue=[{value:'small',resolved:'different-version'}];
  await assert.rejects(retry(),/Restore the original/);
  delete remote.codeCatalogue;
  assert.equal(requests.length,3);
  // The ordinary composer drops its one-turn team selection.
  await retry();
  let result;
  for(let i=0;i<1500;i++){
    result=await next.invoke(ctx,'thread',{id});
    if(result.state!=='running')break;
    await delay(10);
  }
  assert.equal(result.state,'error');
  assert.equal(requests.length,5);
  for(const request of requests.slice(1)){
    assert.match(JSON.stringify(request.messages),/orbital calendar/);
    assert.doesNotMatch(JSON.stringify(request),/amethyst notebook|Private reply|search_session|session_range/);
  }
  const recall=options=>next.invoke(ctx,'recall',{id,n,projectId:'demo',providerId:'local',...options},authority);
  const {hash}=(await recall({action:'inspect'})).rows[0];
  await recall({action:'correct',hash,value:'Privately revised agenda.'});
  await assert.rejects(retry(),/Send the revised task explicitly/);
  await recall({action:'exclude',hash,value:true});
  await assert.rejects(retry(),/Describe the task again/);
  assert.equal(requests.length,5);
});

for(const mixed of [false,true])test('pre-plan legacy or revoked grants cannot authorize retry, mixed='+mixed,async t=>{
  const {ctx,sessions,wait,requests,config}=await setup(t,[]);
  const roster=mixed?[{providerId:'remote',model:'small'}]:undefined;
  const auth={current:()=>true,grants:new Map(),confirm:async()=>true};
  const send=options=>sessions.invoke(ctx,'send',{...turn,swarm:true,access:'full_access',...options},auth);
  const {id}=await send({roster,prompt:'Build a clock. Do not run tests.'});
  await wait(id,'error');
  auth.confirm=async()=>assert.fail('A missing grant requires explicit restatement');
  const retry=options=>send({id,prompt:'Retry',...options});
  if(!mixed)await assert.rejects(retry({roster:[{providerId:'remote',model:'small'}]}),/Restore the original/);
  const {readdirSync}=await import('node:fs');
  const dir=join(config.userData,'code');
  const file=join(dir,readdirSync(dir)[0],'threads',id+'.json.access');
  const grant=JSON.parse(readFileSync(file,'utf8'));
  assert.equal(grant.retry.seats.length,mixed?2:1);
  assert.doesNotMatch(JSON.stringify(grant),/fixture-secret|Build a clock|127\.0/);
  delete grant.retry;
  writeFileSync(file,JSON.stringify(grant));
  await assert.rejects(retry(),/Restore the original/);
  await sessions.invoke(ctx,'lowerAccess',{id,projectId:'demo',access:'read_only'},auth);
  await assert.rejects(retry(),/Restore the original/);
  assert.equal(requests.length,0);
});

test('supported effort changes cannot inherit a pre-plan grant on either seat',async t=>{
  const {ctx,sessions,wait,requests,config}=await setup(t,[]);
  const engine=await config.hx.engineForSession();
  engine.sources.deepseek={...engine.sources.local,id:'deepseek',
    codeCatalogue:['small','big'].map(value=>({value,efforts:['low','high']}))};
  const seat={providerId:'deepseek',model:'big',reasoningEffort:'low'};
  const auth={current:()=>true,grants:new Map(),confirm:async()=>true};
  const send=options=>sessions.invoke(ctx,'send',{...turn,providerId:'deepseek',reasoningEffort:'low',
    swarm:true,access:'full_access',roster:[seat],...options},auth);
  const {id}=await send({prompt:'Draft a calendar. Do not run tests.'});
  await wait(id,'error');
  const retry=options=>send({id,prompt:'Continue',...options});
  await assert.rejects(retry({reasoningEffort:'high'}),/Restore the original/);
  await assert.rejects(retry({roster:[{...seat,reasoningEffort:'high'}]}),/Restore the original/);
  assert.equal(requests.length,0);
});
