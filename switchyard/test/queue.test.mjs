// Start work and Start fixing (core/queue.mjs, the queue rules, runtime.mjs pumpRuns/startQueue): rules for the new
// events, eligibility and order, serial per department, one run per agent, restart resume, the review chain and its
// change-round limit, pause and stop. A fake launch appends run.started (live: this pid) instead of starting an agent.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { scratchQueue as scratch } from './helpers.mjs';
import { SwitchyardRuleError } from '../core/rules.mjs';
import { MAX_AUTONOMY_RUNS, MAX_CHANGE_ROUNDS, PAUSE_REASON, QUIT_REASON, STOPPED, codeRepos, eligibleTasks, repoHolder } from '../core/queue.mjs';
import { checkCanStart, prepareDirectRun, pumpRuns, releaseRepos, startQueue, workPrompt } from '../core/runtime.mjs';
import { BRIEF_TOKENS, readHandoff } from '../core/handoff.mjs';

const homes = [];
// These tests exercise the queue mechanics (Start fixing, the review chain) in a supervised company, so plain requests
// wait for the founder and the autonomy pass stays out of the way; the autonomy behaviour has its own tests below and in
// harness.test.mjs. authority.default is 'autonomous' out of the box.
const fresh = () => { const s = scratch(); homes.push(s); s.go(); s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' }); return s; };
const freshAuto = () => { const s = scratch(); homes.push(s); s.go(); return s; };
after(() => homes.forEach((s) => s.cleanup()));
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof SwitchyardRuleError && re.test(e.message), `expected SwitchyardRuleError ${re}`);
// Charts: corinne-vale exec; wendell-ashby manages thea-marsh; odette-finch manages rowan-pike. Tides: bram-calder manages
// marisol-trent. Harbor: tobias-keane (reports to the founder).
const task = (s, title, ownerId, extra = {}) => s.put('founder', 'task.created', { title, outcome: `${title} done`, doneCriteria: ['it is done'], department: extra.department ?? 'charts', ...(ownerId ? { ownerId } : {}), ...extra }).id;

/** A launch that starts nothing: run.started now (live), and `then(run)` for what the agent would do. */
function fakeLaunch(s, then = () => {}) {
  const runs = [];
  const launch = async (r) => { runs.push(r); s.put('system', 'run.started', { id: r.id, agentId: r.agentId, taskId: r.taskId, sessionId: 'fake', pid: process.pid }); then(r); };
  return { runs, launch };
}
const finish = (s, id, data = {}) => s.put('system', 'run.finished', { id, exitCode: 0, ...data });
const pump = (s, launch, extra = {}) => pumpRuns({ ...s.opts, launch, log: () => {}, ...extra });
const queueOf = (s, id) => s.snap().queues.find((q) => q.id === id);
/** An item that is not a review item, as older logs hold them (agents can no longer raise one): the Switchyard hands it back. */
const oldItem = (s, taskId, summary = 'needs ssh to the build host') => s.put('system', 'blocker.raised', { taskId, kind: 'access', summary, needs: 'ssh', routedTo: 'wendell-ashby', source: 'older log', department: 'charts' }).id;

test('queue rules: the founder only, eligible tasks filled in P0-first order, one open queue per department, transitions', () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh', { priority: 'P1' });
  const b = task(s, 'B', 'rowan-pike', { priority: 'P0' });
  const c = task(s, 'C', 'thea-marsh', { priority: 'P2' });
  const dep = task(s, 'D waits on A', 'rowan-pike', { dependsOn: [a] });
  task(s, 'E nobody owns', null);
  const blocked = task(s, 'F blocked', 'thea-marsh');
  s.put('thea-marsh', 'blocker.raised', { taskId: blocked, kind: 'access', summary: 'the signing key', needs: 'the founder signs', hardLine: 'keys' });
  const own = task(s, 'G the founder owns', 'founder', { department: 'harbor' });
  s.put('founder', 'task.status', { id: task(s, 'H done', 'rowan-pike'), status: 'done', note: 'closed' });
  assert.deepEqual(eligibleTasks(s.snap(), 'charts').map((t) => t.id), [b, a, c], 'P0, then P1, P2; no owner, open deps and blockers left out');
  assert.equal(s.snap().byDepartment.charts.eligible.length, 3);
  refuses(() => s.put('corinne-vale', 'queue.started', { department: 'charts' }), /only the founder may start a department work queue/);
  refuses(() => s.put('system', 'queue.started', { department: 'charts' }), /may not write queue\.started/);
  refuses(() => s.put('founder', 'queue.started', { department: 'charts', taskIds: [dep] }), /waits on/);
  refuses(() => s.put('founder', 'queue.started', { department: 'charts', taskIds: [blocked] }), /blocked by B-/);
  refuses(() => s.put('founder', 'queue.started', { department: 'harbor', taskIds: [own] }), /The founder owns/);
  refuses(() => s.put('founder', 'queue.started', { department: 'tides' }), /nothing to fix in Tides/);
  const q = s.put('founder', 'queue.started', { department: 'charts' });
  assert.match(q.id, /^W-[0-9A-Z]{6}$/);
  assert.deepEqual(q.taskIds, [b, a, c]);
  refuses(() => s.put('founder', 'queue.started', { department: 'charts', taskIds: [a] }), /already has an open work queue/);
  refuses(() => s.put('founder', 'queue.resumed', { id: q.id }), /is running; it cannot resume/);
  s.put('founder', 'queue.paused', { id: q.id });
  refuses(() => s.put('founder', 'queue.paused', { id: q.id }), /is paused; it cannot pause/);
  refuses(() => s.put('corinne-vale', 'queue.resumed', { id: q.id }), /only the founder/);
  s.put('founder', 'queue.resumed', { id: q.id });
  s.put('founder', 'queue.stopped', { id: q.id, note: 'enough' });
  refuses(() => s.put('founder', 'queue.paused', { id: q.id }), /is stopped/);
  assert.deepEqual(queueOf(s, q.id).history.map((h) => h.type), ['queue.started', 'queue.paused', 'queue.resumed', 'queue.stopped']);
  // run.requested with a via
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'review' }), /chained by the switchyard/i);
  refuses(() => s.put('system', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' }), /may not|only the founder starts/);
  refuses(() => s.put('founder', 'run.requested', { agentId: 'rowan-pike', taskId: a, via: 'start-work' }), /does not own/);
  refuses(() => s.put('founder', 'run.requested', { agentId: 'rowan-pike', taskId: dep, via: 'start-work' }), /cannot start work: .* waits on/);
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'queue' }), /names its queue/);
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, batchId: q.id }), /names its via/);
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'nope' }), /via must be one of/);
  const r = s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' });
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' }), /already queued or running/);
  refuses(() => s.put('corinne-vale', 'run.cancelled', { id: r.id }), /only the founder/);
  s.put('founder', 'run.cancelled', { id: r.id });
  assert.equal(s.snap().byId.runs.get(r.id).status, 'cancelled');
  refuses(() => s.put('founder', 'run.cancelled', { id: r.id }), /only a queued run/);
  refuses(() => s.put('founder', 'settings.updated', { key: 'maxRunsPerDepartment', value: 9 }), /1 \(serial\) to 8/);
  assert.equal(s.snap().settings.maxRunsPerDepartment, 1, 'serial by default');
  s.put('founder', 'settings.updated', { key: 'maxRunsPerDepartment', value: 2 });
  assert.equal(s.snap().settings.maxRunsPerDepartment, 2);
});

test('pump: serial per department, one run per agent, Start work regardless of autonomy, manual requests wait', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh', { priority: 'P1' });
  const b = task(s, 'B', 'rowan-pike', { priority: 'P0' });
  const c = task(s, 'C', 'thea-marsh', { priority: 'P2' });
  const sw = task(s, 'S', 'marisol-trent', { department: 'tides' });
  const qp = startQueue({ ...s.opts, department: 'charts' });
  assert.deepEqual(qp.taskIds, [b, a, c]); assert.deepEqual(qp.errors, []);
  const other = task(s, 'Thea, outside the queue', 'thea-marsh', { priority: 'P3' });
  startQueue({ ...s.opts, department: 'tides' });
  const manual = s.put('founder', 'run.requested', { agentId: 'bram-calder' }).id;   // tides autonomy is manual
  const { runs, launch } = fakeLaunch(s);
  let waiting = await pump(s, launch);
  assert.deepEqual(runs.map((r) => r.taskId), [b, sw], 'one Charts task (P0 first) and Tides in parallel; the global limit is 2');
  const wa = waiting.get(s.snap().runs.find((r) => r.taskId === a && r.status === 'requested').id);
  assert.equal(wa.place, 1); assert.match(wa.note, /1st in line: .*(free run slot|one task at a time)/);
  assert.match(waiting.get(manual).note, /supervised and on manual/); assert.equal(waiting.get(manual).place, null);
  // Start work by the founder on Thea's other task: queued behind nobody yet, but no slot is free.
  finish(s, runs[1].id);
  const sw2 = s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: other, via: 'start-work' }).id;
  waiting = await pump(s, launch);
  assert.deepEqual(runs.map((r) => r.taskId), [b, sw, other], 'Start work goes first, even in a department on manual');
  finish(s, runs[0].id);   // B ends (without a deliverable: it needs attention, the queue moves on)
  waiting = await pump(s, launch);
  assert.equal(runs.length, 3, "A belongs to Thea, whose Start work run is live: one run per agent");
  assert.match(waiting.get(s.snap().runs.find((r) => r.taskId === a && r.status === 'requested').id).note, /behind Thea Marsh's live run on T-/);
  finish(s, sw2);
  await pump(s, launch);
  assert.deepEqual(runs.map((r) => r.taskId), [b, sw, other, a]);
  const qa = queueOf(s, qp.id);
  assert.deepEqual([qa.progress.attention, qa.progress.running, qa.progress.queued], [1, 1, 1], 'B needs attention, A runs, C waits');
  assert.match(qa.items.find((i) => i.taskId === b).note, /ended without a deliverable/);
  // Two at once when the founder sets it: C (Thea) still waits for Thea; nothing else is queued in Charts.
  s.put('founder', 'settings.updated', { key: 'maxRunsPerDepartment', value: 2 });
  await pump(s, launch);
  assert.equal(runs.length, 4);
  s.put('founder', 'settings.updated', { key: 'autonomy.tides', value: 'auto' });
  await pump(s, launch);
  assert.equal(runs.at(-1).id, manual, 'an automatic department starts its plain requests');
});

test('pump: the plan window and the engine hold runs, with their place', async () => {
  const s = fresh();
  task(s, 'A', 'thea-marsh'); task(s, 'B', 'rowan-pike');
  startQueue({ ...s.opts, department: 'charts' });
  s.put('founder', 'settings.updated', { key: 'planPause', value: true });   // the plan-window pause is off by default now
  const { runs, launch } = fakeLaunch(s);
  let w = await pump(s, launch, { ready: () => false });
  assert.equal(runs.length, 0); assert.deepEqual([...w.values()].map((x) => x.place), [1, 2]); assert.match([...w.values()][0].note, /Harness engine/);
  w = await pump(s, launch, { planPause: async () => 'paused: the Claude 5-hour window is at 85% (pauses at 80%)' });
  assert.equal(runs.length, 0); assert.ok([...w.values()][0].plan);
  await pump(s, launch);
  assert.equal(runs.length, 1);
});

test('restart: a queue in the log resumes; runs interrupted by the quit or lost run again', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh'); const b = task(s, 'B', 'rowan-pike');
  const q = startQueue({ ...s.opts, department: 'charts' });
  const first = fakeLaunch(s);
  await pump(s, first.launch);
  finish(s, first.runs[0].id, { exitCode: 130, stopped: QUIT_REASON });   // the app quit under A's run
  // "After the restart": a fresh load of the same log, a new pump.
  const again = fakeLaunch(s);
  await pump(s, again.launch);
  const resumed = again.runs[0];
  assert.equal(resumed.taskId, a); assert.equal(resumed.via, 'resume'); assert.equal(resumed.batchId, q.id);
  assert.equal(resumed.requestedBy, 'system'); assert.match(resumed.prompt, /interrupted/);
  // A run whose process is gone without run.finished (lost) runs again too.
  s.put('system', 'run.finished', { id: resumed.id, exitCode: 0 });
  await pump(s, again.launch);
  const bRun = again.runs.at(-1); assert.equal(bRun.taskId, b);
  // Simulate the app dying under B: its run.started pid is a dead process.
  s.put('founder', 'queue.paused', { id: q.id });
  const lostSnapRun = s.snap().runs.find((r) => r.id === bRun.id);
  assert.equal(lostSnapRun.status, 'running');
  finish(s, bRun.id, { exitCode: 130, stopped: 'stopped from the Switchyard' });   // the founder's Stop: not run again
  s.put('founder', 'queue.resumed', { id: q.id });
  await pump(s, again.launch);
  assert.equal(again.runs.at(-1).id, bRun.id, "a run the founder stopped is not run again");
  assert.match(queueOf(s, q.id).items.find((i) => i.taskId === b).note, /stopped/);
  const t3 = task(s, 'C', 'thea-marsh');
  const q2 = startQueue({ ...s.opts, department: 'charts' });   // the first queue is finished: a new one takes what is open
  assert.deepEqual(q2.taskIds, [a, b, t3]);
  assert.deepEqual(queueOf(s, q.id).items.map((i) => i.state), ['skipped', 'skipped'], 'a newer queue has them');
  for (const r of s.snap().runs.filter((x) => x.batchId === q2.id && x.taskId !== t3)) s.put('founder', 'run.cancelled', { id: r.id });
  const req = s.snap().runs.find((r) => r.batchId === q2.id && r.taskId === t3);
  s.put('system', 'run.started', { id: req.id, agentId: req.agentId, taskId: t3, sessionId: 'x', pid: 999_999 });   // pid gone: lost
  assert.equal(s.snap().runs.find((r) => r.id === req.id).status, 'lost');
  await pump(s, again.launch);
  assert.equal(again.runs.at(-1).taskId, t3); assert.equal(again.runs.at(-1).via, 'resume');
});

/** Drive a queue to rest with an agent that delivers on every work run and reviews with the scripted verdicts. */
async function drive(s, verdicts) {
  const { runs, launch } = fakeLaunch(s, (r) => {
    const snap = s.snap();
    if (r.via === 'review') {
      const v = verdicts.shift() ?? 'approved';
      s.put(r.agentId, 'deliverable.reviewed', { id: r.deliverableId, verdict: v, note: v === 'approved' ? 'meets the criteria' : `fix point ${verdicts.length}` });
    } else if (r.via !== 'decide') s.put(r.agentId, 'deliverable.submitted', { taskId: r.taskId, title: `pass ${snap.deliverables.length + 1}`, summary: 's', links: ['departments/charts/workspace/x.md'] });
    finish(s, r.id);
  });
  for (let i = 0; i < 20; i++) { const n = runs.length; await pump(s, launch); if (runs.length === n) break; }
  return runs;
}

test('review chain: an agent reviewer is run next; changes re-run the owner with the note; approved closes the task', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  const q = startQueue({ ...s.opts, department: 'charts' });
  const runs = await drive(s, ['changes_requested', 'approved']);
  assert.deepEqual(runs.map((r) => `${r.via}:${r.agentId}`), ['queue:thea-marsh', 'review:wendell-ashby', 'rework:thea-marsh', 'review:wendell-ashby']);
  assert.match(runs[2].prompt, /Wendell .* requested changes on D-[0-9A-Z]{6}: fix point/);
  assert.equal(s.snap().byId.tasks.get(a).status, 'done');
  const qq = queueOf(s, q.id); assert.equal(qq.progress.done, 1); assert.ok(qq.finished);
  // The review run's prompt is the reviewer's, not the owner's.
  const snap = s.snap(); const dl = snap.deliverables[0];
  const p = workPrompt({ home: s.home, agent: snap.byId.agents.get('wendell-ashby'), task: snap.byId.tasks.get(a), review: dl });
  assert.match(p, new RegExp(`switchyard review ${dl.id} approve`)); assert.match(p, /done criteria/); assert.doesNotMatch(p, /switchyard deliver/);
  const w = workPrompt({ home: s.home, agent: snap.byId.agents.get('thea-marsh'), task: snap.byId.tasks.get(a) });
  assert.match(w, /one --link per file you wrote/); assert.match(w, /clear every obstacle yourself/); assert.match(w, /switchyard decision request --task/);
});

test(`review chain: after ${MAX_CHANGE_ROUNDS} change rounds the executive decides how it ends (no blocker)`, async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  const q = startQueue({ ...s.opts, department: 'charts' });
  const runs = await drive(s, ['changes_requested', 'changes_requested', 'changes_requested', 'approved']);
  assert.deepEqual(runs.slice(0, 6).map((r) => r.via), ['queue', 'review', 'rework', 'review', 'rework', 'review']);
  const snap = s.snap(); const d = snap.decisions.find((x) => x.refs?.taskId === a);
  assert.equal(d.routedTo, 'corinne-vale', 'the Charts executive'); assert.match(d.source, new RegExp(`queue ${q.id}: D-`));
  assert.match(d.title, /after 2 change rounds/);
  assert.equal(snap.blockers.length, 0, 'no blocker');
  assert.equal(snap.decisions.filter((x) => x.source === d.source).length, 1, 'asked once');
  assert.match(queueOf(s, q.id).items[0].note, /executive/);
  // (Supervised here, so the executive decides by hand; in an autonomous department a decide run does it.) The limit
  // stands for this queue: deciding does not restart the loop on its own.
  s.put('corinne-vale', 'decision.made', { id: d.id, choice: 'Accept it as it is and close the loop', rationale: 'good enough' });
  await pump(s, async () => assert.fail('nothing more runs'));
  assert.equal(s.snap().decisions.filter((x) => x.source === d.source).length, 1);
});

test('stale queued runs are cancelled by the switchyard: the reviewer was busy and the founder reviewed it first', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  const wens = task(s, 'Wendell, outside the queue', 'wendell-ashby');
  const q = startQueue({ ...s.opts, department: 'charts' }); s.put('founder', 'run.cancelled', { id: s.snap().runs.find((r) => r.taskId === wens && r.batchId === q.id).id });
  const busy = s.put('founder', 'run.requested', { agentId: 'wendell-ashby', taskId: wens, via: 'start-work' }).id;
  const { runs, launch } = fakeLaunch(s, (r) => { if (r.taskId === a) { s.put('thea-marsh', 'deliverable.submitted', { taskId: a, title: 'A', summary: 's', links: ['x.md'] }); finish(s, r.id); } });
  s.put('founder', 'settings.updated', { key: 'maxRunsPerDepartment', value: 2 });
  await pump(s, launch);
  assert.deepEqual(runs.map((r) => r.taskId), [wens, a]);
  await pump(s, launch);
  const review = s.snap().runs.find((r) => r.via === 'review');
  assert.equal(review.status, 'requested', 'Wendell is busy: the review waits');
  refuses(() => s.put('system', 'run.cancelled', { id: busy }), /only a queued run/);
  const dl = s.snap().deliverables[0];
  s.put('founder', 'deliverable.reviewed', { id: dl.id, verdict: 'changes_requested', note: 'The founder: tighten it' });
  refuses(() => s.put('system', 'run.cancelled', { id: s.put('founder', 'run.requested', { agentId: 'rowan-pike' }).id }), /gone stale/);
  await pump(s, launch);
  const after = s.snap().runs.find((r) => r.id === review.id);
  assert.equal(after.status, 'cancelled'); assert.match(after.summary, /stale: D-[0-9A-Z]{6} was reviewed meanwhile/);
  await pump(s, launch);
  const rework = runs.at(-1);
  assert.equal(rework.via, 'rework'); assert.match(rework.prompt, /The founder requested changes .*tighten it/);
});

test("review chain: reviews routed to the founder stay in the Founder's Office; stop cancels what has not started", async () => {
  const s = fresh();
  const mine = task(s, 'Chain work', 'tobias-keane', { department: 'harbor' });
  const qc = startQueue({ ...s.opts, department: 'harbor' });
  const runs = await drive(s, []);
  assert.deepEqual(runs.map((r) => r.via), ['queue'], 'no review run: the reviewer is the founder');
  assert.equal(s.snap().ceo.reviews.length, 1);
  const it = queueOf(s, qc.id).items[0]; assert.equal(it.state, 'review'); assert.match(it.note, /Founder's Office/);
  assert.equal(s.snap().byId.tasks.get(mine).status, 'in_review');

  const a = task(s, 'A', 'thea-marsh'); const b = task(s, 'B', 'rowan-pike'); const c = task(s, 'C', 'wendell-ashby');
  const q = startQueue({ ...s.opts, department: 'charts' });
  const { runs: started, launch } = fakeLaunch(s);
  await pump(s, launch);
  assert.deepEqual(started.map((r) => r.taskId), [a]);
  s.put('founder', 'queue.paused', { id: q.id });
  finish(s, started[0].id);
  await pump(s, launch);
  assert.equal(started.length, 1, 'paused: nothing new starts');
  s.put('founder', 'queue.resumed', { id: q.id });
  await pump(s, launch);
  assert.deepEqual(started.map((r) => r.taskId), [a, b]);
  s.put('founder', 'queue.stopped', { id: q.id });
  const snap = s.snap();
  assert.equal(snap.runs.find((r) => r.taskId === c).status, 'cancelled', 'the queued request is cancelled');
  assert.equal(snap.runs.find((r) => r.id === started[1].id).status, 'running', 'the live run finishes');
  s.put('rowan-pike', 'deliverable.submitted', { taskId: b, title: 'B', summary: 's', links: ['x.md'] });
  finish(s, started[1].id);
  await pump(s, async () => assert.fail('a stopped queue chains nothing'));
  const qs = queueOf(s, q.id);
  assert.equal(qs.status, 'stopped'); assert.ok(qs.finished);
  assert.deepEqual(qs.items.map((i) => i.state), ['skipped', 'review', 'skipped']);
});

// ---------------------------------------------------------------- autonomy (authority.default = autonomous)
test('autonomy: a plain run request in an autonomous department starts without the founder', async () => {
  const s = freshAuto();   // authority.default autonomous out of the box
  const a = task(s, 'A', 'thea-marsh');
  const req = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a }).id;   // a plain request, no via
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  assert.equal(runs.length, 1); assert.equal(runs[0].id, req);
});

test('autonomy: an item that is not a review item goes back to its owner, who continues; review items stay with the founder', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh');
  refuses(() => s.put('thea-marsh', 'blocker.raised', { taskId: a, kind: 'access', summary: 'needs write to docs-site', needs: 'write:docs-site' }), /yours to clear/);
  const b = oldItem(s, a, 'needs write to docs-site');
  assert.equal(s.snap().byId.tasks.get(a).status, 'blocked');
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  const bl = s.snap().byId.blockers.get(b);
  assert.equal(bl.status, 'resolved'); assert.equal(bl.resolvedBy, 'system'); assert.match(bl.resolution, /yours to clear/);
  assert.equal(s.snap().byId.tasks.get(a).status, 'in_progress', 'the task is back in production');
  await pump(s, launch);
  assert.ok(runs.some((r) => r.taskId === a && r.agentId === 'thea-marsh'), 'the owner continues');
  // Review items stay with the founder: an executive's own, or one the Switchyard raised for the founder.
  const mine = s.put('corinne-vale', 'blocker.raised', { kind: 'access', summary: 'the registrar account', needs: 'The founder logs in', hardLine: 'keys' }).id;
  const sys = s.put('system', 'blocker.raised', { kind: 'access', summary: 'domain transfer', needs: 'The founder approves the transfer', routedTo: 'founder', source: 'probe', department: 'charts', hardLine: 'authority' }).id;
  await pump(s, launch);
  assert.deepEqual([mine, sys].map((id) => s.snap().byId.blockers.get(id).status), ['open', 'open']);
});

test('autonomy: a decision routed to a department executive gets an automatic decide run; hard lines go to the founder', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh');
  // Thea raises a decision -> straight to the Charts executive Corinne (autonomous dept) -> her decide run.
  const q = s.put('thea-marsh', 'decision.requested', { title: 'Which parser?', context: 'two ways', options: ['x', 'y'], refs: { taskId: a } }).id;
  assert.equal(s.snap().byId.decisions.get(q).routedTo, 'corinne-vale');
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  const decide = runs.find((r) => r.via === 'decide');
  assert.ok(decide, 'an automatic decide run'); assert.equal(decide.agentId, 'corinne-vale'); assert.equal(decide.decisionId, q);
  // A second pump does not queue a second decide run for the same decision.
  const n = runs.length; await pump(s, launch); assert.equal(runs.length, n);
  // A hard line routes to the founder, not the executive: no automatic run, it waits in the Founder's Office.
  const hard = s.put('thea-marsh', 'decision.requested', { title: 'Move SOL?', context: 'funds', options: ['yes', 'no'], hardLine: 'funds' }).id;
  assert.equal(s.snap().byId.decisions.get(hard).routedTo, 'founder');
  await pump(s, launch);
  assert.ok(!runs.some((r) => r.decisionId === hard), 'no automatic run for a hard-line decision');
});

// ---------------------------------------------------------------- the master STOP (top bar: Stop all sessions)
/** A company with something of every kind waiting: an the founder Start work click in a supervised department, a plain request
 * in an autonomous one, a running queue whose task was just delivered (its agent reviewer would be run next), an open
 * decision routed to an executive and an access blocker held by an agent. */
async function busyCompany(s, launch) {
  s.put('founder', 'settings.updated', { key: 'authority.tides', value: 'supervised' });
  s.put('founder', 'settings.updated', { key: 'maxConcurrentRuns', value: 6 });
  const sw = task(s, 'Tides fix', 'marisol-trent', { department: 'tides' });
  const a = task(s, 'A', 'thea-marsh'); const b = task(s, 'B', 'rowan-pike'); const c = task(s, 'C', 'thea-marsh');
  const q = s.put('founder', 'queue.started', { department: 'charts', taskIds: [b] }).id;
  s.put('founder', 'run.requested', { agentId: 'rowan-pike', taskId: b, batchId: q, via: 'queue' });
  await pump(s, launch);
  const rb = s.snap().runs.find((r) => r.taskId === b && r.live);
  const dl = s.put('rowan-pike', 'deliverable.submitted', { taskId: b, title: 'B done', summary: 's', links: ['x.md'] }).id;
  finish(s, rb.id);
  const start = s.put('founder', 'run.requested', { agentId: 'marisol-trent', taskId: sw, via: 'start-work' }).id;
  const plain = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a }).id;
  const qd = s.put('thea-marsh', 'decision.requested', { title: 'Which parser?', context: 'two ways', options: ['x', 'y'] }).id;
  const bl = oldItem(s, c);
  return { sw, a, b, c, start, plain, q, qd, bl, dl };
}

test('master STOP: every run in every department is held, nothing is appended, and the founder\'s starts are refused until Resume', async () => {
  const s = freshAuto();
  const { runs, launch } = fakeLaunch(s);
  const x = await busyCompany(s, launch);
  s.put('founder', 'autonomy.paused', { note: 'stopped from the top bar' });
  const snap0 = s.snap(); const n0 = runs.length;
  assert.equal(snap0.settings.autonomyPaused, true); assert.ok(snap0.settings.pausedAt, 'when the stop began');
  const w = await pump(s, launch); await pump(s, launch);
  assert.equal(runs.length, n0, 'nothing starts: not the supervised Start work, not the plain request, no review');
  assert.equal(w.get(x.start).note, STOPPED); assert.equal(w.get(x.plain).note, STOPPED);
  assert.equal(s.snap().events.length, snap0.events.length, 'nothing settles on its own: no decide run, no cleared blocker, no review run, no stale cancel');
  assert.equal(s.snap().byId.blockers.get(x.bl).status, 'open');
  refuses(() => s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: x.c, via: 'start-work' }), /Stopped — press Resume in the top bar \(Start work\)/);
  refuses(() => s.put('founder', 'queue.started', { department: 'tides' }), /Stopped — press Resume in the top bar \(Start fixing\)/);
  assert.throws(() => checkCanStart(s.snap(), 'marisol-trent', x.sw), (e) => e instanceof SwitchyardRuleError && e.message === STOPPED, 'a direct start (Run on task…) is refused too');
  await assert.rejects(prepareDirectRun({ ...s.opts, agentId: 'marisol-trent', taskId: x.sw }), (e) => e.message === STOPPED);
  // Resume: the held work starts again: the founder's Start work, the chain, the governance pass.
  s.put('founder', 'autonomy.resumed', { note: 'resumed from the top bar' });
  assert.equal(s.snap().settings.pausedAt, null);
  await pump(s, launch);
  assert.ok(runs.some((r) => r.id === x.start), 'the supervised Start work click runs after Resume');
  assert.equal(s.snap().byId.blockers.get(x.bl).status, 'resolved');
  assert.ok(s.snap().runs.some((r) => r.via === 'decide' && r.decisionId === x.qd), 'the decide run is requested after Resume');
  assert.ok(s.snap().runs.some((r) => r.via === 'review' && r.deliverableId === x.dl), 'the review chain moves again');
});

test('a fresh log opens stopped: nothing starts or settles until the founder presses Resume', async () => {
  const s = scratch(); homes.push(s);
  assert.equal(s.snap().settings.autonomyPaused, true); assert.equal(s.snap().settings.pausedAt, null, 'stopped by default, not by an event');
  refuses(() => s.put('founder', 'queue.started', { department: 'charts' }), /Stopped/);
  const a = task(s, 'A', 'thea-marsh');
  const plain = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a }).id;
  const bl = oldItem(s, a, 'a box');
  const n = s.snap().events.length;
  const { runs, launch } = fakeLaunch(s);
  const w = await pump(s, launch);
  assert.equal(runs.length, 0); assert.equal(w.get(plain).note, STOPPED);
  assert.equal(s.snap().events.length, n); assert.equal(s.snap().byId.blockers.get(bl).status, 'open');
  s.go();
  await pump(s, launch);
  assert.equal(s.snap().byId.blockers.get(bl).status, 'resolved', 'settles once resumed');
});

test('master STOP during a pass: a start refused because the founder just stopped waits for Resume, it is not refused for good', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh');
  const req = s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' }).id;
  const refused = new Map();
  const w = await pump(s, async () => { s.put('founder', 'autonomy.paused', {}); checkCanStart(s.snap(), 'thea-marsh', a); }, { refused });
  assert.equal(w.get(req).note, STOPPED); assert.equal(refused.size, 0);
  s.go();
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch, { refused });
  assert.deepEqual(runs.map((r) => r.id), [req]);
});

test('autonomy: decide runs are bounded per item; the owner continues once the flow settles the item', async () => {
  const s = freshAuto();
  // A decision nobody settles: at most MAX_AUTONOMY_RUNS automatic runs, then it stays with the executive (no loop).
  const q = s.put('thea-marsh', 'decision.requested', { title: 'Which parser?', context: 'c', options: ['x', 'y'] }).id;
  const { runs, launch } = fakeLaunch(s);
  for (let i = 0; i < MAX_AUTONOMY_RUNS + 3; i++) { await pump(s, launch); for (const r of runs.filter((x) => s.snap().byId.runs.get(x.id).live)) finish(s, r.id, { summary: 'ended without deciding' }); }
  assert.equal(runs.filter((r) => r.decisionId === q).length, MAX_AUTONOMY_RUNS);
  assert.equal(s.snap().byId.decisions.get(q).status, 'open');
  // Start work on a task (not in a queue); an item that is not a review item lands on it; the Switchyard hands it back and
  // the owner gets one plain run that starts on its own (autonomous department).
  const a = task(s, 'A', 'thea-marsh');
  s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' });
  await pump(s, launch);
  const first = runs.at(-1); assert.equal(first.taskId, a);
  const b = oldItem(s, a);
  finish(s, first.id);
  await pump(s, launch);   // hands it back
  assert.equal(s.snap().byId.blockers.get(b).resolvedBy, 'system');
  await pump(s, launch);   // the owner continues
  const cont = runs.at(-1);
  assert.ok(cont.id !== first.id && cont.agentId === 'thea-marsh' && cont.taskId === a && !cont.via, 'one plain run for the owner');
  assert.match(cont.prompt, new RegExp(`${b} \\("needs ssh to the build host"\\) came back to you`));
  finish(s, cont.id);
  const n = runs.length; await pump(s, launch); assert.equal(runs.length, n, 'only once');
  // The same task raises a decision; the executive's decide run decides it; the owner continues with the answer.
  s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' });
  await pump(s, launch);
  const r3 = runs.at(-1);
  const qd = s.put('thea-marsh', 'decision.requested', { title: 'Patch or rewrite?', context: 'c', options: ['patch', 'rewrite'], refs: { taskId: a } }).id;
  finish(s, r3.id);
  await pump(s, launch);
  const dr = runs.find((r) => r.decisionId === qd); assert.equal(dr.agentId, 'corinne-vale');
  s.put('corinne-vale', 'decision.made', { id: qd, choice: 'patch', rationale: 'smaller' }); finish(s, dr.id);
  await pump(s, launch);
  const cont2 = runs.at(-1);
  assert.ok(cont2.agentId === 'thea-marsh' && cont2.taskId === a && /decided by Corinne Vale: patch/.test(cont2.prompt), cont2.prompt);
});

test('autonomy: a queue continues after a decision is decided, and after the kill switch is lifted', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh');
  const q = startQueue({ ...s.opts, department: 'charts' });
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  const w1 = runs.at(-1); assert.equal(w1.batchId, q.id);
  const qd = s.put('thea-marsh', 'decision.requested', { title: 'd', context: 'c', options: ['x', 'y'], refs: { taskId: a } }).id;
  finish(s, w1.id);
  await pump(s, launch);
  const dr = runs.find((r) => r.decisionId === qd);
  s.put('corinne-vale', 'decision.made', { id: qd, choice: 'x' }); finish(s, dr.id);
  await pump(s, launch); await pump(s, launch);
  const w2 = runs.at(-1);
  assert.ok(w2.via === 'resume' && w2.batchId === q.id && /decided by Corinne Vale: x/.test(w2.prompt), `${w2.via} ${w2.prompt}`);
  // The master STOP: main stops the live run with PAUSE_REASON; nothing restarts while stopped; after Resume it runs again.
  s.put('founder', 'autonomy.paused', {});
  finish(s, w2.id, { exitCode: 130, stopped: PAUSE_REASON });
  const n = runs.length; await pump(s, launch); await pump(s, launch);
  assert.equal(runs.length, n, 'nothing restarts while paused');
  s.put('founder', 'autonomy.resumed', {});
  await pump(s, launch); await pump(s, launch);
  assert.ok(runs.length > n && runs.at(-1).via === 'resume' && runs.at(-1).taskId === a, 'the stopped run resumes');
});

// ---------------------------------------------------------------- shared repo folders (core/workdir.mjs), the SSD floor
test('repos: one task at a time per repo folder, the SSD floor, the checkout before launch; supervised and review runs take no repo', async () => {
  const s = freshAuto();
  s.put('founder', 'settings.updated', { key: 'maxConcurrentRuns', value: 6 });
  refuses(() => task(s, 'bad', 'thea-marsh', { repos: ['../chain'] }), /not a repo name/);
  const a = task(s, 'A', 'thea-marsh', { repos: ['charts-app'] });
  const b = task(s, 'B', 'rowan-pike', { repos: ['charts-app', 'sdk'] });
  const c = task(s, 'C', 'marisol-trent', { department: 'tides', repos: ['tides'] });
  s.put('founder', 'settings.updated', { key: 'authority.harbor', value: 'supervised' });
  const ch = task(s, 'Chain', 'harriet-stone', { department: 'harbor', repos: ['harbor-core'] });   // supervised: Harbor
  for (const [agentId, taskId] of [['thea-marsh', a], ['rowan-pike', b], ['marisol-trent', c], ['harriet-stone', ch]]) s.put('founder', 'run.requested', { agentId, taskId, via: 'start-work' });
  const checkouts = []; const checkout = async (o) => { checkouts.push(`${o.taskId}:${o.repos.join('+')}`); return []; };
  const { runs, launch } = fakeLaunch(s);
  const rb = () => s.snap().runs.find((r) => r.taskId === b && r.status === 'requested');
  let w = await pump(s, launch, { checkout, diskFree: () => 300 });
  assert.deepEqual(runs.map((r) => r.taskId), [a, c, ch], 'B waits for charts-app; the supervised Harbor run takes no repo');
  assert.equal(w.get(rb().id).note, 'waiting for charts-app (held by Thea Marsh)');
  assert.deepEqual(checkouts, [`${a}:charts-app`, `${c}:tides`], 'checked out on the task branch before launch; nothing for the supervised run');
  await assert.rejects(prepareDirectRun({ ...s.opts, agentId: 'rowan-pike', taskId: b, checkout }), /waiting for charts-app \(held by Thea Marsh\)/);
  // The SSD floor holds code runs only.
  const e = task(s, 'E', 'wendell-ashby', { repos: ['charts-run-site'] });
  const re = s.put('founder', 'run.requested', { agentId: 'wendell-ashby', taskId: e, via: 'start-work' }).id;
  w = await pump(s, launch, { checkout, diskFree: () => 12 });
  assert.equal(w.get(re).note, 'paused: SSD free 12 GB < floor 50 GB'); assert.equal(runs.length, 3);
  await assert.rejects(prepareDirectRun({ ...s.opts, agentId: 'wendell-ashby', taskId: e, checkout, diskFree: () => 12 }), /SSD free 12 GB < floor 50 GB/);
  // Thea's run ends: B takes charts-app (and sdk); E starts once there is room on the SSD.
  finish(s, runs[0].id);
  await pump(s, launch, { checkout, diskFree: () => 300 });
  assert.deepEqual(runs.slice(3).map((r) => r.taskId), [b, e]);
  assert.deepEqual(checkouts.slice(2), [`${b}:charts-app+sdk`, `${e}:charts-run-site`]);
  // A review run of a task with repos reads its branch; it takes no repo.
  s.put('rowan-pike', 'deliverable.submitted', { taskId: b, title: 'B', summary: 's', links: [`switchyard/${b}`] });
  assert.deepEqual(codeRepos(s.snap(), { agentId: 'odette-finch', taskId: b, via: 'review' }), []);
  assert.equal(repoHolder(s.snap(), 'charts-app')?.taskId, b);
});

test('repos: the owner names a repo mid-run, then continues once the Switchyard checks it out (outside and inside a queue)', async () => {
  const s = freshAuto();
  refuses(() => s.put('bram-calder', 'task.repos', { id: task(s, 'X', 'thea-marsh'), repos: ['charts-app'] }), /only the owner/);
  const f = task(s, 'F', 'thea-marsh');
  s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: f, via: 'start-work' });
  const checkouts = []; const checkout = async (o) => { checkouts.push(`${o.taskId}:${o.repos.join('+')}`); return []; };
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch, { checkout, diskFree: () => 300 });
  assert.deepEqual(checkouts, [], 'no repo named yet: nothing to check out');
  s.put('thea-marsh', 'task.repos', { id: f, repos: ['charts-app'] });   // switchyard task status F --repo charts-app
  assert.deepEqual(s.snap().byId.tasks.get(f).repos, ['charts-app']);
  finish(s, runs[0].id);
  await pump(s, launch, { checkout, diskFree: () => 300 });   // requests the continuation
  await pump(s, launch, { checkout, diskFree: () => 300 });
  const cont = runs.at(-1);
  assert.ok(cont.id !== runs[0].id && cont.taskId === f && /checked out charts-app/.test(cont.prompt), cont.prompt);
  assert.deepEqual(checkouts, [`${f}:charts-app`]);
  finish(s, cont.id);
  const n = runs.length; await pump(s, launch, { checkout }); assert.equal(runs.length, n, 'once');
  // Inside a queue: the queue resumes the owner.
  const g = task(s, 'G', 'rowan-pike');
  const q = { id: s.put('founder', 'queue.started', { department: 'charts', taskIds: [g] }).id };
  s.put('founder', 'run.requested', { agentId: 'rowan-pike', taskId: g, batchId: q.id, via: 'queue' });
  await pump(s, launch, { checkout, diskFree: () => 300 });
  const rg = runs.at(-1); assert.equal(rg.batchId, q.id);
  s.put('rowan-pike', 'task.repos', { id: g, repos: ['sdk'] });
  finish(s, rg.id);
  await pump(s, launch, { checkout, diskFree: () => 300 }); await pump(s, launch, { checkout, diskFree: () => 300 });
  const rg2 = runs.at(-1);
  assert.ok(rg2.via === 'resume' && rg2.batchId === q.id && /checked out sdk/.test(rg2.prompt), `${rg2.via} ${rg2.prompt}`);
  assert.equal(checkouts.at(-1), `${g}:sdk`);
  // The founder naming the repos of a task that has not run starts nothing by itself.
  const h = task(s, 'H', 'odette-finch');
  s.put('founder', 'task.repos', { id: h, repos: ['charts-app'] });
  await pump(s, launch, { checkout });
  assert.ok(!s.snap().runs.some((r) => r.taskId === h));
});

test('repos: a direct start that is still checking out holds its repos against the pump (and the other way round)', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh', { repos: ['charts-app'] }); const b = task(s, 'B', 'rowan-pike', { repos: ['charts-app'] });
  let release; const slow = new Promise((z) => (release = z));
  const direct = prepareDirectRun({ ...s.opts, agentId: 'thea-marsh', taskId: a, checkout: async () => { await slow; return []; }, diskFree: () => 300 });
  s.put('founder', 'run.requested', { agentId: 'rowan-pike', taskId: b, via: 'start-work' });
  const { runs, launch } = fakeLaunch(s);
  const w = await pump(s, launch, { checkout: async () => [], diskFree: () => 300 });
  assert.equal(runs.length, 0); assert.match([...w.values()][0].note, /waiting for charts-app \(held by Thea Marsh\)/);
  release(); await direct; releaseRepos(a);
  await pump(s, launch, { checkout: async () => [], diskFree: () => 300 });
  assert.deepEqual(runs.map((r) => r.taskId), [b], 'once released (the direct start launched or failed), the queue takes the repo');
});

// ---------------------------------------------------------------- token budget + no double work (core/handoff.mjs)
test('starting notes: a long review note goes as a brief + a handoff reference; the owner reads the whole on demand', async () => {
  const s = fresh();
  task(s, 'A', 'thea-marsh');
  startQueue({ ...s.opts, department: 'charts' });
  const long = `Point 1: the chart misses the funding sign. ${'More detail on every axis and label. '.repeat(120)}Last point: rerun the tests.`;
  const { runs, launch } = fakeLaunch(s, (r) => {
    if (r.via === 'review') s.put(r.agentId, 'deliverable.reviewed', { id: r.deliverableId, verdict: runs.filter((x) => x.via === 'review').length === 1 ? 'changes_requested' : 'approved', note: long });
    else s.put(r.agentId, 'deliverable.submitted', { taskId: r.taskId, title: 'pass', summary: 's', links: ['departments/charts/workspace/x.md'] });
    finish(s, r.id);
  });
  for (let i = 0; i < 10; i++) { const n = runs.length; await pump(s, launch); if (runs.length === n) break; }
  const rework = runs.find((r) => r.via === 'rework');
  assert.ok(rework.prompt.length < BRIEF_TOKENS * 4 + 200, `${rework.prompt.length} chars (the note is ${long.length})`);
  assert.match(rework.prompt, /requested changes on D-[0-9A-Z]{6}: Point 1: the chart misses the funding sign\./);
  const ref = /switchyard handoff read (H-[0-9a-f]{10})\] Address every point/.exec(rework.prompt)?.[1];
  assert.ok(ref, rework.prompt);
  assert.equal(readHandoff({ ...s.opts, ref, pageChars: 1e6 }).text, long);
});

test('settled items: everything settled since the owner\'s last run goes in one run, its note within the batch budget', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh');
  const { runs, launch } = fakeLaunch(s);
  s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' });
  await pump(s, launch);
  const first = runs.at(-1);
  // During the run: a decision for the executive, and an older item that is not a review item (handed back).
  const qd = s.put('thea-marsh', 'decision.requested', { title: 'Patch or rewrite?', context: 'c', options: ['patch', 'rewrite'], refs: { taskId: a } }).id;
  finish(s, first.id);
  await pump(s, launch);
  const dr = runs.find((r) => r.decisionId === qd);
  s.put('corinne-vale', 'decision.made', { id: qd, choice: 'patch', rationale: 'smaller '.repeat(400) }); finish(s, dr.id);
  const b = oldItem(s, a);
  await pump(s, launch);   // the Switchyard hands the item back; the decision is decided: one run for both
  await pump(s, launch);
  const cont = runs.filter((r) => r.taskId === a && r.agentId === 'thea-marsh' && !r.via);
  assert.equal(cont.length, 1, 'one run, not one per settled item');
  const p = cont[0].prompt;
  assert.match(p, new RegExp(`^Since your last run on ${a}:\\n- ${qd}: decided by Corinne Vale\\n`));
  assert.match(p, new RegExp(`- ${b}: came back to you to clear\\n  ${b} \\("needs ssh to the build host"\\) came back to you`));
  assert.match(p, /switchyard handoff read H-[0-9a-f]{10}/, 'the long rationale by reference');
  assert.ok(p.length < 2000, `${p.length} chars`);
});

test('no double work: a plain automatic request is dropped when the same one is queued or running, or its task was approved since', async () => {
  const s = freshAuto();
  const a = task(s, 'A', 'thea-marsh'), b = task(s, 'B', 'rowan-pike');
  const r1 = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a, prompt: 'add the chart' }).id;
  const r2 = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a, prompt: 'add the chart' }).id;
  const r3 = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a, prompt: 'and the legend' }).id;
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  let snap = s.snap();
  assert.deepEqual(runs.map((r) => r.id), [r1]);
  assert.equal(snap.byId.runs.get(r2).status, 'cancelled');
  assert.match(snap.byId.runs.get(r2).summary, new RegExp(`stale: the same request is already queued \\(${r1}\\)`));
  assert.equal(snap.byId.runs.get(r3).status, 'requested', 'a different note is different work; it waits behind the live run');
  // Task B: asked for, then approved before the request ran: the approved deliverable covers it.
  const rb = s.put('corinne-vale', 'run.requested', { agentId: 'rowan-pike', taskId: b, prompt: 'finish B' }).id;
  const d = s.put('rowan-pike', 'deliverable.submitted', { taskId: b, title: 'B', summary: 's', links: ['x.md'] }).id;
  s.put('odette-finch', 'deliverable.reviewed', { id: d, verdict: 'approved', note: 'ok' });
  const after = s.put('corinne-vale', 'run.requested', { agentId: 'rowan-pike', taskId: b, prompt: 'follow up on B' }).id;
  await pump(s, launch);
  snap = s.snap();
  assert.equal(snap.byId.runs.get(rb).status, 'cancelled');
  assert.match(snap.byId.runs.get(rb).summary, new RegExp(`${b} is done: ${d} was approved after this was asked for`));
  assert.ok(runs.some((r) => r.id === after), 'a request made after the approval is new work');
});

test('no double work: identical plain requests in a supervised department on manual are left for the founder', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  const r1 = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a, prompt: 'x' }).id;
  const r2 = s.put('corinne-vale', 'run.requested', { agentId: 'thea-marsh', taskId: a, prompt: 'x' }).id;
  await pump(s, async () => assert.fail('manual requests wait for the founder'));
  const snap = s.snap();
  assert.equal(snap.byId.runs.get(r1).status, 'requested'); assert.equal(snap.byId.runs.get(r2).status, 'requested');
});

test('all hands: Resume with allHands puts every department with ready work to work at once, within the limits', async () => {
  const s = fresh();
  s.put('founder', 'settings.updated', { key: 'maxConcurrentRuns', value: 8 });
  s.put('founder', 'settings.updated', { key: 'maxRunsPerDepartment', value: 2 });
  const a = task(s, 'A', 'thea-marsh'); const b = task(s, 'B', 'rowan-pike'); const c = task(s, 'C', 'thea-marsh');
  const w = task(s, 'W waits on A', 'rowan-pike', { dependsOn: [a] });
  const sw = task(s, 'S tides', 'marisol-trent', { department: 'tides' });
  // off: the system may not start queues, nothing runs on its own
  refuses(() => s.put('system', 'queue.started', { department: 'charts' }), /may not write queue\.started/);
  let f = fakeLaunch(s); await pump(s, f.launch, { memFree: () => 99999 });
  assert.equal(f.runs.length, 0);
  s.put('founder', 'settings.updated', { key: 'allHands', value: true });
  refuses(() => s.put('founder', 'settings.updated', { key: 'allHands', value: 'yes' }), /allHands is true/);
  f = fakeLaunch(s); await pump(s, f.launch, { memFree: () => 99999 });
  const qs = s.snap().queues;
  assert.deepEqual(qs.map((q) => q.department).sort(), ['charts', 'tides']);
  // charts: two at once (one per agent: thea's A, rowan's B); tides: S. C waits for thea, W for A.
  assert.deepEqual(f.runs.map((r) => r.taskId).sort(), [a, b, sw].sort());
  assert.ok(!f.runs.some((r) => r.taskId === w || r.taskId === c));
  // the memory guard holds new launches when the Mac is short
  const s2 = fresh(); task(s2, 'M', 'thea-marsh');
  s2.put('founder', 'settings.updated', { key: 'allHands', value: true });
  const f2 = fakeLaunch(s2); const waits = await pump(s2, f2.launch, { memFree: () => 800 });
  assert.equal(f2.runs.length, 0, 'under memFloorMb nothing starts');
  assert.match([...waits.values()].map((x) => x.note).join(' '), /waiting for memory/);
  // STOP holds everything, all hands or not
  const s3 = scratch(); homes.push(s3); task(s3, 'X', 'thea-marsh');
  s3.put('founder', 'settings.updated', { key: 'allHands', value: true });
  const f3 = fakeLaunch(s3); await pump(s3, f3.launch, { memFree: () => 99999 });
  assert.equal(f3.runs.length + s3.snap().queues.length, 0);
});
