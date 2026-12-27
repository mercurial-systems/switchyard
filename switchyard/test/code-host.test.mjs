import test from 'node:test';
import assert from 'node:assert/strict';
import Module, {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {mkdirSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {scratch} from './helpers.mjs';
import * as store from '../core/store.mjs';

// Exercise the actual preload, host and folder grants through a fake Electron
// document. No account, native window, network, or project outside the fixture.
test('Code preload and main host bind memory, recovery and image consent to the current shell',async t=>{
  const s=scratch(), ctx={...s.opts,loc:s.opts,core:async()=>({store}),send:()=>{}};
  const userData=join(s.home,'profile'), project=join(s.home,'project');
  mkdirSync(project);
  const agent=join(s.home,'example.cjs');
  // This agent accepts a prompt and then disappears, so its work is uncertain.
  writeFileSync(agent,`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method}=JSON.parse(line);
    if(method==='session/prompt') process.exit(1);
    console.log(JSON.stringify({jsonrpc:'2.0',id,result:method==='initialize'?{protocolVersion:1}:{sessionId:'s'}}));
  });`);
  const sources={
    local:{id:'local',kind:'key',name:'Example model',enabled:true,models:['small'],baseUrl:'http://127.0.0.1:1/v1'},
    acp:{id:'acp',kind:'agent',name:'Local ACP',enabled:true,command:process.execPath,args:[agent]},
  };
  const dialogs=[], handlers={}, api={};
  const sender=Object.assign(new EventEmitter(),{mainFrame:{}});
  const event={sender,senderFrame:sender.mainFrame}, win=Object.assign(new EventEmitter(),{webContents:sender});
  const url='file:///example/index.html';
  const fake={
    ipcMain:{handle:(channel,fn)=>{handlers[channel]=fn;}},
    ipcRenderer:{invoke:(channel,...args)=>handlers[channel](event,...args)},
    contextBridge:{exposeInMainWorld:(key,value)=>{api[key]=value;}},
    dialog:{
      showOpenDialog:async()=>({filePaths:[project]}),
      showMessageBox:async(_,options)=>{dialogs.push(options);return {response:0};},
    },
  };
  const load=Module._load;
  t.mock.method(Module,'_load',function(request,...args){
    if (request==='electron') return fake;
    if (request==='./code-approval.cjs') return {show:fake.dialog.showMessageBox,close(){},raise(){}};
    if (request==='./fundraising/preload.ts') return {};
    return load.call(this,request,...args);
  });
  const require=createRequire(import.meta.url);
  const {register}=require('../electron/code-host.cjs');
  require('../electron/preload.cjs');
  const {code}=api.switchyard;
  const open=canWrite=>{
    const host=register({userData,active:()=>ctx,hx:{engineForSession:async()=>({sources}),planPause:async()=>null},canWrite,canRun:()=>true});
    host.registerWindow(win,url);
    sender.emit('did-navigate',null,url);
    return host;
  };
  let host=open(true);
  t.after(async()=>{await host.shutdown();s.cleanup();});
  const {id:projectId}=await code('pick');
  const local={projectId,providerId:'local',model:'small'};
  const acp={projectId,providerId:'acp',model:''};
  const note={action:'save',text:'Always preserve keyboard navigation'};
  await code('memory',{...local,...note});
  assert.equal((await code('memory',local)).text,note.text);
  await assert.rejects(code('memory',{...local,action:'run'}),/Unknown project memory/);
  event.senderFrame={};
  await assert.rejects(code('memory',local),/current Switchyard window/);
  event.senderFrame=sender.mainFrame;
  const full={access:'full_access',shareImages:true,prompt:'Check the website'};
  for(const provider of [local,acp]) {
    await assert.rejects(code('send',{...provider,...full}),/canceled/);
    const dialog=dialogs.at(-1);
    assert.match(dialog.detail,/screenshots/);
    assert.ok((dialog.identity+' '+dialog.detail).includes(sources[provider.providerId].name));
    assert.equal(dialog.defaultId,0);
  }
  const deep = {...acp,...full,deepBuild:true,shareImages:false};
  await assert.rejects(code('send',{...deep,...local}),/Deep build requires Full access with an ACP agent/);
  await assert.rejects(code('send',{...deep,access:'workspace_write'}),/Deep build requires Full access with an ACP agent/);
  const forms = {...deep,tryForms:true,reviewWebsites:true};
  await assert.rejects(code('send',{...forms,deepBuild:false}),/requires Deep build and Review websites/);
  await assert.rejects(code('send',{...forms,reviewWebsites:false}),/requires Deep build and Review websites/);
  await assert.rejects(code('send',{...forms,...local}),/requires Full access with an ACP agent/);
  await assert.rejects(code('send',{...forms,access:'workspace_write'}),/requires Full access with an ACP agent/);
  await assert.rejects(code('send',deep),/canceled/);
  assert.match(dialogs.at(-1).detail,/Deep build applies only to this turn.*three review and repair passes.*quota/);
  assert.doesNotMatch(dialogs.at(-1).detail,/screenshots|specialist|Try forms/);
  await assert.rejects(code('send',{...forms,tryForms:'true'}),/canceled/);
  assert.doesNotMatch(dialogs.at(-1).detail,/Try forms/);
  await assert.rejects(code('send',forms),/canceled/);
  const confirmation = dialogs.at(-1);
  assert.match(confirmation.detail,/Try forms offline applies only to this turn.*new records.*synthetic data.*disposable Chromium.*page scripts.*blocks external requests/);
  assert.doesNotMatch(confirmation.detail,/screenshots|specialist/);
  assert.equal(confirmation.defaultId,0);
  assert.equal(confirmation.cancelId,0);
  await assert.rejects(code('send',{...deep,specialists:true,shareImages:true}),/canceled/);
  assert.doesNotMatch(dialogs.at(-1).detail,/Try forms/);
  assert.match(dialogs.at(-1).detail,/Two additional specialist sessions/);
  assert.match(dialogs.at(-1).detail,/screenshots/);
  await assert.rejects(code('send',{...deep,deepBuild:'true'}),/canceled/);
  assert.doesNotMatch(dialogs.at(-1).detail,/Deep build/);
  const {id}=await code('send',{...acp,prompt:'Check the project',access:'workspace_write'});
  for(let i=0;i<200 && (await code('thread',{id})).state==='running';i++) await delay(10);
  const sessionDetail=await code('thread',{id});
  assert.ok(sessionDetail.recovery.external);
  const summary=await code('threadSummary',{id});
  for(const key of ['title','state','id','projectId','updatedAt','access']) assert.equal(summary[key],sessionDetail[key]);
  for(const key of ['events','history','question','swarm','recovery','checkpoint','report','login']) assert.ok(!(key in summary),key);
  await assert.rejects(code('threadSummary',{id:'missing'}),/not found/);
  await assert.rejects(code('resume',{...acp,id,access:'workspace_write',approved:true}),/canceled/);
  assert.equal(dialogs.at(-1).buttons[1],'Review interruption');
  assert.match(dialogs.at(-1).detail,/cannot enforce read-only/);
  await host.shutdown();
  host=open(false);
  assert.equal((await code('memory',local)).text,note.text);
  await assert.rejects(code('memory',{...local,action:'clear'}),/Read-only/);
  await assert.rejects(code('resume',{...acp,id,access:'workspace_write'}),/Read-only/);
  await host.shutdown();
  host=open(true);
  await code('forget',{projectId});
  await assert.rejects(code('memory',local),/Open a project/);
  assert.equal(readdirSync(userData,{recursive:true}).some(name=>name.includes('memory-')),false);
  sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
  await assert.rejects(code('resume',{id}),/current Switchyard window/);
});
