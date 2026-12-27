import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { create } from '../electron/code.cjs';
import continuity from '../electron/code-continuity.cjs';
import * as store from '../core/store.mjs';
import { scratch } from './helpers.mjs';

const turn = {projectId:'demo',providerId:'local',model:'small',access:'workspace_write',prompt:'Update the project'};
const call = (name,args) => ({tool_calls:[{id:'call_'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const ask = call('ask_founder',{question:'What next?'});
const done = {content:'Finished.'};
const empty = {text:'',activity:[]};

function setup(t,replies,checkWebsite) {
  const s = scratch(), ctx = {...s.opts,loc:s.opts,core:async()=>({store})};
  const userData = join(s.home,'profile'), project = join(s.home,'project'), other = join(s.home,'other');
  const hash = createHash('sha256').update(realpathSync(ctx.home)).digest('hex');
  const dir = join(userData,'code',hash), file = id=>join(dir,'threads',id+'.json');
  mkdirSync(project);
  mkdirSync(other);
  const local = {id:'local',kind:'key',enabled:true,models:['small'],baseUrl:'http://127.0.0.1:1/v1'};
  const sources = {local,remote:{...local,id:'remote'}};
  const requests = [];
  t.mock.method(globalThis,'fetch',async (_,request)=>{
    requests.push(JSON.parse(request.body));
    const message = await replies.shift();
    if (!message) return Response.json({error:'No reply'},{status:400});
    return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]});
  });
  let active=ctx;
  const config = {active:()=>active,canRun:()=>true,userData,checkWebsite,send:()=>{},
    hx:{engineForSession:async()=>({sources}),planPause:async()=>null},
    projects:{get:async(c,id)=>{
      if (!['demo','other'].includes(id)) throw Error('No grant');
      return {id,path:id==='demo'?project:other};
    }}};
  let sessions = create(config);
  const invoke = (op,args,authority)=>sessions.invoke(active,op,args,authority);
  const memory = (args={},authority)=>invoke('memory',{projectId:'demo',providerId:'local',...args},authority);
  const wait = async(id,state='idle')=>{
    for(let i=0;i<300;i++) {
      const thread = await invoke('thread',{id});
      if(thread.state===state) return thread;
      if(thread.state!=='running') assert.fail(JSON.stringify(thread.events.slice(-1)));
      await delay(10);
    }
    assert.fail('Timed out waiting for '+state);
  };
  const restart = async(id,snapshot)=>{
    await sessions.shutdown();
    if(snapshot) writeFileSync(file(id),snapshot);
    sessions = create(config);
  };
  t.after(async()=>{ await sessions.shutdown(); s.cleanup(); });
  return {dir,file,invoke,memory,wait,restart,local,project,requests,sources,
    switchCompany:away=>{active=away?{...ctx,home:other}:ctx;},
    forget:()=>sessions.forgetMemory(active,'demo')};
}

test('An interrupted edit resumes only on explicit request, in scope, with its original goal and steering',async t=>{
  const first = Promise.withResolvers();
  const {invoke,wait,requests,file,project,local,restart,switchCompany} = setup(t,[
    first.promise,call('edit_file',{path:'demo.js',before:'1',after:'2'}),ask,done,
  ]);
  writeFileSync(join(project,'demo.js'),'const hiddenSource = 1;');
  const {id} = await invoke('send',turn);
  await invoke('steer',{id,text:'Preserve the layout'});
  first.resolve(call('read_file',{path:'demo.js'}));
  await wait(id,'waiting');
  const snapshot = readFileSync(file(id));
  const persisted = JSON.parse(snapshot);
  assert.doesNotMatch(JSON.stringify(persisted.checkpoint),/hiddenSource|What next|before|after|permission|grant/);
  await restart(id,snapshot);
  const thread = await invoke('thread',{id});
  assert.equal(thread.state,'stopped');
  assert.equal(thread.question,null);
  assert.equal(thread.checkpoint,undefined);
  assert.equal(thread.continuityScope,undefined);
  assert.equal(thread.recovery.goal,turn.prompt);
  assert.deepEqual(thread.recovery.directions,['Preserve the layout']);
  assert.deepEqual(thread.recovery.completed,['read_file demo.js','edit_file demo.js']);
  assert.deepEqual(thread.recovery.pending,['ask_founder']);
  assert.equal(thread.events.find(e=>e.name==='ask_founder').status,'stopped');
  assert.doesNotMatch(JSON.stringify(await invoke('state')),/checkpoint|recovery|Preserve the layout/);
  assert.equal(requests.length,3);
  const resume = opts=>invoke('resume',{...turn,id,...opts});
  await assert.rejects(resume({projectId:'other'}),/unfinished/);
  await assert.rejects(resume({providerId:'remote'}),/unfinished/);
  const endpoint = local.baseUrl;
  local.baseUrl+='-changed';
  await assert.rejects(resume({}),/provider changed/);
  local.baseUrl=endpoint;
  switchCompany(true);
  await assert.rejects(resume({}),/not found/);
  switchCompany(false);
  assert.equal(requests.length,3);
  await resume({prompt:'Injected override'});
  assert.equal((await wait(id)).recovery,undefined);
  assert.equal(requests.length,4);
  const input = JSON.stringify(requests.at(-1).messages);
  assert.match(input,/Inspect the current workspace/);
  assert.match(input,/Update the project/);
  assert.match(input,/Preserve the layout/);
  assert.match(input,/edit_file demo.js/);
  assert.doesNotMatch(input,/hiddenSource|Injected override|What next/);
  assert.equal(readFileSync(join(project,'demo.js'),'utf8'),'const hiddenSource = 2;');
  await assert.rejects(resume({}),/unfinished/);
});

test('A pending command cannot be resumed with writes and no argument or secret becomes recovery data',async t=>{
  const {invoke,wait,file,restart,requests} = setup(t,[ask,done]);
  const {id} = await invoke('send',{...turn,prompt:'Review startup\npassword=omit-this'});
  await wait(id,'waiting');
  const t1 = JSON.parse(readFileSync(file(id)));
  const event = {name:'run_command',status:'running',text:'do-not-replay'};
  continuity.tool(t1.checkpoint,event,new Map([['1',event]]));
  await restart(id,JSON.stringify(t1));
  const {recovery} = await invoke('thread',{id});
  assert.equal(recovery.reviewOnly,true);
  assert.doesNotMatch(JSON.stringify(recovery),/omit-this|do-not-replay/);
  await assert.rejects(invoke('resume',{...turn,id}),/read-only/);
  await invoke('resume',{...turn,id,access:'read_only'});
  await wait(id);
  const req = requests.at(-1);
  assert.ok(!req.tools.some(tool=>['run_command','edit_file'].includes(tool.function.name)));
  assert.doesNotMatch(JSON.stringify(req.messages),/omit-this|do-not-replay/);
});

test('Project notes and verified activity survive restart outside the workspace with strict provider and project boundaries',async t=>{
  const {invoke,wait,memory,dir,project,local,restart,requests,switchCompany,forget} = setup(t,[
    call('check_syntax',{path:'test.js'}),done,done,done,
  ]);
  writeFileSync(join(project,'test.js'),'const privateSource=123;');
  const text = 'Preserve keyboard navigation';
  assert.deepEqual(await memory(),empty);
  for(const note of ['token=do-not-store','Bearer abcd','x'.repeat(4001),false]) {
    await assert.rejects(memory({action:'save',text:note}),/project note/);
  }
  await assert.rejects(memory({projectId:'bad'}),/grant/);
  await assert.rejects(memory({providerId:'constructor'}),/provider/);
  await assert.rejects(memory({action:'save',text},{current:()=>false}),/current Switchyard window/);
  // The document can also go stale during the provider and project lookups.
  let checks=0;
  await assert.rejects(memory({action:'save',text},{current:()=>++checks===1}),/project has changed/);
  assert.deepEqual(await memory(),empty);
  assert.deepEqual(await memory({action:'save',text}),{text,activity:[]});
  const first = await invoke('send',turn);
  await wait(first.id);
  await restart();
  assert.deepEqual(await memory(),{text,activity:['check_syntax test.js']});
  assert.deepEqual(await memory({projectId:'other'}),empty);
  assert.deepEqual(await memory({providerId:'remote'}),empty);
  switchCompany(true);
  assert.deepEqual(await memory(),empty);
  switchCompany(false);
  const endpoint = local.baseUrl;
  local.baseUrl+='-different';
  assert.deepEqual(await memory(),empty);
  local.baseUrl=endpoint;
  assert.deepEqual(readdirSync(project),['test.js']);
  const path = join(dir,readdirSync(dir).find(name=>name.startsWith('memory-')));
  if(process.platform!=='win32') assert.equal(statSync(path).mode & 0o077,0);
  assert.doesNotMatch(readFileSync(path,'utf8'),/privateSource|Update the project|127\.0/);
  await wait((await invoke('send',turn)).id);
  assert.match(JSON.stringify(requests.at(-1).messages),/Preserve keyboard navigation/);
  assert.match(JSON.stringify(requests.at(-1).messages),/check_syntax test.js/);
  assert.deepEqual(await memory({action:'clear'}),empty);
  await wait((await invoke('send',turn)).id);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages),/Preserve keyboard navigation|check_syntax test.js/);
  for(const providerId of ['local','remote']) await memory({action:'save',providerId,text});
  forget();
  assert.deepEqual(await memory(),empty);
  assert.deepEqual(await memory({providerId:'remote'}),empty);
});

test('A resumed full-access turn and each direct image request require fresh approval, without mutating shared provider settings',async t=>{
  const {invoke,wait,local} = setup(t,[ask,done,done,done]);
  const requests = [];
  const authority = {grants:new Map(),current:()=>true,confirm:async options=>{requests.push(options);return true;}};
  const full = {...turn,access:'full_access'};
  const {id} = await invoke('send',full,authority);
  await wait(id,'waiting');
  await invoke('stop',{id},authority);
  await invoke('resume',{...full,id},authority);
  await wait(id);
  assert.equal(requests.length,2);
  for (let i=0;i<2;i++) {
    await invoke('send',{...full,id,shareImages:true,specialists:true},authority);
    await wait(id);
    const thread = await invoke('thread',{id},authority);
    assert.equal(thread.shareImages,true);
    assert.equal(thread.specialists,true);
  }
  assert.equal(local.shareImages,undefined);
  assert.deepEqual(requests.map(r=>r.shareImages),[false,false,true,true]);
});

test('An interrupted ACP session opens a new review only after native confirmation and requires fresh one-time decisions',async t=>{
  const {invoke,wait,memory,dir,sources,restart} = setup(t,[]);
  const fixture = join(dir,'example-agent.cjs');
  mkdirSync(dir,{recursive:true});
  // An isolated ACP subprocess, with no external sign-in, model or network.
  writeFileSync(fixture,`
    const send = msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}));
    const sessionId = 'test';
    let turn,review;
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id,params,result} = JSON.parse(line);
      if(method==='initialize') send({id,result:{protocolVersion:1}});
      if(method==='session/new') send({id,result:{sessionId}});
      if(method==='session/prompt') {
        const text = params.prompt[0].text;
        review = text.includes("Review only.") && text.includes("Keep accessibility") && text.includes("Draft a plan");
        turn = id;
        if(text.includes("Uncertain action")) send({method:'session/update',params:{sessionId,update:{
          sessionUpdate:'tool_call',toolCallId:'t',title:'private shell arguments',kind:'execute',status:'in_progress'}}});
        send({id:99,method:'session/request_permission',params:{sessionId,toolCall:{toolCallId:'t',title:'Permission?'},
          options:[{optionId:'allow',kind:'allow_once'},{optionId:'deny',kind:'reject_once'}]}});
      }
      if(id===99 && result) {
        send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',
          content:{type:'text',text: (review ? 'Reviewed' : 'Initial') + ' ' + result.outcome.optionId}}}});
        send({id:turn,result:{stopReason:'end_turn'}});
      }
    });
  `);
  sources.acp={kind:'agent',id:'acp',command:process.execPath,args:[fixture],enabled:true};
  const original = {...turn,providerId:'acp',model:'',prompt:'Draft a plan'};
  await memory({providerId:'acp',action:'save',text:'Keep accessibility'});
  const {id} = await invoke('send',original);
  await wait(id,'waiting');
  await invoke('stop',{id});
  await restart();
  const paused = await invoke('thread',{id});
  assert.ok(paused.recovery.external && !paused.recovery.reviewOnly);
  assert.deepEqual(paused.recovery.pending,['Awaiting user decision']);
  const resume = (auth,args={})=>invoke('resume',{...original,id,...args},auth);
  await assert.rejects(resume(),/Confirm external review/);
  let approve = false;
  const authority = {grants:new Map(),current:()=>true,confirmRecovery:async()=>approve};
  await assert.rejects(resume(authority,{access:'full_access'}),/one-time/);
  await assert.rejects(resume(authority),/canceled/);
  approve=true;
  await resume(authority,{deepBuild:true,tryForms:true,specialists:true,shareImages:true});
  const review = await wait(id,'waiting');
  assert.equal(review.deepBuild,undefined);
  assert.equal(review.tryForms,undefined);
  assert.equal(review.specialists,undefined);
  assert.equal(review.shareImages,undefined);
  assert.equal(review.access,'workspace_write');
  await invoke('answer',{id,questionId:review.question.id,value:'deny'});
  assert.equal((await wait(id)).events.at(-1).text,'Reviewed deny');
  const second = await invoke('send',{...original,prompt:'Uncertain action'});
  await wait(second.id,'waiting');
  await invoke('stop',second);
  const unknown = await invoke('thread',second);
  assert.ok(unknown.recovery.reviewOnly && unknown.recovery.external);
  assert.doesNotMatch(JSON.stringify(unknown.recovery),/private shell/);
  await assert.rejects(resume(authority,second),/Inspect project changes/);
  // An image-enabled full turn always uses the native consent path.
  let asked=false;
  const full = {...original,access:'full_access',shareImages:true};
  await assert.rejects(invoke('send',full,{...authority,confirm:async input=>{asked=input.shareImages;return false;}}),/canceled/);
  assert.equal(asked,true);

  // A full-access grant never authorizes an additional Deep build. A request
  // without any opt-in remains a single ordinary turn under that same grant.
  const approvals=[];
  authority.confirm=async request=>{approvals.push(request);return true;};
  const plain={...full,shareImages:false};
  const first=await invoke('send',plain,authority);
  await wait(first.id);
  for (let i=0;i<2;i++) {
    await invoke('send',{...first,...plain,deepBuild:true,...(i===0?{tryForms:true}:{})},authority);
    await wait(first.id);
    const row=await invoke('thread',first,authority);
    assert.equal(row.deepBuild,undefined);
    assert.equal(row.tryForms,undefined);
    assert.equal(row.specialists,undefined);
    assert.equal(row.shareImages,undefined);
  }
  await invoke('send',{...first,...plain},authority);
  await wait(first.id);
  assert.deepEqual(approvals.map(r=>r.deepBuild),[false,true,true]);
  assert.deepEqual(approvals.map(r=>r.tryForms),[false,true,false]);
  assert.ok(approvals.every(r=>!r.specialists && !r.shareImages));
});

test('An approved ACP build can try forms until the user steers the pending browser check',async t=>{
  const states=[];
  const {invoke,wait,dir,sources}=setup(t,[],async ({tryForms,formsAllowed})=>{
    const {threads:[{id}]}=await invoke('state');
    states.push([tryForms,formsAllowed()]);
    await invoke('steer',{id,text:'Stop testing forms.'});
    states.push([tryForms,formsAllowed()]);
    return {summary:'Measured page',issues:[]};
  });
  mkdirSync(dir,{recursive:true});
  const fixture=join(dir,'forms-agent.cjs');
  writeFileSync(fixture,`
    const fs=require('node:fs');
    const send = msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id} = JSON.parse(line);
      if(method==='initialize') send({id,result:{protocolVersion:1}});
      if(method==='session/new') send({id,result:{sessionId:'test'}});
      if(method==='session/prompt') {
        if(!fs.existsSync('index.html')) fs.writeFileSync('index.html','<h1>New record</h1>');
        send({id,result:{stopReason:'end_turn'}});
      }
    });
  `);
  sources.acp={kind:'agent',id:'acp',command:process.execPath,args:[fixture],enabled:true};
  const authority={grants:new Map(),current:()=>true,confirm:async()=>true};
  const {id}=await invoke('send',{...turn,providerId:'acp',model:'',access:'full_access',
    prompt:'Build a web app',deepBuild:true,reviewWebsites:true,tryForms:true},authority);
  await wait(id);
  assert.deepEqual(states,[[true,true],[true,false]]);
});

test('Clearing memory during an active turn prevents a late finish from restoring it',async t=>{
  const {invoke,wait,memory,project,restart} = setup(t,[call('check_syntax',{path:'test.js'}),ask,done]);
  writeFileSync(join(project,'test.js'),'const x=1;');
  await memory({action:'save',text:'A temporary convention'});
  const {id} = await invoke('send',turn);
  const {question} = await wait(id,'waiting');
  await memory({action:'clear'});
  await invoke('answer',{id,questionId:question.id,value:'Finish'});
  await wait(id);
  await restart();
  assert.deepEqual(await memory(),empty);
});

test('ACP memory saves host-observed project changes without trusting tool titles or sensitive names',t=>{
  const s=scratch();
  t.after(()=>s.cleanup());
  const dir=realpathSync(s.home);
  const memory=continuity.memory(dir,{path:dir,id:'notes'},'adapter',{kind:'agent',command:'adapter'});
  for(const name of ['safe.js','password.json','claim.js']) writeFileSync(join(dir,name),'');
  memory.record([{type:'tool',status:'completed',name:'changed',path:'claim.js'}],
    ['safe.js','password.json','not-present.js','../private.js']);
  assert.deepEqual(memory.invoke({}).activity,['changed safe.js']);
});

test('Durable preferences follow fresh sessions and support pause, correction and deletion',async t=>{
  const {invoke,wait,memory,restart,requests}=setup(t,Array(7).fill(done));
  const send=async prompt=>wait((await invoke('send',{...turn,prompt})).id);
  await send("I prefer accessible keyboard navigation. We use pnpm for builds.");
  await restart();
  const {entries}=await memory();
  assert.equal(entries.length,2);
  assert.equal((await memory({projectId:'other'})).entries,undefined);
  assert.equal((await memory({providerId:'remote'})).entries,undefined);
  await send("Build the project.");
  assert.match(JSON.stringify(requests.at(-1).messages),/accessible keyboard navigation/);
  await send("We use pnpm for builds.");
  assert.equal((await memory()).entries.length,2);
  const {id,updated}=entries[0];
  await memory({action:'updateEntry',id,updated,text:'We use npm for builds.'});
  await assert.rejects(memory({action:'deleteEntry',id,updated}),/changed/);
  await memory({action:'capture',paused:true});
  await send("Always use tabs.");
  assert.match(JSON.stringify(requests.at(-1).messages),/npm for builds/);
  assert.equal((await memory()).entries.length,2);
  await memory({action:'capture',paused:false});
  await send("Remember that password=omitted");
  assert.equal((await memory()).entries.length,2);
  await memory({action:'deleteEntry',id,updated:(await memory()).entries[0].updated});
  await send("Check build settings.");
  assert.doesNotMatch(JSON.stringify(requests.at(-1).messages),/npm for builds/);
  assert.deepEqual(await memory({action:'clear'}),empty);
});

test('A turn the agent never started offers a retry, keeps no interrupted task and remembers the expired sign-in',async t=>{
  const {invoke,wait,dir,sources} = setup(t,[]);
  mkdirSync(dir,{recursive:true});
  const fixture = join(dir,'refusing-agent.cjs');
  writeFileSync(fixture,`
    const fs=require('node:fs');
    const send = msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id} = JSON.parse(line);
      if(method==='initialize') send({id,result:{protocolVersion:1}});
      if(method==='session/new') send({id,result:{sessionId:'test'}});
      if(method==='session/prompt') {
        if(!fs.existsSync(__dirname+'/signed-in')) return send({id,error:{code:-32603,message:'Your authentication token is invalid'}});
        const update=update=>send({method:'session/update',params:{sessionId:'test',update}});
        const say=text=>update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
        say('Checking.\\n');
        update({sessionUpdate:'tool_call',toolCallId:'r',kind:'read',title:'Read',status:'completed'});
        say('Done');
        send({id,result:{stopReason:'end_turn'}});
      }
    });
  `);
  sources.acp={kind:'agent',id:'acp',name:'Example',command:process.execPath,args:[fixture],enabled:true};
  const request={...turn,providerId:'acp',model:'',reasoningEffort:'medium',access:'workspace_write',prompt:'Build it'};
  const {id}=await invoke('send',request);
  const failed=await wait(id,'error');
  assert.equal(failed.state,'error');
  assert.equal(failed.recovery,undefined);
  assert.deepEqual([failed.events.at(-1).name,failed.events.at(-1).text],['agent-sign-in','Sign in to Example to continue.']);
  assert.ok(failed.events.some(e=>e.type==='note' && /doesn’t offer medium/.test(e.text)));
  assert.equal(sources.acp.authRejected,true);
  assert.equal(sources.acp.readiness,'needs sign-in');
  writeFileSync(join(dir,'signed-in'),'');
  await invoke('send',{...request,id});
  const done=await wait(id);
  assert.equal(done.state,'idle');
  assert.equal(done.events.at(-1).text,'Done');
  assert.deepEqual(done.events.filter(e=>e.type==='assistant').map(e=>e.text),['Checking.\n','Done']);
  assert.equal(sources.acp.authRejected,undefined);
  assert.equal(sources.acp.readiness,'session ready');
});

test('An older session stopped by an unsupported thinking level is not shown as interrupted work',()=>{
  const thread={id:'t',state:'error',continuityScope:'s',events:[{type:'error',text:'The selected ACP model does not offer medium reasoning effort.'}],
    checkpoint:{id:'c',session:'t',scope:'s',external:true,goal:'Build',directions:[],completed:[],pending:[]}};
  assert.equal(continuity.recovery(thread),undefined);
  thread.checkpoint.completed=['Edit a.js'];
  assert.ok(continuity.recovery(thread));
});
