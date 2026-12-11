import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SOURCES, cleanSource, cleanBase, sourcesToml, sourcesEnv, usable, keyEnv, listModels, validProvider } from '../core/models.mjs';
import { pickModel, modelWanted } from '../core/harness.mjs';

test('the catalogue: unique ids, every source says whose plan it runs on', () => {
  assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length);
  for (const s of SOURCES) { assert.ok(validProvider(s.id)); assert.ok(s.plan.length > 10, s.id); if (s.kind === 'agent') assert.ok(s.command && s.signIn, s.id); if (s.kind === 'key') assert.ok(s.baseUrl.startsWith('http'), s.id); }
});

test('an API base is https, or plain http on the founder\'s own machine or network, and carries no sign-in', () => {
  assert.equal(cleanBase('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1');
  assert.equal(cleanBase('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.equal(cleanBase('http://gpu.local:8080/v1?x=1'), 'http://gpu.local:8080/v1');
  assert.throws(() => cleanBase('http://example.com/v1'), /https/);
  assert.throws(() => cleanBase('https://user:pw@example.com/v1'), /sign-in/);
});

test('turning a source on: catalogue entries keep their own address and program; the built-in two are refused', () => {
  assert.throws(() => cleanSource({ id: 'claude' }), /always on/);
  const d = cleanSource({ id: 'deepseek', baseUrl: 'https://evil.example/v1', models: 'deepseek-chat, deepseek-reasoner' });
  assert.equal(d.baseUrl, 'https://api.deepseek.com/v1'); assert.deepEqual(d.models, ['deepseek-chat', 'deepseek-reasoner']); assert.equal(d.reasoning, 'reasoning_content');
  assert.throws(() => cleanSource({ id: 'deepseek', models: [] }), /at least one model/);
  assert.throws(() => cleanSource({ id: 'deepseek', models: ['a"\nb'] }), /not a model name/);
  const g = cleanSource({ id: 'grok', path: '/opt/homebrew/bin/grok', args: ['--evil'] });
  assert.deepEqual([g.command, g.args], ['/opt/homebrew/bin/grok', ['agent', 'stdio']]);
  const l = cleanSource({ id: 'local', baseUrl: 'http://studio.local:8080/v1', models: ['qwen4'] });
  assert.equal(l.baseUrl, 'http://studio.local:8080/v1'); assert.equal(l.keyless, true);
  assert.throws(() => cleanSource({ id: 'bedrock', name: 'x', baseUrl: 'https://a.example/v1', models: ['m'] }), /id/);
  assert.equal(cleanSource({ id: 'my_api', name: 'Mine', baseUrl: 'https://a.example/v1', models: ['m'] }).kind, 'key');
  assert.equal(cleanSource({ id: 'my_agent', name: 'Mine', command: '/usr/local/bin/x', args: ['acp'] }).kind, 'agent');
});

test('the engine config: an agent program is an ACP harness, a key is an account whose key comes from the environment', () => {
  const list = [cleanSource({ id: 'grok', path: '/opt/homebrew/bin/grok' }), cleanSource({ id: 'opencode', path: '/x/opencode' }), cleanSource({ id: 'deepseek', models: ['deepseek-chat'] }), cleanSource({ id: 'local', models: ['qwen4'] })];
  const toml = sourcesToml(list);
  assert.match(toml, /\[harnesses\.grok\]\ntype = "acp"\nname = "Grok"\ncommand = "\/opt\/homebrew\/bin\/grok"\nargs = \["agent", "stdio"\]/);
  assert.match(toml, /\[harnesses\.opencode\]\ncommand = "\/x\/opencode"\n\n/);
  assert.match(toml, /\[providers\.deepseek\]\ntype = "openai_compatible"[\s\S]*api_key_env = "SWITCHYARD_MODEL_KEY_DEEPSEEK"\nmodels = \["deepseek-chat"\]\nreasoning_field = "reasoning_content"/);
  assert.ok(!toml.includes('sk-secret'));
  const env = sourcesEnv(list, { deepseek: 'sk-secret' });
  assert.deepEqual(env, { [keyEnv('deepseek')]: 'sk-secret', [keyEnv('local')]: 'none' });
  assert.deepEqual(usable(list, {}).map((s) => s.id), ['grok', 'opencode', 'local']);
});

test('find models asks the address in the OpenAI style', async () => {
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer good') { res.writeHead(401).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'm-large' }, { id: 'm-small' }] }));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    assert.deepEqual(await listModels({ fetch, baseUrl, key: 'good' }), ['m-large', 'm-small']);
    await assert.rejects(listModels({ fetch, baseUrl, key: 'bad' }), /not accepted/);
  } finally { server.close(); }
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
