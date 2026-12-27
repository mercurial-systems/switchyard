import {bridgeRecallReads,isCodeBridge,swarmApprovals} from './code-connections.mjs';
// One turn using a trusted, installed subscription CLI. Prompts go over stdin.
// Don't import the user's hooks, API credentials or the app's RPC environment.
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { CLAUDE_ALLOWED, claudeModelId, cliModelName, isFable } from '../modelPolicy.mjs';
import { blocked } from './tools.mjs';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KEEP = /^(HOME|USER|LOGNAME|LANG|LANGUAGE|LC_[A-Z_]+|TZ|TERM|SHELL|TMPDIR|TMP|TEMP|USERPROFILE|SYSTEMROOT|WINDIR|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|COMSPEC|PATHEXT|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME|SSL_CERT_FILE|SSL_CERT_DIR)$/i;
const TOKEN = 'SWITCHYARD_VENDOR_TOKEN';
const check = (ok, message) => { if (!ok) throw new Error(message); };
const cancel = () => new DOMException('Agent cancelled', 'AbortError');
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
const secrets = ['.env*', '*.pem', '*.key', '.npmrc', '.netrc', '.ssh/**', '.aws/**', '.gnupg/**'];

function folder(path) {
  const error = 'Expected an absolute workspace directory';
  check(typeof path === 'string' && isAbsolute(path) && !/[\0\r\n]/.test(path), error);
  check(lstatSync(path).isDirectory(), error);
  const dir = realpathSync(path);
  check(dir !== parse(dir).root, 'Refusing a filesystem root as a workspace');
  return dir;
}

export function vendorEnvironment(provider, env, roots, bridge) {
  const source = { ...process.env, ...env };
  // The main Claude login uses its default keychain entry. Only the account
  // selector can opt into a different directory. Resolve neither against cwd.
  const config = provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
  const dir = provider === 'claude' ? env?.CLAUDE_CONFIG_DIR : source.CODEX_HOME;
  const safe = Object.fromEntries(Object.entries(source).filter(([key, value]) =>
    KEEP.test(key) && typeof value === 'string'));
  if (dir) {
    check(typeof dir === 'string' && isAbsolute(dir), 'Invalid subscription configuration directory');
    safe[config] = dir;
  }
  safe.PATH = (source.PATH ?? source.Path ?? '').split(delimiter)
    .filter(path => isAbsolute(path) && !roots.includes(resolve(path))).join(delimiter);
  if (provider === 'claude') safe.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  if (bridge) {
    const { url, token } = bridge;
    check(typeof url === 'string' && /^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}\/[-a-zA-Z0-9_.\/]*$/.test(url) &&
      URL.canParse(url) && typeof token === 'string' && /^[-a-zA-Z0-9._~+/]+=*$/.test(token), 'Invalid local company tool bridge');
    safe[TOKEN] = token;
  }
  return safe;
}

export const validCodeModel = s => typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/+@\[\]-]{0,199}$/.test(s);

function claudeArgs(model, write, extra, bridge, sessionId, full, codeSession, swarmRole) {
  const id = claudeModelId(model);
  if (codeSession) {
    check(model==null || validCodeModel(model), 'Invalid Claude model');
  } else check(CLAUDE_ALLOWED.includes(id), 'Select an approved Claude model');
  // Only a fresh, explicitly granted Code turn can use commands and the web.
  // Keep the built-in tool list explicit and all other prompts denied.
  const tools = write ? ['Read', 'Glob', 'Grep', 'Edit', 'Write'] : ['Read', 'Glob', 'Grep'];
  if (full && !swarmRole) tools.push('Bash');
  if (full) tools.push('WebFetch', 'WebSearch');
  const allow = bridge ? [...tools, 'mcp__switchyard__*'] : tools;
  const deny = secrets.map(glob => 'Read(**/' + glob + ')');
  const args = ['-p', '--verbose', '--output-format', 'stream-json', '--include-partial-messages',
    ...(full ? ['--no-session-persistence', '--setting-sources', ''] : ['--restricted']),
    '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--tools', tools.join(','), '--allowedTools', allow.join(','),
    '--settings', JSON.stringify({ permissions: { deny } })];
  if (model!=null) args.push('--model',codeSession ? model : cliModelName(id));
  if (bridge) {
    // Claude expands this environment reference in MCP headers at startup.
    args.push('--mcp-config', JSON.stringify({ mcpServers: { switchyard: {
      type: 'http', url: bridge.url, headers: { Authorization: 'Bearer $' + '{' + TOKEN + '}' },
    } } }));
  } else args.push('--safe-mode'); // Safe mode disables even explicitly requested MCP servers.
  for (const dir of extra) args.push('--add-dir', dir);
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

// Only the Code host supplies these desktop and phone captures. All regular
// turns, including company runs, keep their existing text-only interface.
function reviewImage(file) {
  const message = 'Invalid website review image';
  check(typeof file === 'string' && isAbsolute(file) && !/[\0\r\n]/.test(file) && /\.png$/i.test(file), message);
  const info = lstatSync(file, { throwIfNoEntry: false });
  check(info?.isFile() && info.size <= 16 * 1024 * 1024, message);
  const fd = openSync(file, 'r');
  try {
    const header = Buffer.alloc(8);
    check(readSync(fd, header) === header.length && header.toString('hex') === '89504e470d0a1a0a', message);
    return realpathSync(file);
  } finally { closeSync(fd); }
}

function codexArgs(model, write, extra, bridge, sessionId, full, codeSession, reviewImages, effort, approvedFiles) {
  // A named profile limits reads as well as writes. Do not fall back to the
  // broader legacy --sandbox modes if the installed version rejects this.
  const access = write ? 'write' : 'read';
  const rules = ['"."="' + access + '"', '".git"="read"', '".agents"="read"', '".codex"="read"', '".claude"="read"',
    ...secrets.map(glob => '"**/' + glob + '"="deny"')];
  const profile = '{filesystem={":minimal"="read",":workspace_roots"={' + rules.join(',') + '}},network={enabled=false}}';
  const reads = codeSession ? [...bridgeRecallReads(bridge),...approvedFiles] : [];
  const policy = reads.length ? ',tools={' + reads.map(name => name + '={approval_mode="approve"}').join(',') + '}' : '';
  const servers = bridge
    ? '{switchyard={url=' + JSON.stringify(bridge.url) + ',bearer_token_env_var="' + TOKEN + '",required=true' + policy + '}}'
    : '{}';
  const args = ['-a', 'never', 'exec', ...reviewImages.flatMap(p => ['--image', reviewImage(p)]),
    '--json', '--strict-config', '--ignore-user-config', '--ignore-rules',
    '--skip-git-repo-check', ...(full ? ['--sandbox', 'danger-full-access', '--ephemeral']
      : ['-c', 'default_permissions="switchyard"', '-c', 'permissions.switchyard=' + profile]),
    '-c', 'shell_environment_policy.inherit="core"', '-c', 'shell_environment_policy.exclude=["' + TOKEN + '"]',
    '-c', full ? 'web_search="live"' : 'web_search="disabled"', '-c', 'mcp_servers=' + servers];
  if (codeSession && effort) args.push('-c', 'model_reasoning_effort="'+effort+'"');
  if (model != null) {
    const name = String(model).replace(/^codex-cli\//, '');
    check(codeSession ? validCodeModel(name) : /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) && !isFable(name), 'Invalid Codex model');
    args.push('--model', name);
  }
  for (const dir of extra) args.push('--add-dir', dir);
  if (sessionId) args.push('resume', sessionId);
  return [...args, '-'];
}

// Classify failures without returning raw stderr, prompts, stack traces or tokens.
function failure(provider, detail) {
  const name = provider === 'codex' ? 'Codex' : 'Claude Code';
  if (/log[ -]?in|logged in|authenticat|oauth|(?:token|session).{0,20}expired|sign[ -]?in|api key|unauthorized|401/i.test(detail))
    return new Error('Sign in to ' + name + ' and retry');
  if (/rate.limit|quota|usage.limit|429/i.test(detail)) return Object.assign(new Error(name + ' usage limit reached'), { code: 'AGENT_LIMIT', unstarted: true });
  if (/unknown option|unexpected argument|unrecognized|invalid config|unknown field/i.test(detail))
    return Object.assign(new Error('Update ' + name + ' to a version supporting the required permissions'), { unstarted: true });
  if (/model/i.test(detail)) return new Error(name + ' could not run the selected model');
  return new Error(name + ' exited without completing the turn');
}

// Vendor arguments and results can contain credentials, prompts or entire
// files. Display only project-relative file names, fixed command vocabulary
// and structured outcomes. Never persist an arbitrary shell line or stdout.
function projectPath(cwd, value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\0\r\n]/.test(value)) return;
  const path = relative(cwd, resolve(cwd, value));
  if (!path || path.length > 250 || isAbsolute(path) || path.split(sep).some(blocked)) return;
  if (/[\p{Cf}=@?#]|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{8,}/iu.test(path)) return;
  return path.split(sep).join('/');
}

const commandHeads = [
  /^(?:npm|pnpm|bun|yarn)(?: run)? (?:build|dev|test|lint|check|preview|typecheck|install|ci)$/,
  /^git (?:status|diff|log|show|ls-files)$/,
  /^(?:(?:node|bun) --test|(?:npx )?playwright test|python3? -m pytest|cargo (?:test|check|build)|go (?:test|build))$/,
  /^(?:cat|cd|curl|find|git|head|ls|node|npm|npx|pnpm|pwd|python3?|pytest|rg|sed|tail|tsc|vite|vitest|wc|yarn)$/,
];

function commandTitle(raw) {
  if (typeof raw !== 'string') return;
  const line = raw.slice(0, 512).trim().replace(/^(?:\/\S*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+['"]?/, '');
  // Only emit fixed categories, never command arguments, URLs or output.
  const sample=raw.slice(0,4096);
  if (/\b(?:playwright|puppeteer|chrome-devtools|headless|remote-debugging-port|chromium\.launch|Browser\.newPage)\b/i.test(sample)) return 'Browser automation';
  if (/^cd\s/.test(line) || /^\w+=/.test(line)) {
    const task=sample.match(/(?:^|&&|;|\n)\s*(?:\w+=\S+\s+)*(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(build|test|typecheck|preview|dev)\b/);
    if(task) return ({build:'Project build',test:'Test run',typecheck:'Type check',preview:'Preview server',dev:'Preview server'})[task[1]];
  }
  const words = line.split(/[\s'";|&]+/, 3);
  while (words.length) {
    const head = words.join(' ');
    if (commandHeads.some(pattern => pattern.test(head))) {
      return '$ ' + head + (line.replace(/['"]$/, '') === head ? '' : ' …');
    }
    words.pop();
  }
  return 'Shell command';
}

// Two commands can have identical public labels and check different targets.
// Keep an exact identity in memory only, never in a tool event or prompt.
export function commandCheck(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return;
  return { key: createHash('sha256').update(raw).digest('hex'), label: commandTitle(raw) };
}

function failureLabel(data) {
  if (typeof data?.content !== 'string') return 'Failed';
  const sample=data.content.slice(0,2048);
  const exit=sample.match(/^Exit code (\d{1,3})\b/i);
  if (exit) return 'Exit '+Number(exit[1]);
  if (/\btimed out\b/i.test(sample)) return 'Timed out';
  if (/\bpermission denied\b/i.test(sample)) return 'Permission denied';
  if (/\bcommand not found\b/i.test(sample)) return 'Command not found';
  return 'Failed';
}

function codeTool(cwd, name, data, prior, status, command) {
  let { title, path } = prior ?? {};
  if (name === 'command_execution' || name === 'Bash') {
    title = command?.label ?? title;
    const exit = Number.isSafeInteger(data?.exit_code) ? 'Exit ' + data.exit_code : status === 'failed' ? failureLabel(data) : 'Completed';
    if (status !== 'running') return { result: [title, exit].filter(Boolean).join('\n') };
  } else if (name === 'file_change' && Array.isArray(data?.changes)) {
    const changes = data.changes.slice(0, 8).flatMap(change => {
      const file = projectPath(cwd, change?.path);
      if (!file) return [];
      path ??= file;
      const action = change.kind === 'add' ? 'Add' : change.kind === 'delete' ? 'Delete' : 'Update';
      return [action + ' ' + file];
    });
    if (changes.length) title = changes.join('\n') + (data.changes.length > 8 ? '\n…' : '');
  } else if (['Read','Write','Edit','MultiEdit'].includes(name)) {
    path = projectPath(cwd, data?.file_path ?? data?.path) ?? path;
    if (path) title = name + ' ' + path;
  }
  return { ...(path && { path }), ...(title && { [status === 'running' ? 'title' : 'result']: title }) };
}

function events({ provider, allowCutoff, swarmRole, access, model, sessionId, onText, onTool, onPlan, onUsage, switchyardMcp, codeSession, cwd }) {
  const clean = s => {
    check(typeof s === 'string', 'Invalid agent text');
    return switchyardMcp ? s.replaceAll(switchyardMcp.token, '[redacted]') : s;
  };
  const plan = { fiveHour: null, weekly: null };
  const tools = new Map();
  let usedTool=false,cutoff=false,assistantStop;
  const messages = new Map();
  let text = '', partial = '', done = false, detail = '', usage = { input: 0, output: 0 };

  function reportPlan(event) {
    if (!onPlan) return;
    const info = event.rate_limit_info;
    const limits = event.rate_limits ?? event.rateLimits;
    let changed = false;
    const update = (key, value, scale) => {
      if (!Number.isFinite(value) || value < 0) return;
      const percent = Math.min(100, Math.round(value * scale * 100) / 100);
      if (plan[key] !== percent) { plan[key] = percent; changed = true; }
    };
    if (info) {
      for (const [key, type] of [['fiveHour', 'five_hour'], ['weekly', 'seven_day']]) {
        const window = info.unifiedWindows?.[type] ?? (info.rateLimitType === type ? info : null);
        update(key, window?.utilization, 100);
      }
    }
    for (const w of [limits?.primary, limits?.secondary]) {
      const minutes = w?.window_minutes ?? w?.windowMinutes ?? w?.windowDurationMins;
      if (minutes === 300 || minutes === 10080) update(minutes === 300 ? 'fiveHour' : 'weekly', w.used_percent ?? w.usedPercent, 1);
    }
    if (changed) onPlan({ ...plan });
  }

  function reportTool(id, name, status, data) {
    usedTool=true;
    if (!onTool || typeof id !== 'string' || typeof name !== 'string') return;
    const prior = tools.get(id);
    const command = codeSession && (name === 'command_execution' || name === 'Bash')
      ? commandCheck(data?.command) ?? prior?.command : undefined;
    const info = codeSession ? codeTool(cwd, name, data, prior, status, command) : {};
    if (status === 'running') tools.set(id, { name, ...info, command });
    else tools.delete(id);
    onTool({ id: clean(id.slice(0, 256)), name: clean(name.slice(0, 256)), status, ...info }, command);
  }

  // Multiple assistant blocks can carry the same cumulative counters. Report
  // each message once so the host can enforce its budget before the next turn.
  function account(message) {
    if (!onUsage || typeof message?.id !== 'string' || !message.usage) return;
    const u = message.usage;
    const next = { input: count(u.input_tokens) + count(u.cache_creation_input_tokens), output: count(u.output_tokens),
      cacheRead: count(u.cache_read_input_tokens) };
    const prior = messages.get(message.id);
    if (prior && Object.keys(next).every(k => next[k] === prior[k])) return;
    for (const key of Object.keys(next)) usage[key] = (usage[key] ?? 0) + next[key] - (prior?.[key] ?? 0);
    messages.set(message.id, next);
    onUsage({ ...usage });
  }

  function receive(line) {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { throw new Error('Malformed agent event'); }
    check(typeof e?.type === 'string', 'Invalid agent event');
    reportPlan(e);
    const claude = provider === 'claude';
    const sid = claude ? e.session_id : e.type === 'thread.started' ? e.thread_id : null;
    if (sid != null) {
      check(typeof sid === 'string' && UUID.test(sid) && (!sessionId || sessionId === sid), 'Unexpected agent session');
      sessionId = sid;
    }
    if (e.type === 'error') detail = e.message ?? e.error?.message ?? '';
    if (claude) {
      if (codeSession && /^claude-[a-z]+-\d/.test(model) && !e.parent_tool_use_id) {
        const reported = e.type==='system' && e.subtype==='init' ? e.model
          : e.type==='assistant' ? e.message?.model : undefined;
        if (typeof reported==='string' && reported.startsWith('claude-')) {
          check(reported===model || (reported.startsWith(model+'-') && /^\d{8}$/.test(reported.slice(model.length+1))),
            'Claude Code reported a different version than '+model+'. Stopped. Choose another version or refresh models.');
        }
      }
      if (e.type === 'stream_event' && e.event?.delta?.type === 'text_delta') {
        const delta = clean(e.event.delta.text);
        partial += delta;
        onText?.(delta);
      }
      if (e.type === 'assistant' || e.type === 'user') {
        for (const block of e.message?.content ?? []) {
          if (e.type === 'assistant' && block.type === 'text') {
            text = clean(block.text);
            if (!partial) onText?.(text);
            partial = '';
          }
          if (block.type === 'tool_use') reportTool(block.id, block.name, 'running', block.input);
          if (block.type === 'tool_result') reportTool(block.tool_use_id, tools.get(block.tool_use_id)?.name, block.is_error ? 'failed' : 'completed', {content:block.content});
        }
      }
      if (e.type === 'assistant') {
        if(!e.parent_tool_use_id)assistantStop=e.message?.stop_reason;
        account(e.message);
      }
      if (e.type !== 'result') return;
      if (e.is_error || e.subtype !== 'success') throw failure(provider, e.result || e.errors?.join(' ') || e.subtype);
      const result = clean(e.result ?? '');
      if (result && !partial && result !== text) onText?.(result);
      text = result || partial || text;
      const u = e.usage;
      if (u) usage = { input: count(u.input_tokens) + count(u.cache_creation_input_tokens), output: count(u.output_tokens),
        cacheRead: count(u.cache_read_input_tokens) };
      if (Number.isFinite(e.total_cost_usd) && e.total_cost_usd >= 0) usage.costUsd = e.total_cost_usd;
    } else {
      if (e.type === 'turn.failed') throw failure(provider, e.error?.message ?? detail);
      const item = e.item;
      if (e.type === 'item.completed' && item?.type === 'agent_message') {
        text = clean(item.text);
        onText?.(text);
      }
      if (['item.started', 'item.completed'].includes(e.type) &&
          ['command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'collab_tool_call'].includes(item?.type)) {
        const failed = ['failed','declined','cancelled'].includes(item.status) || (item.exit_code != null && item.exit_code !== 0);
        reportTool(item.id, item.tool ?? item.type, e.type === 'item.started' ? 'running' : failed ? 'failed' : 'completed', item);
      }
      if (e.type !== 'turn.completed') return;
      const u = e.usage;
      const cacheRead = count(u?.cached_input_tokens);
      usage = { input: Math.max(0, count(u?.input_tokens) - cacheRead), output: count(u?.output_tokens), cacheRead };
    }
    if(codeSession && ((['planner','lead','reviewer'].includes(swarmRole) && access==='read_only') ||
       (allowCutoff && ['worker','repair','resolver'].includes(swarmRole) && access==='full_access')) &&
       ['max_tokens','length','max_output_tokens'].includes(e.stop_reason??e.finish_reason??e.incomplete_details?.reason??assistantStop)){
      check(!usedTool,'Output limit after tool activity. Review before retrying.');
      cutoff=true;
    }
    check(!done, 'Duplicate agent completion');
    done = true;
    onUsage?.({ ...usage });
    return true;
  }
  return {
    receive,
    finish(code, stderr) {
      if (!done || code !== 0) throw failure(provider, detail + ' ' + stderr);
      return { text, usage, ...(cutoff?{cutoff:true}:{}), ...(sessionId ? { sessionId } : {}) };
    },
  };
}

// Stop the whole tool tree, including descendants keeping a pipe alive after
// the CLI itself has exited. If a tool ignores SIGTERM, enforce a bounded wait.
function stop(child, done) {
  if (!child.pid) return done();
  if (process.platform === 'win32') {
    const kill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    execFile(kill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 2000 }, () => {
      child.kill();
      done();
    });
    return;
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { return done(); }
  setTimeout(() => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    done();
  }, 400);
}

// Keep the existing lifetime bound for a background preview without
// retaining prompts, callbacks or the completed turn's AbortSignal.
function drainBackground(child, remaining) {
  const ignore = () => {};
  for (const handle of [child, child.stdin, child.stdout, child.stderr]) {
    handle.on('error', ignore);
  }
  child.stdout.resume();
  child.stderr.resume();
  child.unref();
  child.stdout.unref?.();
  child.stderr.unref?.();
  if (child.exitCode !== null || child.signalCode) return;
  const expiry = setTimeout(() => stop(child, ignore), Math.max(1, remaining));
  expiry.unref();
  child.once('exit', () => clearTimeout(expiry));
}

import {dispatch} from './router.mjs';
export function runVendor(options) {
  return dispatch(options.quotaPool,options.signal,()=>vendorCall(options));
}
async function vendorCall(options) {
  const images=options.attachedImages;
  if(!images?.length) return executeVendor(options);
  check(options.codeSession===true && images.every(b=>Buffer.isBuffer(b) &&
    b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'),'Invalid Code attachment');
  if(options.provider==='claude') {
    const content=[{type:'text',text:options.prompt},...images.map(b=>({type:'image',
      source:{type:'base64',media_type:'image/png',data:b.toString('base64')}}))];
    return executeVendor(options,[],JSON.stringify({type:'user',message:{role:'user',content}})+'\n');
  }
  const dir=await mkdtemp(join(tmpdir(),'switchyard-input-'));
  try {
    const paths=[];
    for(const image of images) {
      const file=join(dir,paths.length+'.png');
      await writeFile(file,image,{flag:'wx',mode:0o600});
      paths.push(file);
    }
    return await executeVendor(options,paths);
  } finally {await rm(dir,{recursive:true,force:true});}
}

async function executeVendor(options,files=[],streamInput) {
  const { provider, command, prompt, signal, access = 'read_only', env, writableRoots = [],
    model, sessionId, switchyardMcp, codeFullAccess = false, codeSession = false, reviewImages = [],
    timeoutMs = 2 * 60 * 60_000 } = options;
  if (signal?.aborted) throw cancel();
  check(provider === 'claude' || provider === 'codex', 'Unknown subscription provider');
  check(typeof command === 'string' && isAbsolute(command), 'Select an installed CLI executable');
  check(typeof prompt === 'string' && prompt.trim(), 'An agent prompt is required');
  check(Array.isArray(writableRoots), 'Invalid workspace directories');
  const full = access === 'full_access';
  check(full || access === 'read_only' || access === 'workspace_write', 'Invalid workspace permission');
  // The Code host supplies a separate in-memory grant after native confirmation.
  // Never widen a company bridge, resumed session or multi-root run.
  const standalone = (switchyardMcp == null || (codeSession===true && isCodeBridge(switchyardMcp))) && sessionId == null && !writableRoots.length;
  check(codeFullAccess === full && (!full || standalone), 'Invalid Code full access grant');
  check(typeof codeSession === 'boolean' && (!codeSession || standalone), 'Invalid Code session');
  check(Array.isArray(reviewImages) && reviewImages.length <= 2 &&
    (!reviewImages.length || (provider === 'codex' && codeSession && full)), 'Invalid website review images');
  check(sessionId == null || (typeof sessionId === 'string' && UUID.test(sessionId)), 'Invalid agent session');
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2_147_483_647, 'Invalid agent timeout');
  const cwd = folder(options.cwd);
  const write = full || access === 'workspace_write';
  const roots = [...new Set([cwd, ...(write ? writableRoots.map(folder) : [])])];
  const safe = vendorEnvironment(provider, env, roots, switchyardMcp);
  const args = provider === 'claude'
    ? claudeArgs(model, write, roots.slice(1), switchyardMcp, sessionId, full, codeSession, options.swarmRole)
    : codexArgs(model, write, roots.slice(1), switchyardMcp, sessionId, full, codeSession, [...files,...reviewImages], options.reasoningEffort,
      swarmApprovals(switchyardMcp,options.cwd,options.swarmRole,full));
  if(streamInput) args.push('--input-format','stream-json');
  if(provider==='codex' && options.swarmRole) args.splice(0,0,'-c','features.shell_tool=false');
  if (options.reasoningEffort != null) {
    check(codeSession && typeof options.reasoningEffort==='string' && /^[a-z][a-z0-9_-]{0,31}$/.test(options.reasoningEffort),'Unsupported thinking level');
    if(provider==='claude') args.push('--effort',options.reasoningEffort);
  }
  const stream = events({ ...options, cwd });

  return new Promise((ok, reject) => {
    const child = spawn(command, args, { cwd, env: safe, shell: false, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    // Claude can keep -p alive to deliver background task notifications
    // after a successful result. Only interactive Code turns may hand off
    // before exit. Workers and company runs still need a clean process exit.
    const interactive = options.interactiveTurn === true && codeSession && provider === 'claude';
    const deadline = Date.now() + timeoutMs;
    let handoff;
    let settled = false, pending = '', stderr = '', size = 0;
    const abort = () => fail(cancel());
    const timer = setTimeout(() => fail(new Error('Agent timed out')), timeoutMs);
    function settle() {
      settled = true;
      clearTimeout(timer);
      clearTimeout(handoff);
      signal?.removeEventListener('abort', abort);
    }
    function fail(error) {
      if (settled) return;
      settle();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      stop(child, () => reject(error));
    }
    const disconnect = () => fail(failure(provider, stderr));
    signal?.addEventListener('abort', abort, { once: true });
    const launchError = () => fail(new Error('Could not launch the ' + provider + ' CLI'));
    child.on('error', launchError);
    child.stdin.on('error', disconnect);
    const capture = chunk => { stderr = (stderr + chunk).slice(-4096); };
    child.stderr.on('error', disconnect).setEncoding('utf8').on('data', capture);
    child.stdout.on('error', disconnect).setEncoding('utf8').on('data', function read(chunk) {
      if (settled) return;
      try {
        size += Buffer.byteLength(chunk);
        check(size <= 64 * 1024 * 1024, 'Agent output exceeded the size limit');
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        check(pending.length <= 8 * 1024 * 1024, 'Agent event exceeded the size limit');
        for (const line of lines) {
          if (settled) break;
          if (stream.receive(line) && interactive) {
            // Stop forwarding notifications into this or the next transcript.
            // Drain both pipes so a live preview cannot block on backpressure.
            child.stdout.off('data', read).resume();
            pending = '';
            handoff = setTimeout(() => {
              if (settled) return;
              try {
                const result = stream.finish(child.exitCode ?? (child.signalCode ? 1 : 0), stderr);
                drainBackground(child, deadline - Date.now());
                settle();
                child.stderr.off('data', capture);
                child.off('close', closed).off('error', launchError);
                for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe.off('error', disconnect);
                ok(result);
              } catch (error) { fail(error); }
            }, 250);
            break;
          }
        }
      } catch (error) { fail(error); }
    });
    function closed(code) {
      if (settled) return;
      try {
        stream.receive(pending);
        if (settled) return;
        const result = stream.finish(code, stderr);
        settle();
        ok(result);
      } catch (error) { fail(error); }
    }
    child.once('close', closed);
    child.stdin.end(streamInput ?? prompt);
  });
}
