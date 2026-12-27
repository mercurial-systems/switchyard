import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { codeWorkflow } from '../core/agent/code-workflow.mjs';
import { runCode } from '../core/agent/code.mjs';

async function setup(t,overrides={}) {
  const cwd=realpathSync(mkdtempSync(join(tmpdir(),'sy-deep-test-')));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const controller=new AbortController();
  const events=[], renders=[];
  const stageNames=()=>events.filter(e=>e.name==='build_review').map(e=>e.title);
  const put=(file,text)=>writeFileSync(join(cwd,file),text);
  const captures=[Buffer.from('test desktop'),Buffer.from('test phone')];
  const workflow=await codeWorkflow({cwd,signal:controller.signal,history:[],prompt:'Build a web app',
    access:'full_access',codeFullAccess:true,deepBuild:true,source:{kind:'agent',shareImages:true},
    onTool:event=>events.push(event),checkWebsite:async options=>{
      renders.push(options);
      return {summary:'Measured viewport '+renders.length,issues:[],screenshots:captures};
    },...overrides});
  return {workflow,renders,stageNames,controller,put,captures};
}

test('Deep build verifies real edits, bounds passes, and shares two current captures only at visual review',async t=>{
  const {workflow,renders,stageNames,put,captures}=await setup(t);
  assert.equal(workflow.deep,true);
  assert.equal(await workflow.finish(),undefined);
  put('index.html','<h1>Draft</h1>');
  const first=await workflow.finish();
  assert.match(first.prompt,/Workflow review/);
  assert.equal(first.images,undefined);
  put('index.html','<h1>Revised</h1>');
  const second=await workflow.finish();
  assert.deepEqual(second.images,captures);
  assert.match(second.prompt,/Measured viewport 2/);
  put('index.html','<h1>Polish</h1>');
  const third=await workflow.finish();
  assert.match(third.prompt,/Final verification/);
  assert.equal(third.images,undefined);
  put('index.html','<h1>Verified</h1>');
  assert.equal(await workflow.finish(),undefined);
  assert.deepEqual(stageNames(),['Workflow review','Visual review','Final verification']);
  assert.equal(renders.length,4);
  assert.ok(renders.every(r=>r.deepBuild===true));
});

test('Without a fresh edit the visual pass sees the unchanged render and skips a redundant final pass',async t=>{
  const {workflow,renders,put,captures}=await setup(t);
  put('index.html','<h1>Check</h1>');
  await workflow.finish();
  const visual=await workflow.finish();
  assert.deepEqual(visual.images,captures);
  assert.equal(renders.length,1);
  assert.equal(await workflow.finish(),undefined);
});

test('Screenshots require a separate opt-in, including when no new render is needed',async t=>{
  const {workflow,put}=await setup(t,{source:{kind:'agent'}});
  put('index.html','<h1>First</h1>');
  await workflow.finish();
  const review=await workflow.finish();
  assert.equal(review.images,undefined);
  assert.match(review.prompt,/Measured viewport 1/);
  assert.doesNotMatch(review.prompt,/test desktop/);
});

test('A new steering restriction cancels pending visual handoff, further checks and cached observations',async t=>{
  const {workflow,put,renders}=await setup(t);
  put('index.html','<h1>Check</h1>');
  await workflow.finish();
  const review=await workflow.finish();
  assert.equal(review.applicable(),true);
  workflow.steering(['Stop taking screenshots']);
  assert.equal(review.applicable(),false);
  put('index.html','<h1>Next</h1>');
  assert.equal(await workflow.finish(),undefined);
  assert.equal(renders.length,1);
});

test('Explicit preview opt-out allows the nonvisual review only, and stop interrupts it',async t=>{
  const {workflow,put,renders,stageNames,controller}=await setup(t,{prompt:'Implement the web app. Keep screenshots local.'});
  put('index.html','<p>Draft</p>');
  assert.equal((await workflow.finish()).images,undefined);
  assert.equal(await workflow.finish(),undefined);
  assert.equal(renders.length,0);
  assert.deepEqual(stageNames(),['Workflow review']);
  controller.abort();
  await assert.rejects(workflow.finish(),{name:'AbortError'});
});

test('Advice, opt-outs, disabled verification and restricted access never gain deeper privileges',async t=>{
  for(const options of [
    {prompt:'Explain the website'}, {prompt:'Build a web app. Skip tests.'},
    {history:[{role:'user',content:'No verification'}]}, {deepBuild:false},
    {access:'workspace_write',codeFullAccess:false}, {source:{kind:'key'}},
  ]) assert.equal((await setup(t,options)).workflow.deep,false);
  for(const [source,access] of [[{kind:'agent'},'workspace_write'],[{kind:'builtin'},'full_access']])
    await assert.rejects(runCode({source,access,codeFullAccess:access==='full_access',deepBuild:true},{}),/approved Full access ACP/);
});

test('Trying forms needs a separate boolean opt-in, a web task and an eligible Deep build',async t=>{
  for(const [options,allowed] of [
    [{},false], [{tryForms:'true'},false], [{tryForms:true,deepBuild:false},false],
    [{tryForms:true,prompt:'Improve these forms on my web app'},true],
    [{tryForms:true,prompt:'Build a dashboard, no clicking'},false],
    [{tryForms:true,prompt:'Build a dashboard. Screenshots only.'},false],
    [{tryForms:true,history:[{role:'user',content:'Do not submit forms'}]},false],
  ]){
    const {workflow,put,renders}=await setup(t,options);
    put('index.html','<h1>Updated</h1>');
    await workflow.finish();
    assert.equal(renders.length,1);
    assert.equal(renders[0].tryForms===true,allowed);
  }
});

test('Stop trying forms disables additional samples and revokes a queued review',async t=>{
  const {workflow,put,renders}=await setup(t,{tryForms:true});
  put('index.html','<h1>Draft</h1>');
  const review=await workflow.finish();
  assert.equal(renders[0].tryForms,true);
  workflow.steering(['Stop trying forms']);
  assert.equal(review.applicable(),false);
  put('index.html','<h1>Updated</h1>');
  assert.equal(await workflow.finish(),undefined);
  assert.equal(renders[1].tryForms,undefined);
});

test('Deep handoff reports remaining browser findings even after the review budget is spent',async t=>{
  for(const mode of ['cleared','still broken','unavailable']) {
    let pass=0;
    const {workflow,put}=await setup(t,{checkWebsite:async()=>{
      pass++;
      if (mode==='unavailable' && pass===4) throw Error('private error');
      return {summary:'Rendered',issues:pass===4 && mode==='cleared'?[]:['private detail']};
    }});
    for(let i=0;i<4;i++) {
      put('index.html','<h1>Page</h1>'+' '.repeat(i));
      await workflow.finish();
    }
    const text=workflow.outcome('Done');
    if(mode==='cleared') assert.equal(text,'Done');
    if(mode==='still broken') assert.match(text,/1 unresolved browser observation/);
    if(mode==='unavailable') assert.match(text,/could not verify the final render/);
    assert.doesNotMatch(text,/private/);
  }
});

test('Asset-only edits retain inspection warnings without granting another agent turn',async t=>{
  const {workflow,put,stageNames}=await setup(t,{checkWebsite:async()=>({summary:'Rendered',issues:['Clipping']})});
  put('illustration.svg','<svg />');
  assert.equal(await workflow.finish(),undefined);
  assert.deepEqual(stageNames(),[]);
  assert.match(workflow.outcome('Done'),/could not verify the final render/);
});

test('a failed host check after final verification triggers repair, then a clean rerun',async t=>{
  const {workflow,put}=await setup(t,{prompt:'Implement the parser'});
  put('parser.js','export const parser=1;');
  assert.match((await workflow.finish()).prompt,/Workflow review/);
  put('parser.js','export const parser=2;');
  assert.match((await workflow.finish()).prompt,/Final verification/);
  put('parser.js','export const parser=;');
  assert.match((await workflow.finish()).prompt,/Verification repair/);
  assert.match(workflow.outcome('Done'),/Verification failed/);
  put('parser.js','export const parser=3;');
  assert.equal(await workflow.finish(),undefined);
  assert.equal(workflow.outcome('Done'),'Done');
});

test('editing without resolving the same failure cannot buy endless repairs',async t=>{
  const {workflow,put}=await setup(t,{prompt:'Implement the parser'});
  for (const step of ['Workflow review','Final verification','Verification repair',null]) {
    put('parser.js','export const parser=; // '+step);
    const review=await workflow.finish();
    if (step) assert.ok(review.prompt.startsWith(step));
    else assert.equal(review,undefined);
  }
  assert.match(workflow.outcome('Done'),/Verification failed/);
});
