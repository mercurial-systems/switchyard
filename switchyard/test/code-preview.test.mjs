import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {captureSite,serveSite,stopSite,previewLink} from '../core/agent/site-preview.mjs';

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'site-'));
  t.after(()=>{stopSite(dir);return rm(dir,{recursive:true,force:true});});
  await writeFile(join(dir,'index.html'),'<script src="/main.js"></script>');
  return dir;
}
test('preview retains only frozen public assets and supports client routes',async t=>{
  const dir=await fixture(t);
  await assert.rejects(captureSite(dir),/Missing script/);
  await writeFile(join(dir,'main.js'),'ok');
  await symlink('main.js',join(dir,'alias.js'));
  const files=await captureSite(dir);
  await writeFile(join(dir,'main.js'),'changed');
  const url=await serveSite(dir,files);
  const js=await fetch(url+'main.js?v=2');
  assert.match(js.headers.get('content-type'),/javascript/);
  assert.equal(await js.text(),'ok');
  for(const path of ['alias.js','.env','api/jobs','missing.js'])
    assert.equal((await fetch(url+path,{headers:{Accept:'text/html'}})).status,404);
  assert.equal((await fetch(url+'studio/',{headers:{Accept:'text/html'}})).status,200);
  assert.equal((await fetch(url,{method:'POST'})).status,405);
  const next=await serveSite(dir,files);
  assert.notEqual(url,next);
  await assert.rejects(fetch(url));
});
test('static delivery excludes unrelated files and fails softly',async t=>{
  const dir=await fixture(t);
  const files=['index.html','main.js'];
  assert.equal(await previewLink(dir,null,{files}),'');
  await writeFile(join(dir,'main.js'),'ok');
  await writeFile(join(dir,'private.js'),'unrelated');
  const link=await previewLink(dir,null,{files});
  const url=link.match(/<([^>]+)>/)[1];
  assert.equal((await fetch(url+'private.js')).status,404);
  assert.equal(await previewLink(dir,AbortSignal.abort(),{files}),'');
});
