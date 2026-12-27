import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, cleanSource, cleanBase, usable, validProvider } from '../core/models.mjs';
import { pickModel, modelWanted } from '../core/harness.mjs';

test('an API base is https, or plain http on the founder\'s own machine or network, and carries no sign-in', () => {
  assert.equal(cleanBase('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1');
  assert.equal(cleanBase('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.equal(cleanBase('http://gpu.local:8080/v1?x=1'), 'http://gpu.local:8080/v1');
  assert.throws(() => cleanBase('http://example.com/v1'), /https/);
  assert.throws(() => cleanBase('https://user:pw@example.com/v1'), /sign-in/);
});

test('a run on an added source takes that source\'s model: the one set for it, else the first it lists; never a Fable model', () => {
  const config = { providers: { local: { models: [{ id: 'qwen4', enabled: true }, { id: 'other', enabled: true }, { id: 'off', enabled: false }] }, grok: { models: [] } }, models: { qwen4: {} } };
  assert.deepEqual(pickModel(config, 'local', null), { providerId: 'local', modelId: 'qwen4', effort: 'medium', serviceTier: null });
  assert.equal(pickModel(config, 'local', 'other').modelId, 'other');
  assert.equal(pickModel(config, 'local', 'opus').modelId, 'qwen4');   // a roster's Claude alias means nothing here
  assert.throws(() => pickModel(config, 'grok', null), /has not listed any model/);
  assert.throws(() => pickModel(config, 'nope', null), /is not set up/);
  assert.throws(() => pickModel(config, 'local', 'fable-5'), /Fable/);
  assert.equal(modelWanted({ defaultModels: { local: 'other' } }, { id: 'a' }, 'local'), 'other');
});

test('community support is limited to the five local agents, including restored profiles',async()=>{
  const ids=['claude','codex','devin','gemini','grok'];
  assert.deepEqual(SOURCES.map(s=>s.id).sort(),ids);
  const {pins}=await import('../core/agent/bundled.mjs');
  assert.deepEqual(Object.keys(pins),['gemini']);
  const {catalogue}=await import('../core/agent/managed.mjs');
  for (const target of ['linux-x86_64','darwin-aarch64','windows-x86_64'])
    for (const row of catalogue(target)) assert.ok(ids.includes(row.id));
  for (const id of ['custom','local','deepseek','qwen','sy_allowance','claude','codex'])
    assert.throws(()=>cleanSource({id,command:'other'}));
  for(const id of ['devin','gemini','grok']){
    const agent=cleanSource({id,command:'other',args:['other']});
    assert.equal(agent.command,id);
    assert.deepEqual(usable([agent,{id,kind:'key'},{id:'custom',kind:'agent'}]),[agent]);
  }
});
