// Ask the installed CLIs for metadata only. Never send a prompt, open a user
// project, forward account details to the renderer, or read credential files.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, open } from 'node:fs/promises';
import { constants } from "node:fs";
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { vendorEnvironment, validCodeModel } from './vendor.mjs';

// Desktop and CLI versions can expose different subsets of the same account.
// Only copy picker metadata from a recent, regular file in this Codex profile.
export async function codexChoices(home=process.env.CODEX_HOME || join(homedir(),'.codex')) {
  let file;
  try {
    file=await open(join(home,'models_cache.json'),constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat=await file.stat();
    if (!stat.isFile() || stat.size>4*1024*1024) return [];
    const cache=JSON.parse(await file.readFile('utf8'));
    const age=Date.now()-Date.parse(cache.fetched_at);
    if (!(age>=-60000 && age<=86400000) || !Array.isArray(cache.models)) return [];
    return cache.models.filter(m=>m?.visibility==='list' && !m.hidden && validCodeModel(m.slug))
      .slice(0,4096).map(m=>({
        value:m.slug,label:m.display_name,
        efforts:Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.map(r=>r?.effort).filter(v=>typeof v==='string' && /^[a-z]{1,20}$/.test(v)) : undefined
      }));
  } catch { return []; }
  finally { await file?.close().catch(()=>{}); }
}

export async function vendorModels({id,command,PATH,codexHome,signal=AbortSignal.timeout(12000)}) {
  signal.throwIfAborted();
  if (!['claude','codex'].includes(id)) throw Error('Unknown provider');
  const cwd=await mkdtemp(join(tmpdir(),'switchyard-models-'));
  const claude=id==='claude';
  try {
    const args=claude ? ['-p','--input-format','stream-json','--output-format','stream-json','--verbose',
      '--no-session-persistence','--safe-mode','--strict-mcp-config','--tools','','--settings','{"disableAllHooks":true}'] : ['app-server'];
    const env=vendorEnvironment(id,{PATH},[cwd]);
    const recent=claude ? [] : await codexChoices(codexHome ?? env.CODEX_HOME);
    return await new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const child=spawn(command,args,{cwd,env,windowsHide:true,stdio:['pipe','pipe','ignore']});
      const rows=new Map();
      let finished=false,buffer='',bytes=0,page=1;
      function finish(success=false) {
        if (finished) return;
        finished=true;
        signal.removeEventListener('abort',cancel);
        child.stdin.destroy();
        child.kill();
        const timer=setTimeout(()=>child.kill('SIGKILL'),1000);
        timer.unref();
        child.once('exit',()=>clearTimeout(timer));
        if (success && rows.size) resolve([...rows.values()]);
        else reject(Error('Model discovery unavailable'));
      }
      const cancel=()=>finish();
      signal.addEventListener('abort',cancel,{once:true});
      child.once('error',cancel).once('close',cancel);
      child.stdin.on('error',cancel);
      child.stdout.on('error',cancel);
      const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n');
      function add(value,label,high,resolved,efforts,isDefault=false) {
        if (!validCodeModel(value) || rows.size>=4096) return;
        const levels=Array.isArray(efforts) ? efforts : rows.get(value)?.efforts;
        rows.set(value,{value,...(isDefault?{isDefault:true}:{}),...(levels?{efforts:levels}:{}),label:typeof label==='string' && label.length<=100 && !/[\x00-\x1f]/.test(label)?label:value,high,resolved:validCodeModel(resolved)?resolved:undefined});
      }
      for(const m of recent) add(m.value,m.label,m.efforts?.includes('high'),undefined,m.efforts);
      function list(cursor) {
        if (++page>33) return cancel();
        send({id:page,method:'model/list',params:{cursor,includeHidden:false}});
      }
      function receive(msg) {
        if (claude) {
          if (msg.type!=='control_response' || msg.response?.request_id!=='models') return;
          for (const m of msg.response.response.models) add(m.value,m.displayName,undefined,m.resolvedModel,m.supportedEffortLevels,m.value==='default');
          return finish(true);
        }
        if (msg.id!==page) return;
        if (!msg.result) return cancel();
        if (page===1) { send({method:'initialized'}); return list(); }
        for (const m of msg.result.data) {
          if (m.hidden) { rows.delete(m.model||m.id); continue; }
          const levels=Array.isArray(m.supportedReasoningEfforts)
            ? m.supportedReasoningEfforts.map(e=>typeof e==='string'?e:e?.reasoningEffort) : undefined;
          add(m.model||m.id,m.displayName,levels?.includes('high'),undefined,levels,m.isDefault===true);
        }
        if (msg.result.nextCursor) return list(msg.result.nextCursor);
        finish(true);
      }
      child.stdout.setEncoding('utf8').on('data',chunk=>{
        if (finished) return;
        bytes+=Buffer.byteLength(chunk);
        if (bytes>4*1024*1024) return cancel();
        const lines=(buffer+chunk).split('\n');
        buffer=lines.pop();
        try { for (const line of lines) if (!finished && line.trim()) receive(JSON.parse(line)); }
        catch { cancel(); }
      });
      send(claude ? {type:'control_request',request_id:'models',request:{subtype:'initialize'}}
        : {id:1,method:'initialize',params:{clientInfo:{name:'switchyard',version:'1.0'}}});
    });
  } finally { await rm(cwd,{recursive:true,force:true}).catch(()=>{}); }
}

// Requested pins are full CLI names, not evidence of subscription access.
// An advertised alias follows updates. A selected version stays fixed.
const opusPins = ['5-6','5-5','5','4-8','4-6'].map(version=>'claude-opus-'+version);
export function versionChoices(provider,models,catalogue) {
  if (provider==='deepseek') {
    const names=new Map(catalogue.map(row=>[row.value,row.label]));
    const groups=new Map();
    for(const id of models){
      const label=names.get(id)||id;
      const family=id.replace(/^deepseek-/i,'').replace(/^v?\d+(?:\.\d+)*-/i,'').split('-')[0].toLowerCase();
      const group=groups.get(family)??[];
      group.push({id,version:label,current:false,listed:true});
      groups.set(family,group);
    }
    return Object.fromEntries([...groups.values()].map(rows=>[rows[0].id,rows]));
  }
  if (provider==='codex') return {}; // Each Codex model has its own searchable row.
  const entries=[];
  if (provider==='claude') {
    for (const {value:alias,resolved} of catalogue) {
      if (!/^[a-z]+$/.test(alias) || !models.includes(alias)) continue;
      const prefix='claude-'+alias+'-';
      const listed=new Set([resolved,...models].filter(id=>validCodeModel(id) &&
        id.startsWith(prefix) && /^\d/.test(id.slice(prefix.length))));
      const ids=new Set([...listed,...(alias==='opus'?opusPins:[])]);
      if (!ids.size) continue;
      entries.push([alias,[...ids].sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).map(id=>({
        id,version:id.slice(prefix.length).replace(/^(\d+)-(\d{1,2})(?=-|$)/,'$1.$2'),
        current:id===resolved,listed:listed.has(id)
      }))]);
    }
  } else {
    // Compare only IDs supplied by this provider. Keep variants such as
    // "mini" and "pro" separate even when their version numbers match.
    const groups=new Map();
    for (const id of models) {
      const match=/^(.+?[-:/ ])(\d+(?:\.\d+)*)(.*)$/.exec(id);
      if (!match) continue;
      const [,prefix,version,suffix]=match;
      const key=prefix+'#'+suffix;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push({id,version,listed:true,current:false});
    }
    for (const rows of groups.values()) {
      rows.sort((a,b)=>b.version.localeCompare(a.version,'en',{numeric:true}));
      for (const row of rows) entries.push([row.id,rows]);
    }
  }
  return Object.fromEntries(entries);
}
