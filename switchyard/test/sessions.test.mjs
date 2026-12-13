// The Review Room's Sessions tab (src/lib/sessions.ts, run here by Node's type stripping): cards, origins, states,
// groups and lanes on real core snapshots of a scratch home, plus hand-made live-run lists (what main's switchyard:run:list
// returns). Some events are folded in by hand (raw events through core's fold), so the selectors are checked on their own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { scratch } from './helpers.mjs';
import { fold } from '../core/store.mjs';
import { startQueue } from '../core/runtime.mjs';
import { authorityOf as coreAuthorityOf } from '../core/queue.mjs';
import { DAY_MS, authorityOf, compact, filterCards, laneOrder, lanes, NO_FILTERS, sessionCards, sessionSummary, trailOf } from '../src/lib/sessions.ts';

const s = scratch(); s.go();   // a fresh log opens stopped: Resume
after(() => s.cleanup());
const goal = s.put('founder', 'goal.created', { title: 'Data stays available', outcome: 'o', level: 'company' }).id;
const obj = s.put('founder', 'goal.created', { title: 'Every batch fetchable from two replicas', outcome: 'o', level: 'department', departments: ['buoys'], parentId: goal }).id;
const task = (title, department, ownerId, extra = {}) => s.put('founder', 'task.created', { title, outcome: 'o', doneCriteria: ['c'], department, ownerId, ...extra }).id;
const card = (cards, key) => cards.find((c) => c.key === key);
const running = (id, agentId, taskId, extra = {}) => ({ id, agentId, taskId, state: 'running', pid: null, startedAt: Date.now() - 65_000, tail: [], tokens: 18_352, cacheRead: 52_439, sessionId: 'csess', ...extra });

test('a queue run: queued with its place, then running with the live tail and tokens; origin and trail', () => {
  const probe = task('Replica catch-up probe', 'buoys', 'cormac-hale', { goalId: obj, priority: 'P1' });
  const q = startQueue({ ...s.opts, department: 'buoys' });
  const r = s.snap().runs.find((x) => x.batchId === q.id);
  let cards = sessionCards(s.snap(), [{ id: r.id, agentId: r.agentId, taskId: probe, state: 'queued', pid: null, startedAt: null, tail: [], note: '2nd in line: waiting for a free run slot (2 of 2 running)', place: 2, via: 'queue', batchId: q.id }]);
  let c = card(cards, `cormac-hale/${probe}`);
  assert.equal(c.state, 'queued'); assert.equal(c.place, 2); assert.match(c.activity, /2nd in line/);
  assert.deepEqual(c.origin, { kind: 'queue', label: `Start fixing queue ${q.id}`, ref: q.id });
  assert.deepEqual(trailOf(s.snap(), s.snap().byId.tasks.get(probe)).map((x) => x.kind), ['company', 'department', 'task']);
  assert.deepEqual(c.trail.map((x) => x.title), ['Data stays available', 'Every batch fetchable from two replicas', 'Replica catch-up probe']);
  assert.deepEqual([c.deptName, c.group, c.provider], ['Buoys', 'Product', 'claude']);
  s.put('system', 'run.started', { id: r.id, agentId: r.agentId, taskId: probe, sessionId: 'csess', pid: process.pid, runtime: 'harness', provider: 'claude', model: 'claude-sonnet-4-5' });
  cards = sessionCards(s.snap(), [running(r.id, r.agentId, probe, { tail: ['session csess · m · workspace_write', '→ switchyard switchyard say T working', '← result ok'] })]);
  c = card(cards, `cormac-hale/${probe}`);
  assert.equal(c.state, 'running'); assert.equal(c.activity, '→ switchyard say T working', 'tool results and the session banner are skipped');
  assert.equal(card(sessionCards(s.snap(), [running(r.id, r.agentId, probe, { tail: [`→ switchyard switchyard say ${probe} Reading the charter.`] })]), `cormac-hale/${probe}`).activity, 'Reading the charter.', 'a say reads as what was said');
  assert.deepEqual([c.tokens, c.cacheRead, c.model, c.stoppable], [18_352, 52_439, 'claude-sonnet-4-5', true]);
  // A question in the session: waiting on the founder, with the question.
  cards = sessionCards(s.snap(), [running(r.id, r.agentId, probe, { tail: ['→ x', '? waiting on a person: May I read the server logs?'] })]);
  c = card(cards, `cormac-hale/${probe}`);
  assert.equal(c.state, 'waiting'); assert.match(c.detail, /May I read the server logs\?/);
  // The engine's pending question (switchyard:sessions:questions) is the truth when the app has it.
  c = card(sessionCards(s.snap(), [running(r.id, r.agentId, probe, { tail: ['→ x'] })], { questions: { csess: 'Ship behind preview first?' } }), `cormac-hale/${probe}`);
  assert.deepEqual([c.state, c.detail], ['waiting', 'waiting on your answer: Ship behind preview first?']);
  assert.equal(card(sessionCards(s.snap(), [], { waiting: ['csess'], questions: {} }), `cormac-hale/${probe}`).state, 'running', 'the engine says nothing is pending: a stale notice does not count');
  // The Workbench notice alone (no tail in this window) also says waiting.
  assert.equal(card(sessionCards(s.snap(), [], { waiting: ['csess'] }), `cormac-hale/${probe}`).state, 'waiting');
  assert.equal(card(sessionCards(s.snap(), []), `cormac-hale/${probe}`).stoppable, false, 'a live run another window holds is not stoppable here');
  // Delivered, then its review run is its own session (the reviewer), and the rework continues the first one.
  const d = s.put('cormac-hale', 'deliverable.submitted', { taskId: probe, title: 'Probe', summary: 's', links: ['x.md'] });
  s.put('system', 'run.finished', { id: r.id, exitCode: 0, tokens: 20_000, cacheRead: 60_000 });
  c = card(sessionCards(s.snap(), []), `cormac-hale/${probe}`);
  assert.equal(c.state, 'delivered'); assert.match(c.detail, new RegExp(`${d.id} in review with `)); assert.equal(c.tokens, 20_000);
  const reviewer = s.snap().byId.deliverables.get(d.id).reviewer;
  const rv = s.put('system', 'run.requested', { agentId: reviewer, taskId: probe, batchId: q.id, via: 'review', deliverableId: d.id });
  s.put('system', 'run.started', { id: rv.id, agentId: reviewer, taskId: probe, sessionId: 'crev', pid: process.pid, runtime: 'harness', provider: 'codex' });
  s.put(reviewer, 'deliverable.reviewed', { id: d.id, verdict: 'changes_requested', note: 'add sources' });
  s.put('system', 'run.finished', { id: rv.id, exitCode: 0 });
  cards = sessionCards(s.snap(), []);
  c = card(cards, `${reviewer}/${probe}`);
  assert.deepEqual([c.state, c.detail, c.origin.label, c.provider], ['delivered', `${d.id} changes requested`, `Review of ${d.id}`, 'codex']);
  const rw = s.put('system', 'run.requested', { agentId: 'cormac-hale', taskId: probe, batchId: q.id, via: 'rework', deliverableId: d.id });
  c = card(sessionCards(s.snap(), []), `cormac-hale/${probe}`);
  assert.deepEqual([c.runId, c.runs, c.state, c.origin.kind], [rw.id, 2, 'queued', 'rework'], 'one session per agent and task; it shows the newest run');
});

test('blocked, stopped, failed and lost; 24 h window; Start work and resume origins', () => {
  const t1 = task('Release notes for the tools', 'tools', 'yusra-birch');
  const t2 = task('Tides quote cache', 'tides', 'marisol-trent', { priority: 'P0' });
  const t3 = task('Charts keeper idle loop', 'charts', 'thea-marsh');
  const r1 = s.put('founder', 'run.requested', { agentId: 'yusra-birch', taskId: t1, via: 'start-work' });
  s.put('system', 'run.started', { id: r1.id, agentId: 'yusra-birch', taskId: t1, sessionId: 'c1', pid: process.pid, runtime: 'harness', provider: 'claude' });
  const b = s.put('yusra-birch', 'blocker.raised', { taskId: t1, kind: 'access', summary: 'needs the server', needs: 'ssh', hardLine: 'keys' });
  s.put('system', 'run.finished', { id: r1.id, exitCode: 0 });
  const r2 = s.put('founder', 'run.requested', { agentId: 'marisol-trent', taskId: t2, via: 'start-work' });
  s.put('system', 'run.started', { id: r2.id, agentId: 'marisol-trent', taskId: t2, sessionId: 'c2', pid: process.pid, runtime: 'harness' });
  s.put('system', 'run.finished', { id: r2.id, exitCode: 130, stopped: 'stopped from the Switchyard' });
  s.put('system', 'run.started', { agentId: 'thea-marsh', taskId: t3, sessionId: 'c3', pid: 99_999_999, runtime: 'harness' });   // its process is gone: lost
  let cards = sessionCards(s.snap(), []);
  const c1 = card(cards, `yusra-birch/${t1}`), c2 = card(cards, `marisol-trent/${t2}`), c3 = card(cards, `thea-marsh/${t3}`);
  assert.equal(c1.state, 'blocked'); assert.match(c1.detail, new RegExp(`^${b.id} with .*: needs the server$`));
  assert.equal(c1.origin.label, 'Start work by Maya Okafor');
  assert.deepEqual([c2.state, c2.detail], ['stopped', 'stopped from the Switchyard']);
  assert.deepEqual([c3.state, c3.origin.kind], ['failed', 'direct']);
  // Two days on: the ended ones drop out, the blocked one still waits on someone.
  cards = sessionCards(s.snap(), [], { now: Date.now() + 2 * DAY_MS });
  assert.ok(card(cards, `yusra-birch/${t1}`)); assert.equal(card(cards, `marisol-trent/${t2}`), undefined); assert.equal(card(cards, `thea-marsh/${t3}`), undefined);
  // Resolved: the resumed run names the blocker.
  s.put('founder', 'blocker.resolved', { id: b.id, resolution: 'granted' });
  const w = s.put('founder', 'queue.started', { department: 'tools', taskIds: [t1] });
  assert.match(card(sessionCards(s.snap(), []), `yusra-birch/${t1}`).detail, new RegExp(`^${b.id} resolved by Maya Okafor: ready for its next run$`));
  const r4 = s.put('system', 'run.requested', { agentId: 'yusra-birch', taskId: t1, batchId: w.id, via: 'resume', prompt: `Your blocker ${b.id} was resolved by the founder: granted Continue ${t1}.` });
  const c4 = card(sessionCards(s.snap(), []), `yusra-birch/${t1}`);
  assert.deepEqual([c4.runId, c4.origin.label, c4.origin.ref], [r4.id, `Resumed: ${b.id} resolved`, b.id]);
  // The autonomy pass's plain continuation run (core/queue.mjs autonomyEvents) names what it settled.
  const qx = s.put('marisol-trent', 'decision.requested', { title: 'Which?', context: 'c', options: ['a', 'b'], refs: { taskId: t2 } });
  const r5 = s.put('system', 'run.requested', { agentId: 'marisol-trent', taskId: t2, prompt: `Your decision request ${qx.id} was decided by Sunniva Quill: a. Continue ${t2} with it.` });
  const c5 = card(sessionCards(s.snap(), []), `marisol-trent/${t2}`);
  assert.deepEqual([c5.runId, c5.origin.kind, c5.origin.label], [r5.id, 'resume', `Resumed: ${qx.id} decided`]);
});

test('autonomy actions, authority, summary, filters and lanes', () => {
  const t = task('Ship the probe page', 'buoys', 'cormac-hale', { priority: 'P0' });
  const r = s.put('founder', 'run.requested', { agentId: 'cormac-hale', taskId: t, via: 'start-work' });
  s.put('system', 'run.started', { id: r.id, agentId: 'cormac-hale', taskId: t, sessionId: 'c5', pid: process.pid, runtime: 'harness', provider: 'claude' });
  const base = s.snap();
  const ev = (type, data, actor = 'cormac-hale') => ({ id: `E-x${Math.random()}`, ts: new Date().toISOString(), actor, type, data });
  const snap = fold(base.roster, [...base.events,
    ev('autonomy.action', { runId: r.id, agentId: 'cormac-hale', kind: 'code', summary: 'branch probe-page, 3 files', target: 'buoys' }),
    ev('autonomy.action', { runId: r.id, agentId: 'cormac-hale', kind: 'deploy', summary: 'vercel --prod', target: 'buoys.example.com' }),
    ev('settings.updated', { key: 'authority.default', value: 'autonomous' }, 'founder'),
    ev('settings.updated', { key: 'authority.tides', value: 'supervised' }, 'founder'),
  ], { home: s.home });
  const cards = sessionCards(snap, []);
  const c = card(cards, `cormac-hale/${t}`);
  assert.deepEqual(c.actions.map((a) => a.kind), ['code', 'deploy']);
  assert.deepEqual(['buoys', 'tides', 'harbor'].map((d) => authorityOf(snap, d).mode), ['autonomous', 'supervised', 'autonomous'], 'harbor is led by the founder and follows the autonomous default');
  const opted = { ...snap, settings: { ...snap.settings, authority: { default: 'autonomous', 'harbor': 'supervised' } } };
  assert.deepEqual([authorityOf(opted, 'harbor').mode, authorityOf(opted, 'harbor').note], ['supervised', null]);
  const nested = { ...snap, settings: { ...snap.settings, authority: { default: 'supervised', charts: 'autonomous' }, autonomyPaused: true } };
  assert.deepEqual([authorityOf(nested, 'charts').mode, authorityOf(nested, 'tides').mode, authorityOf(nested, 'charts').paused], ['autonomous', 'supervised', true]);
  // The card's tag and core's verdict are the same in every department, whatever is set.
  for (const x of [base, snap, opted, nested]) for (const d of x.roster.departments) assert.equal(authorityOf(x, d.id).mode, coreAuthorityOf(x.settings, d.id), d.id);

  const sum = sessionSummary(snap, cards, [], Date.now());
  assert.equal(sum.running, cards.filter((x) => x.state === 'running').length);
  assert.equal(sum.waiting, cards.filter((x) => x.state === 'waiting' || x.state === 'blocked').length);
  assert.deepEqual(sum.groups.map((g) => g.group), snap.roster.groups);
  assert.ok(sum.tokens >= 20_000, 'tokens of the runs that started in the last 24 h');
  assert.equal(sum.groups.find((g) => g.group === 'Product').depts.find((d) => d.id === 'buoys').authority.mode, 'autonomous');

  assert.deepEqual(filterCards(cards, { ...NO_FILTERS, q: 'probe page' }).map((x) => x.key), [`cormac-hale/${t}`]);
  assert.ok(filterCards(cards, { ...NO_FILTERS, state: 'attention' }).every((x) => x.state === 'waiting' || x.state === 'blocked'));
  assert.ok(filterCards(cards, { ...NO_FILTERS, provider: 'codex' }).every((x) => x.provider === 'codex'));
  assert.ok(filterCards(cards, { ...NO_FILTERS, group: 'Product' }).every((x) => x.group === 'Product'));
  const ls = lanes(snap, cards, 'priority');
  assert.deepEqual(ls.map((g) => g.group), snap.roster.groups.filter((g) => cards.some((x) => x.group === g)), 'groups in roster order, empty ones dropped');
  const probe = ls.find((g) => g.group === 'Product').depts.find((d) => d.id === 'buoys');
  assert.equal(probe.cards[0].priority, 'P0', 'priority sort: P0 first');
  assert.equal(laneOrder(ls).length, cards.length);
  assert.deepEqual([compact(950), compact(18_352), compact(1_234_567)], ['950', '18k', '1.23M']);
});

test('an autonomous executive run: decide a decision, or escalate it to the founder', () => {
  // Folded by hand (raw events), so this checks the selector whatever the decide rule looks like.
  const t = task('Retire the old snapshot prefix', 'buoys', 'cormac-hale');
  const q = s.put('cormac-hale', 'decision.requested', { title: 'Retire the prefix now?', context: 'c', options: ['now', 'later'], refs: { taskId: t } });
  const base = s.snap(); const exec = base.byId.decisions.get(q.id).routedTo;
  let n = 0; const ev = (actor, type, data) => ({ id: `E-d${n++}`, ts: new Date(Date.now() + n).toISOString(), actor, type, data });
  const req = ev('system', 'run.requested', { id: 'R-DEC1DE', agentId: exec, taskId: t, via: 'decide', decisionId: q.id, prompt: `decide ${q.id}` });
  const at = (extra) => fold(base.roster, [...base.events, req, ...extra], { home: s.home });
  let c = card(sessionCards(at([]), []), `${exec}/${t}`);
  assert.deepEqual([c.state, c.origin.kind, c.origin.label], ['queued', 'decide', `Decide ${q.id}`]);
  const started = ev('system', 'run.started', { id: 'R-DEC1DE', agentId: exec, taskId: t, sessionId: 'cdec', pid: process.pid, runtime: 'harness' });
  const done = ev('system', 'run.finished', { id: 'R-DEC1DE', exitCode: 0 });
  c = card(sessionCards(at([started, ev(exec, 'decision.made', { id: q.id, choice: 'now', rationale: 'unused' }), done]), []), `${exec}/${t}`);
  assert.deepEqual([c.state, c.detail], ['delivered', `${q.id} decided: now`]);
  c = card(sessionCards(at([started, ev(exec, 'decision.escalated', { id: q.id, to: 'founder', note: 'hard line: funds' }), done]), []), `${exec}/${t}`);
  assert.deepEqual([c.state, c.detail], ['waiting', `${q.id} escalated to Maya Okafor`]);
});
