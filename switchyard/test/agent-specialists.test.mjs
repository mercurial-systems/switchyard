import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { runLoop } from '../core/agent/loop.mjs';
import { infer } from '../core/agent/inference.mjs';

const call=(id,name,args={})=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const job=role=>call(role,'delegate_specialist',{role,task:'Inspect the parser.'});
const reply=(...parts)=>({usage:{input:20,output:5},message:typeof parts[0]==='string'
  ? {role:'assistant',content:parts[0]} : {role:'assistant',content:null,tool_calls:parts}});
const base={
  codeSession:true,source:{kind:'key',apiKey:'synthetic-key',baseUrl:'http://127.0.0.1:1/v1'},
  model:'test',prompt:'Investigate the project.',access:'read_only',system:'parent-only rules',
};
async function workspace(t) {
  const role=await mkdtemp(join(tmpdir(),'switchyard-specialists-'));
  t.after(()=>rm(role,{recursive:true,force:true}));
  await writeFile(join(role,'parse.js'),'const result = 23;');
  await writeFile(join(role,'.env'),'private-content');
  return {role};
}

test('independent Code reads overlap in groups of four and join before each mutation or unknown tool',async()=>{
  const log=[],calls=[];
  let active=0, peak=0;
  const domain={tools:[],async call(name,{path}) {
    log.push({name,path,active});
    peak=Math.max(peak,++active);
    await tick();
    active--;
    if (path==='missing') throw Error('Missing file');
    return path;
  }};
  const reads=['a','b','c','missing','e','e'].map((path,i)=>call('r'+i,'read_file',{path}));
  const batch=[...reads,...['edit_file','undo_edit','create_directory','run_command','unknown']
    .flatMap(name=>[call(name,name,{path:'file'}),call(name+'r','read_file',{path:'after-'+name})])];
  await runLoop({...base,domain,inferFn:async request=>{
    calls.push(request);
    return calls.length===1 ? reply(...batch) : reply('done');
  }});
  assert.equal(peak,4);
  assert.deepEqual(log.map(x=>x.active),[0,1,2,3,0,0,...Array(10).fill(0)]);
  const results=calls[1].messages.filter(m=>m.role==='tool');
  assert.deepEqual(results.map(m=>m.tool_call_id),batch.map(c=>c.id));
  assert.equal(results[3].content,'Missing file');
});

test('both specialists run concurrently with fresh read-only tools and report shared usage in order',async t=>{
  const roots=await workspace(t), events=[], usage=[], parent=[], workers=[];
  let active=0, peak=0;
  const result=await runLoop({...base,roots,access:'full_access',specialists:true,
    history:[{role:'user',content:'prior-private-context'}],onTool:e=>events.push(e),onUsage:u=>usage.push(u),
    inferFn:async r=>{
      if (r.messages[0].content.includes('parent-only')) {
        parent.push(r);
        return parent.length===1 ? reply(job('researcher'),job('reviewer')) : reply('complete');
      }
      workers.push(r);
      peak=Math.max(peak,++active);
      await tick();
      active--;
      if (r.messages.at(-1).role==='user') return reply(call('file','read_file',{path:'parse.js'}),
        call('secret','read_file',{path:'.env'}),call('write','edit_file',{path:'parse.js',before:'23',after:'4'}),
        call('recurse','delegate_specialist',{role:'reviewer',task:'repeat'}));
      return reply('evidence-'+(r.messages[0].content.includes('researcher')?'research':'review'));
    },
  });
  assert.equal(peak,2);
  assert.equal(workers.length,4);
  for (const r of workers) {
    assert.equal(r.apiKey,base.source.apiKey);
    assert.equal(r.baseUrl,base.source.baseUrl);
    assert.equal(r.model,base.model);
    assert.equal(r.retryTransient,false);
    assert.ok(r.maxOutputTokens<=1024);
    assert.doesNotMatch(JSON.stringify(r.messages),/prior-private-context|parent-only|private-content/);
    assert.deepEqual(r.tools.map(t=>t.function.name),['roots','list_files','read_file','check_syntax','search']);
    if (r.messages.at(-1).role==='tool') {
      assert.deepEqual(r.messages.slice(-4).map(m=>m.content),['const result = 23;','Protected path',
        'This tool is not allowed','Specialist delegation is unavailable for this turn.']);
    }
  }
  assert.equal(await readFile(join(roots.role,'parse.js'),'utf8'),'const result = 23;');
  assert.match(parent[1].messages.at(-2).content,/evidence-research/);
  assert.match(parent[1].messages.at(-1).content,/evidence-review/);
  assert.doesNotMatch(JSON.stringify(events),/evidence-|parse.js|synthetic-key/);
  assert.deepEqual(events.map(e=>e.status),['running','running','completed','completed']);
  assert.deepEqual(usage.map(u=>u.input),[20,40,60,80,100,120]);
  assert.deepEqual(result.usage,{input:120,output:30});
});

test('specialists require a direct Code grant, a single workspace and enough budget',async t=>{
  const roots=await workspace(t);
  for (const options of [{specialists:false},{specialists:'yes'},{codeSession:false},{source:{kind:'agent'}},
    {company:{tool:{function:{name:'switchyard'}}}},{roots:{...roots,other:roots.role}},{maxTokens:3000}]) {
    const seen=[];
    await runLoop({...base,specialists:true,roots,...options,inferFn:async r=>{
      seen.push(r);
      return seen.length===1 ? reply(job('researcher')) : reply('done');
    }});
    assert.equal(seen.length,2);
    assert.equal(seen[0].tools.some(t=>t.function.name==='delegate_specialist'),options.maxTokens===3000);
    assert.match(seen[1].messages.at(-1).content,/unavailable|Insufficient/);
  }
});

test('one use per role, three worker requests maximum, provider failures are redacted',async t=>{
  const roots=await workspace(t),parent=[],workers=[];
  await runLoop({...base,roots,specialists:true,inferFn:async r=>{
    if (r.messages[0].content.includes('parent-only')) {
      parent.push(r);
      return parent.length===1 ? reply(job('reviewer'),job('researcher'),{...job('reviewer'),id:'again'},
        call('scope','delegate_specialist',{task:'task',role:'reviewer',root:'elsewhere'})) : reply('ok');
    }
    workers.push(r);
    if (r.messages[0].content.includes('researcher')) throw Error('private provider detail');
    return reply(call('loop','roots'));
  }});
  assert.equal(workers.length,4);
  assert.deepEqual(workers.at(-1).tools,[]);
  assert.doesNotMatch(JSON.stringify(parent),/private provider detail/);
  assert.match(parent[1].messages.at(-2).content,/already been used/);
  assert.match(parent[1].messages.at(-1).content,/Specify only/);
});

test('actual worker usage is charged before executing a later write when a provider exceeds estimates',async t=>{
  const roots=await workspace(t),charges=[];
  await assert.rejects(runLoop({...base,roots,specialists:true,access:'workspace_write',maxTokens:7000,
    onUsage:u=>charges.push(u),inferFn:async r=>r.messages[0].content.includes('parent-only')
      ?reply(job('researcher'),call('change','edit_file',{path:'new.js',before:'',after:'content'}))
      :{...reply('done'),usage:{input:7000,output:3}},
  }),/Token budget exhausted/);
  assert.deepEqual(charges.at(-1),{input:7020,output:8});
  await assert.rejects(readFile(join(roots.role,'new.js')),{code:'ENOENT'});
});

test('cancelling a parent stops both workers and prevents later writes',async t=>{
  const roots=await workspace(t),controller=new AbortController();
  let workers=0,stopped=0;
  await assert.rejects(runLoop({...base,roots,specialists:true,signal:controller.signal,access:'workspace_write',
    inferFn:async r=>{
      if (r.messages[0].content.includes('parent-only')) return reply(job('researcher'),job('reviewer'),
        call('change','edit_file',{path:'new.js',before:'',after:'content'}));
      return new Promise((resolve,reject)=>{
        r.signal.addEventListener('abort',()=>{stopped++;reject(r.signal.reason);},{once:true});
        if (++workers===2) controller.abort(Error('Stopped by user'));
      });
    },
  }),/Stopped by user/);
  assert.equal(stopped,2);
  await assert.rejects(readFile(join(roots.role,'new.js')),{code:'ENOENT'});
});

const png=Buffer.from('89504e470d0a1a0a0011223344','hex');
const preview={...base,source:{...base.source,shareImages:true},access:'full_access'};
const review=()=>({prompt:'Inspect the measurements.',images:[png,png]});
test('PNG review is sent only once and never goes to specialists or stored model history',async t=>{
  const roots=await workspace(t),seen=[];
  let reviewed=false;
  const result=await runLoop({...preview,roots,specialists:true,beforeFinish:()=>{if (!reviewed) {reviewed=true;return review();}},
    inferFn:async r=>{
      seen.push(r);
      return seen.length===2 ? reply(job('researcher')) : reply('draft');
    }});
  assert.equal(result.usage.input,80);
  assert.equal(seen.length,4);
  assert.deepEqual(seen[1].messages.at(-1).content.slice(1),[png,png].map(b=>({
    type:'image_url',image_url:{url:'data:image/png;base64,'+b.toString('base64')}})));
  for (const i of [0,2,3]) assert.doesNotMatch(JSON.stringify(seen[i].messages),/data:image/);
});

test('direct image review requires explicit permission, valid captures and space for input',async()=>{
  for (const extra of [{source:base.source},{access:'workspace_write'},{codeSession:false},
    {source:{...preview.source,contextWindow:2048}},{maxTokens:2000},
    {images:[Buffer.from('not a png')]},{images:[png,png,png]},{images:[Buffer.alloc(6*1024*1024)]}]) {
    let reviewed=false;
    const requests=[];
    await runLoop({...preview,...extra,beforeFinish:()=>{if (!reviewed) {
      reviewed=true;return {...review(),images:extra.images??[png,png]};
    }},inferFn:async r=>{requests.push(r);return reply('ok');}});
    assert.equal(requests.length,2);
    assert.doesNotMatch(JSON.stringify(requests),/data:image/);
    assert.match(requests.at(-1).messages.at(-1).content,/Screenshots are unavailable/);
  }
});

test('unsupported visual input falls back once before output only',async()=>{
  for (const partial of [true,false]) {
    const seen=[];
    let reviewed=false;
    const run=runLoop({...preview,beforeFinish:()=>{if (!reviewed) {reviewed=true;return review();}},
      inferFn:r=>infer({...r,fetchImpl:async(_,req)=>{
        seen.push(JSON.parse(req.body));
        if (seen.length===2) {
          const rejection={error:{message:'The model does not support images. private-detail'}};
          if (partial) return new Response('data: {"choices":[{"delta":{"content":"begun"}}]}\n\ndata: '+JSON.stringify(rejection)+'\n\n');
          return Response.json(rejection,{status:400});
        }
        return Response.json({choices:[{message:{content:'draft'},finish_reason:'stop'}]});
      }})});
    if (partial) await assert.rejects(run,/failed to return/);
    else await run;
    assert.equal(seen.length,partial?2:3);
    assert.equal(seen.filter(r=>JSON.stringify(r).includes('data:image')).length,1);
    assert.doesNotMatch(JSON.stringify(seen),/private-detail/);
    if (!partial) assert.match(seen.at(-1).messages.at(-1).content,/Screenshots are unavailable/);
  }
});

test('Code never starts delegated work after a user opt-out, even when the model already requested it',async t=>{
  const roots=await workspace(t);
  for (const mode of ['prompt','history','steering','dispatch']) {
    const notes=[],parent=[];
    const result=await runLoop({...base,roots,specialists:true,
      prompt:mode==='prompt'?'Inspect it without delegating.':base.prompt,
      history:mode==='history'?[{role:'user',content:'Never share project excerpts.'}]:[],
      takeSteering:()=>notes.splice(0),
      onTool:e=>{if(mode==='dispatch' && e.status==='running' && !notes.length)notes.push('Stop consulting specialists.');},
      inferFn:async r=>{
        assert.match(r.messages[0].content,/parent-only/);
        parent.push(r);
        if(mode==='steering' && parent.length===1)notes.push('Do not use sub-agents.','Keep the existing interface.');
        return parent.length===1?reply(job('researcher'),job('reviewer')):reply('done');
      }});
    assert.equal(result.text,'done');
    assert.equal(parent.length,2);
    if(mode==='prompt'||mode==='history')assert.ok(!parent[0].tools.some(t=>t.function.name==='delegate_specialist'));
    assert.ok(!parent[1].tools.some(t=>t.function.name==='delegate_specialist'));
    assert.equal(parent[1].messages.filter(m=>m.role==='tool' && /unavailable/.test(m.content)).length,2);
    if(mode==='steering')assert.deepEqual(parent[1].messages.slice(-2).map(m=>m.content),
      ['Do not use sub-agents.','Keep the existing interface.']);
  }
});

test('mid-review opt-out aborts active specialist calls while the primary continues', {timeout:5000},async t=>{
  const roots=await workspace(t),notes=[],controller=new AbortController();
  let active=0,stopped=0,turns=0;
  const result=await runLoop({...base,roots,specialists:true,signal:controller.signal,
    history:[{role:'assistant',content:'Do not delegate.'}],takeSteering:()=>notes.splice(0),
    inferFn:async r=>{
      if (r.messages[0].content.includes('parent-only')) {
        if(!turns++)return reply(job('researcher'),job('reviewer'));
        assert.equal(r.messages.at(-1).content,'Stop delegating. Continue alone.');
        return reply('finished independently');
      }
      return new Promise((resolve,reject)=>{
        r.signal.addEventListener('abort',()=>{stopped++;reject(r.signal.reason);},{once:true});
        if (++active===2)notes.push('Stop delegating. Continue alone.');
      });
    }});
  assert.equal(result.text,'finished independently');
  assert.equal(stopped,2);
  assert.ok(!controller.signal.aborted);
});
