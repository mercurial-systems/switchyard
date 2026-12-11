// Write locking: several processes racing on one item. Exactly one wins; the rest get a SwitchyardRuleError; the log stays whole.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scratch, SWITCHYARD } from './helpers.mjs';

const s = scratch();
s.put('founder', 'settings.updated', { key: 'authority.default', value: 'supervised' }); // the supervised ladder: Thea's items go to Wendell
after(() => s.cleanup());
const STORE = pathToFileURL(join(SWITCHYARD, 'core', 'store.mjs')).href;

// One racer: wait for the shared start instant (busy-wait, so all of them load together), append once, report.
const RACER = `
const { append } = await import(${JSON.stringify(STORE)});
const [actor, type, data, at, home, stateDir] = process.argv.slice(1);
while (Date.now() < Number(at));
try { append({ actor, type, data: JSON.parse(data) }, { home, stateDir }); console.log(JSON.stringify({ ok: true })); }
catch (e) { console.log(JSON.stringify({ ok: false, name: e.name, message: e.message })); }
`;
const race = (entries) => {
  const at = String(Date.now() + 800);
  return Promise.all(entries.map(([actor, type, data]) => new Promise((done, fail) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', RACER, actor, type, JSON.stringify(data), at, s.home, s.stateDir], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', (b) => { out += b; });
    c.on('error', fail); c.on('close', () => { try { done(JSON.parse(out.trim())); } catch { fail(new Error(`racer printed: ${out}`)); } });
  })));
};
const oneWins = (results, re) => {
  assert.equal(results.filter((r) => r.ok).length, 1, `exactly one winner: ${JSON.stringify(results)}`);
  for (const r of results.filter((x) => !x.ok)) { assert.equal(r.name, 'SwitchyardRuleError'); assert.match(r.message, re); }
};

test('append: racing decide and review from separate processes, one winner each, log intact', async () => {
  const t = s.put('corinne-vale', 'task.created', { title: 'x', outcome: 'y', doneCriteria: ['z'], ownerId: 'thea-marsh' });
  const q = s.put('thea-marsh', 'decision.requested', { title: 'Pick one', context: 'two options', options: ['a', 'b'] });
  const d = s.put('thea-marsh', 'deliverable.submitted', { taskId: t.id, title: 'Done', summary: 'it', links: ['README.md'] });
  assert.equal(s.snap().byId.decisions.get(q.id).routedTo, 'wendell-ashby');
  assert.equal(s.snap().byId.deliverables.get(d.id).reviewer, 'wendell-ashby');

  const N = 8;
  oneWins(await race(Array.from({ length: N }, (_, i) => [i % 2 ? 'founder' : 'wendell-ashby', 'decision.made', { id: q.id, choice: `choice ${i}`, rationale: 'race' }])), /already decided/);
  oneWins(await race(Array.from({ length: N }, (_, i) => [i % 2 ? 'founder' : 'wendell-ashby', 'deliverable.reviewed', i % 3 ? { id: d.id, verdict: 'approved' } : { id: d.id, verdict: 'changes_requested', note: 'redo' }])), /already reviewed/);

  const lines = readFileSync(join(s.stateDir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
  for (const l of lines) JSON.parse(l); // every line is whole JSON
  const snap = s.snap();
  assert.equal(snap.corruptLines, 0);
  assert.equal(snap.events.filter((e) => e.type === 'decision.made').length, 1);
  assert.equal(snap.events.filter((e) => e.type === 'deliverable.reviewed').length, 1);
  assert.equal(snap.byId.decisions.get(q.id).status, 'decided');
  assert.ok(!existsSync(join(s.stateDir, 'events.lock')), 'lock released');
});

test('append: a stale lock (> 30 s) is removed; a refused write still releases the lock', () => {
  const lock = join(s.stateDir, 'events.lock');
  writeFileSync(lock, ''); // no pid: judged by age
  const old = (Date.now() - 60_000) / 1000; utimesSync(lock, old, old);
  s.put('founder', 'goal.created', { title: 'after a stale lock', outcome: 'o', level: 'company' });
  assert.ok(!existsSync(lock));
  assert.throws(() => s.put('thea-marsh', 'directive.issued', { text: 'no' }), { name: 'SwitchyardRuleError' });
  assert.ok(!existsSync(lock), 'released in finally');
});

test('append: a crashed writer\'s fresh lock (dead pid) is removed at once', () => {
  const lock = join(s.stateDir, 'events.lock');
  const dead = Number(spawnSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }).stdout);
  writeFileSync(lock, `${dead}\n`);
  const t0 = Date.now();
  s.put('founder', 'goal.created', { title: 'after a crash', outcome: 'o', level: 'company' });
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.ok(!existsSync(lock));
});

test('append: a live writer\'s lock is waited for, not taken, even when its mtime is old (after sleep)', async () => {
  const lock = join(s.stateDir, 'events.lock');
  const holder = spawn(process.execPath, ['-e', `const fs=require('fs'),l=${JSON.stringify(lock)};const fd=fs.openSync(l,'wx');fs.writeSync(fd,process.pid+'\\n');
const ino=fs.fstatSync(fd).ino,old=(Date.now()-60000)/1000;fs.utimesSync(l,old,old);console.log('held');
setTimeout(()=>{let mine=false;try{mine=fs.statSync(l).ino===ino}catch{};fs.closeSync(fd);if(mine)fs.unlinkSync(l);console.log(mine?'intact':'stolen')},700)`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; holder.stdout.on('data', (b) => { out += b; });
  let gone = false; const closed = new Promise((z) => holder.on('close', () => { gone = true; z(); }));
  while (!out.includes('held')) { assert.ok(!gone, 'holder could not take the lock'); await new Promise((z) => setTimeout(z, 5)); }
  const t0 = Date.now();
  s.put('founder', 'goal.created', { title: 'after a live holder', outcome: 'o', level: 'company' });
  assert.ok(Date.now() - t0 >= 300, `waited only ${Date.now() - t0} ms`);
  await closed;
  assert.match(out, /intact/);
  assert.ok(!existsSync(lock));
});
