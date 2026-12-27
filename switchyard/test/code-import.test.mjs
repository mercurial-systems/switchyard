import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createLibrary} from '../electron/code-import.cjs';

test('local histories preserve visible messages and separate logs across apps',async t=>{
  const home=mkdtempSync(join(tmpdir(),'session-copy-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  function write(dir,file,rows) {
    mkdirSync(join(home,dir),{recursive:true});
    writeFileSync(join(home,dir,file),rows.map(x=>JSON.stringify(x)).join('\n'));
  }
  write('.claude/projects/sample','test.jsonl',[
    {type:'user',message:{role:'user',content:'Start planning'}},
    {type:'assistant',message:{role:'assistant',content:[{type:'thinking',thinking:'hidden'},{type:'text',text:'Ready'},{type:'tool_use',name:'Read',input:{path:'file'}}]}},
    {type:'user',message:{role:'user',content:[{type:'tool_result',content:'success'}]}},
    {type:'custom-title',customTitle:'Project plan'}]);
  write('.gemini/tmp/demo/chats','session-first.json',[{messages:[{type:'user',parts:[{text:'Build it'}]},{type:'gemini',content:'Done'}]}]);
  const long='dial '.repeat(79999)+'four🌙 end';
  write('.cursor/projects/demo/agent-transcripts','chat.jsonl',[{role:'user',message:{content:'Start here'}},
    {role:'assistant',message:{content:'All set'}},{role:'user',message:{content:long}}]);
  const lib=await createLibrary({},home);
  const list=await lib.list(':local');
  assert.equal(list.length,3);
  const chat=async title=>lib.load(list.find(r=>r.title===title).token);
  const claude=await chat('Project plan');
  assert.deepEqual(claude.map(e=>e.type),['user','assistant','note','note']);
  assert.doesNotMatch(JSON.stringify(claude),/hidden/);
  assert.equal((await chat('Build it'))[1].text,'Done');
  const cursor=await chat('Start here');
  assert.equal(cursor[1].text,'All set');
  assert.ok(cursor.every(e=>e.text.isWellFormed()));
  assert.equal(cursor.slice(2).map(e=>e.text).join(''),long);
});

test('ACP list and load are read-only, session scoped, paged, and do not prompt',async t=>{
  const home=mkdtempSync(join(tmpdir(),'history-acp-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const fixture=join(home,'source.cjs');
  writeFileSync(fixture,`
    const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id,params}=JSON.parse(line);
      if(method==='initialize') return send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,sessionCapabilities:{list:{}}}}});
      if(method==='session/list') return send({id,result:params.cursor?{sessions:[{sessionId:'selected',cwd:process.cwd(),title:'Source chat'}]}:{sessions:[],nextCursor:'more'}});
      if(method!=='session/load'||params.mcpServers.length||params.sessionId!=='selected') process.exit(2);
      for(const [sessionId,role,text] of [['other','user','wrong thread'],['selected','user','Goal'],['selected','agent','One'],['selected','agent',' two']])
        send({method:'session/update',params:{sessionId,update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}}});
      send({id,result:{}});
    });
  `);
  const lib=await createLibrary({sources:{demo:{kind:'agent',enabled:true,id:'demo',command:process.execPath,args:[fixture]}}},home);
  const [row]=await lib.list('demo');
  assert.equal(row.title,'Source chat');
  assert.deepEqual(await lib.load(row.token,{path:home}),[{type:'user',text:'Goal'},{type:'assistant',text:'One two'}]);
});

test('large Codex imports page display logs and retain readable chat across chunk boundaries',async t=>{
  const {appendFileSync,statSync}=await import('node:fs');
  const {default:scrollback}=await import('../electron/code-scrollback.cjs');
  const home=mkdtempSync(join(tmpdir(),'large-history-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=join(home,'.codex/sessions/2026/12/18');
  mkdirSync(dir,{recursive:true});
  const file=join(dir,'rollout-example.jsonl'), dest=join(home,'thread.json');
  const item=payload=>JSON.stringify({type:'response_item',payload});
  const chat=(role,content)=>item({type:'message',role,content});
  const first=chat('user','First chat')+'\n';
  const split=chat('assistant','🌙');
  writeFileSync(file,first+' '.repeat(256*1024-first.length-split.indexOf('🌙')-1)+split+'\n');
  for(let i=0;i<4;i++) appendFileSync(file,item({type:'function_call_output',output:'password=fakevalue '+'x '.repeat(190000)})+'\n');
  const block='a'.repeat(1024*1024);
  appendFileSync(file,'{"type":"response_item","payload":{"type":"function_call_output","output":"');
  for(let i=0;i<33;i++) appendFileSync(file,block);
  appendFileSync(file,'"}}\n');
  const tail=chat('assistant','Final answer');
  const filler='{"type":"event_msg","pad":"'+block+'"}\n';
  let remaining=202331032-statSync(file).size-tail.length;
  while(remaining>=filler.length){appendFileSync(file,filler);remaining-=filler.length;}
  appendFileSync(file,' '.repeat(remaining)+tail);
  assert.equal(statSync(file).size,202331032);
  const lib=await createLibrary({},home);
  const [row]=await lib.list(':local');
  const result=await lib.load(row.token,{},dest);
  assert.deepEqual(result.history.map(m=>m.content),['First chat','🌙','Final answer']);
  assert.equal(result.events.at(-1).text,'Final answer');
  assert.ok(!result.events.some(e=>e.title==='Incomplete history'));
  let total=0;
  for(const events of [result.events,...result.pageEnds.map(end=>scrollback.earlier(dest,result,end).events)]) {
    for(const e of events) if(e.type==='note' && e.text.startsWith('a')) total+=e.text.length;
  }
  assert.equal(total,33*1024*1024);
  assert.ok(result.pageEnds.length && scrollback.validPages(result.pageEnds));
  const page=scrollback.earlier(dest,result,result.pageEnds[0]);
  assert.equal(page.events[0].text,'First chat');
  assert.doesNotMatch(JSON.stringify(page),/fakevalue/);
});

test('six months of Gemini messages survive paging and working context compaction',async t=>{
  const {default:scrollback}=await import('../electron/code-scrollback.cjs');
  const home=mkdtempSync(join(tmpdir(),'months-history-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const dir=join(home,'.gemini/tmp/demo/chats');
  mkdirSync(dir,{recursive:true});
  const messages=Array.from({length:18000},(_,i)=>({
    timestamp:new Date(Date.UTC(2025,0,1+Math.floor(i/100))).toISOString(),
    type:i%2?'gemini':'user',parts:[{text:i+' embedded ] } " \\ 🌙 '+ 'history '.repeat(10)}]
  }));
  writeFileSync(join(dir,'session-months.json'),JSON.stringify({nested:{messages:[]},messages},null,2));
  const lib=await createLibrary({},home);
  const [row]=await lib.list(':local');
  const dest=join(home,'thread.json');
  const result=await lib.load(row.token,{},dest);
  assert.ok(result.history.length<messages.length);
  assert.equal(result.history.at(-1).content,messages.at(-1).parts[0].text);
  let index=0;
  for(const end of [...result.pageEnds,null]) {
    const page=end?scrollback.earlier(dest,result,end):result;
    for(const event of page.events){
      assert.equal(event.at,Date.parse(messages[index].timestamp));
      assert.equal(event.text,messages[index++].parts[0].text);
    }
  }
  assert.equal(index,messages.length);
});

test('ACP replay continues beyond the live command output budget',async t=>{
  const home=mkdtempSync(join(tmpdir(),'long-acp-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const fixture=join(home,'agent.cjs');
  writeFileSync(fixture,`
    const send=m=>console.log(JSON.stringify({jsonrpc:'2.0',...m}));
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {method,id}=JSON.parse(line);
      if(method==='initialize') return send({id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,sessionCapabilities:{list:{}}}}});
      if(method==='session/list') return send({id,result:{sessions:[{sessionId:'long',cwd:process.cwd()}]}});
      if(method!=='session/load') process.exit(2);
      const update=update=>send({method:'session/update',params:{sessionId:'long',update}});
      update({sessionUpdate:'user_message_chunk',content:{type:'text',text:'Goal'}});
      for(let i=0;i<132;i++) update({sessionUpdate:'tool_call',title:'Read',rawOutput:'x'.repeat(262144)});
      update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Done'}});
      send({id,result:{}});
    });
  `);
  const lib=await createLibrary({sources:{demo:{kind:'agent',enabled:true,id:'demo',command:process.execPath,args:[fixture]}}},home);
  const [row]=await lib.list('demo');
  const result=await lib.load(row.token,{path:home},join(home,'thread.json'));
  assert.deepEqual(result.history.map(m=>m.content),['Goal','Done']);
  assert.equal(result.pageEnds.at(-1)+result.events.length,134);
});

test('Codex chooses the nested app from real tool activity without a picker',async t=>{
  const {symlinkSync}=await import('node:fs');
  const home=mkdtempSync(join(tmpdir(),'nested-app-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const root=join(home,'workspace'), dir=join(home,'.codex/sessions/2026/12/22');
  mkdirSync(dir,{recursive:true});
  for(const name of ['studio/native','other','../outside']){
    const app=join(root,name);
    mkdirSync(join(app,'src'),{recursive:true});
    writeFileSync(join(app,'Cargo.toml'),'[package]');
    writeFileSync(join(app,'README.md'),name==='studio/native'?'# Aftertone\n':'# Other\n');
  }
  symlinkSync(join(home,'outside'),join(root,'alias'));
  const exec=workdir=>({type:'response_item',payload:{type:'function_call',name:'exec_command',arguments:JSON.stringify({workdir,cmd:'pwd'})}});
  const patch=file=>({type:'response_item',payload:{type:'custom_tool_call',name:'apply_patch',input:'*** Update File: '+file}});
  async function infer(title,items) {
    writeFileSync(join(dir,'rollout-example.jsonl'),[{type:'session_meta',payload:{cwd:root}}, {type:'response_item',payload:{role:'user',content:title}},...items].map(r=>JSON.stringify(r)).join('\n'));
    const lib=await createLibrary({},home);
    const [row]=await lib.list(':local');
    return lib.project(row.token);
  }
  const native=join(root,'studio/native');
  const wrapper=input=>({type:'response_item',payload:{type:'custom_tool_call',name:'exec',input}});
  assert.equal(await infer('Aftertone',[wrapper("await tools.exec_command({cmd:'mkdir -p studio/native; cd studio/native; ls'})"),exec('other')]),native);
  assert.equal(await infer('Aftertone',[wrapper("tools.exec_command({workdir:'studio/native',cmd:'pwd'})")]),native);
  assert.equal(await infer('Aftertone',[wrapper("tools.exec_command({cmd:'cd ../outside'})")]),root);
  assert.equal(await infer('Aftertone',[exec(native),exec('other'),exec('other')]),native);
  assert.equal(await infer('Improve layout',[patch('studio/native/src/main.rs')]),native);
  assert.equal(await infer('Improve layout',[patch('other/src/foo.rs'),patch('studio/native/src/main.rs')]),root);
  assert.equal(await infer('Other',[exec('alias'),exec('../outside'),{type:'response_item',payload:{type:'function_call_output',output:'cd other'}}]),root);
  writeFileSync(join(root,'package.json'),'{}');
  assert.equal(await infer('Aftertone',[exec(native)]),root);
});
