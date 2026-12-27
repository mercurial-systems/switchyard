import test from 'node:test';
import assert from 'node:assert/strict';
process.env.SWITCHYARD_GITHUB_CLIENT_ID='fixture';
process.env.SWITCHYARD_CONNECTOR_REDIRECT='https://example.org/callback';
const {githubDevice}=await import('../electron/github-device.cjs');
const {default:approval}=await import('../electron/oauth-return.cjs');
import {catalogView} from '../core/connections.mjs';

test('GitHub approval uses device polling with backoff, no private access by default',async()=>{
  assert.deepEqual(catalogView().find(x=>x.id==='github').ways.map(x=>x.kind),['approve']);
  const replies=[{device_code:'fixture',user_code:'TEST-CODE'},{error:'authorization_pending'},{error:'slow_down'},{access_token:'fixture-result'}];
  const delays=[];
  const result=await githubDevice({signal:new AbortController().signal,show:code=>assert.equal(code,'TEST-CODE'),
    delay:ms=>delays.push(ms),fetch:async(url,{body})=>{
      assert.equal(new URL(url).origin,'https://github.com');
      if(url.endsWith('/device/code')) assert.equal(body.get('scope'),'public_repo');
      else assert.equal(body.get('device_code'),'fixture');
      return Response.json(replies.shift());
    }});
  assert.equal(result.oauth.access,'fixture-result');
  assert.deepEqual(delays,[5000,5000,10000]);
});
test('GitHub cancellation prevents polling',async()=>{
  const c=new AbortController();
  await assert.rejects(githubDevice({signal:c.signal,show:()=>c.abort(),
    fetch:async()=>Response.json({device_code:'fixture',user_code:'TEST-CODE'})}),{name:'AbortError'});
});
test('branded return only accepts a matching, single-use approval',async()=>{
  assert.equal(approval.redirect,'https://example.org/callback');
  const wait=approval.begin('test');
  const prefix='dev.verity.switchyard.community://oauth/callback?';
  for(const q of ['state=wrong&code=abc','state=test&code=abc&error=x','state=test&state=test&code=abc'])
    assert.equal(approval.accept(prefix+q),false);
  const url=prefix+'state=test&code=abc';
  assert.equal(approval.accept(url),true);
  assert.equal(await wait.code,'abc');
  assert.equal(approval.accept(url),false);
  const declined=approval.begin('test');
  approval.accept(prefix+'state=test&error=access_denied');
  await assert.rejects(declined.code,/declined/);
});
