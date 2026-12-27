import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {referenceTarget,research} from '../core/agent/product-research.mjs';

test('reference research follows product requests and honors privacy and offline instructions',()=>{
  assert.equal(referenceTarget('make me a platform like higgsfield. build me the app and the landing page as well.'),'higgsfield');
  assert.equal(referenceTarget('Build a Linear-style dashboard'),'Linear');
  assert.equal(referenceTarget('Design an app inspired by Google Maps'),'Google Maps');
  assert.equal(referenceTarget('Build a site like https://example.org/path?secret'),'https://example.org');
  for(const text of ['What is Higgsfield?', 'Continue','Build an app like Example offline','Build an app like Example without browsing','Create a site like https://127.0.0.1','Make it like this','Build based on my notes','Build an app like our internal product']) assert.equal(referenceTarget(text),undefined,text);
});

test('memory alone cannot become evidence, documentation is distinct from interaction',async()=>{
  for(const mode of ['memory','docs','browser']) {
    let dir;
    const notes=[];
    const brief=await research('Example',{signal:new AbortController().signal,onTool:e=>notes.push(e),run:async({cwd,onTool})=>{
      dir=cwd;
      if(mode!=='memory')onTool({status:'completed',name:'WebFetch'});
      if(mode==='browser'){
        onTool({status:'running',id:'a',name:'Bash',title:'Browser automation'});
        onTool({status:'completed',id:'a',name:'Bash'});
      }
      return {text:JSON.stringify({sources:[{url:'https://example.org/create?private',observed:'Editor'}],thesis:'Deliver clips',journey:'Prompt to video',proof:'Play output',interaction:'Clicked create',limits:'Login gate'})};
    }});
    assert.equal(existsSync(dir),false);
    assert.equal(brief.includes('Clicked create'),mode==='browser');
    assert.equal(brief.includes('Deliver clips'),mode!=='memory');
    assert.doesNotMatch(brief,/\?private/);
    assert.equal(notes.at(-1).status,mode==='memory'?'unavailable':'completed');
  }
});
