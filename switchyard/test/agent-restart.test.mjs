import test from 'node:test';
import assert from 'node:assert/strict';
import {providerStore,versionCache} from '../electron/provider-store.cjs';
import status from '../electron/agent-status.cjs';

test('locked and malformed vaults cannot overwrite another provider',()=>{
  for(const read of [()=>{throw Error('private');},()=>null,()=>[],()=>({foo:{}})]){
    const store=providerStore({read,write:()=>assert.fail('must not write')});
    assert.equal(store.inspect().locked,true);
    assert.throws(()=>store.set('two','fixture'),/Unlock/);
    assert.throws(()=>store.remove('one'),/Unlock/);
  }
  let values={one:'fixture'};
  const store=providerStore({read:()=>({...values}),write:v=>values=v});
  store.set('two','example');
  store.remove('two');
  assert.deepEqual(values,{one:'fixture'});
});
test('concurrent model renders share a version probe, rescan and expiry invalidate it',async()=>{
  let calls=0,now=0;
  const cache=versionCache(async()=>++calls,()=>now);
  assert.deepEqual(await Promise.all(Array.from({length:30},()=>cache.get('a'))),Array(30).fill(1));
  now=61000;
  assert.equal(await cache.get('a'),2);
  cache.clear();
  assert.equal(await cache.get('a'),3);
});
test('aborting restore releases every queued provider without launching more probes',async()=>{
  const controller=new AbortController();
  const sources=Object.fromEntries(['a','b','c','d'].map(id=>[id,{kind:'agent',enabled:true,id}]));
  let count=0;
  await status.restore({sources,async refreshModels(){count++;controller.abort();}},controller.signal,()=>assert.fail());
  assert.equal(count,1);
  for(const s of Object.values(sources))assert.equal(s.checkingConnection,false);
});
