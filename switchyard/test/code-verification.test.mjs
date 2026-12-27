// Real local checks in isolated projects. No installed agent or paid provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCode } from '../core/agent/code.mjs';
import { codeWorkflow } from '../core/agent/code-workflow.mjs';
import { verification, skipVerification } from '../core/agent/code-verify.mjs';

test('file scope restrictions preserve explicit verification requests', () => {
  assert.equal(skipVerification('Edit only the requested file. Run node --test before finishing.',[]), false);
  assert.equal(skipVerification('Edits only.',[]), true);
  assert.equal(skipVerification('Update the file.',[{role:'user',content:'Do not run tests.'}]), true);
  assert.equal(skipVerification('Continue',[{role:'user',content:'Do not run tests.'}]),true);
  assert.equal(skipVerification('Do not stop after writing tests.'),false);
  assert.equal(skipVerification('Do not stop after writing tests. Do not run commands.'),true);
  assert.equal(skipVerification('Never run local builds or tests.'),true);
});

test('Verification opt-outs survive intervening requests and repeated continuations', () => {
  const history = [
    {role:'user',content:'Never run tests.'},
    {role:'user',content:'Explain the calculator.'},
    {role:'user',content:'Continue'},
  ];
  assert.equal(skipVerification('Update the README.',history),true);
  assert.equal(skipVerification('Continue',history),true);
  assert.equal(skipVerification('Resume',[
    {role:'user',content:'Do not stop after writing tests.'},
    {role:'assistant',content:'Do not run tests.'},
  ]),false);
});

const prompt = 'Fix the calculator implementation.';
const PATH = dirname(process.execPath);
function project(t, scripts = {test:'node --test'}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'sy-check-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cwd = join(dir,'my project');
  mkdirSync(cwd);
  const put = (path,content)=>writeFileSync(join(cwd,path),content);
  const runs = ()=>existsSync(join(cwd,'runs')) ? readFileSync(join(cwd,'runs'),'utf8') : '';
  const events = [], controller = new AbortController();
  put('package.json',JSON.stringify({scripts}));
  put('sum.cjs','module.exports=0;');
  put('sum.test.cjs',[
    "const actual = require('./sum.cjs');",
    "require('node:fs').appendFileSync('runs',String(actual));",
    "console.log('NEVER-ECHO-OUTPUT');",
    "require('node:test')('sum',()=>require('node:assert/strict').equal(actual,4));",
  ].join('\n'));
  const options = {cwd,PATH,source:{kind:'builtin',id:'codex'}, access:'full_access',codeFullAccess:true,
    prompt,history:[],signal:controller.signal,onTool:e=>events.push(e)};
  const workflow = extra=>codeWorkflow({...options,...extra});
  return {cwd,options,runs,events,put,workflow,controller};
}
const edit = (before,after)=>({tool_calls:[{id:'edit-'+before,type:'function',
  function:{name:'edit_file',arguments:JSON.stringify({path:'sum.cjs',before,after})}}]});

test('Direct loop repairs a failed public test and verifies the edited version before returning',async t=>{
  const {cwd,events,runs,controller}=project(t);
  const requests=[];
  const replies=[
    {tool_calls:[{id:'read',type:'function',function:{name:'read_file',arguments:'{"path":"sum.cjs"}'}}]},
    edit('0','3'),{content:'Draft.'},edit('3','4'),{content:'Repaired.'},
  ];
  t.mock.method(globalThis,'fetch',async (_,request)=>{
    const n = requests.push(JSON.parse(request.body));
    const message = replies[n-1];
    if (!message) return new Response('',{status:400});
    return Response.json({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}],
      usage:{prompt_tokens:8,completion_tokens:4}});
  });
  const answer = await runCode({engine:{PATH},cwd,source:{kind:'key',baseUrl:'http://127.0.0.1:1/v1'},
    access:'full_access',codeFullAccess:true,system:'',caps:{},model:'fixture'},
    {prompt,controller,onTool:event=>events.push(event)});
  assert.equal(requests.length,5);
  assert.match(requests[3].messages.at(-1).content,/check failed.+\n.*\n.*node --test.*ERR_ASSERTION/i);
  assert.equal(answer,'Repaired.');
  assert.equal(runs(),'34');
  assert.deepEqual(events.filter(e=>e.name==='run_command').map(e=>e.status),['running','failed','running','completed']);
  assert.doesNotMatch(JSON.stringify([requests,events]),/NEVER-ECHO-OUTPUT/);
});

test('Detects edits even if a vendor emits no file events, skips no-op turns and bounds unsuccessful repairs',async t=>{
  const {put,runs,workflow,events}=project(t);
  const flow = await workflow();
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'');
  put('sum.cjs','module.exports=2;');
  assert.match((await flow.finish()).prompt,/node --test/);
  put('sum.cjs','module.exports=3;');
  assert.equal(await flow.finish(),undefined);
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'23');
  assert.match(flow.outcome('Done.'),/Verification failed.*node --test/);
  assert.doesNotMatch(JSON.stringify(events),/NEVER-ECHO-OUTPUT/);
});

test('No project execution without a Full access grant, after a user opt-out, or in read-only work',async t=>{
  const {put,runs,workflow,events}=project(t);
  for (const [i,extra] of [
    {access:'read_only'}, {access:'workspace_write'}, {codeFullAccess:false},
    {prompt:'Explain the calculator.'}, {prompt:prompt+' Do not run commands.'},
    {history:[{role:'user',content:'Never run tests.'}]},{},
  ].entries()) {
    const flow = await workflow(extra);
    if (!Object.keys(extra).length) flow.steering(["Don't run any tests."]);
    put('sum.cjs','module.exports='+i+';');
    assert.equal(await flow.finish(),undefined);
  }
  assert.equal(runs(),'');
  assert.ok(events.some(e=>e.name==='check_syntax' && e.status==='completed'));
  assert.ok(events.every(e=>e.name!=='run_command'));
});

test('A stale passing check before an edit cannot certify the new version',async t=>{
  const {put,runs,workflow}=project(t);
  const flow = await workflow();
  flow.observe({name:'run_command',title:'$ node --test',status:'completed'});
  put('sum.cjs','module.exports=4;');
  flow.observe({name:'file_change',path:'sum.cjs',status:'completed'});
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'4');
});

test('A project cannot introduce a script or supply additional shell arguments',async t=>{
  const {put,runs,workflow}=project(t,{test:'node --test && node --test',build:'node --test'});
  const flow = await workflow();
  put('package.json',JSON.stringify({scripts:{test:'node --test'}}));
  put('sum.cjs','module.exports=4;');
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'');
});

test('Known build runs the fixed local tool, never package lifecycle hooks or arbitrary package commands',async t=>{
  const {cwd,put,runs,workflow,events}=project(t,{
    build:'vite build', prebuild:'node --test', postbuild:'node --test',test:'node --test && echo extra',
  });
  mkdirSync(join(cwd,'node_modules/vite/bin'),{recursive:true});
  put('node_modules/vite/bin/vite.js',"require('node:fs').appendFileSync('runs',process.argv.slice(2).join(' '));");
  const flow=await workflow();
  put('sum.cjs','module.exports=4;');
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'build');
  assert.match(events.at(-1).result,/vite build.*Exit 0/);
});

test('Only evidence after the last edit prevents a redundant check, and a later opt-out cancels a pending review',async t=>{
  const {put,runs,workflow}=project(t);
  const flow = await workflow();
  put('sum.cjs','module.exports=4;');
  flow.observe({name:'file_change',path:'sum.cjs',status:'completed'});
  flow.observe({name:'run_command',title:'$ node --test',status:'completed'});
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'');
  const next = await workflow();
  put('sum.cjs','module.exports=8;');
  const correction = await next.finish();
  assert.equal(correction.applicable(),true);
  next.steering(['Skip tests from here.']);
  assert.equal(correction.applicable(),false);
  assert.equal(await next.finish(),undefined);
  assert.equal(runs(),'8');
});

test('Changes found by syntax-only verification stay within an edit grant',async t=>{
  const {put,events,workflow,runs}=project(t);
  const flow = await workflow({access:'workspace_write',codeFullAccess:false});
  put('sum.cjs','module.exports=;');
  const correction = await flow.finish();
  assert.match(correction.prompt,/Syntax check sum.cjs/);
  put('sum.cjs','module.exports=4;');
  assert.equal(await flow.finish(),undefined);
  assert.equal(runs(),'');
  assert.deepEqual(events.map(e=>e.status),['running','failed','running','completed']);
  assert.match(flow.outcome('Done.'),/could not be run/);
});

test('Cancelling during a check aborts the turn before a repair can start',async t=>{
  const {put,controller,workflow}=project(t);
  const flow=await workflow({onTool:event=>{
    if (event.name==='run_command' && event.status==='running') controller.abort(Error('Stopped during verification'));
  }});
  put('sum.cjs','module.exports=4;');
  await assert.rejects(flow.finish(),/Stopped during verification/);
});

test('Timeout, empty suite and changed project directory never yield a passing result',async t=>{
  for (const mode of ['timeout','empty','moved']) {
    const {cwd,put,options,runs}=project(t);
    const current = new Map([['sum.cjs','after']]);
    const plan = {checks:['node --test']};
    const runner = verification({...options,snapshot:new Map(),project:plan,timeoutMs:mode==='timeout'?100:10000});
    if (mode==='timeout') put('sum.test.cjs','setInterval(()=>{},100);');
    if (mode==='empty') rmSync(join(cwd,'sum.test.cjs'));
    if (mode==='moved') {
      renameSync(cwd,cwd+'-old');
      mkdirSync(cwd);
      put('sum.test.cjs',"require('node:fs').writeFileSync('runs','1');");
    }
    const evidence = await runner.verify(plan,current,new Map());
    assert.equal(evidence.length,1);
    if (mode==='timeout') assert.match(evidence[0],/timed out/);
    if (mode==='empty') assert.match(evidence[0],/No passing tests/);
    assert.match(runner.outcome('Done'),/Verification failed/);
    assert.equal(runs(),'');
  }
});

test('Deep review receives current host evidence without test logs, and drops it on failure',async t=>{
  const {workflow,put}=project(t);
  const flow=await workflow({deepBuild:true,source:{kind:'agent'}});
  put('sum.cjs','module.exports=4;');
  const first=await flow.finish();
  assert.match(first.prompt,/Switchyard ran these checks.*node --test.*1 passed/);
  assert.doesNotMatch(first.prompt,/NEVER-ECHO-OUTPUT/);
  put('sum.cjs','module.exports=5;');
  const second=await flow.finish();
  assert.match(second.prompt,/check failed/);
  assert.doesNotMatch(second.prompt,/Switchyard ran these checks|NEVER-ECHO-OUTPUT/);
});

test('syntax checks overlap in bounded batches and preserve every failure',async t=>{
  const {workflow,put}=project(t);
  let running=0,peak=0;
  const flow=await workflow({access:'workspace_write',codeFullAccess:false,onTool:e=>{
    if(e.name==='check_syntax'){
      running+=e.status==='running'?1:-1;
      peak=Math.max(peak,running);
    }
  }});
  for(let i=0;i<6;i++) put('test'+i+'.js',i%2?'const broken=;':'void 0;');
  const review=await flow.finish();
  assert.equal(peak,3);
  assert.equal(running,0);
  for (const n of [1,3,5]) assert.ok(review.prompt.includes('test'+n+'.js'));
});
