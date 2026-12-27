import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runVendor } from '../core/agent/vendor.mjs';
import { codeWorkflow } from '../core/agent/code-workflow.mjs';

const fixture = (title, fn) => test(title, { skip: process.platform === 'win32' && 'Uses executable Node shebang fixtures' }, fn);
const sid = '282549b9-c842-4669-a7af-942bddde6707';
const bridge = { url: 'http://127.0.0.1:41931/mcp', token: 'fake-test-bridge-token' };
const completed = { type: 'turn.completed', usage: { input_tokens: 40, cached_input_tokens: 12, output_tokens: 7 } };
const script = records => 'process.stdout.write(' + JSON.stringify(records.map(x => JSON.stringify(x)).join('\r\n')) + ');';
const after = (args, key) => args[args.indexOf(key) + 1];

function setup(t, body) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'sy-test-vendor-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const command = join(home, 'test vendor');
  const cwd = join(home, 'agent');
  const extra = join(home, 'repo one');
  mkdirSync(cwd);
  mkdirSync(extra);
  const report = join(home, 'report.json');
  // Record only intentionally selected, synthetic data. This fixture never loads a vendor binary.
  writeFileSync(command, [
    '#!/usr/bin/env node',
    "const fs = require('node:fs');",
    "const {CLAUDE_CONFIG_DIR,CODEX_HOME,SWITCHYARD_VENDOR_TOKEN,ANTHROPIC_API_KEY,OPENAI_API_KEY,NODE_OPTIONS,SWITCHYARD_HOME} = process.env;",
    'const data = {argv:process.argv.slice(2),cwd:process.cwd(),prompt:fs.readFileSync(0,"utf8"),',
    '  CLAUDE_CONFIG_DIR,CODEX_HOME,SWITCHYARD_VENDOR_TOKEN,ANTHROPIC_API_KEY,OPENAI_API_KEY,NODE_OPTIONS,SWITCHYARD_HOME};',
    'fs.writeFileSync(' + JSON.stringify(report) + ', JSON.stringify(data));',
    body,
  ].join('\n'), { mode: 0o700 });
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'alternate'), CODEX_HOME: join(home, 'codex'),
    NODE_OPTIONS: '--nonexistent', OPENAI_API_KEY: 'fake-api-key', ANTHROPIC_API_KEY: 'fake-key', SWITCHYARD_HOME: 'fake' };
  const options = { command, cwd, env, provider: 'codex', prompt: '--not-an-argument\n$HOME 👋', timeoutMs: 5000 };
  return { options, extra, report, read: () => JSON.parse(readFileSync(report, 'utf8')) };
}

for (const provider of ['claude', 'codex']) {
  fixture(provider + ': only the same successful check clears a failure from the website review', async t => {
    for (const retry of [false,true]) {
      const failed = 'npm test -- private-a';
      const records = [failed, 'ls', retry ? failed : 'npm test -- private-b'].flatMap((command,i) => {
        const id = 'tool-' + i;
        if (provider === 'claude') return [
          {type:'assistant',message:{content:[{type:'tool_use',id,name:'Bash',input:{command}}]}},
          {type:'user',message:{content:[{type:'tool_result',tool_use_id:id,is_error:i===0,content:'private output'}]}},
        ];
        return [
          {type:'item.started',item:{type:'command_execution',id,command}},
          {type:'item.completed',item:{type:'command_execution',id,exit_code:i===0?1:0,aggregated_output:'private output'}},
        ];
      });
      records.push(provider==='claude' ? {type:'result',subtype:'success',result:'Done.'} : completed);
      const {options} = setup(t, script(records));
      const events = [];
      const flow = await codeWorkflow({cwd:options.cwd,prompt:'Build a landing page',history:[],access:'full_access',
        signal:new AbortController().signal, source:{kind:'builtin',id:provider}, onTool:e=>events.push(e),
        checkWebsite:async()=>({summary:'Clean layout.',issues:[],screenshots:[Buffer.from('capture')]})});
      writeFileSync(join(options.cwd,'index.html'),'<h1>Welcome</h1>');
      flow.observe({status:'completed',name:'file_change',path:'index.html'});
      await runVendor({...options,provider,model:provider==='claude'?'opus':undefined,codeSession:true,
        codeFullAccess:true, access:'full_access',onTool:flow.observe});
      const {prompt} = await flow.finish();
      assert.match(prompt,/Clean layout/);
      assert.equal(/check failed/i.test(prompt),!retry);
      if (!retry) assert.match(prompt,/npm test/);
      assert.doesNotMatch(JSON.stringify({prompt,events}),/private|[a-f0-9]{64}/);
      assert.equal(await flow.finish(),undefined);
    }
  });
}

test('Direct command and syntax failures survive unrelated successes without embedding tool output',async t=>{
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'sy-test-checks-')));
  t.after(()=>rmSync(cwd, { recursive:true,force:true }));
  for (const retry of [false,true]) {
    const flow = await codeWorkflow({cwd,prompt:'Implement a parser',history:[],access:'full_access',
      signal:new AbortController().signal,source:{kind:'key'}});
    flow.observe({name:'edit_file',status:'completed',path:'lib.js'});
    const command = (title,status)=>flow.observe({name:'run_command',title:'$ '+title,status,result:'private output'});
    const syntax = (path,status)=>flow.observe({name:'check_syntax',path,status,result:'private output'});
    command('npm test -- private-a','failed');
    syntax('lib.js','failed');
    command('ls','completed');
    command('npm test -- private-b','completed');
    syntax('other.js','completed');
    if (retry) {
      command('npm test -- private-a','completed');
      syntax('lib.js','completed');
      assert.equal(await flow.finish(),undefined);
    } else {
      const {prompt} = await flow.finish();
      assert.match(prompt,/npm test/);
      assert.match(prompt,/Syntax check/);
      assert.doesNotMatch(prompt,/private|[a-f0-9]{64}/);
      assert.equal(await flow.finish(),undefined);
    }
  }
});

fixture('Claude streams partial text exactly once, reports company tools and subscription usage, and scopes writes', async t => {
  const records = [
    { type: 'system', subtype: 'init', session_id: sid },
    { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.724 } } } },
    { type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'seven_day', utilization: 0.4 } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'Read', input: { path: 'private' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'private' }] } },
    ...['Hi ', '👋'].map(text => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })),
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Hi 👋' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Hi 👋', session_id: sid, total_cost_usd: 1.25,
      usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 30, cache_creation_input_tokens: 8 } },
  ];
  const wire = records.map(e => JSON.stringify(e)).join('\n');
  const { options, extra, read } = setup(t, [
    'const wire = Buffer.from(' + JSON.stringify(wire) + ');',
    "const split = wire.indexOf('👋') + 1;",
    'process.stdout.write(wire.subarray(0, split));',
    'setTimeout(() => process.stdout.write(wire.subarray(split)), 15);',
  ].join('\n'));
  const text = [], tools = [], usage = [], plan = [];
  const result = await runVendor({ ...options, provider: 'claude', model: 'anthropic/opus-5-5', sessionId: sid,
    access: 'workspace_write', writableRoots: [extra, extra, options.cwd], switchyardMcp: bridge,
    onText: x => text.push(x), onTool: x => tools.push(x), onUsage: x => usage.push(x), onPlan: x => plan.push(x) });
  assert.deepEqual(text, ['Hi ', '👋']);
  assert.deepEqual(plan, [{ fiveHour: 72.4, weekly: null }, { fiveHour: 72.4, weekly: 40 }]);
  assert.deepEqual(tools, [{ id: 'x', name: 'Read', status: 'running' }, { id: 'x', name: 'Read', status: 'completed' }]);
  assert.deepEqual(usage, [{ input: 18, output: 2, cacheRead: 30, costUsd: 1.25 }]);
  assert.deepEqual(result, { text: 'Hi 👋', sessionId: sid, usage: usage[0] });
  const { argv, ...invocation } = read();
  assert.deepEqual(invocation, { cwd: options.cwd, prompt: options.prompt, CLAUDE_CONFIG_DIR: options.env.CLAUDE_CONFIG_DIR,
    SWITCHYARD_VENDOR_TOKEN: bridge.token });
  assert.ok(!argv.join(' ').includes(bridge.token) && !argv.join(' ').includes(options.prompt));
  assert.ok(argv.includes('--restricted') && argv.includes('--strict-mcp-config'));
  assert.equal(after(argv, '--model'), 'claude-opus-5-5');
  assert.equal(after(argv, '--resume'), sid);
  assert.equal(after(argv, '--permission-mode'), 'dontAsk');
  assert.equal(after(argv, '--tools'), 'Read,Glob,Grep,Edit,Write');
  assert.equal(argv.filter(a => a === '--add-dir').length, 1);
  assert.equal(after(argv, '--add-dir'), extra);
  const { switchyard } = JSON.parse(after(argv, '--mcp-config')).mcpServers;
  assert.equal(switchyard.url, bridge.url);
  assert.equal(switchyard.headers.Authorization, 'Bearer $' + '{SWITCHYARD_VENDOR_TOKEN}');
});

fixture('read-only Claude has no command or editing tools and can stream a final-only result', async t => {
  const { options, extra, read } = setup(t, script([{ type: 'result', subtype: 'success', result: 'Ready' }]));
  const text = [];
  await runVendor({ ...options, provider: 'claude', model: 'claude-sonnet-5-5', writableRoots: [extra], onText: x => text.push(x) });
  const { argv } = read();
  assert.deepEqual(text, ['Ready']);
  assert.equal(after(argv, '--tools'), 'Read,Glob,Grep');
  assert.ok(argv.includes('--safe-mode') && !argv.includes('--add-dir') && !argv.includes('--resume'));
});

fixture('Code full access is a fresh vendor turn with commands and network, no company tools or inherited credentials', async t => {
  for (const provider of ['claude', 'codex']) {
    const claude = provider === 'claude';
    const { options, read } = setup(t, script([claude ? { type: 'result', subtype: 'success', result: 'Ready' } : completed]));
    await runVendor({ ...options, provider, model: claude ? 'opus' : 'codex-cli/gpt-6-luna',
      access: 'full_access', codeFullAccess: true });
    const { argv, ...invocation } = read();
    const config = claude ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
    assert.deepEqual(invocation, { cwd: options.cwd, prompt: options.prompt, [config]: options.env[config] });
    assert.ok(!argv.includes('--add-dir') && !argv.includes('resume') && !argv.includes('--resume'));
    if (claude) {
      assert.ok(argv.includes('--safe-mode') && argv.includes('--strict-mcp-config') && argv.includes('--no-session-persistence'));
      assert.ok(!argv.includes('--mcp-config') && !argv.includes('--restricted'));
      assert.equal(after(argv, '--setting-sources'), '');
      assert.equal(after(argv, '--tools'), 'Read,Glob,Grep,Edit,Write,Bash,WebFetch,WebSearch');
      assert.equal(after(argv, '--allowedTools'), after(argv, '--tools'));
      assert.equal(after(argv, '--permission-mode'), 'dontAsk');
    } else {
      assert.equal(after(argv, '--sandbox'), 'danger-full-access');
      assert.ok(argv.includes('--ephemeral') && argv.includes('--ignore-user-config') && argv.includes('--ignore-rules'));
      assert.ok(argv.includes('mcp_servers={}') && argv.includes('web_search="live"'));
      assert.ok(!argv.some(a => a.startsWith('default_permissions=') || a.startsWith('permissions.switchyard=')));
    }
  }
});

fixture('Code full access requires both grant fields and rejects company, resume and multi-root runs before spawn', async t => {
  const { options, extra, report } = setup(t, script([completed]));
  for (const provider of ['claude', 'codex']) {
    const opts = { ...options, provider, model: provider === 'claude' ? 'opus' : undefined,
      access: 'full_access', codeFullAccess: true };
    for (const bad of [
      { codeFullAccess: undefined }, { codeFullAccess: false }, { codeFullAccess: 'true' },
      { access: 'read_only' }, { access: 'workspace_write' },
      { switchyardMcp: bridge }, { sessionId: sid }, { writableRoots: [extra] },
    ]) await assert.rejects(runVendor({ ...opts, ...bad }), /Invalid Code full access grant/);
  }
  assert.ok(!existsSync(report));
});

fixture('Codex uses a restricted named profile and reports only final assistant output, tool status and usage', async t => {
  const { options, read, extra } = setup(t, script([
    { type: 'thread.started', thread_id: sid },
    { type: 'turn.started' },
    { type: 'item.started', item: { id: 'cmd', type: 'command_execution', command: 'private' } },
    { type: 'item.completed', item: { id: 'cmd', type: 'command_execution', exit_code: 2 } },
    { type: 'item.completed', item: { type: 'reasoning', text: 'private' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Done' } },
    { type: 'rate_limits', rate_limits: { primary: { window_minutes: 300, used_percent: 28 }, secondary: { window_minutes: 10080, used_percent: 63 } } },
    completed,
  ]));
  const text = [], tools = [], plan = [];
  const result = await runVendor({ ...options, switchyardMcp: bridge, writableRoots: [extra],
    onText: x => text.push(x), onTool: x => tools.push(x), onPlan: x => plan.push(x) });
  assert.deepEqual(result, { text: 'Done', sessionId: sid, usage: { input: 28, output: 7, cacheRead: 12 } });
  assert.deepEqual(text, ['Done']);
  assert.deepEqual(plan, [{ fiveHour: 28, weekly: 63 }]);
  assert.deepEqual(tools, [{ id: 'cmd', name: 'command_execution', status: 'running' },
    { id: 'cmd', name: 'command_execution', status: 'failed' }]);
  const { argv, ...invocation } = read();
  assert.deepEqual(invocation, { cwd: options.cwd, prompt: options.prompt, CODEX_HOME: options.env.CODEX_HOME,
    SWITCHYARD_VENDOR_TOKEN: bridge.token });
  assert.equal(argv.at(-1), '-');
  assert.ok(!argv.includes('--image') && !argv.some(s => s.startsWith('model_reasoning_effort=')));
  assert.ok(argv.includes('--strict-config') && argv.includes('--ignore-user-config') && argv.includes('--ignore-rules'));
  assert.ok(!argv.includes('--model') && !argv.includes('--add-dir') && !argv.includes('resume'));
  assert.equal(after(argv, '-a'), 'never');
  const args = argv.join(' ');
  assert.match(args, /default_permissions="switchyard"/);
  assert.match(args, /":workspace_roots"=\{"\."="read"/);
  assert.match(args, /network=\{enabled=false\}/);
  assert.match(args, /bearer_token_env_var="SWITCHYARD_VENDOR_TOKEN"/);
  assert.match(args, /shell_environment_policy.exclude=\["SWITCHYARD_VENDOR_TOKEN"\]/);
  assert.ok(!args.includes(bridge.token) && !args.includes(options.prompt));
});

fixture('Code review attaches desktop and phone captures to the selected Codex model only after confirmation', async t => {
  const { options, read, extra, report } = setup(t, script([completed]));
  const reviewImages = ['desktop view.png', 'phone.png'].map(p => join(extra, p));
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  for (const file of reviewImages) writeFileSync(file, bytes);
  const link = join(extra, 'link.png');
  symlinkSync(reviewImages[0], link);
  const other = join(extra, 'text.png');
  writeFileSync(other, 'private');
  const opts = { ...options, access:'full_access', codeFullAccess:true, codeSession:true, reviewImages };
  for (const bad of [
    { provider:'claude', model:'opus' }, { codeSession:false }, { codeSession:'true' },
    { access:'read_only', codeFullAccess:false }, { access:'workspace_write', codeFullAccess:false },
    { reviewImages:reviewImages[0] }, { reviewImages:[link] }, { reviewImages:[other] },
    { reviewImages:['../phone.png'] }, { reviewImages:[...reviewImages, reviewImages[0]] },
  ]) await assert.rejects(runVendor({ ...opts, ...bad }), /Invalid (website review|Code session)/);
  for (const bad of [{sessionId:sid},{switchyardMcp:bridge},{writableRoots:[extra]}]) {
    await assert.rejects(runVendor({ ...options, codeSession:true, ...bad }), /Invalid Code session/);
  }
  assert.ok(!existsSync(report));
  await runVendor({ ...options, codeSession:true });
  const ordinary = read().argv;
  assert.ok(!ordinary.some(s=>s.startsWith('model_reasoning_effort=')) && !ordinary.includes('--image') && !ordinary.includes('--model'));
  assert.ok(ordinary.includes('default_permissions="switchyard"') && !ordinary.includes('danger-full-access'));
  await runVendor({ ...opts, model:'codex-cli/test-model' });
  const { argv, prompt } = read();
  assert.equal(prompt, options.prompt);
  assert.equal(after(argv, '--model'), 'test-model');
  assert.equal(argv.at(-1), '-');
  assert.ok(!argv.some(s=>s.startsWith('model_reasoning_effort=')));
  assert.deepEqual(argv.filter((s,i) => argv[i-1] === '--image'), reviewImages);
});

fixture('Code shows a short Codex command, exit status and project files without raw tool inputs or output', async t => {
  const { options } = setup(t, script([
    { type:'item.started', item:{ id:'cmd', type:'command_execution', command:"/bin/zsh -lc 'npm run build -- --token private'" } },
    { type:'item.completed', item:{ id:'cmd', type:'command_execution', exit_code:2, aggregated_output:'private' } },
    { type:'item.completed', item:{ id:'cmd2', type:'command_execution', command:'private=123 ./build.sh', exit_code:0 } },
    { type:'item.completed', item:{ id:'patch', type:'file_change', changes:[
      {path:'../private',kind:'update'},{path:'.env.private',kind:'update'}, {path:'src/App.tsx',kind:'update',diff:'private'},
      {path:'src/main.css',kind:'add'}, {path:'src/old.css',kind:'delete'},
    ] } }, completed,
  ]));
  const events = [];
  await runVendor({ ...options, codeSession:true, access:'workspace_write', onTool:e=>events.push(e) });
  assert.equal(events[0].title, '$ npm run build …');
  assert.equal(events[1].result, '$ npm run build …\nExit 2');
  assert.equal(events[1].status, 'failed');
  assert.equal(events[2].result, 'Shell command\nExit 0');
  assert.equal(events[3].path, 'src/App.tsx');
  assert.equal(events[3].result, 'Update src/App.tsx\nAdd src/main.css\nDelete src/old.css');
  assert.doesNotMatch(JSON.stringify(events), /private|token/);
});

fixture('Code shows the relative Claude file and command lifecycle without persisting tool bodies', async t => {
  const records = [
    { type:'assistant', message:{ content:[
      {type:'tool_use', id:'a', name:'Edit', input:{file_path:'src/index.html',new_string:'private'}},
      {type:'tool_use', id:'b', name:'Bash', input:{command:'git status --short',description:'private'}},
      {type:'tool_use', id:'c', name:'Read', input:{file_path:'/private/outside'}},
    ] } },
    { type:'user', message:{ content:['a','b','c'].reverse().map(id=>({
      type:'tool_result', tool_use_id:id, is_error:id==='b', content:'private',
    })) } },
    { type:'result', subtype:'success', result:'OK' },
  ];
  const { options, read } = setup(t, script(records));
  const events = [];
  await runVendor({ ...options, provider:'claude', model:'opus', codeSession:true, codeFullAccess:true,
    access:'full_access', onTool:e=>events.push(e) });
  assert.equal(events[0].path, 'src/index.html');
  assert.equal(events[4].status, 'failed');
  assert.equal(events[4].result, '$ git status …\nFailed');
  assert.equal(events[5].result, 'Edit src/index.html');
  assert.doesNotMatch(JSON.stringify(events), /private/);
  assert.ok(!read().argv.some(s=>s.startsWith('model_reasoning_effort=')));
});

fixture('Codex resume preserves model and workspace grants, and rejects a different thread', async t => {
  const { options, read, extra } = setup(t, script([{ type: 'thread.started', thread_id: sid }, completed]));
  const opts = { ...options, sessionId: sid, model: 'codex-cli/gpt-6-luna', access: 'workspace_write', writableRoots: [extra] };
  await runVendor(opts);
  const { argv } = read();
  assert.equal(after(argv, '--model'), 'gpt-6-luna');
  assert.equal(after(argv, '--add-dir'), extra);
  assert.match(argv.join(' '), /":workspace_roots"=\{"\."="write"/);
  assert.deepEqual(argv.slice(-3), ['resume', sid, '-']);
  await assert.rejects(runVendor({ ...opts, sessionId: '1' + sid.slice(1) }), /Unexpected agent session/);
});

fixture('refuses invalid grants, models, resume IDs, MCP URLs and cancellation before starting a child', async t => {
  const { options, report } = setup(t, script([completed]));
  for (const invalid of [
    { access: 'full_access' }, { access: 'workspace_write', writableRoots: ['../relative'] },
    { model: '--help' }, { provider: 'claude', model: 'fable' }, { provider: 'unknown' },
    { sessionId: '--last' }, { timeoutMs: 0 }, { command: 'codex' },
    { switchyardMcp: { ...bridge, token: 'bad\nheaders' } },
    { switchyardMcp: { ...bridge, url: 'http://127.0.0.1:4200@other.example/mcp' } },
    { switchyardMcp: { ...bridge, url: 'http://127.0.0.1:4200/mcp?token=secret' } },
  ]) await assert.rejects(runVendor({ ...options, ...invalid }));
  await assert.rejects(runVendor({ ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.ok(!existsSync(report));
});

fixture('requires both successful exit and a terminal success event and never returns raw provider errors', async t => {
  const bad = script([{ type: 'turn.failed', error: { message: 'Unauthorized: ' + bridge.token } }]);
  for (const [body, match, provider = 'codex'] of [
    [bad, /Sign in to Codex/],
    [script([{ type: 'result', is_error: true, subtype: 'error', result: 'rate limited ' + bridge.token }]), /usage limit/, 'claude'],
    ['console.log("bad json")', /Malformed/],
    [script([{ type: 'turn.started' }]), /without completing/],
    [script([completed]) + 'process.exitCode=4;', /without completing/],
    [script([completed, completed]), /Duplicate/],
    ['console.error("unknown option " + SWITCHYARD_VENDOR_TOKEN);process.exitCode=1;', /Update Codex/],
  ]) {
    const { options } = setup(t, body);
    await assert.rejects(runVendor({ ...options, provider, switchyardMcp: bridge,
      ...(provider === 'claude' ? { model: 'opus' } : {}) }), err => match.test(err.message) && !err.message.includes(bridge.token));
  }
});

fixture('abort during streaming kills a stubborn process and suppresses late events and completion', async t => {
  const { options } = setup(t, [
    'process.on("SIGTERM", () => {});',
    script([{ type: 'item.completed', item: { type: 'agent_message', text: 'ready' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'late' } }, completed]),
    'setInterval(() => {}, 60000);',
  ].join('\n'));
  const controller = new AbortController(), text = [];
  await assert.rejects(runVendor({ ...options, signal: controller.signal,
    onText: x => { text.push(x); controller.abort(); } }), { name: 'AbortError' });
  assert.deepEqual(text, ['ready']);
});

fixture('timeout and missing executable fail with actionable errors', async t => {
  const { options } = setup(t, 'setInterval(() => {}, 60000);');
  await assert.rejects(runVendor({ ...options, timeoutMs: 100 }), /timed out/);
  await assert.rejects(runVendor({ ...options, command: join(options.cwd, 'missing') }), /Could not launch/);
});

fixture('Claude main login ignores an ambient account override and rejects relative configuration paths', async t => {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  t.after(() => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  });
  const { options, read } = setup(t, script([{ type: 'result', subtype: 'success', result: 'Ready' }]));
  process.env.CLAUDE_CONFIG_DIR = options.env.CLAUDE_CONFIG_DIR;
  const opts = { ...options, provider: 'claude', model: 'opus', env: { HOME: options.env.HOME } };
  await runVendor(opts);
  assert.equal(read().CLAUDE_CONFIG_DIR, undefined);
  await assert.rejects(runVendor({ ...opts, env: { ...opts.env, CLAUDE_CONFIG_DIR: '../relative' } }), /configuration directory/);
});

fixture('Claude usage reflects distinct assistant messages and the final authoritative totals', async t => {
  const assistant = (id, output) => ({ type: 'assistant', message: { id, content: [], usage: {
    input_tokens: 4, output_tokens: output, cache_read_input_tokens: 1 } } });
  const { options } = setup(t, script([
    assistant('a', 1), assistant('a', 1), assistant('a', 2), assistant('b', 3),
    { type: 'result', subtype: 'success', result: 'Ready', usage: { input_tokens: 9, output_tokens: 6, cache_read_input_tokens: 2 } },
  ]));
  const changes = [];
  await runVendor({ ...options, provider: 'claude', model: 'opus', onUsage: u => changes.push(u) });
  assert.deepEqual(changes, [
    { input: 4, output: 1, cacheRead: 1 }, { input: 4, output: 2, cacheRead: 1 },
    { input: 8, output: 5, cacheRead: 2 }, { input: 9, output: 6, cacheRead: 2 },
  ]);
});

fixture('Standalone Code passes exact provider model IDs, without changing company policy', async t=>{
  const { options, read }=setup(t,script([{type:'result',subtype:'success',result:'Ready'}]));
  for (const model of ['fable','opus','sonnet','haiku','claude-future-1[1m]',undefined]) {
    await runVendor({...options,provider:'claude',codeSession:true,model});
    const {argv}=read();
    if (model) assert.equal(after(argv,'--model'),model);
    else assert.ok(!argv.includes('--model'));
  }
  await assert.rejects(runVendor({...options,provider:'claude',model:'fable'}),/approved/);
  await assert.rejects(runVendor({...options,provider:'claude',codeSession:true,model:'--help'}),/Invalid Claude/);
  const codex=setup(t,script([completed]));
  await runVendor({...options,provider:'claude',codeSession:true,model:'opus',reasoningEffort:'max'});
  assert.equal(after(read().argv,'--effort'),'max');
  await runVendor({...codex.options,model:'gpt-next',codeSession:true,reasoningEffort:'ultra'});
  assert.ok(codex.read().argv.includes('model_reasoning_effort="ultra"'));
  await runVendor({...codex.options,model:'gpt-next',codeSession:true});
  assert.equal(after(codex.read().argv,'--model'),'gpt-next');
  assert.ok(!codex.read().argv.some(arg=>arg.startsWith('model_reasoning_effort=')));
});

fixture('A pinned Claude version rejects a reported substitution',async t=>{
  const {options,read}=setup(t,script([{type:'system',subtype:'init',model:'claude-opus-5-5'},{type:'result',subtype:'success',result:'OK'}]));
  const run=model=>runVendor({...options,codeSession:true,provider:'claude',model});
  await assert.rejects(run('claude-opus-5-6'),/different version/);
  assert.equal(after(read().argv,'--model'),'claude-opus-5-6');
  await run('claude-opus-5-5');
  await run('opus');
});

fixture('Code snapshots the provider, persona and effort for each new CLI call',async t=>{
  const {runCode}=await import('../core/agent/code.mjs');
  const a=setup(t,script([{type:'result',subtype:'success',result:'First answer.'}]));
  const b=setup(t,script([{type:'item.completed',item:{type:'agent_message',text:'Second answer.'}},completed]));
  const first={source:{id:'claude',kind:'builtin',command:a.options.command},system:'First persona',model:'opus',reasoningEffort:'low'};
  const second={source:{id:'codex',kind:'builtin',command:b.options.command},system:'Second persona',model:'gpt-next',reasoningEffort:'medium'};
  let selected=first, switched=false;
  await runCode({...first,engine:{PATH:process.env.PATH},access:'read_only',caps:{},cwd:a.options.cwd,profile:()=>selected},{
    controller:new AbortController(),prompt:'Explain this workspace',
    takeSteering:()=>{if(switched)return [];switched=true;selected=second;return ['Explain the tests too'];}
  });
  assert.equal(after(a.read().argv,'--effort'),'low');
  assert.equal(after(b.read().argv,'--model'),'gpt-next');
  assert.ok(b.read().argv.includes('model_reasoning_effort="medium"'));
  assert.match(b.read().prompt,/^Second persona/);
  assert.match(b.read().prompt,/Explain the tests too/);
  assert.doesNotMatch(b.read().prompt,/First persona/);
});

fixture('Code handles steering while Claude keeps a preview alive after success', async t => {
  const {runCode}=await import('../core/agent/code.mjs');
  const success = {type:'result',subtype:'success',result:'Preview ready.'};
  const a=setup(t,script([success,{...success,result:'Background notification'}])+
    "setTimeout(()=>fs.writeFileSync('expired',''),4000);");
  const b=setup(t,script([{...success,result:'Follow-up answered.'}]));
  const profile = command => ({source:{id:'claude',kind:'builtin',command},system:'Test',model:'opus'});
  let selected=profile(a.options.command), sent=false;
  const text=[];
  await runCode({...selected,engine:{PATH:process.env.PATH},access:'full_access',codeFullAccess:true,caps:{},
    cwd:a.options.cwd,profile:()=>selected},{
    controller:new AbortController(),prompt:'Open a preview',onText:s=>text.push(s),
    takeSteering:()=>{if(sent)return [];sent=true;selected=profile(b.options.command);return ['Explain the interface'];}
  });
  assert.equal(existsSync(join(a.options.cwd,'expired')),false);
  assert.match(b.read().prompt,/Explain the interface/);
  assert.deepEqual(text,['Preview ready.','Follow-up answered.']);
});

fixture('Code rejects immediate CLI failure after result and never accepts partial output', async t => {
  const config={provider:'claude',interactiveTurn:true,codeSession:true};
  const success={type:'result',subtype:'success',result:'Ready'};
  const a=setup(t,script([success])+"process.exitCode=1;");
  await assert.rejects(runVendor({...a.options,...config}));
  const b=setup(t,script([{type:'assistant',message:{content:[{type:'text',text:'Working'}]}}])+"setTimeout(()=>{},6000);");
  await assert.rejects(runVendor({...b.options,...config,timeoutMs:1000}),/timed out/);
});

fixture('Claude labels compound commands and exit codes without exposing arguments',async t=>{
  const {options}=setup(t,script([
    {type:'assistant',message:{content:[{type:'tool_use',name:'Bash',id:'x',input:{command:'cd private && bun run build'}}]}},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'x',is_error:true,content:'Exit code 2\nprivate'}]}},
    {type:'assistant',message:{content:[{type:'tool_use',name:'Bash',id:'y',input:{command:'TMP=private chromium --headless'}}]}},
    {type:'result',subtype:'success',result:'OK'}
  ]));
  const events=[];
  await runVendor({...options,provider:'claude',codeSession:true,onTool:e=>events.push(e)});
  assert.equal(events[1].result,'Project build\nExit 2');
  assert.equal(events[2].title,'Browser automation');
  assert.doesNotMatch(JSON.stringify(events),/private/);
});

fixture('ordinary Code researches once outside the project before handing evidence to implementation',async t=>{
  const {runCode}=await import('../core/agent/code.mjs');
  const data={sources:[{url:'https://example.org/workflow',observed:'Publish page'}],interaction:'Selected export',
    thesis:'Publish the finished clip',journey:'Choose then publish',proof:'Play the exported file'};
  const study=script([
    {type:'assistant',message:{content:[{type:'tool_use',name:'Bash',id:'x',input:{command:'node -e "require(\'playwright\')"' }}]}},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'x',content:'ok'}]}},
    {type:'result',subtype:'success',result:JSON.stringify(data)}
  ]);
  const done=script([{type:'result',subtype:'success',result:'Finished.'}]);
  const a=setup(t,"if(data.prompt.includes('Public product:')){"+study+"}else{"+done+"}");
  const events=[];
  const source={id:'claude',kind:'builtin',command:a.options.command};
  await runCode({source,system:'Persona',model:'opus',engine:{PATH:process.env.PATH},access:'full_access',codeFullAccess:true,caps:{},cwd:a.options.cwd},{
    controller:new AbortController(),prompt:'Build a platform like Clipmaker.',onTool:e=>events.push(e)
  });
  assert.equal(events.filter(e=>e.id==='product-research' && e.status==='completed').length,1);
  assert.match(a.read().prompt,/Publish the finished clip/);
  assert.match(a.read().prompt,/Selected export/);
  assert.equal(a.read().cwd,a.options.cwd);
});

fixture('Swarm grants Claude file edits without a second build shell',async t=>{
  const {options,read}=setup(t,script([{type:'result',subtype:'success',result:'Ready'}]));
  await runVendor({...options,provider:'claude',access:'full_access',codeFullAccess:true,codeSession:true,swarmRole:'worker'});
  for(const key of ['--tools','--allowedTools']){
    const tools=after(read().argv,key).split(',');
    assert.ok(tools.includes('Edit') && tools.includes('Write'));
    assert.ok(!tools.includes('Bash'));
  }
});

fixture('Swarm Codex requests shell-free execution with working file tools',async t=>{
  const {options,read}=setup(t,script([completed]));
  const {workspaceTools}=await import('../core/agent/tools.mjs');
  const {connectionBridge}=await import('../core/agent/code-connections.mjs');
  const signal=new AbortController().signal;
  const workspace=workspaceTools({roots:{role:options.cwd},access:'workspace_write',signal});
  const bridge=await connectionBridge({workspace},signal);
  try {
    await runVendor({...options,codeSession:true,swarmRole:'worker',codeFullAccess:true,access:'full_access',switchyardMcp:bridge});
    assert.ok(read().argv.includes('features.shell_tool=false'));
    const call=async (id,method,params)=> (await (await fetch(bridge.url,{method:'POST',headers:{authorization:'Bearer '+bridge.token},body:JSON.stringify({jsonrpc:'2.0',id,method,params})})).json()).result;
    const tools=(await call(1,'tools/list',{})).tools.map(t=>t.name);
    assert.ok(tools.includes('edit_file') && !tools.includes('run_command'));
    writeFileSync(join(options.cwd,'note'),'visible');
    const result=await call(2,'tools/call',{name:'read_file',arguments:{path:'note'}});
    assert.match(result.content[0].text,/visible/);
  } finally {bridge.close();}
});

fixture('explicit Code images use Claude message blocks and temporary Codex files',async t=>{
  const image=Buffer.from("89504e470d0a1a0a","hex");
  const claude=setup(t,script([{type:"result",subtype:"success",result:"done"}]));
  await runVendor({...claude.options,provider:"claude",codeSession:true,attachedImages:[image]});
  const {argv,prompt}=claude.read();
  assert.equal(after(argv,"--input-format"),"stream-json");
  const content=JSON.parse(prompt).message.content;
  assert.equal(content[0].text,claude.options.prompt);
  assert.equal(content[1].source.data,image.toString("base64"));
  const codex=setup(t,script([completed]));
  await runVendor({...codex.options,codeSession:true,attachedImages:[image]});
  const path=after(codex.read().argv,"--image");
  assert.match(path,/switchyard-input-/);
  assert.equal(existsSync(path),false);
  await assert.rejects(runVendor({...codex.options,attachedImages:[image]}),/Invalid Code attachment/);
});

fixture('Native planning surfaces explicit output limits without treating partial text as a plan',async t=>{
  for(const provider of ['codex','claude']){
    const event=provider==='codex'?{...completed,finish_reason:'length'}:{type:'result',subtype:'success',result:'partial',stop_reason:'max_tokens'};
    const records=provider==='claude' ? [
      {type:'assistant',message:{stop_reason:'max_tokens',content:[{type:'text',text:'partial'}]}},
      {...event,stop_reason:null}
    ] : [event];
    const {options}=setup(t,script(records));
    const report=await runVendor({...options,provider,access:'read_only',codeSession:true,swarmRole:'planner'});
    assert.equal(report.cutoff,true);
    const worker=await runVendor({...options,provider,access:'full_access',codeSession:true,codeFullAccess:true,swarmRole:'worker',allowCutoff:true});
    assert.equal(worker.cutoff,true);
  }
});

for(const provider of ['codex','claude'])fixture(provider+' Code receives session evidence and a private MCP bridge',async t=>{
  const {runCode}=await import('../core/agent/code.mjs');
  const {options,read}=setup(t,script(provider==='claude'?[{type:'result',subtype:'success',result:'Done'}]:
    [{type:'item.completed',item:{type:'agent_message',text:'Done'}},completed]));
  await runCode({engine:{},source:{kind:'builtin',id:provider,command:options.command},
    cwd:options.cwd,system:'Inspect only.',access:'read_only',caps:{},
    recall:{id:'fixture',ranked:[{n:17,role:'user',kind:'Decision',text:'Lunar dial'}]}},
    {controller:new AbortController(),prompt:'Explain the previous decision.'});
  assert.match(read().prompt,/Lunar dial/);
  assert.match(read().argv.join(' '),/127\.0\.0\.1/);
});

fixture('Codex approval follows only unambiguous session reads on the private Code bridge',async t=>{
  const {connectionBridge}=await import('../core/agent/code-connections.mjs');
  const {sessionRecall}=await import('../core/agent/session-recall.mjs');
  const memory=sessionRecall({id:'fixture',ranked:[],read:async()=>[]},{},null,'hello');
  const custom=name=>({function:{name,parameters:{type:'object'},annotations:{readOnlyHint:true}}});
  const signal=new AbortController().signal;
  const {options,read}=setup(t,script([completed]));
  for(const [connection,expected] of [
    [{memory,tool:custom('switchyard'),workspace:{tools:[custom('edit_file')]}},['search_session','session_range']],
    [{memory,workspace:{tools:[custom('search_session')]}},['session_range']],
    [{memory:{...memory,call:async()=>'custom'}},[]],
    [{workspace:{tools:[custom('search_session'),custom('session_range')]}},[]],
    [{tool:custom('switchyard')},[]],
  ]){
    const server=await connectionBridge(connection,signal);
    t.after(()=>server.close());
    const response=await fetch(server.url,{method:'POST',headers:{authorization:'Bearer '+server.token},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    const {result}=await response.json();
    assert.deepEqual(result.tools.filter(tool=>tool.annotations).map(tool=>tool.name),expected);
    await runVendor({...options,codeSession:true,switchyardMcp:server});
    const {argv}=read();
    assert.ok(argv.includes('--strict-config') && argv.includes('--ignore-user-config'));
    assert.equal(after(argv,'-a'),'never');
    const policy=expected.length?',tools={'+expected.map(name=>name+'={approval_mode="approve"}').join(',')+'}':'';
    assert.deepEqual(argv.filter(arg=>arg.startsWith('mcp_servers') || arg.includes('approval_mode')),
      ['mcp_servers={switchyard={url="'+server.url+'",bearer_token_env_var="SWITCHYARD_VENDOR_TOKEN",required=true'+policy+'}}']);
    await assert.rejects(runVendor({...options,codeSession:true,switchyardMcp:{...server}}),/Invalid Code session/);
  }
});

fixture('unattended Codex can inspect its checkout and edit only its own assignment',async t=>{
  const {connectionBridge,swarmWorkspace}=await import('../core/agent/code-connections.mjs');
  const {options,read}=setup(t,script([completed]));
  const signal=new AbortController().signal;
  writeFileSync(join(options.cwd,'SPEC.md'),'input');
  for(const role of ['planner','reviewer','worker','repair','resolver']){
    const full=['worker','repair','resolver'].includes(role);
    const workspace=swarmWorkspace(options.cwd,signal,full?['output.md']:undefined);
    const bridge=await connectionBridge({workspace},signal);
    try {
      await runVendor({...options,codeSession:true,swarmRole:role,codeFullAccess:full,access:full?'full_access':'read_only',switchyardMcp:bridge});
      const policy=read().argv.find(arg=>arg.startsWith('mcp_servers='));
      const grants=Array.from(policy.matchAll(/(\w+)=\{approval_mode="approve"\}/g),m=>m[1]);
      assert.deepEqual(grants,['roots','list_files','read_file','search',...(full?['edit_file']:[])]);
      let id=0;
      async function call(name,args){
        const response=await fetch(bridge.url,{method:'POST',headers:{authorization:'Bearer '+bridge.token},
          body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
        return response.json();
      }
      assert.equal((await call('read_file',{path:'SPEC.md'})).result.content[0].text,'input');
      const denied=await call('edit_file',{path:'SPEC.md',before:'input',after:'unsafe'});
      assert.ok(denied.error || denied.result.isError);
      if(role==='worker')assert.match((await call('edit_file',{path:'output.md',before:'',after:'output'})).result.content[0].text,/Saved/);
    }finally{bridge.close();}
  }
  assert.equal(readFileSync(join(options.cwd,'SPEC.md'),'utf8'),'input');
  assert.equal(readFileSync(join(options.cwd,'output.md'),'utf8'),'output');
});

fixture('lookalike workspaces, mismatched checkouts and conflicting tools get no automatic edit grant',async t=>{
  const {connectionBridge,swarmWorkspace,swarmApprovals}=await import('../core/agent/code-connections.mjs');
  const {options,extra}=setup(t,script([completed]));
  const signal=new AbortController().signal;
  const workspace=swarmWorkspace(options.cwd,signal,['output.md']);
  for(const connection of [{workspace:{...workspace}},{workspace,tool:{function:{name:'edit_file'}}},{workspace:swarmWorkspace(options.cwd,signal,[])}]){
    const bridge=await connectionBridge(connection,signal);
    try{
      assert.ok(!swarmApprovals(bridge,options.cwd,'worker',true).includes('edit_file'));
      assert.deepEqual(swarmApprovals(bridge,extra,'worker',true),[]);
    }finally{bridge.close();}
  }
});
