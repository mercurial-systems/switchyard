// Opt-in benchmark, never executed by npm test. Use synthetic sources only.
import {mkdirSync,writeFileSync,realpathSync,lstatSync,renameSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {checkWebsite} from './bench/site-review.mjs';
import {tasks,rules} from './bench/tasks.mjs';
import {evaluate} from './bench/evaluate.mjs';
import {runVendor} from '../core/agent/vendor.mjs';
import {runCode} from '../core/agent/code.mjs';
import {CODING_MODEL} from '../core/modelPolicy.mjs';

const [mode,folder,taskName]=process.argv.slice(2);
if(!['prepare','grade','codex','claude','switchyard'].includes(mode)||!folder||taskName&&!tasks.some(t=>t.id===taskName))
  throw Error('Specify prepare, grade, codex, claude or switchyard, then a fresh output folder and optionally a task.');
if(mode==='switchyard' && (process.env.BENCH_FULL_ACCESS!=='1' || !isAbsolute(process.env.BENCH_ACP || '')))
  throw Error('Switchyard runs an external agent with Full access. Set BENCH_FULL_ACCESS=1 and an absolute BENCH_ACP path in a trusted scratch environment.');
mkdirSync(folder,{recursive:true,mode:0o700});
const base=realpathSync(folder);
const identity=path=>{
  const stat=lstatSync(path,{bigint:true});
  if(!stat.isDirectory() || realpathSync(path)!==path)throw Error('Invalid benchmark folder.');
  return stat.dev+':'+stat.ino;
};
const root=identity(base);
function save(row){
  if(identity(base)!==root)throw Error('Benchmark folder changed.');
  const temp=join(base,'.'+randomUUID()+'.tmp');
  // Replace the directory entry atomically, never write through a pre-existing link.
  writeFileSync(temp,JSON.stringify(row,null,2)+'\n',{flag:'wx',mode:0o600});
  try{renameSync(temp,join(base,row.task+'.'+row.mode+'.json'));}
  finally{rmSync(temp,{force:true});}
}
const model=process.env.BENCH_MODEL||'gpt-5.6-luna';
const deepBuild=mode==='switchyard' && process.env.BENCH_DEEP_BUILD==='1';
const timeoutMs=deepBuild?900000:300000;
for(const task of tasks.filter(t=>!taskName||t.id===taskName)){
  const dir=join(base,task.id);
  const controller=new AbortController();
  const started=Date.now(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  const row={task:task.id,mode,total:task.cases.length,complete:false};
  let stage='setup';
  const counts={};
  const onTool=e=>{if(e.status==='completed'||e.status==='failed'){const k=(e.name||e.kind||'tool')+'/'+e.status;counts[k]=(counts[k]||0)+1;}};
  try{
    if(identity(base)!==root)throw Error('Benchmark folder changed.');
    if(mode!=='grade'){
      mkdirSync(dir,{mode:0o700});
      for(const [n,v] of Object.entries(task.files))writeFileSync(join(dir,n),v,{flag:'wx'});
    }
    const cwd=dir, project=identity(cwd);
    const prompt=rules+'\n'+task.prompt;
    if(mode==='prepare'){console.log(task.id,prompt);continue;}
    stage='execution';
    if(mode==='switchyard'){
      row.access='full_access';
      row.runtime='acp';
      row.deepBuild=deepBuild;
      row.reviews=[];
      const site=task.id==='dispatch-board';
      const specialists=task.id==='request-cache';
      const source={shareImages:site,kind:'agent',id:'bench_acp',name:'Codex ACP',command:process.env.BENCH_ACP,args:[]};
      row.model=model;
      row.specialists=specialists;
      row.shareImages=site;
      row.tryForms=site && deepBuild && process.env.BENCH_TRY_FORMS==='1';
      if (deepBuild && process.env.BENCH_EFFORT==='high') row.reasoningEffort='high';
      const observe=e=>{
        onTool(e);
        if (e.name==='build_review') row.reviews.push({title:e.title,status:e.status});
      };
      await runCode({cwd,access:'full_access',codeFullAccess:true,deepBuild,tryForms:row.tryForms,reasoningEffort:row.reasoningEffort,specialists,source,model,engine:{PATH:process.env.PATH},caps:{},
        system:'You are the coding assistant in Switchyard. Work only in this project. Verify changes. Request no additional permissions.'},
      {controller,prompt,onTool:observe,checkWebsite:site ? checkWebsite : undefined,ask:async()=>{throw Error('No interactive approvals');}});
    }else if(mode!=='grade'){
      row.access='workspace_write';
      row.runtime='cli';
      row.model=mode==='codex'?model:CODING_MODEL;
      await runVendor({provider:mode,command:process.env.BENCH_CLI,cwd,prompt,signal:controller.signal,timeoutMs,
        access:'workspace_write',model:row.model,onTool,env:process.env});
    }
    clearTimeout(timer);
    if(mode!=='grade'){row.ms=Date.now()-started;row.tools=counts;}
    stage='grading';
    if(identity(base)!==root || identity(cwd)!==project)throw Error('Benchmark folder changed.');
    Object.assign(row,await evaluate(task,cwd));
  }catch{
    row.stage=stage;
    row.error=controller.signal.aborted?'timeout':stage+' failed';
    if(stage==='execution'){row.ms=Date.now()-started;row.tools=counts;}
  }finally{clearTimeout(timer);}
  try{save(row);}catch{row.writeError=true;}
  console.log(JSON.stringify(row));
  if(row.error || row.writeError)process.exitCode=1;
}
