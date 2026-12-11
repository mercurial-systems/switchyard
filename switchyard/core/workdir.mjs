// The shared work area (no copy of the code per task, which would fill the disk): one working folder
// per repo, <WORK_ROOT>/<repo>, cloned once from the protected tree under CODE_ROOT; tasks take turns in it, each on its
// own branch (switchyard/<taskId>), switched in place; build output is shared in <WORK_ROOT>/.cache. Who holds a repo is
// derived from the record (core/queue.mjs repoHolder: the live code run of a task that names it), so a crashed run
// never leaves a stale lock. Node built-ins only.
import { execFile } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { REPO_RE } from './rules.mjs';

/** Company code: protected working trees, one folder per repo, read-only for every agent (agents change code only in the
 * shared folders). $SWITCHYARD_CODE_ROOT, else ~/Documents/switchyard-code. */
export const CODE_ROOT = resolve(process.env.SWITCHYARD_CODE_ROOT || join(homedir(), 'Documents', 'switchyard-code'));
/** The shared work area: $SWITCHYARD_WORK_ROOT (scratch runs set it: tests, a test window), else ~/Documents/switchyard-work. */
export const WORK_ROOT = process.env.SWITCHYARD_WORK_ROOT || join(homedir(), 'Documents', 'switchyard-work');
export const cacheDir = (workRoot = WORK_ROOT) => join(workRoot, '.cache');
export const branchOf = (taskId) => `switchyard/${taskId}`;
export const NO_PUSH = 'no-push-into-the-protected-tree';
const STASH = (branch) => `switchyard-stash ${branch}`;
// ponytail: never copied into a non-git snapshot (secrets, build output).
const SKIP = (name) => name === '.git' || name === 'node_modules' || name === 'dist' || name.startsWith('.env');

const git = (cwd, args, { env = {} } = {}) => new Promise((ok, no) => execFile('git', args, {
  cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...env }, maxBuffer: 16 << 20, timeout: 30 * 60_000,
}, (e, out, err) => (e ? no(new Error(`git ${args.join(' ')}: ${String(err || e.message).trim().split('\n').at(-1)}`)) : ok(String(out).trim()))));
// Reads of the protected original only (never status, which can rewrite its index).
const readOriginal = (src, args) => git(src, args).catch(() => '');
const SNAPSHOT_AUTHOR = ['-c', 'user.name=Switchyard', '-c', 'user.email=switchyard@switchyard.invalid'];

/** Free space (GB) on the volume that holds workRoot (its nearest existing folder). */
export function freeGb(workRoot = WORK_ROOT) {
  let p = workRoot; while (!existsSync(p) && dirname(p) !== p) p = dirname(p);
  const s = statfsSync(p); return Math.floor((s.bavail * s.bsize) / 1e9);
}

/** The first-time setup of one repo's shared folder: a clone with `origin` renamed `source` (fetch only, its push URL
 * disabled, so nothing can push into the protected tree) and the original's GitHub remote as `upstream`. A folder that
 * is not a git repo is copied once (without .git, .env*, node_modules, dist) and committed on a `source` branch. */
async function setup(src, dir) {
  if (!existsSync(src)) throw new Error(`repo source missing: ${src} does not exist`);
  mkdirSync(dirname(dir), { recursive: true });
  try {
    if (existsSync(join(src, '.git'))) {
      await git(dirname(dir), ['clone', '-q', '--no-local', src, dir]);
      await git(dir, ['remote', 'rename', 'origin', 'source']);
      await git(dir, ['remote', 'set-url', '--push', 'source', NO_PUSH]);
      const up = await readOriginal(src, ['remote', 'get-url', 'origin']);
      if (up) await git(dir, ['remote', 'add', 'upstream', up]);
    } else {
      cpSync(src, dir, { recursive: true, filter: (p) => !SKIP(basename(p)) });
      await git(dir, ['init', '-q', '-b', 'source']);
      await git(dir, ['add', '-A']);
      await git(dir, [...SNAPSHOT_AUTHOR, 'commit', '-qm', `switchyard: snapshot of ${src} (not a git repo; refresh changed files as your branch's first commit)`]);
    }
    // One node_modules per repo folder, kept across branches and never stashed or committed.
    appendFileSync(join(dir, '.git', 'info', 'exclude'), '\n# Switchyard: shared by every task branch\nnode_modules/\n');
  } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
}

/**
 * Put each of a task's repos on its branch, in place: <workRoot>/<repo> on switchyard/<taskId>. Clones a repo the first time
 * (setup). Uncommitted work another task left is stashed under that task's branch name and comes back when that task
 * returns; a new branch starts from what the original has checked out now (the live source, read from the protected
 * tree, which is never written). The caller holds the repos (pumpRuns checks repoHolder first).
 * Returns [{ repo, dir, branch, created }].
 */
/** The GitHub owners (organisations or users) a repo name is looked up in when it has no folder under CODE_ROOT:
 * $SWITCHYARD_GITHUB_ORGS, a comma-separated list; none by default. */
export const GITHUB_ORGS = (process.env.SWITCHYARD_GITHUB_ORGS ?? '').split(',').map((s) => s.trim()).filter((s) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(s));
export const githubRemotes = (repo) => GITHUB_ORGS.map((o) => `https://github.com/${o}/${repo}.git`);
/** The first remote that has the repo (git ls-remote through the gh credential helper), or null. */
async function findRemote(repo, remotes) {
  for (const url of remotes(repo)) { if (await git(tmpdirOk(), ['ls-remote', '--exit-code', '-q', url, 'HEAD']).then(() => true, () => false)) return url; }
  return null;
}
const tmpdirOk = () => homedir();
/** A shared folder cloned from GitHub: `upstream` is the GitHub remote (fetch and push of task branches). */
async function setupFromGithub(url, dir) {
  mkdirSync(dirname(dir), { recursive: true });
  try {
    await git(dirname(dir), ['clone', '-q', '--origin', 'upstream', url, dir]);
    appendFileSync(join(dir, '.git', 'info', 'exclude'), '\n# Switchyard: shared by every task branch\nnode_modules/\n');
  } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
}

export async function checkoutRepos({ repos = [], taskId, workRoot = WORK_ROOT, codeRoot = CODE_ROOT, remotes = githubRemotes }) {
  const out = [];
  // The shared build cache is a writable root of every code run (runtime.mjs workRoots); the sandbox drops a root that
  // does not exist yet, so the first run on a clean work area could not write npm/cargo output. Ensure it up front.
  if (repos.length) mkdirSync(cacheDir(workRoot), { recursive: true });
  for (const repo of repos) {
    if (!REPO_RE.test(repo)) throw new Error(`not a repo name: "${repo}"`);
    const src = join(codeRoot, repo), dir = join(workRoot, repo), branch = branchOf(taskId);
    const fresh = !existsSync(join(dir, '.git'));
    const local = existsSync(src) && statSync(src).isDirectory();
    if (fresh) {
      if (local) await setup(src, dir);
      else {
        const url = await findRemote(repo, remotes);
        if (!url) throw new Error(`no repo "${repo}" under ${codeRoot}${GITHUB_ORGS.length ? ` or on GitHub (${GITHUB_ORGS.join(', ')})` : ' (name GitHub owners to look in with SWITCHYARD_GITHUB_ORGS)'}`);
        await setupFromGithub(url, dir);
      }
    }
    // A folder cloned from GitHub has no `source` remote: new branches start from GitHub's default branch.
    const rems = (await git(dir, ['remote']).catch(() => '')).split('\n');
    const viaGithub = rems.includes('upstream') && !rems.includes('source');
    const current = await git(dir, ['branch', '--show-current']);
    let created = false;
    if (current !== branch) {
      if (await git(dir, ['status', '--porcelain'])) await git(dir, ['stash', 'push', '-q', '-u', '-m', STASH(current || 'detached')]);
      if (await git(dir, ['branch', '--list', branch])) await git(dir, ['switch', '-q', branch]);
      else {
        const viaGit = !viaGithub && existsSync(join(src, '.git'));
        if (viaGithub) { await git(dir, ['fetch', '-q', 'upstream']); await git(dir, ['fetch', '-q', 'upstream', 'HEAD']); }
        else if (viaGit) { await git(dir, ['fetch', '-q', 'source']); await git(dir, ['fetch', '-q', 'source', 'HEAD']); }   // tracking refs, then FETCH_HEAD = its HEAD alone
        await git(dir, ['switch', '-q', '-c', branch, viaGithub || viaGit ? 'FETCH_HEAD' : 'source']);
        created = true;
      }
      const stash = (await git(dir, ['stash', 'list', '--format=%gd\t%s'])).split('\n').find((l) => l.endsWith(`: ${STASH(branch)}`));
      if (stash) await git(dir, ['stash', 'pop', '-q', stash.split('\t')[0]]);
    }
    out.push({ repo, dir, branch, created: created || fresh });
  }
  return out;
}

/**
 * Push a task's branch to GitHub after its run: agents commit in the sandbox, which cannot reach the
 * keychain that holds the GitHub login, so the Switchyard (outside it) pushes switchyard/<taskId> of each repo folder
 * that has an `upstream` remote. Never forced: a rejected push is reported, not overwritten. Only the task's own
 * branch, only when it has commits GitHub does not. Returns [{ repo, ok, note }].
 */
export async function pushTaskBranch({ repos = [], taskId, workRoot = WORK_ROOT }) {
  const out = [], branch = branchOf(taskId);
  for (const repo of repos) {
    const dir = join(workRoot, repo);
    if (!REPO_RE.test(repo) || !existsSync(join(dir, '.git'))) continue;
    try {
      if (!(await git(dir, ['remote'])).split('\n').includes('upstream')) continue;
      if (!(await git(dir, ['branch', '--list', branch]))) continue;
      const remote = await git(dir, ['ls-remote', '--heads', 'upstream', branch]).catch(() => '');
      const local = await git(dir, ['rev-parse', branch]);
      if (remote.startsWith(local)) { out.push({ repo, ok: true, note: 'already on GitHub' }); continue; }
      await git(dir, ['push', '-q', 'upstream', `refs/heads/${branch}:refs/heads/${branch}`]);
      out.push({ repo, ok: true, note: `pushed ${branch} @ ${local.slice(0, 8)}` });
    } catch (e) { out.push({ repo, ok: false, note: e.message }); }
  }
  return out;
}

/**
 * The cleaner: in each repo folder no live run holds, delete the switchyard/<taskId> branches of tasks that are done,
 * cancelled or gone and are merged into source or upstream (git branch -d, which refuses anything unmerged; never the
 * branch checked out, never one with work stashed under it, never a stash); and remove build caches (<cache>/<kind>/<name>) untouched for maxAgeDays or whose
 * repo folder is gone. held(repo) -> true while a live run holds it. Returns { branches: [repo:branch], caches: [path], errors }.
 */
export async function cleanWork({ snap, held = () => false, workRoot = WORK_ROOT, maxAgeDays = 14, now = Date.now() }) {
  const out = { branches: [], caches: [], errors: [] };
  if (!existsSync(workRoot)) return out;
  const closed = (id) => { const t = snap.tasks.find((x) => x.id === id); return !t || t.status === 'done' || t.status === 'cancelled'; };
  const repos = readdirSync(workRoot).filter((n) => !n.startsWith('.') && existsSync(join(workRoot, n, '.git')));
  for (const repo of repos) {
    if (held(repo)) continue;
    const dir = join(workRoot, repo);
    try {
      const current = await git(dir, ['branch', '--show-current']);
      const bases = (await git(dir, ['for-each-ref', '--format=%(refname)', 'refs/remotes/source/HEAD', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/main', 'refs/remotes/upstream/master', 'refs/heads/source'])).split('\n').filter(Boolean);
      const stashed = (await git(dir, ['stash', 'list', '--format=%s'])).split('\n');
      const merged = new Set();
      for (const b of bases) for (const x of (await git(dir, ['branch', '--format=%(refname:short)', '--merged', b])).split('\n')) merged.add(x.trim());
      for (const b of merged) {
        const m = /^switchyard\/(T-[0-9A-Z]{6})$/.exec(b);
        if (!m || b === current || !closed(m[1]) || stashed.some((x) => x.endsWith(STASH(b)))) continue;
        await git(dir, ['branch', '-q', '-d', b]); out.branches.push(`${repo}:${b}`);
      }
    } catch (e) { out.errors.push(`${repo}: ${e.message}`); }
  }
  const cache = cacheDir(workRoot);
  for (const kind of existsSync(cache) ? readdirSync(cache) : []) {
    const kdir = join(cache, kind); if (!statSync(kdir).isDirectory()) continue;
    for (const name of readdirSync(kdir)) {
      const p = join(kdir, name);
      const gone = kind === 'cargo' && !repos.includes(name);
      if (held(name)) continue;
      if (gone || now - statSync(p).mtimeMs > maxAgeDays * 86_400_000) { rmSync(p, { recursive: true, force: true }); out.caches.push(p); }
    }
  }
  return out;
}
