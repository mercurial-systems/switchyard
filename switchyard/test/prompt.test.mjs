import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scratch } from './helpers.mjs';
import { DEPS, ON_DEMAND, changesSince, debugPrompts, lastRunOn, missionOf, roleCard, rulesCore, systemBlock, workPrompt } from '../core/promptBlocks.mjs';
import { identityBlock } from '../core/runtime.mjs';

const s = scratch(); s.go();
after(() => s.cleanup());
const roster = s.snap().roster;
const agent = (id) => s.snap().byId.agents.get(id);
const thea = agent('thea-marsh'), corinne = agent('corinne-vale');
const tok = (x) => Math.ceil(x.length / 4);
const opts = (extra) => ({ home: s.home, stateDir: s.stateDir, agent: thea, ...extra });

// A task Thea worked on once (run R-1, session sess-1), then others wrote on it.
const t = s.put('corinne-vale', 'task.created', { title: 'Fix the funding copy on the markets page', outcome: 'true copy', doneCriteria: ['matches the engine'], ownerId: 'thea-marsh' });
s.put('system', 'run.started', { id: 'R-PROMP1', agentId: 'thea-marsh', taskId: t.id, sessionId: 'sess-1', pid: null });
s.put('thea-marsh', 'message.posted', { channel: `task:${t.id}`, text: 'my own progress note' });
s.put('system', 'run.finished', { id: 'R-PROMP1', exitCode: 0, sessionId: 'sess-1' });
const m1 = s.put('founder', 'message.posted', { channel: `task:${t.id}`, text: 'Use the gnext-3 market ids, not the old ones.' });
const task = () => s.snap().byId.tasks.get(t.id);

test('system block: role card + core rules + workbench + on-demand reading, the same bytes on every call', () => {
  const a = systemBlock({ home: s.home, agent: thea, roster }), b = systemBlock({ home: s.home, agent: thea, roster });
  assert.equal(a, b, 'byte-identical across runs (prompt caching)');
  assert.equal(identityBlock({ home: s.home, agent: thea, roster }), a, 'identityBlock is a thin wrapper');
  for (const want of ['You are Thea Marsh', '@thea-marsh', 'Wendell Ashby (@wendell-ashby)', 'Company rules: the core', 'company/RULES.md', 'switchyard kb toc', 'switchyard prior', '--review']) assert.ok(a.includes(want), `system block has ${want}`);
  assert.ok(a.includes(ON_DEMAND));
  assert.doesNotMatch(a, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps');
  assert.ok(tok(a) <= 2300, `system block ~${tok(a)} tokens`);
  assert.match(a, /# Workbench[\s\S]*build server/, 'company/WORKBENCH.md (where code lives, how it is built) is in every run');
  const card = roleCard({ home: s.home, agent: corinne, roster });
  assert.match(card, /Direct reports: \d+ \([A-Z][a-z]+ [A-Z]/);
  assert.ok(tok(card) <= 190, `role card ~${tok(card)} tokens`);
  assert.match(roleCard({ home: s.home, agent: thea, roster, autonomous: true }), /Write scope: autonomous/);
});

test('mission: the Mission/Mandate section of ROLE.md, capped at 300 chars; else the roster focus', () => {
  const dir = join(s.home, 'roles', 'x'); mkdirSync(dir, { recursive: true });
  const a = { ...thea, dir: 'roles/x', focus: 'the roster focus' };
  writeFileSync(join(dir, 'ROLE.md'), '# ROLE\n\n`PA/` = path shorthand\n\n## 1. Mandate\n\nMake every **screen** tell the truth.\n\n## 2. Other\n\nNot this.\n');
  assert.equal(missionOf(s.home, a), 'Make every screen tell the truth.');
  writeFileSync(join(dir, 'ROLE.md'), `# ROLE\n\n## Mission\n\n${'word '.repeat(200)}\n`);
  const m = missionOf(s.home, a); assert.ok(m.length <= 300 && m.endsWith('…'), m);
  writeFileSync(join(dir, 'ROLE.md'), '# ROLE\n\nNo section here.\n');
  assert.equal(missionOf(s.home, a), 'the roster focus');
});

test('RULES-CORE.md: the home\'s own copy is used; a home without one gets a pointer to RULES.md', () => {
  const core = readFileSync(join(s.home, 'company', 'RULES-CORE.md'), 'utf8');
  assert.ok(core.length <= 2400, `${core.length} chars`);
  assert.match(core, /company\/RULES\.md is the full text and wins/);
  for (const l of core.split('\n').filter((x) => x.startsWith('- '))) assert.match(l, /\((intro|Authority|Review|[A-E]\.\d[\w.,\- ]*)\)$/, l);
  assert.equal(rulesCore(s.home), core.trim(), 'the home\'s own copy');
  assert.match(rulesCore(join(s.home, 'no-such-company')), /company\/RULES\.md/);
});

test('new session: compact steps, CONTEXT.md only, essential commands; resumed: only what changed', () => {
  const first = workPrompt(opts({ task: task(), snap: s.snap() }));
  for (const want of [`switchyard task show ${t.id}`, `switchyard deliver ${t.id}`, `switchyard review request --task ${t.id}`, `switchyard decision request --task ${t.id}`, 'memory/CONTEXT.md', 'memory/WORKLOG.md', 'one --link per file you wrote', 'clear every obstacle yourself']) assert.ok(first.includes(want), `first prompt has ${want}`);
  assert.doesNotMatch(first, /SOUL\.md|KNOWLEDGEBASE\.md|RESOURCES\.md/, 'no charter reading list');
  const snap = s.snap();
  assert.equal(lastRunOn(snap, 'thea-marsh', t.id, { sessionId: 'sess-1' }).id, 'R-PROMP1');
  const items = changesSince(snap, thea, task(), lastRunOn(snap, 'thea-marsh', t.id));
  assert.deepEqual(items.map((x) => x.id), [m1.id], 'others\' messages only, not the agent\'s own');
  const again = workPrompt(opts({ task: task(), snap, resumed: true, sessionId: 'sess-1' }));
  assert.match(again, new RegExp(`^Continue task ${t.id}`));
  assert.match(again, /gnext-3 market ids/); assert.doesNotMatch(again, /my own progress note/);
  assert.match(again, new RegExp(`switchyard task show ${t.id} --since \\d{4}-`));
  assert.doesNotMatch(again, /memory\/CONTEXT\.md \(your own notes\)/, 'no re-reading instructions');
  assert.ok(again.length < first.length / 2, `resumed ${again.length} chars vs first ${first.length}`);
  assert.ok(tok(again) <= 200, `resumed ~${tok(again)} tokens`);
});

test('budget: a long delta and a long app note are briefed within 300 tokens with a handoff ref; the person\'s note never', () => {
  for (let i = 0; i < 12; i++) s.put('wendell-ashby', 'message.posted', { channel: `task:${t.id}`, text: `point ${i}: ${'the funding column disagrees with the keeper output '.repeat(8)}` });
  const snap = s.snap();
  const note = `The founder here. ${'Keep every word of this note. '.repeat(150)}END`;
  const appNote = `Wendell Ashby requested changes: ${'fix the copy and the numbers. '.repeat(150)}`;
  const p = workPrompt(opts({ task: task(), snap, resumed: true, sessionId: 'sess-1', note, appNote }));
  assert.ok(p.includes(note), 'the person\'s note is sent whole');
  const refs = [...p.matchAll(/switchyard handoff read (H-[0-9a-f]{10})/g)].map((m) => m[1]);
  assert.equal(refs.length, 2, 'one ref for the changes, one for the app note');
  for (const r of refs) assert.ok(existsSync(join(s.stateDir, 'handoffs', `${r}.txt`)), `${r} saved`);
  const app = p.slice(p.indexOf('From the Switchyard: '));
  assert.ok(tok(app) <= 310, `app note ~${tok(app)} tokens`);
  const delta = p.slice(p.indexOf('Since your last run'), p.indexOf('Full thread'));
  assert.ok(tok(delta) <= 320, `changes ~${tok(delta)} tokens`);
  assert.ok(readFileSync(join(s.stateDir, 'handoffs', `${refs[0]}.txt`), 'utf8').includes('point 11'), 'the full changes are kept');
  // A new session's person note is whole too.
  assert.ok(workPrompt(opts({ task: task(), note })).includes(note));
});

test('review and autonomous prompts keep their commands; harness lines; [Known] line through the injected deps', () => {
  const dl = { id: 'D-ABC123', title: 'copy fix', submittedBy: 'thea-marsh' };
  const rv = workPrompt({ home: s.home, stateDir: s.stateDir, agent: agent('wendell-ashby'), task: task(), review: dl });
  for (const want of ['switchyard review D-ABC123 approve', 'switchyard review D-ABC123 changes', 'done criteria', 'Do not stop without a verdict']) assert.ok(rv.includes(want), `review has ${want}`);
  assert.doesNotMatch(rv, /switchyard deliver/);
  const rv2 = workPrompt({ home: s.home, stateDir: s.stateDir, agent: agent('wendell-ashby'), task: task(), review: dl, resumed: true, snap: s.snap() });
  assert.match(rv2, /^Continue as reviewer/); assert.match(rv2, /switchyard review D-ABC123 approve/);
  const au = workPrompt(opts({ task: { ...task(), repos: ['charts-app'] }, autonomous: true }));
  for (const want of ['AUTONOMOUS', `charts-app (branch switchyard/${t.id})`, 'never a copy per task', 'switchyard fleet-push <machine> <repo>', 'switchyard autonomy action', 'authority & upgrades need the founder', '--review', 'one --link per branch, commit, deployment or file']) assert.ok(au.includes(want), `autonomous has ${want}`);
  const h = workPrompt(opts({ task: task(), harness: { writable: true, workspace: '/x' } }));
  assert.match(h, /with your `switchyard` tool/); assert.match(h, /only inside your role folder and your department workspace in this run/);
  assert.match(workPrompt(opts({ task: null, harness: { writable: false } })), /read-only: you cannot change files/);
  assert.match(workPrompt(opts({ task: task(), grants: ['write:product-docs'] })), /Access beyond read-only: write:product-docs/);
  const deps = { ...DEPS, knownLine: () => '[Known] D-OLD111 approved: /path' };
  assert.match(workPrompt(opts({ task: task(), snap: s.snap(), deps })), /\[Known\] D-OLD111 approved/);
  assert.doesNotMatch(workPrompt(opts({ task: task(), snap: s.snap(), deps: { ...DEPS, knownLine: () => '' } })), /\[Known\]/);
});

test('SWITCHYARD_DEBUG_PROMPTS=1 logs agent, task, new/resumed and sizes; silent otherwise', () => {
  const out = [];
  debugPrompts({ agent: thea, task: { id: 'T-X' }, resumed: true, system: 'x'.repeat(400), prompt: 'y'.repeat(40), env: { SWITCHYARD_DEBUG_PROMPTS: '1' }, log: (m) => out.push(m) });
  debugPrompts({ agent: thea, task: null, resumed: false, system: 'x', prompt: 'y', env: {}, log: (m) => out.push(m) });
  assert.deepEqual(out, ['[prompts] thea-marsh T-X resumed: system 400 chars (~100 tokens), prompt 40 chars (~10 tokens)']);
});
