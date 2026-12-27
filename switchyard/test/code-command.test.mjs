import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { codeCommands } from '../core/agent/code-command.mjs';

// Run disposable scripts through the host shell. Quoting the binary and script
// also exercises paths with spaces on Windows and Unix.
function project(t, source) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'sy code command-')));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  writeFileSync(join(cwd, 'check project.cjs'), source);
  const command = '"' + process.execPath + '" "check project.cjs"';
  const run = (options = {}) => codeCommands({cwd, ...options}).call('run_command', {command});
  return {cwd, run};
}

test('Code commands start in the selected project and filter the desktop environment and PATH', async t => {
  const {cwd,run} = project(t, `
    const {SWITCHYARD_VENDOR_TOKEN, OPENAI_API_KEY, SWITCHYARD_HOME, PATH, GIT_TERMINAL_PROMPT} = process.env;
    require('node:fs').writeFileSync('checked.json', JSON.stringify({
      SWITCHYARD_VENDOR_TOKEN, OPENAI_API_KEY, SWITCHYARD_HOME, PATH, GIT_TERMINAL_PROMPT
    }));
    console.log('\\x1b[32mready\\x1b[0m');
  `);
  const keys = ['SWITCHYARD_VENDOR_TOKEN','OPENAI_API_KEY','SWITCHYARD_HOME'];
  for (const key of keys) {
    const original = process.env[key];
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
    process.env[key] = 'synthetic-test-value';
  }
  const bin = dirname(process.execPath);
  const result = await run({PATH:['', '.', cwd, join(cwd,'bin'), bin].join(delimiter)});
  assert.match(result, /^\$ .*check project\.cjs"\nExit 0\nready$/);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd,'checked.json'),'utf8')), {PATH:bin,GIT_TERMINAL_PROMPT:'0'});
});

test('Code commands expose the failing status and stderr', async t => {
  const {run} = project(t, "console.error('check failed'); process.exitCode = 7;");
  await assert.rejects(run(), /Exit 7\ncheck failed/);
});

test('Code commands retain both ends of long output and stop excessive output', async t => {
  const {run} = project(t, "console.log('start' + 'x'.repeat(20000) + 'end');");
  const result = await run();
  assert.ok(result.length < 15000);
  assert.match(result, /startx+\n\[output clipped\]\nx+end$/);
  const flood = project(t, "const chunk = 'x'.repeat(65536); for (let i=0; i<513; i++) process.stdout.write(chunk);");
  await assert.rejects(flood.run(), error => {
    assert.match(error.message, /exceeded the output limit/);
    assert.ok(error.message.length < 15000);
    return true;
  });
});

test('Code rejects malformed calls, invalid time limits and pre-cancelled commands before launch', async t => {
  const {cwd, run} = project(t, "require('node:fs').writeFileSync('ran','yes');");
  for (const timeoutMs of [0, 1.5, 120001]) assert.throws(() => codeCommands({cwd,timeoutMs}), /timeout/);
  const tool = codeCommands({cwd});
  assert.deepEqual(tool.tools.map(t => t.function.name), ['run_command']);
  for (const args of [{}, {command:'  '}, {command:'x\0y'}, {command:'x'.repeat(16385)}, {command:'echo ok',cwd}]) {
    await assert.rejects(tool.call('run_command',args), /Invalid shell command/);
  }
  await assert.rejects(tool.call('other',{command:'echo ok'}), /Unknown command tool/);
  await assert.rejects(run({signal:AbortSignal.abort(new Error('Stopped before launch'))}), /Stopped before launch/);
  assert.equal(existsSync(join(cwd,'ran')),false);
});

test('Code times out commands and cancels a running process tree on Stop', async t => {
  const blocked = project(t, 'setTimeout(() => {},5000);');
  await assert.rejects(blocked.run({timeoutMs:100}), /Command timed out/);
  const {cwd,run} = project(t, `
    require('node:child_process').spawn(process.execPath, ['child.cjs'], {stdio:'inherit'});
  `);
  writeFileSync(join(cwd,'child.cjs'), `
    const fs = require('node:fs');
    fs.writeFileSync('ready','yes');
    setTimeout(() => fs.writeFileSync('late','yes'), 900);
  `);
  const controller = new AbortController();
  const stop = new Error('Stopped by the founder');
  const pending = assert.rejects(run({signal:controller.signal,timeoutMs:10000}), err => err === stop);
  const ready = join(cwd,'ready');
  for (let i = 0; i < 300 && !existsSync(ready); i++) await delay(15);
  controller.abort(stop);
  await pending;
  assert.ok(existsSync(ready), 'Child process started before Stop');
  await delay(950);
  assert.equal(existsSync(join(cwd,'late')), false, 'Child process must stop with its parent');
});

test('Code will not run a command in a replacement project directory', async t => {
  const {cwd} = project(t, '');
  const commands = codeCommands({cwd});
  renameSync(cwd, cwd + '-moved');
  t.after(() => rmSync(cwd + '-moved', {recursive:true, force:true}));
  mkdirSync(cwd);
  await assert.rejects(commands.call('run_command', {command:'echo test'}), /folder has moved/);
});
