// Exercise the real preload, main process, React, model loop and event store on a temporary company.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import electron from 'electron';
import {scratch,SWITCHYARD} from './helpers.mjs';
import {append,load} from '../core/store.mjs';

const base=mkdtempSync(join(tmpdir(),'switchyard-smoke-'));
const s=scratch(),loc={home:s.home,stateDir:join(base,'state')},profile=join(base,'app');
const requests=[];
const api=createServer(async(req,res)=>{
  let json=''; for await(const b of req)json+=b;
  requests.push(JSON.parse(json));
  const index=requests.length;
  if(index>3) return;
  const tool=(name,args)=>({id:'op'+index,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const message=index===1?{tool_calls:[tool('ask_founder',{question:'Which title should I use?'})]}:
    index===2?{tool_calls:[tool('edit_file',{path:'status.json',before:'',after:'{"status":"Ready"}'})]}:
    {content:'Created status.json with the agreed title.'};
  res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}],usage:{prompt_tokens:420,completion_tokens:32}}));
});
const exercise=async()=>{
  const b=window.switchyard, delay=ms=>new Promise(ok=>setTimeout(ok,ms));
  const until=async fn=>{for(let i=0;i<80;i++){const result=await fn();if(result)return result;await delay(100);}throw Error('Timed out waiting for '+fn);};
  await until(async()=>(await b.harnessStatus()).state==='ready');
  const harbor = () => document.querySelector('.hy-department[data-department="harbor"]');
  await until(harbor);
  if(document.querySelector('.hy-item[data-run]')) throw Error('Sessions leaked into department directory');
  const agentId='harriet-stone';
  const h=await b.runStart({agentId,access:'workspace_write',prompt:'Create a JSON status report.'});
  const q=await until(()=>b.harnessQuestion(h.sessionId));
  await until(()=>harbor()?.querySelector(".hy-open"));
  harbor().click();
  (await until(()=>document.querySelector('.hy-item[data-run="'+h.id+'"]'))).click();
  await until(()=>document.body.innerText.includes(q.title));
  if(!await b.harnessSteer(h.id,'Use JSON.')) throw Error('steering failed');
  if(!await b.harnessAnswer(h.sessionId,q.id,'Ready')) throw Error('answer failed');
  const result=await until(async()=>(await b.runLog(h.id)).result);
  if(result.subtype!=='success') throw Error(JSON.stringify(result));
  const second=await b.runStart({agentId,sessionId:h.sessionId,prompt:'Check your work.'});
  await delay(400);
  if(!await b.runStop(second.id)) throw Error('stop failed');
  await until(async()=>(await b.runLog(second.id)).result?.subtype==='stopped');
  await delay(600);
  return 'SWITCHYARD_HARNESS_OK';
};
try{
  await new Promise(ok=>api.listen(0,'127.0.0.1',ok));
  const put=(type,data)=>append({actor:'founder',type,data},loc);
  for (const [key,value] of Object.entries({provider:'local',codingProvider:'local','authority.default':'supervised',diskFloorGb:0})) put('settings.updated',{key,value});
  put('autonomy.resumed',{note:'Harness smoke'});
  const role=join(s.home,load(loc).byId.agents.get('harriet-stone').dir);
  mkdirSync(role,{recursive:true});
  mkdirSync(join(profile,'models'),{recursive:true});
  writeFileSync(join(profile,'models','models.json'),JSON.stringify({sources:{local:{id:'local',kind:'key',keyless:true,baseUrl:'http://127.0.0.1:'+api.address().port+'/v1',models:['local-fixture']}}}));
  const shots=resolve(process.env.SWITCHYARD_SMOKE_SHOTS || join(base,'shots'));
  const bin=process.argv[2] || electron;
  const app=spawn(bin,[...(process.argv[2]?[]:['.']),'--user-data-dir='+profile],{cwd:SWITCHYARD,timeout:45000,killSignal:'SIGKILL',env:{...process.env,
    SWITCHYARD_HOME:s.home,SWITCHYARD_STATE_DIR:loc.stateDir,SWITCHYARD_SMOKE:'1',SWITCHYARD_SMOKE_RUNS:'1',SWITCHYARD_SMOKE_ROUTES:'harness',
    SWITCHYARD_SMOKE_SHOTS:shots,SWITCHYARD_SMOKE_EVAL:'('+exercise.toString()+')()',SWITCHYARD_DEV_URL:'',SWITCHYARD_DIST:''}});
  let log='';
  for(const pipe of [app.stdout,app.stderr])pipe.on('data',data=>{log+=data;process.stdout.write(data);});
  const code=await new Promise((ok,no)=>{app.once('close',ok);app.once('error',no);});
  assert.equal(code,0);assert.match(log,/eval harness: "SWITCHYARD_HARNESS_OK"/);
  assert.doesNotMatch(log,/unhandledRejection|uncaughtException|renderer errors/);
  assert.equal(readFileSync(join(role,'status.json'),'utf8'),'{"status":"Ready"}');
  assert.equal(requests.length,4);
  assert.ok(requests[1].messages.some(m=>m.content==='Use JSON.'));
  assert.ok(requests[3].messages.some(m=>m.content==='Created status.json with the agreed title.'));
  assert.equal(load(loc).events.filter(e=>e.type==='harness.approval').length,1);
}finally{
  api.close();api.closeAllConnections();s.cleanup();rmSync(base,{recursive:true,force:true});
}
