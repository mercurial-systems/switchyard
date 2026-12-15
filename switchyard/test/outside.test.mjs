// Outside work (core/outside.mjs, electron/outside.cjs): the founder's own sessions in Claude Code, Codex, Cursor and
// Gemini, read from stand-in session folders and kept in step with a scratch company's tasks. What must hold: only the
// founder's folders are read, never Switchyard's own runs; a session still being written waits; nothing is read twice;
// the model's answer is checked against the record; a task is closed, thrown out, noted or added only as the founder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, utimesSync, rmSync, realpathSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { scratch } from './helpers.mjs';
import * as O from '../core/outside.mjs';
import { parseCommand } from '../core/gateway.mjs';
import * as A from '../core/assistant.mjs';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sy-out-')));
after(() => rmSync(tmp, { recursive: true, force: true }));
const h = join(tmp, 'home'); const app1 = join(tmp, 'code', 'my-app'); const other = join(tmp, 'code', 'side-project'); const own = join(tmp, 'company', 'ceo', 'assistant');
for (const d of [app1, other, own]) mkdirSync(d, { recursive: true });
const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');
const old = (f, minutes = 10) => { const t = new Date(Date.now() - minutes * 60_000); utimesSync(f, t, t); };
const jl = (f, rows) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); old(f); return f; };
const ts = (m) => new Date(Date.now() - m * 60_000).toISOString();
const roots = () => O.sessionRoots({}, h);

// Claude Code: one session in the startup's folder, one in a folder that is not its, one from Switchyard's own assistant
const claudeFile = jl(join(h, '.claude', 'projects', slug(app1), 's1.jsonl'), [
  { type: 'user', cwd: app1, timestamp: ts(50), message: { role: 'user', content: '<system-reminder>ignore me</system-reminder>Ship the fee v2 upgrade and run the tests' } },
  { type: 'assistant', cwd: app1, timestamp: ts(49), message: { role: 'assistant', content: [{ type: 'text', text: 'Working on it.' }, { type: 'tool_use', name: 'Edit', input: { file_path: join(app1, 'src', 'fees.rs') } }, { type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } }, { type: 'tool_use', name: 'Bash', input: { command: 'git commit -m "fee v2" && git push' } }] } },
  { type: 'user', cwd: app1, timestamp: ts(48), message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
  { type: 'assistant', cwd: app1, timestamp: ts(47), isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'a subagent talking' }] } },
  { type: 'assistant', cwd: app1, timestamp: ts(46), message: { role: 'assistant', content: [{ type: 'text', text: 'Fee v2 is live: 212 tests pass and it is deployed. The explorer still shows the old fee label; that is left to fix.' }] } },
  { type: 'summary', summary: 'Fee v2 upgrade' },
]);
jl(join(h, '.claude', 'projects', slug(other), 's2.jsonl'), [{ type: 'user', cwd: other, timestamp: ts(30), message: { role: 'user', content: 'unrelated hobby thing' } }, { type: 'assistant', cwd: other, timestamp: ts(29), message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } }]);
jl(join(h, '.claude', 'projects', slug(own), 's3.jsonl'), [{ type: 'user', cwd: own, timestamp: ts(20), message: { role: 'user', content: 'the assistant own run' } }, { type: 'assistant', cwd: own, timestamp: ts(19), message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } }]);
// Codex, Cursor, Gemini in the startup's folder
const today = new Date().toISOString().slice(0, 10).split('-');
jl(join(h, '.codex', 'sessions', ...today, 'rollout-2026-abc.jsonl'), [
  { timestamp: ts(40), type: 'session_meta', payload: { id: 'cx1', cwd: app1 } },
  { timestamp: ts(40), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd</environment_context>' }] } },
  { timestamp: ts(39), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix the bridge relayer retry bug' }] } },
  { timestamp: ts(39), type: 'event_msg', payload: { type: 'user_message', message: 'Fix the bridge relayer retry bug' } },
  { timestamp: ts(38), type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'apply_patch <<EOF\n*** Begin Patch\n*** Update File: relayer/retry.ts\n*** End Patch\nEOF'] }) } },
  { timestamp: ts(37), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Retry bug fixed, not yet deployed.' }] } },
]);
jl(join(h, '.cursor', 'projects', slug(app1).replace(/^-/, ''), 'agent-transcripts', 'c1', 'c1.jsonl'), [
  { role: 'user', message: { content: [{ type: 'text', text: '<user_query>\nRename the docs sidebar\n</user_query>' }] } },
  { role: 'assistant', message: { content: [{ type: 'text', text: 'Renamed.' }] } }, { type: 'turn_ended', status: 'ok' },
]);
mkdirSync(join(h, '.gemini'), { recursive: true }); writeFileSync(join(h, '.gemini', 'projects.json'), JSON.stringify({ projects: { [app1]: 'my-app', [other]: 'side' } }));
jl(join(h, '.gemini', 'tmp', 'my-app', 'chats', 'session-1.jsonl'), [{ sessionId: 'g1', projectHash: 'x', startTime: ts(35), lastUpdated: ts(34), kind: 'main' }, { type: 'user', timestamp: ts(35), content: 'Summarise the audit' }, { type: 'gemini', timestamp: ts(34), content: [{ text: 'Summary written.' }] }]);
jl(join(h, '.gemini', 'tmp', 'side', 'chats', 'session-2.jsonl'), [{ type: 'user', content: 'elsewhere' }, { type: 'gemini', content: 'ok' }]);

test('each app\'s sessions are read as asks, answers, files changed and what shipped', () => {
  assert.equal(O.humanText('<system-reminder>x</system-reminder>  hello'), 'hello'); assert.equal(O.humanText('<command-name>/clear</command-name>'), ''); assert.equal(O.humanText('Caveat: The messages below were generated'), '');
  assert.equal(O.unslug(slug(app1)), app1, 'a folder with a dash in its name is found again');
  const refs = O.findSessions({ roots: roots() }); assert.equal(refs.length, 7);
  const by = (src, part) => O.readSession(refs.find((r) => r.source === src && r.file.includes(part)));
  const c = by('claude', 's1'); assert.equal(c.cwd, app1); assert.equal(c.title, 'Fee v2 upgrade'); assert.equal(c.turns.length, 1);
  assert.equal(c.turns[0].ask, 'Ship the fee v2 upgrade and run the tests'); assert.deepEqual(c.turns[0].files, [join(app1, 'src', 'fees.rs')]); assert.deepEqual(c.turns[0].ran, ['git commit -m "fee v2" && git push']);
  assert.equal(c.turns[0].said.length, 2, 'the subagent and the tool result are not the conversation');
  const d = O.digest(c); assert.match(d, /Founder: Ship the fee v2/); assert.match(d, /Agent, at the end: Fee v2 is live/); assert.match(d, /Files changed \(1\): src\/fees\.rs/); assert.match(d, /Ran: git commit/);
  const x = by('codex', 'rollout'); assert.equal(x.cwd, app1); assert.equal(x.turns.length, 1); assert.equal(x.turns[0].ask, 'Fix the bridge relayer retry bug'); assert.deepEqual(x.turns[0].files, ['relayer/retry.ts']); assert.deepEqual(x.turns[0].said, ['Retry bug fixed, not yet deployed.']);
  const u = by('cursor', 'c1'); assert.equal(u.cwd, app1); assert.equal(u.turns[0].ask, 'Rename the docs sidebar'); assert.deepEqual(u.turns[0].said, ['Renamed.']);
  const g = by('gemini', 'session-1'); assert.equal(g.cwd, app1); assert.equal(g.turns[0].ask, 'Summarise the audit'); assert.deepEqual(g.turns[0].said, ['Summary written.']);
  const act = O.activeFolders({ roots: roots(), skip: [join(tmp, 'company')] });
  assert.deepEqual(act.map((a) => a.folder).sort(), [app1, other].sort(), 'Switchyard\'s own folder is not offered'); assert.deepEqual(act.find((a) => a.folder === app1).sources.sort(), ['claude', 'codex', 'cursor', 'gemini']);
});

test('only the founder\'s folders, never its own runs, nothing twice, and a live session waits', () => {
  const t = scratch();
  try {
    const state = { ...O.readState(t.opts), folders: [app1, join(tmp, 'company')] }; const skip = [join(tmp, 'company')];
    const g = O.gather(t.opts, { state, roots: roots(), skip });
    assert.deepEqual(g.sessions.map((s) => s.source).sort(), ['claude', 'codex', 'cursor', 'gemini']); assert.ok(g.sessions.every((s) => s.cwd === app1)); assert.equal(g.first, true);
    O.writeState(t.opts, { ...state, files: g.files, lastSyncAt: new Date().toISOString() });
    assert.equal(O.gather(t.opts, { roots: roots(), skip }).sessions.length, 0, 'read once');
    // the founder goes on in the same session: only the new part is read, once it has gone quiet
    appendFileSync(claudeFile, [{ type: 'user', cwd: app1, timestamp: ts(0), message: { role: 'user', content: 'Now fix the explorer fee label' } }, { type: 'assistant', cwd: app1, timestamp: ts(0), message: { role: 'assistant', content: [{ type: 'text', text: 'Label fixed and deployed.' }] } }].map((r) => JSON.stringify(r)).join('\n') + '\n');
    const live = O.gather(t.opts, { roots: roots(), skip }); assert.equal(live.sessions.length, 0); assert.equal(live.waiting, 1);
    old(claudeFile, 5);
    const more = O.gather(t.opts, { roots: roots(), skip }); assert.equal(more.sessions.length, 1); assert.deepEqual(more.sessions[0].turns.map((x) => x.ask), ['Now fix the explorer fee label']);
  } finally { t.cleanup(); }
});

test('the model\'s answer is checked against the record, and applied only as the founder', () => {
  const t = scratch();
  try {
    const ag = t.snap().roster.agents[0]; const dept = ag.department;
    const mk = (title) => t.put('founder', 'task.created', { title, outcome: 'it works', doneCriteria: ['checked'], department: dept, ownerId: ag.id }).id;
    const fee = mk('Ship the fee v2 upgrade'), old1 = mk('Port the v1 indexer to Postgres'), relay = mk('Fix the bridge relayer retry bug'), gone = mk('Something already closed');
    t.put('founder', 'task.status', { id: gone, status: 'done', note: 'closed before' });
    const sessions = O.gather(t.opts, { state: { ...O.readState(t.opts), folders: [app1] }, roots: roots() }).sessions; const n = (src) => sessions.findIndex((s) => s.source === src) + 1;
    const prompt = O.reconcilePrompt(t.snap(), sessions); assert.match(prompt, new RegExp(`${fee} \\[todo\\]`)); assert.ok(!prompt.includes(gone)); assert.match(prompt, /session 1: /); assert.match(prompt, /Fee v2 is live/);
    const answer = 'Here you go:\n```json\n' + JSON.stringify({ summary: 'You shipped fee v2 in Claude Code and fixed the relayer in Codex.', items: [
      { kind: 'done', taskId: fee, why: '212 tests pass and it is deployed', session: n('claude'), sure: true },
      { kind: 'outdated', taskId: old1, why: 'the v1 indexer was removed', session: n('claude'), sure: false },
      { kind: 'note', taskId: relay, text: 'Fixed in code, not yet deployed', session: n('codex'), sure: true },
      { kind: 'done', taskId: gone, why: 'already closed', session: 1, sure: true }, { kind: 'done', taskId: 'T-NOPE00', why: 'x', session: 1, sure: true },
      { kind: 'new', department: dept, title: 'Fix the explorer fee label', outcome: 'the explorer shows the v2 fee', done: ['seen live'], why: 'left open', session: n('claude'), sure: true },
      { kind: 'new', department: dept, title: 'Fix bridge relayer retry bug now', outcome: 'x', why: 'repeat', session: 1, sure: true }, { kind: 'new', department: 'no-such', title: 'Nowhere to go', outcome: 'x', session: 1 },
    ] }) + '\n```';
    const fresh = O.parseReconcile(answer, t.snap(), sessions);
    assert.deepEqual(fresh.items.map((x) => x.kind), ['done', 'outdated', 'note', 'new'], 'closed and unknown tasks, a repeat of an open task and an unknown department are dropped');
    assert.equal(fresh.items[0].from.source, 'claude'); assert.equal(fresh.items[2].from.source, 'codex'); assert.equal(fresh.items[0].from.folder, 'my-app');
    assert.throws(() => O.parseReconcile('I think it went well.', t.snap(), sessions), /form asked/);
    const review = O.mergeReview(O.readReview(t.opts), fresh, sessions); assert.equal(review.added, 4); assert.equal(O.tally(review.items), '1 done, 1 out of date, 1 new task, 1 note');
    assert.equal(O.mergeReview(review, fresh, sessions).added, 0, 'the same proposal is not asked twice');
    for (const it of review.items) for (const ev of O.toEvents(it, t.snap())) t.put('founder', ev.type, ev.data);
    const s = t.snap(); const task = (id) => s.tasks.find((x) => x.id === id);
    assert.equal(task(fee).status, 'done'); assert.equal(task(old1).status, 'cancelled'); assert.equal(task(relay).status, 'todo');
    assert.ok(s.messages.some((m) => m.channel === `task:${relay}` && /Outside work \(Codex, my-app\): Fixed in code/.test(m.text)));
    const made = s.tasks.find((x) => x.title === 'Fix the explorer fee label'); assert.ok(made); assert.equal(made.department, dept); assert.ok(made.ownerId);
    assert.throws(() => O.toEvents(review.items[0], t.snap()), /already done/);
    // an agent may not do what the founder's sync does
    assert.throws(() => t.put(ag.id, 'task.status', { id: relay, status: 'done', note: 'x' }), /only the founder closes/);
    // without a model: the tasks a session touched, as notes, never a close
    const words = O.byWords(t.snap(), sessions); assert.ok(words.items.every((x) => x.kind === 'note' && !x.sure)); assert.ok(words.items.some((x) => x.taskId === relay));
    // the assistant is told
    O.writeReview(t.opts, review); assert.match(O.outsideBrief(t.opts), /Outside work .*Claude Code.*You shipped fee v2.*4 proposed changes wait/);
    assert.match(A.buildTurn({ home: t.home, stateDir: t.stateDir, snap: t.snap(), message: 'hi', claudeBin: 'claude', accounts: [{ id: 'claude', configDir: null }] }).args[1], /Outside work \(the founder's own sessions/);
    // several batches as one; and the tasks nothing happened to, offered for retiring but never ticked
    const two = O.combine([fresh, { summary: 'older', items: [{ kind: 'note', taskId: fee, title: 'x', text: 'older note on a task being closed', sure: true }, { kind: 'done', taskId: fee, title: 'x', text: 'again', sure: true }, { kind: 'new', department: dept, title: 'Fix the fee label in the explorer', outcome: 'x', text: 'y', sure: true }] }]);
    assert.equal(two.items.length, 4); assert.equal(two.summary, fresh.summary);
    const later = Date.now() + 12 * 86_400_000; const q = O.quietTasks(t.snap(), { now: later, touched: new Set([relay]) });
    assert.ok(q.length >= 1 && q.every((x) => x.kind === 'stale' && !x.sure && x.quietDays === 12)); assert.ok(!q.some((x) => x.taskId === relay || x.taskId === fee));
    assert.equal(O.quietTasks(t.snap()).length, 0, 'a task that just moved is not quiet');
    const ev = O.toEvents(q[0], t.snap())[0]; assert.equal(ev.data.status, 'cancelled'); assert.match(ev.data.note, /Retired by the founder: nothing happened on it for 12 days/);
    const asked1 = O.mergeReview(null, { summary: '', items: q }, []); asked1.items[0].state = 'dismissed'; asked1.items[0].dismissedAt = new Date().toISOString();
    assert.equal(O.mergeReview(asked1, { summary: '', items: q }, []).added, q.length - 1, 'what the founder said no to is not asked again');
    assert.deepEqual(parseCommand('sync'), { cmd: 'sync' }); assert.deepEqual(parseCommand('what did I miss?'), { cmd: 'sync' });
  } finally { t.cleanup(); }
});

test('the host: folders, a sync, proposals kept, applied on a click or on its own, and the founder told', async () => {
  const t = scratch(); const userData = join(tmp, 'ud'); const handlers = {}; const told = []; let asked = 0, wrote = 0, answer = null;
  const fake = { ipcMain: { handle: (ch, fn) => { handlers[ch] = (arg) => fn(null, arg); } }, app: { getPath: () => userData }, dialog: {}, BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null } };
  const load0 = Module._load; Module._load = function (req, ...rest) { return req === 'electron' ? fake : load0.call(this, req, ...rest); };
  const outside = createRequire(import.meta.url)('../electron/outside.cjs'); Module._load = load0;
  const store = await import('../core/store.mjs'); const env0 = process.env.HOME; process.env.HOME = h;
  try {
    const ag = t.snap().roster.agents[0];
    const fee = t.put('founder', 'task.created', { title: 'Ship the fee v2 upgrade', outcome: 'live', doneCriteria: ['live'], department: ag.department, ownerId: ag.id }).id;
    const idx = t.put('founder', 'task.created', { title: 'Port the v1 indexer to Postgres', outcome: 'ported', doneCriteria: ['ported'], department: ag.department, ownerId: ag.id }).id;
    const host = outside.create({ core: async () => ({ store, runtime: {}, assistant: A }), LOC: t.opts, HOME: t.home, SMOKE: false, canWrite: true, send: () => {}, afterWrite: () => { wrote++; }, announce: (x) => told.push(x), homes: () => [t.home, join(tmp, 'company')], scratchDirs: [],
      ask: async (prompt) => { asked++; assert.match(prompt, /OUTSIDE SESSIONS/); return answer; } });
    const op = (name, arg) => handlers[`switchyard:outside:${name}`](arg);
    await assert.rejects(host.sync(), /pick the folders/);
    const v0 = await op('set', { folders: [app1, t.home, join(tmp, 'nope')], days: 7 }); assert.deepEqual(v0.folders, [app1], 'its own folder and a folder that is not there are not taken');
    answer = JSON.stringify({ summary: 'Fee v2 shipped outside.', items: [{ kind: 'done', taskId: fee, why: 'deployed, tests pass', session: 1, sure: true }, { kind: 'outdated', taskId: idx, why: 'the v1 indexer is gone', session: 1, sure: true }] });
    const r1 = await host.sync(); assert.equal(asked, 1); assert.equal(r1.added, 2); assert.equal(r1.waiting, 2); assert.equal(r1.applied, 0);
    assert.equal(told.length, 1); assert.match(told[0], /Fee v2 shipped outside\.[\s\S]*Waiting for you: 1 done, 1 out of date/);
    assert.equal(t.snap().tasks.find((x) => x.id === fee).status, 'todo', 'nothing changes until the founder says');
    assert.ok(existsSync(join(t.stateDir, 'outside', 'latest.md'))); assert.match(readFileSync(join(t.stateDir, 'outside', 'latest.md'), 'utf8'), /Fee v2 is live/);
    const r2 = await host.sync(); assert.equal(asked, 1, 'nothing new: the model is not asked again'); assert.equal(r2.read, 0);
    let v = await op('state'); const done = v.items.find((x) => x.kind === 'done');
    const res = await op('apply', { ids: [done.id] }); assert.equal(res[0].ok, true); assert.equal(wrote, 1); assert.equal(t.snap().tasks.find((x) => x.id === fee).status, 'done');
    await op('dismiss', { ids: [v.items.find((x) => x.kind === 'outdated').id] }); v = await op('state'); assert.equal(v.waiting, 0); assert.equal(t.snap().tasks.find((x) => x.id === idx).status, 'todo');
    // on its own: the sure ones are applied, a task thrown out always waits
    await op('set', { auto: true });
    const f2 = jl(join(h, '.claude', 'projects', slug(app1), 's9.jsonl'), [{ type: 'user', cwd: app1, timestamp: ts(8), message: { role: 'user', content: 'Add a status page' } }, { type: 'assistant', cwd: app1, timestamp: ts(7), message: { role: 'assistant', content: [{ type: 'text', text: 'Not started; needs a design first.' }] } }]); void f2;
    answer = JSON.stringify({ summary: 'A status page was asked for.', items: [{ kind: 'new', department: ag.department, title: 'Add a status page', outcome: 'a public status page', why: 'asked, not started', session: 1, sure: true }, { kind: 'outdated', taskId: idx, why: 'still gone', session: 1, sure: true }] });
    const r3 = await host.sync(); assert.equal(r3.applied, 1); assert.equal(r3.waiting, 0, 'the founder said no to retiring that task a moment ago: not asked again');
    assert.ok(t.snap().tasks.some((x) => x.title === 'Add a status page')); assert.equal(t.snap().tasks.find((x) => x.id === idx).status, 'todo');
    assert.match(told.at(-1), /Applied on its own: 1/);
    host.stop();
  } finally { process.env.HOME = env0; t.cleanup(); }
});
