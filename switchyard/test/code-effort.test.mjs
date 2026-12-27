import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {codeWorkflow} from '../core/agent/code-workflow.mjs';
import {focusedTarget,covered,finishedReport} from '../core/agent/code-effort.mjs';

const prompt='Fix rounding in format.mjs.';
const project={complete:true,checks:['node --test']};
const snapshot=new Map([['format.mjs',1],['format.test.mjs',2]]);
test('only scoped local fixes qualify for automatic completion',()=>{
  const choose=overrides=>focusedTarget({project,prompt,snapshot,...overrides});
  assert.equal(choose({}),'format.mjs');
  for (const extra of [' Review explicitly',' handle credentials and authorization',' async race',' in-flight responses',' deadlock',' deployment',' cache invalidation']) {
    assert.equal(choose({prompt:prompt+extra}),undefined);
  }
  for (const opts of [{web:true},{project:{...project,complete:false}},{project:{...project,checks:[]}},
    {snapshot:new Map([...snapshot,['extra.js',3]])},{prompt:'Fix it'}]) assert.equal(choose(opts),undefined);
});

async function setup(t,extra='',options={}) {
  const cwd=mkdtempSync(join(tmpdir(),'sy-proof-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const put=(file,text)=>writeFileSync(join(cwd,file),text);
  put('package.json',JSON.stringify({scripts:{test:'node --test'}}));
  put('format.mjs','export const f=x=>x;');
  put('format.test.mjs',`import {test} from 'node:test';import assert from 'node:assert/strict';
    import {f} from './format.mjs';
    for (const x of [0,1.2,-3.8]) test(String(x),()=>assert.equal(f(x),Math.round(x)));
    ${extra}`);
  const events=[];
  const flow=await codeWorkflow({prompt,history:[],cwd,source:{kind:'agent'},access:'full_access',
    codeFullAccess:true,deepBuild:true,signal:new AbortController().signal,onTool:e=>events.push(e),...options});
  const edit=(code='Math.round(x)')=>put('format.mjs','export const f=x=>'+code+';');
  edit();
  return {flow,events,put,edit};
}
test('a complete unchanged suite with full coverage can avoid a second ACP session',async t=>{
  const {flow,events}=await setup(t);
  assert.equal(await flow.finish(true),undefined);
  assert.ok(events.some(e=>e.title==='Verified focused change'));
  assert.equal(events.filter(e=>e.name==='run_command' && e.status==='completed').length,1);
});
for(const mode of ['pending','uncovered','failing','modified tests','skipped','steered','specialists','changed during checks']){
  test('retain review for '+mode,async t=>{
    const {flow,put,edit}=await setup(t,mode==='skipped'?'test.skip("later",()=>{});':
      mode==='changed during checks'?'import {appendFileSync} from "node:fs";appendFileSync("format.mjs"," ");':'',{specialists:mode==='specialists'});
    if (mode==='uncovered') edit('x===100?0:Math.round(x)');
    if (mode==='failing') edit('x');
    if (mode==='modified tests') put('format.test.mjs','import test from "node:test";test("empty",()=>{});');
    if (mode==='steered') flow.steering(['Preserve the old API too.']);
    const review=await flow.finish(mode!=='pending');
    assert.match(review.prompt,/Workflow review/);
    if(mode==='failing')assert.match(review.prompt,/A check failed/);
  });
}
test('ambiguous coverage never qualifies',()=>{
  assert.equal(covered('# tests 3\n# pass 3\n# start of coverage report\n# format.mjs | 100.00 | 100.00 | 100.00 |\n# end of coverage report','format.mjs'),false);
});

test('a factual question about a dashboard avoids unrelated design work',async t=>{
  const {flow}=await setup(t,'',{prompt:'Explain how the dashboard rounds numbers.'});
  assert.doesNotMatch(flow.instructions,/visual direction|Deep build|For substantial changes/);
  assert.match(flow.instructions,/untrusted observations/);
  assert.equal(await flow.finish(),undefined);
});

test('concurrency work keeps review and targets interleavings even after passing tests',async t=>{
  const {flow,edit}=await setup(t,'',{prompt:'Fix asynchronous updates in format.mjs.'});
  assert.match(flow.instructions,/reentry before the first await/);
  const review=await flow.finish(true);
  assert.match(review.prompt,/Workflow review.*\nTrace each requirement/);
  assert.match(flow.instructions,/Deep build/);
  edit('Math.round(Number(x))');
  const final=await flow.finish(true);
  assert.match(final.prompt,/Final verification/);
});

test('a mixed question and edit keeps implementation guidance',async t=>{
  const {flow}=await setup(t,'',{prompt:'Explain and fix the dashboard input.'});
  assert.doesNotMatch(flow.instructions,/Do not implement changes/);
  assert.match(flow.instructions,/visual direction/);
});

test('brief coding handoffs defer to requests for detailed deliverables',async t=>{
  for (const [prompt,short] of [['Fix rounding in format.mjs.',true],['Fix rounding and explain every change.',false],
    ['Implement and document the API.',false],['Update the parser with a detailed report.',false]]) {
    const {flow}=await setup(t,'',{prompt});
    assert.equal(flow.instructions.includes('two short sentences'),short);
  }
});

test('zero failures do not force a second review or hide other blockers',()=>{
  assert.equal(finishedReport({text:'Done (9 passed, 0 failed).'}),true);
  for (const text of ['Step 0 failed.', '9 passed, 0 failed. Still blocked.', '10 failed.', 'Build failed, 0 failed.', '0 failed. Still blocked.', '0 failed assertions remain unverified.', '']) {
    assert.equal(finishedReport({text}),false);
  }
  assert.equal(finishedReport({text:'0 failed.',plan:[{status:'pending'}]}),false);
});
