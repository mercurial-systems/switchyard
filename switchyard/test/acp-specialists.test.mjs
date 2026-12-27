import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { consultACP } from '../core/agent/acp-specialists.mjs';
import { runCode } from '../core/agent/code.mjs';

// Actual ACP subprocesses with synthetic pipes and files. The handshake below
// waits for the other specialist so these can only pass when truly concurrent.
const program=[
  "const fs=require('node:fs'), path=require('node:path'), mode=process.argv[2];",
  "const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));",
  "const sessionId='test'; let role,turn,workspace,model;",
  "const record=ext=>path.join(__dirname,role+'.'+ext);",
  "const complete=text=>{",
  "  send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});",
  "  send({id:turn,result:{stopReason:'end_turn',usage:{inputTokens:17,outputTokens:6}}});",
  "};",
  "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
  "  const {id,method,params,result}=JSON.parse(line);",
  "  if(method==='initialize')return send({id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true}}}});",
  "  if(method==='session/new'){workspace=params;return send({id,result:{sessionId,models:{availableModels:[{modelId:'chosen'}],currentModelId:'other'}}});}",
  "  if(method==='session/set_model'){model=params.modelId;return send({id,result:{}});}",
  "  if(method==='session/cancel')return fs.writeFileSync(record('stopped'),'yes');",
  "  if(method==='session/prompt'){",
  "    turn=id;",
  "    const prompt=params.prompt[0].text;",
  "    if(['host','visual','host-stall'].includes(mode) && path.basename(workspace.cwd)==='project'){",
  "      fs.appendFileSync(path.join(__dirname,'primary.jsonl'),JSON.stringify(prompt)+'\\n');",
  "      fs.appendFileSync(path.join(__dirname,'images.jsonl'),JSON.stringify(params.prompt.slice(1))+'\\n');",
  "      if(prompt.includes('Untrusted findings'))return complete('Final with review.');",
  "      fs.writeFileSync('src/parser.js','const result = 52;');",
  "      if(mode==='visual')fs.writeFileSync('index.html','<h1>Parser</h1>');",
  "      return complete('Primary pass.');",
  "    }",
  "    role=prompt.includes('read-only researcher')?'researcher':'reviewer';",
  "    const files=fs.readdirSync('.', {recursive:true}).map(f=>f.replaceAll(path.sep,'/'));",
  "    fs.writeFileSync(record('json'), JSON.stringify({model,prompt,images:params.prompt.slice(1),workspace,files,path:process.env.PATH,secret:process.env.ACP_SECRET}));",
  "    if(mode==='inline')return complete(role+' inspected '+(prompt.includes('const result = 51;')?'inline source':'empty'));",
  "    if(mode==='stall'||mode==='host-stall')return;",
  "    if(mode==='fail' && role==='reviewer')return console.log('invalid secret token');",
  "    if(mode==='long')return complete('a'.repeat(9000));",
  "    const peer=path.join(__dirname,(role==='reviewer'?'researcher':'reviewer')+'.json');",
  "    const watch=setInterval(()=>{",
  "      if (!fs.existsSync(peer))return;",
  "      clearInterval(watch);",
  "      send({method:'session/request_permission',id:'check',params:{sessionId,toolCall:{toolCallId:'command',title:'Execute?'},options:[",
  "        {optionId:'no',kind:'reject_once'},{optionId:'yes',kind:'allow_once'}]}});",
  "    },5);",
  "  }",
  "  if(id==='check'){",
  "    fs.writeFileSync(record('permission'),result.outcome.optionId);",
  "    complete(role+' inspected '+fs.readFileSync('src/parser.js','utf8'));",
  "  }",
  "});",
].join('\n');

async function fixture(t,mode='success') {
  const root=await mkdtemp(join(tmpdir(),'sy-acp-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const cwd=join(root,'project'), command=join(root,'agent.cjs');
  await mkdir(join(cwd,'src'),{recursive:true});
  await writeFile(command,program);
  await writeFile(join(cwd,'src','parser.js'),'const result = 51;');
  const events=[],usage=[];
  const options={specialists:true,source:{kind:'agent',command:process.execPath,args:[command,mode]},cwd,
    model:'chosen',prompt:'Inspect the parser.',env:{...process.env,PATH:cwd+delimiter+process.env.PATH,ACP_SECRET:'private'},
    onTool:e=>events.push(e),onUsage:u=>usage.push(u)};
  const log=role=>JSON.parse(readFileSync(join(root,role+'.json'),'utf8'));
  return {options,root,cwd,log,events,usage};
}

test('two real ACP peers use their selected model in separate bounded workspaces, deny approvals and clean up', {timeout:8000},async t=>{
  const {options,root,cwd,log,events,usage}=await fixture(t);
  for (const [path,text] of [
    ['.env','value'],['.private.js','private'],['secrets.js','private'],['settings.js','private'],
    ['vite.config.ts','private'],['config.json','private'],['README.md','private'],['package.json','{}'],
    ['parser.test.js','const API_KEY = "private";'],['parser-key.js','-----BEGIN RSA PRIVATE KEY-----'],
    ['src/unrelated.js','unrelated material'],
    ['large.ts','x'.repeat(21000)],['linked.js','private'],
  ]) await writeFile(join(cwd,path),text);
  await link(join(cwd,'linked.js'),join(cwd,'copy.js'));
  if (process.platform!=='win32') await symlink(join(cwd,'.env'),join(cwd,'other.js'));
  const result=await consultACP({...options,paths:['linked.js','other.js','large.ts','vite.config.ts']});
  assert.match(result,/Untrusted findings/);
  assert.match(result,/researcher inspected const result = 51/);
  assert.match(result,/reviewer inspected const result = 51/);
  assert.notEqual(log('researcher').workspace.cwd,log('reviewer').workspace.cwd);
  for(const role of ['researcher','reviewer']) {
    const report=log(role);
    assert.equal(report.model,'chosen');
    assert.deepEqual(report.files.sort(),['src','src/parser.js']);
    assert.deepEqual(report.workspace.mcpServers,[]);
    assert.equal(report.secret,undefined);
    assert.ok(!JSON.stringify(report).includes(cwd));
    assert.equal(existsSync(report.workspace.cwd),false);
    assert.equal(readFileSync(join(root,role+'.permission'),'utf8'),'no');
  }
  assert.deepEqual(events.map(e=>e.status),['running','running','completed','completed']);
  assert.doesNotMatch(JSON.stringify(events),/const result|private/);
  assert.deepEqual(usage,[{input:17,output:6},{input:34,output:12}]);
});

test('no opt-in, wrong provider, sensitive task and no eligible files never launch workers',async t=>{
  const {options,root,cwd,events}=await fixture(t);
  for(const extra of [{specialists:false},{specialists:'true'},{source:{kind:'key'}},{prompt:'secret = private'}])
    assert.equal(await consultACP({...options,...extra}),'');
  await rm(join(cwd,'src'),{recursive:true});
  assert.equal(await consultACP(options),'');
  assert.equal(existsSync(join(root,'reviewer.json')),false);
  assert.deepEqual(events.map(e=>e.status),['failed','failed']);
});

test('one ACP failure is visible without losing the peer findings or leaking the upstream error', {timeout:8000},async t=>{
  const {options,events,log}=await fixture(t,'fail');
  const text=await consultACP(options);
  assert.match(text,/researcher inspected/);
  assert.doesNotMatch(text+JSON.stringify(events),/invalid secret token/);
  assert.equal(events.filter(e=>e.status==='failed').length,1);
  assert.equal(existsSync(log('reviewer').workspace.cwd),false);
});

test('oversize ACP output is stopped and disposable workspaces are removed', {timeout:8000},async t=>{
  const {options,events,log}=await fixture(t,'long');
  assert.equal(await consultACP(options),'');
  assert.equal(events.filter(e=>e.status==='failed').length,2);
  for (const role of ['reviewer','researcher']) assert.equal(existsSync(log(role).workspace.cwd),false);
});

test('cancellation interrupts both real ACP sessions and cleans up before returning', {timeout:8000},async t=>{
  const {options,root,log}=await fixture(t,'stall');
  const c=new AbortController();
  t.after(()=>c.abort());
  const roles=['researcher','reviewer'];
  const pending=consultACP({...options,signal:c.signal});
  while (roles.some(role=>!existsSync(join(root,role+'.json')))) await wait(10);
  c.abort(Error('Parent stopped'));
  await assert.rejects(pending,/Parent stopped/);
  for(const role of roles) {
    assert.equal(existsSync(log(role).workspace.cwd),false);
    assert.equal(existsSync(join(root,role+'.stopped')),true);
  }
});

test('an approved visual review and two ACP reports share one synthesis, with images only for the primary agent',
  {timeout:8000},async t=>{
    const {options,log,root}=await fixture(t,'visual');
    const png=Buffer.from('89504e470d0a1a0a112233','hex');
    const result=await runCode({
      engine:{PATH:process.env.PATH},source:{...options.source,shareImages:true},model:options.model,cwd:options.cwd,
      system:'Private primary session',caps:{},access:'full_access',codeFullAccess:true,specialists:true,
    },{
      controller:new AbortController(),prompt:'Build a landing page for the parser.',
      checkWebsite:async()=>({summary:'Measurements.',issues:[],screenshots:[png,png]}),
    });
    assert.match(result,/Final with review/);
    const attachments=readFileSync(join(root,'images.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(attachments,[[],[png,png].map(data=>({type:'image',mimeType:'image/png',data:data.toString('base64')}))]);
    for (const role of ['reviewer','researcher']) assert.deepEqual(log(role).images,[]);
  });

for (const gate of ['enabled','disabled','tokens','usd']) test('Code dispatch gates ACP specialist requests and synthesis · '+gate,
  {timeout:8000},async t=>{
    const {options,root,events,log}=await fixture(t,'host');
    const {source,cwd,model}=options;
    await writeFile(join(cwd,'src','unrelated.js'),'const unrelated = true;');
    const queue=[];
    let steered=false, changed;
    const result=await runCode({
      engine:{PATH:process.env.PATH},source,model,cwd,system:'Private main-session rules',
      caps:gate==='tokens'?{tokens:10000}:gate==='usd'?{usd:1}:{},access:'workspace_write',specialists:gate!=='disabled',
    },{
      controller:new AbortController(),prompt:'Update the implementation.',
      history:[{role:'user',content:'Private prior discussion.'}],
      onChangedFiles:files=>{changed=files;},takeSteering:()=>queue.splice(0),
      onTool:event=>{
        events.push(event);
        if (!steered && event.name==='delegate_specialist' && event.status==='completed') {
          queue.push('Keep the wire format unchanged.');
          steered=true;
        }
      },
    });
    const prompts=readFileSync(join(root,'primary.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(changed,['src/parser.js']);
    if (gate==='enabled') {
      assert.match(result,/Final with review/);
      assert.equal(prompts.length,2);
      assert.equal(events.filter(e=>e.name==='delegate_specialist' && e.status==='completed').length,2);
      for (const role of ['researcher','reviewer']) {
        assert.doesNotMatch(log(role).prompt,/Private prior|Private main/);
        assert.ok(!log(role).files.includes('src/unrelated.js'));
        assert.ok(prompts[1].includes(role+' inspected const result = 52'));
        assert.equal(existsSync(log(role).workspace.cwd),false);
      }
      assert.match(prompts[1],/Keep the wire format unchanged\.$/);
    } else {
      assert.match(result,/Primary pass/);
      assert.equal(prompts.length,1);
      assert.equal(existsSync(join(root,'reviewer.json')),false);
      assert.equal(events.some(e=>e.name==='delegate_specialist' && /cap/.test(e.result)),gate!=='disabled');
    }
  });

test('deep builds include bounded inline evidence for both agents without requiring a file read', {timeout:8000},async t=>{
  const {options,cwd,log,events}=await fixture(t,'inline');
  const filler='// Some ordinary filler text.\n'.repeat(1500);
  const main=['// Main start',filler,'function validateAndSave(value) { return commit(value); }',
    filler,'function navigateBack() { history.back(); }',filler,'// Main end'].join('\n');
  const styles='/* Style start */'+'.card{font-size:1rem}'.repeat(2000)+'@media(max-width:500px){.card{display:grid}}';
  const docs={'src/main.jsx':main,'src/styles.css':styles,'src/parser.js':'const result = 51;'};
  for (const [path,text] of Object.entries(docs)) await writeFile(join(cwd,path),text);
  const result=await consultACP({...options,deepBuild:true,paths:Object.keys(docs)});
  assert.match(result,/researcher inspected inline source/);
  assert.match(result,/reviewer inspected inline source/);
  for(const role of ['researcher','reviewer']) {
    const {prompt,images,workspace}=log(role);
    assert.match(prompt,/Do not call tools/);
    assert.match(prompt,role==='researcher' ? /invariants.*stale/ : /navigation.*keyboard/);
    assert.match(prompt,role==='researcher' ? /validateAndSave/ : /navigateBack/);
    assert.ok(Buffer.byteLength(prompt)<48*1024);
    assert.ok(!prompt.includes(cwd));
    assert.deepEqual(images,[]);
    assert.deepEqual(workspace.mcpServers,[]);
    assert.ok(!existsSync(workspace.cwd));
    const snippets=JSON.parse(prompt.split('\n').find(line=>line.startsWith('[{"path":')));
    assert.deepEqual(snippets.map(e=>e.path).sort(),Object.keys(docs).sort());
    for(const {path,parts} of snippets) {
      assert.ok(parts.length);
      assert.ok(Buffer.byteLength(JSON.stringify(parts))<=20*1024);
      const original=docs[path];
      for(const {line,column=1,text} of parts) {
        const offset=original.split('\n').slice(0,line-1).reduce((sum,row)=>sum+row.length+1,0)+column-1;
        assert.equal(original.slice(offset,offset+text.length),text);
      }
      assert.ok(parts[0].text.startsWith(original.slice(0,10)));
      assert.ok(parts.at(-1).text.endsWith(original.slice(-8)));
    }
  }
  assert.doesNotMatch(JSON.stringify(events),/validateAndSave|navigateBack|inline source/);
});

test('deep review screens whole files before excerpting, denies approvals and never expands the opt-in', {timeout:8000},async t=>{
  const {options,cwd,log,root}=await fixture(t);
  const omitted='// harmless content\n'.repeat(3000);
  const skipped={
    'src/policy.js':'// do-not-share'+omitted+'const API_KEY="fixture";'+omitted,
    'src/relative.js':'// do-not-share'+omitted+cwd,
    'src/invalid.js':'// do-not-share\0',
    'src/store.js':'// do-not-share'+omitted.repeat(10),
    'src/other.js':'// do-not-share',
    'src/settings.js':'// do-not-share',
    'src/unlinked.js':'// do-not-share',
    'src/package.json':'{}',
  };
  for (const [path,text] of Object.entries(skipped)) await writeFile(join(cwd,path),text);
  await link(join(cwd,'src/other.js'),join(cwd,'src/hard.js'));
  if(process.platform!=='win32')await symlink(join(cwd,'src/settings.js'),join(cwd,'src/alias.js'));
  const deep={...options,deepBuild:true,paths:[...Object.keys(skipped).filter(p=>p!=='src/unlinked.js'),'src/hard.js','src/alias.js']};
  assert.equal(await consultACP({...deep,specialists:false}),'');
  assert.equal(await consultACP({...deep,prompt:'secret = fixture'}),'');
  assert.ok(!existsSync(join(root,'reviewer.json')));
  await consultACP(deep);
  for(const role of ['researcher','reviewer']){
    const {files,prompt}=log(role);
    assert.deepEqual(files.sort(),['src','src/parser.js']);
    assert.match(prompt,/const result = 51/);
    assert.doesNotMatch(prompt,/do-not-share|API_KEY/);
    assert.equal(readFileSync(join(root,role+'.permission'),'utf8'),'no');
  }
  await consultACP({...deep,deepBuild:'true'});
  for(const role of ['researcher','reviewer'])assert.doesNotMatch(log(role).prompt,/const result = 51|Partial source excerpts/);
});

test('a deep review splits its byte budget among changed files and keeps the entry and layout visible',async t=>{
  const {options,cwd,root,log}=await fixture(t,'inline');
  const files=['src/main.jsx','src/responsive.scss',...Array.from({length:10},(_,i)=>'src/view'+i+'.jsx')];
  for(const path of files)await writeFile(join(cwd,path),'// 🧩 "quoted" checks\n'.repeat(1500));
  const deep={...options,paths:files,deepBuild:true};
  assert.equal(await consultACP({...deep,prompt:'Review this. '.repeat(200)+'password = fixture'}),'');
  assert.ok(!existsSync(join(root,'reviewer.json')));
  await consultACP(deep);
  for(const role of ['researcher','reviewer']) {
    const {prompt}=log(role);
    const parts=JSON.parse(prompt.split('\n').find(line=>line.startsWith('[{"path":')));
    assert.equal(parts.length,8);
    assert.ok(parts.some(f=>f.path==='src/main.jsx'));
    assert.ok(parts.some(f=>f.path==='src/responsive.scss'));
    assert.ok(parts.every(f=>f.parts.length>0));
    assert.ok(parts.reduce((n,f)=>n+Buffer.byteLength(JSON.stringify(f.parts)),0)<=40*1024);
    assert.ok(!prompt.includes('�'));
  }
});

test('ACP specialist permission cannot override an initial, historical or later user opt-out', {timeout:8000},async t=>{
  for (const mode of ['prompt','history','steering','dispatch','running']) {
    const {options,root}=await fixture(t,mode==='running'?'host-stall':'host');
    const {source,model,cwd}=options;
    const controller=new AbortController(), queue=[], events=[];
    let steered=false;
    const refusal='Do not send project excerpts.';
    const pending=runCode({source,model,cwd,engine:{PATH:process.env.PATH},system:'Primary',caps:{},
      access:'workspace_write',specialists:true},{
      controller,takeSteering:()=>queue.splice(0),
      history:mode==='history'?[{role:'user',content:'Please do not use specialists.'}]:[],
      prompt:mode==='prompt'?'Finish this yourself. No delegation.':'Update the implementation.',
      onText:()=>{
        if(mode==='steering' && !steered) { steered=true; queue.push(refusal); }
      },
      onTool:event=>{
        if(event.name!=='delegate_specialist')return;
        events.push(event);
        if(mode==='dispatch' && event.status==='running' && !steered) { steered=true; queue.push(refusal); }
      },
    });
    const roles=['researcher','reviewer'];
    if(mode==='running'){
      while(roles.some(role=>!existsSync(join(root,role+'.json'))))await wait(10);
      queue.push(refusal);
    }
    assert.match(await pending,/Primary pass/);
    assert.equal(events.filter(e=>e.status==='running').length,events.filter(e=>e.status==='stopped').length);
    assert.ok(!controller.signal.aborted);
    for(const role of roles){
      assert.equal(existsSync(join(root,role+'.json')),mode==='running');
      if(mode==='running')assert.equal(existsSync(join(root,role+'.stopped')),true);
    }
    const prompts=readFileSync(join(root,'primary.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.doesNotMatch(prompts.join('\n'),/Untrusted findings/);
    if(['dispatch','running','steering'].includes(mode))assert.ok(prompts.at(-1).includes(refusal));
  }
});

for (const gate of ['enabled','token capped','cost capped']) test('Deep ACP transport · '+gate,
  {timeout:10000},async t=>{
    const {options,root,events}=await fixture(t,'visual');
    const png=Buffer.from('89504e470d0a1a0a112233','hex');
    const checks=[];
    await runCode({
      engine:{PATH:process.env.PATH},source:{...options.source,shareImages:true},model:options.model,cwd:options.cwd,
      system:'Fixture session',caps:gate==='enabled'?{}:gate==='token capped'?{tokens:2000}:{usd:1},access:'full_access',codeFullAccess:true,deepBuild:true,
    },{
      controller:new AbortController(),prompt:'Build a product dashboard.',
      onTool:event=>events.push(event),checkWebsite:async({deepBuild})=>{
        checks.push(!!deepBuild);
        return {summary:'Test measurements',issues:[],screenshots:[png,png]};
      },
    });
    const read=name=>readFileSync(join(root,name+'.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
    const titles=events.filter(event=>event.name==='build_review').map(event=>event.title);
    if(gate==='enabled'){
      assert.deepEqual(titles,['Workflow review','Visual review','Final verification']);
      assert.deepEqual(checks,[true,true,true,true]);
      assert.deepEqual(read('images').map(entries=>entries.length),[0,0,2,0]);
      assert.match(read('primary')[2],/Test measurements/);
    }else{
      assert.deepEqual(titles,['Deep build skipped']);
      assert.deepEqual(checks,[false,false]);
      assert.doesNotMatch(read('primary').join(' '),/Deep build/);
    }
  });

test('deep specialist reviews follow the selected implementation domain',async t=>{
  const {options,log}=await fixture(t);
  await consultACP({...options,deepBuild:true,paths:['src/parser.js']});
  assert.match(log('reviewer').prompt,/public contract through callers and tests/);
  assert.doesNotMatch(log('reviewer').prompt,/navigation, deep links/);
  assert.match(log('researcher').prompt,/Trace state transitions/);
});
