import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runCode } from '../core/agent/code.mjs';
import { codeWorkflow } from '../core/agent/code-workflow.mjs';

// The model endpoint, vendor executable, render observations and all project
// content are fixtures. Exercise real dispatch, permissions and file tools.
const capture = view=>Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from('PRIVATE-'+view)]);
const report = issues=>({summary:'Phone width 390, desktop width 1440',issues,
  screenshots:[capture('desktop'),capture('mobile')]});
const tool = (name,args)=>({tool_calls:[{id:'call_'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const save = (path,after,before='')=>tool('edit_file',{path,before,after});
const finish = {content:'Finished.'};
const prompt = 'Build a landing page.';

function workspace(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'sy-workflow-')));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const cwd = join(base,'project');
  mkdirSync(cwd);
  const put = (path,value)=>{
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    writeFileSync(join(cwd,path),value);
  };
  const events = [];
  const run = (source, controls={}, options={}) => runCode({
    cwd,engine:{PATH:dirname(process.execPath)},model:'test-model',source,system:'Fixture instructions.',
    access:'workspace_write',caps:{},...options,
  },{controller:new AbortController(),prompt,onTool:e=>events.push(e),...controls});
  return {cwd,base,put,events,run};
}

async function direct(t,replies) {
  const project = workspace(t);
  const requests = [];
  const server = createServer(async (req,res)=>{
    let body = '';
    for await (const chunk of req) body+=chunk;
    const n = requests.push(JSON.parse(body));
    const message = replies[n-1];
    if (!message) return res.writeHead(400).end();
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}],
      usage:{prompt_tokens:8,completion_tokens:4}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{ server.close(); server.closeAllConnections(); });
  const source = {id:'fixture',kind:'key',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'};
  return {...project,requests,run:(controls,options)=>project.run(source,controls,options)};
}

test('A design follow-up gets project context, one review with steering, then a recheck of the changed entry',async t=>{
  const {cwd,put,events,run,requests} = await direct(t,[
    save('index.html','<h1>Draft</h1>'),{content:'First pass.'},
    save('index.html','Revised','Draft'),finish,
  ]);
  put('dist/index.html','Stale build');
  put('AGENTS.md','PRIVATE-INSTRUCTIONS');
  put('public/logo.svg','PRIVATE-ASSET');
  put('package.json',JSON.stringify({scripts:{build:'PRIVATE-SCRIPT'},dependencies:{vite:'*'}}));
  const visits=[], directions=[];
  const result = await run({
    prompt:'Is that the best you can do?',history:[{role:'user',content:prompt}],
    takeSteering:()=>directions.splice(0),
    checkWebsite:async ({cwd,entry})=>{
      visits.push([entry,readFileSync(join(cwd,entry),'utf8')]);
      if (visits.length===1) directions.push('Keep the brand color.');
      return report(visits.length===1?['Phone clips the heading.']:[]);
    },
  });
  assert.equal(result,finish.content);
  assert.deepEqual(visits,[['index.html','<h1>Draft</h1>'],['index.html','<h1>Revised</h1>']]);
  assert.equal(readFileSync(join(cwd,'dist/index.html'),'utf8'),'Stale build');
  assert.deepEqual(events.filter(e=>e.name==='browser_check').map(e=>e.status),['running','failed','running','completed']);
  const system = requests[0].messages[0].content;
  for(const hint of ['AGENTS.md','public/logo.svg','vite','build']) assert.ok(system.includes(hint),hint);
  assert.equal(requests.length,4);
  assert.match(requests[2].messages.at(-2).content,/Phone clips the heading/);
  assert.equal(requests[2].messages.at(-1).content,'Keep the brand color.');
  const wire = JSON.stringify(requests);
  assert.doesNotMatch(wire,/PRIVATE-|image_url|"type":"Buffer"/);
  assert.ok(!wire.includes(capture('desktop').toString('base64')));
});

test('Direct models receive measurements without image attachments even with full project access',async t=>{
  const {run,requests} = await direct(t,[save('index.html','<h1>Draft</h1>'),finish,finish]);
  await run({checkWebsite:async()=>report([])},{access:'full_access',codeFullAccess:true});
  assert.equal(requests.length,3);
  const review = requests[2].messages.at(-1).content;
  assert.equal(typeof review,'string');
  assert.match(review,/Phone width 390/);
  const wire = JSON.stringify(requests);
  assert.doesNotMatch(wire,/PRIVATE-|image_url|"type":"Buffer"/);
  for(const view of ['desktop','mobile']) assert.ok(!wire.includes(capture(view).toString('base64')));
});

test('Read-only, advice, unrelated edits and explicit preview opt-outs skip the browser',async t=>{
  const requestsToTry = [
    [prompt,'read_only'], ['Review this website.'], ['Update the database schema.'],
    ['Improve the website.', 'workspace_write', [{role:'user',content:'Build a website. Never take screenshots.'}]],
    ['Build a website, skip preview.'], ["Build a website, don't take screenshots."],
    ['Build a website, do not open a browser.'], ['Build a website, no visual checks.'],
    ['Build a website, do not render.'], ["Check my website, don't edit anything."],
  ];
  const {put,run,requests} = await direct(t,requestsToTry.flatMap(()=>[tool('check_syntax',{path:'app.js'}),finish]));
  put('index.html','<h1>Project</h1>');
  put('app.js','export const app=true');
  let visits=0;
  for (const [task,access='workspace_write',history=[]] of requestsToTry) {
    const start=requests.length;
    await run({prompt:task,history,checkWebsite:async()=>{visits++; return report([]);}},{access});
    assert.equal(visits,0,task);
    assert.equal(requests.length,start+2,task);
  }
  assert.ok(requests[0].tools.every(x=>x.function.name!=='edit_file'));
});

test('An unrelated code change in a web repository takes no automatic design pass',async t=>{
  const {run,put,requests,events} = await direct(t,[save('service.js','export const count=1;'),finish]);
  put('index.html','<h1>Unrelated page</h1>');
  await run({prompt:'Implement the event counter.',checkWebsite:async()=>report([])});
  assert.equal(requests.length,2);
  assert.ok(!events.some(e=>e.name==='browser_check'));
});

test('A missing web entry can be repaired, rendered and rechecked within the original grant',async t=>{
  const {run,requests,events} = await direct(t,[
    save('screen.css','body{margin:0}'),{content:'Design prepared.'},
    save('index.html','<h1>Welcome</h1>'),finish,
  ]);
  const visits=[];
  await run({checkWebsite:async ({entry})=>{visits.push(entry);return report([]);}});
  assert.deepEqual(visits,['index.html']);
  assert.deepEqual(events.filter(e=>e.name==='browser_check').map(e=>e.status),['running','failed','running','completed']);
  assert.match(requests[2].messages.at(-1).content,/HTML entry/i);
  assert.ok(requests.every(r=>!r.tools.some(t=>t.function.name==='run_command')));
});

async function site(t, initial, kind='builtin') {
  const {cwd,put,events} = workspace(t);
  for (const path of initial) put(path,'Initial');
  const visits = [];
  const workflow = await codeWorkflow({
    cwd,prompt,history:[],signal:new AbortController().signal,source:{kind,id:'codex'},access:'full_access',
    onTool:event=>events.push(event),checkWebsite:async ({entry})=>{
      visits.push(entry);
      return report([]);
    },
  });
  const shell = ()=>workflow.observe({name:'command_execution',status:'completed'});
  return {...workflow,put,visits,events,shell};
}

test('Only a fresh output is reviewed after editing a framework project with an old build',async t=>{
  const {put,visits,shell,finish} = await site(t,['dist/index.html','index.html','src/App.tsx']);
  put('src/App.tsx','Updated app');
  shell();
  const review = await finish();
  assert.match(review.prompt,/rebuild/i);
  assert.equal(review.images,undefined);
  assert.deepEqual(visits,[]);
  put('dist/index.html','New compiled output');
  shell();
  assert.equal(await finish(),undefined);
  assert.deepEqual(visits,['dist/index.html']);
});

test('An edited source without a second rebuild never reuses a previous render target',async t=>{
  const {put,visits,events,observe,finish} = await site(t,[]);
  put('out/index.html','Build 1');
  observe({name:'file_change',path:'out/index.html',status:'completed'});
  assert.ok((await finish()).images);
  put('src/page.tsx','New source after build');
  observe({name:'file_change',path:'src/page.tsx',status:'completed'});
  assert.equal(await finish(),undefined);
  assert.deepEqual(visits,['out/index.html']);
  assert.equal(events.at(-1).status,'failed');
});

test('An unrelated docs index or legal page is never a fallback for the site',async t=>{
  const {put,visits,finish} = await site(t,['docs/index.html','public/legal.html'],'agent');
  put('screen.css','body { color: red }');
  assert.match((await finish()).prompt,/HTML entry/);
  assert.deepEqual(visits,[]);
});

test('Read-only shell and ACP activity take no review, but static CSS changes use the local index',async t=>{
  for (const kind of ['builtin','agent']) {
    const folder = kind==='builtin' ? '' : 'site/';
    const {visits,events,shell,put,finish} = await site(t,['index.html','site/index.html',folder+'screen.css'],kind);
    if (kind==='builtin') shell();
    assert.equal(await finish(),undefined);
    assert.deepEqual(visits,[]);
    assert.ok(!events.some(e=>e.name==='browser_check'));
    put(folder+'screen.css','body { color: green }');
    if (kind==='builtin') shell();
    assert.ok(await finish());
    assert.deepEqual(visits,[folder+'index.html']);
  }
});

test('A failed check after a non-web edit gets only one corrective pass',async t=>{
  const missing = tool('check_syntax',{path:'absent.js'});
  const {requests,run,events} = await direct(t,[save('tool.js','const ok=true'),missing,finish,missing,finish]);
  await run({prompt:'Implement the parser.'});
  assert.equal(requests.length,5);
  assert.match(requests[3].messages.at(-1).content,/check failed/i);
  assert.equal(events.filter(e=>e.status==='failed').length,2);
});

test('An unavailable renderer reports a limitation without leaking diagnostics or retrying',async t=>{
  const {events,run,requests} = await direct(t,[save('index.html','First draft'),finish]);
  let attempts=0;
  await run({checkWebsite:async()=>{attempts++; throw Error('PRIVATE-BROWSER-DIAGNOSTIC');}});
  assert.equal(attempts,1);
  assert.equal(requests.length,2);
  assert.equal(events.at(-1).status,'failed');
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE-BROWSER-DIAGNOSTIC/);
});

test('Stop and token limits also apply to the automatic review pass',async t=>{
  const {run,requests} = await direct(t,[save('index.html','Draft'),finish]);
  const controller = new AbortController();
  await assert.rejects(run({controller,checkWebsite:async()=>{
    controller.abort(new Error('Stopped during review'));
    return report([]);
  }}),/Stopped during review/);
  assert.equal(requests.length,2);
  const limited = await direct(t,[save('index.html','Draft'),finish,finish]);
  await assert.rejects(limited.run({checkWebsite:async()=>report([])},{caps:{tokens:30}}),/token cap/);
  assert.equal(limited.requests[2].max_tokens,6,'review receives only the remaining budget');
});

// A local executable emits the Codex wire format. It records just our synthetic
// prompt and image inputs and never invokes an installed coding agent.
const cli = (name,fn) => test(name,{skip:process.platform==='win32' && 'Executable Node shebang fixture'},fn);
function vendor(t, full, fail=false) {
  const {cwd,base,run,events}=workspace(t);
  const command = join(base,'vendor.cjs'), log = join(base,'calls.jsonl');
  writeFileSync(command,`#!/usr/bin/env node
const fs = require('node:fs');
const prompt = fs.readFileSync(0,'utf8');
const paths = process.argv.filter((_,i)=>process.argv[i-1]==='--image');
const images = paths.map(path=>({path,view:fs.readFileSync(path).subarray(8).toString()}));
const review = fs.existsSync(${JSON.stringify(log)});
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({prompt,images})+'\\n');
if (review && ${fail}) process.exit(1);
fs.writeFileSync('index.html', review?'Revised':'Draft');
console.log(JSON.stringify({type:'item.completed',item:{type:'file_change',id:'edit',changes:[{kind:'update',path:'index.html'}]}}));
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:review?'Revised.':'Draft.'}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:5}}));
`,{mode:0o700});
  const calls = ()=>readFileSync(log,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  const start = ()=>run({kind:'builtin',id:'codex',command},{
    checkWebsite:async()=>report(['Persistent layout warning.']),
  },{access:full?'full_access':'workspace_write',codeFullAccess:full});
  return {calls,start,events,cwd};
}

cli('Only confirmed Codex receives the two temporary captures, once, despite a remaining issue',async t=>{
  for(const full of [false,true]) {
    const {calls,start,events,cwd} = vendor(t,full);
    assert.equal(await start(),'Revised.');
    const attempts=calls();
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0].images,[]);
    assert.match(attempts[1].prompt,/Persistent layout warning/);
    assert.deepEqual(attempts[1].images.map(i=>i.view),full?['PRIVATE-desktop','PRIVATE-mobile']:[]);
    for (const {path} of attempts[1].images) {
      assert.ok(!path.startsWith(cwd));
      assert.equal(existsSync(dirname(path)),false);
    }
    assert.equal(events.filter(e=>e.name==='browser_check' && e.status==='failed').length,2);
  }
});

cli('Temporary captures are removed if the reviewer fails',async t=>{
  const {calls,start} = vendor(t,true,true);
  await assert.rejects(start());
  const review = calls()[1];
  assert.equal(review.images.length,2);
  for (const {path} of review.images) assert.equal(existsSync(dirname(path)),false);
});

test('A preview opt-out arriving during review prevents sending observations and future renders',async t=>{
  const {run,requests} = await direct(t,[save('index.html','Draft'),finish,finish]);
  const queue=[];
  let visits=0;
  await run({takeSteering:()=>queue.splice(0),checkWebsite:async()=>{
    visits++;
    queue.push("Don't take screenshots. Just finish the files.");
    return report(['PRIVATE-REVIEW-MARKER']);
  }});
  assert.equal(visits,1);
  assert.equal(requests.length,3);
  assert.match(requests[2].messages.at(-1).content,/screenshots/);
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE-REVIEW-MARKER/);
});

test('Explicit image sharing opt-outs suppress automatic rendering even after editing HTML',async t=>{
  for (const preference of ["don't send images to the model", "no image uploads", "never share my screenshots"]) {
    const {run,requests,events} = await direct(t,[save('index.html','Draft'),finish]);
    await run({prompt:prompt+' '+preference,checkWebsite:async()=>report([])});
    assert.equal(requests.length,2);
    assert.ok(!events.some(e=>e.name==='browser_check'));
  }
});

test('game delivery combines typed-stack correction and gameplay review in one pass',async t=>{
  const {run,requests}=await direct(t,[
    save('index.html','<canvas></canvas>'),finish,finish
  ]);
  await run({prompt:'Build a 2D space shooter game',checkWebsite:async()=>report(['HUD clipped on phone'])});
  const system=requests[0].messages[0].content;
  assert.match(system,/Phaser/);
  assert.doesNotMatch(system,/3D rendering/);
  assert.equal(requests.length,3);
  const repair=JSON.stringify(requests[2].messages.at(-1));
  for(const expected of [/HUD clipped/,/strict tsconfig/,/real inputs/]) assert.match(repair,expected);
});
