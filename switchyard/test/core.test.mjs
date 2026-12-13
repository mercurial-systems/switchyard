import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratch } from './helpers.mjs';
import { load, append, inbox, ceoItems } from '../core/store.mjs';
import { SwitchyardRuleError, up, routedTo, escalate } from '../core/rules.mjs';
import { ceoBrief, deptBrief } from '../core/brief.mjs';
import { staleReason } from '../core/queue.mjs';

const homes = [];
const fresh = () => { const s = scratch(); homes.push(s); return s; };
after(() => homes.forEach((s) => s.cleanup()));

const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof SwitchyardRuleError && re.test(e.message), `expected SwitchyardRuleError ${re}`);
const TASK = { title: 'Check the docs', outcome: 'Docs checked', doneCriteria: ['pages re-checked'] };
// Charts: corinne-vale exec; wendell-ashby manager of thea-marsh; odette-finch manager of rowan-pike.
// Tides: sunniva-quill exec; bram-calder manager of marisol-trent. Harbor: tobias-keane (reports to the founder) manages nell-arden.

test('fold and persistence: entities survive a reload from disk, with history', () => {
  const s = fresh();
  const g = s.put('founder', 'goal.created', { title: 'G', outcome: 'O', level: 'company', successCriteria: ['c'] });
  assert.match(g.id, /^G-[0-9A-Z]{6}$/);
  const t = s.put('corinne-vale', 'task.created', { ...TASK, goalId: g.id, ownerId: 'thea-marsh', priority: 'P1' });
  assert.match(t.id, /^T-[0-9A-Z]{6}$/);
  s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_progress', note: 'go' });
  const raw = readFileSync(join(s.stateDir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(raw.length, 3);
  assert.match(raw[0].id, /^E-[0-9a-z]+-[0-9a-z]{4}$/);
  assert.ok(raw.every((e) => e.ts && e.actor && e.type && e.data));
  const snap = load(s.opts); // a new process would do exactly this
  const task = snap.byId.tasks.get(t.id);
  assert.equal(task.status, 'in_progress');
  assert.equal(task.ownerId, 'thea-marsh');
  assert.equal(task.department, 'charts');
  assert.deepEqual(task.history.map((h) => h.type), ['task.created', 'task.status']);
  assert.equal(snap.goals[0].status, 'active');
  assert.equal(snap.events.length, 3);
  assert.equal(snap.corruptLines, 0);
  assert.equal(snap.roster.agents.length, 25);
  assert.equal(snap.founderId, 'founder');
  assert.equal(snap.byDepartment.charts.openTasks, 1);
  assert.equal(snap.byDepartment.charts.byStatus.in_progress, 1);
  assert.equal(typeof snap.inbox, 'function');
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(snap))).includes('byId'), false); // plain data over IPC
  assert.equal(structuredClone(snap).tasks.length, 1);
});

test('corrupt lines are skipped and counted; a partial last line does not swallow the next event', () => {
  const s = fresh();
  s.put('founder', 'goal.created', { title: 'G', outcome: 'O', level: 'company' });
  appendFileSync(join(s.stateDir, 'events.jsonl'), 'not json at all\n{"type": 5}\n{"id":"E-partial","actor":"al');
  const before = load(s.opts);
  assert.equal(before.corruptLines, 3);
  assert.equal(before.goals.length, 1);
  s.put('founder', 'goal.created', { title: 'G2', outcome: 'O', level: 'company' });
  const snap = load(s.opts);
  assert.equal(snap.goals.length, 2);
  assert.equal(snap.corruptLines, 3);
  const missing = load({ home: s.home, stateDir: join(s.home, 'nowhere') });
  assert.equal(missing.events.length, 0);
});

test('actor rules: unknown actors refused; system is limited', () => {
  const s = fresh();
  refuses(() => s.put('mallory', 'goal.created', { title: 'x', outcome: 'y', level: 'company' }), /unknown actor/);
  refuses(() => s.put('founder', 'nope.thing', {}), /unknown event type/);
  const t = s.put('system', 'task.created', { ...TASK, department: 'charts', ownerId: 'thea-marsh' });
  s.put('system', 'message.posted', { channel: `task:${t.id}`, text: 'hello' });
  s.put('system', 'agent.state', { agentId: 'thea-marsh', state: 'working', taskId: t.id });
  refuses(() => s.put('system', 'goal.created', { title: 'x', outcome: 'y', level: 'company' }), /only the founder sets company goals/);
  s.put('system', 'goal.created', { title: 'x', outcome: 'y', level: 'department', departments: ['charts'] });
  refuses(() => s.put('system', 'decision.requested', { title: 'q', context: 'c', options: ['a', 'b'] }), /routedTo/);
  refuses(() => s.put('system', 'decision.requested', { title: 'q', context: 'c', options: ['a', 'b'], routedTo: 'founder' }), /source/);
  const q = s.put('system', 'decision.requested', { title: 'q', context: 'c', options: ['a', 'b'], routedTo: 'founder', source: 'inventory/x.md' });
  assert.equal(q.routedTo, 'founder');
  const b = s.put('system', 'blocker.raised', { kind: 'other', summary: 's', needs: 'n', routedTo: 'wendell-ashby', source: 'drill' });
  assert.equal(b.routedTo, 'wendell-ashby');
  for (const [type, data] of [
    ['decision.made', { id: q.id, choice: 'a' }],
    ['directive.issued', { text: 'x' }], ['access.granted', { agentId: 'thea-marsh', scope: 'write:x' }],
    ['task.assigned', { id: t.id, ownerId: 'thea-marsh' }], ['settings.updated', { key: 'runBudgetUsd', value: 1 }],
  ]) refuses(() => s.put('system', type, data), /system\) may not/);
  // The Switchyard hands an item that is not a review item back to its owner; a review item only the founder approves.
  const rv = s.put('system', 'blocker.raised', { kind: 'access', summary: 'key', needs: 'n', routedTo: 'founder', source: 'drill', hardLine: 'keys' });
  refuses(() => s.put('system', 'blocker.resolved', { id: rv.id, resolution: 'r' }), /stays with the founder/);
  s.put('system', 'blocker.resolved', { id: b.id, resolution: 'r' });
  const d = s.put('thea-marsh', 'deliverable.submitted', { taskId: t.id, title: 'x', summary: 'y', links: ['a.md'] });
  refuses(() => s.put('system', 'deliverable.reviewed', { id: d.id, verdict: 'approved' }), /system\) may not/);
});

test('only the founder: directives, company goals, access, settings', () => {
  const s = fresh();
  refuses(() => s.put('corinne-vale', 'directive.issued', { text: 'x' }), /only the founder/);
  refuses(() => s.put('corinne-vale', 'goal.created', { title: 'x', outcome: 'y', level: 'company' }), /only the founder sets company goals/);
  refuses(() => s.put('corinne-vale', 'access.granted', { agentId: 'thea-marsh', scope: 'write:docs-site' }), /only the founder/);
  refuses(() => s.put('corinne-vale', 'settings.updated', { key: 'maxConcurrentRuns', value: 3 }), /only the founder/);
  s.put('founder', 'directive.issued', { text: 'Ship docs', departments: ['charts'] });
  s.put('founder', 'access.granted', { agentId: 'thea-marsh', scope: 'write:product-docs', note: 'docs fixes' });
  refuses(() => s.put('founder', 'access.granted', { agentId: 'thea-marsh', scope: 'everything' }), /scope is/);
  s.put('founder', 'settings.updated', { key: 'maxConcurrentRuns', value: 3 });
  s.put('founder', 'settings.updated', { key: 'autonomy.charts', value: 'auto' });
  refuses(() => s.put('founder', 'settings.updated', { key: 'colour', value: 1 }), /unknown setting/);
  // The autonomous network list is the founder's to edit.
  s.put('founder', 'settings.updated', { key: 'autonomyNetwork', value: ['github.com', '*.vercel.app', '127.0.0.1', '[::1]:22', 'deploy.example.com:22'] });
  for (const bad of [['*:*'], ['github.com:0'], ['github.com:70000'], ['a b'], 'github.com', [''], [7]]) refuses(() => s.put('founder', 'settings.updated', { key: 'autonomyNetwork', value: bad }), /autonomyNetwork is/);
  refuses(() => s.put('corinne-vale', 'settings.updated', { key: 'autonomyNetwork', value: null }), /only the founder/);
  assert.deepEqual(s.snap().settings.autonomyNetwork.at(-1), 'deploy.example.com:22');
  s.put('founder', 'settings.updated', { key: 'autonomyNetwork', value: null });
  let snap = s.snap();
  assert.equal(snap.settings.autonomyNetwork, null, 'null = the built-in list');
  assert.equal(snap.settings.maxConcurrentRuns, 3);
  assert.equal(snap.settings.autonomy.charts, 'auto');
  assert.equal(snap.settings.runBudgetUsd, null, 'the budget cap is off by default');
  assert.equal(snap.access['thea-marsh'][0].scope, 'write:product-docs');
  assert.equal(snap.directives.length, 1);
  s.put('founder', 'access.revoked', { agentId: 'thea-marsh', scope: 'write:product-docs' });
  refuses(() => s.put('founder', 'access.revoked', { agentId: 'thea-marsh', scope: 'write:product-docs' }), /does not hold/);
  snap = s.snap();
  assert.deepEqual(snap.access['thea-marsh'], []);
});

test('goals: executives set goals for their own department only', () => {
  const s = fresh();
  const g = s.put('founder', 'goal.created', { title: 'G', outcome: 'O', level: 'company' });
  const obj = s.put('corinne-vale', 'goal.created', { title: 'Charts docs', outcome: 'O', level: 'department', parentId: g.id });
  assert.deepEqual(obj.departments, ['charts']);
  assert.equal(obj.ownerId, 'corinne-vale');
  refuses(() => s.put('corinne-vale', 'goal.created', { title: 'x', outcome: 'y', level: 'department', departments: ['tides'] }), /own department/);
  refuses(() => s.put('wendell-ashby', 'goal.created', { title: 'x', outcome: 'y', level: 'project' }), /only an executive/);
  refuses(() => s.put('corinne-vale', 'goal.created', { title: 'x', outcome: 'y', level: 'project', parentId: 'G-ZZZZZZ' }), /parent goal G-ZZZZZZ not found/);
  s.put('corinne-vale', 'goal.updated', { id: obj.id, status: 'achieved' });
  refuses(() => s.put('corinne-vale', 'goal.updated', { id: g.id, status: 'dropped' }), /only the goal owner/);
});

test('task create: outcome and done criteria; own department; cross-department only as a request', () => {
  const s = fresh();
  refuses(() => s.put('thea-marsh', 'task.created', { title: 'x', outcome: 'y', doneCriteria: [] }), /done criterion/);
  refuses(() => s.put('thea-marsh', 'task.created', { title: 'x', doneCriteria: ['d'] }), /outcome is required/);
  const own = s.put('thea-marsh', 'task.created', TASK);
  assert.equal(own.department, 'charts');
  assert.equal(own.ownerId, null);
  refuses(() => s.put('thea-marsh', 'task.created', { ...TASK, department: 'tides' }), /own department.*--with charts/);
  refuses(() => s.put('thea-marsh', 'task.created', { ...TASK, department: 'tides', collaborators: ['charts'], ownerId: 'marisol-trent' }), /lands unassigned/);
  refuses(() => s.put('thea-marsh', 'task.created', { ...TASK, ownerId: 'thea-marsh' }), /may not assign/);
  refuses(() => s.put('founder', 'task.created', TASK), /which department/);
  refuses(() => s.put('founder', 'task.created', { ...TASK, department: 'charts', dependsOn: ['T-NOPE00'] }), /dependency T-NOPE00 not found/);
});

test('task assign: the founder any; executive own department; manager to self or own employees', () => {
  const s = fresh();
  const t = s.put('corinne-vale', 'task.created', TASK);
  refuses(() => s.put('thea-marsh', 'task.assigned', { id: t.id, ownerId: 'thea-marsh' }), /may not assign/);
  refuses(() => s.put('sunniva-quill', 'task.assigned', { id: t.id, ownerId: 'thea-marsh' }), /may not assign/);
  refuses(() => s.put('wendell-ashby', 'task.assigned', { id: t.id, ownerId: 'rowan-pike' }), /may not assign/);
  refuses(() => s.put('corinne-vale', 'task.assigned', { id: t.id, ownerId: 'marisol-trent' }), /not charts/);
  s.put('wendell-ashby', 'task.assigned', { id: t.id, ownerId: 'thea-marsh' });
  s.put('wendell-ashby', 'task.assigned', { id: t.id, ownerId: 'wendell-ashby' });
  s.put('corinne-vale', 'task.assigned', { id: t.id, ownerId: 'rowan-pike' });
  s.put('founder', 'task.assigned', { id: t.id, ownerId: 'thea-marsh' });
  assert.equal(s.snap().byId.tasks.get(t.id).ownerId, 'thea-marsh');
  const cn = s.put('tobias-keane', 'task.created', { ...TASK, ownerId: 'nell-arden' });
  assert.equal(cn.department, 'harbor');
});

test('status, handoff and deliver: owner, owner manager chain, or the founder; done only via approval', () => {
  const s = fresh();
  const t = s.put('corinne-vale', 'task.created', { ...TASK, ownerId: 'thea-marsh' });
  s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_progress' });
  s.put('wendell-ashby', 'task.status', { id: t.id, status: 'todo' });
  s.put('corinne-vale', 'task.status', { id: t.id, status: 'in_progress' });
  refuses(() => s.put('callum-reyes', 'task.status', { id: t.id, status: 'todo' }), /only the owner/);
  refuses(() => s.put('odette-finch', 'task.status', { id: t.id, status: 'todo' }), /only the owner/);
  refuses(() => s.put('callum-reyes', 'deliverable.submitted', { taskId: t.id, title: 'x', summary: 'y', links: ['a'] }), /only the owner/);
  refuses(() => s.put('callum-reyes', 'task.handoff', { id: t.id, toDepartment: 'tides', note: 'n' }), /only the owner/);
  refuses(() => s.put('thea-marsh', 'task.status', { id: t.id, status: 'done' }), /deliverable is approved/);
  refuses(() => s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_review' }), /switchyard deliver/);
  refuses(() => s.put('founder', 'task.status', { id: t.id, status: 'done' }), /with a note/);
  refuses(() => s.put('thea-marsh', 'deliverable.submitted', { taskId: t.id, title: 'x', summary: 'y', links: [] }), /links its concrete output/);
  refuses(() => s.put('thea-marsh', 'task.handoff', { id: t.id, toDepartment: 'charts', note: 'n' }), /same department/);
  s.put('founder', 'task.status', { id: t.id, status: 'done', note: 'closed by the founder' });
  refuses(() => s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_progress' }), /only the founder reopens/);
  const u = s.put('corinne-vale', 'task.created', TASK); // unassigned: the executive's
  s.put('corinne-vale', 'task.status', { id: u.id, status: 'cancelled' });
  const v = s.put('corinne-vale', 'task.created', TASK);
  refuses(() => s.put('wendell-ashby', 'task.status', { id: v.id, status: 'in_progress' }), /charts executive/);
});

test('routing: up, routedTo and escalate follow reportsTo', () => {
  const { roster } = fresh().snap();
  assert.equal(up(roster, 'thea-marsh'), 'wendell-ashby');
  assert.equal(up(roster, 'wendell-ashby'), 'corinne-vale');
  assert.equal(up(roster, 'corinne-vale'), 'founder');
  assert.equal(up(roster, 'founder'), null);
  assert.equal(routedTo(roster, 'tobias-keane'), 'founder'); // Harbor manager -> the founder directly
  assert.equal(routedTo(roster, 'founder'), 'founder');
  assert.equal(escalate(roster, 'wendell-ashby'), 'corinne-vale');
  assert.equal(escalate(roster, 'founder'), null);
});

test('decisions: employee -> manager -> executive, who decides; only a review category reaches the founder', () => {
  const s = fresh();
  s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' }); // the supervised ladder
  const DQ = { title: 'Pick', context: 'two lines\nof context', options: ['a', 'b'], recommendation: 'a', ifNoDecision: 'nothing moves' };
  refuses(() => s.put('thea-marsh', 'decision.requested', { ...DQ, options: ['a'] }), /two options/);
  refuses(() => s.put('thea-marsh', 'decision.requested', { ...DQ, context: '1\n2\n3\n4\n5\n6' }), /five lines/);
  refuses(() => s.put('thea-marsh', 'decision.requested', { ...DQ, routedTo: 'founder' }), /nobody skips a level/);
  const q = s.put('thea-marsh', 'decision.requested', DQ);
  assert.equal(q.routedTo, 'wendell-ashby');
  assert.equal(q.severity, 'S3');
  refuses(() => s.put('corinne-vale', 'decision.escalated', { id: q.id }), /only they \(or the founder\)/);
  refuses(() => s.put('corinne-vale', 'decision.made', { id: q.id, choice: 'a' }), /only they \(or the founder\)/);
  s.put('wendell-ashby', 'decision.escalated', { id: q.id, note: 'exec call' });
  assert.equal(s.snap().byId.decisions.get(q.id).routedTo, 'corinne-vale');
  refuses(() => s.put('corinne-vale', 'decision.escalated', { id: q.id }), /yours to decide/);
  s.put('corinne-vale', 'decision.made', { id: q.id, choice: 'a', rationale: 'cheaper' });
  let dq = s.snap().byId.decisions.get(q.id);
  assert.equal(dq.status, 'decided');
  assert.equal(dq.choice, 'a');
  assert.equal(dq.escalations, 1);
  refuses(() => s.put('founder', 'decision.made', { id: q.id, choice: 'b' }), /already decided/);
  // A review category goes to the founder, and stops there.
  const rq = s.put('thea-marsh', 'decision.requested', { ...DQ, hardLine: 'payments' });
  assert.equal(rq.routedTo, 'founder');
  refuses(() => s.put('founder', 'decision.escalated', { id: rq.id }), /already with the founder/);
  // Harbor: its managers report to the founder, so they decide their own calls; their reports' go to them.
  refuses(() => s.put('tobias-keane', 'decision.requested', DQ), /yours to decide/);
  const eq = s.put('nell-arden', 'decision.requested', DQ);
  assert.equal(eq.routedTo, 'tobias-keane');
  refuses(() => s.put('tobias-keane', 'decision.escalated', { id: eq.id }), /yours to decide/);
});

test('autonomous routing: an agent\'s decision goes straight to its executive; only review categories go to the founder; Harbor keeps reportsTo', () => {
  const s = fresh();
  const DQ = { title: 'Pick', context: 'c', options: ['a', 'b'] };
  assert.equal(s.put('thea-marsh', 'decision.requested', DQ).routedTo, 'corinne-vale');
  refuses(() => s.put('wendell-ashby', 'blocker.raised', { kind: 'technical', summary: 's', needs: 'n' }), /yours to clear/);
  refuses(() => s.put('corinne-vale', 'decision.requested', DQ), /yours to decide/);
  refuses(() => s.put('thea-marsh', 'decision.requested', { ...DQ, routedTo: 'wendell-ashby' }), /nobody skips a level/);
  for (const hardLine of ['payments', 'personal', 'keys', 'authority', 'funds', 'secrets']) assert.equal(s.put('thea-marsh', 'decision.requested', { ...DQ, hardLine }).routedTo, 'founder', hardLine);
  for (const hardLine of ['destructive', 'humanAccess', 'outbound']) refuses(() => s.put('thea-marsh', 'decision.requested', { ...DQ, hardLine }), /--review is one of/);
  assert.equal(s.put('nell-arden', 'decision.requested', DQ).routedTo, 'tobias-keane', 'Harbor: its managers decide (its executive is the founder)');
  refuses(() => s.put('founder', 'settings.updated', { key: 'hardLines.funds', value: false }), /nothing to switch/);
});

test('task lifecycle: create -> assign -> in_progress -> deliver -> approve -> done; changes requested reopens', () => {
  const s = fresh();
  const t = s.put('corinne-vale', 'task.created', { ...TASK, doneCriteria: ['a', 'b'], dependsOn: [] });
  assert.equal(s.snap().byId.tasks.get(t.id).status, 'todo');
  s.put('wendell-ashby', 'task.assigned', { id: t.id, ownerId: 'thea-marsh' });
  s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_progress' });
  const d1 = s.put('thea-marsh', 'deliverable.submitted', { taskId: t.id, title: 'v1', summary: 's', links: [{ label: 'review', target: 'departments/charts/workspace/r.md' }], checks: ['npm test: not run'] });
  assert.equal(d1.reviewer, 'wendell-ashby');
  let snap = s.snap();
  assert.equal(snap.byId.tasks.get(t.id).status, 'in_review');
  assert.equal(snap.presence['thea-marsh'].state, 'in review');
  assert.equal(inbox(snap, 'wendell-ashby').reviews[0].id, d1.id);
  refuses(() => s.put('corinne-vale', 'deliverable.reviewed', { id: d1.id, verdict: 'approved' }), /only the reviewer/);
  refuses(() => s.put('wendell-ashby', 'deliverable.reviewed', { id: d1.id, verdict: 'changes_requested' }), /what has to change/);
  s.put('wendell-ashby', 'deliverable.reviewed', { id: d1.id, verdict: 'changes_requested', note: 'cite sources' });
  snap = s.snap();
  assert.equal(snap.byId.tasks.get(t.id).status, 'in_progress');
  assert.equal(snap.byId.deliverables.get(d1.id).status, 'changes_requested');
  refuses(() => s.put('wendell-ashby', 'deliverable.reviewed', { id: d1.id, verdict: 'approved' }), /already reviewed/);
  const d2 = s.put('thea-marsh', 'deliverable.submitted', { taskId: t.id, title: 'v2', summary: 's', links: ['r.md'] });
  s.put('wendell-ashby', 'deliverable.reviewed', { id: d2.id, verdict: 'approved', note: 'good' });
  snap = s.snap();
  const task = snap.byId.tasks.get(t.id);
  assert.equal(task.status, 'done');
  assert.deepEqual(task.deliverableIds, [d1.id, d2.id]);
  assert.ok(task.history.some((h) => h.note.includes(`${d2.id} approved`)));
  assert.equal(snap.presence['thea-marsh'].state, 'idle');
  // a manager's deliverable goes to the executive, an executive's to the founder
  const m = s.put('corinne-vale', 'task.created', { ...TASK, ownerId: 'wendell-ashby' });
  assert.equal(s.put('wendell-ashby', 'deliverable.submitted', { taskId: m.id, title: 'm', summary: 's', links: ['x'] }).reviewer, 'corinne-vale');
  const e = s.put('founder', 'task.created', { ...TASK, department: 'charts', ownerId: 'corinne-vale' });
  assert.equal(s.put('corinne-vale', 'deliverable.submitted', { taskId: e.id, title: 'e', summary: 's', links: ['x'] }).reviewer, 'founder');
});

test("a newer deliverable supersedes one still awaiting review: it leaves the Review Room and the Founder's Office", () => {
  const s = fresh();
  const e = s.put('founder', 'task.created', { ...TASK, department: 'charts', ownerId: 'corinne-vale' });
  const d1 = s.put('corinne-vale', 'deliverable.submitted', { taskId: e.id, title: 'pass 1', summary: 's', links: ['x'] });
  assert.deepEqual(ceoItems(s.snap()).reviews.map((d) => d.id), [d1.id]);
  const d2 = s.put('corinne-vale', 'deliverable.submitted', { taskId: e.id, title: 'pass 2', summary: 's', links: ['x'] });
  const snap = s.snap();
  const old = snap.byId.deliverables.get(d1.id);
  assert.equal(old.status, 'superseded');
  assert.equal(old.supersededBy, d2.id);
  assert.match(old.history.at(-1).note, new RegExp(`superseded by ${d2.id}`));
  assert.deepEqual(ceoItems(snap).reviews.map((d) => d.id), [d2.id]);
  assert.deepEqual(snap.deliverables.filter((d) => d.status === 'submitted').map((d) => d.id), [d2.id]); // the Review Room's filter
  assert.equal(snap.byDepartment.charts.pendingReviews, 1);
  refuses(() => s.put('founder', 'deliverable.reviewed', { id: d1.id, verdict: 'approved' }), new RegExp(`superseded by ${d2.id}`));
  assert.match(staleReason(snap, { status: 'requested', via: 'review', taskId: e.id, deliverableId: d1.id }), new RegExp(`${d1.id} was superseded by ${d2.id}`), 'a queued review of it is cancelled');
  // a reviewed deliverable is history and stays as it was
  s.put('founder', 'deliverable.reviewed', { id: d2.id, verdict: 'changes_requested', note: 'more' });
  const d3 = s.put('corinne-vale', 'deliverable.submitted', { taskId: e.id, title: 'pass 3', summary: 's', links: ['x'] });
  const last = s.snap();
  assert.equal(last.byId.deliverables.get(d2.id).status, 'changes_requested');
  assert.deepEqual(ceoItems(last).reviews.map((d) => d.id), [d3.id]);
});

test('cross-department request lands unassigned in the receiving executive queue; handoff moves ownership', () => {
  const s = fresh();
  const t = s.put('thea-marsh', 'task.created', { ...TASK, title: 'Tides docs link check', department: 'tides', collaborators: ['charts'] });
  let snap = s.snap();
  const task = snap.byId.tasks.get(t.id);
  assert.equal(task.department, 'tides');
  assert.equal(task.ownerId, null);
  assert.deepEqual(task.request, { fromDepartment: 'charts', by: 'thea-marsh' });
  assert.deepEqual(inbox(snap, 'sunniva-quill').queue.map((x) => x.id), [t.id]);
  assert.deepEqual(inbox(snap, 'corinne-vale').queue, []);
  s.put('sunniva-quill', 'task.assigned', { id: t.id, ownerId: 'marisol-trent' });
  s.put('marisol-trent', 'message.posted', { channel: `task:${t.id}`, text: '@thea-marsh picking this up' });
  assert.equal(inbox(s.snap(), 'thea-marsh').mentions.length, 1);
  refuses(() => s.put('marisol-trent', 'task.handoff', { id: t.id, toDepartment: 'charts' }), /handoff note/);
  refuses(() => s.put('marisol-trent', 'task.handoff', { id: t.id, toDepartment: 'charts', toOwnerId: 'marisol-trent', note: 'n' }), /not in charts/);
  s.put('marisol-trent', 'task.handoff', { id: t.id, toDepartment: 'charts', toOwnerId: 'thea-marsh', note: 'Charts owns the page' });
  snap = s.snap();
  const moved = snap.byId.tasks.get(t.id);
  assert.equal(moved.department, 'charts');
  assert.equal(moved.ownerId, 'thea-marsh');
  assert.equal(moved.handoffs.length, 1);
  assert.equal(moved.handoffs[0].fromDepartment, 'tides');
  assert.equal(moved.handoffs[0].fromOwnerId, 'marisol-trent');
  assert.ok(moved.history.some((h) => h.type === 'task.handoff' && h.note.includes('Charts owns the page')));
  assert.equal(inbox(snap, 'thea-marsh').mentions.length, 1);
  s.put('thea-marsh', 'message.posted', { channel: `task:${t.id}`, text: 'thanks, mine now' });
  assert.equal(inbox(s.snap(), 'thea-marsh').mentions.length, 0, 'acting after a mention marks it read');
  refuses(() => s.put('marisol-trent', 'task.status', { id: t.id, status: 'todo' }), /only the owner/);
});

test('review items: raise puts the task in review, only the founder approves, approval returns it', () => {
  const s = fresh();
  s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' });
  const t = s.put('corinne-vale', 'task.created', { ...TASK, ownerId: 'thea-marsh' });
  s.put('thea-marsh', 'task.status', { id: t.id, status: 'in_progress' });
  refuses(() => s.put('thea-marsh', 'blocker.raised', { taskId: t.id, kind: 'money', summary: 's', needs: 'n', hardLine: 'payments' }), /kind must be one of/);
  refuses(() => s.put('marisol-trent', 'blocker.raised', { taskId: t.id, kind: 'access', summary: 's', needs: 'n', hardLine: 'keys' }), /raise blockers on your own work/);
  refuses(() => s.put('thea-marsh', 'blocker.raised', { taskId: t.id, kind: 'dependency', summary: 'waiting on tides', needs: 'link list' }), /yours to clear/);
  const b = s.put('thea-marsh', 'blocker.raised', { taskId: t.id, kind: 'access', summary: 'npm publish needs the token', needs: 'the founder publishes', severity: 'S2', hardLine: 'keys' });
  const b2 = s.put('system', 'blocker.raised', { taskId: t.id, kind: 'dependency', summary: 'waiting on tides', needs: 'link list', routedTo: 'wendell-ashby', source: 'drill' });
  assert.equal(b.routedTo, 'founder');
  let snap = s.snap();
  assert.equal(snap.byId.tasks.get(t.id).status, 'blocked');
  assert.equal(snap.byDepartment.charts.openBlockers, 2);
  assert.equal(snap.byDepartment.charts.health, 'amber');
  refuses(() => s.put('thea-marsh', 'blocker.resolved', { id: b.id, resolution: 'x' }), /with Maya Okafor \(@founder\)/);
  refuses(() => s.put('founder', 'blocker.escalated', { id: b.id }), /already with the founder/);
  assert.equal(ceoItems(s.snap()).blockers[0].id, b.id);
  s.put('founder', 'blocker.resolved', { id: b.id, resolution: 'published' });
  assert.equal(s.snap().byId.tasks.get(t.id).status, 'blocked', 'still held by the second item');
  s.put('wendell-ashby', 'blocker.resolved', { id: b2.id, resolution: 'link list attached' });
  snap = s.snap();
  assert.equal(snap.byId.tasks.get(t.id).status, 'in_progress');
  assert.equal(snap.byId.blockers.get(b.id).status, 'resolved');
  refuses(() => s.put('founder', 'blocker.escalated', { id: b.id }), /already resolved/);
  refuses(() => s.put('tobias-keane', 'blocker.raised', { kind: 'resource', summary: 's', needs: 'n' }), /yours to clear/);
  assert.equal(s.put('tobias-keane', 'blocker.raised', { summary: 'upgrade', needs: 'n', hardLine: 'authority' }).routedTo, 'founder');
});

test('CEO items contain only the founder-routed things', () => {
  const s = fresh();
  const DQ = { title: 'Pick', context: 'c', options: ['a', 'b'] };
  const low = s.put('thea-marsh', 'decision.requested', DQ);
  const mid = s.put('wendell-ashby', 'decision.requested', DQ);
  const top = s.put('corinne-vale', 'decision.requested', { ...DQ, hardLine: 'payments' });
  const sys = s.put('system', 'decision.requested', { ...DQ, routedTo: 'founder', source: 'inventory/x.md' });
  const cnb = s.put('nell-arden', 'blocker.raised', { kind: 'other', summary: 's', needs: 'n', hardLine: 'authority' });
  const t1 = s.put('corinne-vale', 'task.created', { ...TASK, ownerId: 'thea-marsh' });
  s.put('thea-marsh', 'deliverable.submitted', { taskId: t1.id, title: 'emp', summary: 's', links: ['x'] });
  const t2 = s.put('founder', 'task.created', { ...TASK, department: 'charts', ownerId: 'corinne-vale' });
  const dx = s.put('corinne-vale', 'deliverable.submitted', { taskId: t2.id, title: 'exec', summary: 's', links: ['x'] });
  s.put('thea-marsh', 'message.posted', { channel: 'dept:charts', text: 'hi' });
  refuses(() => s.put('thea-marsh', 'message.posted', { channel: 'townhall', text: 'Health: red', kind: 'report' }), /reports to the founder come from executives/);
  s.put('corinne-vale', 'message.posted', { channel: 'townhall', kind: 'report', text: 'Charts — week 12\nHealth: amber — docs in review' });
  s.put('founder', 'goal.created', { title: 'G', outcome: 'O', level: 'company' });
  s.put('corinne-vale', 'goal.created', { title: 'D', outcome: 'O', level: 'department' });
  let c = ceoItems(s.snap());
  assert.deepEqual(c.decisions.map((q) => q.id).sort(), [top.id, sys.id].sort());
  assert.ok(!c.decisions.some((q) => [low.id, mid.id].includes(q.id)));
  assert.deepEqual(c.blockers.map((b) => b.id), [cnb.id]);
  assert.deepEqual(c.reviews.map((d) => d.id), [dx.id]);
  assert.ok([...c.decisions, ...c.blockers].every((x) => x.routedTo === 'founder'));
  assert.ok(c.reviews.every((x) => x.reviewer === 'founder'));
  assert.deepEqual(c.goals.map((g) => g.level), ['company']);
  assert.equal(c.reports.length, 1);
  assert.equal(c.pulse.find((p) => p.department === 'charts').statedHealth, 'amber');
  s.put('founder', 'deliverable.reviewed', { id: dx.id, verdict: 'approved' });
  c = s.snap().ceo;
  assert.deepEqual(c.reviews, []);
  assert.equal(c.recentlyApproved[0].id, dx.id);
  const text = ceoBrief(s.snap());
  assert.match(text, /Founder brief/);
  assert.match(text, new RegExp(top.id));
  assert.doesNotMatch(text, new RegExp(low.id));
  assert.match(deptBrief(s.snap(), 'charts'), /Charts brief[\s\S]*Corinne Vale/);
});

test('presence: working (live run) > blocked > in review > last state > idle; other rules', () => {
  const s = fresh();
  const t = s.put('corinne-vale', 'task.created', { ...TASK, ownerId: 'thea-marsh' });
  assert.equal(s.snap().presence['thea-marsh'].state, 'idle');
  s.put('thea-marsh', 'agent.state', { agentId: 'thea-marsh', state: 'working', taskId: t.id });
  assert.equal(s.snap().presence['thea-marsh'].state, 'working');
  s.put('founder', 'task.status', { id: t.id, status: 'cancelled', note: 'not needed' });
  assert.deepEqual([s.snap().presence['thea-marsh'].state, s.snap().presence['thea-marsh'].note], ['idle', `finished ${t.id}`], 'working on a closed task reads idle');
  s.put('founder', 'task.status', { id: t.id, status: 'todo', note: 'needed after all' });
  s.put('thea-marsh', 'agent.state', { agentId: 'thea-marsh', state: 'off', note: 'done for today' });
  assert.equal(s.snap().presence['thea-marsh'].state, 'off');
  refuses(() => s.put('callum-reyes', 'agent.state', { agentId: 'thea-marsh', state: 'idle' }), /own state/);
  refuses(() => s.put('thea-marsh', 'agent.state', { agentId: 'thea-marsh', state: 'asleep' }), /state must be one of/);
  s.put('system', 'run.started', { id: 'R-LIVE01', agentId: 'thea-marsh', taskId: t.id, sessionId: 's1', pid: process.pid });
  let snap = s.snap();
  assert.equal(snap.presence['thea-marsh'].state, 'working');
  assert.equal(snap.runs[0].live, true);
  s.put('system', 'run.finished', { id: 'R-LIVE01', exitCode: 0, costUsd: 0.5 });
  refuses(() => s.put('system', 'run.finished', { id: 'R-LIVE01', exitCode: 0 }), /already finished/);
  s.put('system', 'run.started', { id: 'R-DEAD01', agentId: 'callum-reyes', sessionId: 's2', pid: 2 ** 22 + 12345 });
  snap = s.snap();
  assert.equal(snap.presence['thea-marsh'].state, 'off');
  assert.equal(snap.byId.runs.get('R-DEAD01').status, 'lost');
  assert.equal(snap.presence['callum-reyes'].state, 'idle');
  refuses(() => s.put('thea-marsh', 'run.started', { agentId: 'thea-marsh', sessionId: 's', pid: 1 }), /switchyard runtime/i);
  refuses(() => s.put('thea-marsh', 'run.requested', { agentId: 'thea-marsh' }), /runs are requested by/);
  s.put('wendell-ashby', 'run.requested', { agentId: 'thea-marsh', taskId: t.id });
  refuses(() => s.put('wendell-ashby', 'run.requested', { agentId: 'rowan-pike' }), /runs are requested by/);
  s.put('corinne-vale', 'run.requested', { agentId: 'rowan-pike' });
  refuses(() => s.put('thea-marsh', 'message.posted', { channel: 'nowhere', text: 'x' }), /unknown channel/);
  refuses(() => s.put('thea-marsh', 'message.posted', { channel: 'dept:nope', text: 'x' }), /unknown department/);
  refuses(() => s.put('thea-marsh', 'message.posted', { channel: 'hub', text: 'x', kind: 'directive' }), /only the founder/);
  refuses(() => s.put('founder', 'task.created', { ...TASK, department: 'charts', id: t.id }), /already exists/);
});

test('a retired event type in an existing log: the company still loads, the line is kept, and nothing new of that type is written', () => {
  const s = fresh();
  const t = s.put('founder', 'task.created', { ...TASK, department: 'charts' });
  // A line an earlier build wrote, of a type this build has no rule for.
  appendFileSync(join(s.stateDir, 'events.jsonl'), `${JSON.stringify({ id: 'E-old001', ts: new Date().toISOString(), actor: 'founder', type: 'legacy.updated', data: { kind: 'note', key: 'k', fields: { a: 1 } } })}\n`);
  const after = s.put('founder', 'task.status', { id: t.id, status: 'cancelled', note: 'not needed' });
  const snap = s.snap();
  assert.equal(snap.corruptLines, 0);
  assert.equal(snap.events.filter((e) => e.type === 'legacy.updated').length, 1, 'the old line stays in the record');
  assert.deepEqual(Object.keys(snap).filter((k) => /legacy/.test(k)), [], 'and folds into nothing');
  assert.equal(snap.byId.tasks.get(t.id).status, after.status, 'events around it fold as usual');
  assert.ok(snap.byDepartment.charts && snap.ceoItems() && snap.inbox('thea-marsh') && ceoBrief(snap));
  assert.throws(() => s.put('founder', 'legacy.updated', { kind: 'note', key: 'k', fields: { a: 1 } }), /unknown event type "legacy.updated"/);
});
