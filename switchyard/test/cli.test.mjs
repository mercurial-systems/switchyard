import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { scratch } from './helpers.mjs';
import { load } from '../core/store.mjs';

const s = scratch();
// The supervised ladder (reportsTo, one level at a time); autonomous routing is covered in core and queue tests.
s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' });
after(() => s.cleanup());
const BIN = s.bin;

// Run bin/switchyard as an agent (or as the founder when agent is null). Returns stdout; throws with stderr on failure.
function switchyard(agent, ...args) {
  const env = { ...process.env, SWITCHYARD_HOME: s.home, SWITCHYARD_STATE_DIR: s.stateDir };
  delete env.SWITCHYARD_AGENT_ID;
  if (agent) env.SWITCHYARD_AGENT_ID = agent;
  const r = spawnSync(BIN, args, { env, encoding: 'utf8' });
  if (r.status !== 0) { const e = new Error(r.stderr || r.stdout); e.status = r.status; throw e; }
  return r.stdout;
}
const json = (agent, ...args) => JSON.parse(switchyard(agent, ...args, '--json'));
const fails = (re, agent, ...args) => assert.throws(() => switchyard(agent, ...args), (e) => e.status === 1 && re.test(e.message), `expected failure ${re}`);

test('cli: help, whoami, team, actor rules', () => {
  assert.match(switchyard(null, 'help'), /switchyard task create/);
  assert.match(switchyard(null), /switchyard decision request/);
  assert.match(switchyard(null, 'whoami'), /Maya Okafor \(@founder\) — Founder/);
  const me = json('thea-marsh', 'whoami');
  assert.equal(me.reportsTo, 'wendell-ashby');
  assert.equal(me.department, 'charts');
  assert.match(switchyard('wendell-ashby', 'whoami'), /Direct reports \(2\)/);
  fails(/--as is refused: you are @thea-marsh/, 'thea-marsh', 'whoami', '--as', 'founder');
  assert.match(switchyard(null, 'whoami', '--as', 'corinne-vale'), /Corinne Vale/);
  fails(/unknown actor "mallory"/, 'mallory', 'whoami');
  fails(/unknown actor "system"/, 'system', 'whoami');
  fails(/unknown command "frobnicate"/, null, 'frobnicate');
  fails(/Unknown option '--bogus'/, null, 'task', 'list', '--bogus');
  assert.match(switchyard('thea-marsh', 'team'), /Corinne Vale \(@corinne-vale\)[\s\S]*Wendell Ashby[\s\S]*Thea Marsh/);
  assert.match(switchyard(null, 'team'), /6 departments[\s\S]*Company[\s\S]*Product[\s\S]*Outreach/);
  assert.match(switchyard(null, 'team', 'harbor'), /Maya Okafor \(@founder\)[\s\S]*Tobias Keane/);
});

test('cli: goal -> department objective -> task -> assignment -> deliverable -> review, visible to the founder', () => {
  const g = json(null, 'goal', 'create', '--title', 'Docs for every product', '--outcome', 'Verified docs', '--criteria', 'six sites verified');
  assert.equal(g.data.level, 'company');
  fails(/only the founder sets company goals/, 'corinne-vale', 'goal', 'create', '--title', 'x', '--outcome', 'y', '--level', 'company');
  const obj = json('corinne-vale', 'goal', 'create', '--title', 'Own the Charts docs', '--outcome', 'Charts docs verified', '--parent', g.data.id.toLowerCase());
  assert.equal(obj.data.level, 'department');
  assert.deepEqual(obj.data.departments, ['charts']);
  fails(/done criterion/, 'corinne-vale', 'task', 'create', '--title', 'x', '--outcome', 'y');
  const t = json('corinne-vale', 'task', 'create', '--title', 'Review Charts docs', '--outcome', 'Pages checked', '--done', 'pages re-checked', '--done', 'items closed', '--goal', obj.data.id, '--priority', 'p1');
  assert.equal(t.status, 'todo');
  assert.equal(t.ownerId, null);
  fails(/may not assign/, 'thea-marsh', 'task', 'assign', t.id, 'thea-marsh');
  assert.match(switchyard('wendell-ashby', 'task', 'assign', t.id, '@thea-marsh'), /assigned to Thea Marsh/);
  assert.match(switchyard('thea-marsh', 'inbox'), new RegExp(`: 1 task ·[\\s\\S]*\\ntask ${t.id} todo P1`));
  assert.match(switchyard('thea-marsh', 'inbox', '--all'), new RegExp(`My tasks \\(1\\)[\\s\\S]*${t.id}`));
  switchyard('thea-marsh', 'state', 'working', '--task', t.id, '--note', 'reading pages');
  assert.match(switchyard('thea-marsh', 'team'), new RegExp(`Thea Marsh .*\\[working ${t.id}\\]`));
  switchyard('thea-marsh', 'task', 'status', t.id, 'in_progress');
  assert.match(switchyard('thea-marsh', 'say', t.id, 'half done, @wendell-ashby please look at page 3'), /Posted M-/);
  assert.match(switchyard('wendell-ashby', 'inbox'), /1 unread mention[\s\S]*\nmention M-\S+ .* @thea-marsh task:T-\S+ — half done, @wendell-ashby please look at page 3/);
  fails(/links its concrete output/, 'thea-marsh', 'deliver', t.id, '--title', 'v1', '--summary', 's');
  const d1 = json('thea-marsh', 'deliver', t.id, '--title', 'Charts docs v1', '--summary', 'checked 12 pages', '--link', 'departments/charts/workspace/charts-review.md', '--check', 'SITE=charts npm test: not run (no access)');
  assert.equal(d1.reviewer, 'wendell-ashby');
  fails(/deliverable is approved/, 'thea-marsh', 'task', 'status', t.id, 'done');
  fails(/only the reviewer/, 'corinne-vale', 'review', d1.id, 'approve');
  assert.match(switchyard('wendell-ashby', 'review', d1.id, 'changes', '--note', 'cite the source lines'), /changes requested; .* is now in_progress/);
  const d2 = json('thea-marsh', 'deliver', t.id, '--title', 'Charts docs v2', '--summary', 'with sources', '--link', 'departments/charts/workspace/charts-review.md');
  assert.match(switchyard('wendell-ashby', 'review', d2.id, 'approve', '--note', 'good'), /approved; .* is now done/);
  const show = switchyard('thea-marsh', 'task', 'show', t.id);
  for (const want of ['Status done', 'pages re-checked', 'items closed', 'Charts docs v1', 'cite the source lines', 'half done', 'History:']) assert.ok(show.includes(want), `task show has ${want}`);
  // the manager reports up; the executive delivers to the founder
  const e = json(null, 'task', 'create', '--dept', 'charts', '--title', 'Charts docs sign-off', '--outcome', 'Signed off', '--done', 'signed', '--owner', 'corinne-vale');
  const dx = json('corinne-vale', 'deliver', e.id, '--title', 'Sign-off', '--summary', 'Charts docs verified', '--link', 'departments/charts/workspace/charts-review.md');
  assert.equal(dx.reviewer, 'founder');
  switchyard('corinne-vale', 'say', 'townhall', 'Charts — week 12\nHealth: green — docs verified\nNeeds from the founder: review ' + dx.id, '--report');
  fails(/reports to the founder come from executives/, 'thea-marsh', 'say', 'townhall', 'Health: red', '--report');
  const brief = switchyard(null, 'brief');
  assert.match(brief, new RegExp(`Reviews awaiting you\\n  ${dx.id}`));
  assert.match(brief, /Charts\s+green\s+report 20\d\d-\d\d-\d\d: Charts — week 12/);
  assert.match(brief, /Docs for every product \[active\] — 1 objectives; tasks 1\/1 done/);
  assert.match(switchyard(null, 'review', dx.id, 'approve'), /approved/);
  assert.match(switchyard('wendell-ashby', 'brief'), /Charts brief/);
  assert.match(switchyard(null, 'brief', 'charts'), /Charts brief/);
  assert.match(switchyard(null, 'goal', 'show', g.data.id), /Own the Charts docs[\s\S]*Review Charts docs/);
  assert.match(switchyard(null, 'goal', 'list'), /company\s+active/);
});

test('cli: two-department task with handoff; blocker and decision routed up to the founder; restart keeps state', () => {
  fails(/--with charts/, 'thea-marsh', 'task', 'create', '--dept', 'tides', '--title', 'x', '--outcome', 'y', '--done', 'z');
  const t = json('thea-marsh', 'task', 'create', '--dept', 'tides', '--with', 'charts', '--title', 'Tides guide links to Charts', '--outcome', 'Links correct', '--done', 'links checked');
  assert.equal(t.department, 'tides');
  assert.equal(t.ownerId, null);
  assert.deepEqual(json('sunniva-quill', 'inbox').queue.map((x) => x.id), [t.id]);
  assert.match(switchyard('sunniva-quill', 'inbox'), new RegExp(`1 in my queue[\\s\\S]*\\nqueue ${t.id} P2 unassigned: Tides guide links`));
  assert.match(switchyard('sunniva-quill', 'inbox', '--all'), /Unassigned in my queue/);
  switchyard('sunniva-quill', 'task', 'assign', t.id, 'marisol-trent');
  switchyard('marisol-trent', 'say', t.id, 'Tides side done; Charts owns the target pages');
  fails(/handoff note/, 'marisol-trent', 'task', 'handoff', t.id, '--to', 'charts');
  assert.match(switchyard('marisol-trent', 'task', 'handoff', t.id, '--to', 'charts', '--note', 'Charts owns the pages'), /handed off to Charts, unassigned in Corinne Vale/);
  assert.match(switchyard('corinne-vale', 'task', 'show', t.id), /Handoffs:\n.*tides -> charts: Charts owns the pages/);
  assert.match(switchyard('corinne-vale', 'task', 'list', '--dept', 'charts'), new RegExp(t.id));

  // No blockers: only the four review categories go to the founder; anything else is the agent's to clear.
  fails(/yours to clear/, 'thea-marsh', 'block', '--kind', 'access', '--summary', 'npm test needs write access', '--needs', 'write:product-docs');
  const b = json('thea-marsh', 'review', 'request', '--review', 'keys', '--summary', 'npm test needs the deploy key', '--needs', 'the founder runs the keyed step', '--severity', 's2');
  assert.equal(b.routedTo, 'founder'); assert.equal(b.hardLine, 'keys');
  fails(/already with the founder/, null, 'escalate', b.id);
  assert.match(switchyard(null, 'inbox'), new RegExp(`\\nin review ${b.id} \\[Private keys\\] from @thea-marsh — npm test needs the deploy key`));
  assert.match(switchyard(null, 'inbox', '--all'), new RegExp(`Review items routed to me[^\\n]*\\(1\\)\\n  ${b.id}`));
  assert.match(switchyard(null, 'approve', b.id, '--note', 'ran the keyed step'), /Approved/);

  const q = json('rowan-pike', 'decision', 'request', '--title', 'Build the Routing Engine?', '--context', 'No Routing code exists.', '--option', 'Build', '--option', 'Defer', '--recommend', 'Build', '--if-no-decision', 'Routing stays an idea');
  assert.equal(q.routedTo, 'odette-finch');
  switchyard('odette-finch', 'escalate', q.id);
  fails(/yours to decide/, 'corinne-vale', 'escalate', q.id);
  assert.match(switchyard('corinne-vale', 'decide', q.id, '--choice', 'Build', '--why', 'Charts needs Routing'), /Decided/);
  assert.equal(json('corinne-vale', 'inbox').decisions.length, 0);
  // An agent who reports to the founder decides its own non-review calls; a review category still reaches the founder.
  fails(/yours to decide/, 'tobias-keane', 'decision', 'request', '--title', 'Re-pin CCC', '--context', 'stale ids', '--option', 'yes', '--option', 'no');
  const cq = json('tobias-keane', 'decision', 'request', '--title', 'Upgrade the CCC program', '--context', 'new build', '--option', 'yes', '--option', 'no', '--review', 'authority');
  assert.equal(cq.routedTo, 'founder');

  assert.match(switchyard('corinne-vale', 'run', 'request', 'rowan-pike'), /Queued run R-/);
  fails(/runs are requested by/, 'thea-marsh', 'run', 'request', 'thea-marsh');
  assert.match(switchyard(null, 'log', '3'), /decision\.requested[\s\S]*run\.requested/);

  // "restart": a fresh load from disk has the same state the CLI wrote
  const snap = load(s.opts);
  assert.equal(snap.corruptLines, 0);
  assert.equal(snap.byId.tasks.get(t.id).department, 'charts');
  assert.equal(snap.byId.blockers.get(b.id).status, 'resolved');
  assert.equal(snap.byId.decisions.get(q.id).choice, 'Build');
  assert.ok(snap.events.length > 20);
});

test('cli: compact task show pages the thread and sends long texts by reference; --since, --thread-page, --full', () => {
  const t = s.put('founder', 'task.created', { title: 'Fix the funding page', outcome: 'Funding page matches the program', doneCriteria: ['page fixed'], department: 'charts', ownerId: 'thea-marsh' });
  const long = 'The funding cap in the program is 0.05%/h; the page says 0.1%/h. '.repeat(20) + 'END-OF-LONG-NOTE';
  const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  let cut;
  for (let i = 1; i <= 12; i++) {
    if (i === 11) { nap(); cut = new Date().toISOString(); nap(); }
    s.put('thea-marsh', 'message.posted', { channel: `task:${t.id}`, text: i === 12 ? long : `note ${i}`, refs: {}, kind: 'message' });
  }
  const show = switchyard('thea-marsh', 'task', 'show', t.id);
  assert.match(show, /Thread \(latest 8 of 12, oldest first\):/);
  assert.ok(!show.includes('note 4\n') && show.includes('note 5') && show.includes('note 11'), 'only the latest 8 messages');
  assert.match(show, new RegExp(`4 older messages: switchyard task show ${t.id} --thread-page 2`));
  assert.ok(!show.includes('END-OF-LONG-NOTE'), 'the long message is cut');
  const ref = /\[full text: switchyard handoff read (H-[0-9a-f]{10})\]/.exec(show)?.[1];
  assert.ok(ref, 'the long message carries a handoff reference');
  assert.ok(!show.includes('History:\n'), 'no full history by default');
  const full = switchyard('thea-marsh', 'task', 'show', t.id, '--full');
  assert.ok(full.includes('END-OF-LONG-NOTE') && full.includes('note 1\n') && full.includes('History:\n'), '--full is the whole record');
  assert.ok(full.length > show.length * 1.5, 'compact is smaller');
  const handoff = switchyard('thea-marsh', 'handoff', 'read', ref);
  assert.ok(handoff.includes(long), 'handoff read returns the whole text');
  assert.match(handoff, new RegExp(`^\\[${ref} — page 1/1\\]`));
  assert.match(handoff, /\[End\.\]\n$/);
  fails(/not a handoff reference/, 'thea-marsh', 'handoff', 'read', '../../etc/passwd');
  fails(/no handoff H-0000000000/, 'thea-marsh', 'handoff', 'read', 'H-0000000000');
  const p2 = switchyard('thea-marsh', 'task', 'show', t.id, '--thread-page', '2');
  assert.match(p2, /Thread page 2 \(4 of 12 messages/);
  assert.ok(p2.includes('note 1') && p2.includes('note 4') && !p2.includes('note 5'), 'page 2 = the 4 oldest');
  assert.match(p2, /No older messages\./);
  const since = switchyard('thea-marsh', 'task', 'show', t.id, '--since', cut);
  assert.match(since, /Since /);
  assert.ok(!since.includes('note 10') && since.includes('note 11'), '--since keeps only later messages');
  fails(/--since takes a time/, 'thea-marsh', 'task', 'show', t.id, '--since', 'yesterday-ish');
});

test('cli: compact inbox is capped at 20 one-line items, most urgent first; --all has everything', () => {
  for (let i = 1; i <= 24; i++) s.put('thea-marsh', 'message.posted', { channel: 'dept:charts', text: `@rowan-pike ping ${i} ` + 'x'.repeat(i === 24 ? 600 : 10), refs: {}, kind: 'message' });
  s.put('thea-marsh', 'blocker.raised', { kind: 'access', summary: 'need the charts signing key', needs: 'the founder signs', severity: 'S1', hardLine: 'keys' });
  const founder = switchyard(null, 'inbox').split('\n');
  assert.match(founder[1], /^in review B-\S+ \[Private keys\] from @thea-marsh/, 'an S1 review item comes first');
  const out = switchyard('rowan-pike', 'inbox');
  const rows = out.split('\n').filter((l) => /^(task|queue|review|decision|in review|mention) /.test(l));
  assert.equal(rows.length, 20);
  assert.ok(rows.every((l) => l.length <= 160), 'each line is at most 160 chars');
  assert.match(rows[0], /ping 24 x+… \[switchyard handoff read H-[0-9a-f]{10}\]$/, 'newest first; a long body by reference');
  assert.match(out, /\n\d+ more: switchyard inbox --all/);
  const all = switchyard('rowan-pike', 'inbox', '--all');
  assert.match(all, /Unread mentions \(24\)/);
  assert.ok(all.includes('ping 1 '), '--all lists everything');
});

test('cli: prior lists earlier finished work with its deliverables', () => {
  const a = s.put('founder', 'task.created', { title: 'Margin calculator docs page', outcome: 'Page written', doneCriteria: ['page live'], department: 'charts', ownerId: 'corinne-vale' });
  const d = s.put('corinne-vale', 'deliverable.submitted', { taskId: a.id, title: 'Margin calculator page', summary: 'written', links: [{ label: 'margin.md', target: 'departments/charts/workspace/margin.md' }], checks: [] });
  s.put('founder', 'deliverable.reviewed', { id: d.id, verdict: 'approved', note: 'good' });
  const b = s.put('founder', 'task.created', { title: 'Margin calculator docs page examples', outcome: 'Examples added', doneCriteria: ['examples'], department: 'charts', ownerId: 'corinne-vale' });
  const prior = switchyard('corinne-vale', 'prior', b.id);
  assert.match(prior, new RegExp(`${a.id} \\[done[^\\]]*\\] Margin calculator docs page\\n  ${d.id} "Margin calculator page" departments/charts/workspace/margin.md`));
  assert.match(switchyard('corinne-vale', 'prior', '--query', 'margin calculator', '--dept', 'charts'), new RegExp(a.id));
  assert.match(switchyard('corinne-vale', 'prior', '--query', 'zzqx unrelated words'), /No earlier related work found\./);
  fails(/use: switchyard prior/, 'corinne-vale', 'prior');
  fails(/task T-NOPE00 not found/, 'corinne-vale', 'prior', 'T-NOPE00');
});

test('cli: list outputs are paged: task list, goal list, log', () => {
  const tl = switchyard(null, 'task', 'list', '--all');
  const n = load(s.opts).tasks.length;
  if (n > 40) assert.match(tl, new RegExp(`${n - 40} more: switchyard task list --all --page 2`));
  assert.match(switchyard(null, 'log', '5', '--page', '2'), /earlier events: switchyard log 5 --page 3/);
  assert.match(switchyard(null, 'log', '500'), /^\(at most 100 events a page\)/);
  fails(/--page takes a positive whole number/, null, 'goal', 'list', '--page', '0');
  // brief: an agent gets each section capped; the founder (and --all) the whole brief
  for (let i = 1; i <= 12; i++) s.put('founder', 'task.created', { title: `Queue item ${i}`, outcome: 'o', doneCriteria: ['d'], department: 'charts' });
  const capped = switchyard('wendell-ashby', 'brief');
  assert.match(capped, /Unassigned queue\n(  T-\S+ .*\n){8}  … \d+ more \(switchyard brief --all\)/);
  for (const full of [switchyard(null, 'brief', 'charts'), switchyard('wendell-ashby', 'brief', '--all')]) {
    assert.ok(!full.includes('more (switchyard brief') && full.includes('Queue item 1\n') && full.includes('Queue item 12'), 'the whole brief');
  }
});
