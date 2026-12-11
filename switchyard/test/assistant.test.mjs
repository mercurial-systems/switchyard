// The work plan (core/plan.mjs), task.planned, and the Founder's Office assistant's pure parts (core/assistant.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scratch } from './helpers.mjs';
import { planWork, planText, findCycles } from '../core/plan.mjs';
import * as A from '../core/assistant.mjs';

const mk = (t, title, owner, extra = {}) => t.put('founder', 'task.created', { title, outcome: 'o', doneCriteria: ['c'], department: 'charts', ownerId: owner, ...extra }).id;

test('plan: dependencies order the work, unlockers go first, limits shape the rounds', () => {
  const t = scratch();
  try {
    const a = mk(t, 'A base', 'thea-marsh', { priority: 'P2' });
    const b = mk(t, 'B needs A', 'rowan-pike', { priority: 'P0' });
    const c = mk(t, 'C needs B', 'wendell-ashby', { priority: 'P1' });
    const d = mk(t, 'D alone', 'wendell-ashby', { priority: 'P1' });
    t.put('founder', 'task.planned', { id: b, dependsOn: [a] });
    t.put('founder', 'task.planned', { id: c, dependsOn: [b], priority: 'P0' });
    const p = planWork(t.snap());
    assert.deepEqual(p.ready.map((r) => r.taskId), [a, d], 'A unlocks two tasks, so it leads; B and C wait');
    assert.equal(p.ready[0].unlocks, 2);
    assert.deepEqual(p.waiting.map((r) => r.taskId).sort(), [b, c].sort());
    assert.deepEqual(p.critical, [a, b, c]);
    // charts allows one run at a time: A, then the rest one per round, never B before A
    const order = p.steps.map((s) => s.runs.map((r) => r.taskId));
    assert.equal(order.length, 4);
    assert.ok(order.flat().indexOf(a) < order.flat().indexOf(b) && order.flat().indexOf(b) < order.flat().indexOf(c));
    assert.equal(p.steps[0].label, 'Now');
    assert.match(planText(p), /Ready now \(2\)/);
    assert.equal(t.snap().byId.tasks.get(c).priority, 'P0');
    // a loop is refused
    assert.throws(() => t.put('founder', 'task.planned', { id: a, dependsOn: [c] }), /dependency loop/);
    assert.throws(() => t.put('founder', 'task.planned', { id: a, dependsOn: [a] }), /itself/);
    assert.throws(() => t.put('founder', 'task.planned', { id: a }), /dependsOn and\/or priority/);
    // an agent outside the department can't plan it
    assert.throws(() => t.put('harriet-stone', 'task.planned', { id: a, priority: 'P1' }), /may change/);
    // no owner holds a task and is listed with candidates
    const e = mk(t, 'E unowned', null);
    const p2 = planWork(t.snap());
    assert.ok(p2.held.some((r) => r.taskId === e && r.reason === 'no owner'));
    assert.ok(p2.unowned.find((u) => u.taskId === e).candidates.length > 0);
  } finally { t.cleanup(); }
});

test('plan: findCycles finds loops and self-loops', () => {
  const deps = new Map([['a', ['b']], ['b', ['c']], ['c', ['a']], ['d', ['d']], ['e', []]]);
  const cs = findCycles([...deps.keys()], deps).map((c) => [...c].sort().join(''));
  assert.deepEqual(cs.sort(), ['abc', 'd']);
});

test('assistant: proposals parse, bad ones drop, each maps to the event the founder\'s click appends', () => {
  const reply = 'Start with A.\n```actions\n[{"type":"plan","taskId":"T-B","dependsOn":["T-A"],"why":"B reads A\'s output"},{"type":"start","taskId":"T-A"},{"type":"setting","key":"maxConcurrentRuns","value":6},{"type":"setting","key":"autonomyPaused","value":false},{"type":"plan","taskId":"T-C"},{"type":"nope"}]\n```';
  const { text, actions } = A.parseReply(reply);
  assert.equal(text, 'Start with A.');
  assert.deepEqual(actions.map((a) => a.type), ['plan', 'start', 'setting'], 'an unknown setting, an empty plan and an unknown type are dropped');
  const t = scratch();
  try {
    const a = mk(t, 'A', 'thea-marsh'); const b = mk(t, 'B', 'rowan-pike');
    const snap = t.snap();
    assert.deepEqual(A.toEvent({ type: 'plan', taskId: b, dependsOn: [a], why: 'x' }, snap), { type: 'task.planned', data: { id: b, dependsOn: [a], note: 'assistant: x' } });
    assert.deepEqual(A.toEvent({ type: 'start', taskId: a, note: 'go' }, snap), { type: 'run.requested', data: { agentId: 'thea-marsh', taskId: a, via: 'start-work', prompt: 'go' } });
    assert.deepEqual(A.toEvent({ type: 'queue', department: 'charts' }, snap), { queue: 'charts' });
    assert.deepEqual(A.toEvent({ type: 'setting', key: 'maxConcurrentRuns', value: '6' }, snap).data, { key: 'maxConcurrentRuns', value: 6 });
    // the planned event really applies, as the founder
    const ev = A.toEvent({ type: 'plan', taskId: b, dependsOn: [a] }, snap);
    t.put('founder', ev.type, ev.data);
    assert.deepEqual(t.snap().byId.tasks.get(b).dependsOn, [a]);
    // start-work is refused while STOP is on (a fresh log opens stopped), with the plain reason
    const st = A.toEvent({ type: 'start', taskId: a }, t.snap());
    assert.throws(() => t.put('founder', st.type, st.data), /Stopped/);
  } finally { t.cleanup(); }
});

test('assistant: briefing, delta, turn command (Opus 5.5, read-only, account choice)', () => {
  const t = scratch();
  try {
    mk(t, 'A', 'thea-marsh');
    const snap = t.snap();
    const b = A.briefing(snap);
    assert.match(b, /Open tasks/); assert.match(b, /Work plan/); assert.match(b, /STOP ON/);
    assert.equal(A.briefDelta(b, b), '');
    assert.match(A.briefDelta(b, b + '\n  T-NEW · P1'), /^\+ {3}T-NEW/m);
    const accounts = [{ id: 'claude', configDir: null }, { id: 'claude_two', configDir: '/c2' }];
    const first = A.buildTurn({ home: t.home, stateDir: t.stateDir, snap, message: 'hi', claudeBin: '/bin/claude', env: { SWITCHYARD_AGENT_ID: 'x', CLAUDE_CONFIG_DIR: '/old' }, accounts });
    const flag = (k) => first.args[first.args.indexOf(k) + 1];
    assert.equal(flag('--model'), 'claude-opus-5-5');
    assert.ok(first.args.includes('--session-id'));
    assert.match(flag('-p'), /Briefing \(as of now\)/);
    const perms = JSON.parse(flag('--settings')).permissions;
    assert.ok(perms.deny.includes('Edit') && perms.deny.includes('Write'));
    assert.ok(perms.allow.includes('Bash(switchyard plan)') && perms.allow.includes('Bash(switchyard task show *)') && !perms.allow.some((x) => /task plan|decide|say|run request/.test(x)), 'read commands only');
    assert.equal(first.env.SWITCHYARD_AGENT_ID, undefined, 'never acts as an agent');
    assert.equal(first.env.CLAUDE_CONFIG_DIR, undefined, 'main subscription: default folder');
    // resumed: the same account, only what changed
    const again = A.buildTurn({ home: t.home, stateDir: t.stateDir, snap, message: 'and?', session: first.session, claudeBin: '/bin/claude', env: {}, accounts });
    assert.ok(again.args.includes('--resume'));
    assert.match(again.args[again.args.indexOf('-p') + 1], /Nothing changed/);
    // switching account: a fresh session on the other subscription, with a recap
    const sw = A.buildTurn({ home: t.home, stateDir: t.stateDir, snap, message: 'and?', session: first.session, history: [{ role: 'founder', text: 'hi' }, { role: 'assistant', text: 'hello' }], claudeBin: '/bin/claude', env: {}, accounts, switchAccount: true });
    assert.equal(sw.session.accountId, 'claude_two'); assert.equal(sw.env.CLAUDE_CONFIG_DIR, '/c2');
    assert.match(sw.args[sw.args.indexOf('-p') + 1], /Our conversation so far:[\s\S]*The founder: hi[\s\S]*You: hello/);
    // the stream
    assert.deepEqual(A.readStreamLine({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'Bash', input: { command: 'switchyard plan' } }] } }), { text: 'x', activity: 'running: switchyard plan' });
    assert.equal(A.readStreamLine({ type: 'result', is_error: true, result: "You've hit your usage limit" }).limit, true);
    // chat file
    A.addChat(t.opts, { role: 'founder', text: 'hi' }); const m = A.addChat(t.opts, { role: 'assistant', text: 'yo', actions: [{ type: 'resume' }], applied: {} });
    const msgs = A.readChat(t.opts); msgs[1].applied = { 0: { ok: true } }; A.writeChat(t.opts, msgs);
    assert.equal(A.readChat(t.opts).find((x) => x.id === m.id).applied[0].ok, true);
    A.resetChat(t.opts); assert.deepEqual(A.readChat(t.opts), []);
  } finally { t.cleanup(); }
});
