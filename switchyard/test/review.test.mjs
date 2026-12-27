// No blockers in the work loop (core/review.mjs): agents clear their own obstacles; only payments, personal information,
// private keys and authority & upgrades go to the founder for review; the owner moves on meanwhile and the task comes back
// on approval. Scratch homes only (test/helpers.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratchQueue as scratch } from './helpers.mjs';
import { SwitchyardRuleError } from '../core/rules.mjs';
import { authorityOf } from '../core/queue.mjs';
import { pumpRuns } from '../core/runtime.mjs';
import { autonomyNetworkPolicy, DEFAULT_AUTONOMY_NETWORK } from '../core/harness.mjs';
import { companyGuards, guardCommand, reviewCategory } from '../core/review.mjs';
import { runFleet } from '../core/fleet.mjs';

const homes = [];
const fresh = () => { const s = scratch(); homes.push(s); s.go(); return s; };
after(() => homes.forEach((s) => s.cleanup()));
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof SwitchyardRuleError && re.test(e.message), `expected SwitchyardRuleError ${re}`);
// Charts: corinne-vale exec; wendell-ashby manages thea-marsh.
const task = (s, title, ownerId, extra = {}) => s.put('founder', 'task.created', { title, outcome: `${title} done`, doneCriteria: ['it is done'], department: 'charts', ...(ownerId ? { ownerId } : {}), ...extra }).id;
function fakeLaunch(s) {
  const runs = [];
  const launch = async (r) => { runs.push(r); s.put('system', 'run.started', { id: r.id, agentId: r.agentId, taskId: r.taskId, sessionId: 'fake', pid: process.pid }); };
  return { runs, launch };
}
const finish = (s, id) => s.put('system', 'run.finished', { id, exitCode: 0 });
const pump = (s, launch) => pumpRuns({ ...s.opts, launch, log: (m) => process.env.REVIEW_DEBUG && console.error(m) });

test('review: an agent sends only the four categories to the founder; anything else is refused with what to do', () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  refuses(() => s.put('thea-marsh', 'blocker.raised', { taskId: a, kind: 'access', summary: 'no ssh', needs: 'ssh' }), /yours to clear/);
  refuses(() => s.put('thea-marsh', 'blocker.raised', { taskId: a, summary: 'x', needs: 'y', hardLine: 'outbound' }), /--review is one of/);
  const b = s.put('thea-marsh', 'blocker.raised', { taskId: a, summary: 'Upgrade the charts program', needs: 'the founder approves the upgrade', hardLine: 'authority' });
  assert.equal(b.routedTo, 'founder'); assert.equal(b.hardLine, 'authority');
  assert.equal(s.snap().byId.tasks.get(a).status, 'blocked', 'the task is in review');
  // older names still read: funds -> payments, secrets -> keys
  assert.equal(s.put('thea-marsh', 'blocker.raised', { summary: 'card', needs: 'pay', hardLine: 'funds' }).hardLine, 'payments');
  assert.equal(reviewCategory('secrets'), 'keys'); assert.equal(reviewCategory('destructive'), null);
});

test('review: a decision is decided by the agents; escalating a non-review one to the founder is refused', () => {
  const s = fresh();
  const q = s.put('thea-marsh', 'decision.requested', { title: 'Which parser?', context: 'two ways', options: ['x', 'y'] });
  assert.equal(q.routedTo, 'corinne-vale');
  refuses(() => s.put('corinne-vale', 'decision.escalated', { id: q.id }), /yours to decide/);
  const hard = s.put('thea-marsh', 'decision.requested', { title: 'Pay the vendor?', context: 'invoice', options: ['yes', 'no'], hardLine: 'payments' });
  assert.equal(hard.routedTo, 'founder');
});

test('review: an old blocker that is not a review item goes back to its owner, who continues', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  const b = s.put('system', 'blocker.raised', { taskId: a, kind: 'access', summary: 'no ssh', needs: 'ssh', routedTo: 'founder', source: 'old log', department: 'charts' }).id;
  assert.equal(s.snap().byId.tasks.get(a).status, 'blocked');
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch); await pump(s, launch);   // handed back, then the owner continues on the next pass
  const bl = s.snap().byId.blockers.get(b);
  assert.equal(bl.status, 'resolved'); assert.equal(bl.resolvedBy, 'system'); assert.match(bl.resolution, /yours to clear/);
  const cont = runs.find((r) => r.taskId === a);
  assert.ok(cont, 'the owner continues'); assert.equal(cont.agentId, 'thea-marsh');
  // A hold the founder put on a task themselves stays.
  const mine = s.put('founder', 'blocker.raised', { taskId: task(s, 'B', 'rowan-pike'), kind: 'decision', summary: 'wait for me', needs: 'me' }).id;
  await pump(s, launch);
  assert.equal(s.snap().byId.blockers.get(mine).status, 'open');
});

test('review: the owner moves on to its next task while one is in review, and gets it back on approval', async () => {
  const s = fresh();
  s.put('founder', 'settings.updated', { key: 'maxConcurrentRuns', value: 4 });
  const a = task(s, 'A', 'thea-marsh', { priority: 'P1' });
  const n = task(s, 'Next', 'thea-marsh', { priority: 'P1' });
  const { runs, launch } = fakeLaunch(s);
  const r1 = s.put('founder', 'run.requested', { agentId: 'thea-marsh', taskId: a, via: 'start-work' }).id;
  await pump(s, launch);
  const b = s.put('thea-marsh', 'blocker.raised', { taskId: a, summary: 'Rotate the deploy key', needs: 'the founder rotates it', hardLine: 'keys' }).id;
  finish(s, r1);
  await pump(s, launch);
  const next = runs.find((r) => r.taskId === n);
  assert.ok(next, 'moved on to the next task'); assert.match(next.prompt, /in review/);
  // Not twice for the same review item.
  finish(s, next.id); const count = runs.length; await pump(s, launch);
  assert.equal(runs.filter((r) => r.taskId === n).length, 1); assert.ok(runs.length >= count);
  // The founder approves: the task goes back into production with its owner.
  s.put('founder', 'blocker.resolved', { id: b, resolution: 'rotated' });
  assert.equal(s.snap().byId.tasks.get(a).status, 'in_progress');
  await pump(s, launch);
  const back = runs.filter((r) => r.taskId === a).at(-1);
  assert.notEqual(back.id, r1, 'a new run on the approved task'); assert.match(back.prompt, /approved by|back in production/);
});

test('review: every department is autonomous by default, Harbor included; the founder can still supervise one', () => {
  assert.equal(authorityOf({ authority: { default: 'autonomous' } }, 'harbor'), 'autonomous');
  assert.equal(authorityOf({ authority: { default: 'autonomous', 'harbor': 'supervised' } }, 'harbor'), 'supervised');
});

test('review: runs reach the open internet by default; a named list still pins hosts', () => {
  assert.deepEqual(autonomyNetworkPolicy(DEFAULT_AUTONOMY_NETWORK), { egress: true, localBinding: false, directTcpPorts: [22] });
  const named = autonomyNetworkPolicy(['github.com', '10.0.0.1:22']);
  assert.deepEqual(named.allowedHosts, ['github.com']); assert.deepEqual(named.directTcpPorts, [22]);
});

test('review: machine commands that touch a review category are refused; the rest run; a company adds its own', () => {
  for (const c of ['uptime', 'git status', 'npm test', 'df -h /']) assert.equal(guardCommand(c), null, c);
  assert.equal(guardCommand('solana program deploy x.so'), 'authority');
  assert.equal(guardCommand('cat ~/.ssh/id_ed25519'), 'keys');
  assert.equal(guardCommand('cast send 0xabc --value 1ether'), 'payments');
  const extra = companyGuards('# mine\nauthority restart-the-thing\nnonsense x\n');
  assert.equal(extra.length, 1); assert.equal(guardCommand('sudo restart-the-thing', extra), 'authority');

  const s = fresh();
  assert.match(runFleet({ home: s.home, stateDir: s.stateDir, actor: 'thea-marsh', host: 'box', cmd: 'uptime' }).stderr, /no machines set up/);
  mkdirSync(join(s.home, 'bin'), { recursive: true });
  const bin = join(s.home, 'bin', 'fleet');
  writeFileSync(bin, '#!/bin/sh\n[ "$1" = --list ] && { echo "alpha beta"; exit 0; }\necho "on $1: $2"\n'); chmodSync(bin, 0o755);
  const ok = runFleet({ home: s.home, stateDir: s.stateDir, actor: 'thea-marsh', host: 'alpha', cmd: 'uptime' });
  assert.equal(ok.code, 0); assert.match(ok.stdout, /on alpha: uptime/);
  const no = runFleet({ home: s.home, stateDir: s.stateDir, actor: 'thea-marsh', host: 'alpha', cmd: 'anchor deploy' });
  assert.equal(no.refused, 'authority'); assert.match(no.stderr, /review request/);
  assert.match(runFleet({ home: s.home, stateDir: s.stateDir, actor: 'thea-marsh', host: '', cmd: 'x' }).stderr, /alpha\|beta/);
  assert.equal(readFileSync(join(s.stateDir, 'fleet.jsonl'), 'utf8').trim().split('\n').length, 2, 'each call is logged');
});

test('review: agents cannot mark a task blocked; one marked blocked with nothing in review goes back to work', async () => {
  const s = fresh();
  const a = task(s, 'A', 'thea-marsh');
  refuses(() => s.put('thea-marsh', 'task.status', { id: a, status: 'blocked' }), /no blockers/);
  s.put('founder', 'task.status', { id: a, status: 'blocked', note: 'an old status' });
  const { runs, launch } = fakeLaunch(s);
  await pump(s, launch);
  assert.equal(s.snap().byId.tasks.get(a).status, 'in_progress');
  assert.ok(runs.find((r) => r.taskId === a && r.agentId === 'thea-marsh'), 'its owner carries it on');
  refuses(() => s.put('system', 'task.status', { id: a, status: 'done' }), /only puts a task/);
});
