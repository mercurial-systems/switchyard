import {stopSite} from '../core/agent/site-preview.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,rm,writeFile,readFile,symlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {assignments,runSwarm,repairGroups} from '../core/agent/swarm.mjs';
import {createPool} from '../core/agent/swarm-pool.mjs';
import {runCode} from '../core/agent/code.mjs';

const task=(id,file=id,depends=[])=>({id,team:'Team '+id[1],files:[file],goal:'Implement '+id,depends});
const answer=value=>({text:typeof value==='string'?value:JSON.stringify(value),usage:{input:80,output:20}});
async function fixture(t,tasks=[task('a')],extra={}) {
  const cwd=await mkdtemp(join(tmpdir(),'swarm-test-'));
  t.after(()=>rm(cwd,{force:true,recursive:true}));
  const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'});
  git('init','-q');
  for(const [name,data] of Object.entries({a:'before\n',...extra})) await writeFile(join(cwd,name),data);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@localhost','-c','commit.gpgsign=false','commit','-qm','baseline');
  const controller=new AbortController(), calls=[],states=[];
  const run=(handler,options={})=>runSwarm({cwd,width:48,capacity:()=>48,acquire:createPool(()=>48),signal:controller.signal,
    prompt:'Implement requested changes.',onSwarm:s=>states.push(s),...options,
    agent:async j=>{
      calls.push(j);
      const custom=await handler?.(j);
      if(custom) return custom;
      if(j.role==='planner') return answer({brief:'contract',tasks});
      if(j.role==='lead') return answer({brief:'team contract',orders:{}});
      if(j.role==='worker') {
        for(const file of tasks.find(t=>t.id===j.id).files){
          const output=join(j.cwd,file);
          await mkdir(dirname(output),{recursive:true});
          await writeFile(output,j.id+'\n');
        }
        return answer('implemented '+j.id);
      }
      if(j.role==='reviewer') return answer({pass:true,summary:'Reviewed diff'});
      throw Error('Unexpected '+j.role);
    }});
  return {cwd,git,run,calls,states,controller,read:(f='a')=>readFile(join(cwd,f),'utf8')};
}

test('48 workers, real worktrees, shared contracts, bounded parallelism, original index untouched',async t=>{
  const tasks=Array.from({length:48},(_,i)=>task('w'+String(i).padStart(2,'0')));
  const {run,calls,states,git,read}=await fixture(t,tasks);
  // Synchronize synthetic providers to measure the scheduler rather than
  // disk speed. The capacity override models a large machine.
  let release,ready=0;
  const barrier=new Promise(resolve=>{release=resolve;});
  await run(async j=>{
    if(j.role==='worker') {
      assert.match(j.prompt,/team contract/);
      if(++ready===48) release();
      const timeout=setTimeout(release,60000);
      try { await barrier; } finally { clearTimeout(timeout); }
    }
  });
  assert.equal(new Set(calls.map(c=>c.cwd)).size,55);
  assert.equal(states.at(-1).phase,'Applied');
  assert.equal(states.at(-1).peak,48);
  assert.equal(states.at(-1).tokens,5500);
  assert.equal(git('diff','--cached'),'');
  for(const job of tasks) assert.equal(await read(job.id),job.id+'\n');
  t.diagnostic('peak '+states.at(-1).peak+' simultaneous scripted agents');
});
test('duplicate elimination and dependent handoff in one slot',async t=>{
  const a=task('a');
  const {run,calls}=await fixture(t,[a,{...a,id:'alias'},task('b','b',['alias'])]);
  await run(async j=>{
    if(j.id==='b') {
      assert.match(j.prompt,/implemented a/);
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'a\n');
    }
  },{width:1});
  assert.equal(calls.length,4);
});
test('shared writers see the previous edit without a paid conflict resolver',async t=>{
  const {run,read,calls}=await fixture(t,[task('a'),task('b','a')]);
  await run(async j=>{
    if(j.id==='b') {
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'a\n');
      await writeFile(join(j.cwd,'a'),'both\n');
      return answer('resolved');
    }
  });
  assert.equal(await read(),'both\n');
  assert.ok(!calls.some(j=>j.role==='resolver'));
});
test('failing real Node test triggers a single repair and fresh checks',async t=>{
  const {run,read,calls}=await fixture(t,[task('a')],{'a.test.cjs':"require('assert').equal(require('fs').readFileSync('a','utf8'),'fixed')"});
  await run(async j=>{
    if(j.role==='repair') { await writeFile(join(j.cwd,'a'),'fixed'); return answer('fixed'); }
  });
  assert.equal(calls.at(-1).role,'reviewer');
  assert.equal(await read(),'fixed');
});
test('failed independent review cannot publish',async t=>{
  const {run,read}=await fixture(t);
  await assert.rejects(run(async j=>{
    if(j.role==='reviewer') return answer({pass:false,summary:'bad'});
    if(j.role==='repair') {await writeFile(join(j.cwd,'a'),'again');return answer('retry');}
  }),/verification failed/);
  assert.equal(await read(),'before\n');
});
test('dirty or changed source stays untouched',async t=>{
  const {run,cwd,read}=await fixture(t);
  await assert.rejects(run(async j=>{if(j.role==='reviewer') await writeFile(join(cwd,'a'),'user');}),/clean Git/);
  await assert.rejects(run(),/clean Git/);
  assert.equal(await read(),'user');
});
test('user stop cancels before publication',async t=>{
  const {run,controller,read}=await fixture(t);
  await assert.rejects(run(j=>{if(j.role==='worker') controller.abort(Error('Stop now'));}),/Stop now/);
  assert.equal(await read(),'before\n');
});
test('bad plans, protected paths, scope violations and symlinks fail closed',async t=>{
  for(const tasks of [[task('a','../a')],[task('a','.env')],[task('a','a',['a'])],[task('a','a',['unknown'])]])
    assert.throws(()=>assignments(tasks,5));
  const {run,read}=await fixture(t);
  await assert.rejects(run(async j=>{if(j.role==='worker') await writeFile(join(j.cwd,'other'),'x');}),/outside assignment/);
  await assert.rejects(run(async j=>{
    if(j.role==='worker') {await rm(join(j.cwd,'a'));await symlink('other',join(j.cwd,'a'));return answer('linked');}
  }),/file mode/);
  assert.equal(await read(),'before\n');
});
test('Code refuses swarm without confirmation or under hard caps',async()=>{
  for(const full of [true,false])
    await assert.rejects(runCode({engine:{},source:{},swarm:{},caps:{tokens:1000},access:full?'full_access':'read_only',codeFullAccess:full},
      {controller:new AbortController(),prompt:'edit'}),full?/token cap/:/confirmed Full access/);
});

test('cumulative usage is counted once and shell-free review gets the actual patch',async t=>{
  const {run,states}=await fixture(t);
  await run(j=>{
    j.onUsage({input:80,output:10});
    j.onUsage({input:80,output:20});
    if(j.role==='reviewer') assert.match(j.prompt,/-before\n\+a\n/);
  },{includeDiff:true});
  assert.equal(states.at(-1).tokens,300);
});
test('large provider usage is informational even with stale desktop targets',async t=>{
  const {run,calls,states}=await fixture(t,Array.from({length:10},(_,i)=>task('w'+i)));
  await run(j=>{j.onUsage({input:269923});},{target:600000});
  assert.equal(calls.filter(j=>j.role==='worker').length,10);
  assert.equal(states.at(-1).phase,'Applied');
  assert.ok(states.at(-1).tokens>600000);
});

test('empty non-Git folder supports multiple workers without creating Git metadata',async t=>{
  const {cwd,read,run}=await fixture(t,[task('one','index.html'),task('two','game.js')]);
  await rm(join(cwd,'.git'),{recursive:true});
  await rm(join(cwd,'a'));
  await run();
  assert.equal(await read('index.html'),'one\n');
  assert.equal(await read('game.js'),'two\n');
  await assert.rejects(read('.git'),{code:'ENOENT'});
});
test('plain folders honor ignores and protect local edits',async t=>{
  const {cwd,run,read}=await fixture(t,[task('a')],{'.gitignore':'hidden\n',hidden:'ignored','.env':'private'});
  await rm(join(cwd,'.git'),{recursive:true});
  await run(async j=>{
    if(j.role==='planner') {
      for(const name of ['.env','hidden']) await assert.rejects(readFile(join(j.cwd,name)),{code:'ENOENT'});
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'before\n');
    }
  });
  assert.equal(await read(),'a\n');
  await assert.rejects(run(async j=>{
    if(j.role==='worker') { await writeFile(join(j.cwd,'a'),'proposal'); return answer('changed'); }
    if(j.role==='reviewer') await writeFile(join(cwd,'a'),'my edit');
  }),/Project changed/);
  assert.equal(await read(),'my edit');
});
test('a newly initialized project keeps its original index and has no new commit',async t=>{
  const {cwd,run,git,read}=await fixture(t);
  await rm(join(cwd,'.git'),{recursive:true});
  git('init','-q');
  git('add','a');
  await run();
  assert.equal(await read(),'a\n');
  assert.equal(git('show',':a'),'before\n');
  assert.equal(git('rev-list','--all'),'');
});

test('long planner contracts survive dispatch to all ten workers and both leads',async t=>{
  const lengths=[1443,454,680,688,365,593,492,860,1000,962];
  const tasks=lengths.map((length,i)=>({
    id:'job'+i, team:['A','B','B','B','C','D','C','C','E','F'][i],
    goal:'finish'.padStart(length,String(i)),files:['out/'+i+'.txt'],depends:[],
  }));
  for(const i of [0,1,2,7,8]) tasks[i].files.push('other/'+i+'.js');
  tasks[8].files.push('other/layout.css','other/main.js');
  tasks[9].depends=tasks.slice(0,9).map(t=>t.id);
  tasks[9].files.push(...Array.from({length:17},(_,i)=>'extra/'+i+'.js'));
  const brief='contract-end'.padStart(4493,'b');
  const {run,states,read}=await fixture(t,tasks);
  let workers=0,leads=0;
  await run(async j=>{
    if(j.role==='planner') return {text:JSON.stringify({brief,tasks}),usage:{input:6000,output:3097}};
    if(j.role==='lead') { assert.ok(j.prompt.includes(brief)); leads++; }
    if(j.role==='worker') {
      assert.ok(j.prompt.includes(brief));
      assert.ok(j.prompt.includes(tasks.find(t=>t.id===j.id).goal));
      if(j.id==='job9') assert.equal(await readFile(join(j.cwd,'out/0.txt'),'utf8'),'job0\n');
      workers++;
    }
  },{width:1});
  assert.equal(workers,10);
  assert.equal(leads,2);
  assert.equal(states.at(-1).phase,'Applied');
  for(const job of tasks)for(const file of job.files)assert.equal(await read(file),job.id+'\n',file);
});
test('planner accepts equivalent IDs and paths and identifies unsafe assignments before dispatch',async t=>{
  const a=assignments([{id:1,files:['./a'],goal:'first'},{id:'2',files:['b'],goal:'second',dependsOn:[1]}],2);
  assert.deepEqual(a[0].files,['a']);
  assert.deepEqual(a[1].depends,['1']);
  const {run,calls,states}=await fixture(t,[task('a'),task('b','../danger')]);
  await assert.rejects(run(),/assignment 2: expected safe/);
  assert.equal(calls.length,1);
  assert.equal(states.at(-1).nodes[0].status,'failed');

});

test('execution receives entire long goals, shared instructions, lead orders and dependencies',async t=>{
  const tasks=[task('a'),task('b','b',['a']),task('c'),task('d')];
  const goal='complete goal'.padStart(70000,'g'),brief='complete contract'.padStart(30000,'s');
  const order='complete order'.padStart(4000,'o'),report='complete handoff'.padStart(6000,'r');
  tasks.forEach(job=>job.team='Core');
  tasks[0].goal=goal;
  const {run,states}=await fixture(t,tasks);
  await run(async j=>{
    if(j.role==='planner') return answer({brief,tasks});
    if(j.role==='lead') {
      assert.ok(j.prompt.includes(goal)&&j.prompt.includes(brief));
      return answer({brief:'lead',orders:{a:order}});
    }
    if(j.id==='a') {
      for(const text of [goal,order,brief]) assert.ok(j.prompt.includes(text));
      await writeFile(join(j.cwd,'a'),'updated');
      return answer(report);
    }
    if(j.id==='b') assert.ok(j.prompt.includes(report));
  },{width:1});
  assert.equal(states.at(-1).phase,'Applied');
  assert.ok(!JSON.stringify(states.at(-1)).includes(goal));
});

test('provider usage remains informational and previews only expose worker-owned text',async t=>{
  const {run,states}=await fixture(t,[task('wo','one.js'),task('wx','two.js'),task('wy','three.js')]);
  const readers=new Map();
  const overlap=barrier(t,3);
  await run(async j=>{
    if(j.role==='planner') j.onPlan({fiveHour:96});
    if(j.role==='worker') await overlap();
    if(j.id==='wo') {
      const preview=readers.get(j.id);
      assert.equal(await preview(),null);
      await writeFile(join(j.cwd,'one.js'),'const answer = 42;');
      assert.deepEqual(await preview(),{file:'one.js',text:'const answer = 42;',line:1,first:1,total:1});
    }
  },{onWorker:(id,read)=>read?readers.set(id,read):readers.delete(id)});
  assert.equal(states.at(-1).peak,3);
  assert.equal(readers.size,0);
  assert.ok(!JSON.stringify(states).includes('const answer'));
});

test('shared pool bounds concurrent projects and cancels queued work',async()=>{
  const take=createPool(()=>2),normal=new AbortController(),cancel=new AbortController();
  const first=await take(normal.signal),second=await take(normal.signal);
  const queued=take(cancel.signal);
  cancel.abort();
  await assert.rejects(queued,/abort/i);
  let started=false;
  const third=take(normal.signal).then(done=>{started=true;done();});
  await Promise.resolve();
  assert.equal(started,false);
  first();await third;second();
  assert.equal(started,true);
});

test('live editor follows middle edits, isolates teams, and keeps source out of history',async t=>{
  const body=Array.from({length:100},(_,i)=>'const item'+i+' = '+i+';').join('\n');
  const tasks=['ui','view','engine','data'].map((id,i)=>({...task(id,id+'.js'),team:i<2?'UI':'Core'}));
  const {run,states}=await fixture(t,tasks,{'ui.js':body,'engine.js':'// engine only'});
  const readers=new Map();
  await run(async j=>{
    if(j.role==='lead') {
      const n=states.at(-1).nodes.find(n=>n.role==='lead'&&n.team===(j.prompt.includes('ui.js')?'UI':'Core'));
      const sample=await readers.get(n.previewKey)();
      assert.equal(sample.file,n.team==='UI'?'ui.js':'engine.js');
      assert.equal(sample.line,null);
    }
    if(j.id==='ui') {
      const file=join(j.cwd,'ui.js');
      await writeFile(file,body.replace('item56','editedHere'));
      const read=readers.get('ui'),a=await read();
      assert.equal(a.line,57);
      assert.equal(a.first,50);
      assert.match(a.text,/editedHere/);
      assert.equal(await read(),a);
      await writeFile(file,body.replace('item56','editedHere').replace('item3 ','revised '));
      assert.equal((await read()).line,4);
    }
  },{onWorker:(key,read)=>read?readers.set(key,read):readers.delete(key)});
  assert.equal(readers.size,0);
  assert.ok(!JSON.stringify(states).includes('editedHere'));
});

test('steering reaches dependent workers, invalidates a stale review and preserves completed work',async t=>{
  const {run,calls,read}=await fixture(t,[task('a'),task('b','b',['a'])]);
  const notes=[];
  let reviews=0;
  await run(j=>{
    if(j.id==='a')notes.push('Use the second theme');
    if(j.id==='b')assert.match(j.prompt,/second theme/);
    if(j.role==='reviewer') {
      if(!reviews++)notes.push('Check contrast');
      else assert.match(j.prompt,/Check contrast/);
    }
  },{takeSteering:()=>notes.splice(0)});
  assert.equal(calls.filter(j=>j.role==='worker').length,2);
  assert.equal(reviews,2);
  assert.equal(await read('a'),'a\n');
});

test('a new browser game repairs a script-only plan before spending worker calls',async t=>{
  const paths=['package.json','tsconfig.json','main.tsx'];
  const {run,calls,read}=await fixture(t);
  let plans=0;
  await run(async j=>{
    if(j.role==='planner') {
      if(++plans===1) return answer({tasks:[task('game','game.js')]});
      assert.match(j.prompt,/strict tsconfig/);
      return answer({tasks:[{...task('game'),files:paths}]});
    }
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'package.json'),'{}');
      await writeFile(join(j.cwd,'tsconfig.json'),'{"compilerOptions":{"strict":true}}');
      await writeFile(join(j.cwd,'main.tsx'),'export const lives: number = 3;\n');
      return answer('typed entry');
    }
  },{newWeb:true,prompt:'Make a browser game'});
  assert.equal(plans,2);
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.match(await read('main.tsx'),/lives: number/);
});

test('Swarm repairs only rejected output lists and keeps the typed plan intact',async t=>{
  const {run,calls,states,read}=await fixture(t);
  const keep=['package.json','tsconfig.json','main.tsx'];
  const goal='Build the typed dashboard';
  let plans=0;
  await run(async j=>{
    if(j.role==='planner'){
      if(++plans===1) return answer({tasks:[{id:'app',goal,files:[...keep,'.env.example','src/*','/absolute/private']}]});
      assert.doesNotMatch(j.prompt,/absolute\/private/);
      return answer({files:[[...keep,'README.md']]});
    }
    if(j.role==='worker'){
      assert.match(j.prompt,/Build the typed dashboard/);
      assert.doesNotMatch(j.prompt,/\.env\.example|absolute\/private/);
      for(const file of [...keep,'README.md']) await writeFile(join(j.cwd,file),file.endsWith('json')?'{}':'export const test = true;');
      return answer('typed app');
    }
  },{newWeb:true});
  assert.equal(plans,2);
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.equal(states.at(-1).nodes[0].tokens,200);
  assert.match(await read('main.tsx'),/export const/);
});

test('invalid corrections and provider failures stop before worker dispatch',async t=>{
  for(const correction of [['.env'],['../outside'],['drops-required'],null]){
    const {run,calls,read}=await fixture(t);
    await assert.rejects(run(async()=>{
      if(calls.length===1) return answer({tasks:[{...task('a'),files:['a','.npmrc']}]});
      if(!correction) throw Error('provider unavailable');
      return answer({files:[correction]});
    }),correction?/expected safe/:/provider unavailable/);
    assert.deepEqual(calls.map(c=>c.role),['planner','planner']);
    assert.equal(await read(),'before\n');
  }
});

test('planner normalizes redundant separators and never normalizes away traversal',()=>{
  assert.deepEqual(assignments([task('a',String.raw`src\pages//./App.tsx`)],1)[0].files,['src/pages/App.tsx']);
  for(const file of ['.env.example','src/../a','src/*','C:/temp/a','/etc/passwd','src/'])
    assert.throws(()=>assignments([task('a',file)],1),/expected safe/);
});

function barrier(t,count) {
  const {promise,resolve}=Promise.withResolvers();
  const timer=setTimeout(()=>resolve(false),30000);
  t.after(()=>clearTimeout(timer));
  return async()=>{
    if(--count===0) resolve(true);
    assert.ok(await promise,'expected independent agents to overlap');
  };
}

test('expensive prerequisite unlocks every independent worker without extra calls',async t=>{
  const ids=['store','client','ui','stage'];
  const tasks=[task('base'),...ids.map(id=>task(id,id,['base']))];
  const {run,calls,states}=await fixture(t,tasks);
  const overlap=barrier(t,4);
  await run(async j=>{
    if(j.id==='base') {
      j.onUsage({input:131461});
      j.onPlan({weekly:99});
    }
    if(ids.includes(j.id)) {
      assert.equal(await readFile(join(j.cwd,'base'),'utf8'),'base\n');
      await overlap();
    }
  },{width:4});
  assert.equal(states.at(-1).peak,4);
  assert.equal(calls.filter(j=>j.role==='worker').length,5);
});

test('a merged dependency starts its successor while an unrelated worker is still busy',async t=>{
  const {run,read,states}=await fixture(t,[task('slow'),task('fast'),task('next','next',['fast'])]);
  const overlap=barrier(t,2);
  await run(async j=>{
    if(j.id==='slow') await overlap();
    if(j.id==='next'){
      assert.equal(await readFile(join(j.cwd,'fast'),'utf8'),'fast\n');
      assert.match(j.prompt,/implemented fast/);
      await overlap();
    }
  },{width:2});
  assert.equal(states.at(-1).peak,2);
  assert.equal(await read('next'),'next\n');
});

test('ready work starts when machine capacity recovers before the running worker finishes',async t=>{
  let capacity=1;
  const {run,states}=await fixture(t,[task('first'),task('second')]);
  const overlap=barrier(t,2);
  await run(async j=>{
    if(j.role!=='worker') return;
    if(j.id==='first') capacity=2;
    await overlap();
  },{capacity:()=>capacity});
  assert.equal(states.at(-1).peak,2);
});

test('a worker failure preserves independent work and holds only its dependents',async t=>{
  const {run,read,calls}=await fixture(t,[task('fails'),task('busy'),task('later','later',['fails'])]);
  const overlap=barrier(t,2);
  let drained=false;
  await assert.rejects(run(async j=>{
    if(j.role!=='worker') return;
    await overlap();
    if(j.id==='fails') throw Error('worker failed');
    await new Promise(done=>setTimeout(done,50));
    assert.equal(j.signal.aborted,false);
    await readFile(join(j.cwd,'a'));
    drained=true;
    await writeFile(join(j.cwd,'busy'),'independent output');
    return answer('done');
  }),/worker failed/);
  assert.equal(drained,true);
  assert.equal(await read(),'before\n');
  assert.equal(calls.some(j=>j.id==='later'||j.role==='reviewer'),false);
});

test('the shared pool admits waiting work when capacity grows without a release',async()=>{
  let slots=1;
  const take=createPool(()=>slots);
  const controller=new AbortController();
  const first=await take(controller.signal);
  const waiting=take(AbortSignal.timeout(10000));
  slots=2;
  const second=await waiting;
  second();
  first();
});

test('repair groups coalesce indirect overlap and stay in scope',()=>{
  const files=['a.ts','b.ts','c.ts','d.ts'];
  const groups=repairGroups(files,'review',[
    {goal:'first',files:['a.ts']},{goal:'second',files:['b.ts','c.ts']},
    {goal:'bridge',files:['a.ts','b.ts']},{goal:'other',files:['d.ts']}]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups[0].files.sort(),files.slice(0,3));
  assert.match(groups[0].goal,/first/);
  assert.match(groups[0].goal,/second/);
  assert.equal(repairGroups(files,'a.ts:2 error\nb.ts(3) error').length,2);
  assert.deepEqual(repairGroups(files,'a.ts:2 error',[{goal:'escape',files:['../x']}])[0].files,['a.ts']);
});

test('independent fixes overlap, merge and undergo fresh review before publish',{timeout:60000},async t=>{
  const {run,read,states}=await fixture(t,[task('a'),task('b'),task('c')]);
  let reviews=0,release;
  const barrier=new Promise(resolve=>{release=resolve;});
  const dirs=new Set();
  await run(async j=>{
    if(j.role==='reviewer') {
      if(++reviews===1) return answer({pass:false,summary:'issues',repairs:['a','b','c'].map(f=>({goal:'fix '+f,files:[f]}))});
      assert.equal(await read(),'before\n');
      for(const f of ['a','b','c']) assert.equal(await readFile(join(j.cwd,f),'utf8'),'fixed');
    }
    if(j.role==='repair') {
      const file=j.prompt.match(/Edit only \["([abc])"\]/)[1];
      dirs.add(j.cwd);
      if(dirs.size===3) release();
      const timer=setTimeout(release,15000);
      try { await barrier; } finally { clearTimeout(timer); }
      await writeFile(join(j.cwd,file),'fixed');
      return answer('fixed');
    }
  });
  assert.equal(reviews,2);
  assert.ok(states.some(s=>s.phase==='Repairing' && s.running===3));
  for(const f of ['a','b','c']) assert.equal(await read(f),'fixed');
});

test('a repair cannot write another repair’s file or publish partial changes',async t=>{
  const {run,read,git}=await fixture(t,[task('a'),task('b')]);
  await assert.rejects(run(async j=>{
    if(j.role==='reviewer') return answer({pass:false,repairs:['a','b'].map(f=>({goal:'fix '+f,files:[f]}))});
    if(j.role==='repair') {
      await writeFile(join(j.cwd,'b'),'fixed');
      return answer('fixed');
    }
  }),/outside|unassigned|ownership|scope|unauthorized/i);
  assert.equal(await read(),'before\n');
  assert.equal(git('status','--porcelain'),'');
});

test('partial checkpoints reject drift and only launch unfinished assignments on resume',async t=>{
  const {run,read,controller,cwd}=await fixture(t,[task('a'),task('b','b',['a'])]);
  const folder=await mkdtemp(join(tmpdir(),'swarm-saved-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{
    if(j.id==='b') controller.abort(Error('stop'));
  },{checkpoint:{folder}}),/stop/);
  const opts={signal:new AbortController().signal,checkpoint:{folder,resume:true}};
  await writeFile(join(cwd,'a'),'manual');
  await assert.rejects(run(null,opts),/clean Git|changed/);
  assert.equal(await read(),'manual');
  await writeFile(join(cwd,'a'),'before\n');
  const roles=[];
  await run(j=>{roles.push(j.id||j.role);},opts);
  assert.deepEqual(roles,['b','reviewer']);
  assert.equal(await read(),'a\n');
  assert.equal(await read('b'),'b\n');
});

test("a partial checkpoint accepts an unrelated edit but protects unfinished outputs",async t=>{
  const {run,controller,cwd}=await fixture(t,[task("a"),task("b","b",["a"])]);
  const app=join(cwd,"applet");
  await mkdir(app);
  const folder=await mkdtemp(join(tmpdir(),"sy-partial-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{if(j.id==="b")controller.abort(Error("stop"));},{cwd:app,checkpoint:{folder}}),/stop/);
  const resume=()=>({cwd:app,signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  await writeFile(join(app,"b"),"human");
  await assert.rejects(run(null,resume()),{code:"CHECKPOINT_CONFLICT"});
  await rm(join(app,"b"));
  await writeFile(join(app,"notes.txt"),"keep");
  const roles=[];
  await run(j=>{roles.push(j.id||j.role);},resume());
  assert.deepEqual(roles,["b","reviewer"]);
  assert.equal(await readFile(join(app,"notes.txt"),"utf8"),"keep");
});

test('a partial checkpoint survives a reboot that renumbers the volume, but not a replaced folder',async t=>{
  const {run,read,controller}=await fixture(t,[task('a'),task('b','b',['a'])]);
  const folder=await mkdtemp(join(tmpdir(),'swarm-reboot-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{
    if(j.id==='b') controller.abort(Error('stop'));
  },{checkpoint:{folder}}),/stop/);
  const file=join(folder,'state.json');
  const saved=JSON.parse(await readFile(file,'utf8'));
  const rewrite=(index,value)=>{
    const origin=JSON.parse(saved.origin);
    origin[index]=value;
    return writeFile(file,JSON.stringify({...saved,origin:JSON.stringify(origin)}));
  };
  const opts=()=>({signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  await rewrite(2,1);
  await assert.rejects(run(null,opts()),{code:'CHECKPOINT_CONFLICT'});
  await rewrite(1,999999999);
  const roles=[];
  await run(j=>{roles.push(j.id||j.role);},opts());
  assert.deepEqual(roles,['b','reviewer']);
  assert.equal(await read(),'a\n');
  assert.equal(await read('b'),'b\n');
});

test('resume before first merge reuses the plan and keeps cached input separate',async t=>{
  const {run,controller,states}=await fixture(t);
  const folder=await mkdtemp(join(tmpdir(),'plan-cache-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{if(j.role==='worker') controller.abort(Error('stop'));},{checkpoint:{folder}}),/stop/);
  const roles=[];
  await run(j=>{
    roles.push(j.role);
    if(j.role==='worker') for(const cacheRead of [50,100,100]) j.onUsage({input:20,cacheRead});
  },{signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  assert.deepEqual(roles,['worker','reviewer']);
  assert.equal(states.at(-1).cacheRead,100);
  assert.equal(states.at(-1).tokens,200);
});

test('stop mid-repair reuses finished fixes and unfinished findings but always reviews again',async t=>{
  const {run,controller,read}=await fixture(t,[task('a'),task('b')]);
  const folder=await mkdtemp(join(tmpdir(),'repair-cache-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(async j=>{
    if(j.role==='reviewer')return answer({pass:false,repairs:['a','b'].map(f=>({goal:'fix '+f,files:[f]}))});
    if(j.role==='repair'){
      if(j.prompt.includes('fix b'))controller.abort(Error('stop'));
      else await writeFile(join(j.cwd,'a'),'first');
      return answer('done');
    }
  },{width:1,checkpoint:{folder}}),/stop/);
  const roles=[];
  await run(async j=>{
    roles.push(j.role);
    if(j.role==='repair'){
      assert.match(j.prompt,/fix b/);
      await writeFile(join(j.cwd,'b'),'second');
      return answer('done');
    }
  },{signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  assert.deepEqual(roles,['repair','reviewer']);
  assert.equal(await read(),'first');
  assert.equal(await read('b'),'second');
});

test('missing compiler restores only on consent in isolated verification, without repair calls',async t=>{
  const {cwd,run,calls}=await fixture(t,[task('a')],{
    'package.json':JSON.stringify({scripts:{typecheck:'tsc --noEmit'}}),'bun.lock':'fixture'
  });
  const bin=await mkdtemp(join(tmpdir(),'swarm-bun-'));
  t.after(()=>rm(bin,{force:true,recursive:true}));
  await writeFile(join(bin,'bun'),`#!/bin/sh
set -e
test "$*" = "install --frozen-lockfile --ignore-scripts --backend copyfile"
mkdir -p node_modules/typescript/bin
echo 'if(process.argv[2]!=="--noEmit") process.exit(1)' >node_modules/typescript/bin/tsc
`,{mode:0o755});
  const PATH=bin+':'+process.env.PATH;
  await assert.rejects(run(null,{PATH,confirmDependencies:async()=>false}),/restore canceled/);
  await run(null,{PATH,confirmDependencies:async()=>true});
  assert.ok(!calls.some(j=>j.role==='repair'));
  await assert.rejects(readFile(join(cwd,'node_modules/typescript/bin/tsc')),/ENOENT/);
});

test('one reference study runs before planning and reaches implementation and independent review',async t=>{
  const {run,calls,states}=await fixture(t);
  let count=0;
  await run(null,{study:async charge=>{
    assert.equal(calls.length,0);
    assert.equal(states.at(-1).phase,"Researching");
    assert.equal(states.at(-1).running,1);
    count++;
    charge({input:40,output:30,cacheRead:10});
    return 'Reference workflow smoke evidence';
  }});
  assert.equal(count,1);
  for(const role of ['planner','worker','reviewer']) assert.match(calls.find(c=>c.role===role).prompt,/Reference workflow smoke evidence/);
  assert.ok(states.at(-1).cacheRead>=10);
});

test('manifest ownership follows the toolchain and directory without taking assigned files',async()=>{
  const {dependencyOutputs}=await import('../core/agent/swarm.mjs');
  for(const [manager,file,lock] of [['Bun','package.json','bun.lock'],['npm','package.json','package-lock.json'],['pnpm','package.json','pnpm-lock.yaml'],['Yarn','package.json','yarn.lock'],['Rust','Cargo.toml','Cargo.lock'],['Go','go.mod','go.sum'],['uv','pyproject.toml','uv.lock']]){
    const t={...task('a','app/'+file),goal:'Set up '+manager};
    assert.deepEqual(dependencyOutputs([t])[0].files,['app/'+file,'app/'+lock]);
    assert.deepEqual(dependencyOutputs([t,task('b','app/'+lock)])[0].files,t.files);
  }
});

test('Continue repairs an old Bun plan before first merge without repeating research',async t=>{
  const tasks=[{...task('a','package.json'),goal:'Scaffold the Bun + Vite project'}];
  const {run,controller,read}=await fixture(t,tasks);
  const folder=await mkdtemp(join(tmpdir(),'saved-bun-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{if(j.role==='worker')controller.abort(Error('stop'));},{checkpoint:{folder}}),/stop/);
  const manifest=join(folder,'state.json');
  const saved=JSON.parse(await readFile(manifest,'utf8'));
  saved.data.allowed=['package.json'];
  saved.data.tasks=tasks;
  await writeFile(manifest,JSON.stringify(saved));
  await run(async j=>{
    assert.notEqual(j.role,'planner');
    if(j.role==='worker'){
      assert.match(j.prompt,/bun\.lock/);
      await writeFile(join(j.cwd,'package.json'),'{}\n');
      await writeFile(join(j.cwd,'bun.lock'),'{}\n');
      return answer('done');
    }
  },{signal:new AbortController().signal,checkpoint:{folder,resume:true},study:()=>assert.fail('repeated research')});
  assert.equal(await read('bun.lock'),'{}\n');
});

test('legacy connection recovery handles exact names across providers and rejects ambiguity',async()=>{
  const {legacyMentions}=await import('../core/agent/code-connections.mjs');
  const entries=['Neon','GitHub','Google Drive'].map(name=>({id:name.toLowerCase(),name,connectedAt:'2026-01-01'}));
  const before=Date.parse('2026-01-02');
  assert.deepEqual([...legacyMentions(entries,'Use @Neon and @Google Drive. email@GitHub',before).keys()],['neon','google drive']);
  assert.throws(()=>legacyMentions([...entries,{...entries[0],id:'other'}],'@Neon',before));
  assert.throws(()=>legacyMentions(entries,'@GitHub',0));
});

test('restored foundation admits linked support files, persists them and never repeats the worker',async t=>{
  const job={...task('a'),files:['package.json','tsconfig.json'],goal:'Scaffold Bun and TypeScript'};
  const {run,controller,read}=await fixture(t,[job]);
  const folder=await mkdtemp(join(tmpdir(),'restore-foundation-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{if(j.role==='worker')controller.abort(Error('stop'));},{checkpoint:{folder}}),/stop/);
  const resume=()=>({signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      for(const [file,text] of Object.entries({'package.json':'{}','bun.lock':'{}','tsconfig.json':'{"extends":"./tsconfig.shared.json"}','tsconfig.shared.json':'{"extends":"./common.json"}','common.json':'{}'})) await writeFile(join(j.cwd,file),text+'\n');
      return answer('done');
    }
    if(j.role==='reviewer') throw Error('interrupted review');
  },resume()),/interrupted review/);
  const roles=[];
  await run(j=>{roles.push(j.role);},resume());
  assert.deepEqual(roles,['reviewer']);
  assert.equal(await read('common.json'),'{}\n');
  assert.equal(await read('tsconfig.shared.json'),'{"extends":"./common.json"}\n');
});
test('independent scope review admits necessary new files only on explicit approval',async t=>{
  const {run,read}=await fixture(t);
  await run(async j=>{
    if(j.role==='worker')await writeFile(join(j.cwd,'helpers.py'),'value=1\n');
    if(j.role==='reviewer' && j.prompt.includes('git diff --cached'))return answer({approved:['helpers.py'],reason:'module required by assignment'});
  });
  assert.equal(await read('helpers.py'),'value=1\n');
});
test('scope rejection saves independent siblings and blocks dependents',async t=>{
  const {run,read}=await fixture(t,[task('a'),task('b'),task('c','c',['a'])]);
  const folder=await mkdtemp(join(tmpdir(),'scope-failure-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(async j=>{
    if(j.id==='a') {
      await writeFile(join(j.cwd,'a'),'valuable draft');
      await writeFile(join(j.cwd,'.env.local'),'not mine');
      return answer('draft');
    }
    assert.notEqual(j.id,'c');
  },{checkpoint:{folder}}),/outside assignment/);
  assert.deepEqual(JSON.parse(await readFile(join(folder,'state.json'),'utf8')).data.reports.map(r=>r[0]),['b']);
  assert.equal(await read(),'before\n');
  const resumed=[];
  await run(async j=>{
    if(j.id)resumed.push(j.id);
    if(j.id==='a'){
      assert.match(j.prompt,/unverified draft/);
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'valuable draft');
      assert.equal(await readFile(join(j.cwd,'b'),'utf8'),'b\n');
    }
  },{signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  assert.deepEqual(resumed,['a','c']);
});
test('support discovery rejects protected, binary, symlink and existing edits before review',async t=>{
  const {run}=await fixture(t,[task('a')],{'a.shared.json':'original'});
  for(const file of ['a.shared.json','.env.local','link.ts','binary.ts']){
    await assert.rejects(run(async j=>{
      if(j.role==='worker'){
        if(file==='link.ts')await symlink('a',join(j.cwd,file));
        else await writeFile(join(j.cwd,file),file==='binary.ts'?Buffer.from([0,1,2]):'new');
      }
      if(j.role==='reviewer')assert.fail('unexpected review');
    }),/outside assignment|Binary edits|Unsupported file mode/);
  }
});

test('rejected unrelated additions get one local correction, without replaying the worker',async t=>{
  const {run,calls,read}=await fixture(t);
  await run(async j=>{
    if(j.role==='worker') await writeFile(join(j.cwd,'extra.py'),'example');
    if(j.role==='reviewer' && j.prompt.includes('git diff --cached'))return answer({approved:[],reason:'unrelated example'});
    if(j.role==='resolver'){
      await rm(join(j.cwd,'extra.py'));
      return answer('kept assigned files');
    }
  });
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.equal(calls.filter(j=>j.role==='resolver').length,1);
  await assert.rejects(read('extra.py'),{code:'ENOENT'});
  assert.equal(await read(),'a\n');
});

test('host excludes a rejected new test when the resolver cannot undo another worker’s write',async t=>{
  const {run,read,calls}=await fixture(t);
  await run(async j=>{
    if(j.role==='worker'){
      await mkdir(join(j.cwd,'tests/sim'),{recursive:true});
      await writeFile(join(j.cwd,'tests/sim/pathing.test.ts'),'extra');
    }
    if(j.role==='reviewer' && j.prompt.includes('git diff --cached'))return answer({approved:[],reason:'outside assignment'});
    if(j.role==='resolver')return answer('No undo history here.');
  });
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.equal(calls.filter(j=>j.role==='resolver').length,1);
  await assert.rejects(read('tests/sim/pathing.test.ts'),{code:'ENOENT'});
  assert.equal(await read(),'a\n');
});

test('parallel claims to the same new path cannot silently overwrite one another',async t=>{
  const {run,read}=await fixture(t,[task('a'),task('b')]);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,j.id),'import "./shared.ts"\n');
      await writeFile(join(j.cwd,'shared.ts'),j.id);
      return answer('complete');
    }
  }),/outside assignment/);
  await assert.rejects(read('shared.ts'),{code:'ENOENT'});
});

test('repair can supply a referenced helper before rechecking and final review',async t=>{
  const {run,read}=await fixture(t);
  let reviews=0;
  await run(async j=>{
    if(j.role==='reviewer' && ++reviews===1)return answer({pass:false,summary:'fix a',repairs:[{goal:'split helper',files:['a']}]});
    if(j.role==='repair'){
      await writeFile(join(j.cwd,'a'),'import "./library"\n');
      await writeFile(join(j.cwd,'library.ts'),'export {}\n');
      return answer('fixed');
    }
  });
  assert.equal(reviews,2);
  assert.equal(await read('library.ts'),'export {}\n');
});

test('Continue recovers two drafts, filters mixed ownership and completes an eight-worker plan',async t=>{
  const tasks=[task('a','bun.lock'),task('b','backend.ts',['a']),task('w','jobs.ts',['a']),
    task('v','view.ts',['a']),task('l','landing.ts',['a']),task('s','studio.ts',['a']),
    task('c','scripts/migrate.ts',['a','b']),task('q','proof.md',['a','b','c','w','s','v','l'])];
  const {run,read}=await fixture(t,tasks);
  const folder=await mkdtemp(join(tmpdir(),'mixed-owner-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const options={checkpoint:{folder}};
  const draft={b:'backend.ts',s:'studio.ts'};
  await assert.rejects(run(async j=>{
    if(draft[j.id]){
      await writeFile(join(j.cwd,draft[j.id]),'preserved\n');
      await writeFile(join(j.cwd,'.env.local'),'excluded');
      return answer('draft');
    }
  },options),/outside assignment/);
  const state=JSON.parse(await readFile(join(folder,'state.json'),'utf8')).data;
  assert.deepEqual(state.reports.map(([id])=>id).sort(),['a','l','v','w']);
  const ran=[];
  await run(async j=>{
    if(j.role==='worker')ran.push(j.id);
    if(draft[j.id]){
      assert.match(j.prompt,/unverified draft/);
      assert.equal(await readFile(join(j.cwd,draft[j.id]),'utf8'),'preserved\n');
      if(j.id==='b') await mkdir(join(j.cwd,'scripts'));
      await writeFile(join(j.cwd,j.id==='b'?'scripts/migrate.ts':'bun.lock'),'wrong owner\n');
      return answer('ready');
    }
    if(j.id==='c'){
      await assert.rejects(readFile(join(j.cwd,'scripts/migrate.ts')),{code:'ENOENT'});
      await mkdir(join(j.cwd,'scripts'));
    }
    if(j.role==='reviewer'){
      assert.match(j.prompt,/scripts\/migrate\.ts/);
      assert.match(j.prompt,/bun\.lock/);
    }
  },{checkpoint:{folder,resume:true},signal:new AbortController().signal});
  assert.deepEqual(ran.sort(),['b','c','q','s']);
  assert.equal(await read('bun.lock'),'a\n');
  assert.equal(await read('scripts/migrate.ts'),'c\n');
  assert.equal(await read('backend.ts'),'preserved\n');
  assert.equal(await read('studio.ts'),'preserved\n');
  assert.equal(await read('proof.md'),'q\n');
});

test('continued swarm reports the product and launch steps without temporary URLs',async t=>{
  const {run,states}=await fixture(t,[task('a')],{'package.json':'{"name":"daybook","scripts":{"dev":"vite"}}','bun.lock':''});
  const response=await run(j=>j.role==='reviewer'?answer({pass:true,summary:'Review complete',delivery:{
    title:'Continue',overview:'Browse your daily notes.',url:'http://127.0.0.1:1234',verifiedDeployment:true}}):undefined,{prompt:'Continue'});
  assert.equal(states.at(-1).delivery.title,'Daybook');
  assert.match(response,/Browse your daily notes.*bun run dev.*Review complete/s);
  assert.doesNotMatch(response,/127\.0\.0\.1|Continue/);
});
test('delivery handles executable, published and static projects',async t=>{
  const {delivery}=await import('../core/agent/delivery.mjs');
  const {cwd}=await fixture(t);
  assert.match((await delivery(cwd,['out/Sketch.exe'])).steps[0],/out\/Sketch.exe/);
  assert.match((await delivery(cwd,['index.html'])).steps[0],/index.html/);
  const url='https://app.example.com/play';
  assert.equal((await delivery(cwd,[],{url,verifiedDeployment:true})).url,url);
  assert.ok(!(await delivery(cwd,[],{url})).url);
});

test('newly merged Bun scaffold verifies known commands without running scripts',async t=>{
  const taskA=task('a','package.json');
  taskA.files.push('bun.lock');
  const {run,states,cwd}=await fixture(t,[taskA]);
  const bin=await mkdtemp(join(tmpdir(),'merged-bun-'));
  t.after(()=>rm(bin,{force:true,recursive:true}));
  await writeFile(join(bin,'bun'),`#!/bin/sh
set -e
mkdir -p node_modules/typescript/bin node_modules/vite/bin node_modules/vitest
echo 'if(process.argv[2]!=="-b") process.exit(1)' > node_modules/typescript/bin/tsc
echo 'if(process.argv[2]!=="build") process.exit(1);require("fs").mkdirSync("dist");require("fs").writeFileSync("dist/index.html","<h1>Ready</h1>")' > node_modules/vite/bin/vite.js
echo 'if(process.argv[2]!=="run") process.exit(1)' > node_modules/vitest/vitest.mjs
`,{mode:0o755});
  const report=await run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'package.json'),JSON.stringify({scripts:{typecheck:'tsc -b',build:'tsc -b && vite build',test:'vitest run',pretest:'exit 2'}}));
      await writeFile(join(j.cwd,'bun.lock'),'fixture');
      return answer('created');
    }
    if(j.role==='reviewer') assert.match(j.prompt,/Checks: git diff --check.*vitest run.*passed.*tsc -b.*passed.*vite build.*passed/);
  },{preview:true,PATH:bin+':'+process.env.PATH,confirmDependencies:async()=>true});
  t.after(()=>stopSite(cwd));
  await assert.rejects(readFile(join(cwd,'dist/index.html')),/ENOENT/);
  const url=report.match(/http:\/\/127[.]0[.]0[.]1:\d+\//)?.[0];
  assert.ok(url);
  assert.equal(await (await fetch(url)).text(),'<h1>Ready</h1>');
  assert.equal(states.at(-1).phase,'Applied');
});
test('combined verification repair sees earlier changes in the same round',async t=>{
  const {run,read}=await fixture(t,[task('a'),task('b')]);
  let round=0;
  await run(async j=>{
    if(j.role==='reviewer' && !round++)return answer({pass:false,summary:'issues',repairs:[
      {goal:'refresh evidence',files:['b'],afterIntegration:true},{goal:'fix source',files:['a']}]});
    if(j.role==='repair') {
      const final=j.prompt.includes('refresh evidence');
      if(final) assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'fixed');
      await writeFile(join(j.cwd,final?'b':'a'),final?'verified':'fixed');
      return answer('done');
    }
  });
  assert.equal(await read('b'),'verified');
});

test('review prose about an already correct file cannot restrict repairs to that file',async t=>{
  const {run,read}=await fixture(t,[task('a'),task('b')]);
  let reviews=0;
  await run(async j=>{
    if(j.role==='reviewer'){
      reviews++;
      if(reviews===1)return answer({pass:false,blockers:['Missing adapter'],summary:'b is correct.'});
      if(reviews===2)return answer({pass:false,summary:'Missing test',repairs:[{goal:'write test',files:['b']}]});
    }
    if(j.role==='repair'){
      const target=reviews===1?'a':'b';
      await writeFile(join(j.cwd,target),'repaired '+target);
      return answer('done');
    }
  });
  assert.equal(reviews,3);
  assert.equal(await read('a'),'repaired a');
  assert.equal(await read('b'),'repaired b');
});

test('whitespace alone preserves worker output and reaches independent review',async t=>{
  const {run,read}=await fixture(t);
  const text='intentional markdown break  \nnext line\n\n';
  await run(async j=>{
    if(j.role==='worker'){await writeFile(join(j.cwd,'a'),text);return answer('added text');}
    if(j.role==='reviewer') assert.match(j.prompt,/Whitespace warnings/);
  });
  assert.equal(await read(),text);
});
test('whitespace warning cannot mask a conflict marker',async t=>{
  const {run,read}=await fixture(t);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){await writeFile(join(j.cwd,'a'),'a  \n<<<<<<< ours\n');return answer('added text');}
  }),/conflict marker/);
  assert.equal(await read(),'before\n');
});

test('isolated worker error drains runnable dependencies and resume skips their saved work',async t=>{
  const {run,read}=await fixture(t,[task('blocked'),task('ok'),task('child','child',['ok'])]);
  const folder=await mkdtemp(join(tmpdir(),'independent-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(j=>{
    if(j.id==='blocked') throw Error('provider unavailable');
  },{checkpoint:{folder}}),/provider unavailable/);
  const replay=[];
  await run(j=>{if(j.role==='worker')replay.push(j.id);},{checkpoint:{folder,resume:true},signal:new AbortController().signal});
  assert.deepEqual(replay,['blocked']);
  assert.equal(await read('child'),'child\n');
});

test('optional lead outages and empty results keep the planner contract and worker checks',async t=>{
  const tasks=['a0','b0','c1','d1'].map(id=>task(id));
  const {run,calls,read,states}=await fixture(t,tasks);
  await run(j=>{
    if(j.role==='lead'){
      if(j.prompt.includes('a0')) throw Error('offline');
      return answer('');
    }
    if(j.role==='worker') assert.match(j.prompt,/Shared findings: contract/);
  });
  assert.equal(calls.filter(j=>j.role==='lead').length,2);
  assert.equal(states.at(-1).nodes.filter(n=>n.role==='lead' && n.status==='skipped').length,2);
  for(const {id} of tasks) assert.equal(await read(id),id+'\n');
});

test('lead fallback cannot bypass cancellation',async t=>{
  const {run,calls,controller}=await fixture(t,['a0','b0','c0','d0'].map(id=>task(id)));
  await assert.rejects(run(j=>{
    if(j.role==='lead'){controller.abort(Error('Stopped by user'));throw Error('offline');}
  }),/Stopped by user/);
  assert.ok(!calls.some(j=>j.role==='worker'));
});

test('ambiguous activation rejection is clarified in read-only review without a project-wide repair',async t=>{
  const {run,read,calls}=await fixture(t);
  let reviews=0;
  const report=await run(j=>{
    if(j.role==='reviewer'){
      if(!reviews++)return answer({pass:false,summary:'The local patch is sound but the account is read-only.',repairs:[]});
      assert.match(j.prompt,/Explicitly state localPass/);
      return answer({pass:false,localPass:true,externalSetup:['Choose a workspace and grant write access.'],summary:'Local checks passed.'});
    }
  });
  assert.match(report,/Choose a workspace/);
  assert.equal(calls.some(j=>j.role==='repair'),false);
  assert.equal(await read(),'a\n');
});
test('contradictory approval with local defects never publishes',async t=>{
  const {run,read}=await fixture(t);
  await assert.rejects(run(j=>j.role==='reviewer'?answer({pass:true,localPass:true,summary:'Incomplete',blockers:['missing adapter'],externalSetup:['Grant access']}):undefined),/verification failed/);
  assert.equal(await read(),'before\n');
});

test('Swarm handles more than 512 MiB and omits only marked Cargo caches in plain folders',async t=>{
  const {truncate,stat}=await import('node:fs/promises');
  const {withRepository}=await import('../core/agent/swarm-git.mjs');
  const {cwd}=await fixture(t);
  await rm(join(cwd,'.git'),{recursive:true});
  await mkdir(join(cwd,'target'));
  await writeFile(join(cwd,'target/CACHEDIR.TAG'),'cache');
  await mkdir(join(cwd,'src/target'),{recursive:true});
  await writeFile(join(cwd,'src/target/index.js'),'source');
  const big=join(cwd,'audio.bin');
  await writeFile(big,'');
  await truncate(big,513*1024**2);
  await withRepository(cwd,new AbortController().signal,process.env.PATH,async ({integration})=>{
    assert.equal((await stat(join(integration,'audio.bin'))).size,513*1024**2);
    assert.equal(await readFile(join(integration,'src/target/index.js'),'utf8'),'source');
    await assert.rejects(stat(join(integration,'target')),{code:'ENOENT'});
  });
  if(process.env.SY_LARGE_SNAPSHOT==="1") {
    const size=8192*1024**2+1;
    await truncate(big,size);
    await withRepository(cwd,new AbortController().signal,process.env.PATH,async ({integration})=>{
      assert.equal((await stat(join(integration,'audio.bin'))).size,size);
    });
  }
});

test('Swarm omits new worker Cargo caches while retaining tracked target files and unrelated target source',async t=>{
  const {withRepository}=await import('../core/agent/swarm-git.mjs');
  const {cwd,git}=await fixture(t);
  await mkdir(join(cwd,'target'));
  await writeFile(join(cwd,'target/source.rs'),'original');
  await git('add','target/source.rs');
  await git('-c','user.name=Fixture','-c','user.email=test@localhost','commit','-qm','source');
  await withRepository(cwd,new AbortController().signal,process.env.PATH,async ({isolate,merge,integration})=>{
    const files=['src/target/index.js','target/source.rs'];
    const change=await isolate(files,async dir=>{
      await mkdir(join(dir,'src/target'),{recursive:true});
      await writeFile(join(dir,'target/CACHEDIR.TAG'),'cache');
      await writeFile(join(dir,'target/large.bin'),'build');
      for(const f of files) await writeFile(join(dir,f),'updated');
      return 'done';
    });
    assert.deepEqual(change.edits.sort(),files);
    await merge(change);
    for(const f of files) assert.equal(await readFile(join(integration,f),'utf8'),'updated');
    await assert.rejects(readFile(join(integration,'target/large.bin')),{code:'ENOENT'});
  });
});

test('unattended Swarm retries a timed out Git add without replaying workers or duplicate verification',
  {skip:process.platform==='win32',timeout:150000}, async t=>{
  const bin=await mkdtemp(join(tmpdir(),'sy-stage-recovery-'));
  t.after(()=>rm(bin,{recursive:true,force:true}));
  const git=execFileSync('which',['git'],{encoding:'utf8'}).trim();
  const count=join(bin,'checks');
  const {run,read,calls,states}=await fixture(t,[task('one','a'),task('two','b')],{
    'combined.test.cjs':"const fs=require('fs');fs.appendFileSync("+JSON.stringify(count)+",'check\\n');require('assert').equal(fs.readFileSync('a','utf8')+fs.readFileSync('b','utf8'),'one\\ntwo\\n')"
  });
  await writeFile(join(bin,'git'),`#!/bin/sh
case "$PWD" in
  */agent-*) case " $* " in
    *" add -A "*) if "${git}" diff --quiet && [ ! -f b ]; then exec "${git}" "$@"; fi
      if [ -f b ] && "${git}" ls-files --error-unmatch b >/dev/null 2>&1 && "${git}" diff --quiet; then exec "${git}" "$@"; fi
      echo stage >> "${bin}/attempts"
      if mkdir "${bin}/first" 2>/dev/null; then exec sleep 90; fi ;;
  esac ;;
esac
exec "${git}" "$@"
`,{mode:0o755});
  let review=0,steer=[];
  await run(async j=>{
    assert.match(j.prompt,/host owns combined verification/);
    if(j.role==='reviewer' && ++review===1) steer.push('Check both edits together again.');
  },{PATH:bin+':'+process.env.PATH,takeSteering:()=>steer.splice(0)});
  assert.equal(await read(),'one\n');
  assert.equal(await read('b'),'two\n');
  assert.equal(calls.filter(j=>j.role==='worker').length,2);
  assert.equal(review,2);
  assert.equal(await readFile(join(bin,'attempts'),'utf8'),'stage\nstage\nstage\n');
  assert.equal(await readFile(count,'utf8'),'check\n');
  assert.equal(states.at(-1).phase,'Applied');
});

test('a merged Cargo project runs one offline check per revision and repairs compiler failures', {skip:process.platform==='win32'}, async t=>{
  const {run,read,states}=await fixture(t,[task('one','a'),task('two','b')],{'Cargo.toml':'[workspace]','Cargo.lock':'version = 3'});
  const bin=await mkdtemp(join(tmpdir(),'sy-cargo-check-'));
  t.after(()=>rm(bin,{force:true,recursive:true}));
  await writeFile(join(bin,'cargo'),`#!/bin/sh
set -eu
[ "$*" = "check --locked --offline --jobs 2 --message-format short" ]
test -f a && test -f b
echo check >> "${bin}/checks"
if ! grep -q fixed a; then echo 'a:3:4: error[E0506]: private-diagnostic';exit 1;fi
`,{mode:0o755});
  await run(async j=>{
    if(j.role==='repair'){
      assert.match(j.prompt,/E0506/);
      assert.doesNotMatch(j.prompt,/private-diagnostic/);
      await writeFile(join(j.cwd,'a'),'fixed');
      return answer('corrected');
    }
  },{PATH:bin+':'+process.env.PATH});
  assert.equal(await read('a'),'fixed');
  assert.equal(await readFile(join(bin,'checks'),'utf8'),'check\ncheck\n');
  assert.equal(states.at(-1).phase,'Applied');
});

test('imported nested app publishes only inside the selected folder and preserves the parent index', async t=>{
  const {cwd,git,run,read,states}=await fixture(t,[task('one','a'),task('two','new.txt')]);
  const app=join(cwd,'apps','my app');
  await mkdir(app,{recursive:true});
  await writeFile(join(cwd,'.gitignore'),'ignored.txt\n');
  await writeFile(join(app,'a'),'original\n');
  await writeFile(join(app,'gone'),'deleted\n');
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@localhost','commit','-qm','nested');
  await rm(join(app,'gone'));
  await writeFile(join(app,'a'),'staged\n');
  git('add','apps');
  await writeFile(join(app,'a'),'local edits\n');
  await writeFile(join(app,'extra'),'local file');
  await writeFile(join(app,'ignored.txt'),'ignored');
  await writeFile(join(cwd,'a'),'sibling edits');
  const index=git('write-tree');
  await run(async j=>{
    if(j.role==='worker'){
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'local edits\n');
      assert.equal(await readFile(join(j.cwd,'extra'),'utf8'),'local file');
      for(const f of ['ignored.txt','gone','apps']) await assert.rejects(readFile(join(j.cwd,f)),{code:'ENOENT'});
    }
  },{cwd:app,width:2});
  assert.equal(states.at(-1).phase,'Applied');
  assert.equal(await read('apps/my app/a'),'one\n');
  assert.equal(await read('apps/my app/new.txt'),'two\n');
  assert.equal(await read(),'sibling edits');
  assert.equal(git('write-tree'),index);
  await assert.rejects(readFile(join(cwd,'new.txt')),{code:'ENOENT'});
});
test('nested app rejects concurrent edits before publication',async t=>{
  const {cwd,run,read}=await fixture(t);
  const app=join(cwd,'empty');
  await mkdir(app);
  await assert.rejects(run(async j=>{
    if(j.role==='reviewer') await writeFile(join(app,'a'),'new user work');
  },{cwd:app}),/Project changed/);
  assert.equal(await read('empty/a'),'new user work');
});

test('direct assignments skip redundant leads, stream usage and still wait for prerequisites and review',async t=>{
  const tasks=['a','b','c','d'].map((id,i)=>({...task(id,id,i===1?['a']:[]),team:i<2?'First':'Second',direct:true}));
  const {run,calls,states,read}=await fixture(t,tasks,{'index.html':'hello','unrelated.txt':'unrelated'});
  await run(async j=>{
    if(j.role==='planner') {
      assert.match(j.prompt,/Known project entry points \(partial\): index.html\./);
      assert.doesNotMatch(j.prompt,/unrelated.txt/);
      j.onUsage({input:42,output:1});
      assert.ok(states.some(s=>s.running===1 && s.tokens===43));
    }
    if(j.role==='worker') {
      assert.match(j.prompt,/Shared findings: contract/);
      if(j.id==='b') assert.match(j.prompt,/Prerequisites: a: implemented a/);
    }
  });
  assert.deepEqual(calls.map(j=>j.role),['planner','worker','worker','worker','worker','reviewer']);
  assert.equal(states.at(-1).tokens,600);
  assert.equal(await read('b'),'b\n');
});

test('direct assignments retain a lead for a team with unresolved decisions',async t=>{
  const tasks=['a','b','c','d'].map((id,i)=>({...task(id),team:i<2?'Ready':'Complex',direct:i!==3}));
  const {run,calls}=await fixture(t,tasks);
  await run();
  const leads=calls.filter(j=>j.role==='lead');
  assert.equal(leads.length,1);
  assert.match(leads[0].prompt,/Complex/);
});

test('completed checkpoint tolerates unrelated nested edits but rejects changed outputs and repeats review',async t=>{
  const {cwd,run}=await fixture(t);
  const app=join(cwd,'app');
  await mkdir(app);
  const output=join(app,'a'),other=join(app,'other');
  const original='header\n1\n2\n3\n4\n5\n6\nend\n';
  await writeFile(output,original);
  const folder=await mkdtemp(join(tmpdir(),'sy-complete-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(async j=>{
    if(j.role==='worker') {
      await writeFile(join(j.cwd,'a'),original.replace('end','updated'));
      return answer('ready');
    }
    if(j.role==='reviewer') throw Error('review interrupted');
  },{cwd:app,checkpoint:{folder}}),/review interrupted/);
  const resume=()=>({cwd:app,signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  await writeFile(output,original.replace('header','manual'));
  await assert.rejects(run(null,resume()),{code:'CHECKPOINT_CONFLICT'});
  assert.match(await readFile(output,'utf8'),/^manual/);
  await writeFile(output,original);
  await writeFile(other,'keep me');
  const roles=[];
  await run(j=>{roles.push(j.role);},resume());
  assert.deepEqual(roles,['reviewer']);
  assert.equal(await readFile(output,'utf8'),original.replace('end','updated'));
  assert.equal(await readFile(other,'utf8'),'keep me');
});

test('a mixed team keeps file ownership stable and uses spare seats for plan reviews',async t=>{
  const {run,calls,states,read}=await fixture(t,[task('a'),task('b','b',['a'])]);
  await run(j=>j.role==='lead'?answer('Review the empty state'):undefined,
    {labels:['Planner','First','Second','Advisor']});
  assert.deepEqual(calls.filter(j=>j.role==='worker').map(j=>[j.id,j.seat]),[['a',1],['b',2]]);
  assert.equal(calls.find(j=>j.role==='lead').seat,3);
  assert.match(calls.find(j=>j.role==='worker').prompt,/Review the empty state/);
  assert.equal(states.at(-1).nodes.find(n=>n.id==='a').route,'First');
  assert.equal(await read('b'),'b\n');
});

test("project threshold stops the team before publication",async t=>{
  const {run,read,states}=await fixture(t);
  await assert.rejects(run(null,{tokenLimit:150}),/token threshold/i);
  assert.equal(await read(),"before\n");
  assert.equal(states.at(-1).phase,"Failed");
});

test('DeepSeek planner cutoff recovers before dispatching exactly one worker',async t=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  const {run,calls,states,read}=await fixture(t);
  let attempts=0;
  await run(async j=>{
    if(j.role!=='planner')return;
    return runLoop({...j,source:{id:'deepseek',kind:'key'},codeSession:true,access:'read_only',
      swarmRole:j.role,planRecords:j.planRecords,model:'fixture',domain:{tools:[]},inferFn:async request=>{
        assert.equal(request.reportCutoff,true);
        const truncated=++attempts===1;
        return {finishReason:truncated?'length':'stop',usage:{input:30,output:20},
          message:{role:'assistant',content:truncated?'{"brief":':JSON.stringify({brief:'contract',tasks:[task('a')]})}};
      }});
  });
  assert.equal(attempts,2);
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.equal(states.at(-1).phase,'Applied');
  assert.equal(await read(),'a\n');
});

test('CLI cutoff replacement counts all attempts and never dispatches partial plans',async t=>{
  const {run,calls,states}=await fixture(t);
  let attempts=0;
  await run(j=>{
    if(j.role!=='planner')return;
    if(++attempts===1)return {...answer({tasks:[task('bad')]}),cutoff:true};
    assert.match(j.prompt,/shorter/);
  });
  assert.equal(attempts,2);
  assert.deepEqual(calls.filter(j=>j.role==='worker').map(j=>j.id),['a']);
  assert.equal(states.at(-1).nodes[0].tokens,200);
});

test('master plan survives cutoff and dispatches each assignment once after validation',async t=>{
  const tasks=[task('a'),task('b','b',['a'])];
  const {run,calls,states}=await fixture(t,tasks);
  let attempts=0;
  await run(j=>{
    if(j.role!=='planner')return;
    assert.ok(j.planRecords);
    if(!attempts++)return {...answer([JSON.stringify({brief:'contract',ids:['a','b']}),JSON.stringify(tasks[0]),'{"id":"b"'].join('\n')),cutoff:true};
    assert.match(j.prompt,/remaining IDs in order.*\["b"\]/);
    assert.equal(calls.filter(c=>c.role==='worker').length,0);
    return answer(tasks[1]);
  });
  assert.equal(attempts,2);
  assert.deepEqual(calls.filter(j=>j.role==='worker').map(j=>j.id),['a','b']);
  assert.equal(states.at(-1).phase,'Applied');
});

test('worker interruption keeps assigned edits private and resumes without replanning',async t=>{
  const {run,read}=await fixture(t);
  const folder=await mkdtemp(join(tmpdir(),'worker-interruption-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'a'),'incomplete');
      await writeFile(join(j.cwd,'unassigned'),'other');
      throw Error('provider stopped');
    }
  },{checkpoint:{folder}}),/unverified draft/);
  assert.equal(await read(),'before\n');
  await run(async j=>{
    assert.notEqual(j.role,'planner');
    if(j.role==='worker'){
      assert.match(j.prompt,/unverified draft/);
      assert.equal(await readFile(join(j.cwd,'a'),'utf8'),'incomplete');
      await assert.rejects(readFile(join(j.cwd,'unassigned')),/ENOENT/);
    }
  },{signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  assert.equal(await read(),'a\n');
});

test('combined checks recognize typecheck plus production build without accepting arbitrary commands',async()=>{
  const {mergedChecks}=await import('../core/agent/code-verify.mjs');
  assert.deepEqual(mergedChecks([],{typecheck:'tsc --noEmit',build:'tsc --noEmit && vite build'},[]),['tsc --noEmit','vite build']);
  assert.deepEqual(mergedChecks([],{build:'tsc --noEmit && vite build && echo extra'},[]),[]);
});

test('new placeholder lock requires consent and gets resolved before frozen verification',async t=>{
  const tasks=[task('p','package.json'),task('l','bun.lock')];
  const {run,read}=await fixture(t,tasks);
  const bin=await mkdtemp(join(tmpdir(),'lock-gen-'));
  t.after(()=>rm(bin,{force:true,recursive:true}));
  await writeFile(join(bin,'bun'),`#!/bin/sh
set -e
if test "$*" = "install --lockfile-only --ignore-scripts"; then
  test ! -e a
  echo '{"packages":{"typescript":[]}}' >bun.lock
else
  test "$*" = "install --frozen-lockfile --ignore-scripts --backend copyfile"
  grep typescript bun.lock
  mkdir -p node_modules/typescript/bin
  echo 'process.exit(0)' >node_modules/typescript/bin/tsc
fi`,{mode:0o755});
  const worker=async j=>{
    if(j.role!=='worker')return;
    await writeFile(join(j.cwd,tasks.find(t=>t.id===j.id).files[0]),JSON.stringify(j.id==='l'?{packages:{}}:{scripts:{typecheck:'tsc --noEmit'},devDependencies:{typescript:'^5.9.2'}}));
    return answer('ok');
  };
  const PATH=bin+':'+process.env.PATH;
  await assert.rejects(run(worker,{PATH,confirmDependencies:async()=>false}),/resolution canceled/);
  const modes=[];
  await run(worker,{signal:new AbortController().signal,PATH,confirmDependencies:async m=>{modes.push(m);return true;}});
  assert.equal(modes[0],'resolve');
  assert.match(await read('bun.lock'),/typescript/);
});

test('combine independent Vitest and TypeScript locations without passing through raw output',async t=>{
  const {combinedChecks}=await import('../core/agent/code-verify.mjs');
  const cwd=await mkdtemp(join(tmpdir(),'multi-findings-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  for(const [file,line] of [['vitest/vitest.mjs','a.test.ts:2:5 b.test.ts:3:6'],['typescript/bin/tsc','c.ts(5,1): error TS2304']]){
    await mkdir(join(cwd,'node_modules',file,'..'),{recursive:true});
    await writeFile(join(cwd,'node_modules',file),'console.error('+JSON.stringify(line+' PRIVATE')+'); process.exit(1)');
  }
  await assert.rejects(combinedChecks({cwd,signal:new AbortController().signal,PATH:process.env.PATH,
    plan:['vitest run','tsc --noEmit'],files:['a.test.ts','b.test.ts','c.ts']}),error=>{
      assert.doesNotMatch(error.message,/PRIVATE/);
      assert.equal(repairGroups(['a.test.ts','b.test.ts','c.ts'],error.message).length,3);
      return true;
    });
});

test('failed assertions can repair shared production imports without overlapping workers or extending scope',async t=>{
  const {diagnosticGroups}=await import('../core/agent/swarm.mjs');
  const {cwd}=await fixture(t);
  const files=['one.test.ts','two.test.ts','src/library.ts'];
  for(const file of files.slice(0,2))await writeFile(join(cwd,file),"import {x} from './src/library'; import {y} from './other';");
  const groups=await diagnosticGroups(cwd,files,'vitest run · one.test.ts:5:2\nvitest run · two.test.ts:6:2');
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].files.sort(),files.sort());
});

test('unattended run survives a planner cutoff, rejected tool batch and failing host check',async t=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  const {infer}=await import('../core/agent/inference.mjs');
  const {workspaceTools}=await import('../core/agent/tools.mjs');
  const tasks=[task('impl','answer.js'),task('check','answer.test.js')];
  const {run,calls,states,read}=await fixture(t,tasks,{'package.json':'{"scripts":{"test":"node --test"}}'});
  let pages=0,turns=0;
  await run(async j=>{
    if(j.role==='planner'){
      if(!pages++)return {...answer([JSON.stringify({brief:'Implement forty two',ids:['impl','check']}),JSON.stringify(tasks[0]),'{"id":"ch'].join('\n')),cutoff:true};
      assert.match(j.prompt,/remaining IDs in order.*\["check"\]/);
      return answer(tasks[1]);
    }
    if(j.role==='worker' && j.id==='check'){
      await writeFile(join(j.cwd,'answer.test.js'),"require('node:assert/strict').equal(require('./answer.js'),42);\n");
      return answer('test ready');
    }
    if(j.role==='worker'){
      const edit={id:'one',type:'function',function:{name:'edit_file',arguments:JSON.stringify({path:'answer.js',before:'',after:'module.exports=41;\n'})}};
      return runLoop({codeSession:true,swarmRole:'worker',workerFiles:j.workerFiles,access:'full_access',source:{kind:'key'},prompt:j.prompt,
        signal:j.signal,domain:workspaceTools({roots:{role:j.cwd},access:'workspace_write',workerFiles:j.workerFiles}),
        inferFn:args=>infer({...args,baseUrl:'http://127.0.0.1:1/v1',model:'fixture',fetchImpl:async()=>{
          turns++;
          if(turns===2)await assert.rejects(readFile(join(j.cwd,'answer.js')),/ENOENT/);
          const message=turns===1?{tool_calls:[edit,{id:'bad',type:'function',function:{name:'unavailable',arguments:'{}'}}]}:
            turns===2?{tool_calls:[edit]}:{content:'done'};
          return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:10,completion_tokens:5}});
        }})});
    }
    if(j.role==='repair'){
      assert.ok(j.workerFiles.includes('answer.js'));
      await writeFile(join(j.cwd,'answer.js'),'module.exports=42;\n');
      return answer('fixed');
    }
  });
  assert.equal(turns,3);
  assert.deepEqual(calls.map(j=>j.role),['planner','planner','worker','worker','repair','reviewer']);
  assert.equal(states.at(-1).phase,'Applied');
  assert.equal(await read('answer.js'),'module.exports=42;\n');
});

test('isolated worker continues clean cutoffs and invalid tool batches without replaying earlier writes',async t=>{
  const {run,calls,read,states}=await fixture(t,[{...task('impl'),files:['first.ts','second.ts']}]);
  const {runLoop}=await import('../core/agent/loop.mjs');
  const {workspaceTools}=await import('../core/agent/tools.mjs');
  let attempts=0;
  await run(async j=>{
    if(j.role!=='worker')return;
    const attempt=++attempts;
    if(attempt>1){
      assert.deepEqual(j.missingFiles,['second.ts']);
      assert.equal(await readFile(join(j.cwd,'first.ts'),'utf8'),'first');
      assert.match(j.prompt,/Continue this same assignment/);
    }
    const domain=workspaceTools({roots:{role:j.cwd},access:'workspace_write',workerFiles:j.workerFiles});
    let turn=0;
    return runLoop({...j,swarmRole:j.role,codeSession:true,allowCutoff:true,access:'full_access',source:{kind:'key',id:'deepseek'},domain,
      inferFn:async()=>{
        ++turn;
        const usage={input:10,output:5},message={role:'assistant',content:'done'};
        const call=(name,args)=>({id:String(turn),type:'function',function:{name,arguments:JSON.stringify(args)}});
        if(attempt===1 && turn===1)message.tool_calls=[call('edit_file',{path:'first.ts',before:'',after:'first'})];
        else if(attempt<3)return {usage,message,finishReason:attempt===1?'length':'unavailable_tool',discardedCalls:true};
        else if(turn<=6)message.tool_calls=[call('read_file',{path:'parallel.ts'})];
        else if(turn===7)message.tool_calls=[call('edit_file',{path:'second.ts',before:'',after:'second'})];
        return {usage,message};
      }});
  });
  assert.equal(attempts,3);
  assert.equal(calls.filter(j=>j.role==='planner').length,1);
  assert.equal(states.at(-1).phase,'Applied');
  assert.equal(await read('second.ts'),'second');
  assert.equal(states.at(-1).nodes.find(n=>n.role==='worker').tokens,225);
});

test('worker recovery is bounded and never publishes partial work',async t=>{
  const {run,read,calls}=await fixture(t);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'a'),'partial');
      return {...answer('partial'),cutoff:true};
    }
  }),/recovery exhausted/);
  assert.equal(calls.filter(j=>j.role==='worker').length,3);
  assert.equal(await read('a'),'before\n');
});

test('missing directories and failed local edits recover before dependent workers start',async t=>{
  const {run,calls,read}=await fixture(t,[task('menus','src/ui/Menus.tsx'),task('integration','index.ts',['menus']),task('testing','tests.ts',['integration'])]);
  const {runLoop}=await import('../core/agent/loop.mjs');
  const {workspaceTools}=await import('../core/agent/tools.mjs');
  let attempts=0;
  await run(async j=>{
    if(j.role!=='worker')return;
    if(j.id==='integration')assert.equal(await readFile(join(j.cwd,'src/ui/Menus.tsx'),'utf8'),'export {}');
    if(j.id!=='menus')return;
    const domain=workspaceTools({roots:{role:j.cwd},access:'workspace_write',workerFiles:j.workerFiles});
    const attempt=++attempts;
    let turn=0;
    if(attempt===2)assert.match(j.prompt,/A tool or path was unavailable/);
    return runLoop({...j,swarmRole:j.role,codeSession:true,allowCutoff:true,access:'full_access',source:{kind:'key',id:'custom'},domain,
      inferFn:async()=>{
        ++turn;
        const message={role:'assistant',content:'done'};
        const call=(name,args)=>({id:String(turn),type:'function',function:{name,arguments:JSON.stringify(args)}});
        if(attempt===1 && turn<=5)message.tool_calls=[call('list_files',{path:'absent'+turn})];
        else if(attempt===1)message.tool_calls=[call('create_directory',{path:'missing/dir'+turn})];
        else if(turn===1)message.tool_calls=[call('edit_file',{path:'src/ui/Menus.tsx',before:'',after:'export {}'})];
        return {message,usage:{input:10,output:5}};
      }});
  });
  assert.equal(attempts,2);
  assert.deepEqual(calls.filter(j=>j.role==='worker').map(j=>j.id),['menus','menus','integration','testing']);
  assert.equal(await read('src/ui/Menus.tsx'),'export {}');
});

test('24 assignments recover in parallel, finish missing files and pass a real host check after repair',async t=>{
  const modules=Array.from({length:22},(_,i)=>task('part'+i,'part'+i+'.js'));
  const tasks=[...modules,task('combine','total.js',modules.map(m=>m.id)),task('verify','total.test.js',['combine'])];
  const {run,read,states,calls}=await fixture(t,tasks,{'package.json':'{"scripts":{"test":"node --test"}}'});
  const seen=new Map();
  await run(async j=>{
    if(j.role==='repair'){
      assert.ok(j.workerFiles.includes('total.js'));
      await writeFile(join(j.cwd,'total.js'),"module.exports=Array.from({length:22},(_,i)=>require('./part'+i)).reduce((a,b)=>a+b,0);\n");
      return answer('sum fixed');
    }
    if(j.role!=='worker')return;
    const prior=seen.get(j.id);
    if(prior)assert.equal(j.cwd,prior);
    seen.set(j.id,j.cwd);
    if(j.id==='combine'){
      for(const m of modules)assert.equal(await readFile(join(j.cwd,m.files[0]),'utf8'),'module.exports=1;\n');
      await writeFile(join(j.cwd,'total.js'),'module.exports=21;\n');
    }else if(j.id==='verify'){
      await writeFile(join(j.cwd,'total.test.js'),"require('node:assert/strict').equal(require('./total.js'),22);\n");
    }else{
      if(!prior)return {...answer('truncated'),cutoff:true};
      if(j.id==='part0' && !j.prompt.includes('handoff was incomplete'))return answer('premature handoff');
      await writeFile(join(j.cwd,j.workerFiles[0]),'module.exports=1;\n');
    }
    return answer('ready');
  },{width:6});
  assert.equal(states.at(-1).phase,'Applied');
  assert.ok(states.at(-1).peak>1 && states.at(-1).peak<=6);
  assert.equal(calls.filter(j=>j.role==='planner').length,1);
  assert.equal(calls.filter(j=>j.role==='repair').length,1);
  assert.equal(calls.filter(j=>j.id==='part0').length,3);
  assert.equal(seen.size,24);
  assert.deepEqual(states.at(-1).nodes.filter(n=>n.role==='checks').map(n=>n.status),['failed','done']);
  assert.equal(calls.filter(j=>j.role==='reviewer').length,1);
  assert.match(await read('total.js'),/reduce/);
});

test('an incomplete recovery cannot release dependents or publish a partial patch',async t=>{
  const {run,read,calls}=await fixture(t,[{...task('first'),files:['part.js','missing.js']},task('dependent','app.js',['first'])]);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      if(!j.prompt.includes('Continue this same assignment')){
        await writeFile(join(j.cwd,'part.js'),'partial');
        return {...answer('partial'),cutoff:true};
      }
      return answer('done');
    }
  }),/Missing assigned outputs: missing.js/);
  assert.equal(calls.filter(j=>j.id==='dependent').length,0);
  await assert.rejects(read('part.js'),{code:'ENOENT'});
});

for(const stop of ['cancel','budget','external'])test('worker continuation respects '+stop,async t=>{
  const {run,controller,calls,read}=await fixture(t);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'a'),'partial');
      if(stop==='cancel')controller.abort(Error('user cancelled'));
      return {...answer('partial'),cutoff:true};
    }
  },{tokenLimit:stop==='budget'?190:0,connectionTask:stop==='external'?()=>{}:undefined}),
    stop==='cancel'?/cancelled/:stop==='budget'?/token threshold/:/output limit/);
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  assert.equal(await read(),'before\n');
});

test('a directory cannot impersonate a recovered output file',async t=>{
  const {run,calls,read}=await fixture(t,[{...task('impl'),files:['part.js','missing.js']}]);
  await assert.rejects(run(async j=>{
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'part.js'),'partial');
      await mkdir(join(j.cwd,'missing.js'));
      return {...answer('partial'),cutoff:true};
    }
  }),/Expected an assigned file at missing.js/);
  assert.equal(calls.filter(j=>j.role==='worker').length,1);
  await assert.rejects(read('part.js'),{code:'ENOENT'});
});

for(const cancel of [false,true])test('research stops before planning on '+(cancel?'cancellation':'token threshold'),async t=>{
  const {run,calls,states,controller}=await fixture(t);
  await assert.rejects(run(null,{tokenLimit:50,study:async(charge,signal)=>{
    if(cancel)controller.abort(Error('cancelled study'));
    try{charge({input:40,output:10});}finally{assert.equal(signal.aborted,true);}
    return 'unused';
  }}),cancel?/cancelled study/:/token threshold/);
  assert.deepEqual(calls,[]);
  assert.equal(states.at(-1).phase,cancel?'Stopped':'Failed');
  assert.equal(states.at(-1).tokens,cancel?0:50);
});

for(const team of [true,false])test('saved '+(team?'team':'solo')+' seats cannot be silently reassigned before resume',async t=>{
  const {run,calls,controller}=await fixture(t);
  const folder=await mkdtemp(join(tmpdir(),'roster-'));
  t.after(()=>rm(folder,{force:true,recursive:true}));
  const solo={labels:[],routes:[{provider:'first',model:'model-a',effort:'low'}]};
  const pair={labels:['Lead','Worker'],routes:[...solo.routes,{provider:'second',model:'model-b',effort:'high'}]};
  const original=team?pair:solo;
  await assert.rejects(run(j=>{if(j.role==='worker')controller.abort(Error('stop'));},
    {...original,checkpoint:{folder}}),/stop/);
  const resume=options=>run(null,{...options,checkpoint:{folder,resume:true},signal:new AbortController().signal});
  const before=calls.length;
  for(const changed of [team?solo:pair,...['provider','model','effort'].map(key=>({...original,
    routes:original.routes.map((r,i)=>i===original.routes.length-1?{...r,[key]:'changed'}:r)}))])
    await assert.rejects(resume(changed),/original Mega Cook/);
  assert.equal(calls.length,before);
  const manifest=join(folder,'state.json');
  const legacy=JSON.parse(await readFile(manifest,'utf8'));
  delete legacy.data.roster;
  await writeFile(manifest,JSON.stringify(legacy));
  await assert.rejects(resume(team?solo:pair),/original Mega Cook/);
  assert.equal(calls.length,before);
  await resume(original);
  assert.equal(calls.findLast(j=>j.role==='worker').seat,team?1:undefined);
});

for(const external of [false,true])test('first handoff missing new outputs '+(external?'cannot replay external work':'continues in place without generated locks'),async t=>{
  const {run,calls,read}=await fixture(t,[{...task('impl'),files:['one.ts','two.ts','package-lock.json']}]);
  let first;
  const result=run(async j=>{
    if(j.role!=='worker')return;
    if(!first){
      first=j.cwd;
      await writeFile(join(j.cwd,'one.ts'),'one');
    }else{
      assert.equal(j.cwd,first);
      assert.equal(await readFile(join(j.cwd,'one.ts'),'utf8'),'one');
      assert.deepEqual(j.missingFiles,['two.ts']);
      await writeFile(join(j.cwd,'two.ts'),'two');
    }
    return answer('done');
  },{connectionTask:external?()=>{}:undefined});
  if(external)await assert.rejects(result,/Missing assigned outputs: two.ts/);
  else {await result;assert.equal(await read('two.ts'),'two');}
  assert.equal(calls.filter(j=>j.role==='worker').length,external?1:2);
});

test('progress across five partial handoffs finishes in one checkout without replaying files',async t=>{
  const files=Array.from({length:6},(_,i)=>'unit'+i+'.ts');
  const {run,calls,read}=await fixture(t,[{...task('impl'),files}]);
  let turn=0;
  await run(async j=>{
    if(j.role!=='worker')return;
    if(turn)assert.deepEqual(j.missingFiles,files.slice(turn));
    const f=files[turn++];
    await writeFile(join(j.cwd,f),f,{flag:'wx'});
    return {...answer('handoff'),cutoff:turn%2===1};
  });
  assert.equal(turn,6);
  assert.equal(new Set(calls.filter(j=>j.role==='worker').map(j=>j.cwd)).size,1);
  for(const file of files)assert.equal(await read(file),file);
});

test('two shell-free workers recover missing files via create-only handoffs and independent review',async t=>{
  const {run,read,calls}=await fixture(t,[task('report','report.mjs'),task('docs','README.md')]);
  await run(j=>{
    if(j.role!=='worker')return;
    if(!j.prompt.includes('switchyardCreate'))return answer('Editor unavailable');
    return answer({switchyardCreate:[{path:j.missingFiles[0],content:j.id==='report'?'export default 1;\n':'# Usage\n'}]});
  });
  assert.equal(await read('report.mjs'),'export default 1;\n');
  assert.equal(await read('README.md'),'# Usage\n');
  assert.equal(calls.filter(j=>j.role==='worker').length,4);
  assert.ok(calls.some(j=>j.role==='reviewer'));
});

test('create-only fallback rejects unassigned paths, incomplete envelopes and truncated replies',async t=>{
  const {run,read,calls}=await fixture(t,[task('docs','README.md')]);
  let i=0;
  await assert.rejects(run(j=>{
    if(j.role!=='worker')return;
    const result=answer({switchyardCreate:[{path:++i===2?'a':'README.md',content:'unsafe'}]});
    if(i===3)result.cutoff=true;
    return result;
  }),/recovery exhausted/);
  assert.equal(await read(),'before\n');
  await assert.rejects(read('README.md'),{code:'ENOENT'});
  assert.ok(!calls.some(j=>j.role==='reviewer'));
});

test('explicit small project documents reach isolated roles without a shell or unrelated files',async t=>{
  const {run,calls}=await fixture(t,[task('impl','output.md')],{'Contract.md':'contract-detail','other.md':'private-detail','large.md':'long-detail'.repeat(900)});
  await run(undefined,{prompt:'Implement the contract in Contract.md. See large.md too.'});
  for(const role of ['planner','worker','reviewer']){
    const call=calls.find(j=>j.role===role);
    assert.match(call.prompt,/contract-detail/);
    assert.doesNotMatch(call.prompt,/private-detail|long-detail/);
  }
});

test('creative work carries an art direction through planning and measures the merged styling before approval',async t=>{
  const original='body{font-family:Arial;color:#fc0;display:grid}';
  const {run,calls}=await fixture(t,[task('a','styles.css')],{'styles.css':original});
  await run(async j=>{
    if(j.role==='planner') return answer({brief:'Use a two-page spread',tasks:[task('a','styles.css')]});
    if(j.role==='worker'){
      await writeFile(join(j.cwd,'styles.css'),'body{font-family:Georgia;color:#fc0;display:flex}');
      return answer('updated styles');
    }
  },{prompt:'Redesign this landing page. Surprise me.'});
  assert.match(calls.find(j=>j.role==='planner').prompt,/art direction in the shared brief/);
  assert.match(calls.find(j=>j.role==='worker').prompt,/two-page spread/);
  const review=calls.find(j=>j.role==='reviewer').prompt;
  assert.match(review,/two-page spread/);
  assert.match(review,/type 0\/1 original values retained, 1 new/);
  assert.match(review,/palette 1\/1 original values retained, 0 new/);
  assert.match(review,/layout 0\/1 original values retained, 1 new/);
});

import {reviewerCaptures} from '../core/agent/swarm-visual.mjs';
test('merged website review sees refreshed desktop and phone captures after repair',async t=>{
  const {cwd,run,calls,states,read}=await fixture(t,[task('a','index.html')],{'index.html':'old\n'});
  const seen=[];
  await run(async j=>{
    if(['worker','repair'].includes(j.role)){
      await writeFile(join(j.cwd,'index.html'),j.role+'\n');
      return answer('edited');
    }
    if(j.role==='reviewer' && seen.length===1)
      return answer({pass:false,summary:'overflow',repairs:[{goal:'fix layout',files:['index.html']}]});
  },{prompt:'Redesign the landing page',checkWebsite:async({cwd:dir,entry})=>{
    seen.push([dir===cwd,entry,await readFile(join(dir,entry),'utf8')]);
    return {summary:'private heading '+seen.length,issues:seen.length===1?['overflow']:[],screenshots:[Buffer.from('a'),Buffer.from('b')]};
  }});
  assert.deepEqual(seen,[[false,'index.html','worker\n'],[false,'index.html','repair\n']]);
  assert.deepEqual(calls.filter(j=>j.visual).map(j=>j.role),['reviewer','reviewer']);
  assert.match(calls.filter(j=>j.visual)[1].prompt,/private heading 2/);
  assert.doesNotMatch(JSON.stringify(states),/private heading/);
  assert.equal(await read('index.html'),'repair\n');
});

test('opt-out suppresses capture and an unavailable browser is reported honestly',async t=>{
  for(const optOut of [true,false]){
    const {run,calls}=await fixture(t,[task('a','index.html')]);
    let count=0;
    await run(null,{prompt:'Build a website.'+(optOut?' No screenshots.':''),checkWebsite:async()=>{count++;throw Error('offline')}});
    assert.equal(count,optOut?0:1);
    assert.equal(calls.find(j=>j.role==='reviewer').prompt.includes('remain unverified'),!optOut);
  }
});

test('review captures require explicit grant, lead Codex reviewer and bounded PNG pair',()=>{
  const png=Buffer.from('89504e470d0a1a0a','hex'),images=[png,png],source={kind:'builtin',id:'codex'};
  assert.equal(reviewerCaptures({images},true,source,0,'reviewer'),images);
  for(const args of [[false,source,0,'reviewer'],[true,source,1,'reviewer'],[true,source,0,'worker'],
    [true,{kind:'acp',id:'codex'},0,'reviewer'],[true,{kind:'builtin',id:'claude'},0,'reviewer']])
    assert.equal(reviewerCaptures({images},...args),undefined);
  for(const pair of [[png],[png,Buffer.from('text')],[png,Buffer.concat([png,Buffer.alloc(5242880)])]])
    assert.equal(reviewerCaptures({images:pair},true,source,0,'reviewer'),undefined);
});

import {verdict} from '../core/agent/design-competition.mjs';
import studioModule from '../electron/code-studio.cjs';
test('creative competition isolates alternatives, compares renders, refines winner and retains stronger first pass',async t=>{
  const {run,calls,read,cwd}=await fixture(t,[task('site','index.html')],{'index.html':'old\n'});
  const seen=[],saved=[],critic=[],dirs=new Set();
  const studio={recent:async()=>[],remember:async s=>saved.push(s),combine:pairs=>pairs.map(p=>p[0])};
  await run(async j=>{
    if(j.role==='worker'||j.role==='repair'){
      const p=join(j.cwd,'index.html');
      const current=await readFile(p,'utf8');
      const name=j.role==='worker'?'initial':j.prompt.includes('Polish the current')?'refined':'variation'+dirs.size;
      if(name==='refined')assert.equal(current,'variation1\n');
      else if(name!=='initial')assert.equal(current,'initial\n');
      dirs.add(j.cwd);
      await writeFile(p,name+'\n');
      return answer('designed');
    }
    if(j.visual?.comparison){
      critic.push(j.visual.images);
      return answer({scores:j.visual.images.map(name=>Array(6).fill(name==='variation1'?10:5)),refine:'sharpen type'});
    }
  },{studio,prompt:'Reinvent this landing page. Wow me.',checkWebsite:async({cwd:dir,entry})=>{
    assert.notEqual(dir,cwd);
    const name=(await readFile(join(dir,entry),'utf8')).trim();
    seen.push(name);
    return {summary:name,signature:name,issues:[],screenshots:[name,name]};
  }});
  assert.equal(dirs.size,4);
  assert.deepEqual(critic.map(c=>c.length),[3,2]);
  assert.equal(await read('index.html'),'variation1\n');
  assert.equal(seen.at(-1),'variation1');
  assert.deepEqual(saved,['variation1']);
  assert.match(calls.at(-1).prompt,/Independently inspect git diff/);
});
test('design critic requires complete bounded scores and feedback',()=>{
  for(const row of [[9],Array(6).fill(11),Array(6).fill('8')])assert.equal(verdict({scores:[row],refine:'polish'},1),undefined);
  assert.equal(verdict({scores:[Array(6).fill(7)],refine:''},1),undefined);
});
test('review permissions apply to adapters, key routes, and Claude with explicit studio consent',()=>{
  const png=Buffer.from('89504e470d0a1a0a','hex'),images=[png,png];
  for(const source of [{kind:'key'},{kind:'agent'},{kind:'builtin',id:'claude'}]){
    const signed={...source,studioImages:true};
    assert.equal(reviewerCaptures({images},true,source,0,'reviewer'),undefined);
    assert.equal(reviewerCaptures({images},true,signed,0,'reviewer'),images);
    assert.equal(reviewerCaptures({images},true,signed,1,'reviewer'),undefined);
    assert.equal(reviewerCaptures({images},false,signed,0,'reviewer'),undefined);
  }
});
test('style history is bounded, local and scoped, and excludes text',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'studio-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const a=studioModule.studio(dir,'a');
  await a.remember(['private heading']);
  assert.deepEqual(await a.recent(),[]);
  for(let i=1;i<=7;i++)await a.remember([Array(9).fill(i),Array(9).fill(1)]);
  assert.equal((await studioModule.studio(dir,'a').recent()).length,6);
  assert.deepEqual(await studioModule.studio(dir,'b').recent(),[]);
});

import {expandArt} from '../core/agent/design-art.mjs';
test('optional procedural graphics expand only in assigned HTML',async t=>{
  const {cwd,read,controller}=await fixture(t,[],{'index.html':'<!--SY:ART-->','other.html':'<!--SY:ART-->'});
  await expandArt(cwd,['index.html'],controller.signal);
  assert.match(await read('index.html'),/window.SceneKit/);
  assert.equal(await read('other.html'),'<!--SY:ART-->');
});

test('fresh challengers inherit the brief assets only and win tied totals by impact',async t=>{
  const {run,read}=await fixture(t,[task('site','index.html')],{'PRODUCT.md':'facts'});
  const missing=[],critic=[];
  const studio={combine:pairs=>pairs.map(p=>p[0])};
  await run(async j=>{
    if(j.role==='repair'){
      const file=join(j.cwd,'index.html');
      const prior=await readFile(file,'utf8').catch(e=>e.code);
      assert.equal(await readFile(join(j.cwd,'PRODUCT.md'),'utf8'),'facts');
      if(!j.prompt.includes('Polish the current'))missing.push(prior);
      await writeFile(file,(j.prompt.includes('Polish the current')?'polish':'candidate'+missing.length)+'\n');
      return answer('designed');
    }
    if(j.visual?.comparison){
      critic.push(await readFile(join(j.cwd,'index.html'),'utf8').catch(e=>e.code));
      return answer({scores:j.visual.images.map(name=>name==='candidate1'?[10,6,5,5,3,1]:Array(6).fill(5)),refine:'polish'});
    }
  },{studio,prompt:'Build a beautiful landing page. Wow me.',checkWebsite:async({cwd,entry,designReview})=>{
    assert.equal(designReview,true);
    const name=(await readFile(join(cwd,entry),'utf8')).trim();
    return {summary:name,issues:[],screenshots:[name,name]};
  }});
  assert.deepEqual(missing,['ENOENT','ENOENT']);
  assert.deepEqual(critic,['ENOENT','ENOENT']);
  assert.equal(await read('index.html'),'candidate1\n');
});

import {crc32,deflateSync} from 'node:zlib';
import {validArtwork,singleDesigner,reserveArtwork} from '../core/agent/studio-assets.mjs';
function pixel(){
  const chunk=(name,data)=>{
    const b=Buffer.alloc(data.length+12);
    b.writeUInt32BE(data.length);b.write(name,4);data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);
    return b;
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('00000001000000010806000000','hex')),chunk('IDAT',deflateSync(Buffer.from([0,88,42,130,255]))),chunk('IEND',Buffer.alloc(0))]);
}
test('valid new artwork survives a stopped run, checkpoint restore and final publication',async t=>{
  const {run,controller,cwd}=await fixture(t,[task('art','hero.png'),task('next','next',['art'])]);
  const folder=await mkdtemp(join(tmpdir(),'art-checkpoint-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(run(async j=>{
    if(j.id==='art'){await writeFile(join(j.cwd,'hero.png'),pixel());return answer('rendered')}
    if(j.id==='next')controller.abort(Error('stop'));
  },{checkpoint:{folder}}),/stop/);
  await run(j=>{assert.notEqual(j.id,'art')},{signal:new AbortController().signal,checkpoint:{folder,resume:true}});
  assert.deepEqual(await readFile(join(cwd,'hero.png')),pixel());
});
test('reject malformed or appended PNGs and preserve original project images',async t=>{
  const png=pixel();
  assert.ok(await validArtwork(png));
  assert.equal(await validArtwork(Buffer.concat([png,Buffer.from('extra')])),false);
  png[20]^=1;
  assert.equal(await validArtwork(png),false);
  const {run}=await fixture(t,[task('art','hero.png')],{'hero.png':'original'});
  await assert.rejects(run(async j=>{
    if(j.id==='art'){await writeFile(join(j.cwd,'hero.png'),pixel());return answer('rendered')}
  }),/Binary edits/);
});
test('design ownership respects existing assets, explicit teams and dependencies',()=>{
  const repo={availableFile:f=>f!=='sy-art-1.png'};
  const tasks=[task('one','index.html'),task('two','app.css')];
  assert.equal(singleDesigner(tasks,repo,[]).length,1);
  assert.equal(singleDesigner(tasks,repo,[{},{}]).length,2);
  tasks[1].depends=['one'];
  assert.equal(singleDesigner(tasks,repo,[]).length,2);
  assert.ok(!reserveArtwork(repo,[]).includes('sy-art-1.png'));
  assert.deepEqual(reserveArtwork(repo,['sy-art.html']),[]);
});
test('visual revisions are scoped to the approved designer for native, API and ACP',()=>{
  const images=[pixel(),pixel()];
  for(const source of [{kind:'key'},{kind:'agent'},{kind:'builtin',id:'claude'},{kind:'builtin',id:'codex'}]){
    const route={...source,studioImages:true};
    assert.equal(reviewerCaptures({images,designer:true},true,route,0,'repair'),images);
    assert.equal(reviewerCaptures({images},true,route,0,'repair'),undefined);
    assert.equal(reviewerCaptures({images,designer:true},false,route,0,'repair'),undefined);
    assert.equal(reviewerCaptures({images,designer:true},true,route,1,'repair'),undefined);
  }
});
