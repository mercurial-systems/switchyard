// core/known.mjs: the [Known] line and earlier related work, from a snapshot (no double work).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knownLine, priorJobs, sigWords } from '../core/known.mjs';

const T = (id, title, extra = {}) => ({ id, title, department: 'charts', status: 'todo', repos: [], dependsOn: [], request: null, handoffs: [], updatedAt: '2026-11-01T00:00:00Z', ...extra });
const D = (id, taskId, status, extra = {}) => ({ id, taskId, title: `${taskId} deliverable`, status, links: [], reviewedAt: null, ...extra });
function snapshot() {
  return {
    tasks: [
      T('T-NOW', 'Funding rate chart on the market page', { status: 'in_progress', repos: ['web-app'] }),
      T('T-OLD1', 'Funding rate history endpoint', { status: 'done', updatedAt: '2026-11-10T00:00:00Z' }),
      T('T-OLD2', 'Mobile order card spacing', { status: 'done', repos: ['web-app'], updatedAt: '2026-11-12T00:00:00Z' }),
      T('T-SWAP', 'Funding rate chart for swaps', { status: 'done', department: 'tides' }),
      T('T-CANC', 'Funding rate chart draft', { status: 'cancelled' }),
      T('T-OPEN', 'Funding rate chart colours', { status: 'todo' }),
      T('T-DEP', 'Unrelated title words here', { status: 'done' }),
    ],
    deliverables: [
      D('D-1', 'T-OLD1', 'approved', { title: 'History endpoint', links: ['https://github.com/x/pull/12'], reviewedAt: '2026-11-11T00:00:00Z' }),
      D('D-2', 'T-NOW', 'changes_requested'),
      D('D-3', 'T-NOW', 'submitted', { title: 'Chart v2', links: ['https://charts.run/preview/3'] }),
      D('D-4', 'T-OLD2', 'approved', { reviewedAt: '2026-11-13T00:00:00Z' }),
    ],
    blockers: [{ id: 'B-1', taskId: 'T-NOW', status: 'open', summary: 'needs the oracle feed key' }, { id: 'B-2', taskId: 'T-NOW', status: 'resolved', summary: 'old' }],
    decisions: [{ id: 'Q-1', refs: { taskId: 'T-NOW' }, status: 'open', title: 'Hourly or 8-hourly funding' }],
    messages: [], runs: [],
  };
}

test('sigWords drops stopwords and short words', () => {
  assert.deepEqual([...sigWords('Fix the funding rate chart on the M3 page')], ['funding', 'rate', 'chart', 'm3']);
});

test('priorJobs: done or delivered work on the same repos, chain, or title words in the same department; most related first', () => {
  const snap = snapshot();
  const jobs = priorJobs(snap, { taskId: 'T-NOW' });
  assert.deepEqual(jobs.map((j) => j.taskId), ['T-OLD2', 'T-OLD1']);   // repo match (3) beats 2 shared words
  assert.deepEqual(jobs[1], { taskId: 'T-OLD1', title: 'Funding rate history endpoint', status: 'done', deliverables: [{ id: 'D-1', title: 'History endpoint', links: ['https://github.com/x/pull/12'] }], finishedAt: '2026-11-11T00:00:00Z' });
  // not: another department (tides), cancelled, still open, unrelated
  snap.tasks.find((t) => t.id === 'T-NOW').dependsOn = ['T-DEP'];
  assert.equal(priorJobs(snap, { taskId: 'T-NOW' })[0].taskId, 'T-DEP', 'the chain of work comes first');
  // A query searches the whole company unless a department is given.
  // (T-NOW counts here: it has a deliverable awaiting review)
  assert.deepEqual(priorJobs(snap, { query: 'funding rate chart' }).map((j) => j.taskId).sort(), ['T-NOW', 'T-OLD1', 'T-SWAP']);
  assert.deepEqual(priorJobs(snap, { query: 'funding rate chart', department: 'tides' }).map((j) => j.taskId), ['T-SWAP']);
  assert.equal(priorJobs(snap, { query: 'funding rate', limit: 1 }).length, 1);
  assert.deepEqual(priorJobs(snap, { query: 'the and of' }), []);
});

test('knownLine: the task\'s deliverables with links, open blockers and decisions, earlier work; one capped line', () => {
  const snap = snapshot();
  const line = knownLine(snap, snap.tasks[0]);
  assert.match(line, /^\[Known\] /);
  assert.ok(!line.includes('\n') && line.length <= 400, line);
  assert.match(line, /T-NOW: D-3 submitted "Chart v2" https:\/\/charts\.run\/preview\/3/);
  assert.doesNotMatch(line, /D-2/, 'changes requested is not something the record holds as done');
  assert.match(line, /B-1 open \(needs the oracle feed key\), Q-1 open \(Hourly or 8-hourly funding\)/);
  assert.match(line, /earlier: T-OLD2 done "Mobile order card spacing" \(D-4\), T-OLD1 done "Funding rate history endpoint" \(D-1 https:\/\/github\.com\/x\/pull\/12\)/);
  assert.equal(knownLine(snap, 'T-NOW'), line, 'a task id works too');
  const short = knownLine(snap, 'T-NOW', { maxChars: 60 });
  assert.equal(short.length, 60); assert.ok(short.endsWith('…'));
});

test('knownLine is empty when the record holds nothing useful', () => {
  const snap = snapshot();
  assert.equal(knownLine(snap, T('T-NEW', 'Brand new governance thing')), '');
  assert.equal(knownLine(snap, null), '');
  assert.equal(knownLine(snap, 'T-MISSING'), '');
});
