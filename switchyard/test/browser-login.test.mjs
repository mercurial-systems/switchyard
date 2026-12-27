import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {inspectAgent} from '../core/agent/external.mjs';
import login from '../electron/agent-login.cjs';
test('login is single-flight and cancellation releases the window',async()=>{
 const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
 const running=login.withLogin(sender,'devin',signal=>new Promise((_,reject)=>signal.addEventListener('abort',reject)));
 await assert.rejects(login.withLogin(sender,'grok',()=>{}),/progress/);
 login.cancel(sender,'devin');
 await assert.rejects(running,/stopped/);
 assert.equal(await login.withLogin(sender,'grok',()=>123),123);
 assert.equal(sender.listenerCount('destroyed'),0);
});
test('Devin only confirms the selected browser option',async()=>{
 const {chooseBrowser}=await import('../electron/devin-browser.cjs').then(m=>m.default);
 const menu='How would you like to log in?\r\n ┃ 1 Log in with browser\r\n ┃   Recommended for most users';
 assert.ok(chooseBrowser(menu));
 assert.ok(!chooseBrowser(menu.replace('┃ 1','  1')));
 assert.ok(!chooseBrowser('Paste a token manually'));
});
test('Google approval may take longer than the ordinary 30-second ACP request', {timeout:55000},async()=>{
 const {authenticateGoogle}=await import('../core/agent/external.mjs');
 const script=`
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const {id,method,params}=JSON.parse(line);
   const reply=result=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
   if(method==='initialize')reply({protocolVersion:1,authMethods:[{id:'oauth-personal'}]});
   else if(method==='authenticate'&&params.methodId==='oauth-personal')setTimeout(()=>reply({}),31000);
   else process.exit(2);
 })`;
 await authenticateGoogle({cwd:tmpdir(),command:process.execPath,args:['-e',script.replaceAll('\n',' ')],signal:AbortSignal.timeout(50000)});
});
test('Google provider errors are actionable and omit raw output',async()=>{
 const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
 await assert.rejects(login.withLogin(sender,'gemini',async()=>{throw Object.assign(Error('secret-from-provider'),{code:'GOOGLE_PROJECT'})}),e=>e.message.includes('Cloud project')&&!e.message.includes('secret'));
});
test('Grok opens one complete vendor URL with a loopback callback',async()=>{
 const {default:grok}=await import('../electron/grok-browser.cjs');
 const {PassThrough}=await import('node:stream');
 const child={stdout:new PassThrough(),stderr:new PassThrough()},urls=[];
 const address='https://auth.x.ai/oauth2/authorize?client_id=app&response_type=code&code_challenge=fixture&code_challenge_method=S256&state=fixture&redirect_uri=http%3A%2F%2F127.0.0.1%3A4567%2Fcallback';
 for(const bad of [address.replace('127.0.0.1','example.com'),address.replace('auth.x.ai','auth.x.ai.example'),address+'&redirect_uri=x',address.replace('S256','plain')])assert.equal(grok.approval(bad),undefined);
 grok.listen(child,url=>urls.push(url));
 child.stderr.write(address.slice(0,80));
 assert.equal(urls.length,0);
 child.stderr.write(address.slice(80)+'\n');
 child.stdout.write(address+'\n');
 assert.deepEqual(urls,[address]);
});

test('External account approval, subscription, session and expired sign-in stay distinct',async()=>{
 const {default:status}=await import('../electron/agent-status.cjs');
 for(const code of ['AGENT_PLAN','AGENT_LIMIT','AGENT_CREDITS','AGENT_ACCESS','MUSE_NO_ALLOWANCE','QWEN_PLAN','GOOGLE_ACCESS','GOOGLE_PROJECT','MUSE_USAGE_UNKNOWN']){
   const s={kind:'agent'};
   status.failure(s,{code,message:'Sign in to provider private string'});
   assert.equal(s.readiness,'unavailable');
   assert.equal(status.publicStatus(s).loginConfirmed,['MUSE_NO_ALLOWANCE','QWEN_PLAN'].includes(code));
   status.signedIn(s);
   status.failure(s,{code});
   assert.deepEqual(status.publicStatus(s),{connectionIssue:code,loginConfirmed:true});
   status.ready(s);
   assert.equal(s.readiness,'session ready');
   assert.equal(s.connectionIssue,null);
   status.failure(s,{code:'AGENT_SIGN_IN'});
   assert.equal(s.readiness,'needs sign-in');
   assert.equal(status.publicStatus(s).loginConfirmed,false);
 }
 for(const id of ['claude','codex']){
   const s={kind:'builtin',id};
   status.failure(s,{code:'AGENT_PLAN'});
   assert.deepEqual(s,{kind:'builtin',id});
 }
});

test('Restart rechecks saved agents in the background without opening sign-in or assuming ready',async()=>{
 const {default:status}=await import('../electron/agent-status.cjs');
 const sources=Object.fromEntries(['devin','muse_code','connected','installed','disabled','claude','codex','key'].map(id=>[id,{
   id,managed:true,enabled:id!=='disabled',restoreConnection:id!=='installed'&&id!=='devin'&&id!=='muse_code',
   kind:['claude','codex'].includes(id)?'builtin':id==='key'?'key':'agent'
 }]));
 const calls=[];let running=0,peak=0,updates=0;
 const engine={sources,async refreshModels(id){
   calls.push(id);peak=Math.max(peak,++running);
   await new Promise(resolve=>setImmediate(resolve));running--;
   if(id==='connected')throw Object.assign(Error(),{code:'AGENT_SIGN_IN'});
   if(id==='muse_code')throw Object.assign(Error(),{code:'MUSE_NO_ALLOWANCE'});
   status.ready(sources[id]);
 }};
 await status.restore(engine,new AbortController().signal,()=>updates++);
 assert.deepEqual(calls.sort(),['connected','devin','muse_code']);
 assert.equal(peak,2);
 assert.equal(updates,3);
 assert.equal(sources.devin.readiness,'session ready');
 assert.equal(sources.muse_code.connectionIssue,'MUSE_NO_ALLOWANCE');
 assert.equal(sources.connected.readiness,'needs sign-in');
 assert.equal(sources.connected.checkingConnection,false);
});
