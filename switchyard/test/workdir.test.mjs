// The shared work area (core/workdir.mjs) with real git, on local stand-ins only: a scratch "code root" whose repo's
// origin is a local bare repo standing in for GitHub, a non-git folder, and a scratch work root. No network, nothing
// outside switchyard/.tmp.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SWITCHYARD } from './helpers.mjs';
import { NO_PUSH, checkoutRepos, cleanWork, pushTaskBranch } from '../core/workdir.mjs';

mkdirSync(join(SWITCHYARD, '.tmp'), { recursive: true });
const root = mkdtempSync(join(SWITCHYARD, '.tmp', 'test-work-'));
after(() => rmSync(root, { recursive: true, force: true }));
const code = join(root, 'code'), work = join(root, 'work'), github = join(root, 'github', 'app.git');
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@v', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@v' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
const gitFails = (cwd, ...args) => { try { execFileSync('git', args, { cwd, env, stdio: 'pipe' }); return false; } catch { return true; } };
const app = join(code, 'app'), wapp = join(work, 'app');
mkdirSync(app, { recursive: true }); mkdirSync(join(root, 'github'));
git(join(root, 'github'), 'init', '-q', '--bare', '-b', 'main', 'app.git');
git(app, 'init', '-q', '-b', 'main'); writeFileSync(join(app, 'a.txt'), 'v1\n'); git(app, 'add', '-A'); git(app, 'commit', '-qm', 'v1');
git(app, 'remote', 'add', 'origin', github); git(app, 'push', '-q', 'origin', 'main');
const refsOf = (dir) => git(dir, 'for-each-ref', '--format=%(refname) %(objectname)');
const appRefs0 = refsOf(app);
const task = (id, status = 'in_progress') => ({ id, status });

test('checkout: one clone per repo, origin renamed source (no push), upstream = the GitHub remote, a branch per task', async () => {
  const [c] = await checkoutRepos({ repos: ['app'], taskId: 'T-AAAAAA', workRoot: work, codeRoot: code });
  assert.deepEqual([c.dir, c.branch, c.created], [wapp, 'switchyard/T-AAAAAA', true]);
  assert.ok(existsSync(join(work, '.cache')), 'the shared build cache exists after the first checkout (a sandbox drops a non-existent writable root)');
  assert.equal(git(wapp, 'branch', '--show-current'), 'switchyard/T-AAAAAA');
  assert.equal(git(wapp, 'rev-parse', 'HEAD'), git(app, 'rev-parse', 'HEAD'), 'starts from what the original has checked out');
  assert.equal(git(wapp, 'remote', 'get-url', 'source'), app);
  assert.equal(git(wapp, 'remote', 'get-url', '--push', 'source'), NO_PUSH);
  assert.equal(git(wapp, 'remote', 'get-url', 'upstream'), github);
  assert.ok(gitFails(wapp, 'remote', 'get-url', 'origin'), 'no origin: nothing pushes into the protected tree by default');
  assert.match(readFileSync(join(wapp, '.git', 'info', 'exclude'), 'utf8'), /^node_modules\/$/m);
  // A second task: same folder, its own branch. The first task's uncommitted work is stashed under its branch; the
  // shared node_modules stays.
  writeFileSync(join(wapp, 'a.txt'), 'v1\nwip of A\n'); writeFileSync(join(wapp, 'new-in-a.txt'), 'x\n');
  mkdirSync(join(wapp, 'node_modules', 'dep'), { recursive: true }); writeFileSync(join(wapp, 'node_modules', 'dep', 'i.js'), '1');
  const [b] = await checkoutRepos({ repos: ['app'], taskId: 'T-BBBBBB', workRoot: work, codeRoot: code });
  assert.equal(b.dir, wapp); assert.equal(git(wapp, 'branch', '--show-current'), 'switchyard/T-BBBBBB');
  assert.equal(readFileSync(join(wapp, 'a.txt'), 'utf8'), 'v1\n'); assert.ok(!existsSync(join(wapp, 'new-in-a.txt')));
  assert.ok(existsSync(join(wapp, 'node_modules', 'dep', 'i.js')), 'one node_modules per repo folder, kept across branches');
  assert.match(git(wapp, 'stash', 'list'), /switchyard-stash switchyard\/T-AAAAAA/);
  // Pushing into the protected tree fails; pushing to upstream (the local GitHub stand-in) works.
  writeFileSync(join(wapp, 'b.txt'), 'B\n'); git(wapp, 'add', 'b.txt'); git(wapp, 'commit', '-qm', 'B work');
  assert.ok(gitFails(wapp, 'push', 'source', 'switchyard/T-BBBBBB'), 'push to source is refused');
  git(wapp, 'push', '-q', 'upstream', 'switchyard/T-BBBBBB');
  assert.equal(git(github, 'rev-parse', 'switchyard/T-BBBBBB'), git(wapp, 'rev-parse', 'HEAD'));
  // Back to A: its work comes back.
  await checkoutRepos({ repos: ['app'], taskId: 'T-AAAAAA', workRoot: work, codeRoot: code });
  assert.equal(readFileSync(join(wapp, 'a.txt'), 'utf8'), 'v1\nwip of A\n'); assert.ok(existsSync(join(wapp, 'new-in-a.txt')));
  assert.doesNotMatch(git(wapp, 'stash', 'list'), /T-AAAAAA/);
  // The original was never written: same refs, clean tree.
  assert.equal(refsOf(app), appRefs0); assert.equal(git(app, 'status', '--porcelain'), '');
  // The live source moves on: a new task's branch starts from its new HEAD (the clone is not re-made).
  writeFileSync(join(app, 'a.txt'), 'v2\n'); git(app, 'commit', '-qam', 'v2');
  const [cc] = await checkoutRepos({ repos: ['app'], taskId: 'T-CCCCCC', workRoot: work, codeRoot: code });
  assert.equal(cc.created, true); assert.equal(git(wapp, 'rev-parse', 'HEAD'), git(app, 'rev-parse', 'HEAD'));
  await assert.rejects(checkoutRepos({ repos: ['nope'], taskId: 'T-CCCCCC', workRoot: work, codeRoot: code, remotes: () => [] }), /no repo "nope"/);
  await assert.rejects(checkoutRepos({ repos: ['../x'], taskId: 'T-CCCCCC', workRoot: work, codeRoot: code }), /not a repo name/);
});

test('checkout: a folder that is not a git repo is copied once without secrets or build output, on a source branch', async () => {
  const docs = join(code, 'docs');
  mkdirSync(join(docs, 'site', 'node_modules'), { recursive: true }); mkdirSync(join(docs, 'dist'));
  writeFileSync(join(docs, 'site', 'index.md'), '# docs\n'); writeFileSync(join(docs, '.env.local'), 'SECRET=1\n');
  writeFileSync(join(docs, 'site', 'node_modules', 'x.js'), '1'); writeFileSync(join(docs, 'dist', 'out.html'), '<p>');
  const [d] = await checkoutRepos({ repos: ['docs'], taskId: 'T-DDDDDD', workRoot: work, codeRoot: code });
  assert.equal(git(d.dir, 'branch', '--show-current'), 'switchyard/T-DDDDDD');
  assert.ok(existsSync(join(d.dir, 'site', 'index.md')));
  for (const p of ['.env.local', 'dist', join('site', 'node_modules')]) assert.ok(!existsSync(join(d.dir, p)), `${p} is not copied`);
  assert.equal(git(d.dir, 'rev-parse', 'switchyard/T-DDDDDD'), git(d.dir, 'rev-parse', 'source'));
  assert.ok(!existsSync(join(docs, '.git')), 'the original folder is untouched');
});

test('cleaner: merged branches of finished tasks go; open, unmerged, current and held ones stay; stale caches go', async () => {
  // T-BBBBBB's work reaches the live source (merged upstream and pulled into the original); the next checkout fetches it.
  git(app, 'pull', '-q', '--no-rebase', '--no-edit', github, 'switchyard/T-BBBBBB');
  await checkoutRepos({ repos: ['app'], taskId: 'T-EEEEEE', workRoot: work, codeRoot: code });   // fetches source; current = T-E
  git(wapp, 'branch', 'switchyard/T-FFFFFF', 'switchyard/T-BBBBBB');   // merged too, but its task is still open
  // T-GGGGGG: done, with a commit that reached neither source nor upstream.
  git(wapp, 'switch', '-q', '-c', 'switchyard/T-GGGGGG'); writeFileSync(join(wapp, 'g.txt'), 'g\n'); git(wapp, 'add', 'g.txt'); git(wapp, 'commit', '-qm', 'G'); git(wapp, 'switch', '-q', 'switchyard/T-EEEEEE');
  const snap = { tasks: [task('T-AAAAAA', 'done'), task('T-BBBBBB', 'done'), task('T-CCCCCC', 'cancelled'), task('T-EEEEEE', 'done'), task('T-FFFFFF'), task('T-GGGGGG', 'done')] };
  const cache = join(work, '.cache');
  for (const p of ['cargo/app', 'cargo/gone', 'npm/_cacache']) mkdirSync(join(cache, p), { recursive: true });
  const old = new Date(Date.now() - 20 * 86_400_000); utimesSync(join(cache, 'npm', '_cacache'), old, old);
  const held = await cleanWork({ snap, held: (r) => r === 'app', workRoot: work });
  assert.deepEqual(held.branches, [], 'a repo a live run holds is left alone');
  const r = await cleanWork({ snap, workRoot: work });
  const branches = git(wapp, 'branch', '--format=%(refname:short)').split('\n');
  assert.ok(r.branches.includes('app:switchyard/T-BBBBBB') && r.branches.includes('app:switchyard/T-CCCCCC'), JSON.stringify(r));
  assert.ok(!branches.includes('switchyard/T-BBBBBB') && !branches.includes('switchyard/T-CCCCCC'));
  assert.ok(branches.includes('switchyard/T-AAAAAA'), 'a branch with work stashed under it stays');
  assert.ok(branches.includes('switchyard/T-GGGGGG'), 'an unmerged branch stays (git branch -d)');
  assert.ok(branches.includes('switchyard/T-EEEEEE'), 'the branch checked out stays');
  assert.ok(branches.includes('switchyard/T-FFFFFF'), 'an open task keeps its branch');
  assert.deepEqual([...held.caches, ...r.caches].sort(), [join(cache, 'cargo', 'gone'), join(cache, 'npm', '_cacache')], 'a stale cache, and the build output of a repo that is gone');
  assert.ok(existsSync(join(cache, 'cargo', 'app')));
  assert.deepEqual(r.errors, []);
});

test('checkout from GitHub: a repo this computer does not have is cloned from the first org that has it; upstream pushes', async () => {
  const w2 = join(root, 'work-gh');
  const remotes = (repo) => [join(root, 'github', `missing-${repo}.git`), join(root, 'github', `${repo}.git`)];
  const [r] = await checkoutRepos({ repos: ['app'], taskId: 'T-GGGGGG', workRoot: w2, codeRoot: join(root, 'no-code-here'), remotes });
  assert.equal(r.branch, 'switchyard/T-GGGGGG'); assert.ok(r.created);
  assert.equal(readFileSync(join(w2, 'app', 'a.txt'), 'utf8'), 'v1\n');
  assert.deepEqual(git(join(w2, 'app'), 'remote').split('\n'), ['upstream']);
  writeFileSync(join(w2, 'app', 'b.txt'), 'x\n'); git(join(w2, 'app'), 'add', '-A'); git(join(w2, 'app'), 'commit', '-qm', 'b');
  git(join(w2, 'app'), 'push', '-q', 'upstream', 'switchyard/T-GGGGGG');
  assert.match(git(github, 'branch', '--list', 'switchyard/T-GGGGGG'), /T-GGGGGG/);
  // a second task branches from GitHub's default branch, not from the first task's work
  const [r2] = await checkoutRepos({ repos: ['app'], taskId: 'T-HHHHHH', workRoot: w2, codeRoot: join(root, 'no-code-here'), remotes });
  assert.ok(r2.created); assert.ok(!existsSync(join(w2, 'app', 'b.txt')));
});

test('push after a run: the task branch goes to GitHub (upstream), never forced, only when it has new commits', async () => {
  const w3 = join(root, 'work-push');
  const remotes = (repo) => [join(root, 'github', `${repo}.git`)];
  await checkoutRepos({ repos: ['app'], taskId: 'T-PPPPPP', workRoot: w3, codeRoot: join(root, 'none'), remotes });
  const d = join(w3, 'app');
  writeFileSync(join(d, 'p.txt'), 'p\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'p');
  const [r] = await pushTaskBranch({ repos: ['app'], taskId: 'T-PPPPPP', workRoot: w3 });
  assert.ok(r.ok, r.note); assert.match(r.note, /pushed switchyard\/T-PPPPPP/);
  assert.equal(git(github, 'rev-parse', 'switchyard/T-PPPPPP'), git(d, 'rev-parse', 'HEAD'));
  assert.match((await pushTaskBranch({ repos: ['app'], taskId: 'T-PPPPPP', workRoot: w3 }))[0].note, /already on GitHub/);
  // history rewritten locally: the push is refused, not forced
  git(d, 'commit', '-q', '--amend', '-m', 'p2');
  const [bad] = await pushTaskBranch({ repos: ['app'], taskId: 'T-PPPPPP', workRoot: w3 });
  assert.equal(bad.ok, false);
  assert.notEqual(git(github, 'rev-parse', 'switchyard/T-PPPPPP'), git(d, 'rev-parse', 'HEAD'));
});
