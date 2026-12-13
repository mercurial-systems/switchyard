// Agent runtime: build the `claude -p` command for one agent run, and start it.
// Electron main calls startRun(); the CLI never spawns agents.
import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, existsSync, readdirSync, readFileSync, realpathSync, statSync, accessSync, constants } from 'node:fs';
import { join, isAbsolute, resolve, sep, dirname, relative, delimiter } from 'node:path';
import { freemem, homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { load, append, locate, loadRoster, newId } from './store.mjs';
import { org, SwitchyardRuleError } from './rules.mjs';
import { FOUNDER_ID } from './setup.mjs';
import { QUIT_REASON, PAUSE_REASON, STOPPED, activeQueue, autonomyEvents, chainEvents, codeRepos, eligibleTasks, isAutonomousDept, isAutonomousRun, isCodeRun, repoHolder, runRank } from './queue.mjs';
import { lessonEvents } from './lessons.mjs';
import { proposalEvents, roundEvents } from './rounds.mjs';
import { CODE_ROOT, WORK_ROOT, cacheDir, checkoutRepos, freeGb } from './workdir.mjs';
import { debugPrompts, lastRunOn, systemBlock, workPrompt } from './promptBlocks.mjs';
import { CODING_MODEL, LIGHT_MODEL, claudeModelId, cliModelName, isCodingRun, modelSettingProblem, nextCliAccountEnv } from './modelPolicy.mjs';

export { QUIT_REASON, PAUSE_REASON, STOPPED };
export { isAutonomousRun, isAutonomousDept, authorityOf, repoHolder } from './queue.mjs';
export { cleanWork, pushTaskBranch } from './workdir.mjs';
/** Prompt content is built in core/promptBlocks.mjs (both runtimes); workPrompt is re-exported for older callers. */
export { workPrompt, systemBlock } from './promptBlocks.mjs';
/** CODE_ROOT: company code, read-only for every agent unless the founder grants a write:<repo> scope. WORK_ROOT: the shared work
 * area, one folder per repo (<WORK_ROOT>/<repo>), where autonomous runs change company code on their task's branch. */
export { CODE_ROOT, WORK_ROOT };
/** A run's writable roots in the shared work area: the folder of each repo its task names, and the shared build cache. */
export const workRoots = (task, workRoot = WORK_ROOT) => (task?.repos?.length ? [...task.repos.map((r) => join(workRoot, r)), cacheDir(workRoot)] : []);

// Agents inherit only what `claude` needs to run (system basics, proxy/CA settings, its own auth and config), never the
// operator's other credentials: no SSH agent socket, cloud or deploy tokens, other API keys or host-session plumbing.
// ponytail: an operator on Bedrock/Vertex adds those variables here.
const ENV_KEEP = /^(HOME|USER|LOGNAME|SHELL|PATH|LANG|LC_[A-Z_]+|TERM|TMPDIR|TZ|__CF_USER_TEXT_ENCODING|(HTTPS?|NO|ALL)_PROXY|(https?|no|all)_proxy|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|SSL_CERT_(FILE|DIR)|ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CONFIG_DIR)$/;
// Windows programs need a few of the system's own variables to start at all (no secrets among them).
const ENV_KEEP_WIN = /^(USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|COMMONPROGRAMFILES|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|COMPUTERNAME|XDG_[A-Z_]+|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS)$/i;
export const agentEnv = (src = process.env) => Object.fromEntries(Object.entries(src).filter(([k, v]) => (ENV_KEEP.test(k) || (process.platform === 'win32' ? ENV_KEEP_WIN.test(k) || /^path$/i.test(k) : /^(XDG_[A-Z_]+|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS)$/.test(k))) && v != null));

// An app opened from Finder has launchd's minimal PATH, so `claude` is resolved to an absolute path up front.
const WIN = process.platform === 'win32';
/** The program's file name on this system (claude, or claude.exe on Windows). */
export const exeName = (n) => (WIN ? `${n}.exe` : n);
export const CLAUDE_DIRS = (h = homedir()) => (WIN ? [join(h, '.local', 'bin'), join(h, 'AppData', 'Local', 'Programs', 'claude')] : [join(h, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']);
const SYSTEM_DIRS = WIN ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), process.env.SystemRoot ?? 'C:\\Windows'] : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const isExe = (p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } };
/** Absolute path of the claude CLI: $SWITCHYARD_CLAUDE_BIN, else the first on PATH, else the usual install dirs; null if none. */
export function resolveClaude(env = process.env, dirs = CLAUDE_DIRS()) {
  const onPath = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(isAbsolute).map((d) => join(d, exeName('claude')));
  return [env.SWITCHYARD_CLAUDE_BIN, ...onPath, ...dirs.map((d) => join(d, exeName('claude')))].find((p) => p && isAbsolute(p) && isExe(p)) ?? null;
}
export const claudeMissing = () => `claude CLI not found (looked at $SWITCHYARD_CLAUDE_BIN, PATH, ${CLAUDE_DIRS().join(', ')}); install Claude Code or set SWITCHYARD_CLAUDE_BIN`;
/** An agent's PATH: the Switchyard CLI first, then claude's folder, the parent PATH, the usual install dirs (bin/switchyard needs node), the system dirs. */
export const agentPath = (home, claudeBin, parent = process.env.PATH) =>
  [...new Set([join(home, 'bin'), claudeBin && dirname(claudeBin), ...String(parent ?? '').split(delimiter), ...CLAUDE_DIRS(), ...SYSTEM_DIRS].filter((d) => d && isAbsolute(d)))].join(delimiter);

const rule = (tool, abs) => `${tool}(/${abs})`; // absolute paths are written //abs in permission rules
const BASH_DENY = ['git push *', 'git commit *', 'vercel *', 'gh *', 'ssh *', 'scp *', 'rsync *', 'solana *', 'rm *'];

// Secrets are never opened, whatever else a scope allows.
export function secretReadDeny(home) {
  const h = homedir();
  return [
    ...['**/*.key', '**/.env*', '**/*keypair*.json', '**/*passcode*', '.ssh/**'].map((p) => `Read(/${h}/${p})`),
    `Read(/${home}/**/.env*)`,
  ];
}

// With a write grant inside CODE_ROOT the blanket deny cannot stay (deny beats allow), so deny every
// sibling on the way down to each granted path instead.
// ponytail: new files created directly at those intermediate levels are left to dontAsk mode.
function denyOutside(root, keeps) {
  const out = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (keeps.includes(p)) continue;
      if (keeps.some((k) => k.startsWith(p + sep))) walk(p);
      else out.push(e.isDirectory() ? `/${p}/**` : `/${p}`);
    }
  };
  walk(root);
  return out;
}

/** { allow, deny } for one agent: read-only on company code, writes in the role folder and department workspace. */
export function permissionsFor({ home, agent, stateDir, access = [], extraDeny = [] }) {
  const roleDir = join(home, agent.dir);
  const workspace = join(home, 'departments', agent.department, 'workspace');
  const allow = ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Bash(switchyard *)', 'Bash(git log *)', 'Bash(git show *)',
    'Bash(git diff *)', 'Bash(ls *)', 'Bash(wc *)',
    rule('Edit', `${roleDir}/**`), rule('Write', `${roleDir}/**`), rule('Edit', `${workspace}/**`), rule('Write', `${workspace}/**`),
    // the company drive: the agent's own desk and the shared folder (imports stay read-only)
    ...[join(home, 'drive', 'desks', agent.id), join(home, 'drive', 'shared')].flatMap((d) => [rule('Edit', `${d}/**`), rule('Write', `${d}/**`)])];
  const writes = [], bash = [];
  for (const g of access) {
    const scope = typeof g === 'string' ? g : g.scope;
    const [kind, ...rest] = scope.split(':');
    const v = rest.join(':');
    if (kind === 'write') writes.push(isAbsolute(v) ? resolve(v) : join(CODE_ROOT, v));
    if (kind === 'bash') bash.push(v);
  }
  for (const w of writes) allow.push(rule('Edit', `${w}/**`), rule('Write', `${w}/**`));
  allow.push(...bash.map((b) => `Bash(${b})`));
  const inCode = writes.filter((w) => w.startsWith(CODE_ROOT + sep));
  const codeDeny = inCode.length ? denyOutside(CODE_ROOT, inCode) : [`/${CODE_ROOT}/**`];
  const states = [...new Set([join(home, 'state'), stateDir ?? join(home, 'state')])];
  const deny = [
    ...codeDeny.flatMap((p) => [`Edit(${p})`, `Write(${p})`]),
    ...states.flatMap((s) => [rule('Edit', `${s}/**`), rule('Write', `${s}/**`)]),
    ...secretReadDeny(home),
    ...BASH_DENY.filter((b) => !bash.includes(b)).map((b) => `Bash(${b})`),
    ...extraDeny,
  ];
  return { allow, deny };
}

/** The appended system prompt (core/promptBlocks.mjs systemBlock): role card, core rules, on-demand reading. */
export const identityBlock = (args) => systemBlock(args);

/**
 * The command for one agent run: { cmd: <absolute claude path, or null when not found>, args, cwd, env, sessionId, resumed, permissions }.
 * agent: roster agent (or id); task: snapshot task or null; settings: snapshot settings;
 * resumeSessionId resumes this agent's last session on the same task, else sessionId (or a new uuid); a resumed run gets
 * only what changed since its last run (snap holds the record). prompt: the person's note, never shortened; appNote:
 * text the app adds (a chained run's note), held to the prompt budget.
 */
export function buildRunCommand({ home, stateDir, agent, task = null, settings = {}, sessionId, resumeSessionId, extraDeny = [], access = [], prompt = '', appNote = '', roster, claudeBin = resolveClaude(), review = null, snap = null, runId = null, round = null }) {
  home = locate({ home }).home;
  roster ??= loadRoster(home);
  if (typeof agent === 'string') agent = org(roster).agents.get(agent) ?? (() => { throw new SwitchyardRuleError(`unknown agent "${agent}"`); })();
  const permissions = permissionsFor({ home, agent, stateDir, access, extraDeny });
  const sid = resumeSessionId ?? sessionId ?? randomUUID();
  // The model rule (modelPolicy.mjs): coding is Opus 5.5 only; other work may use Sonnet 5.5; never Fable.
  const coding = isCodingRun({ department: org(roster).depts.get(agent.department), task, review, access: task || review ? 'workspace_write' : 'read_only' });
  const wanted = agent.model ?? settings.defaultModelClaude ?? settings.defaultModel ?? null;
  const why = coding ? null : modelSettingProblem(wanted);
  if (why) throw new SwitchyardRuleError(why);
  const model = cliModelName(coding ? CODING_MODEL : (wanted && !String(wanted).startsWith('codex-cli/') ? claudeModelId(wanted) : LIGHT_MODEL));
  const autonomous = isAutonomousDept(settings, agent.department);
  const resumed = Boolean(resumeSessionId);
  const text = workPrompt({ home, stateDir, agent, task, grants: access, note: prompt, appNote, review, autonomous, snap, resumed, sessionId: resumeSessionId ?? null, runId, round });
  // The same bytes on a resumed session too (--resume keeps the cached prefix only when the system prompt is unchanged).
  const system = systemBlock({ home, agent, roster, autonomous });
  debugPrompts({ agent, task, resumed, system, prompt: text });
  const args = [
    '-p', text,
    '--output-format', 'stream-json', '--verbose',
    '--append-system-prompt', system,
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--settings', JSON.stringify({ permissions }),
    // Only Switchyard's own rules: no user-level settings (allow rules, hooks, plugins) and no MCP servers.
    '--setting-sources', 'project,local', '--strict-mcp-config',
    ...(resumeSessionId ? ['--resume', resumeSessionId] : ['--session-id', sid]),
    // The budget cap is off by default (internal operators): --max-budget-usd only when the founder sets one.
    ...(settings.runBudgetUsd != null ? ['--max-budget-usd', String(settings.runBudgetUsd)] : []),
    '--name', `${agent.name} · ${task?.id ?? 'inbox'}`,
    '--model', model,
  ];
  const env = { ...agentEnv(), ...(resumeSessionId ? {} : nextCliAccountEnv()), SWITCHYARD_AGENT_ID: agent.id, SWITCHYARD_HOME: home, PATH: agentPath(home, claudeBin) };
  if (stateDir) env.SWITCHYARD_STATE_DIR = stateDir;
  return { cmd: claudeBin, args, cwd: join(home, agent.dir), env, sessionId: sid, resumed: Boolean(resumeSessionId), permissions };
}

/** Session id of this agent's last run on the same task, to resume it. */
export function lastSessionFor(snap, agentId, taskId) {
  if (!taskId) return null;
  return snap.runs.filter((r) => r.agentId === agentId && r.taskId === taskId && r.sessionId && r.status !== 'requested').at(-1)?.sessionId ?? null;
}

/** A run's starting note split by who wrote it: the caller's prompt or a person's request is the person's text (never
 * shortened); a request the Switchyard made (actor system: a chained, decide or unblock run) is app-added context. */
export const runNotes = (prompt, requested) => (prompt ? { note: prompt, appNote: '' }
  : requested?.requestedBy === 'system' ? { note: '', appNote: requested?.prompt ?? '' } : { note: requested?.prompt ?? '', appNote: '' });
export { lastRunOn };

/**
 * Spawn one run. Writes raw stream-json lines to state/runs/<runId>.jsonl and appends run.started /
 * run.finished (actor system). Callbacks: onLine(json|null, raw), onText(text), onExit({exitCode, costUsd, summary}).
 * Returns { runId, sessionId, pid, child, stop() }. Throws SwitchyardRuleError when the run may not start; when the claude CLI
 * is missing it first records run.started + run.finished (exit -1, the reason) so the attempt is on the record.
 */
/** The agent and task of a run that may start now; throws SwitchyardRuleError (unknown agent or task, a live run already,
 * maxConcurrentRuns reached). Shared by both runtimes. */
/** Ids no run or session is ever started as: the founder (whatever id the roster gives them) and the two ids the engine
 * keeps for the person and for Switchyard itself. */
export const isReservedRunId = (snap, id) => id === snap.founderId || id === org(snap.roster).founder || id === FOUNDER_ID || id === 'system';

export function checkCanStart(snap, agentId, taskId = null) {
  if (isReservedRunId(snap, agentId)) throw new SwitchyardRuleError(`no run starts as "${agentId}": runs are for agents, never the founder or Switchyard itself`);
  const agent = snap.byId.agents.get(agentId) ?? (() => { throw new SwitchyardRuleError(`unknown agent "${agentId}"`); })();
  const task = taskId ? snap.byId.tasks.get(taskId) ?? (() => { throw new SwitchyardRuleError(`task ${taskId} not found`); })() : null;
  // The master STOP: no session starts anywhere while it is on (Start work, Start fixing, reviews, reworks, decide and
  // unblock runs, resumes, automatic starts; both runtimes start through here).
  if (snap.settings.autonomyPaused) throw new SwitchyardRuleError(STOPPED);
  const live = snap.runs.filter((r) => r.live);
  if (live.some((r) => r.agentId === agentId)) throw new SwitchyardRuleError(`${agent.name} already has a live run`);
  if (live.length >= snap.settings.maxConcurrentRuns) throw new SwitchyardRuleError(`${live.length} runs are live (max ${snap.settings.maxConcurrentRuns})`);
  return { agent, task };
}

export function startRun({ home, stateDir, agentId, taskId = null, runId, prompt = '', extraDeny = [], spawn = nodeSpawn, resolveBin = resolveClaude, onLine, onText, onExit } = {}) {
  const loc = locate({ home, stateDir });
  const snap = load(loc);
  const { agent, task } = checkCanStart(snap, agentId, taskId);
  const requested = runId ? snap.byId.runs.get(runId) : null;
  const review = requested?.via === 'review' ? snap.byId.deliverables.get(requested.deliverableId) ?? null : null;
  const cmd = buildRunCommand({
    home: loc.home, stateDir: loc.stateDir, agent, task: requested?.via === 'decide' || requested?.via === 'unblock' ? null : task, settings: snap.settings, roster: snap.roster, extraDeny, review,
    access: snap.access[agentId] ?? [], ...runNotes(prompt, requested), resumeSessionId: lastSessionFor(snap, agentId, taskId) ?? undefined,
    claudeBin: resolveBin(), snap, runId: runId ?? null, round: requested?.kind === 'round' ? (snap.rounds?.[agentId] ?? {}) : null,
  });
  if (!existsSync(cmd.cwd)) throw new SwitchyardRuleError(`role folder missing: ${cmd.cwd}`);
  const id = runId ?? newId('R');
  mkdirSync(loc.runsDir, { recursive: true });
  const file = join(loc.runsDir, `${id}.jsonl`);
  const write = (raw) => appendFileSync(file, raw.endsWith('\n') ? raw : raw + '\n');
  if (!cmd.cmd) { // fail fast, on the record; no session exists, so a later run on this task will not try to resume one
    const why = claudeMissing();
    write(JSON.stringify({ type: 'switchyard_error', text: why }));
    append({ actor: 'system', type: 'run.started', data: { id, agentId, taskId, sessionId: null, pid: null } }, loc);
    append({ actor: 'system', type: 'run.finished', data: { id, exitCode: -1, costUsd: null, summary: why, sessionId: null } }, loc);
    throw new SwitchyardRuleError(why);
  }

  const child = spawn(cmd.cmd, cmd.args, { cwd: cmd.cwd, env: cmd.env, stdio: ['ignore', 'pipe', 'pipe'] });
  append({ actor: 'system', type: 'run.started', data: { id, agentId, taskId, sessionId: cmd.sessionId, pid: child.pid ?? null } }, loc);

  let sessionId = cmd.sessionId, costUsd = null, summary = null, finished = false, stopped = null;
  createInterface({ input: child.stdout }).on('line', (raw) => {
    if (!raw.trim()) return;
    write(raw);
    let j = null;
    try { j = JSON.parse(raw); } catch { /* raw line kept in the run file */ }
    if (j?.type === 'system' && j.subtype === 'init' && j.session_id) sessionId = j.session_id;
    if (j?.type === 'assistant') {
      const text = (j.message?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('');
      if (text) onText?.(text);
    }
    if (j?.type === 'result') {
      costUsd = typeof j.total_cost_usd === 'number' ? j.total_cost_usd : null;
      summary = typeof j.result === 'string' ? j.result.slice(0, 2000) : null;
    }
    onLine?.(j, raw);
  });
  createInterface({ input: child.stderr }).on('line', (text) => { if (text.trim()) write(JSON.stringify({ type: 'switchyard_stderr', text })); });

  const finish = (exitCode, why) => {
    if (finished) return;
    finished = true;
    const data = { id, exitCode, costUsd, summary: summary ?? why ?? null, sessionId, ...(stopped ? { stopped } : {}) };
    try { append({ actor: 'system', type: 'run.finished', data }, loc); } catch (e) { write(JSON.stringify({ type: 'switchyard_error', text: e.message })); }
    onExit?.(data);
  };
  child.on('error', (e) => finish(-1, `could not start ${cmd.cmd}: ${e.message}`));
  child.on('close', (code, signal) => finish(code ?? -1, signal ? `stopped (${signal})` : null));

  return { runId: id, sessionId: cmd.sessionId, pid: child.pid ?? null, child, stop: (why = 'stopped from the Switchyard') => { stopped ??= why; child.kill('SIGTERM'); } };
}

// ---------- the app's run queue: Start work, Start fixing (department work queues) and automatic departments ----------

/** Start fixing as the founder: queue.started (the rules fill in the department's eligible tasks, P0 first, oldest first), then
 * one run.requested per task. ponytail: not one atomic write; a task whose request is missing is enqueued by the pump. */
export function startQueue({ home, stateDir, department, actor = null }) {
  const loc = locate({ home, stateDir });
  actor ??= org(loadRoster(loc.home)).founder;
  const q = append({ actor, type: 'queue.started', data: { department } }, loc).data;
  const snap = load(loc);
  const errors = [];
  for (const id of q.taskIds) {
    try { append({ actor, type: 'run.requested', data: { agentId: snap.byId.tasks.get(id).ownerId, taskId: id, batchId: q.id, via: 'queue' } }, loc); }
    catch (e) { errors.push(`${id}: ${e.message}`); }
  }
  return { ...q, errors };
}

// Repos a start in this process is checking out or launching right now: the record shows a run as live only once it has
// started, so a direct start and the pump also wait for these. pumpRuns releases its own after each launch; main calls
// releaseRepos(taskId) once a direct start has launched (or failed).
const starting = new Map();   // repo -> { agentId, taskId }
const startingFor = (repo, taskId) => { const x = starting.get(repo); return x && x.taskId !== taskId ? x : null; };
export const releaseRepos = (taskId) => { for (const [k, v] of starting) if (v.taskId === taskId) starting.delete(k); };

/**
 * A direct start (the Agent's Run on task…, the Review Room dock's Start now) under the queue's own rules: refused while
 * the master STOP is on, while the SSD is under its floor (a code run), or while another run holds one of the task's
 * repos; then those repos are checked out on the task's branch. runId: a queued run started now (its via counts).
 * Throws SwitchyardRuleError with the reason; returns the checkout ([] for a run that changes no code).
 */
export async function prepareDirectRun({ home, stateDir, agentId, taskId = null, runId = null, workRoot = WORK_ROOT, codeRoot = CODE_ROOT, checkout = checkoutRepos, diskFree = () => freeGb(workRoot) }) {
  const snap = load(locate({ home, stateDir }));
  if (snap.settings.autonomyPaused) throw new SwitchyardRuleError(STOPPED);
  const r = { agentId, taskId, via: (runId && snap.byId.runs.get(runId)?.via) || null };
  if (!isCodeRun(snap, r)) return [];
  const floor = snap.settings.diskFloorGb;
  if (floor > 0) { const f = diskFree(); if (f < floor) throw new SwitchyardRuleError(`paused: SSD free ${f} GB < floor ${floor} GB`); }
  const repos = codeRepos(snap, r);
  for (const x of repos) { const h = startingFor(x, taskId) ?? repoHolder(snap, x, taskId); if (h) throw new SwitchyardRuleError(`waiting for ${x} (held by ${org(snap.roster).name(h.agentId)})`); }
  for (const x of repos) starting.set(x, { agentId, taskId });
  try { return repos.length ? await checkout({ repos, taskId, workRoot, codeRoot }) : []; } catch (e) { releaseRepos(taskId); throw e; }
}

/** The master STOP's sweep: the ids of every busy session in GET /v0/bootstrap/desktop (projects and workspaces list
 * their agents as { id, status }; idle ones are left alone). electron/main.cjs aborts each through the Workbench door. */
export function busySessions(bootstrap) {
  const ids = new Set();
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.id === 'string' && /^[a-z][a-z0-9]+$/.test(x.id) && /^(thinking|working|generating_tools|running_tools)$/.test(x.status)) ids.add(x.id);
    for (const v of Object.values(x)) walk(v);
  };
  walk(bootstrap);
  return [...ids];
}

/** Memory a new session takes (a Claude Code process with its tools), for the pump's memory guard. */
export const SESSION_MB = 350;
/** Memory the Mac can hand out now, in MB: free + inactive + speculative + purgeable pages (vm_stat), else os.freemem. */
export function availableMemMb() {
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('vm_stat', { encoding: 'utf8', timeout: 2000 });
      const page = Number(/page size of (\d+)/.exec(out)?.[1] ?? 16384);
      let pages = 0;
      for (const k of ['Pages free', 'Pages inactive', 'Pages speculative', 'Pages purgeable']) pages += Number(new RegExp(`${k}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
      return (pages * page) / 1048576;
    } catch { /* fall through */ }
  }
  if (process.platform === 'linux') {
    // MemAvailable counts the cache Linux gives back on demand; MemFree alone reads far too low.
    try { const kb = Number(/^MemAvailable:\s+(\d+)/m.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1]); if (kb > 0) return kb / 1024; } catch { /* fall through */ }
  }
  return freemem() / 1048576;
}
const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] ?? 'th'}`;
/**
 * One pass of the app's run queue (electron/main.cjs; scripts/harness-check.mjs drives it the same way). Appends the
 * review chain's next events (actor system, core/queue.mjs chainEvents), then starts what may start now, in runRank
 * order: chained runs, the founder's Start work clicks, queue runs (running queues only; any department autonomy), then the
 * requests of departments on automatic. Limits: maxConcurrentRuns, one live run per agent, maxRunsPerDepartment for
 * queue runs (all of the department's live runs count), planPause(agent) (a plan window at 80%), and for code runs
 * (core/queue.mjs isCodeRun) the shared repo folders, one task at a time per repo, and the SSD floor
 * (settings.diskFloorGb). A code run's repos are checked out on its branch (core/workdir.mjs) just before it launches.
 * The master STOP (settings.autonomyPaused) holds everything: nothing is appended and nothing starts.
 * launch(run) starts one run (throws when it cannot); ready() false holds everything (the Harness engine is starting).
 * refused: runId -> reason, kept by the caller (a run that could not start is not retried until the app restarts).
 * workRoot/codeRoot/checkout/diskFree: the shared work area (scratch ones in tests and the check script).
 * Returns runId -> { place (in line, or null when it does not wait for a slot), note, plan (held by a plan window) }.
 */
export async function pumpRuns({ home, stateDir, launch, planPause = async () => null, ready = () => true, refused = new Map(), log = (m) => console.error(m),
  workRoot = WORK_ROOT, codeRoot = CODE_ROOT, checkout = checkoutRepos, diskFree = () => freeGb(workRoot), memFree = availableMemMb, now = Date.now }) {
  const loc = locate({ home, stateDir });
  let snap = load(loc);
  // The review chain, then the autonomous governance pass (access/resource blockers cleared, executive decide/unblock
  // runs). Both append nothing while the master STOP is on.
  // Memory first (each correction becomes a lesson, near-duplicates merge), so a rework run's note can name its lesson.
  const learned = [...lessonEvents(snap), ...proposalEvents(snap)];
  for (const ev of learned) { try { append(ev, loc); } catch (e) { log(`memory: ${ev.type} ${ev.data.id ?? ''}: ${e.message}`); } }
  if (learned.length) snap = load(loc);
  const appended = [...chainEvents(snap), ...autonomyEvents(snap), ...roundEvents(snap, now())];
  for (const ev of appended) { try { append(ev, loc); } catch (e) { log(`queue: ${ev.type} on ${ev.data.taskId ?? ev.data.id ?? ''}: ${e.message}`); } }
  if (appended.length) snap = load(loc);
  // All hands (settings.allHands, the founder's Resume): every department with owned, ready tasks and no open queue gets one, as
  // if the founder pressed Start fixing there. A task whose dependencies finish later joins the department's next queue.
  if (!snap.settings.autonomyPaused && snap.settings.allHands) {
    let started = 0;
    for (const d of snap.roster.departments) {
      if (activeQueue(snap, d.id) || !eligibleTasks(snap, d.id).length) continue;
      try { startQueue({ home, stateDir, department: d.id, actor: 'system' }); started++; } catch (e) { log(`all hands: ${d.id}: ${e.message}`); }
    }
    if (started) snap = load(loc);
  }
  const { settings } = snap; const o = org(snap.roster);
  const max = settings.maxConcurrentRuns ?? 2, perDept = settings.maxRunsPerDepartment ?? 1;
  const queues = new Map(snap.queues.map((q) => [q.id, q]));
  const live = snap.runs.filter((r) => r.live);
  const busy = new Map(live.map((r) => [r.agentId, r]));
  const deptLive = {}; for (const r of live) { const d = o.deptOf(r.agentId); deptLive[d] = (deptLive[d] ?? 0) + 1; }
  const holding = new Map();   // repo -> the run launched in this pass that holds it (not live in `snap` yet)
  let n = live.length, place = 0, free, mem = null;
  const waiting = new Map();
  const wait = (r, note, inLine = false, plan = false) => waiting.set(r.id, { place: inLine ? ++place : null, note, plan });
  const order = [];
  for (const r of snap.runs.filter((x) => x.status === 'requested')) {
    const q = r.batchId ? queues.get(r.batchId) : null;
    if (settings.autonomyPaused) wait(r, STOPPED);
    else if (refused.has(r.id)) wait(r, refused.get(r.id));
    else if (q && q.status !== 'running') wait(r, `the ${o.depts.get(q.department)?.name ?? q.department} queue is ${q.status}`);
    // A plain request auto-starts in a department that is on automatic or runs autonomously; otherwise the founder starts it.
    else if (!r.via && !isAutonomousRun(snap, r)) wait(r, 'requested: department is supervised and on manual, start it by hand');
    else order.push(r);
  }
  order.sort((a, b) => runRank(a) - runRank(b));   // stable: log order within a rank
  for (const r of order) {
    const d = o.deptOf(r.agentId); const ahead = busy.get(r.agentId);
    if (!ready()) { wait(r, 'waiting for the Harness engine to start', true); continue; }
    if (n >= max) { wait(r, `${ordinal(place + 1)} in line: waiting for a free run slot (${n} of ${max} running)`, true); continue; }
    if (ahead) { wait(r, `${ordinal(place + 1)} in line: behind ${o.name(r.agentId)}'s live run${ahead.taskId ? ` on ${ahead.taskId}` : ''}`, true); continue; }
    if (r.batchId && (deptLive[d] ?? 0) >= perDept) { wait(r, `${ordinal(place + 1)} in line: the ${o.depts.get(d)?.name ?? d} queue runs ${perDept === 1 ? 'one task at a time' : `${perDept} at a time`}`, true); continue; }
    // Code runs: the SSD floor, then one task at a time in each repo's shared folder.
    const code = isCodeRun(snap, r), repos = codeRepos(snap, r);
    if (code && settings.diskFloorGb > 0 && (free ??= diskFree()) < settings.diskFloorGb) { wait(r, `paused: SSD free ${free} GB < floor ${settings.diskFloorGb} GB`, true); continue; }
    const held = repos.map((x) => [x, holding.get(x) ?? startingFor(x, r.taskId) ?? repoHolder(snap, x, r.taskId)]).find(([, h]) => h);
    if (held) { wait(r, `waiting for ${held[0]} (held by ${o.name(held[1].agentId)})`, true); continue; }
    // Memory: every session is a Claude Code process (~300 MB); another starts only while the Mac keeps memFloorMb free.
    if (settings.memFloorMb > 0) { mem ??= memFree(); if (mem - SESSION_MB < settings.memFloorMb) { wait(r, `${ordinal(place + 1)} in line: waiting for memory (${Math.max(0, Math.round(mem))} MB free, keeps ${settings.memFloorMb} MB)`, true); continue; } }
    // The 5-hour-window pause is off by default (internal operators); the founder turns it on with settings.planPause.
    const pause = settings.planPause ? await planPause(o.agents.get(r.agentId)) : null;
    if (pause) { wait(r, pause, true, true); continue; }
    for (const x of repos) { holding.set(x, r); starting.set(x, { agentId: r.agentId, taskId: r.taskId }); }
    try {
      if (repos.length) await checkout({ repos, taskId: r.taskId, workRoot, codeRoot });
      // A checkout can take minutes (a first clone): the founder may have pressed STOP meanwhile.
      if (repos.length && load(loc).settings.autonomyPaused) { wait(r, STOPPED); continue; }
      await launch(r); n++; busy.set(r.agentId, r); deptLive[d] = (deptLive[d] ?? 0) + 1; if (mem != null) mem -= SESSION_MB;
    } catch (e) {
      for (const x of repos) holding.delete(x);
      // Refused because the STOP landed during this pass: it waits for Resume, it is not refused for good.
      if (load(loc).settings.autonomyPaused) { wait(r, STOPPED); continue; }
      refused.set(r.id, `could not start: ${e.message}`); wait(r, refused.get(r.id)); log(`queue ${r.id}: ${e.message}`);
    } finally { if (repos.length) releaseRepos(r.taskId); }   // launched (live in the record now) or not started
  }
  return waiting;
}

// ---------- saved run output (state/runs/<runId>.jsonl) ----------

const clip = (s, n = 400) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const usd = (n) => `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
/** One stream-json line as readable text: assistant text, tool calls (→) and results (←) summarised, the result with
 * cost. Bookkeeping lines (hooks, thinking-token counts, rate-limit notices, thinking-only turns) give '' and are skipped. */
export function summarizeLine(j, raw = '', seen = new Map()) {
  if (!j) return clip(raw);
  if (j.type === 'harness') return summarizeHarness(j, seen);
  if (j.type === 'switchyard_cap') return `stopping: ${clip(j.text)}`;
  if (j.type === 'system') return j.subtype === 'init' ? `session ${j.session_id || '?'}${j.model ? ` · ${j.model}` : ''}` : '';
  if (j.type === 'assistant') return (j.message?.content ?? []).map((c) => (c.type === 'text' ? clip(c.text) : c.type === 'tool_use' ? `→ ${c.name} ${clip(JSON.stringify(c.input ?? {}), 200)}` : '')).filter(Boolean).join('\n');
  if (j.type === 'user') return (j.message?.content ?? []).filter((c) => c.type === 'tool_result').map((c) => `← ${c.is_error ? 'error' : 'result'} ${clip(typeof c.content === 'string' ? c.content : JSON.stringify(c.content), 160)}`).join('\n');
  if (j.type === 'result') return `result: ${j.subtype || 'done'}${typeof j.total_cost_usd === 'number' ? ` · ${usd(j.total_cost_usd)}` : ''}${j.num_turns ? ` · ${j.num_turns} turns` : ''}${typeof j.result === 'string' && j.result ? ` · ${clip(j.result, 300)}` : ''}`;
  if (j.type === 'switchyard_stderr' || j.type === 'switchyard_error') return `${j.type === 'switchyard_error' ? 'error' : 'stderr'}: ${clip(j.text)}`;
  return '';
}

const toolArgs = (a) => (Array.isArray(a?.args) ? `switchyard ${a.args.join(' ')}` : JSON.stringify(a ?? {}));
/** Tokens a harness usage object counts against the caps: input already includes cache reads, so input - cacheRead + output. */
export function usageTokens(usage) {
  let n = 0;
  for (const models of Object.values(usage ?? {})) for (const u of Object.values(models ?? {})) n += (u?.input ?? 0) - (u?.cacheRead ?? 0) + (u?.output ?? 0);
  return Math.max(0, n);
}
/** Cached input a harness usage object read: shown beside usageTokens, never counted in it. */
export function usageCacheRead(usage) {
  let n = 0;
  for (const models of Object.values(usage ?? {})) for (const u of Object.values(models ?? {})) n += u?.cacheRead ?? 0;
  return Math.max(0, n);
}
/** One question as one line: context, then each question (with its header). */
export const questionText = (q) => [q?.context, ...(q?.questions ?? []).map((x) => `${x.header ? `${x.header}: ` : ''}${x.question ?? ''}`)].filter((x) => x && String(x).trim()).join(' | ');
/**
 * One mirrored engine event ({type:'harness', event, payload}) as readable text, like summarizeLine for stream-json.
 * message.updated carries the whole message again on every change, so `seen` (per reader) drops blocks already shown;
 * a tool call shows once it has a result, a text block once it has text.
 */
export function summarizeHarness(j, seen = new Map()) {
  const p = j.payload ?? {};
  if (j.event === 'run.started') return `run ${p.run?.id ?? '?'} started`;
  if (j.event === 'run.finished') { const r = p.run ?? {}; return `result: ${r.status ?? '?'}${r.reason && r.reason !== r.status ? ` (${r.reason})` : ''} · ${usageTokens(r.usage)} tokens${typeof r.costUsd === 'number' ? ` · ${usd(r.costUsd)}` : ''}`; }
  if (j.event === 'question.created') return `? waiting on a person: ${clip(questionText(p.question ?? p), 300)}`;
  if (j.event !== 'message.updated' && j.event !== 'message.created') return '';
  const m = p.message;
  if (m?.role !== 'agent') return '';
  const out = [];
  (m.content ?? []).forEach((b, i) => {
    const key = `${m.id}:${i}`;
    if (b.type === 'text' && b.text && seen.get(key) !== b.text) { seen.set(key, b.text); out.push(clip(b.text)); }
    if (b.type === 'tool_call' && (b.status === 'completed' || b.status === 'failed') && seen.get(key) !== b.status) {
      seen.set(key, b.status);
      out.push(`→ ${b.name} ${clip(toolArgs(b.arguments), 200)}`, `← ${b.status === 'failed' ? 'error' : 'result'} ${clip(typeof b.result?.output === 'string' ? b.result.output : JSON.stringify(b.result ?? null), 160)}`);
    }
  });
  return out.join('\n');
}

const MAX_LOG_LINES = 2000;
/**
 * A finished (or live) run's saved output, parsed: { runId, path, missing, lines[], truncated, sessionId, model,
 * result: { subtype, costUsd, turns, durationMs, text, isError } | null }. Reads only <stateDir>/runs/<R-id>.jsonl.
 */
export function readRunLog({ home, stateDir, runId }) {
  if (typeof runId !== 'string' || !/^R-[0-9A-Z]{6}$/.test(runId)) throw new SwitchyardRuleError(`not a run id: ${String(runId).slice(0, 40)}`);
  const { runsDir } = locate({ home, stateDir });
  const file = join(runsDir, `${runId}.jsonl`);
  const out = { runId, path: file, missing: false, lines: [], truncated: 0, sessionId: null, model: null, result: null };
  let text;
  try {
    const rel = relative(realpathSync(runsDir), realpathSync(file));
    if (rel.startsWith('..') || isAbsolute(rel)) throw new SwitchyardRuleError(`refused: ${runId} is not under ${runsDir}`);
    text = readFileSync(file, 'utf8');
  } catch (e) { if (e.code === 'ENOENT') return { ...out, missing: true }; throw e; }
  const seen = new Map();
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    let j = null; try { j = JSON.parse(raw); } catch { /* kept as raw text */ }
    if (j?.type === 'system' && j.subtype === 'init') { out.sessionId = j.session_id ?? null; out.model = j.model ?? null; }
    if (j?.type === 'harness_session') { out.sessionId = j.sessionId ?? null; out.model = j.model ?? null; }
    if (j?.type === 'harness' && j.event === 'run.finished') { const r = j.payload?.run ?? {}; out.result = { subtype: r.status ?? null, costUsd: typeof r.costUsd === 'number' ? r.costUsd : null, turns: null, durationMs: r.endedAt && r.startedAt ? r.endedAt - r.startedAt : null, text: null, isError: r.status === 'failed' }; }
    if (j?.type === 'result') out.result = { subtype: j.subtype ?? null, costUsd: typeof j.total_cost_usd === 'number' ? j.total_cost_usd : null, turns: j.num_turns ?? null, durationMs: j.duration_ms ?? null, text: typeof j.result === 'string' ? j.result.slice(0, 2000) : null, isError: Boolean(j.is_error) };
    const text = summarizeLine(j, raw, seen);
    if (text) out.lines.push(...text.split('\n'));
  }
  if (out.lines.length > MAX_LOG_LINES) { out.truncated = out.lines.length - MAX_LOG_LINES; out.lines = out.lines.slice(-MAX_LOG_LINES); }
  return out;
}
