import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODE_STEP_LIMIT, runCode } from '../core/agent/code.mjs';
import { runLoop } from '../core/agent/loop.mjs';

function fixture(t,mode) {
  const cwd=mkdtempSync(join(tmpdir(),'sy-long-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const file=join(cwd,'fixture.cjs');
  writeFileSync(file,`
    const fs=require('node:fs'), mode=process.argv[2];
    const send=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
    const update=update=>send({method:'session/update',params:{sessionId:'work',update}});
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params}=JSON.parse(line);
      const reply=result=>send({id,result});
      if(method==='initialize') return reply({protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true}}});
      if(method==='session/new') return reply({sessionId:'work'});
      if(method!=='session/prompt') return;
      const i=fs.existsSync('calls')?Number(fs.readFileSync('calls'))+1:1;
      fs.writeFileSync('calls',String(i));
      fs.writeFileSync('request'+i,params.prompt[0].text);
      if(mode==='live'){
        fs.writeFileSync('images'+i,String(params.prompt.filter(p=>p.type==='image').length));
        update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:i===1?'initial':'revised'}});
        return reply({stopReason:'end_turn'});
      }
      if(mode==='web'){
        fs.writeFileSync('index.html','<h1>Version '+i+'</h1>');
        update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Updated'}});
        return reply({stopReason:'end_turn'});
      }
      if(mode==='integration'){
        const fixed=params.prompt[0].text.includes('Verification repair');
        fs.writeFileSync('total.cjs','module.exports=xs=>xs.reduce((a,b)=>a+b,'+(fixed?0:i)+');');
        update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:fixed?'fixed':'draft'}});
        return reply({stopReason:i===1?'max_tokens':'end_turn'});
      }
      if(mode==='pending') update({sessionUpdate:'tool_call',toolCallId:'active',status:'in_progress'});
      if(mode==='recover'||mode==='limit'){
        if(i===1) update({sessionUpdate:'plan',entries:[{content:'verify import path',status:'pending'}]});
        fs.writeFileSync('piece'+i+'.js','void 0');
      }
      const done=mode==='recover' && i>=7;
      update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:done?'verified':mode==='recover'?'draft '.repeat(1800)+'Pending: verify aliases':'unfinished'}});
      reply({stopReason:done?'end_turn':mode==='reject'?'refusal':'max_tokens'});
    });
  `);
  const events=[];
  const launch={engine:{},source:{kind:'agent',command:process.execPath,args:[file,mode]},
    access:'full_access',codeFullAccess:true,deepBuild:true,system:'active rules',cwd,caps:{}};
  const controller=new AbortController();
  const read=name=>readFileSync(join(cwd,name),'utf8');
  const run=opts=>runCode(launch,{prompt:'Implement import support',controller,onTool:e=>events.push(e),...opts});
  return {run,read,launch,controller,events,cwd};
}

test('ACP accepts image steering on its next prompt without replaying the first turn',async t=>{
  const {run,read,launch}=fixture(t,'live');
  launch.deepBuild=false;
  let sent=false;
  const image=Buffer.from('89504e470d0a1a0a','hex');
  const result=await run({takeSteering:accept=>sent?[]:(sent=true,[accept('Change these icons',{
    images:[image,image],references:[{name:'one.png',image:1},{name:'two.png',image:2}]
  })])});
  assert.match(result,/revised/);
  assert.equal(read('calls'),'2');
  assert.equal(read('images1'),'0');
  assert.equal(read('images2'),'2');
  assert.match(read('request2'),/Change these icons/);
  assert.match(read('request2'),/two.png/);
});

test('six clean ACP cutoffs retain plan, steering and edited paths, then verify',async t=>{
  const {run,read,events}=fixture(t,'recover');
  let sent=false;
  const answer=await run({takeSteering:()=>sent?[]:(sent=true,['Keep the CSV format'])});
  assert.match(answer,/verified/);
  for (const text of ['Implement import support','Keep the CSV format','verify import path','piece1.js','piece6.js'])
    assert.ok(read('request7').includes(text),text);
  assert.equal(events.filter(e=>e.title?.startsWith('Continuing')).length,6);
  const prefix=read('request1');
  assert.ok(read('request7').startsWith(prefix));
  assert.ok(read('request7').length<prefix.length+3500);
  assert.match(read('request7'),/verify aliases/);
  assert.match(read('request8'),/Workflow review/);
  assert.match(read('request8'),/Keep the CSV format/);
});

for (const [mode,count] of [['stall',2],['limit',7],['pending',1],['reject',1],['ordinary',1],['capped',1]]) {
  test('ACP cutoff guard '+mode, async t=>{
    const {run,read,launch}=fixture(t,mode);
    if(mode==='ordinary') launch.deepBuild=false;
    if(mode==='capped') launch.caps.tokens=1000;
    await assert.rejects(run(),/cutoff|stopped before completing/);
    assert.equal(+read('calls'),count);
  });
}

test('Stop during handoff prevents the next ACP process',async t=>{
  const {run,read,controller}=fixture(t,'recover');
  await assert.rejects(run({onTool:e=>{if(e.id==='continuation-1')controller.abort();}}),{name:'AbortError'});
  assert.equal(read('calls'),'1');
});

test('Code can reinspect files through step 512 with frequent compaction',async()=>{
  let i=0,folds=0;
  const result=await runLoop({codeSession:true,source:{kind:'key',contextWindow:8192},prompt:'Complete migration',maxSteps:CODE_STEP_LIMIT,
    domain:{tools:[],call:async()=> 'data '.repeat(1000)},onCompact:()=>folds++,
    inferFn:async({messages})=>{
      assert.ok(messages.some(m=>m.content==='Complete migration'));
      if (i===511) assert.match(JSON.stringify(messages),/file activity.*edit_file migration.js/);
      const message={role:'assistant',content:'done'};
      if(i++<511) message.tool_calls=[{type:'function',id:String(i),function:{name:i===1?'edit_file':'read_file',arguments:JSON.stringify({path:i===1?'migration.js':'file'+(i%20)})}}];
      return {message,usage:{input:1200,output:40}};
    }});
  assert.equal(result.steps,512);
  assert.ok(folds>10);
});

test('revoking verification at a cutoff prevents further ACP requests',async t=>{
  const {run,read}=fixture(t,'recover');
  await assert.rejects(run({takeSteering:()=>['Stop testing']}),/continuation unavailable/);
  assert.equal(read('calls'),'1');
});

test('consecutive inspections still trip the repeated call guard',async()=>{
  let calls=0;
  await assert.rejects(runLoop({codeSession:true,source:{kind:'key'},prompt:'Inspect',
    domain:{tools:[],call:async()=> 'same'},inferFn:async()=>({
      message:{role:'assistant',content:null,tool_calls:[{type:'function',id:String(++calls),function:{name:'read_file',arguments:'{"path":"same.js"}'}}]},
      usage:{input:120,output:40},
    })}),/repeated read_file/);
  assert.equal(calls,4);
});

test('ACP handoff leads to real test failures, extra repair and passing rerun',async t=>{
  const {run,read,events,cwd}=fixture(t,'integration');
  writeFileSync(join(cwd,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));
  writeFileSync(join(cwd,'total.test.cjs'),`
    const test=require('node:test'), assert=require('node:assert/strict');
    const total=require('./total.cjs');
    test('sum mixed input',()=>assert.equal(total([10,-2,4]),12));
    test('empty sum',()=>assert.equal(total([]),0));
  `);
  assert.equal(await run({prompt:'Implement total for imported rows'}),'fixed');
  assert.equal(read('calls'),'5');
  assert.match(read('request5'),/Verification repair.*[\s\S]*2 failed/);
  const checks=events.filter(e=>e.name==='run_command' && e.status!=='running');
  assert.deepEqual(checks.map(e=>e.status),['failed','failed','failed','completed']);
  assert.match(checks.at(-1).result,/2 passed/);
});

test('design guidance follows implementation and visual review while all passes retain the brief',async t=>{
  const {run,read}=fixture(t,'web');
  const prompt='Build a CRM dashboard and keep the customer table accessible.';
  await run({prompt,checkWebsite:async()=>({summary:'Local render',issues:[]})});
  assert.equal(read('calls'),'4');
  const passes=[1,2,3,4].map(i=>read('request'+i));
  for (const pass of passes) {
    assert.ok(pass.includes(prompt));
    assert.match(pass,/active rules/);
    assert.match(pass,/explicit constraints/);
  }
  assert.match(passes[1],/Workflow review/);
  assert.match(passes[2],/Visual review/);
  assert.match(passes[3],/Final verification/);
  assert.deepEqual(passes.map(pass=>pass.includes('Honor the requested visual direction')),[true,false,true,false]);
});

test('Mega Cook workers continue past 32 turns only with actual edit progress',async()=>{
  for(const writing of [true,false]){
    let i=0;
    const run=runLoop({codeSession:true,source:{kind:'key'},access:'full_access',swarmRole:'worker',
      prompt:'Complete assigned files',maxSteps:CODE_STEP_LIMIT,domain:{tools:[],call:async()=> 'ok'},
      inferFn:async()=>{
        const message={role:'assistant',content:'done'};
        if(++i<40)message.tool_calls=[{type:'function',id:String(i),function:{
          name:writing&&i===25?'edit_file':'read_file',arguments:JSON.stringify({path:'file'+i})}}];
        return {message,usage:{input:30,output:5}};
      }});
    if(writing)assert.equal((await run).steps,40);
    else {await assert.rejects(run,/without a successful edit/);assert.equal(i,32);}
  }
});

for(const role of ['worker','repair'])test('a repeated '+role+' inspection redirects to the remaining assigned outputs',async()=>{
  let i=0;
  await runLoop({codeSession:true,source:{kind:'key'},access:'full_access',swarmRole:role,workerFiles:['a','b'],
    prompt:'Complete assigned files',domain:{tools:[],call:async()=> 'ok'},
    inferFn:async({messages})=>{
      const message={role:'assistant',content:'done'};
      if(++i<4)message.tool_calls=[{type:'function',id:String(i),function:{
        name:i===1?'edit_file':'read_file',arguments:JSON.stringify({path:'a'})}}];
      else assert.match(messages.at(-1).content,/repeated an inspection.*\["b"\]/);
      return {message,usage:{input:30,output:5}};
    }});
  assert.equal(i,4);
});

for(const id of ['deepseek','zai','custom'])test(id+' breaks an inspection stall without replaying completed worker edits',async()=>{
  const names=['edit_file','read_file','create_directory','search','run_command'];
  const writes=[];
  let turn=0;
  const result=await runLoop({source:{kind:'key',id},codeSession:true,swarmRole:'worker',access:'full_access',
    workerFiles:['existing','a','b'],missingFiles:['a','b'],prompt:'Finish the assigned files',
    domain:{tools:names.map(name=>({type:'function',function:{name,parameters:{type:'object'}}})),
      call:async(name,args)=>{if(name==='edit_file')writes.push(args.path);return 'ok';}},
    inferFn:async({tools,messages})=>{
      const offered=tools.map(t=>t.function.name);
      const message={role:'assistant',content:'handoff'};
      ++turn;
      if(turn===1 || turn===2 || !offered.includes('read_file')){
        if(turn===11){
          assert.deepEqual(offered,['edit_file','create_directory']);
          assert.match(messages.at(-1).content,/next absent output is "b"/);
        }else if(turn>11){
          assert.deepEqual(offered,[]);
          assert.match(messages.at(-1).content,/unverified checks/);
          return {message,usage:{input:20,output:5}};
        }
        message.tool_calls=[{type:'function',id:String(turn),function:{name:'edit_file',
          arguments:JSON.stringify({path:turn===1?'existing':turn===2?'a':'b',before:'',after:'ok'})}}];
      }else message.tool_calls=[{type:'function',id:String(turn),function:{name:'read_file',arguments:JSON.stringify({path:'ref'+turn})}}];
      return {message,usage:{input:20,output:5}};
    }});
  assert.deepEqual(writes,['existing','a','b']);
  assert.equal(result.steps,20);
});
