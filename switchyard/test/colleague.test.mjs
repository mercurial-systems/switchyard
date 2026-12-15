// Company memory (core/lessons.mjs), rounds and proposals (core/rounds.mjs) and hiring for a job (core/jobs.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { scratch, FOUNDER, SWITCHYARD } from './helpers.mjs';
import { append, load } from '../core/store.mjs';
import { lessonEvents, lessonsBlock, overlap } from '../core/lessons.mjs';
import { roundEvents, proposalEvents, proposalRequest, connectionAsk, connectionGrants, FIRST_ROUND_MS } from '../core/rounds.mjs';
import { hireForJob, jobsFor } from '../core/jobs.mjs';
import { workPrompt, roleCard } from '../core/promptBlocks.mjs';

const pick = (snap, dept, level) => snap.roster.agents.find((a) => a.department === dept && a.level === level);
function deliveredTask(s, { note }) {
  const snap = s.snap(); const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
  const t = s.put(FOUNDER, 'task.created', { title: 'Write the weekly customer update', outcome: 'An update customers read', doneCriteria: ['sent to the list'], department: 'harbor', ownerId: emp.id });
  const d = s.put(emp.id, 'deliverable.submitted', { taskId: t.id, title: 'Update draft', summary: 'draft', links: ['update.md'] });
  s.put(FOUNDER, 'deliverable.reviewed', { id: d.id, verdict: 'changes_requested', note });
  return { t, d, emp };
}
const pump = (s) => { for (const ev of lessonEvents(s.snap())) append(ev, s.opts); return s.snap(); };

test('a correction becomes a department lesson, linked to the review it came from', () => {
  const s = scratch();
  try {
    const { t, d } = deliveredTask(s, { note: 'Please put the customer name in the subject line of every update email.' });
    const snap = pump(s);
    assert.equal(snap.lessons.length, 1);
    const l = snap.lessons[0];
    assert.equal(l.scope, 'department'); assert.equal(l.department, 'harbor'); assert.equal(l.how, 'correction'); assert.equal(l.needsRewrite, true);
    assert.match(l.text, /^Put the customer name/);
    assert.equal(l.sources[0].deliverableId, d.id); assert.equal(l.sources[0].taskId, t.id);
    assert.equal(lessonEvents(snap).length, 0, 'the same review is never learned twice');
  } finally { s.cleanup(); }
});

test('a correction the company already knew counts as a repeat, not a duplicate', () => {
  const s = scratch();
  try {
    deliveredTask(s, { note: 'Put the customer name in the subject line of every update email.' });
    pump(s);
    deliveredTask(s, { note: 'The customer name goes in the subject line of the update email.' });
    const snap = pump(s);
    assert.equal(snap.lessons.filter((l) => l.status === 'active').length, 1);
    assert.equal(snap.lessons[0].repeats, 1); assert.equal(snap.lessons[0].sources.length, 2);
  } finally { s.cleanup(); }
});

test('near-identical lessons merge into the older one', () => {
  const s = scratch();
  try {
    const a = s.put(FOUNDER, 'lesson.recorded', { text: 'Always attach the invoice PDF when you chase a payment.', scope: 'company' });
    const b = s.put(FOUNDER, 'lesson.recorded', { text: 'Attach the invoice PDF whenever you chase a payment.', scope: 'company' });
    const snap = pump(s);
    assert.equal(snap.lessons.find((l) => l.id === b.id).status, 'retired');
    assert.equal(snap.lessons.find((l) => l.id === b.id).mergedInto, a.id);
    assert.equal(snap.lessons.find((l) => l.id === a.id).repeats, 1);
    assert.ok(overlap('attach the invoice', 'invoice attach') > 0.9);
  } finally { s.cleanup(); }
});

test('an agent sees its own, its department\'s and the company\'s lessons, never another agent\'s own', () => {
  const s = scratch();
  try {
    const snap0 = s.snap(); const emp = pick(snap0, 'harbor', 'employee') ?? pick(snap0, 'harbor', 'manager');
    const other = snap0.roster.agents.find((a) => a.department !== 'harbor');
    s.put(FOUNDER, 'lesson.recorded', { text: 'Reply to customers within one business day.', scope: 'department', department: 'harbor' });
    s.put(FOUNDER, 'lesson.recorded', { text: 'Never promise a delivery date without asking operations.', scope: 'company' });
    s.put(FOUNDER, 'lesson.recorded', { text: 'Write shorter status updates, three lines at most.', scope: 'agent', agentId: other.id });
    s.put(FOUNDER, 'lesson.recorded', { text: 'The founder wants decisions as a yes or no question with a recommendation.', scope: 'person' });
    const block = lessonsBlock(s.snap(), emp, null);
    assert.match(block, /one business day/); assert.match(block, /delivery date/); assert.match(block, /yes or no question/);
    assert.doesNotMatch(block, /shorter status updates/);
    const t = s.put(FOUNDER, 'task.created', { title: 'Answer the open tickets', outcome: 'inbox at zero', doneCriteria: ['every ticket answered'], department: 'harbor', ownerId: emp.id });
    const text = workPrompt({ home: s.home, agent: emp, task: s.snap().byId.tasks.get(t.id), snap: s.snap() });
    assert.match(text, /\[Lessons\]/); assert.match(text, /switchyard lesson add/);
  } finally { s.cleanup(); }
});

test('only someone a lesson applies to (or the founder) may rewrite or retire it', () => {
  const s = scratch();
  try {
    const snap = s.snap(); const l = s.put(FOUNDER, 'lesson.recorded', { text: 'Reply to customers within one business day.', scope: 'department', department: 'harbor' });
    const outsider = snap.roster.agents.find((a) => a.department !== 'harbor' && a.level === 'employee');
    assert.throws(() => s.put(outsider.id, 'lesson.retired', { id: l.id }), /only the founder/);
    const insider = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
    s.put(insider.id, 'lesson.rewritten', { id: l.id, text: 'Answer every customer within one business day, even if only to say when.' });
    assert.match(s.snap().lessons[0].text, /even if only/);
  } finally { s.cleanup(); }
});

test('the CLI saves, lists and retires lessons', () => {
  const s = scratch();
  try {
    const run = (...args) => execFileSync(process.execPath, [join(SWITCHYARD, 'cli', 'switchyard.mjs'), ...args], { env: { ...process.env, SWITCHYARD_HOME: s.home, SWITCHYARD_STATE_DIR: s.stateDir, SWITCHYARD_AGENT_ID: '' }, encoding: 'utf8' });
    assert.match(run('lesson', 'add', 'Check the tide tables before quoting a launch time.', '--scope', 'company'), /Saved L-/);
    const id = s.snap().lessons[0].id;
    assert.match(run('lesson', 'list'), /tide tables/);
    assert.match(run('lesson', 'retire', id, '--note', 'wrong'), /Retired/);
    assert.match(run('lesson', 'list'), /No lessons yet/);
  } finally { s.cleanup(); }
});

test('a proposal said yes to becomes the proposer\'s task; "Not now" makes nothing', () => {
  const s = scratch();
  try {
    const snap = s.snap(); const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
    const yes = s.put(emp.id, 'decision.requested', proposalRequest(snap, emp.id, { title: 'Call the three accounts that went quiet', why: 'Three accounts stopped logging in this week. They renew next month.', done: ['each account called and notes saved'] }));
    const no = s.put(emp.id, 'decision.requested', proposalRequest(snap, emp.id, { title: 'Redesign the help page', why: 'It looks old.' }));
    const q = s.snap().byId.decisions.get(yes.id);
    assert.equal(q.source, 'proposal'); assert.deepEqual(q.options, ['Do it', 'Not now']);
    s.put(FOUNDER, 'decision.made', { id: yes.id, choice: 'Do it' });
    s.put(FOUNDER, 'decision.made', { id: no.id, choice: 'Not now' });
    const evs = proposalEvents(s.snap());
    assert.equal(evs.length, 1);
    for (const ev of evs) append(ev, s.opts);
    const t = s.snap().tasks.find((x) => x.fromProposal === yes.id);
    assert.equal(t.ownerId, emp.id); assert.equal(t.department, 'harbor');
    assert.equal(proposalEvents(s.snap()).length, 0, 'one task per proposal');
  } finally { s.cleanup(); }
});

test('rounds: due runs are requested by the Switchyard, never while stopped or while one is open', () => {
  const s = scratch();
  try {
    const snap = s.snap(); const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
    s.put(FOUNDER, 'round.set', { agentId: emp.id, every: 'day', watches: ['support inbox'] });
    const set = Date.parse(s.snap().rounds[emp.id].setAt);
    assert.equal(roundEvents(s.snap(), set + FIRST_ROUND_MS + 1).length, 0, 'nothing while the STOP is on');
    s.go();
    assert.equal(roundEvents(s.snap(), set + 1000).length, 0, 'the first round waits a little');
    const due = roundEvents(s.snap(), set + FIRST_ROUND_MS + 1);
    assert.equal(due.length, 1); assert.equal(due[0].data.kind, 'round');
    append(due[0], s.opts);
    assert.equal(roundEvents(s.snap(), set + 3 * 86_400_000).length, 0, 'one open round at a time');
    const r = s.snap().runs.at(-1); assert.equal(r.kind, 'round');
    const text = workPrompt({ home: s.home, agent: emp, task: null, snap: s.snap(), round: s.snap().rounds[emp.id] });
    assert.match(text, /Switchyard round/); assert.match(text, /support inbox/); assert.match(text, /switchyard propose/);
  } finally { s.cleanup(); }
});

test('a refused connection asks the founder once; Allow opens it to the department', () => {
  const s = scratch();
  try {
    const snap = s.snap(); const emp = pick(snap, 'harbor', 'employee') ?? pick(snap, 'harbor', 'manager');
    const data = connectionAsk(snap, { agentId: emp.id, connection: 'linear', name: 'Linear', tool: 'list_issues', changes: false });
    const q = s.put('system', 'decision.requested', data);
    assert.equal(connectionAsk(s.snap(), { agentId: emp.id, connection: 'linear', name: 'Linear', changes: false }), null, 'asked once');
    const items = { linear: { id: 'linear', departments: ['charts'], changes: false } };
    assert.deepEqual(connectionGrants(s.snap(), items), []);
    s.put(FOUNDER, 'decision.made', { id: q.id, choice: 'Allow' });
    assert.deepEqual(connectionGrants(s.snap(), items).map((g) => [g.connection, g.department, g.changes]), [['linear', 'harbor', false]]);
    items.linear.departments.push('harbor');
    assert.deepEqual(connectionGrants(s.snap(), items), [], 'applied once');
  } finally { s.cleanup(); }
});

test('hiring for a job writes the mission and goals, records the goals, an onboarding task and rounds', () => {
  const s = scratch();
  try {
    const roster = s.snap().roster;
    const jobs = jobsFor(roster);
    assert.equal(jobs.length, 10);
    assert.equal(jobs.find((j) => j.id === 'customer-success').department, 'harbor');
    const r = hireForJob(s.home, { job: 'customer-success', department: 'harbor' }, { by: FOUNDER, append: (type, data) => append({ actor: FOUNDER, type, data }, s.opts) });
    const snap = s.snap();
    const a = snap.roster.agents.find((x) => x.id === r.agent.id);
    assert.equal(a.title, 'Customer Success Lead');
    const role = readFileSync(join(s.home, a.dir, 'ROLE.md'), 'utf8');
    assert.match(role, /## Mission\n\nKeep every customer answered/); assert.match(role, /## First month goals/);
    assert.equal(snap.goals.filter((g) => g.ownerId === a.id).length, 4);
    assert.equal(snap.byId.tasks.get(r.task).ownerId, a.id);
    assert.equal(snap.rounds[a.id].every, 'day');
    const card = roleCard({ home: s.home, agent: a, roster: snap.roster });
    assert.match(card, /Mission: Keep every customer answered/); assert.match(card, /First-month goals: Learn the product/);
  } finally { s.cleanup(); }
});
