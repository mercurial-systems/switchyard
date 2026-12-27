// The Switchyard store: one append-only event log (state/events.jsonl) folded into a snapshot.
// Node built-ins only; shared by the CLI (Node 22) and Electron main.
//
// load(opts) -> snapshot (plain data, safe for JSON and IPC):
//   { home, stateDir, roster, founderId (the roster's ceo.id), goals[], tasks[], messages[], deliverables[], decisions[], blockers[],
//     directives[], runs[], queues[] (department work queues, each with items/progress/finished), presence{agentId}, access{agentId: [{scope,note,ts,by}]}, settings, approvals[],
//     autonomyActions[] (privileged steps recorded in autonomous departments), events[], corruptLines, byDepartment{deptId}, ceo }
//   Every entity has history [{ts, actor, type, note}]. Non-enumerable extras (not sent over IPC):
//   snapshot.byId.{goals,tasks,...,agents,departments} Maps, snapshot.inbox(agentId), snapshot.ceoItems().
// append(event, opts) validates with rules.mjs, fills id/ts/data.id, appends one line, returns the event.
// opts = { home, stateDir }; defaults: $SWITCHYARD_HOME (else this repo), $SWITCHYARD_STATE_DIR (else <home>/state).

import { readFileSync, appendFileSync, mkdirSync, openSync, readSync, fstatSync, closeSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { validate, org, routedTo, founderOf, ID_PREFIX, SwitchyardRuleError } from './rules.mjs';
import { computePresence, isAlive } from './presence.mjs';
import { eligibleTasks, newestQueueOf, queueProgress } from './queue.mjs';
import { foldLesson } from './lessons.mjs';
import { foldRound } from './rounds.mjs';
import { foldMemoryReview } from './memoryReview.mjs';

export const DEFAULT_HOME = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The core contract's version: raise it whenever core/ changes what electron/main.cjs relies on. The desktop app runs
 * the Switchyard folder's core (the CLI's files) only when it carries the same version as the app's own bundled copy. */
export const CORE_VERSION = 20261220;
/** Which core the app runs: { use: 'switchyard' | 'bundled', notice }. switchyardVersion: the Switchyard folder's CORE_VERSION (null
 * when it has no core/, 0 when it predates the export). Mismatched code never runs: on any difference the app uses the
 * copy it was built with, which matches its own main process, and says why. */
export function coreChoice(switchyardVersion, appVersion = CORE_VERSION) {
  if (switchyardVersion == null) return { use: 'bundled', notice: null };
  if (switchyardVersion === appVersion) return { use: 'switchyard', notice: null };
  return { use: 'bundled', notice: switchyardVersion > appVersion ? 'Switchyard code is newer than this app — install the new build'
    : `This app is newer than the Switchyard code (core ${switchyardVersion} < ${appVersion}): it runs its own copy; the CLI runs the older rules until the Switchyard folder is updated` };
}

export function locate({ home, stateDir } = {}) {
  home = resolve(home ?? process.env.SWITCHYARD_HOME ?? DEFAULT_HOME);
  stateDir = resolve(stateDir ?? process.env.SWITCHYARD_STATE_DIR ?? join(home, 'state'));
  return { home, stateDir, log: join(stateDir, 'events.jsonl'), runsDir: join(stateDir, 'runs') };
}

export function loadRoster(home) {
  return JSON.parse(readFileSync(join(locate({ home }).home, 'org', 'roster.json'), 'utf8'));
}
/** The founder's id in the company at `home`: its roster's ceo.id (what the app and the CLI write as when no agent is named). */
export const founderId = (home) => founderOf(loadRoster(home));

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const rand = (n, abc) => Array.from({ length: n }, () => abc[randomInt(abc.length)]).join('');
/** Entity id: <P>-<6 base32 chars>. */
export const newId = (prefix) => `${prefix}-${rand(6, B32)}`;
const eventId = () => `E-${Date.now().toString(36)}-${rand(4, '0123456789abcdefghijklmnopqrstuvwxyz')}`;

export function readEvents(log) {
  let text = '';
  try { text = readFileSync(log, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const events = [];
  let corruptLines = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (!e || typeof e.type !== 'string' || typeof e.actor !== 'string') throw new Error('not an event');
      events.push(e);
    } catch { corruptLines++; }
  }
  return { events, corruptLines };
}

export function load(opts) {
  const loc = locate(opts);
  const roster = loadRoster(loc.home);
  const { events, corruptLines } = readEvents(loc.log);
  return fold(roster, events, { home: loc.home, stateDir: loc.stateDir, corruptLines });
}

// One writer at a time across processes (app, CLI, agents): load -> validate -> append runs under state/events.lock,
// created with O_EXCL and holding the writer's pid. A lock whose pid is dead is a crashed writer's and is removed at
// once; one with no readable pid (a crash between create and write) after LOCK_STALE_MS; a live writer's only after
// LOCK_HUNG_MS (suspended or hung), so a writer resuming after sleep is never overtaken. Waiters retry with a short
// synchronous sleep for up to LOCK_WAIT_MS. Release removes the lock only while it is still this writer's (same inode).
// Readers (load) never take it.
// ponytail: two waiters can both find one lock stale; the inode re-check narrows the double unlink to microseconds.
const LOCK_STALE_MS = 30_000, LOCK_HUNG_MS = 600_000, LOCK_WAIT_MS = 15_000;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function withLock(stateDir, fn) {
  mkdirSync(stateDir, { recursive: true });
  const lock = join(stateDir, 'events.lock');
  const t0 = Date.now();
  let fd;
  for (;;) {
    try { fd = openSync(lock, 'wx'); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let st; try { st = statSync(lock); } catch { continue; } // released meanwhile: retry now
    let pid = 0; try { pid = Number.parseInt(readFileSync(lock, 'utf8'), 10) || 0; } catch { /* unreadable: decided by age */ }
    const held = Date.now() - st.mtimeMs;
    const stale = pid > 0 ? !isAlive(pid) || pid === process.pid || held > LOCK_HUNG_MS : held > LOCK_STALE_MS;
    if (stale) { try { if (statSync(lock).ino === st.ino) unlinkSync(lock); } catch (e) { if (e.code !== 'ENOENT') throw e; } continue; }
    if (Date.now() - t0 > LOCK_WAIT_MS) throw new Error(`the event log is busy: ${lock} is held by ${pid > 0 ? `pid ${pid}` : 'a writer'} (${Math.round(held / 1000)} s)`);
    sleepSync(2 + randomInt(10));
  }
  try { writeSync(fd, `${process.pid}\n`); return fn(); }
  finally {
    const mine = fstatSync(fd).ino;
    closeSync(fd);
    try { if (statSync(lock).ino === mine) unlinkSync(lock); } catch { /* already gone */ }
  }
}

// ponytail: full refold on every load and every append; snapshot to state/snapshot.json past ~100k events.
export function append(event, opts) {
  const loc = locate(opts);
  return withLock(loc.stateDir, () => appendLocked(event, loc));
}

function appendLocked(event, loc) {
  const snap = load(loc);
  const data = { ...(event.data ?? {}) };
  const prefix = ID_PREFIX[event.type];
  if (prefix) {
    const kind = { L: 'lessons', G: 'goals', T: 'tasks', M: 'messages', D: 'deliverables', Q: 'decisions', B: 'blockers', R: 'runs', X: 'directives', W: 'queues' }[prefix];
    if (data.id == null) do data.id = newId(prefix); while (snap.byId[kind].has(data.id));
    else if (event.type !== 'run.started' && snap.byId[kind].has(data.id)) throw new SwitchyardRuleError(`id ${data.id} already exists`);
  }
  const ev = validate(snap, { id: eventId(), ts: new Date().toISOString(), actor: event.actor, type: event.type, data });
  const line = JSON.stringify(ev) + '\n';
  appendFileSync(loc.log, endsClean(loc.log) ? line : '\n' + line); // O_APPEND: line-atomic for concurrent writers
  return ev;
}

// A crash mid-write can leave a partial last line; start on a fresh line so the new event survives.
function endsClean(file) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const { size } = fstatSync(fd);
    if (!size) return true;
    const b = Buffer.alloc(1);
    readSync(fd, b, 0, 1, size - 1);
    return b[0] === 10;
  } catch { return true; } finally { if (fd !== undefined) closeSync(fd); }
}

// runtime: 'harness' runs agents as Switchyard Harness sessions (core/harness.mjs); 'claude-cli' is the claude -p fallback.
// provider: the subscription a harness run uses ('claude' | 'codex'); providerDept/providerAgent override it.
// defaultModelClaude/defaultModelCodex: the harness model per subscription (null = the balanced one, harness.mjs
// balancedModel); a roster agent's own model wins; defaultModel is the older shared setting (and the claude CLI's).
// maxRunsPerDepartment: live runs a department work queue may have at once (1 = serial).
// Limits are off by default: runBudgetUsd / runTokenCap / runMinutes
// null = no cap (enforced only when the founder sets one), planPause false = no 5-hour-window pause. Only concurrency stays.
// authority: supervised | autonomous per department; authority.default is the company-wide setting
// (autonomous) and applies to every department; founderLed lists the departments whose executive is the founder (derived
// from the roster, never set by an event) for the views. autonomyPaused: the master STOP ("Stop all sessions", top bar): while true no session starts in any
// department, live ones are stopped, queues hold, and nothing settles on its own. It is true for a log that never set
// it: a Switchyard opens stopped until the founder presses Resume.
// hardLines: the lines that stay founder-only even in an autonomous department (funds, destructive, secrets,
// humanAccess, outbound: sending, posting, publishing or applying anywhere outside the company on its behalf);
// each can be switched off by the founder. diskFloorGb: code runs wait while the SSD has less free space.
// autonomyNetwork: the hosts/ports an autonomous run may reach (null = the built-in default in core/harness.mjs
// DEFAULT_AUTONOMY_NETWORK); the founder edits it with settings.updated. A bare host is proxied, a host:port is raw TCP (ssh).
export const DEFAULT_SETTINGS = { maxConcurrentRuns: 2, runBudgetUsd: null, defaultModel: null, defaultModelClaude: null, defaultModelCodex: null, autonomy: {}, authority: { default: 'autonomous' }, hardLines: { funds: true, destructive: true, secrets: true, humanAccess: true, outbound: true }, autonomyPaused: true, planPause: false, runtime: 'harness', provider: 'claude', providerDept: {}, providerAgent: {}, runTokenCap: null, runMinutes: null, maxRunsPerDepartment: 1, diskFloorGb: 50, pausedAt: null, autonomyNetwork: null, allHands: false, memFloorMb: 1200 };

export function fold(roster, events, extra = {}) {
  const o = org(roster);
  const founderId = o.founder;
  const M = { lessons: new Map(), goals: new Map(), tasks: new Map(), messages: new Map(), deliverables: new Map(), decisions: new Map(), blockers: new Map(), directives: new Map(), runs: new Map(), queues: new Map() };
  const states = {}, access = {}, lastActIdx = {}, approvals = [], autonomyActions = [], rounds = {}, memoryReviews = [];
  const settings = { ...DEFAULT_SETTINGS, autonomy: {}, providerDept: {}, providerAgent: {}, defaultModels: {}, authority: { default: 'autonomous' }, hardLines: { funds: true, destructive: true, secrets: true, humanAccess: true, outbound: true } };
  const hist = (x, e, note = '') => { x.history.push({ ts: e.ts, actor: e.actor, type: e.type, note }); x.updatedAt = e.ts; };
  // seq: the event's place in the log; the work queue orders by it (timestamps can tie within one millisecond).
  let seq = 0;
  const make = (kind, e, obj, note) => {
    const x = { ...obj, createdBy: e.actor, createdAt: e.ts, updatedAt: e.ts, seq, history: [] };
    hist(x, e, note);
    M[kind].set(x.id, x);
    return x;
  };
  const openBlockersOn = (taskId) => [...M.blockers.values()].filter((b) => b.taskId === taskId && b.status === 'open');

  events.forEach((e, i) => {
    lastActIdx[e.actor] = i; seq = i;
    const d = e.data ?? {};
    const t = M.tasks.get(d.taskId ?? d.id);
    switch (e.type) {
      case 'goal.created':
        make('goals', e, { id: d.id, title: d.title, outcome: d.outcome, level: d.level, parentId: d.parentId ?? null, departments: d.departments ?? [], ownerId: d.ownerId ?? null, successCriteria: d.successCriteria ?? [], status: 'active', note: d.note ?? '', source: d.source ?? null }, d.note);
        break;
      case 'goal.updated': {
        const g = M.goals.get(d.id);
        if (!g) break;
        if (d.status) g.status = d.status;
        hist(g, e, d.note || `status ${d.status}`);
        break;
      }
      case 'task.created':
        make('tasks', e, { id: d.id, title: d.title, goalId: d.goalId ?? null, department: d.department, ownerId: d.ownerId ?? null, outcome: d.outcome, doneCriteria: d.doneCriteria ?? [], dependsOn: d.dependsOn ?? [], priority: d.priority ?? 'P2', collaborators: d.collaborators ?? [], request: d.request ?? null, status: 'todo', handoffs: [], deliverableIds: [], blockerIds: [], repos: d.repos ?? [], reposSeq: null, reposBy: null , fromProposal: d.fromProposal ?? null },
          d.request ? `requested by ${d.request.fromDepartment}` : '');
        break;
      case 'task.assigned':
        if (!t) break;
        t.ownerId = d.ownerId;
        hist(t, e, `assigned to @${d.ownerId}`);
        break;
      case 'task.status':
        if (!t) break;
        t.status = d.status;
        hist(t, e, d.note || `status ${d.status}`);
        break;
      case 'task.planned':
        if (!t) break;
        if (d.dependsOn) t.dependsOn = d.dependsOn;
        if (d.priority) t.priority = d.priority;
        hist(t, e, [d.dependsOn && (d.dependsOn.length ? `waits on ${d.dependsOn.join(', ')}` : 'waits on nothing'), d.priority && `priority ${d.priority}`, d.note].filter(Boolean).join(' · '));
        break;
      case 'task.repos':   // the repos the task changes: its code runs take turns in their shared folders (core/workdir.mjs)
        if (!t) break;
        Object.assign(t, { repos: d.repos, reposSeq: i, reposBy: e.actor });
        hist(t, e, d.repos.length ? `repos: ${d.repos.join(', ')}` : 'no repos');
        break;
      case 'task.handoff':
        if (!t) break;
        t.handoffs.push({ ts: e.ts, actor: e.actor, fromDepartment: t.department, fromOwnerId: t.ownerId, toDepartment: d.toDepartment, toOwnerId: d.toOwnerId ?? null, note: d.note });
        t.department = d.toDepartment;
        t.ownerId = d.toOwnerId ?? null;
        hist(t, e, `handed off to ${d.toDepartment}${d.toOwnerId ? ' @' + d.toOwnerId : ''}: ${d.note}`);
        break;
      case 'message.posted': {
        const mentions = [...new Set([...String(d.text ?? '').matchAll(/@([a-z0-9][a-z0-9-]*[a-z0-9])/g)].map((m) => m[1]))].filter((id) => id === founderId || o.agents.has(id));
        M.messages.set(d.id, { id: d.id, ts: e.ts, actor: e.actor, channel: d.channel, text: d.text, refs: d.refs ?? {}, kind: d.kind ?? 'message', mentions, seq: i });
        break;
      }
      case 'deliverable.submitted': {
        if (!t) break;
        // A newer deliverable replaces one still awaiting review: only the newest is reviewed (Review Room, Founder's Office).
        for (const id of t.deliverableIds) {
          const old = M.deliverables.get(id);
          if (old?.status === 'submitted') { Object.assign(old, { status: 'superseded', supersededBy: d.id }); hist(old, e, `superseded by ${d.id}`); }
        }
        make('deliverables', e, { id: d.id, taskId: d.taskId, title: d.title, summary: d.summary, links: d.links ?? [], checks: d.checks ?? [], submittedBy: e.actor, reviewer: d.reviewer ?? routedTo(roster, e.actor), status: 'submitted', note: '', reviewedBy: null, reviewedAt: null }, d.title);
        t.status = 'in_review';
        t.deliverableIds.push(d.id);
        hist(t, e, `deliverable ${d.id} submitted`);
        break;
      }
      case 'deliverable.reviewed': {
        const dl = M.deliverables.get(d.id);
        if (!dl) break;
        Object.assign(dl, { status: d.verdict, note: d.note ?? '', reviewedBy: e.actor, reviewedAt: e.ts, reviewSeq: i });
        hist(dl, e, `${d.verdict}${d.note ? ': ' + d.note : ''}`);
        const task = M.tasks.get(dl.taskId);
        if (task) { task.status = d.verdict === 'approved' ? 'done' : 'in_progress'; hist(task, e, `${dl.id} ${d.verdict}`); }
        break;
      }
      case 'decision.requested':
      case 'blocker.raised': {
        const isQ = e.type === 'decision.requested';
        const base = { id: d.id, severity: d.severity ?? 'S3', routedTo: d.routedTo ?? routedTo(roster, e.actor), status: 'open', source: d.source ?? null, department: d.department ?? o.deptOf(e.actor), escalations: 0, hardLine: d.hardLine ?? null };
        if (isQ) {
          make('decisions', e, { ...base, title: d.title, context: d.context, options: d.options ?? [], recommendation: d.recommendation ?? null, ifNoDecision: d.ifNoDecision ?? null, refs: d.refs ?? {}, requestedBy: e.actor, choice: null, rationale: null, decidedBy: null, decidedAt: null, proposal: d.proposal ?? null, ask: d.ask ?? null }, d.title);
        } else {
          make('blockers', e, { ...base, taskId: d.taskId ?? null, kind: d.kind, summary: d.summary, needs: d.needs, raisedBy: e.actor, resolution: null, resolvedBy: null, resolvedAt: null }, d.summary);
          if (t) {
            t.blockerIds.push(d.id);
            if (!['done', 'cancelled'].includes(t.status)) t.status = 'blocked';
            hist(t, e, `blocked by ${d.id}`);
          }
        }
        break;
      }
      case 'decision.escalated':
      case 'blocker.escalated': {
        const x = M[e.type.startsWith('decision') ? 'decisions' : 'blockers'].get(d.id);
        if (!x) break;
        x.routedTo = d.to ?? o.up(x.routedTo) ?? x.routedTo;
        x.escalations++;
        hist(x, e, `escalated to @${x.routedTo}${d.note ? ': ' + d.note : ''}`);
        break;
      }
      case 'decision.made': {
        const q = M.decisions.get(d.id);
        if (!q) break;
        Object.assign(q, { status: 'decided', choice: d.choice, rationale: d.rationale ?? '', decidedBy: e.actor, decidedAt: e.ts, decideSeq: i });
        hist(q, e, d.choice);
        break;
      }
      case 'blocker.resolved': {
        const b = M.blockers.get(d.id);
        if (!b) break;
        Object.assign(b, { status: 'resolved', resolution: d.resolution, resolvedBy: e.actor, resolvedAt: e.ts, resolveSeq: i });
        hist(b, e, d.resolution);
        const task = M.tasks.get(b.taskId);
        if (task && task.status === 'blocked' && !openBlockersOn(task.id).length) { task.status = 'in_progress'; hist(task, e, `${b.id} resolved`); }
        break;
      }
      case 'directive.issued':
        M.directives.set(d.id, { id: d.id, ts: e.ts, actor: e.actor, text: d.text, departments: d.departments ?? [] });
        break;
      case 'agent.state':
        states[d.agentId] = { state: d.state, taskId: d.taskId ?? null, note: d.note ?? '', ts: e.ts };
        lastActIdx[d.agentId] = i;
        break;
      case 'access.granted':
        access[d.agentId] = (access[d.agentId] ?? []).filter((g) => g.scope !== d.scope).concat({ scope: d.scope, note: d.note ?? '', ts: e.ts, by: e.actor });
        break;
      case 'access.revoked':
        access[d.agentId] = (access[d.agentId] ?? []).filter((g) => g.scope !== d.scope);
        break;
      case 'run.requested':
        M.runs.set(d.id, { id: d.id, agentId: d.agentId, taskId: d.taskId ?? null, prompt: d.prompt ?? '', status: 'requested', kind: d.kind ?? null, requestedBy: e.actor, requestedAt: e.ts, seq: i, sessionId: null, pid: null, startedAt: null, finishedAt: null, exitCode: null, costUsd: null, summary: null, via: d.via ?? null, batchId: d.batchId ?? null, deliverableId: d.deliverableId ?? null, decisionId: d.decisionId ?? null, blockerId: d.blockerId ?? null });
        break;
      case 'run.cancelled': {
        const r = M.runs.get(d.id);
        if (r?.status === 'requested') Object.assign(r, { status: 'cancelled', finishedAt: e.ts, summary: d.note || 'cancelled before it started' });
        break;
      }
      case 'queue.started':
        make('queues', e, { id: d.id, department: d.department, taskIds: d.taskIds ?? [], status: 'running' }, `${(d.taskIds ?? []).length} tasks`);
        break;
      case 'queue.paused':
      case 'queue.resumed':
      case 'queue.stopped': {
        const q = M.queues.get(d.id);
        if (!q) break;
        q.status = { 'queue.paused': 'paused', 'queue.resumed': 'running', 'queue.stopped': 'stopped' }[e.type];
        hist(q, e, d.note || q.status);
        // Stop cancels what has not started; a live run finishes (or the founder stops it).
        if (q.status === 'stopped') for (const r of M.runs.values()) if (r.batchId === q.id && r.status === 'requested') Object.assign(r, { status: 'cancelled', finishedAt: e.ts, summary: `queue ${q.id} stopped` });
        break;
      }
      case 'run.started': {
        const r = M.runs.get(d.id) ?? { id: d.id, prompt: '', requestedBy: null, requestedAt: null, seq: i, finishedAt: null, exitCode: null, costUsd: null, summary: null };
        Object.assign(r, { agentId: d.agentId, taskId: d.taskId ?? null, sessionId: d.sessionId ?? null, pid: d.pid ?? null, status: 'running', startedAt: e.ts, runtime: d.runtime ?? 'claude-cli', provider: d.provider ?? null, model: d.model ?? null, permissionMode: d.permissionMode ?? null });
        M.runs.set(d.id, r);
        break;
      }
      case 'run.finished': {
        const r = M.runs.get(d.id);
        if (!r) break;
        Object.assign(r, { status: 'finished', exitCode: d.exitCode ?? null, costUsd: d.costUsd ?? null, summary: d.summary ?? null, finishedAt: e.ts, sessionId: d.sessionId ?? r.sessionId, tokens: d.tokens ?? null, cacheRead: d.cacheRead ?? null, cap: d.cap ?? null, stopped: d.stopped ?? null });
        break;
      }
      case 'settings.updated': {
        const [map, k] = /^(autonomy|providerDept|providerAgent|authority|hardLines|defaultModels)\.(.+)$/.exec(String(d.key))?.slice(1) ?? [];
        if (!map) settings[d.key] = d.value;
        else if (d.value === null) delete settings[map][k];
        else settings[map][k] = d.value;
        break;
      }
      // pausedAt: when the stop began (null while it is only the default of a log that never set it).
      case 'autonomy.paused': settings.autonomyPaused = true; settings.pausedAt ??= e.ts; break;
      case 'autonomy.resumed': settings.autonomyPaused = false; settings.pausedAt = null; break;
      case 'autonomy.action':
        autonomyActions.push({ id: e.id, ts: e.ts, actor: e.actor, runId: d.runId ?? null, agentId: d.agentId ?? e.actor, kind: d.kind, summary: d.summary, target: d.target ?? null });
        break;
      case 'harness.approval':
        approvals.push({ id: e.id, ts: e.ts, actor: e.actor, ...d });
        break;
      default: if (foldLesson(M, e, make, hist) || foldRound(rounds, e) || foldMemoryReview(memoryReviews, e)) break; // a type this build has no rule for (one a newer or older build wrote) is kept in events and otherwise ignored
    }
  });

  settings.founderLed = roster.departments.filter((d) => d.executive === founderId).map((d) => d.id);
  const runs = [...M.runs.values()];
  for (const r of runs) {
    r.live = r.status === 'running' && isAlive(r.pid);
    if (r.status === 'running' && !r.live) r.status = 'lost'; // the process died without a run.finished
  }
  const snap = {
    home: extra.home ?? null, stateDir: extra.stateDir ?? null, roster, founderId,
    goals: [...M.goals.values()], tasks: [...M.tasks.values()], messages: [...M.messages.values()],
    deliverables: [...M.deliverables.values()], decisions: [...M.decisions.values()], blockers: [...M.blockers.values()],
    directives: [...M.directives.values()], runs, access, settings, approvals, autonomyActions, events, lessons: [...M.lessons.values()], rounds, memoryReviews, corruptLines: extra.corruptLines ?? 0,
  };
  const queues = [...M.queues.values()]; const newer = newestQueueOf(queues);
  for (const q of queues) Object.assign(q, queueProgress(snap, q, newer));
  snap.queues = queues;
  Object.defineProperty(snap, 'byId', { value: { ...M, agents: o.agents, departments: o.depts } });
  Object.defineProperty(snap, 'lastActIdx', { value: lastActIdx });
  Object.defineProperty(snap, 'inbox', { value: (id) => inbox(snap, id) });
  Object.defineProperty(snap, 'ceoItems', { value: () => ceoItems(snap) });
  snap.presence = computePresence(snap, states);
  snap.byDepartment = departmentStats(snap);
  snap.ceo = ceoItems(snap);
  return snap;
}

// ---------- derived views ----------

const OPEN_TASK = (t) => !['done', 'cancelled'].includes(t.status);

/** Everything waiting on one person. Unread mentions = mentions newer than that person's last event. */
export function inbox(snap, id) {
  const o = org(snap.roster);
  const leads = snap.roster.departments.filter((d) => d.executive === id).map((d) => d.id);
  const seen = snap.lastActIdx?.[id] ?? -1;
  return {
    agentId: id,
    tasks: snap.tasks.filter((t) => t.ownerId === id && OPEN_TASK(t) && t.status !== 'blocked'),
    // Owned tasks in review with the founder (task status 'blocked'): watched, not worked; they return on approval.
    inReview: snap.tasks.filter((t) => t.ownerId === id && t.status === 'blocked'),
    queue: snap.tasks.filter((t) => !t.ownerId && OPEN_TASK(t) && leads.includes(t.department)),
    reviews: snap.deliverables.filter((d) => d.status === 'submitted' && d.reviewer === id),
    decisions: snap.decisions.filter((q) => q.status === 'open' && q.routedTo === id),
    blockers: snap.blockers.filter((b) => b.status === 'open' && b.routedTo === id),
    mentions: snap.messages.filter((m) => m.mentions.includes(id) && m.actor !== id && m.seq > seen),
    reports: o.reportsOf(id).map((a) => a.id),
  };
}

/** A task's thread, oldest first: messages on task:<id> or referring to it. */
export function taskThread(snap, taskId) {
  return snap.messages.filter((m) => m.channel === `task:${taskId}` || m.refs?.taskId === taskId);
}

/** The inbox as one list, most urgent first, newest first within the same urgency: [{ kind, item, urgency, ts }].
 * kind: decision | blocker | review | mention | task | queue. Urgency: S1/S2 items and P0 tasks first, then reviews owed
 * and unread mentions, then the rest by severity or priority; the unassigned queue last. */
export function inboxRanked(snap, id, ib = inbox(snap, id)) {
  const sev = (s) => ({ S1: 0, S2: 1, S3: 3, S4: 4 })[s] ?? 3;
  const pri = (p) => ({ P0: 1, P1: 3, P2: 4, P3: 5 })[p] ?? 4;
  const rows = [
    ...ib.decisions.map((x) => ({ kind: 'decision', item: x, urgency: sev(x.severity), ts: x.updatedAt })),
    ...ib.blockers.map((x) => ({ kind: 'blocker', item: x, urgency: sev(x.severity), ts: x.updatedAt })),
    ...ib.reviews.map((x) => ({ kind: 'review', item: x, urgency: 2, ts: x.updatedAt })),
    ...ib.mentions.map((x) => ({ kind: 'mention', item: x, urgency: 2, ts: x.ts })),
    ...ib.tasks.map((x) => ({ kind: 'task', item: x, urgency: pri(x.priority) - (x.status === 'blocked' ? 0.5 : 0), ts: x.updatedAt })),
    ...ib.queue.map((x) => ({ kind: 'queue', item: x, urgency: pri(x.priority) + 1, ts: x.updatedAt })),
  ];
  return rows.sort((a, b) => a.urgency - b.urgency || String(b.ts ?? '').localeCompare(String(a.ts ?? '')) || (b.item?.seq ?? 0) - (a.item?.seq ?? 0));   // same millisecond: the later event first
}

function health(snap, deptId) {
  const open = (x) => x.status === 'open' && x.department === deptId;
  const blockers = snap.blockers.filter(open), decisions = snap.decisions.filter(open);
  if ([...blockers, ...decisions].some((x) => x.severity === 'S1')) return 'red';
  if (blockers.length || snap.tasks.some((t) => t.department === deptId && t.status === 'blocked') || decisions.some((q) => q.routedTo === snap.founderId)) return 'amber';
  return 'green';
}

export function departmentStats(snap) {
  const out = {};
  for (const d of snap.roster.departments) {
    const tasks = snap.tasks.filter((t) => t.department === d.id);
    const open = tasks.filter(OPEN_TASK);
    const byStatus = {};
    for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const agents = snap.roster.agents.filter((a) => a.department === d.id);
    out[d.id] = {
      id: d.id, name: d.name, group: d.group, executive: d.executive,
      agents: agents.length, working: agents.filter((a) => snap.presence[a.id]?.state === 'working').length,
      openTasks: open.length, unassigned: open.filter((t) => !t.ownerId).length, byStatus,
      openBlockers: snap.blockers.filter((b) => b.status === 'open' && b.department === d.id).length,
      openDecisions: snap.decisions.filter((q) => q.status === 'open' && q.department === d.id).length,
      pendingReviews: snap.deliverables.filter((x) => x.status === 'submitted' && tasks.some((t) => t.id === x.taskId)).length,
      health: health(snap, d.id),
      // Start fixing: what a new queue would take now, and the open queue if there is one.
      eligible: eligibleTasks(snap, d.id).map((t) => t.id),
      queueId: (snap.queues ?? []).filter((q) => q.department === d.id && !q.finished).at(-1)?.id ?? null,
    };
  }
  return out;
}

/** The Founder's Office: only what is routed to the founder. */
export function ceoItems(snap) {
  const o = org(snap.roster);
  const reports = snap.messages.filter((m) => m.kind === 'report');
  const company = snap.goals.filter((g) => g.level === 'company');
  const goals = company.map((g) => {
    const objectives = snap.goals.filter((x) => x.parentId === g.id);
    const ids = new Set([g.id, ...objectives.map((x) => x.id)]);
    const tasks = snap.tasks.filter((t) => ids.has(t.goalId));
    const count = (s) => tasks.filter((t) => t.status === s).length;
    return { ...g, objectives: objectives.map((x) => ({ id: x.id, title: x.title, status: x.status, departments: x.departments, ownerId: x.ownerId })), tasks: { total: tasks.length, done: count('done'), blocked: count('blocked'), inReview: count('in_review') } };
  });
  const pulse = snap.roster.departments.map((d) => {
    const r = reports.filter((m) => o.deptOf(m.actor) === d.id).at(-1) ?? null;
    const stated = r && /health:\s*(green|amber|red)/i.exec(r.text)?.[1]?.toLowerCase();
    return { department: d.id, name: d.name, executive: d.executive, report: r && { id: r.id, ts: r.ts, actor: r.actor, text: r.text }, statedHealth: stated || null, health: snap.byDepartment?.[d.id]?.health ?? health(snap, d.id) };
  });
  const founderId = o.founder;
  const execOrFounder = (id) => id === founderId || o.levelOf(id) === 'executive';
  return {
    decisions: snap.decisions.filter((q) => q.status === 'open' && q.routedTo === founderId),
    blockers: snap.blockers.filter((b) => b.status === 'open' && b.routedTo === founderId),
    reviews: snap.deliverables.filter((d) => d.status === 'submitted' && d.reviewer === founderId),
    directives: snap.directives,
    goals,
    reports,
    pulse,
    recentlyApproved: snap.deliverables.filter((d) => d.status === 'approved' && execOrFounder(d.reviewer)).slice(-10).reverse(),
  };
}
