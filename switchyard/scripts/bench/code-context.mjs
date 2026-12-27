// Offline replay. Counts Switchyard-controlled text only, never provider billing.
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLoop } from '../../core/agent/loop.mjs';
import { runCode } from '../../core/agent/code.mjs';
import { workspaceTools } from '../../core/agent/tools.mjs';

function meter() {
  let total=0,peak=0,requests=0,previous='',changed=0;
  return {
    add(text) {
      const bytes=Buffer.byteLength(text);
      let i=0;
      while(i<text.length && text[i]===previous[i]) i++;
      changed+=Buffer.byteLength(text.slice(i));
      previous=text;
      total+=bytes;
      peak=Math.max(peak,bytes);
      requests++;
    },
    report:()=>({requests,bytes:total,estimatedInput:Math.ceil(total/3),peakBytes:peak,bytesAfterCommonPrefix:changed}),
  };
}

async function native(steps,width,revisit=false) {
  const input=meter();
  let index=0;
  const prompt='Trace a migration and verify each module. Keep the original filenames.';
  const result=await runLoop({codeSession:true,source:{kind:'key'},maxSteps:512,prompt,
    domain:{tools:workspaceTools({roots:{role:process.cwd()}}).tools,call:async(name,{path,query})=>
      (path??query)+'\n'+(name==='read_file'?'export const field = "source";\n':'PASS module regression checks\n').repeat(width)+'end '+(path??query)},
    inferFn:async({messages,tools})=>{
      input.add(JSON.stringify({tools,messages}));
      assert.ok(messages.some(m=>m.content===prompt));
      const message={role:'assistant',content:'Verified'};
      if (++index<steps) message.tool_calls=[{type:'function',id:String(index),function:{
        name:revisit||index%3?'read_file':'search',
        arguments:JSON.stringify(revisit ? {path:'module'+Math.ceil(index/3)+'.js'}
          : index%3 ? {path:'module'+index+'.js'} : {query:'module'+index+'.js'})}}];
      return {message,usage:{input:0,output:0}};
    }});
  assert.equal(result.steps,steps);
  return input.report();
}

async function external(web=false) {
  const cwd=await mkdtemp(join(tmpdir(),'sy-context-'));
  try {
    const file=join(cwd,'agent.cjs');
    await writeFile(file,`
      const fs=require('node:fs');
      const send=obj=>console.log(JSON.stringify({jsonrpc:'2.0',...obj}));
      require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
        const {id,method,params}=JSON.parse(line);
        if(method==='initialize') return send({id,result:{protocolVersion:1}});
        if(method==='session/new') return send({id,result:{sessionId:'work'}});
        if(method!=='session/prompt') return;
        const i=fs.existsSync('calls')?Number(fs.readFileSync('calls'))+1:1;
        fs.writeFileSync('calls',String(i));
        fs.writeFileSync('request'+i,params.prompt[0].text);
        fs.writeFileSync('module'+i+'.js','void 0;');
        const text='Pass '+i+' details. '+('Inspected migration fixtures and checked mappings. ').repeat(124)+' Remaining: check constraints.';
        send({method:'session/update',params:{sessionId:'work',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
        send({id,result:{stopReason:i<4?'max_tokens':'end_turn'}});
      });
    `);
    const prompt=web ? 'Build a CRM dashboard with forms, charts and accessible tables.' : 'Implement the migration and verify it.';
    await runCode({cwd,engine:{},source:{kind:'agent',command:process.execPath,args:[file]},
      access:'full_access',codeFullAccess:true,deepBuild:true,system:'Preserve unrelated work.',caps:{}},
      {prompt,controller:new AbortController()});
    const input=meter();
    assert.equal(await readFile(join(cwd,'calls'),'utf8'),'6');
    for (let i=1;i<=6;i++) {
      const request=await readFile(join(cwd,'request'+i),'utf8');
      assert.ok(request.includes(prompt));
      input.add(request);
    }
    return input.report();
  } finally { await rm(cwd,{recursive:true,force:true}); }
}
console.log(JSON.stringify({short:await native(4,3),medium:await native(40,45),
  long:await native(512,180),revisit:await native(40,120,true),acp:await external(),dashboard:await external(true)},null,2));
