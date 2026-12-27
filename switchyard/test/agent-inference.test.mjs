import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { infer, ContextOverflowError } from '../core/agent/inference.mjs';

const options = {
  baseUrl: 'http://127.0.0.1:1/v1',
  model: 'fixture',
  messages: [{ role: 'user', content: 'review the tests' }],
  tools: [{ type: 'function', function: { name: 'read', description: 'read a file', parameters: { type: 'object' } } }],
};
const usage = { prompt_tokens: 25, completion_tokens: 13 };
const call = (id, args = '{}', name = 'read') => ({ id, type: 'function', function: { name, arguments: args } });
const packet = (delta, finish_reason = null) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
const done = 'data: [DONE]\n\n';
const json = (message = { content: 'OK' }, finish_reason = 'stop') => Response.json({ choices: [{ message, finish_reason }], usage });
const stream = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });

test('real loopback request sends credentials only as an authorization header and streams live text', async t => {
  const requests = [];
  let release;
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ auth: req.headers.authorization, path: req.url, method: req.method, body: JSON.parse(body) });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    release = () => res.end(packet({ content: 'done.' }, 'stop') + 'data: ' + JSON.stringify({ usage, choices: [] }) + '\n\n' + done);
    res.write(': heartbeat\n\n' + packet({ role: 'assistant', content: 'Review ' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const chunks = [];
  const result = await infer({
    ...options, baseUrl: `http://127.0.0.1:${server.address().port}/v1/`, apiKey: 'private', timeoutMs: 3000,
    onText(text) { chunks.push(text); if (chunks.length === 1) release(); },
  });
  assert.deepEqual(requests, [{
    auth: 'Bearer private', path: '/v1/chat/completions', method: 'POST',
    body: { model: 'fixture', messages: options.messages, tools: options.tools, stream: true, stream_options: { include_usage: true }, max_tokens: 4096 },
  }]);
  assert.deepEqual(chunks, ['Review ', 'done.']);
  assert.deepEqual(result, { message: { role: 'assistant', content: 'Review done.' }, finishReason: 'stop', usage: { input: 25, output: 13 } });
});

test('interleaved calls, split UTF-8 and CRLF boundaries, multi-line data and trailing usage', async () => {
  const wire = (
    'id: 1\nevent: message\ndata: {"choices":\ndata: [{"delta":{"role":"assistant"}}]}\n\n' +
    packet({ tool_calls: [{ index: 0, ...call('one', '{"path":"', 're') }, { index: 1, ...call('two', '{"x":') }] }) +
    packet({ tool_calls: [{ index: 1, function: { arguments: '1}' } }, { index: 0, function: { name: 'ad', arguments: 'é🌻"}' } }] }) +
    packet({}, 'tool_calls') + 'data: ' + JSON.stringify({ choices: [], usage }) + '\n\n' + done
  ).replaceAll('\n', '\r\n');
  const bytes = Buffer.from(wire);
  let i = 0;
  const body = new ReadableStream({ pull(c) { if (i >= bytes.length) c.close(); else c.enqueue(bytes.subarray(i, ++i)); } });
  const result = await infer({ ...options, fetchImpl: () => stream(body) });
  assert.deepEqual(result.message, { role: 'assistant', content: null, tool_calls: [call('one', '{"path":"é🌻"}'), call('two', '{"x":1}')] });
  assert.deepEqual(result.usage, { input: 25, output: 13 });
  assert.equal(result.finishReason, 'tool_calls');
});

test('single JSON response and keyless local model with no tools', async () => {
  const chunks = [];
  let request;
  const result = await infer({ ...options, tools: [], onText: value => chunks.push(value), fetchImpl: (url, init) => {
    request = init;
    return json();
  } });
  assert.equal(request.headers.authorization, undefined);
  assert.equal('tools' in JSON.parse(request.body), false);
  assert.deepEqual(chunks, ['OK']);
  assert.equal(result.message.content, 'OK');
  const tool = await infer({ ...options, fetchImpl: () => json({ tool_calls: [call('read.1')] }, 'tool_calls') });
  assert.deepEqual(tool.message.tool_calls, [call('read.1')]);
});

test('refuses partial or ambiguous streams even when the tool arguments appear complete', async () => {
  const start = packet({ tool_calls: [{ index: 0, ...call('abc') }] });
  for (const suffix of [
    '', done, packet({}, 'tool_calls'), 'data: {invalid}\n\n' + done,
    packet({}, 'stop') + done, packet({}, 'length') + done, packet({}, 'content_filter') + done,
    packet({ tool_calls: [{ index: 0, id: 'new' }] }, 'tool_calls') + done,
    packet({ tool_calls: [{ index: 2, ...call('xyz') }] }, 'tool_calls') + done,
    packet({ tool_calls: [{ index: 32, ...call('xyz') }] }, 'tool_calls') + done,
    packet({}, 'tool_calls') + packet({ content: 'oops' }) + done,
    'event: error\ndata: {"error":{"message":"no"}}\n\n' + done,
  ]) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, fetchImpl: () => { attempts++; return stream(start + suffix); } }));
    assert.equal(attempts, 1, suffix);
  }
});

test('refuses malformed, unknown, empty, or duplicate tools as one atomic batch', async () => {
  for (const invalid of [call('same'), call(''), call('bad id'), call('x', '[]'), call('x', '{'), call('x', 'null'),
    call('x', '{}', 'shell'), { ...call('x'), type: 'other' }, call(null), null]) {
    await assert.rejects(infer({ ...options, fetchImpl: () => json({ tool_calls: [call('same'), invalid] }, 'tool_calls') }));
  }
  await assert.rejects(infer({ ...options, fetchImpl: () => json({ content: '' }) }), /empty response/);
  await assert.rejects(infer({ ...options, fetchImpl: () => json({ content: 'OK' }, null) }), /Incomplete/);
});

test('retries only transient errors before output and respects long retry-after values', async () => {
  let attempts = 0;
  const retry = seconds => new Response(null, { status: 429, headers: { 'retry-after': String(seconds) } });
  const result = await infer({ ...options, fetchImpl: () => (++attempts === 1 ? retry(0) : json()) });
  assert.equal(attempts, 2);
  assert.equal(result.message.content, 'OK');
  attempts = 0;
  await assert.rejects(infer({ ...options, fetchImpl: () => { attempts++; return retry(0); } }), /429/);
  assert.equal(attempts, 3);
  attempts = 0;
  await assert.rejects(infer({ ...options, fetchImpl: () => { attempts++; return retry(120); } }), /429/);
  assert.equal(attempts, 1);
});

test('a lost connection after text or a tool has started is never retried', async () => {
  for (const delta of [{ content: 'progress' }, { tool_calls: [{ index: 0, ...call('abc') }] }]) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, fetchImpl: () => {
      attempts++;
      let sent = false;
      return stream(new ReadableStream({ pull(c) {
        if (sent) return c.error(new Error('private upstream details'));
        c.enqueue(Buffer.from(packet(delta))); sent = true;
      } }));
    } }), /interrupted/);
    assert.equal(attempts, 1);
  }
});

test('input context rejection is typed, redacted and left for the harness to retry', async () => {
  const error = { code: 'context_length_exceeded', message: 'private-key https://example.test review the tests' };
  for (const response of [
    Response.json({ error }, { status: 400 }),
    Response.json({ error: { type: 'invalid_request_error', message: 'prompt is too long: 123 tokens > 100 maximum' } }, { status: 413 }),
    Response.json({ error: { message: "This model's maximum context length is 4096 tokens. However, you requested 5200 tokens." } }, { status: 422 }),
    Response.json({ error }),
    stream(packet({ role: 'assistant' }) + 'data: ' + JSON.stringify({ error }) + '\n\n'),
    stream('event: error\ndata: ' + JSON.stringify({ error }) + '\n\n'),
  ]) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, apiKey: 'private-key', fetchImpl: () => { attempts++; return response; } }), err => {
      assert.ok(err instanceof ContextOverflowError);
      assert.doesNotMatch(err.stack + JSON.stringify(err), /private-key|example\.test|review the tests|127\.0\.0\.1/);
      return true;
    });
    assert.equal(attempts, 1);
  }
});

test('ambiguous errors, output limits and errors after any tool or text are never context retries', async () => {
  const error = { code: 'context_length_exceeded' };
  const event = 'event: error\ndata: ' + JSON.stringify({ error }) + '\n\n';
  for (const response of [
    Response.json({ error }, { status: 401 }),
    Response.json({ error: { ...error, param: 'max_tokens' } }, { status: 400 }),
    Response.json({ error: { ...error, message: 'max_output_tokens is too large' } }, { status: 400 }),
    Response.json({ error: { message: 'max_tokens exceeds the model context window' } }, { status: 400 }),
    Response.json({ error: { message: 'Request too large' } }, { status: 413 }),
    Response.json({ error: { code: 'rate_limit_exceeded', message: 'prompt is too long' } }, { status: 400 }),
    Response.json({ error, choices: [{ message: { content: 'part' }, finish_reason: 'length' }] }),
    stream(packet({ content: 'started' }) + event),
    stream(packet({ tool_calls: [{ index: 0, id: 'a' }] }) + event),
    stream('data: ' + JSON.stringify({ choices: [], usage }) + '\n\n' + event),
    stream(packet({}, 'stop') + event),
    stream('event: error\ndata: [DONE]\n\n'),
  ]) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, fetchImpl: () => { attempts++; return response; } }), err => !(err instanceof ContextOverflowError));
    assert.equal(attempts, 1);
  }
  await assert.rejects(infer({ ...options, fetchImpl: () => json({ content: 'partial' }, 'length') }), /output limit/);
  await assert.rejects(infer({ ...options, fetchImpl: () => json(), onText() { throw new ContextOverflowError(); } }), /interrupted/);
});

test('HTTP error inspection is bounded and abortable, and a read failure preserves the status', async () => {
  let cancelled = false;
  const response = source => new Response(new ReadableStream({ ...source, cancel() { cancelled = true; } }), { status: 400 });
  const large = response({ start(c) { c.enqueue(Buffer.alloc(32 * 1024, 32)); } });
  await assert.rejects(infer({ ...options, timeoutMs: 500, fetchImpl: () => large }), /HTTP 400/);
  assert.ok(cancelled);
  const broken = response({ start(c) { c.error(new Error('private-key')); } });
  await assert.rejects(infer({ ...options, fetchImpl: () => broken }), /^Error: Model request failed \(HTTP 400\)$/);
  cancelled = false;
  const stalled = response({});
  await assert.rejects(infer({ ...options, timeoutMs: 30, fetchImpl: () => stalled }), { name: 'TimeoutError' });
  assert.ok(cancelled);
});

test('rejects untrusted addresses, redirects and credential-bearing upstream errors without echoing them', async () => {
  const apiKey = 'very-private-value';
  const safe = error => !String(error).includes(apiKey);
  for (const baseUrl of ['http://remote.example/', `https://name:${apiKey}@example.test/`, 'file:///tmp/']) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, apiKey, baseUrl, fetchImpl: () => { attempts++; return json(); } }), safe);
    assert.equal(attempts, 0);
  }
  for (const res of [Response.redirect('http://example.test', 307), new Response(apiKey, { status: 401 }),
    new Response('{"error":' + apiKey), stream('data: ' + JSON.stringify({ error: { message: apiKey } }) + '\n\n')]) {
    let attempts = 0, redirect;
    await assert.rejects(infer({ ...options, apiKey, fetchImpl: (_, init) => { attempts++; redirect = init.redirect; return res; } }), safe);
    assert.equal(attempts, 1);
    assert.equal(redirect, 'manual');
  }
});

test('cancel interrupts a stalled stream, even when the transport ignores its signal', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const response = stream(new ReadableStream({
    start(c) { c.enqueue(Buffer.from(packet({ content: 'part' }))); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(infer({ ...options, signal: controller.signal, fetchImpl: () => response, onText: () => controller.abort() }), { name: 'AbortError' });
  assert.ok(cancelled);
  let invoked = false;
  await assert.rejects(infer({ ...options, signal: controller.signal, fetchImpl: () => { invoked = true; } }), { name: 'AbortError' });
  assert.equal(invoked, false);
});

test('one deadline covers the connection and retry delay, oversized responses fail closed', async () => {
  for (const transport of [() => new Promise(() => {}), () => new Response(null, { status: 503 })]) {
    let attempts = 0;
    await assert.rejects(infer({ ...options, timeoutMs: 30, fetchImpl: () => { attempts++; return transport(); } }), { name: 'TimeoutError' });
    assert.equal(attempts, 1);
  }
  await assert.rejects(infer({ ...options, fetchImpl: () => new Response(Buffer.alloc(4 * 1024 * 1024 + 1)) }), /size limit/);
});

test('DeepSeek sends only supported effort and keeps tool continuation out of display history',async()=>{
  const sent=[],continuation=new Map();
  const fetchImpl=async(url,req)=>{
    sent.push(JSON.parse(req.body));
    return Response.json({choices:[{message:sent.length===1
      ? {role:'assistant',content:null,reasoning_content:'opaque',tool_calls:[call('one')]}
      : {role:'assistant',content:'done'},finish_reason:sent.length===1?'tool_calls':'stop'}],usage});
  };
  const args={...options,model:'deepseek-v4-pro',baseUrl:'https://api.deepseek.com/v1',fetchImpl,continuation,reasoningEffort:'max'};
  const {message}=await infer(args);
  assert.equal(sent[0].reasoning_effort,'max');
  assert.equal(message.reasoning_content,undefined);
  await infer({...args,reasoningEffort:undefined,messages:[message]});
  assert.equal(sent[1].messages[0].reasoning_content,'opaque');
  assert.equal(sent[1].reasoning_effort,undefined);
  await infer({...args,baseUrl:options.baseUrl,messages:[message]});
  assert.equal(sent[2].messages[0].reasoning_content,undefined);
  assert.equal(sent[2].reasoning_effort,undefined);
});

test('provider tool context is scoped to one endpoint and model, without DeepSeek flags on GLM or MiniMax',async()=>{
  const sent=[],continuation=new Map();
  const fetchImpl=async(url,req)=>{
    sent.push(JSON.parse(req.body));
    return Response.json({choices:[{message:{role:'assistant',content:null,reasoning_content:url,tool_calls:[call('same')]},finish_reason:'tool_calls'}],usage});
  };
  const args={...options,model:'MiniMax-M4',baseUrl:'https://api.minimax.io/v1',fetchImpl,continuation,reasoningEffort:'max'};
  const {message}=await infer(args);
  await infer({...args,messages:[message]});
  await infer({...args,model:'MiniMax-M3',messages:[message]});
  await infer({...args,model:'glm-5.4',baseUrl:'https://api.z.ai/api/paas/v4',messages:[message]});
  assert.equal(sent[0].reasoning_effort,'max');
  assert.equal(sent[1].messages[0].reasoning_content,args.baseUrl+'/chat/completions');
  for(const body of sent.slice(2)){
    assert.equal(body.reasoning_effort,undefined);
    assert.equal(body.messages[0].reasoning_content,undefined);
  }
  assert.ok(sent.every(body=>!body.thinking));
});

test('DeepSeek Code meters a truncated batch and only executes a subsequent complete call',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  const requests=[],effects=[],notes=[];
  const responses=[
    stream(packet({tool_calls:[{index:0,...call('skipped')},{index:1,...call('broken','{"unfinished":')}]},'length')+
      'data: '+JSON.stringify({choices:[],usage})+'\n\n'+done),
    json({tool_calls:[call('valid')]},'tool_calls'),json({content:'Verified'})
  ];
  const result=await runLoop({
    source:{id:'deepseek',kind:'key',baseUrl:options.baseUrl,codeCatalogue:[{value:'fixture',contextWindow:200000,outputLimit:21000}]},
    codeSession:true,model:'fixture',access:'full_access',prompt:'implement',signal:new AbortController().signal,
    domain:{tools:options.tools,call:async name=>{effects.push(name);return 'OK';}},
    onCutoff:n=>notes.push(n),inferFn:args=>infer({...args,fetchImpl:async(url,opts)=>{requests.push(JSON.parse(opts.body));return responses.shift();}})
  });
  assert.equal(requests[0].max_tokens,21000);
  assert.deepEqual(notes,[{attempt:1,discardedCalls:true}]);
  assert.deepEqual(effects,['read']);
  assert.doesNotMatch(JSON.stringify(requests[1]),/unfinished":|skipped|broken/);
  assert.equal(result.usage.output,39);
  assert.equal(result.text,'Verified');
});

test('DeepSeek Code bounds output continuation and respects cancellation and budget',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  const controller=new AbortController();
  let calls=0;
  const base={codeSession:true,model:'fixture',access:'full_access',prompt:'work',signal:controller.signal,
    source:{id:'deepseek',kind:'key',baseUrl:options.baseUrl},domain:{tools:[]},
    inferFn:args=>infer({...args,fetchImpl:async()=>{calls++;return json({content:null},'length');}})};
  await assert.rejects(runLoop({...base,access:'read_only'}),/output limit/);
  assert.equal(calls,1);
  await assert.rejects(runLoop(base),/output limit/);
  assert.equal(calls,4);
  await assert.rejects(runLoop({...base,maxTokens:30}),/budget/);
  assert.equal(calls,4); // The prompt alone exceeds the budget.
  await assert.rejects(runLoop({...base,maxTokens:2000,inferFn:async req=>{
    calls++;
    assert.ok(req.maxOutputTokens<2000);
    return {message:{role:'assistant',content:null},usage:{input:300,output:1700},finishReason:'length'};
  }}),/budget/);
  assert.equal(calls,5);
  await assert.rejects(runLoop({...base,onCutoff:()=>controller.abort()}),/abort/i);
  assert.equal(calls,6);
});

test('DeepSeek continues visible text and preserves prior completed actions',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  const responses=[json({tool_calls:[call('once')]},'tool_calls'),json({content:'Part one. '},'length'),json({content:'Part two.'})];
  let actions=0,output='';
  const result=await runLoop({codeSession:true,model:'fixture',access:'full_access',prompt:'work',signal:new AbortController().signal,
    source:{id:'deepseek',kind:'key',baseUrl:options.baseUrl},domain:{tools:options.tools,call:async()=>{actions++;return 'ok';}},
    onText:text=>{output+=text;},inferFn:args=>infer({...args,fetchImpl:async()=>responses.shift()})});
  assert.equal(actions,1);
  assert.equal(result.text,'Part one. Part two.');
  assert.equal(output,result.text);
});

test('DeepSeek Mega Cook replaces truncated read-only reports without stitching broken JSON or replaying tools',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  for(const swarmRole of ['planner','lead','reviewer']){
    const sent=[],events=[];
    const plan='{"brief":"contract","tasks":[{"id":"a"}]}';
    const replies=[json({content:null},'length'),json({content:'{"broken":'},'length'),json({content:plan})];
    const result=await runLoop({
      source:{id:'deepseek',kind:'key',baseUrl:options.baseUrl},model:'fixture',
      codeSession:true,access:'read_only',swarmRole,signal:new AbortController().signal,
      prompt:'Return a complete JSON report.',domain:{tools:options.tools,call:assert.fail},
      onCutoff:event=>events.push(event.attempt),
      inferFn:args=>infer({...args,fetchImpl:async(url,opts)=>{sent.push(JSON.parse(opts.body));return replies.shift();}})
    });
    assert.deepEqual(events,[1,2]);
    assert.equal(result.usage.output,39);
    assert.equal(result.text,plan);
    assert.match(sent[2].messages.at(-1).content,/from the beginning/);
    assert.doesNotMatch(JSON.stringify(sent[2]),/broken/);
    assert.deepEqual(sent[2].tools,options.tools);
  }
});

test('All API planners recover compact reports, including routes without thinking controls',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  for(const id of ['zai','minimax','moonshot','custom']){
    let attempts=0;
    const result=await runLoop({source:{kind:'key',id},codeSession:true,access:'read_only',swarmRole:'planner',
      model:'fixture',prompt:'Plan',domain:{tools:[]},inferFn:async request=>{
        assert.equal(request.reportCutoff,true);
        return {message:{role:'assistant',content:++attempts===1?'broken':'complete'},usage:{input:2,output:3},finishReason:attempts===1?'length':'stop'};
      }});
    assert.equal(result.text,'complete');
    assert.equal(result.usage.output,6);
  }
});

test('Large SSE envelopes do not consume the completion budget or lose usage',async()=>{
  const frame='data: '+JSON.stringify({metadata:'m'.repeat(512),choices:[{index:0,delta:{reasoning_content:'x'},finish_reason:null}]})+'\n\n';
  const wire=frame.repeat(8192)+packet({content:'complete'},'stop')+'data: '+JSON.stringify({choices:[],usage})+'\n\n'+done;
  assert.ok(Buffer.byteLength(wire)>4*1024*1024);
  const result=await infer({...options,continuation:new Map(),fetchImpl:()=>stream(wire)});
  assert.equal(result.message.content,'complete');
  assert.equal(result.usage.output,13);
});
test('SSE retains payload limits across frames, including private deltas and tool arguments',async()=>{
  const fragment='a'.repeat(1024*1024);
  for(const delta of [{content:fragment},{reasoning_content:fragment},{tool_calls:[{index:0,function:{arguments:fragment}}]}]){
    await assert.rejects(infer({...options,fetchImpl:()=>stream(packet(delta).repeat(5)+done)}),/size limit/);
  }
});

test('API workers reject a mixed invalid batch atomically and meter the corrected request',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  let attempts=0;
  const result=await runLoop({source:{id:'deepseek',kind:'key',baseUrl:options.baseUrl},model:'fixture',
    codeSession:true,access:'full_access',swarmRole:'repair',prompt:'Repair',
    domain:{tools:options.tools,call:assert.fail},inferFn:args=>infer({...args,fetchImpl:async(url,opts)=>{
      if(++attempts===1)return json({tool_calls:[call('allowed'),call('bad','{}','other')]},'tool_calls');
      assert.match(JSON.parse(opts.body).messages.at(-1).content,/None of that batch ran.*read/);
      return json();
    }})});
  assert.equal(result.text,'OK');
  assert.equal(result.usage.output,26);
});

test('read-only reviewer reserves a tool-free verdict and can withhold approval',async()=>{
  const {runLoop}=await import('../core/agent/loop.mjs');
  let attempts=0;
  const result=await runLoop({source:{kind:'key'},codeSession:true,access:'read_only',swarmRole:'reviewer',maxSteps:32,
    prompt:'Inspect',domain:{tools:options.tools,call:async()=> 'data'},inferFn:async request=>{
      const message={role:'assistant'};
      if(++attempts<=29)message.tool_calls=[call(String(attempts),JSON.stringify({path:'file'+attempts}))];
      else {
        assert.deepEqual(request.tools,[]);
        assert.match(request.messages.at(-1).content,/withhold approval/);
        message.content='{"pass":false,"blockers":["missing evidence"]}';
      }
      return {message,usage:{input:20,output:5}};
    }});
  assert.equal(JSON.parse(result.text).pass,false);
  assert.equal(attempts,30);
});
