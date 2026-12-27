import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import index from '../electron/session-index.cjs';
test('index falls back when the accelerator is absent',async()=>{
  assert.equal((await index.scan('.',Array(12),'/missing/index')).size,0);
});
test('native session summaries omit history and skip recovery candidates',{skip:!existsSync(index.binary)},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'sy-index-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const files=[], expected=new Map();
  for(let i=0;i<32;i++){
    const id=randomUUID(),name=id+'.json';
    const header={id,state:i===0?'running':'idle',projectId:'studio',providerId:'local',title:'Studio '+i};
    const data={...header,events:[{text:'x'.repeat(256000)}],history:[],pageEnds:i===1?[145]:[64],checkpoint:{},report:{},swarm:{},activity:[],continuityScope:'scope',previewOptOut:true,question:null};
    await writeFile(join(dir,name),JSON.stringify(data));
    files.push(name);if(i>1)expected.set(id,header);
  }
  await symlink(join(dir,files[3]),join(dir,randomUUID()+'.json'));
  assert.deepEqual(await index.scan(dir,files),expected);
});
