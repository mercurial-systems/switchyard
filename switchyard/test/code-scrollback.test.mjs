import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { create } from '../electron/code.cjs';
import scrollback from '../electron/code-scrollback.cjs';
import * as store from '../core/store.mjs';
import { scratch } from './helpers.mjs';

function setup(t,events,state = 'idle') {
  const s = scratch(), ctx = {...s.opts,loc:s.opts,core:async()=>({store})};
  const userData = join(s.home,'profile'), project = join(s.home,'project'), id = randomUUID();
  const hash = createHash('sha256').update(realpathSync(ctx.home)).digest('hex');
  const dir = join(userData,'code',hash,'threads'), file = join(dir,id+'.json');
  mkdirSync(dir,{recursive:true});
  mkdirSync(project);
  const thread = {id,projectId:'demo',title:'Test',providerId:'old',state,events,
    history:[{role:'user',content:'PRIOR PROVIDER'},{role:'assistant',content:'Done.'}]};
  writeFileSync(file,JSON.stringify(thread));
  let active = ctx;
  const source = {id:'local',kind:'key',enabled:true,models:['small'],baseUrl:'http://127.0.0.1:1/v1'};
  const config = {active:()=>active,canRun:()=>true,userData,send:()=>{},
    hx:{engineForSession:async()=>({sources:{local:source}}),planPause:async()=>null},
    projects:{list:async()=>[{id:'demo'}],get:async()=>({id:'demo',path:project})}};
  let sessions = create(config);
  const restart = async()=>{ await sessions.shutdown(); sessions = create(config); };
  const invoke = (op,params={})=>sessions.invoke(active,op,{id,...params});
  t.after(async()=>{ await sessions.shutdown(); s.cleanup(); });
  return {id,file,invoke,restart,otherCompany:()=>{ active = {...ctx,home:project}; }};
}

test('Code continues a 4 MB+ 4,000+ event transcript and pages the exact originals only to its owner',async t=>{
  const events = Array.from({length:4200},(_,i)=>({type:'tool',name:'read_file',text:i+'-ARCHIVE-'+ 'x'.repeat(1000)}));
  const {id,file,invoke,restart,otherCompany} = setup(t,events);
  const head = await invoke('thread');
  assert.ok(head.earlier>0 && head.events.length<=512 && head.earlier+head.events.length===events.length);
  assert.equal(head.pageEnds,undefined);
  const state = await invoke('state');
  assert.doesNotMatch(JSON.stringify(state),/ARCHIVE|PRIOR PROVIDER|earlier|pageEnds/);
  assert.doesNotMatch(readFileSync(file,'utf8'),/"0-ARCHIVE/);
  assert.deepEqual(await invoke('earlier',{before:0}),{events:[],earlier:0});
  for (const before of ['../x','128',-1,null,head.earlier+1,1.5]) {
    await assert.rejects(invoke('earlier',{before}),/Invalid Code scrollback/);
  }
  const requests = [];
  t.mock.method(globalThis,'fetch',async (_,request)=>{
    requests.push(request.body);
    return Response.json({choices:[{message:{content:'Continued.'},finish_reason:'stop'}]});
  });
  assert.equal((await invoke('send',{projectId:'demo',prompt:'Proceed',access:'read_only',providerId:'local',model:'small'})).id,id);
  for (let i=0;i<200 && (await invoke('thread')).state==='running';i++) await delay(10);
  assert.equal((await invoke('thread')).state,'idle');
  assert.equal(requests.length,1);
  assert.doesNotMatch(requests[0],/ARCHIVE|PRIOR PROVIDER/);
  await restart();
  const reopened = await invoke('thread');
  assert.equal(reopened.events.at(-1).text,'Continued.');
  let before = reopened.earlier;
  assert.deepEqual(await invoke('earlier'),await invoke('earlier',{before}));
  while (before) {
    const page = await invoke('earlier',{before});
    assert.ok(page.earlier<before && page.events.length<=128 && Buffer.byteLength(JSON.stringify(page.events))<=256*1024);
    assert.deepEqual(page.events,events.slice(page.earlier,before));
    before = page.earlier;
  }
  assert.deepEqual(reopened.events.slice(0,head.events.length),events.slice(head.earlier));
  if (process.platform!=='win32') {
    assert.equal(statSync(file+'.pages').mode & 0o077,0);
    assert.equal(statSync(join(file+'.pages',String(head.earlier))).mode & 0o077,0);
  }
  otherCompany();
  await assert.rejects(invoke('earlier'),/not found in this company/);
  await assert.rejects(invoke('delete'),/not found in this company/);
  assert.ok(existsSync(file));
});

test('A failed scrollback commit keeps the previous manifest, permits retry, and deletes all pages with the thread',async t=>{
  const events = Array.from({length:200},(_,i)=>({type:'assistant',text:i+'🙂'.repeat(2200)}));
  const {file,invoke,restart} = setup(t,events,'running');
  const first = await invoke('thread');
  assert.equal(first.state,'stopped');
  assert.ok(first.earlier>0);
  const original = await invoke('earlier');
  const snapshot = JSON.parse(readFileSync(file,'utf8'));
  snapshot.events.push(...events);
  // Simulate process exit between writing the new pages and committing the head.
  const pending = scrollback.stage(file,snapshot);
  await restart();
  assert.deepEqual(await invoke('earlier'),original);
  await assert.rejects(invoke('earlier',{before:pending.pageEnds.at(-1)}),/Invalid Code scrollback/);
  writeFileSync(file,JSON.stringify(snapshot));
  await restart();
  assert.equal((await invoke('thread')).earlier,pending.pageEnds.at(-1));
  assert.deepEqual(await invoke('earlier',{before:first.earlier}),original);
  await invoke('delete');
  assert.ok(!existsSync(file) && !existsSync(file+'.pages'));
  await assert.rejects(invoke('earlier'),/not found/);
});

test('Restart finishes an interrupted thread deletion',async t=>{
  const {file,invoke,restart} = setup(t,Array.from({length:600},()=>({type:'note',text:'Example'})));
  await invoke('thread');
  assert.ok(existsSync(file+'.pages'));
  unlinkSync(file);
  await restart();
  await invoke('state');
  assert.ok(!existsSync(file+'.pages'));
});

test('Code never moves active turn indices between a running save and the final answer',async t=>{
  const {invoke} = setup(t,Array.from({length:512},(_,i)=>({type:'note',text:'Entry '+i})));
  const {promise,resolve} = Promise.withResolvers();
  t.mock.method(globalThis,'fetch',()=>promise);
  await invoke('send',{projectId:'demo',prompt:'Please continue',access:'read_only',providerId:'local',model:'small'});
  await invoke('rename',{title:'Updated during turn'});
  const active = await invoke('thread');
  assert.equal(active.earlier,0);
  assert.equal(active.state,'running');
  assert.equal(active.events.at(-1).text,'Please continue');
  resolve(Response.json({choices:[{message:{content:'Done.'},finish_reason:'stop'}]}));
  for (let i=0;i<200 && (await invoke('thread')).state==='running';i++) await delay(10);
  const done = await invoke('thread');
  assert.ok(done.earlier>0);
  assert.equal(done.title,'Updated during turn');
  assert.deepEqual(done.events.slice(-2).map(e=>e.text),['Please continue','Done.']);
  assert.equal(done.earlier+done.events.length,active.events.length+1);
});

test('closed project bulk deletion rejects a reopened folder before removing anything',async t=>{
  const {id,file,invoke}=setup(t,[]);
  const closed=randomUUID();
  const other=file.replace(id,closed);
  writeFileSync(other,JSON.stringify({id:closed,projectId:'closed',events:[],history:[],state:'idle'}));
  await assert.rejects(invoke('deleteClosed',{ids:[closed,id]}),/changed/);
  assert.ok(existsSync(file) && existsSync(other));
  assert.deepEqual(await invoke('deleteClosed',{ids:[closed]}),[closed]);
  assert.ok(existsSync(file) && !existsSync(other));
});
