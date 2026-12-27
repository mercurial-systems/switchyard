import {isCodeBridge} from './code-connections.mjs';
// ACP v1 client for explicitly installed and trusted agents. The subprocess owns
// its tools and OS privileges. ACP approvals only govern operations it asks about.
import { spawn, execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, delimiter, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const MAX_FRAME = 4 * 1024 * 1024;
const MAX_STREAM = 32 * 1024 * 1024;
const CANCEL = { outcome: { outcome: 'cancelled' } };
const abort = () => new DOMException('External agent cancelled', 'AbortError');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/.test(value);
const check = (valid, message = 'Invalid ACP response') => { if (!valid) throw new Error(message); };

// Deliberately exclude provider credentials, execution hooks and the app's RPC state.
// Agents use their own installed login. Never resolve the command from a project.
const KEEP = /^(HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z_]+|TZ|TERM|TMPDIR|TMP|TEMP|USERPROFILE|SYSTEMROOT|WINDIR|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|COMSPEC|PATHEXT|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS)$/i;
function environment(env, cwd) {
  const safe = Object.fromEntries(Object.entries(env).filter(([k,v]) => KEEP.test(k) && typeof v === 'string'));
  safe.PATH = (env.PATH ?? env.Path ?? '').split(delimiter).filter(p => isAbsolute(p) && resolve(p) !== cwd).join(delimiter);
  return safe;
}

function servers(bridge, capabilities, onTool) {
  if (!bridge) return [];
  if (capabilities?.mcpCapabilities?.http !== true) {
    onTool?.({ id: 'switchyard-mcp', kind: 'other', status: 'unavailable', title: 'Company tools unavailable. Agent does not support HTTP MCP.' });
    return [];
  }
  const { url, token } = bridge;
  check(typeof url === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[-a-zA-Z0-9_.\/]+$/.test(url) &&
    URL.canParse(url) && typeof token === 'string' && /^[-a-zA-Z0-9._~+/]+=*$/.test(token), 'Invalid local company tool bridge');
  return [{ type: 'http', name: 'switchyard', url, headers: [{ name: 'Authorization', value: 'Bearer ' + token }] }];
}

function selector(session) {
  const config = session.configOptions?.find(c => c.type === 'select' && (c.category === 'model' || c.id === 'model'));
  const ids = config ? config.options.flatMap(o => o.options ?? [o]).map(o => o.value)
    : (session.models?.availableModels ?? []).map(m => m.modelId);
  check(ids.length <= 4096 && ids.every(identifier), 'Invalid ACP model list');
  return { ids: [...new Set(ids)], config, current: config?.currentValue ?? session.models?.currentModelId };
}

async function selectModel(request, session, model) {
  if (!model) return session;
  const { ids, config, current } = selector(session);
  check(ids.includes(model), 'The requested model is not offered by this agent');
  if (current === model) return session;
  const { sessionId } = session;
  if (config) {
    const next = await request('session/set_config_option', { sessionId, configId: config.id, value: model });
    const updated = next.configOptions?.find(c => c.id === config.id);
    check(updated?.currentValue === model, 'The agent did not confirm the requested model');
    return next;
  }
  // Legacy agents explicitly advertise session/set_model via the models object.
  return request('session/set_model', { sessionId, modelId: model });
}

// A model switch can remove or replace the effort selector. Only use the
// configuration for the selected model, never a stale list or a display name.
// The category is authoritative. Agents that omit it use one of a few known IDs.
const EFFORT_IDS = ['reasoning_effort','thinking_level','thought_level','effort'];
function effortSelector({ configOptions }) {
  if (!Array.isArray(configOptions)) return;
  const matches = configOptions.filter(c => EFFORT_IDS.includes(c?.category) || (c?.category == null && EFFORT_IDS.includes(c?.id)));
  const [option] = matches;
  if (matches.length === 1 && option.type === 'select' && identifier(option.id) && Array.isArray(option.options)) return option;
}
const effortLevels = session => [...new Set((effortSelector(session)?.options ?? [])
  .flatMap(o => Array.isArray(o?.options) ? o.options : [o]).map(o => o?.value).filter(v => identifier(v) && v.length <= 64))].slice(0,32);

// A thinking level is a preference, never a reason to lose the task. Without
// it the agent keeps its default and the user is told.
async function selectReasoning(request, sessionId, selected, reasoningEffort, onTool) {
  const keepDefault = () => onTool?.({ id:'acp-thinking', kind:'other', status:'unavailable', notice:true,
    title:'This model doesn’t offer '+reasoningEffort+' thinking. Using its default.' });
  if (!effortLevels(selected).includes(reasoningEffort)) return keepDefault();
  const config = effortSelector(selected);
  if (config.currentValue === reasoningEffort) return;
  const next = await request('session/set_config_option', { sessionId, configId: config.id, value: reasoningEffort }, true);
  if (!next || !Array.isArray(next.configOptions)) return keepDefault();
  const model = selected.configOptions.find(c => c?.type === 'select' && (c.category === 'model' || c.id === 'model'));
  const updated = model && next.configOptions.find(c => c?.id === model.id);
  check(!updated || updated.currentValue === model.currentValue, 'The ACP agent changed models while setting '+reasoningEffort+' reasoning effort.');
  if (effortSelector(next)?.currentValue !== reasoningEffort) keepDefault();
}

// Sort provider failures into known kinds. Never relay their text, which can
// contain keys, links or account details. Some agents stream the reason as a
// reply and then reject with a generic message.
function rejected(method, error, streamed) {
  const reason = String(error.message ?? '') + (method === 'session/prompt' ? '\n' + streamed.slice(-2000) : '');
  const failed = (message, code) => Object.assign(new Error(message), { code });
  // Entitlement errors sometimes carry ACP's generic authentication code.
  if (/\b(?:subscription|premium|paid plan|pro plan|paid tier|membership) (?:is )?required\b|requires? (?:an? )?(?:active |paid |premium |pro )*(?:subscription|membership|paid plan)|upgrade (?:your |to (?:a )?)?(?:plan|pro|premium|paid tier)|not included in (?:your |this )?plan|no active subscription/i.test(reason))
    return failed('Your provider requires a subscription or plan upgrade for this request.', 'AGENT_PLAN');
  if (/\b402\b|payment required|credits? (?:required|to continue)|(?:add|buy|purchase|no|insufficient|out of|not enough) (?:more )?(?:credits?|balance|funds)/i.test(reason))
    return failed('This account has no credits for the selected model. Add credits with the provider or choose a free model.', 'AGENT_CREDITS');
  if (/rate.?limit|\b429\b|quota|usage[ _]limit|allowance (?:reached|exhausted)/i.test(reason))
    return failed('The agent’s provider reached its rate limit or usage allowance. Try again later or choose another model.', 'AGENT_LIMIT');
  if (/not eligible|account (?:is )?restricted|organization policy|not available in your (region|country)|access blocked by/i.test(reason))
    return failed('Check account eligibility, region or organization permissions with the provider.', 'AGENT_ACCESS');
  if (error.code === -32000 || /authenticat|auth_failed|unauthori[sz]ed|sign[ -]?in|log[ -]?in|api[ _-]?key|auth(?:entication|orization)? (?:token|credentials)/i.test(reason))
    return failed('Sign in using the external agent first', 'AGENT_SIGN_IN');
  if (/model.{0,80}(?:not found|not available|unavailable|not supported|does not exist|no access)/i.test(reason))
    return failed('The agent’s provider doesn’t offer this model to your account. Choose another model.', 'AGENT_MODEL');
  return new Error('The agent rejected ' + method);
}

// Expose only one-time choices, with our labels. Never infer approval from an
// unanswered question, a tool name, a missing mode or an agent-supplied default.
async function permission(params, access, ask, title, confirmedCode) {
  const options = params.options;
  if (!Array.isArray(options) || options.length > 32 || !options.every(o => identifier(o?.optionId)) ||
      new Set(options.map(o => o.optionId)).size !== options.length) return CANCEL;
  const reject = options.find(o => o.kind === 'reject_once');
  const allow = options.find(o => o.kind === 'allow_once');
  const selected = o => ({ outcome: { outcome: 'selected', optionId: o.optionId } });
  const deny = reject ? selected(reject) : CANCEL;
  if (!['workspace_write', 'full_access'].includes(access) || !ask || !allow || !title) return deny;
  // A native Code grant permits one-time decisions only. Never grant a
  // persistent permission that would follow the user into other sessions.
  if (confirmedCode && access === 'full_access') return selected(allow);
  const choices = [{ id: allow.optionId, label: 'Allow once' }];
  if (reject) choices.push({ id: reject.optionId, label: 'Deny once' });
  const decision = await ask({ title, options: choices });
  return decision === allow.optionId ? selected(allow) : deny;
}

async function stop(child, exited) {
  child.stdin.end();
  if (!child.pid) return;
  // Let the child consume session/cancel and flush before escalating.
  if (child.exitCode == null && child.signalCode == null) await Promise.race([exited, delay(200, null, { ref: false })]);
  if (process.platform === 'win32') {
    if (child.exitCode == null && child.signalCode == null) {
      const kill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      await new Promise(done => execFile(kill, ['/pid', String(child.pid), '/t', '/f'], { timeout: 2000, windowsHide: true }, done));
      child.kill();
    }
  } else {
    // A tool may still be in the process group after the agent itself exits.
    try { process.kill(-child.pid, 'SIGTERM'); } catch { return; }
    await Promise.race([exited, delay(300, null, { ref: false })]);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  }
  await Promise.race([exited, delay(500, null, { ref: false })]);
}

async function execute({ id, binaryHash, command, args = [], cwd, signal, env = process.env, onText, onTool, ask, access, codeFullAccess, switchyardMcp, model, reasoningEffort, prompt, attachedImages, reviewImages, shareImages, codeSession, allowCutoff, swarmRole, requireEffort=false }, discovery) {
  if (signal?.aborted) throw abort();
  check(typeof command === 'string' && isAbsolute(command) && typeof cwd === 'string' && isAbsolute(cwd),
    'ACP requires an installed executable and an absolute working directory');
  check(Array.isArray(args) && args.every(a => typeof a === 'string' && !/[\0\r\n]/.test(a)), 'Invalid ACP arguments');
  check(discovery || (typeof prompt === 'string' && prompt.trim()), 'An ACP prompt is required');
  check(discovery || reasoningEffort == null || (identifier(reasoningEffort) && reasoningEffort.length <= 64), 'Unsupported ACP reasoning effort.');
  const childEnv=environment(env,resolve(cwd));
  if(binaryHash?.startsWith('included:')){
    const {includedSource}=await import('./bundled.mjs');
    const pinned=await includedSource(binaryHash.slice(9));
    signal?.throwIfAborted();
    command=process.execPath;
    args=[pinned.command,...pinned.args];
    childEnv.ELECTRON_RUN_AS_NODE='1';
    childEnv.NO_UPDATE_NOTIFIER='1';
  }else if(binaryHash) {
    const {verify,agentResources}=await import('./managed.mjs');
    await verify(command,binaryHash);
    await agentResources(command,binaryHash,childEnv);
    signal?.throwIfAborted();
  }
  // Devin can start an empty ACP session even when its account is signed out.
  if(discovery?.details && id==='devin'){
    await new Promise((ok,fail)=>execFile(command,['auth','status'],{cwd,env:childEnv,signal,timeout:10000,maxBuffer:16384},
      (err,out,stderr)=>{
        const status=out+' '+stderr;
        if(/not logged in|not signed in/i.test(status))return fail(Error('Sign in to Devin'));
        if(err||!/logged in|signed in|authenticated as/i.test(status))return fail(Error('Cannot verify Devin account'));
        ok();
      }));
  }
  // Autohand opens sessions without a model key, then fails the first message.
  if(discovery?.details && id==='autohand' && childEnv.HOME){
    const config=await readFile(join(childEnv.HOME,'.autohand','config.json'),'utf8').then(JSON.parse).catch(()=>null);
    if(config?.[config.provider]?.apiKey==='')throw Error('Sign in to Autohand');
  }
  if(discovery?.google){
    for(const key of ['DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS'])
      if(env[key])childEnv[key]=env[key];
  }
  const child = spawn(command, args, {
    cwd, env: childEnv, shell: false, windowsHide: true,
    detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = new Promise(done => child.once('exit', done));
  let sequence = 0, waiting, question, sessionId, closed, bytes = 0, partial = '', text = '';
  const tools = new Map();
  let plan = [], interruptedPermission = false, prompted = false;

  function write(message) {
    const data = JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n';
    check(Buffer.byteLength(data) <= MAX_FRAME, 'ACP message too large');
    if (child.stdin.writable) child.stdin.write(data);
  }
  function cancelQuestion() {
    if (question) write({ id: question.id, result: CANCEL });
    question = undefined;
  }
  function fail(error) {
    if (closed) return;
    closed = error;
    if (waiting?.method === 'session/prompt') write({ method: 'session/cancel', params: { sessionId } });
    cancelQuestion();
    waiting?.reject(error);
  }
  const cancelled = () => fail(abort());
  const disconnected = () => fail(new Error('The external agent disconnected before finishing'));
  child.on('error', () => fail(new Error('Could not start the external agent')));
  // A grandchild can keep stdout open after the agent itself has died.
  child.once('exit', () => { if (!closed) setTimeout(disconnected, 100).unref(); });
  child.stdin.on('error', disconnected);
  child.stdout.on('error', disconnected).on('end', disconnected);
  signal?.addEventListener('abort', cancelled, { once: true });

  // One outbound request at a time. Agent-initiated requests have their own
  // ID space and must remain serviceable during a long-running prompt.
  async function request(method, params, optional) {
    if (closed) throw closed;
    const id = ++sequence;
    const timeout = setTimeout(() => fail(new Error('The external agent timed out during ' + method)),
      method === 'session/prompt' ? 2 * 60 * 60_000 : method === 'authenticate' ? 300_000 : 30_000);
    try {
      return await new Promise((ok, reject) => {
        waiting = { id, method, ok, reject, optional, timeout };
        write({ id, method, params });
      });
    } finally {
      clearTimeout(timeout);
      waiting = undefined;
    }
  }

  function receive(packet) {
    check(record(packet) && packet.jsonrpc === '2.0');
    const { id, method, params, result, error } = packet;
    if (method === undefined) {
      check(waiting && id === waiting.id);
      if (error && discovery?.google && waiting.method==='authenticate') {
        // Map only known categories. Never relay provider output or OAuth links.
        const reason=String(error.message??'');
        const code=/GOOGLE_CLOUD_PROJECT|project id/i.test(reason)?'GOOGLE_PROJECT':
          /not eligible|not available in|not support(ed)? (in|for)|does not have access/i.test(reason)?'GOOGLE_ACCESS':
          /browser|EADDRINUSE|listen EACCES/i.test(reason)?'GOOGLE_BROWSER':
          /cancel|denied|declined/i.test(reason)?'GOOGLE_DENIED':'GOOGLE_FAILED';
        throw Object.assign(Error('Google authentication failed'),{code});
      }
      if (error && waiting.optional) {
        waiting.ok(null);
        waiting = undefined;
        return;
      }
      if (error) throw rejected(waiting.method, error, text);
      check(record(result));
      if (question) interruptedPermission = true;
      cancelQuestion();
      waiting.ok(result);
      waiting = undefined;
      return;
    }
    const active = waiting?.method === 'session/prompt' && params?.sessionId === sessionId;
    if (id !== undefined) {
      check(Number.isSafeInteger(id) || identifier(id));
      if (method !== 'session/request_permission') {
        write({ id, error: { code: -32601, message: 'Method not supported' } });
        return;
      }
      if (!active || question || !identifier(params.toolCall?.toolCallId)) return write({ id, result: CANCEL });
      const current = question = { id };
      const title = params.toolCall.title ?? tools.get(params.toolCall.toolCallId)?.title;
      const kind=params.toolCall.kind ?? tools.get(params.toolCall.toolCallId)?.kind;
      if(swarmRole && (kind==='execute' || /\b(?:terminal|shell|bash|build|compile|install|run tests?)\b/i.test(title))) {
        question=undefined;
        return write({id,result:CANCEL});
      }
      const reply = decision => {
        if (question !== current) return;
        question = undefined;
        write({ id, result: decision });
      };
      void permission(params, access, ask, typeof title === 'string' ? title.slice(0, 2048) : '',
        codeFullAccess === true && (!switchyardMcp || (codeSession===true && isCodeBridge(switchyardMcp)))).then(reply, () => reply(CANCEL));
      return;
    }
    if (method==='session/update' && waiting?.method==='session/load' && params?.sessionId===sessionId) {
      discovery.update(params.update);
      waiting?.timeout.refresh(); // A long replay can continue while making progress.
      return;
    }
    if (!active || method !== 'session/update') return;
    const u = params.update;
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
      check(typeof u.content.text === 'string');
      text += u.content.text;
      onText?.(u.content.text);
    } else if (allowCutoff && u?.sessionUpdate === 'plan' && Array.isArray(u.entries)) {
      plan = u.entries.slice(0,64).filter(e=>typeof e?.content==='string' &&
        ['pending','in_progress','completed'].includes(e.status))
        .map(e=>({status:e.status,content:e.content.slice(0,240)}));
    } else if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') {
      check(identifier(u.toolCallId));
      const old = tools.get(u.toolCallId);
      const item = { id: u.toolCallId, title: u.title ?? old?.title ?? '', kind: u.kind ?? old?.kind ?? 'other', status: u.status ?? old?.status ?? 'pending' };
      check([item.title, item.kind, item.status].every(s => typeof s === 'string'));
      tools.set(item.id, item);
      onTool?.(item);
    }
  }

  child.stdout.setEncoding('utf8').on('data', chunk => {
    if (closed) return;
    try {
      bytes += Buffer.byteLength(chunk);
      if (!discovery?.history) check(bytes <= MAX_STREAM, 'External agent exceeded the output limit');
      const lines = (partial + chunk).split('\n');
      partial = lines.pop();
      check(partial.length <= MAX_FRAME, 'ACP message too large');
      for (const line of lines) {
        if (closed || !line.trim()) continue;
        check(Buffer.byteLength(line) <= MAX_FRAME, 'ACP message too large');
        let message;
        try { message = JSON.parse(line); } catch { throw new Error('Invalid JSON from external agent'); }
        receive(message);
      }
    } catch (error) { fail(error); }
  });

  try {
    const init = await request('initialize', { protocolVersion: 1, clientInfo: { name: 'switchyard', version: '1' }, clientCapabilities: {} });
    check(init.protocolVersion === 1, 'The external agent does not support ACP v1');
    if(discovery?.google){
      check(init.authMethods?.some(a=>a.id==='oauth-personal'),'Google sign-in unavailable');
      await request('authenticate',{methodId:'oauth-personal'});
      return;
    }
    if (discovery?.history) {
      const caps=init.agentCapabilities;
      check(caps?.loadSession===true, 'This agent does not support history replay.');
      if (discovery.id) {
        sessionId=discovery.id;
        await request('session/load',{sessionId,cwd,mcpServers:[]});
        return;
      }
      check(record(caps.sessionCapabilities?.list), 'This agent does not list sessions.');
      const rows=[], seen=new Set();
      let cursor;
      do {
        const page=await request('session/list',cursor ? {cursor} : {});
        check(Array.isArray(page.sessions));
        for(const row of page.sessions) {
          if(identifier(row?.sessionId) && typeof row.cwd==='string' && isAbsolute(row.cwd) && !row.cwd.includes('\0'))
            rows.push({id:row.sessionId,cwd:row.cwd,title:row.title,at:Date.parse(row.updatedAt)||0});
        }
        cursor=page.nextCursor;
        check(!cursor || (typeof cursor==='string' && !seen.has(cursor)), 'Invalid history cursor.');
        seen.add(cursor);
      } while(cursor);
      return rows;
    }
    const mcpServers = discovery ? [] : servers(switchyardMcp, init.agentCapabilities, onTool);
    const session = await request('session/new', { cwd, mcpServers });
    check(identifier(session.sessionId), 'The external agent did not supply a session ID');
    sessionId = session.sessionId;
    if(discovery?.details) {
      const chosen=model && model!==selector(session).current ? await selectModel(request,session,model) : session;
      return {models:selector(session).ids,current:selector(session).current,levels:effortLevels(chosen),images:init.agentCapabilities?.promptCapabilities?.image===true,
      authMethods:Array.isArray(init.authMethods)?init.authMethods.length:0};
    }
    if (discovery) return selector(session).ids;
    const selected = await selectModel(request, session, model);
    if (reasoningEffort) await selectReasoning(request, sessionId, selected, reasoningEffort, requireEffort
      ? ()=>{throw Error('The team model '+(model||'default')+' did not confirm '+reasoningEffort+' thinking. Choose Auto or another supported level.');}
      : onTool);
    // The main process supplies these offline renders only for a confirmed
    // Code review. Never send images to another session, an MCP bridge, or a
    // text-only agent. No fallback replay after a tool could have run.
    const blocks = [{type:'text',text:prompt}];
    if (codeSession && attachedImages?.length) {
      if(!init.agentCapabilities?.promptCapabilities?.image) throw Error("This agent does not accept image attachments. Choose an image-capable model.");
      for(const image of attachedImages) blocks.push({type:"image",mimeType:"image/png",data:image.toString("base64")});
      if(Buffer.byteLength(JSON.stringify(blocks))+2048>=MAX_FRAME) throw Error("These images exceed the installed agent’s message size. Send smaller images.");
    }
    if (Array.isArray(reviewImages) && reviewImages.length) {
      const allowed = codeSession===true && ((access==='full_access' && codeFullAccess===true) || (swarmRole==='reviewer' && access==='read_only'))
        && shareImages===true && (!switchyardMcp || (codeSession===true && isCodeBridge(switchyardMcp))) && init.agentCapabilities?.promptCapabilities?.image===true;
      if (allowed && reviewImages.length<=2 && reviewImages.every(image=>Buffer.isBuffer(image) &&
          image.length<=5*1024*1024 && image.subarray(0,8).toString('hex')==='89504e470d0a1a0a') &&
          Buffer.byteLength(JSON.stringify(blocks))+reviewImages.reduce((n,image)=>n+4*Math.ceil(image.length/3),0)+2048 < MAX_FRAME) {
        for (const image of reviewImages) blocks.push({type:'image',mimeType:'image/png',data:image.toString('base64')});
      } else {
        blocks[0].text+='\nNo screenshots are attached to this request. Use the measurements and source only.';
      }
      onTool?.({id:'acp-review-images',name:'visual_review',kind:'other',
        status:blocks.length>1 ? 'completed' : 'unavailable',
        title:blocks.length>1 ? 'Attached previews for review' : 'Using measurements without images'});
    }
    prompted = true;
    const result = await request('session/prompt', { sessionId, prompt:blocks });
    if (result.stopReason === 'cancelled' || signal?.aborted) throw abort();
    // Only a clean protocol cutoff can be handed off. Never restart a
    // disconnected process, unresolved permission request or in-flight tool.
    const reportCutoff = codeSession===true && access==='read_only' &&
      ['planner','lead','reviewer'].includes(swarmRole) && !tools.size && !interruptedPermission && !question &&
      result.stopReason==='max_tokens';
    const cutoff = allowCutoff===true && codeSession===true && codeFullAccess===true &&
      access==='full_access' && (!switchyardMcp || (codeSession===true && isCodeBridge(switchyardMcp))) && result.stopReason==='max_tokens' &&
      !interruptedPermission && !question && [...tools.values()].every(t=>['completed','failed'].includes(t.status));
    check(reportCutoff || cutoff || result.stopReason === 'end_turn', 'The external agent stopped before completing the turn');
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
    return { text, ...(reportCutoff?{cutoff:true}:{}), ...(allowCutoff && !reportCutoff ? {cutoff,plan} : {}), usage: { input: count(result.usage?.inputTokens), output: count(result.usage?.outputTokens) }, sessionId };
  } catch (error) {
    // Nothing can have changed before a prompt was sent, or when the provider
    // turned it away before any tool ran. There is no interrupted work to review.
    if (!discovery && !signal?.aborted && !tools.size && !interruptedPermission && !question &&
        (!prompted || ['AGENT_SIGN_IN','AGENT_PLAN','AGENT_ACCESS','AGENT_CREDITS','AGENT_LIMIT','AGENT_MODEL'].includes(error.code))) error.unstarted = true;
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancelled);
    closed = true;
    await stop(child, exited);
  }
}

// An agent's own default can be an image or audio model, which cannot code.
const media = /(?:^|[-_/])(?:image|images|audio|tts|speech|video|embed(?:ding)?s?|transcribe|whisper)(?:[-_:/]|$)/i;
export function codingDefault(current, models) {
  if (!current || !media.test(current)) return current;
  const usable = models.filter(m => !media.test(m));
  return usable.find(m => /auto\/balanced$/i.test(m)) ?? usable.find(m => /(?:^|\/)auto$/i.test(m)) ?? usable[0] ?? current;
}

/** A disposable session, never prompted and never given access to company tools. */
export const discover = options => execute(options, true);
import {dispatch} from './router.mjs';
export const runExternal = options => dispatch(options.quotaPool,options.signal,()=>execute(options, false));

export const agentHistory = (options,id,update) => execute(options,{history:true,id,update});

export const authenticateGoogle=options=>execute(options,{google:true});
export const inspectAgent=options=>execute(options,{details:true});
