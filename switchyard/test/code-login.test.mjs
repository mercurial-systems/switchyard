import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {create,authenticate} from '../electron/code-login.cjs';

const thread={id:'session',providerId:'claude',state:'error',updatedAt:1,
  events:[{type:'error',text:'Sign in to Claude Code and retry'}]};
const host={current:()=>true,notify:()=>{},focus:()=>{},engineForSession:async()=>({})};

test('Authentication requires the current interrupted subscription session',async()=>{
  const login=create({authenticateCLI:async()=>assert.fail()});
  for (const change of [{providerId:'local'},{providerId:'codex'},{state:'idle'},{events:[]},
    {events:[{type:'assistant',text:thread.events[0].text}]},{events:[{type:'error',text:'Quota exceeded'}]}]) {
    const row={...thread,...change};
    assert.equal(login.status(row),undefined);
    await assert.rejects(login.start(row,host),/no longer/);
  }
  await assert.rejects(login.start(thread,{...host,current:()=>false}),/no longer/);
});
test('Reuse a saved login, allow explicit renewal, and forget success on a subsequent failure',async()=>{
  let focused=0;
  const login=create({authenticateCLI:async(_,provider,signal,mode)=>mode==='check'?'existing':'connected'});
  const actions={...host,focus(){focused++;}};
  await login.start(thread,actions,'check');
  assert.equal(login.status(thread),'existing');
  assert.equal(focused,0);
  await login.start(thread,actions,'renew');
  assert.equal(login.status(thread),'connected');
  assert.equal(focused,1);
  assert.equal(login.status({...thread,updatedAt:2}),'needed');
});
test('Cancel prevents focus and duplicate sign-ins',async()=>{
  const login=create({authenticateCLI:async(e,p,signal)=>{
    if (!signal.aborted) await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    return 'connected';
  }});
  const first=login.start(thread,{...host,focus:()=>assert.fail()});
  assert.equal(login.status(thread),'waiting');
  await assert.rejects(login.start(thread,host),/Finish/);
  login.cancel(thread.id);
  await first;
  assert.equal(login.status(thread),'signedOut');
});

for (const id of ['claude','codex']) test(id+' checks before login, verifies afterward and rejects missing credentials',{skip:process.platform==='win32'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sy-login-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const command=join(dir,id);
  const source={id,enabled:true,command,kind:'builtin'};
  const engine={sources:{[id]:source},PATH:process.env.PATH};
  writeFileSync(command,`#!/usr/bin/env node
const fs=require('fs'),arg=process.argv.slice(2).join(' ');
fs.appendFileSync(__dirname+'/calls',arg+'\\n');
if(arg.includes('status')){
 const loggedIn=fs.existsSync(__dirname+'/ok');
 if(arg.startsWith('auth'))console.log(JSON.stringify({loggedIn}));
 else process.exit(loggedIn?0:1);
}else if(!fs.existsSync(__dirname+'/fail'))fs.writeFileSync(__dirname+'/ok','yes');
`,{mode:0o700});
  const run=mode=>authenticate(engine,id,new AbortController().signal,mode);
  const status=id==='claude'?'auth status --json':'login status';
  const signIn=id==='claude'?'auth login --claudeai':'login';
  assert.equal(await run('check'),'signedOut');
  assert.equal(await run('connect'),'connected');
  assert.equal(await run('connect'),'existing');
  assert.deepEqual(readFileSync(join(dir,'calls'),'utf8').trim().split('\n'),[status,status,signIn,status,status]);
  rmSync(join(dir,'ok'));
  writeFileSync(join(dir,'fail'),'yes');
  await assert.rejects(run('connect'),/incomplete/);
  source.kind='agent';
  await assert.rejects(run('connect'),/unavailable/);
});
