// The Start work and Start fixing states the views draw (src/lib/work.ts, run here by Node's type stripping), on real
// core snapshots of a scratch home plus hand-made live-run lists (what main's switchyard:run:list returns).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { scratch } from './helpers.mjs';
import { startQueue } from '../core/runtime.mjs';
import { STOPPED, authorityOf, capNow, capsNote, fixState, isAutonomousDept, lastQueueLine, progressLine, startWorkState, tokensLine } from '../src/lib/work.ts';
import { STOPPED as CORE_STOPPED, authorityOf as coreAuthorityOf, isAutonomousDept as coreIsAutonomousDept } from '../core/queue.mjs';
import { authorityOf as cardAuthorityOf } from '../src/lib/sessions.ts';
import { CORE_VERSION, coreChoice } from '../core/store.mjs';

const s = scratch(); s.go();   // a fresh log opens stopped: Resume
s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' }); // the supervised ladder: Thea's blocker is with Wendell
after(() => s.cleanup());
const task = (title, ownerId, extra = {}) => s.put('founder', 'task.created', { title, outcome: 'o', doneCriteria: ['c'], department: 'charts', ...(ownerId ? { ownerId } : {}), ...extra }).id;
const T = (id) => s.snap().byId.tasks.get(id);
const state = (id, live = []) => startWorkState(s.snap(), T(id), live);
const running = (id, agentId, taskId, extra = {}) => ({ id, agentId, taskId, state: 'running', pid: null, startedAt: Date.now() - 65_000, tail: [], tokens: 1234, cacheRead: 50, sessionId: 'csess', ...extra });

test('Start work: the state machine', () => {
  const dep = task('Dependency', 'rowan-pike');
  const free = task('Free', 'thea-marsh');
  const waits = task('Waits', 'thea-marsh', { dependsOn: [dep] });
  const nobody = task('Nobody', null);
  const hers = task('The founder', 'founder', { department: 'harbor' });
  assert.deepEqual(state(free), { kind: 'ready', agentId: 'thea-marsh', behind: null });
  assert.equal(state(nobody).kind, 'assign');
  const w = state(waits); assert.equal(w.kind, 'disabled'); assert.match(w.reason, new RegExp(`Waits on ${dep} \\(todo\\)`));
  assert.match(state(hers).reason, /Maya Okafor owns this task/);
  // A live run of the owner on another task: the click queues behind it.
  const other = running('R-AAAAAA', 'thea-marsh', dep);
  assert.deepEqual(state(free, [other]).behind, { runId: 'R-AAAAAA', taskId: dep });
  // Clicked: queued with its place, then running as the owner.
  const r = s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: free, via: 'start-work' });
  assert.deepEqual(state(free), { kind: 'queued', runId: r.id, agentId: 'thea-marsh', place: null, note: 'queued', via: 'start-work' }, 'before main answers');
  const q = state(free, [{ id: r.id, agentId: 'thea-marsh', taskId: free, state: 'queued', pid: null, startedAt: null, tail: [], note: '2nd in line: waiting for a free run slot (2 of 2 running)', place: 2, via: 'start-work' }]);
  assert.equal(q.place, 2); assert.match(q.note, /2nd in line/);
  const run = state(free, [running(r.id, 'thea-marsh', free)]);
  assert.equal(run.kind, 'running'); assert.equal(run.tokens, 1234); assert.equal(run.review, false); assert.ok(run.stoppable);
  // A review item disables it with the reason; in review shows the reviewer; done hides it.
  s.put('founder', 'run.cancelled', { id: r.id });
  s.put('thea-marsh', 'blocker.raised', { taskId: free, kind: 'access', summary: 'needs the docs repo', needs: 'write:docs-site', hardLine: 'keys' });
  const b = state(free); assert.equal(b.kind, 'disabled'); assert.match(b.reason, /In review: B-[0-9A-Z]{6} \(with .+\): needs the docs repo/);
  const d = s.put('rowan-pike', 'deliverable.submitted', { taskId: dep, title: 'D', summary: 's', links: ['x.md'] });
  assert.deepEqual(state(dep), { kind: 'review', reviewer: 'odette-finch', deliverableId: d.id });
  assert.equal(state(dep, [running('R-BBBBBB', 'odette-finch', dep)]).review, true, 'a review run on the task shows as running, as its reviewer');
  s.put('odette-finch', 'deliverable.reviewed', { id: d.id, verdict: 'approved' });
  assert.equal(state(dep).kind, 'hidden');
  assert.equal(state(waits).kind, 'ready', 'its dependency is done now');
});

test('Start fixing: idle with the eligible count, then the progress line', () => {
  const t = scratch(); t.go();
  try {
    for (const [title, owner] of [['A', 'thea-marsh'], ['B', 'rowan-pike'], ['C', 'wendell-ashby']]) t.put('founder', 'task.created', { title, outcome: 'o', doneCriteria: ['c'], department: 'charts', ownerId: owner });
    let st = fixState(t.snap(), 'charts', []);
    assert.deepEqual([st.kind, st.eligible, st.last], ['idle', 3, null]);
    assert.equal(fixState(t.snap(), 'tides', []).eligible, 0);
    const q = startQueue({ ...t.opts, department: 'charts' });
    st = fixState(t.snap(), 'charts', []);
    assert.equal(st.kind, 'active'); assert.equal(st.line, '0 of 3 done · 3 queued');
    const runs = t.snap().runs.filter((r) => r.batchId === q.id);
    t.put('system', 'run.started', { id: runs[0].id, agentId: runs[0].agentId, taskId: runs[0].taskId, sessionId: 'x', pid: process.pid });
    const held = runs.slice(1).map((r) => ({ id: r.id, agentId: r.agentId, taskId: r.taskId, state: 'queued', pid: null, startedAt: null, tail: [], place: 1, plan: true, batchId: q.id }));
    st = fixState(t.snap(), 'charts', held);
    assert.equal(st.line, '0 of 3 done · 1 running · 2 queued · paused at plan limit'); assert.ok(st.planHeld);
    t.put('founder', 'queue.paused', { id: q.id });
    assert.equal(progressLine(t.snap().queues[0]), '0 of 3 done · 1 running · 2 queued · paused');
    t.put('founder', 'queue.stopped', { id: q.id });
    st = fixState(t.snap(), 'charts', []);
    assert.equal(st.kind, 'idle'); assert.equal(st.last.id, q.id); assert.equal(st.eligible, 2, 'the two cancelled ones are open again');
  } finally { t.cleanup(); }
});

test('Start fixing: a queue left with only blocked tasks waits on its blockers, not finished', () => {
  const t = scratch(); t.go();
  try {
    const id = t.put('founder', 'task.created', { title: 'A', outcome: 'o', doneCriteria: ['c'], department: 'charts', ownerId: 'thea-marsh' }).id;
    const q = startQueue({ ...t.opts, department: 'charts' });
    const r = t.snap().runs.find((x) => x.batchId === q.id);
    t.put('system', 'run.started', { id: r.id, agentId: r.agentId, taskId: id, sessionId: 'x', pid: process.pid });
    const b = t.put('thea-marsh', 'blocker.raised', { taskId: id, kind: 'access', summary: 'needs a grant', needs: 'a grant', hardLine: 'keys' });
    t.put('system', 'run.finished', { id: r.id, exitCode: 0 });
    let st = fixState(t.snap(), 'charts', []);
    assert.equal(st.kind, 'idle');
    assert.equal(lastQueueLine(st.last), 'waiting on review (1) · 0 of 1 done');
    t.put('founder', 'blocker.resolved', { id: b.id, resolution: 'granted' });
    st = fixState(t.snap(), 'charts', []);
    assert.equal(st.kind, 'active', 'it wakes when the blocker is resolved'); assert.equal(st.line, '0 of 1 done · 1 queued');
    t.put('founder', 'queue.stopped', { id: q.id });
    assert.equal(lastQueueLine(fixState(t.snap(), 'charts', []).last), 'last: 0 of 1 done', 'a stopped queue waits on nothing');
  } finally { t.cleanup(); }
});

test('the master STOP: Start work and Start fixing say "Stopped — press Resume in the top bar"', () => {
  const t = scratch(); after(() => t.cleanup());   // a fresh log opens stopped
  assert.equal(STOPPED, CORE_STOPPED, 'the views and core say the same');
  const id = t.put('founder', 'task.created', { title: 'X', outcome: 'o', doneCriteria: ['c'], department: 'charts', ownerId: 'thea-marsh' }).id;
  const none = t.put('founder', 'task.created', { title: 'Y', outcome: 'o', doneCriteria: ['c'], department: 'charts' }).id;
  assert.deepEqual(startWorkState(t.snap(), t.snap().byId.tasks.get(id), []), { kind: 'disabled', reason: STOPPED });
  assert.equal(startWorkState(t.snap(), t.snap().byId.tasks.get(none), []).kind, 'assign', 'assigning an owner is not a start');
  const f = fixState(t.snap(), 'charts', []); assert.equal(f.kind, 'idle'); assert.equal(f.stopped, true); assert.ok(f.eligible >= 1);
  t.go();
  assert.equal(startWorkState(t.snap(), t.snap().byId.tasks.get(id), []).kind, 'ready');
  assert.equal(fixState(t.snap(), 'charts', []).stopped, false);
  startQueue({ ...t.opts, department: 'charts' });
  t.put('founder', 'autonomy.paused', {});
  const a = fixState(t.snap(), 'charts', []); assert.equal(a.kind, 'active'); assert.ok(a.stopped); assert.match(a.line, /held: everything is stopped/);
});

test('null caps (off by default): the Run dialog, the task drawer and the CEO levers words', () => {
  const off = { runBudgetUsd: null, runTokenCap: null, runMinutes: null };
  assert.equal(capsNote(off), 'No per-run cap.');
  assert.equal(capsNote({ runBudgetUsd: 3, runTokenCap: 1_500_000, runMinutes: 45 }), 'Stops at $3 / 1,500,000 tokens / 45 min.');
  assert.equal(capsNote({ ...off, runTokenCap: 10_000 }), 'Stops at 10,000 tokens.');
  assert.equal(tokensLine(12_345, null), '12,345 tokens'); assert.equal(tokensLine(12_345, undefined), '12,345 tokens');
  assert.equal(tokensLine(12_345, 1_500_000), '12,345 of 1,500,000 tokens'); assert.equal(tokensLine(null, null), 'tokens: after the first reply');
  assert.equal(capNow(null, (n) => `${n} min`), 'off'); assert.equal(capNow(undefined, String), 'off'); assert.equal(capNow(45, (n) => `${n} min`), '45 min');
  // A fresh snapshot's settings, as the views read them, carry null caps.
  const t = scratch(); after(() => t.cleanup());
  const st = t.snap().settings; assert.deepEqual([st.runBudgetUsd, st.runTokenCap, st.runMinutes], [null, null, null]);
  assert.equal(capsNote(st), 'No per-run cap.');
});

test('core version guard: the app runs the Switchyard folder\'s core only at the same CORE_VERSION', () => {
  assert.ok(Number.isInteger(CORE_VERSION) && CORE_VERSION > 20260000);
  assert.deepEqual(coreChoice(CORE_VERSION), { use: 'switchyard', notice: null });
  assert.deepEqual(coreChoice(CORE_VERSION + 1), { use: 'bundled', notice: 'Switchyard code is newer than this app — install the new build' });
  const older = coreChoice(CORE_VERSION - 1); assert.equal(older.use, 'bundled'); assert.match(older.notice, /This app is newer than the Switchyard code/);
  assert.equal(coreChoice(0).use, 'bundled', 'a Switchyard core from before the export');
  assert.deepEqual(coreChoice(null), { use: 'bundled', notice: null }, 'no core/ in the Switchyard folder');
});

test('authority: the views and core give the same verdict, every department on the company default, founder-led included', () => {
  const t = scratch();
  try {
    const depts = t.snap().roster.departments.map((d) => d.id);
    const check = (why) => {
      const snap = t.snap();
      assert.deepEqual(snap.settings.founderLed, ['harbor'], 'the fold derives the founder-led departments from the roster');
      for (const d of depts) {
        const core = coreAuthorityOf(snap.settings, d);
        assert.equal(authorityOf(snap.settings, d), core, `${why}: ${d} (work.ts)`);
        assert.equal(cardAuthorityOf(snap, d).mode, core, `${why}: ${d} (sessions.ts)`);
        assert.equal(isAutonomousDept(snap.settings, d), coreIsAutonomousDept(snap.settings, d), `${why}: ${d}`);
      }
      return Object.fromEntries(depts.map((d) => [d, authorityOf(snap.settings, d)]));
    };
    let a = check('a fresh company');
    assert.deepEqual([a.harbor, a.charts], ['autonomous', 'autonomous'], 'the founder leads Harbor: it follows the autonomous default too');
    t.put('founder', 'settings.updated', { key: 'authority.harbor', value: 'supervised' });
    assert.equal(check('set to supervised').harbor, 'supervised');
    t.put('founder', 'settings.updated', { key: 'authority.harbor', value: null });
    t.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' });
    t.put('founder', 'settings.updated', { key: 'authority.charts', value: 'autonomous' });
    a = check('a supervised default with one override');
    assert.deepEqual([a.harbor, a.charts, a.tides], ['supervised', 'autonomous', 'supervised'], 'the supervised default reaches Harbor');
    // A settings object with no founderLed list (hand-made, or from a core that does not derive it) falls to the default.
    const bare = { ...t.snap().settings, founderLed: undefined, authority: { default: 'autonomous' } };
    assert.equal(authorityOf(bare, 'harbor'), coreAuthorityOf(bare, 'harbor'));
  } finally { t.cleanup(); }
});
