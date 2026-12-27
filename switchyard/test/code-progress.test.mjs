import test from 'node:test';
import assert from 'node:assert/strict';
import {coordinator,statusQuestion} from '../electron/code-progress.cjs';

test('updates skip unchanged work, report real merges once and never claim checks passed',()=>{
  const tick=coordinator(0);
  const first={id:'editor',role:'worker',files:['src/Panel.tsx'],status:'running',result:'hidden worker output'};
  const next={id:'review',role:'worker',status:'queued'};
  const swarm={phase:'Building',nodes:[first,next]};
  assert.equal(tick({now:59000,swarm}),undefined);
  const message=tick({now:60000,swarm});
  assert.match(message,/editor.*Panel.tsx/);
  assert.doesNotMatch(message,/hidden|passed/);
  assert.equal(tick({now:240000,swarm}),undefined);
  first.status='merged';next.status='running';
  assert.match(tick({now:245000,swarm}),/merged .*editor.*working on .*review/s);
  assert.equal(tick({now:425000,swarm}),undefined);
  swarm.phase='Verifying';next.status='merged';
  swarm.nodes.push({role:'repair',status:'running'});
  assert.match(tick({now:430000,swarm}),/repairing/);
  swarm.phase='Applied';
  assert.equal(tick({now:640000,swarm}),undefined);
});
test('status questions are answered locally while mixed instructions keep steering',()=>{
  for(const text of ["How’s it going?","any updates?","Status","what are the agents working on?"]) assert.ok(statusQuestion(text));
  for(const text of ["status and add a chart","Update the status bar","stop and give a final report","How’s it going? Make it blue"]) assert.ok(!statusQuestion(text));
  const tick=coordinator(0);
  assert.match(tick({now:5000,requested:true,actions:[{path:'src/game.ts',status:'completed'}]}),/game.ts/);
  assert.equal(tick({now:60000}),undefined);
});

test('status tracks a long command even when a later read finishes, without repeating timers',()=>{
  const tick=coordinator(0);
  const job={name:'Bash',text:'Browser automation',status:'running'};
  const actions=[{name:'Bash',status:'failed',text:'$ cd …\nExit 1\nprivate'},job,
    {name:'Read',status:'completed',path:'src/Stage.tsx'}];
  const toolTimes=new WeakMap([[job,10000]]);
  const poll=(now,requested=false)=>tick({now,actions,toolTimes,requested});
  assert.equal(poll(60000),undefined);
  assert.match(poll(100000),/Browser automation.*1m 30s/);
  const reply=poll(115000,true);
  assert.match(reply,/1m 45s.*Stage.tsx.*Exit 1/s);
  assert.doesNotMatch(reply,/private/);
  assert.equal(poll(400000),undefined);
  job.status='completed';
  assert.equal(poll(410000),undefined);
  assert.match(poll(410000,true),/No tools are running/);
});

test('role names distinguish teammates without changing checkpoint identifiers', async()=>{
  const {namedNodes}=await import('../electron/code-progress.cjs');
  const nodes=['Scaffold the app','Implement the API and persistence layer','Implement the job worker','Own every Neon change'].map((title,i)=>({
    title,team:['Foundation','Backend','Backend','Integration'][i],id:'abwc'[i],role:'worker',status:i?'running':'merged'
  }));
  assert.deepEqual(namedNodes(nodes).map(n=>n.displayName),['Project setup','API & storage','Background jobs','Neon integration']);
  assert.match(coordinator(0)({now:65000,swarm:{phase:'Building',nodes}}),/Project setup.*API & storage.*Background jobs.*Neon integration/s);
  assert.equal(nodes[0].displayName,undefined);
  assert.equal(nodes[0].id,'a');
});

test('only a fresh public milestone is announced and raw handoffs stay private',()=>{
  const tick=coordinator(0);
  const job={role:'worker',specialty:'Weekly planner',id:'w',status:'merged',result:'Update: You can now drag events between days.\nPrivate handoff'};
  const swarm={phase:'Building',nodes:[job,{role:'worker',id:'s',specialty:'Search',status:'running'}]};
  const output=tick({now:65000,swarm});
  assert.match(output,/Weekly planner.*drag events.*Search/s);
  assert.doesNotMatch(output,/Private/);
  assert.equal(tick({now:600000,swarm}),undefined);
  job.restored=true;
  assert.doesNotMatch(coordinator(0)({now:65000,swarm}),/drag events|Private/);
});
