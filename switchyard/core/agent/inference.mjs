// One Chat Completions request. Text is live. Tool calls are returned as a group
// only after the entire response (including its finish reason) has been checked.
import { setTimeout as delay } from 'node:timers/promises';
import { cleanBase } from '../models.mjs';

const MAX_BYTES = 4 * 1024 * 1024;
// Providers often repeat several hundred bytes of metadata per token.
// Keep the actual completion and individual events bounded independently.
const MAX_STREAM_BYTES = 64 * 1024 * 1024;
const MAX_ERROR_BYTES = 16 * 1024;
const MAX_CALLS = 32;
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

// Never surface a response body, parser context, URL or raw transport error.
// Any of those could include credentials or the contents of a source file.
class InferenceError extends Error {}
export class ContextOverflowError extends InferenceError {
  constructor() {
    super('The request exceeds the model context window');
    this.name = 'ContextOverflowError';
  }
}
export class ImageInputError extends InferenceError {
  constructor() {
    super('The model rejected image input');
    this.name = 'ImageInputError';
  }
}
function check(condition, message = 'Invalid model response') {
  if (!condition) throw new InferenceError(message);
}
function parse(text) {
  try { return JSON.parse(text); } catch { throw new InferenceError('Invalid JSON from the model'); }
}
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// Only an explicit input rejection can trigger a new request with less history.
// A payload limit, output limit, or an error alongside a choice is ambiguous.
function rejectedRequest(packet) {
  const error = packet?.error;
  if (!object(error) || (packet.choices != null && (!Array.isArray(packet.choices) || packet.choices.length))) return false;
  if (packet.usage?.completion_tokens || packet.delta || packet.tool_calls || packet.content) return false;
  const message = typeof error.message === 'string' ? error.message.slice(0, 1024).trim() : '';
  const code = error.code ?? error.type;
  if (['unsupported_image','invalid_image','invalid_image_format','image_too_large','image_input_not_supported'].includes(code) ||
      (/\b(?:images?|image_url|vision|multimodal)\b/i.test(message) &&
       /\b(?:unsupported|not supported|does not support|cannot process|only supported|not allowed|invalid content type)\b/i.test(message)))
    return new ImageInputError();
  if (error.param != null && !['messages', 'prompt', 'input'].includes(error.param)) return false;
  if (/^(?:the |your )?(?:max_(?:output_|completion_)?tokens|(?:output|completion) tokens?)\b/i.test(message)) return false;
  if (['context_length_exceeded', 'context_window_exceeded', 'prompt_too_long', 'input_too_long'].includes(code)) return new ContextOverflowError();
  if (code != null && !['invalid_request_error', 'BadRequestError', 'invalid_request', 400].includes(code)) return false;
  const overflow = /^(?:the )?(?:input|prompt) (?:is )?too long\b/i.test(message)
    || /^(?:this )?model's maximum context length is [\d,]+ tokens[.,] (?:however,? )?(?:you requested|your messages resulted in)\b/i.test(message)
    || /^(?:the )?(?:input|prompt) (?:token count|length|tokens)\b.{0,80}\bexceeds? (?:the )?(?:maximum |model's )?context (?:length|window)\b/i.test(message);
  return overflow && new ContextOverflowError();
}

function eventData(block) {
  const data = [];
  let error = false;
  for (const line of block.split(/\r\n?|\n/)) {
    if (!line || line.startsWith(':') || /^(id|retry):/.test(line)) continue;
    if (line.startsWith('event:')) {
      if (line.slice(6).trim() === 'error') error = true;
      continue;
    }
    check(line.startsWith('data:'), 'Malformed model stream event');
    data.push(line.slice(5).replace(/^ /, ''));
  }
  return { data: data.join('\n').trim(), error };
}

// Some local endpoints return a single JSON message even with stream=true.
// Frame on SSE event boundaries, independently of UTF-8 and HTTP chunk boundaries.
async function* packets(response, signal, limit = MAX_BYTES) {
  check(response.body, 'The model returned no data');
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, pending = '', json, done = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      done = chunk.done;
      size += chunk.value?.byteLength ?? 0;
      const wireLimit=limit===MAX_BYTES && json!==true ? MAX_STREAM_BYTES : limit;
      check(size <= wireLimit, 'Model response exceeded the size limit');
      try { pending += decoder.decode(chunk.value, { stream: !done }); }
      catch { throw new InferenceError('Invalid UTF-8 from the model'); }
      if (json === undefined && pending.trimStart()) json = pending.trimStart().startsWith('{');
      if (json!==false) check(size<=limit,'Model response exceeded the size limit');
      if (json) {
        if (done) { yield { packet: parse(pending), streaming: false }; return; }
        continue;
      }
      // Wait for a possible LF after a trailing CR, including across reads.
      if (!done && pending.endsWith('\r')) {
        check(Buffer.byteLength(pending)<=limit,'Model event exceeded the size limit');
        continue;
      }
      const events = pending.replace(/\r\n?/g, '\n').split('\n\n');
      pending = done ? '' : events.pop();
      check(Buffer.byteLength(pending)<=limit,'Model event exceeded the size limit');
      for (const block of events) {
        check(Buffer.byteLength(block)<=limit,'Model event exceeded the size limit');
        const { data, error } = eventData(block);
        if (error) {
          yield { packet: parse(data), streaming: true, streamError: true };
          return;
        }
        if (!data) continue;
        if (data === '[DONE]') return;
        yield { packet: parse(data), streaming: true };
      }
      check(!done, 'Model stream ended before [DONE]');
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!done) cancel();
    reader.releaseLock();
  }
}

async function rejectedInput(response, signal) {
  try {
    for await (const { packet } of packets(response, signal, MAX_ERROR_BYTES)) return rejectedRequest(packet);
  } catch {
    // A broken, oversized or non-JSON error body leaves the HTTP status intact.
    signal.throwIfAborted();
  }
  return false;
}

function addCall(calls, part, index) {
  check(object(part) && Number.isInteger(index) && index >= 0 && index < MAX_CALLS, 'Invalid tool call index');
  check(part.type == null || part.type === 'function', 'Unsupported tool call type');
  const call = calls[index] ??= { id: null, type: 'function', function: { name: '', arguments: '' } };
  if (part.id != null) {
    check(typeof part.id === 'string' && /^[\w.:-]{1,256}$/.test(part.id), 'Invalid tool call ID');
    check(!call.id || call.id === part.id, 'Tool call ID changed during streaming');
    call.id = part.id;
  }
  if (part.function == null) return;
  check(object(part.function));
  for (const field of ['name', 'arguments']) {
    const fragment = part.function[field];
    if (fragment == null) continue;
    check(typeof fragment === 'string', 'Invalid model tool call fragment');
    call.function[field] += fragment;
  }
}

async function collect(response, { signal, tools, onText, continuation, reportCutoff }, attempt) {
  let opaque='', payloadBytes=0;
  const message = { role: 'assistant', content: null };
  const usage = { input: 0, output: 0 };
  const calls = [];
  let finishReason = null;
  for await (const { packet, streaming, streamError } of packets(response, signal)) {
    if (!attempt.started && !finishReason && !usage.output) {
      const rejection = rejectedRequest(packet);
      if (rejection) throw rejection;
    }
    check(!streamError, 'The model reported a stream error');
    check(object(packet) && !packet.error && Array.isArray(packet.choices), 'Model failed to return a completion');
    if (packet.usage != null) {
      const { prompt_tokens: input = 0, completion_tokens: output = 0 } = packet.usage;
      check(object(packet.usage) && [input, output].every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid model token count');
      usage.input = input;
      usage.output = output;
      if(Number.isSafeInteger(packet.costNanoUsd)&&packet.costNanoUsd>=0)usage.costUsd=packet.costNanoUsd/1e9;
    }
    if (!packet.choices.length && packet.usage) continue;
    check(!finishReason && packet.choices.length === 1, 'Unexpected extra model choice');
    const choice = packet.choices[0];
    check(object(choice) && (choice.index == null || choice.index === 0));
    const part = streaming ? choice.delta : choice.message;
    check(object(part) && (part.role == null || part.role === 'assistant') && !part.function_call);
    if(streaming){
      for(const key of ['content','reasoning_content','tool_calls']){
        const value=part[key];
        if(value!=null)payloadBytes+=Buffer.byteLength(typeof value==='string'?value:JSON.stringify(value));
      }
      check(payloadBytes<=MAX_BYTES,'Model completion exceeded the size limit');
    }
    if(continuation && typeof part.reasoning_content==='string') opaque+=part.reasoning_content;
    if (part.tool_calls != null) {
      check(Array.isArray(part.tool_calls));
      if (part.tool_calls.length) attempt.started = true;
      part.tool_calls.forEach((call, i) => addCall(calls, call, streaming ? call?.index : i));
    }
    if (part.content != null) {
      check(typeof part.content === 'string', 'Unsupported model content');
      if (part.content) {
        attempt.started = true;
        message.content = (message.content ?? '') + part.content;
        await onText?.(part.content);
      }
    }
    if (choice.finish_reason != null) {
      if(choice.finish_reason==='length' && reportCutoff){
        finishReason='length';
        continue; // Consume the usage trailer. Never parse or run a truncated batch.
      }
      check(choice.finish_reason !== 'length', 'The model reached its output limit');
      check(choice.finish_reason === 'stop' || choice.finish_reason === 'tool_calls', 'Model did not finish normally');
      finishReason = choice.finish_reason;
    }
  }
  signal.throwIfAborted();
  if(finishReason==='length')return {finishReason,message,usage,discardedCalls:calls.length>0};
  check(finishReason && (finishReason === 'tool_calls') === Boolean(calls.length), 'Incomplete model response');
  if (calls.length) {
    const ids = new Set();
    for (const call of calls) {
      check(call?.id && !ids.has(call.id), 'Missing or duplicate tool call ID');
      ids.add(call.id);
      // Reject the entire batch before any call is handed to the executor.
      if(reportCutoff && call.function.name && !tools.some(t=>t.function.name===call.function.name))
        return {message,usage,finishReason:'unavailable_tool'};
      check(call.function.name && tools.some(t => t.function.name === call.function.name), 'Model requested an unavailable tool');
      check(object(parse(call.function.arguments)), 'Tool arguments must be an object');
    }
    message.tool_calls = calls;
    if(continuation && opaque) continuation.set(calls[0].id,opaque);
  } else check(message.content?.trim(), 'The model returned an empty response');
  return { message, usage, finishReason };
}

function retryDelay(response, retry) {
  const after = response?.headers.get('retry-after');
  if (!after) return 250 * 2 ** retry;
  const ms = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
  return Number.isFinite(ms) ? Math.max(ms, 0) : 250 * 2 ** retry;
}

async function complete(url, request, options) {
  const { signal, fetchImpl } = options;
  for (let retry = 0; ; retry++) {
    signal.throwIfAborted();
    let response;
    const attempt = { started: false };
    try {
      response = await fetchImpl(url, request);
      if (response.ok && !response.redirected) return await collect(response, options, attempt);
      if (!response.redirected && [400, 413, 415, 422].includes(response.status)) {
        const rejection = await rejectedInput(response, signal);
        if (rejection) throw rejection;
      } else void response.body?.cancel().catch(() => {});
    } catch (error) {
      if (attempt.started && (error instanceof ContextOverflowError || error instanceof ImageInputError))
        throw new InferenceError('Model output was interrupted');
      if (error instanceof InferenceError) throw error;
      if (attempt.started) throw new InferenceError('Model output was interrupted');
      response = null;
    }
    const wait = retryDelay(response, retry);
    if (!options.retryTransient || retry >= 2 || wait > 5000 || (response && (!TRANSIENT.has(response.status) || response.redirected))) {
      throw new InferenceError(response ? `Model request failed (HTTP ${response.status})` : 'Could not reach the model');
    }
    await delay(wait, undefined, { signal });
  }
}

/** One deadline includes the connection, streaming, any backoff and all attempts. */
import {dispatch} from './router.mjs';
export function infer(options){
  return dispatch(options.quotaPool,options.signal,()=>requestModel(options));
}
async function requestModel({
  baseUrl, model, apiKey, messages, tools = [], signal, onText, continuation, reasoningEffort,
  reportCutoff = false, timeoutMs = 120_000, maxOutputTokens = 4096, fetchImpl = fetch, retryTransient = true,
}) {
  signal?.throwIfAborted();
  const url = cleanBase(baseUrl) + '/chat/completions';
  check(typeof model === 'string' && model.trim() && Array.isArray(messages), 'Model and messages are required');
  check(Number.isSafeInteger(maxOutputTokens) && maxOutputTokens > 0, 'Invalid model token limit');
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2_147_483_647, 'Invalid model timeout');
  check(!apiKey || (typeof apiKey === 'string' && /^[\x21-\x7e]+$/.test(apiKey)), 'Invalid model credential');
  const controller = new AbortController();
  const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const deepseek=url==='https://api.deepseek.com/v1/chat/completions'||url==='https://api.deepseek.com/chat/completions';
  const minimax=url==='https://api.minimax.io/v1/chat/completions';
  if(!deepseek && !minimax && url!=='https://api.z.ai/api/paas/v4/chat/completions' && url!=='https://api.moonshot.ai/v1/chat/completions') continuation=undefined;
  if(continuation){
    const cache=continuation,scope=JSON.stringify([url,model]);
    if(!cache.has(scope))cache.set(scope,new Map());
    continuation=cache.get(scope);
  }
  if(continuation) messages=messages.map(m=>{
    const data=m.role==='assistant' && continuation.get(m.tool_calls?.[0]?.id);
    return data?{...m,reasoning_content:data}:m;
  });
  const thinking=minimax && /^MiniMax-M(4(-Highspeed)?|3\.1-Flash)$/.test(model) && reasoningEffort==='max'
    ? {reasoning_effort:'max'} : deepseek && continuation && ['low','high','max'].includes(reasoningEffort)
    ? {thinking:{type:'enabled'},reasoning_effort:reasoningEffort} : {};
  const request = {
    method: 'POST', redirect: 'manual', signal: stop,
    headers: { 'content-type': 'application/json', accept: 'text/event-stream, application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, messages, ...thinking, ...(tools.length ? { tools } : {}), stream: true, stream_options: { include_usage: true }, max_tokens: maxOutputTokens }),
  };
  const timer = setTimeout(() => controller.abort(new DOMException('Model request timed out', 'TimeoutError')), timeoutMs);
  // Keep the deadline effective even for transports or callbacks that ignore AbortSignal.
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(stop.reason);
    stop.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([cancelled, complete(url, request, { signal: stop, tools, onText, fetchImpl, retryTransient, continuation, reportCutoff })]);
  } finally {
    clearTimeout(timer);
    stop.removeEventListener('abort', abort);
  }
}
