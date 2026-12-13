import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { scratch } from './helpers.mjs';
import { buildRunCommand, startRun, resolveClaude, readRunLog, CODE_ROOT } from '../core/runtime.mjs';
import { SwitchyardRuleError } from '../core/rules.mjs';

const s = scratch(); s.go();   // a fresh log opens stopped: Resume
after(() => s.cleanup());
const thea = s.snap().byId.agents.get('thea-marsh');
const task = { id: 'T-ABC123', title: 'Review the Charts docs site' };
const flag = (args, f) => args[args.indexOf(f) + 1];

test('buildRunCommand: claude -p with stream-json, dontAsk, budget, identity and read-only permissions', () => {
  const r = buildRunCommand({ home: s.home, stateDir: s.stateDir, agent: thea, task, settings: { runBudgetUsd: 2.5 } });
  assert.equal(r.cmd, resolveClaude());
  assert.equal(r.args[0], '-p');
  assert.match(r.args[1], /task T-ABC123/);
  assert.match(r.args[1], /switchyard task show T-ABC123/);
  assert.match(r.args[1], /switchyard deliver T-ABC123/);
  assert.match(r.args[1], /switchyard review request --task T-ABC123/);
  assert.match(r.args[1], /memory\/CONTEXT\.md/);
  assert.equal(flag(r.args, '--output-format'), 'stream-json');
  assert.ok(r.args.includes('--verbose'));
  assert.equal(flag(r.args, '--permission-mode'), 'dontAsk');
  // The operator's own user-level settings and MCP servers never reach an agent.
  assert.equal(flag(r.args, '--setting-sources'), 'project,local');
  assert.ok(r.args.includes('--strict-mcp-config'));
  assert.equal(flag(r.args, '--permission-prompts'), 'none');
  assert.equal(flag(r.args, '--max-budget-usd'), '2.5');
  assert.equal(flag(r.args, '--name'), 'Thea Marsh · T-ABC123');
  assert.match(flag(r.args, '--session-id'), /^[0-9a-f-]{36}$/);
  assert.equal(flag(r.args, '--session-id'), r.sessionId);
  assert.ok(!r.args.includes('--resume'));
  assert.equal(flag(r.args, '--model'), 'claude-opus-5-5', 'a task run touches code: always Opus 5.5');
  const sys = flag(r.args, '--append-system-prompt');
  // The system block: a short role card, the core rules, and where the charter is read on demand (not preloaded).
  for (const want of ['Thea Marsh', 'Charts Technical Writer', '@thea-marsh', 'Charts (charts)', 'Wendell Ashby (@wendell-ashby)', 'AGENT.md', 'company/RULES.md', 'switchyard kb read', thea.dir]) assert.ok(sys.includes(want), `identity block has ${want}`);
  assert.doesNotMatch(r.args[1], /Read AGENT\.md/, 'the work prompt no longer sends the agent through its charter files');
  const { permissions } = JSON.parse(flag(r.args, '--settings'));
  const roleDir = join(s.home, thea.dir), ws = join(s.home, 'departments/charts/workspace');
  for (const a of ['Read', 'Grep', 'Glob', 'Bash(switchyard *)', 'Bash(git log *)', `Edit(/${roleDir}/**)`, `Write(/${roleDir}/**)`, `Edit(/${ws}/**)`, `Write(/${ws}/**)`]) assert.ok(permissions.allow.includes(a), `allow ${a}`);
  for (const d of [`Edit(/${CODE_ROOT}/**)`, `Write(/${CODE_ROOT}/**)`, `Edit(/${s.stateDir}/**)`, `Write(/${s.stateDir}/**)`, `Edit(/${s.home}/state/**)`]) assert.ok(permissions.deny.includes(d), `deny ${d}`);
  assert.ok(permissions.deny.some((d) => d.startsWith('Read(') && d.includes('.key')));
  assert.ok(permissions.deny.includes('Bash(git push *)'));
  assert.ok(!permissions.allow.some((a) => a.includes(CODE_ROOT)), 'no write access to company code by default');
  assert.equal(r.cwd, roleDir);
  assert.equal(r.env.SWITCHYARD_AGENT_ID, 'thea-marsh');
  assert.equal(r.env.SWITCHYARD_HOME, s.home);
  assert.equal(r.env.SWITCHYARD_STATE_DIR, s.stateDir);
  assert.ok(r.env.PATH.startsWith(join(s.home, 'bin') + ':'));
});

test('buildRunCommand: agents get an allowlisted environment, never the operator\'s other credentials', () => {
  const keep = { ...process.env };
  Object.assign(process.env, { SSH_AUTH_SOCK: '/tmp/agent.sock', GEMINI_API_KEY: 'x', VERCEL_TOKEN: 'x', CLAUDE_CODE_MESSAGING_TOKEN: 'x', SWITCHYARD_AGENT_ID: 'corinne-vale', LANG: 'en_US.UTF-8', HTTPS_PROXY: 'http://p' });
  try {
    const { env } = buildRunCommand({ home: s.home, agent: thea });
    for (const k of ['SSH_AUTH_SOCK', 'GEMINI_API_KEY', 'VERCEL_TOKEN', 'CLAUDE_CODE_MESSAGING_TOKEN']) assert.equal(env[k], undefined, `${k} is not passed to agents`);
    assert.equal(env.SWITCHYARD_AGENT_ID, 'thea-marsh', 'the run acts as its own agent, whatever the parent was');
    assert.equal(env.LANG, 'en_US.UTF-8'); assert.equal(env.HTTPS_PROXY, 'http://p'); assert.equal(env.HOME, keep.HOME);
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('buildRunCommand: resume, model, extra deny, no task, and access grants', () => {
  const r = buildRunCommand({ home: s.home, agent: 'thea-marsh', task, resumeSessionId: 'sess-1', settings: { defaultModel: 'opus' }, extraDeny: ['Bash(curl *)'] });
  assert.equal(flag(r.args, '--resume'), 'sess-1');
  assert.ok(!r.args.includes('--session-id'));
  assert.equal(flag(r.args, '--model'), 'claude-opus-5-5');
  assert.ok(!r.args.includes('--max-budget-usd'), 'the budget cap is off by default: no --max-budget-usd flag');
  const capped = buildRunCommand({ home: s.home, agent: 'thea-marsh', task, settings: { runBudgetUsd: 4 } });
  assert.equal(flag(capped.args, '--max-budget-usd'), '4', 'a budget the founder sets is passed to the claude CLI');
  assert.ok(JSON.parse(flag(r.args, '--settings')).permissions.deny.includes('Bash(curl *)'));
  const inboxRun = buildRunCommand({ home: s.home, agent: thea });
  assert.match(inboxRun.args[1], /switchyard inbox/);
  assert.equal(flag(inboxRun.args, '--name'), 'Thea Marsh · inbox');
  // The roster marks Outreach as not code: its task runs on Sonnet unless the task names a repo.
  assert.equal(flag(buildRunCommand({ home: s.home, agent: 'tamar-loxley', task: { ...task, department: 'outreach', ownerId: 'tamar-loxley' } }).args, '--model'), 'claude-sonnet-5-5');
  assert.equal(flag(buildRunCommand({ home: s.home, agent: 'tamar-loxley', task: { ...task, department: 'outreach', ownerId: 'tamar-loxley', repos: ['site'] } }).args, '--model'), 'claude-opus-5-5');
  assert.throws(() => buildRunCommand({ home: s.home, agent: 'nobody' }), SwitchyardRuleError);

  const g = buildRunCommand({ home: s.home, agent: thea, task, access: [{ scope: 'write:product-docs' }, 'bash:npm test *'] });
  const { permissions } = JSON.parse(flag(g.args, '--settings'));
  assert.ok(permissions.allow.includes(`Edit(/${CODE_ROOT}/product-docs/**)`));
  assert.ok(permissions.allow.includes('Bash(npm test *)'));
  assert.ok(!permissions.deny.includes(`Edit(/${CODE_ROOT}/**)`), 'blanket deny lifted for the grant');
  assert.ok(!permissions.deny.some((d) => d.startsWith('Edit(') && d.includes('product-docs')), 'grant not denied');
  if (existsSync(join(CODE_ROOT, 'docs-site'))) assert.ok(permissions.deny.includes(`Edit(/${CODE_ROOT}/docs-site/**)`), 'siblings still denied');
  assert.ok(permissions.deny.includes(`Write(/${s.home}/state/**)`));
  assert.match(g.args[1], /write:product-docs/);
});

// A stand-in for `claude`: prints stream-json lines, optionally waits. Never a real claude process.
const FAKE = `
const out = (o) => console.log(JSON.stringify(o));
out({ type: 'system', subtype: 'init', session_id: 'sess-' + process.argv[1] });
out({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello from the fake agent' }] } });
console.error('a warning');
if (process.argv[2] === 'wait') setTimeout(() => {}, 60000);
else out({ type: 'result', subtype: 'success', total_cost_usd: 0.0123, result: 'done: fake run' });
`;

test('startRun: spawns, records the run file and run events, resumes the session on the same task', async () => {
  const roleDir = join(s.home, thea.dir);
  mkdirSync(roleDir, { recursive: true });
  const t = s.put('corinne-vale', 'task.created', { title: 'x', outcome: 'y', doneCriteria: ['z'], ownerId: 'thea-marsh' });
  const calls = [];
  const fake = (mode) => (cmd, args, opts) => { calls.push({ cmd, args, opts }); return spawn(process.execPath, ['-e', FAKE, String(calls.length), mode], opts); };

  const texts = [];
  const finished = new Promise((resolve) => {
    const h = startRun({ ...s.opts, agentId: 'thea-marsh', taskId: t.id, spawn: fake('end'), resolveBin: () => '/opt/fake/claude', onText: (x) => texts.push(x), onExit: resolve });
    assert.match(h.runId, /^R-[0-9A-Z]{6}$/);
    assert.equal(typeof h.stop, 'function');
  });
  const result = await finished;
  assert.equal(result.exitCode, 0);
  assert.equal(result.costUsd, 0.0123);
  assert.equal(result.sessionId, 'sess-1');
  assert.deepEqual(texts, ['hello from the fake agent']);
  assert.equal(calls[0].cmd, '/opt/fake/claude');
  assert.ok(calls[0].opts.env.PATH.split(':').includes('/opt/fake'), "claude's folder is on the agent's PATH");
  assert.equal(calls[0].opts.cwd, roleDir);
  assert.equal(calls[0].opts.env.SWITCHYARD_AGENT_ID, 'thea-marsh');
  assert.ok(calls[0].args.includes('--session-id'));
  let snap = s.snap();
  const run = snap.runs[0];
  assert.equal(run.status, 'finished');
  assert.equal(run.summary, 'done: fake run');
  assert.equal(run.taskId, t.id);
  assert.ok(Number.isInteger(run.pid));
  const lines = readFileSync(join(s.stateDir, 'runs', `${run.id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.type).sort(), ['assistant', 'result', 'switchyard_stderr', 'system']); // stderr interleaves freely
  assert.ok(lines.some((l) => l.type === 'result' && l.total_cost_usd === 0.0123));
  assert.deepEqual(snap.events.filter((e) => e.type.startsWith('run.')).map((e) => [e.type, e.actor]), [['run.started', 'system'], ['run.finished', 'system']]);

  // second run on the same task resumes the session the first run reported; a live run blocks another
  const second = await new Promise((resolve) => {
    const h = startRun({ ...s.opts, agentId: 'thea-marsh', taskId: t.id, spawn: fake('wait'), resolveBin: () => '/opt/fake/claude', onExit: resolve });
    assert.equal(flag(calls[1].args, '--resume'), 'sess-1');
    // A resumed session keeps the same system prompt bytes (prompt caching) and gets only a short continue prompt.
    assert.equal(flag(calls[1].args, '--append-system-prompt'), flag(calls[0].args, '--append-system-prompt'));
    assert.match(calls[1].args[1], new RegExp(`^Continue task ${t.id}`));
    assert.ok(calls[1].args[1].length < calls[0].args[1].length, 'the resumed prompt is shorter than the first');
    const live = s.snap();
    assert.equal(live.presence['thea-marsh'].state, 'working');
    assert.throws(() => startRun({ ...s.opts, agentId: 'thea-marsh', taskId: t.id, spawn: fake('end') }), /already has a live run/);
    h.stop();
  });
  assert.match(second.summary, /stopped \(SIGTERM\)/);
  snap = s.snap();
  assert.equal(snap.runs[1].status, 'finished');
  assert.equal(snap.presence['thea-marsh'].state, 'idle');
  const never = () => { throw new Error('test must not spawn'); };
  assert.throws(() => startRun({ ...s.opts, agentId: 'sunniva-quill', spawn: never }), /role folder missing/);
  assert.throws(() => startRun({ ...s.opts, agentId: 'nobody', spawn: never }), /unknown agent/);
});

// ---------- the claude binary (an app opened from Finder has launchd's minimal PATH) ----------
const bins = (() => {
  const root = join(s.home, 'bins'); const mk = (d, mode = 0o755) => { mkdirSync(join(root, d), { recursive: true }); const f = join(root, d, 'claude'); writeFileSync(f, '#!/bin/sh\n'); chmodSync(f, mode); return f; };
  return { root, env: mk('env'), path: mk('path'), fallback: mk('fallback'), noexec: mk('noexec', 0o644) };
})();

test('resolveClaude: $SWITCHYARD_CLAUDE_BIN, else PATH, else the install dirs; never a non-executable; null when none', () => {
  const dir = (f) => f.slice(0, -'/claude'.length);
  assert.equal(resolveClaude({ SWITCHYARD_CLAUDE_BIN: bins.env, PATH: dir(bins.path) }, [dir(bins.fallback)]), bins.env);
  assert.equal(resolveClaude({ PATH: `/nowhere:relative/dir:${dir(bins.noexec)}:${dir(bins.path)}` }, [dir(bins.fallback)]), bins.path);
  assert.equal(resolveClaude({ SWITCHYARD_CLAUDE_BIN: join(s.home, 'missing'), PATH: '/usr/bin:/bin' }, [dir(bins.fallback)]), bins.fallback);
  assert.equal(resolveClaude({ PATH: '/usr/bin:/bin' }, []), null);
  assert.equal(resolveClaude({ PATH: dir(bins.noexec) }, []), null);
});

test('agent PATH: switchyard CLI first, claude\'s folder, system dirs; `switchyard` resolves from a Finder-style PATH', (t) => {
  const keep = process.env.PATH;
  process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';   // what launchd gives an app opened from Finder
  try {
    const claudeBin = resolveClaude(process.env);           // the install dirs still find it
    if (!claudeBin) return t.skip('the claude CLI is not installed on this computer');
    const r = buildRunCommand({ home: s.home, stateDir: s.stateDir, agent: thea, claudeBin });
    const dirs = r.env.PATH.split(':');
    assert.equal(dirs[0], join(s.home, 'bin'));
    for (const d of [dirname(claudeBin), '/usr/bin', '/bin', '/usr/sbin', '/sbin']) assert.ok(dirs.includes(d), `PATH has ${d}`);
    const which = spawnSync('/bin/sh', ['-c', 'command -v switchyard && command -v node && command -v claude'], { env: r.env, encoding: 'utf8' });
    assert.equal(which.stdout.split('\n')[0], s.bin);
    assert.equal(which.status, 0, `switchyard, node and claude all resolve: ${which.stdout}${which.stderr}`);
    const me = spawnSync('switchyard', ['whoami', '--json'], { env: r.env, encoding: 'utf8' });   // as the agent, on the scratch state
    assert.equal(me.status, 0, me.stderr);
    assert.equal(JSON.parse(me.stdout).id, 'thea-marsh');
  } finally { process.env.PATH = keep; }
});

test('startRun: no claude CLI fails fast, with run.started + run.finished carrying the reason, nothing spawned', () => {
  const never = () => { throw new Error('test must not spawn'); };
  mkdirSync(join(s.home, thea.dir), { recursive: true });
  assert.throws(() => startRun({ ...s.opts, agentId: 'thea-marsh', spawn: never, resolveBin: () => null }), (e) => e instanceof SwitchyardRuleError && /^claude CLI not found/.test(e.message));
  const r = s.snap().runs.at(-1);
  assert.equal(r.status, 'finished'); assert.equal(r.exitCode, -1); assert.equal(r.sessionId, null);
  assert.match(r.summary, /claude CLI not found/);
  assert.equal(readRunLog({ ...s.opts, runId: r.id }).lines[0].startsWith('error: claude CLI not found'), true);
});

test('readRunLog: parses a saved run (text, tool calls, result with cost); only <state>/runs/<R-id>.jsonl', () => {
  const runs = join(s.stateDir, 'runs'); mkdirSync(runs, { recursive: true });
  const lines = [
    { type: 'system', subtype: 'hook_started', hook_name: 'SessionStart:startup' },
    { type: 'system', subtype: 'init', session_id: 'sess-9', model: 'claude-haiku' },
    { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 50 },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hmm' }] } },
    { type: 'rate_limit_event' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Checking who I am.' }, { type: 'tool_use', name: 'Bash', input: { command: 'switchyard whoami' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'Thea Marsh (@thea-marsh)' }] } },
    { type: 'result', subtype: 'success', total_cost_usd: 0.0421, num_turns: 3, duration_ms: 9000, result: 'posted one line' },
  ];
  writeFileSync(join(runs, 'R-TEST01.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
  const log = readRunLog({ ...s.opts, runId: 'R-TEST01' });
  assert.equal(log.sessionId, 'sess-9'); assert.equal(log.model, 'claude-haiku');
  assert.deepEqual(log.result, { subtype: 'success', costUsd: 0.0421, turns: 3, durationMs: 9000, text: 'posted one line', isError: false });
  assert.deepEqual(log.lines, ['session sess-9 · claude-haiku', 'Checking who I am.', '→ Bash {"command":"switchyard whoami"}', '← result Thea Marsh (@thea-marsh)', 'result: success · $0.0421 · 3 turns · posted one line', 'not json']);
  assert.equal(readRunLog({ ...s.opts, runId: 'R-NONE00' }).missing, true);
  for (const bad of ['../events', 'R-TEST01/../../events', 'events', '', null, 'R-test01']) assert.throws(() => readRunLog({ ...s.opts, runId: bad }), SwitchyardRuleError);
  symlinkSync(join(s.home, 'org', 'roster.json'), join(runs, 'R-LINK00.jsonl'));
  assert.throws(() => readRunLog({ ...s.opts, runId: 'R-LINK00' }), /not under/);
});
