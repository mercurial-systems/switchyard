import test from 'node:test';
import assert from 'node:assert/strict';
import {routingPolicy} from '../core/agent/router.mjs';
import {install,catalogue} from '../core/agent/managed.mjs';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('routing respects scope, explicit model, shared capacity and cooldown',()=>{
 const {choose,record}=routingPolicy();
 const base={kind:'builtin',enabled:true,codeCatalogue:[{value:'mini'},{value:'opus'}]};
 const opts={sources:{a:{...base,id:'a',quotaPool:'share'},b:{...base,id:'b',quotaPool:'share'},c:{...base,id:'c',local:true}},
 selected:'a',model:'opus',mode:'fast',now:200};
 const fast=choose(opts);
 assert.equal(fast.model,'mini');
 assert.equal(choose({...opts,mode:'manual'}).model,'opus');
 assert.equal(choose({...opts,mode:'maximum'}).model,'opus');
 for(const rule of [{region:'EU'},{localOnly:true},{budget:0}])assert.throws(()=>choose({...opts,...rule}));
 record(fast,{ok:false,limited:true,retryAfter:5000,now:200});
 assert.throws(()=>choose({...opts,grants:['b']}));
 assert.equal(choose({...opts,grants:['b','c']}).providerId,'c');
 assert.equal(choose({...opts,now:5300}).providerId,'a');
});
test('corrupt or cancelled releases never activate',async t=>{
 const root=await mkdtemp(join(tmpdir(),'sy-integ-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await assert.rejects(install(root,'arbitrary'),/No reviewed/);
 const id=catalogue()[0]?.id;
 if(!id)return;
 await assert.rejects(install(root,id,{transport:async()=>new Response('broken')}),/integrity/);
 await assert.rejects(install(root,id,{signal:AbortSignal.abort()}),/abort/i);
 assert.deepEqual(await readdir(join(root,id)),[]);
});

test('shared account backpressure cancels waiters without leaking slots',async()=>{
 const {dispatch}=await import('../core/agent/router.mjs');
 let release;
 const stall=new Promise(r=>{release=r;});
 const ctrl=new AbortController();
 const active=Array.from({length:8},()=>dispatch('shared',ctrl.signal,()=>stall));
 const stop=new AbortController();
 const ninth=dispatch('shared',stop.signal,()=>assert.fail('cancelled queued call ran'));
 stop.abort();
 await assert.rejects(ninth,/abort/i);release();
 await Promise.all(active);
 assert.equal(await dispatch('shared',ctrl.signal,()=>1),1);
});

test('reviewed downloads bind every target to one versioned archive and member',()=>{
 for(const os of ['linux','darwin'])for(const arch of ['aarch64','x86_64']){
   const releases=catalogue(os+'-'+arch);
   for(const id of ['devin','claude','codex','grok'])assert.ok(releases.some(a=>a.id===id));
   assert.equal(new Set(releases.map(a=>a.id)).size,releases.length);
   for(const {id,version,artifact:a} of releases){
     assert.equal(new URL(a.archive).protocol,'https:');
     assert.ok(version);
     if(id==='devin')assert.equal(new URL(a.archive).origin,'https://static.devin.ai');
     assert.match(a.sha256,/^[a-f0-9]{64}$/);
     assert.match(a.binaryHash,/^[a-f0-9]{64}$/);
     assert.ok(a.member&&!a.member.includes('..')&&!a.member.startsWith('/'));
   }
 }
 assert.deepEqual(catalogue('unknown'),[]);
});

test('bundled launch rejects altered dependencies and symlink substitution',async t=>{
 const {treeDigest,includedSource}=await import('../core/agent/bundled.mjs');
 const {writeFile,symlink,unlink,mkdir}=await import('node:fs/promises');
 const root=await mkdtemp(join(tmpdir(),'sy-bundle-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const folder=join(root,'gemini');
 await mkdir(folder);
 const dep=join(folder,'dependency.js');
 await writeFile(dep,'original');
 const before=await treeDigest(folder);
 await writeFile(dep,'modified');
 assert.notEqual(await treeDigest(folder),before);
 await assert.rejects(includedSource('gemini',root),/integrity/);
 await assert.rejects(includedSource('../other',root),/Unknown/);
 await unlink(dep);
 if(process.platform!=='win32'){
   await symlink(root,dep);
   await assert.rejects(treeDigest(folder),/Unexpected/);
 }
});
