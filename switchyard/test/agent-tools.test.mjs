import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  symlinkSync, writeFileSync, chmodSync, renameSync } from 'node:fs';
import { workspaceTools } from '../core/agent/tools.mjs';

function workspace(t) {
  const home = mkdtempSync(join(tmpdir(), 'sy-agent-files-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const roots = { role: join(home, 'agent'), repo: join(home, 'my repo') };
  for (const path of Object.values(roots)) mkdirSync(path);
  const use = options => workspaceTools({ roots, access: 'workspace_write', ...options });
  const path = filename => join(roots.role, filename);
  const put = (filename, body) => {
    const p = path(filename);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
    return p;
  };
  return { ...use(), use, home, roots, path, put };
}

test('workspace selection, Unicode paths and line windows work in read-only mode', async t => {
  const { put, roots } = workspace(t);
  put('résumé/index.js', 'a\nb\nc\nd');
  writeFileSync(join(roots.repo, 'file.js'), 'repo');
  const { tools, call } = workspaceTools({ roots });
  assert.deepEqual(tools.map(t => t.function.name), ['roots', 'list_files', 'read_file', 'check_syntax', 'search']);
  assert.deepEqual(JSON.parse(await call('roots', {})), ['role', 'repo']);
  assert.equal((await call('list_files', {})).normalize(), 'résumé/');
  assert.equal(await call('read_file', { path: 'résumé/index.js', start: 2, count: 2 }), 'b\nc\n[More at line 4]');
  assert.equal(await call('read_file', { root: 'repo', path: 'file.js' }), 'repo');
  if (process.platform === 'win32') assert.equal(await call('read_file', { path: 'résumé\\index.js' }), 'a\nb\nc\nd');
  await assert.rejects(call('read_file', { root: '__proto__', path: 'x' }), /Unknown workspace/);
  await assert.rejects(call('edit_file', { path: 'new', before: '', after: 'blocked' }), /not allowed/);
  await assert.rejects(call('undo_edit', { path: 'résumé/index.js' }), /not allowed/);
  await assert.rejects(call('shell', { path: 'missing' }), /not allowed/);
});

test('protected, absolute, Windows device and ambiguous paths cannot be read or created', async t => {
  const { call, put, path } = workspace(t);
  put('.git/config', 'secret');
  put('.ENV.dev', 'secret');
  put('notes.txt', 'allowed');
  for (const name of ['../outside', path('notes.txt'), '/tmp/file', '//server/share', 'C:\\Users\\person', 'C:child',
    'notes.txt:stream', 'C:/Windows', 'folder/../notes.txt', 'a//b', 'name.', 'trailing ', 'x\nfile',
    'nul', 'LPT2.txt', 'com1', 'AUX.txt', 'conin$', 'CONOUT$', '.git/config', '.ENV.dev', '.npmrc',
    '.ssh/id_rsa', '.codex/config.toml', '.claude.json', 'node_modules/lib', 'server.pem', 'vault.pfx']) {
    await assert.rejects(call('read_file', { path: name }), /Invalid path|Protected path/, name);
    await assert.rejects(call('edit_file', { path: name, before: '', after: 'oops' }), /Invalid path|Protected path/, name);
  }
  assert.equal(await call('list_files', {}), 'notes.txt');
  assert.equal(await call('search', { query: 'secret' }), 'No matches');
});

test('links and binary, malformed UTF-8 and oversized files stay out of reads and literal searches', async t => {
  const { call, put, home, path } = workspace(t);
  const target = join(home, 'outside', 'value');
  mkdirSync(dirname(target));
  writeFileSync(target, 'private');
  symlinkSync(dirname(target), path('link'), process.platform === 'win32' ? 'junction' : 'dir');
  linkSync(target, path('hard'));
  put('bytes', Buffer.from([0x66, 0xff]));
  put('binary', 'private\0text');
  put('large', Buffer.alloc(512 * 1024 + 1, 97));
  put('docs/literal.txt', 'a.b\naxb\nanother a.b');
  for (const file of ['link/value', 'hard', 'bytes', 'binary', 'large']) await assert.rejects(call('read_file', { path: file }));
  await assert.rejects(call('edit_file', { path: 'link/new', before: '', after: 'oops' }), /links/);
  await assert.rejects(call('edit_file', { path: 'hard', before: '', after: 'oops' }), /links/);
  assert.equal(await call('search', { query: 'private' }), 'No matches');
  assert.equal(await call('search', { query: 'a.b' }), 'docs/literal.txt:1 a.b\ndocs/literal.txt:3 another a.b');
  assert.equal(readFileSync(target, 'utf8'), 'private');
  assert.equal(existsSync(join(home, 'outside', 'new')), false);
});

test('exact replacement preserves literal text, BOM, CRLF and permissions through repeated undo', async t => {
  const { call, put } = workspace(t);
  const path = 'script.txt', contents = '\ufeffhello\r\ntwo two\r\n';
  const p = put(path, contents);
  if (process.platform !== 'win32') chmodSync(p, 0o775);
  const edit = (before, after) => call('edit_file', { path, before, after });
  await assert.rejects(edit('hello', 'first'), /Read the latest/);
  assert.equal(await call('read_file', { path }), contents);
  await assert.rejects(edit('two', 'other'), /exactly one/);
  await assert.rejects(edit('nonexistent', 'other'), /exactly one/);
  await edit('hello', '$&literal');
  const first = '\ufeff$&literal\r\ntwo two\r\n';
  assert.equal(readFileSync(p, 'utf8'), first);
  await edit('literal', 'second');
  assert.match(readFileSync(p, 'utf8'), /\$&second/);
  await call('undo_edit', { path });
  assert.equal(readFileSync(p, 'utf8'), first);
  await call('undo_edit', { path });
  assert.equal(readFileSync(p, 'utf8'), contents);
  if (process.platform !== 'win32') assert.equal(statSync(p).mode & 0o777, 0o775);
  await assert.rejects(call('undo_edit', { path }), /No unchanged/);
});

test('creating a new file does not overwrite an existing file and undo may only remove this run’s creation', async t => {
  const { call, roots } = workspace(t);
  const spec = { root: 'repo', path: 'new.txt' }, p = join(roots.repo, spec.path);
  const create = () => call('edit_file', { ...spec, before: '', after: 'hello' });
  await create();
  await assert.rejects(create(), /exactly one/);
  assert.equal(await call('read_file', spec), 'hello');
  await call('undo_edit', spec);
  assert.equal(existsSync(p), false);
  await create();
  const replacement = join(roots.repo, 'other.txt');
  writeFileSync(replacement, 'hello');
  renameSync(replacement, p);
  await assert.rejects(call('undo_edit', spec));
  assert.equal(readFileSync(p, 'utf8'), 'hello');
});

test('two readers cannot overwrite each other and rollback refuses externally changed files even after rereading', async t => {
  const { use, put } = workspace(t);
  const path = 'same.txt', p = put(path, 'original');
  const first = use(), second = use();
  await Promise.all([first, second].map(x => x.call('read_file', { path })));
  const outcomes = await Promise.allSettled([first, second].map((x,i) =>
    x.call('edit_file', { path, before: 'original', after: 'change ' + i })));
  assert.equal(outcomes.filter(x => x.status === 'fulfilled').length, 1);
  writeFileSync(p, 'user edit');
  for (const run of [first, second]) {
    await assert.rejects(run.call('edit_file', { path, before: 'user edit', after: 'clobber' }), /Read the latest/);
    await run.call('read_file', { path });
    await assert.rejects(run.call('undo_edit', { path }), /No unchanged/);
  }
  assert.equal(readFileSync(p, 'utf8'), 'user edit');
});

test('invalid syntax never touches the original and checking valid source never executes it', async t => {
  const { call, roots, put, home } = workspace(t);
  const path = 'module.mjs', original = 'export const a = 1;';
  const p = put(path, original);
  await call('read_file', { path });
  const edit = after => call('edit_file', { path, before: original, after });
  await assert.rejects(edit('export const =;'), /Syntax check failed/);
  await assert.rejects(edit('x'.repeat(512 * 1024 + 1)), /too large/);
  await assert.rejects(call('edit_file', { path: 'bad.json', before: '', after: '{"oops"}' }));
  assert.equal(readFileSync(p, 'utf8'), original);
  assert.deepEqual(readdirSync(roots.role), ['module.mjs']);
  const marker = join(home, 'never created');
  const source = 'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ', "oops");';
  assert.match(await edit(source), /syntax checked/);
  assert.equal(existsSync(marker), false);
  await call('undo_edit', { path });
  assert.equal(readFileSync(p, 'utf8'), original);
});

test('abort blocks future changes and leaves no staging file', async t => {
  const { put, use, roots } = workspace(t);
  const path = 'script.cjs', p = put(path, 'let x = 1;');
  const controller = new AbortController();
  const { call } = use({ signal: controller.signal });
  await call('read_file', { path });
  const pending = call('edit_file', { path, before: '1', after: '2' });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(call('undo_edit', { path }), { name: 'AbortError' });
  assert.equal(readFileSync(p, 'utf8'), 'let x = 1;');
  assert.deepEqual(readdirSync(roots.role), [path]);
});

test('create directories only in granted roots and check syntax without running project code', async t=>{
  const {call,use,put}=workspace(t);
  const ro=use({access:'read_only'});
  await assert.rejects(ro.call('create_directory',{path:'lib'}),/not allowed/);
  await assert.rejects(call('create_directory',{path:'../outside'}));
  await assert.rejects(call('create_directory',{path:'.git'}));
  assert.equal(await call('create_directory',{path:'lib'}),'Created lib');
  await call('edit_file',{path:'lib/test.mjs',before:'',after:'throw Error("do not execute")'});
  assert.match(await ro.call('check_syntax',{path:'lib/test.mjs'}),/passed/);
  put('lib/broken.js','const =');
  await assert.rejects(ro.call('check_syntax',{path:'lib/broken.js'}),/Syntax check failed/);
});

test('assigned worker outputs can create parents without following links or expanding to other paths',async t=>{
  const {use,path,roots}=workspace(t);
  const {call}=use({workerFiles:['src/game/main.ts','link/bad.ts']});
  assert.match(await call('read_file',{path:'src/game/main.ts'}),/does not exist/);
  const create=path=>call('edit_file',{path,before:'',after:'export {}'});
  await create('src/game/main.ts');
  assert.equal(readFileSync(path('src/game/main.ts'),'utf8'),'export {}');
  await assert.rejects(create('elsewhere/bad.ts'),/outside assignment/);
  await assert.rejects(create('src/game/main.test.ts'),/outside assignment/);
  assert.equal(existsSync(path('src/game/main.test.ts')),false);
  symlinkSync(roots.repo,path('link'),'dir');
  await assert.rejects(create('link/bad.ts'),/links/);
  assert.equal(existsSync(join(roots.repo,'bad.ts')),false);
});
