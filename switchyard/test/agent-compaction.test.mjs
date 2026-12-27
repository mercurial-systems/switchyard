import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compactHistory,createContext,tokens} from '../core/agent/compaction.mjs';
import {ContextOverflowError} from '../core/agent/inference.mjs';
import {runLoop} from '../core/agent/loop.mjs';
import {rememberCode} from '../core/agent/code.mjs';

const user=content=>({role:'user',content});
const assistant=content=>({role:'assistant',content});
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const batch=(...tool_calls)=>({...assistant(null),tool_calls});
const reply=message=>({message,usage:{input:120,output:40}});
const base={system:'Active rules',prompt:'Repair the tracker',tools:[],history:[]};

function validate({messages,tools,maxOutputTokens},limit){
  assert.ok(tokens(messages)+tokens(tools)+maxOutputTokens<=limit);
  let expected=[];
  for(const m of messages){
    if(expected.length) {
      assert.equal(m.role,'tool');
      assert.equal(m.tool_call_id,expected.shift());
    } else {
      assert.notEqual(m.role,'tool');
      if(m.tool_calls) expected=m.tool_calls.map(c=>c.id);
    }
  }
  assert.deepEqual(expected,[]);
}

test('checkpoints retain the opening request, buried decisions, matching evidence and recent turns',()=>{
  const history=[user('Old brief — keep keyboard navigation'),assistant('Started')];
  for(let i=0;i<65;i++){
    const decisions = i===5 ? 'Keep keyboard shortcuts unchanged.\nThe lorikeet accent is #17acde.\n' : '';
    history.push(user('Iteration '+i+'\n'+'middle '.repeat(120)+'\n'+decisions+'filler '.repeat(200)),assistant('Done '+i));
  }
  const original=structuredClone(history);
  const raw=new Map();
  const result=compactHistory(history,{prompt:'Which lorikeet accent did we pick?',limit:3000,archive:(id,text)=>raw.set(id,text)});
  assert.ok(tokens(result)<=3000);
  assert.deepEqual(result[0],history[0]);
  assert.deepEqual(result.slice(-2),history.slice(-2));
  assert.equal(result[1].role,'assistant');
  assert.match(result[1].content,/Keep keyboard shortcuts unchanged/);
  assert.match(result[1].content,/lorikeet accent is #17acde/);
  assert.equal(raw.get('h13'),history[12].content);
  assert.deepEqual(history,original);
  assert.deepEqual(compactHistory(history.slice(0,2)),history.slice(0,2));
});

test('long direct task keeps complete tool batches, founder answers, steering, failed checks and exact recall',async t=>{
  let turn=0, writes=0, checks=0, peak=0;
  const compacted=[], events=[], notes=[];
  const result=await runLoop({
    ...base,source:{contextWindow:12000},model:'fixture',maxSteps:65,ask:async()=>'Use site code TAMARIND.',
    onCompact:x=>compacted.push(x),onTool:x=>events.push(x),takeSteering:()=>notes.splice(0),
    domain:{guide:'Local tools only',tools:[],call:async(name,{path})=>{
      if(name==='edit_file') {writes++;return 'Saved '+path;}
      if(name==='check_syntax') {checks++;throw Error('Pending fix in config.json');}
      return 'x'.repeat(3200)+(path==='1.txt' ? 'lookup-7823-buried-🦦' : '')+'x'.repeat(3700);
    }},
    inferFn:async request=>{
      validate(request,12000);
      const {messages,tools}=request;
      peak=Math.max(peak,tokens(messages)+tokens(tools));
      assert.equal(messages[0].content,'Local tools only\nActive rules');
      assert.ok(messages.some(m=>m.role==='user' && m.content===base.prompt));
      const i=turn++;
      if(i===0) return reply(batch(call('a','ask_founder',{question:'Which code?'}),
        call('b','edit_file',{path:'theme.css'}),call('c','check_syntax',{path:'config.json'})));
      if(i===2) notes.push('Keep the old name.','Correction — use Sparrow throughout.');
      if(i<50) return reply(batch(call('read'+i,'read_file',{path:i+'.txt'})));
      if(i===50) {
        const text=JSON.stringify(messages);
        assert.match(text,/TAMARIND/);
        assert.match(text,/Pending fix in config.json/);
        assert.match(text,/Saved theme.css/);
        assert.match(text,/Keep the old name.*Correction — use Sparrow/);
        assert.doesNotMatch(text,/7823-buried/);
        assert.ok(tools.some(x=>x.function.name==='recall_context'));
        return reply(batch(call('later','recall_context',{query:'lookup-'})));
      }
      assert.match(messages.at(-1).content,/lookup-7823-buried-🦦/);
      return reply(assistant('Finished'));
    }
  });
  assert.equal(result.text,'Finished');
  assert.equal(result.steps,52);
  assert.deepEqual(result.usage,{input:52*120,output:52*40});
  assert.equal(writes,1);
  assert.equal(checks,1);
  assert.ok(compacted.length>6);
  assert.ok(compacted.every(c=>c.before>c.after && c.count>0));
  assert.doesNotMatch(JSON.stringify([events,compacted]),/7823-buried/);
  t.diagnostic(compacted.length+' checkpoints over 52 steps. Peak estimated request input '+peak+' tokens.');
});

test('oversized tool evidence is paged exactly and never visible to another run',()=>{
  const a=createContext(base),b=createContext(base);
  const text='range'.repeat(4400)+'entire source';
  const shown=a.result(text);
  assert.match(shown,/More in recall_context t1/);
  assert.ok(shown.length<16000);
  let copy='',offset=0;
  do {
    const result=JSON.parse(a.read({id:'t1',offset}));
    copy+=result.text;
    offset=result.next;
  } while(offset!==null);
  assert.equal(copy,text);
  assert.deepEqual(JSON.parse(b.read({query:'source'})).matches,[]);
  assert.throws(()=>b.read({id:'t1'}),/unavailable/);
  assert.throws(()=>b.read({id:'../../history'}),/unavailable/);
  assert.throws(()=>a.read({id:'t1',offset:-1}));
  assert.deepEqual(b.request(8192).tools,[]);
});

test('context rejection on a fresh request leaves useful tool space and does not consume a loop step',async()=>{
  let attempts=0, effects=0;
  const result=await runLoop({...base,system:'rules '.repeat(740),source:{},maxSteps:2,
    domain:{tools:[],call:async()=>{effects++;return 'Saved checkpoint.yml';}},
    inferFn:async({messages,maxOutputTokens})=>{
      if(++attempts===1) throw new ContextOverflowError();
      assert.ok(maxOutputTokens<8192);
      if(attempts===2)return reply(batch(call('save','edit_file',{path:'checkpoint.yml'})));
      assert.match(JSON.stringify(messages),/Saved checkpoint.yml/);
      return reply(assistant('ok'));
    }});
  assert.equal(effects,1);
  assert.equal(attempts,3);
  assert.equal(result.steps,2);
});

test('abort, exhausted spend and unrelated provider errors are never retried by compaction',async()=>{
  for(const kind of ['cancel','quota','other','overflow']){
    let attempts=0;
    const controller=new AbortController();
    await assert.rejects(runLoop({...base,source:{},signal:controller.signal,maxTokens:kind==='quota'?0:undefined,
      domain:{tools:[]},inferFn:async()=>{
        attempts++;
        if(kind==='cancel')controller.abort(Error('Stopped'));
        throw kind==='other' ? Error('No access') : new ContextOverflowError();
      }}),{cancel:/Stopped/,quota:/budget/,other:/No access/,overflow:/context window/}[kind]);
    assert.equal(attempts,kind==='quota'?0:kind==='overflow'?2:1);
  }
  assert.throws(()=>createContext({...base,contextWindow:1024,prompt:'huge '.repeat(3000)}).request(500),/Shorten the request/);
});

test('oversized batches include no orphaned replies and all corrections stay recoverable',async()=>{
  let tries=0;
  const notes=[];
  await runLoop({...base,source:{contextWindow:4096},domain:{tools:[],call:async()=> 'out '.repeat(3500)},
    takeSteering:()=>notes.splice(0),
    inferFn:async request=>{
      validate(request,4096);
      if(!tries++) {
        notes.push('1 Keep the original name','2 Retain the footer','3 Avoid changing the logo');
        return reply(batch(...Array.from({length:12},(_,i)=>call('i'+i,'read_file',{path:i+'.css'}))));
      }
      const messages=JSON.stringify(request.messages);
      assert.match(messages,/Keep the original name.*Retain the footer.*Avoid changing the logo/);
      assert.match(messages,/read_file/);
      return reply(assistant('ok'));
    }});
});

test('browser opt-out survives compaction of the persistent working set',()=>{
  const thread={history:[user('First request'),assistant('ok'),user('Do not open the browser.'),assistant('ok')]};
  for(let i=0;i<12;i++)rememberCode(thread,'Request '+i,'report '.repeat(7000));
  assert.ok(tokens(thread.history)<180000);
  assert.equal(thread.previewOptOut,true);
  assert.equal(thread.history[0].content,'First request');
});

test('Code pages noisy output with exact recovery while preserving source and command diagnostics',()=>{
  const session=createContext({...base,code:true});
  const log='log start\n'+'progress\n'.repeat(400)+'Error: rejected row 217\nexact-target-ø\n'+'progress\n'.repeat(400)+'Exit 1';
  assert.equal(session.result(log,'read_file'),log);
  const brief=session.result(log,'run_command');
  assert.ok(brief.length<3200);
  assert.match(brief,/log start[\s\S]*More in recall_context t1[\s\S]*rejected row 217[\s\S]*Exit 1/);
  assert.doesNotMatch(brief,/exact-target/);
  const request=session.request(Infinity);
  assert.ok(request.tools.some(t=>t.function.name==='recall_context'));
  const page=JSON.parse(session.read({id:'t1',query:'exact-target'}));
  assert.ok(page.text.startsWith('exact-target-ø'));
  assert.equal(createContext(base).result(log,'run_command'),log);
});

test('Code bounds replay on a large window without pruning the latest read or user steering',()=>{
  const ctx=createContext({...base,code:true,contextWindow:128000});
  const marker=user('Preserve the order of the columns.');
  ctx.add([marker]);
  let total=0;
  for(let i=0;i<48;i++) {
    const id='a'+i;
    const text='result'+i+' '+('module '+i+'\n').repeat(500);
    ctx.add([batch(call(id,'read_file',{path:id+'.js'})),{role:'tool',tool_call_id:id,content:text}]);
    const req=ctx.request(Infinity);
    validate(req,128000);
    assert.equal(req.messages.at(-1).content,text);
    assert.ok(req.messages.includes(marker));
    total+=tokens(req.messages);
  }
  assert.ok(total<48*10000);
  assert.match(ctx.read({query:'result0 '}),/result0 /);
});

test('short Code questions preserve the original payload and expose no recall tool',()=>{
  const a=createContext({...base,code:true}).request(Infinity);
  const b=createContext(base).request(Infinity);
  assert.deepEqual(a,b);
});

test('Code only abbreviates identical active reads and restores a full copy after folding',()=>{
  const ctx=createContext({...base,code:true});
  const text='const row = 37;\n'.repeat(240);
  let n=0;
  function add(path,content=text,name='read_file') {
    const id='inspect'+(++n);
    ctx.add([batch(call(id,name,{path})),{role:'tool',tool_call_id:id,content}]);
    const request=ctx.request(Infinity);
    validate(request,32768);
    return request.messages.at(-1).content;
  }
  assert.equal(add('a.js'),text);
  assert.match(add('a.js'),/^Unchanged/);
  assert.equal(add('b.js'),text);
  assert.equal(add('a.js','short'),'short');
  assert.equal(add('a.js'),text);
  assert.equal(add('a.js',text+'changed'),text+'changed');
  assert.equal(add('a.js',text,'run_command'),text);
  assert.equal(add('a.js',text,'run_command'),text);
  for (let i=0;i<24;i++) {
    add('x.js');
    const messages=ctx.request(Infinity).messages;
    const results=messages.filter(m=>m.role==='tool');
    assert.equal(results[0].content,text);
    assert.equal(results.at(-1).tool_call_id,'inspect'+n);
  }
  assert.ok(JSON.parse(ctx.read({query:'a.js'})).matches.length);
});

test('repeated reads execute again even if the previous result is still visible',async()=>{
  let calls=0,step=0;
  const value='const a = 1;\n'.repeat(120);
  await runLoop({...base,source:{kind:'key'},codeSession:true,
    domain:{tools:[],call:async()=>++calls===3 ? value+'new data' : value},
    inferFn:async({messages})=>{
      if(step===2) assert.match(messages.at(-1).content,/^Unchanged/);
      if(step===3) {
        assert.equal(messages.at(-1).content,value+'new data');
        return reply(assistant('done'));
      }
      return reply(batch(call('read'+step++,'read_file',{path:'config.js'})));
    }});
  assert.equal(calls,3);
});
