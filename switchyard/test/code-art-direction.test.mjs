import test from 'node:test';
import assert from 'node:assert/strict';
import {creativeIntent,compareStyles,sampleStyles,visualSignature} from '../core/agent/art-direction.mjs';
import {engineeringSkills} from '../core/agent/engineering-skills.mjs';
import {designSkills} from '../core/agent/design-skills.mjs';

test('visual reinvention removes template anchors while preserving explicit kits and scoped fixes',async()=>{
  for(const p of ['Redesign the landing page','Make a website','Reimagine our dashboard UI']){
    assert.equal(creativeIntent(p),true);
    assert.match(designSkills(p).join(' '),/three opposing first screens/);
    assert.doesNotMatch((await engineeringSkills('.',p)).instructions,/SilkWaves|Tangerine/);
  }
  for(const p of ['Fix only the website login','Redesign the database','Fix a typo in the landing page','Update the UI without a redesign'])
    assert.equal(creativeIntent(p),false);
  assert.match((await engineeringSkills('.','Build a website with Tangerine')).instructions,/Tangerine/);
});
test('visual evidence handles missing sources and never emits source values',async()=>{
  const before=visualSignature('/*color:#cad;*/h1{font:14px SECRET;color:#efa;gap:4px}');
  const after=await sampleStyles({text:async p=>{if(p==='a.css')return 'h1{font:14px SECRET;color:#efa;gap:4px}';throw Error('missing')}},['a.css','bad.css','private.txt']);
  const evidence=compareStyles(before,after);
  assert.doesNotMatch(evidence,/SECRET|efa/);
  assert.match(evidence,/type 1\/1/);
  assert.match(compareStyles(before,visualSignature('')),/unknown/);
});
