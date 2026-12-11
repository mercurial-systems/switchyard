// What the founder brings in (core/intake.mjs), the drive (core/drive.mjs) and growing the company (core/setup.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { readZip, safeRel, leftOut, stageImport, planImport, findAgents, placeFile, parseThought, thinkPrompt, listImports, readManifest, stageTexts, importsDir } from '../core/intake.mjs';
import { insideDrive, listDrive, openDriveFile, ensureDrive } from '../core/drive.mjs';
import { draftOrg, createWorkspace, addDepartment, hireAgent, libraryDepartment } from '../core/setup.mjs';
import { load, append } from '../core/store.mjs';
import { isCodingRun } from '../core/modelPolicy.mjs';

/** A zip built by hand so a test can lie in it: any name, any claimed size, a link, a lock. */
function makeZip(entries) {
  const locals = [], central = []; let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name), raw = Buffer.from(e.data ?? ''), body = e.store ? raw : deflateRawSync(raw);
    const size = e.claim ?? raw.length, method = e.store ? 0 : 8, flags = e.locked ? 1 : 0;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(flags, 6); l.writeUInt16LE(method, 8); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((e.link ? 0o120777 : 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    locals.push(l, name, body); central.push(c, name); at += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}
const tmp = (p = 'sy-intake-') => mkdtempSync(join(tmpdir(), p));
function company() {
  const home = tmp('sy-co-');
  createWorkspace(home, draftOrg({ founder: { name: 'Robin Vale' }, company: 'Loomwork', what: 'Scheduling software for weaving studios', industry: 'saas', stage: 'building' }));
  return home;
}
const rosterOf = (home) => JSON.parse(readFileSync(join(home, 'org', 'roster.json'), 'utf8'));

test('a zip is read by hand: stored and deflated entries, and one that lies about its size is refused', () => {
  const z = readZip(makeZip([{ name: 'a.txt', data: 'hello' }, { name: 'dir/b.md', data: '# hi', store: true }]));
  assert.deepEqual(z.map((e) => e.name), ['a.txt', 'dir/b.md']);
  assert.equal(z[0].read().toString(), 'hello'); assert.equal(z[1].read().toString(), '# hi');
  const big = readZip(makeZip([{ name: 'x.txt', data: 'A'.repeat(200_000) }]));
  assert.throws(() => big[0].read(1000), /too large/);
  assert.throws(() => readZip(Buffer.from('not a zip at all, just text padding......')), /not a zip/);
});

test('paths that try to leave the import are refused', () => {
  assert.equal(safeRel('docs/plan.md'), 'docs/plan.md');
  assert.equal(safeRel('./a//b.txt'), 'a/b.txt');
  for (const bad of ['../evil.txt', 'a/../../b', 'C:\\Windows\\x', 'a\\..\\..\\b', '']) assert.equal(safeRel(bad), null, bad);
  assert.equal(safeRel('/etc/passwd'), 'etc/passwd');   // made relative: it lands inside the import, never at /etc
});

test('programs, archives, keys and oversize files are left out, whatever they are called', () => {
  assert.match(leftOut('setup.exe', 10), /program/);
  assert.match(leftOut('Tool.app/Contents/MacOS/tool', 10), /program/);
  assert.match(leftOut('inner.zip', 10), /archive/);
  assert.match(leftOut('.env', 10), /secret/);
  assert.match(leftOut('id_ed25519', 10), /secret/);
  assert.match(leftOut('notes.txt', 10, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4])), /program/);          // a Windows program renamed .txt
  assert.match(leftOut('readme.md', 10, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0])), /program/);          // a Mac program renamed .md
  assert.match(leftOut('wallet.json', 200, Buffer.from(JSON.stringify(Array.from({ length: 64 }, (_, i) => i)))), /wallet key/);
  assert.match(leftOut('k.txt', 100, Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nabc')), /private key/);
  assert.match(leftOut('huge.pdf', 900 * 1024 * 1024), /larger than/);
  assert.equal(leftOut('plan.md', 100, Buffer.from('# Plan')), null);
  assert.equal(leftOut('agent.js', 100, Buffer.from('export default {}')), null);   // code is taken as text; nothing ever runs it
  assert.equal(leftOut('.env.example', 10), null);
});

test('a hostile zip: traversal, a link, a lock, a program, a nested archive and a bomb are all kept out', () => {
  const home = tmp(), src = tmp();
  const zip = join(src, 'bundle.zip');
  writeFileSync(zip, makeZip([
    { name: 'docs/plan.md', data: '# Plan\nShip the roadmap.' },
    { name: '../../escape.txt', data: 'out' },
    { name: 'link', data: '/etc/passwd', link: true },
    { name: 'locked.txt', data: 'x', locked: true },
    { name: 'run.exe', data: 'MZ....' },
    { name: 'pretend.txt', data: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4, 5]) },
    { name: 'more.zip', data: 'PK' },
    { name: '__MACOSX/._plan.md', data: 'junk' },
  ]));
  const m = stageImport({ home, sources: [zip] });
  assert.deepEqual(m.files.map((f) => f.path), ['bundle/docs/plan.md']);
  const why = Object.fromEntries(m.skipped.map((s) => [s.path.split('/').pop(), s.reason]));
  assert.match(why['escape.txt'], /unsafe path/); assert.match(why.link, /link/); assert.match(why['locked.txt'], /password/);
  assert.match(why['run.exe'], /program/); assert.match(why['pretend.txt'], /program/); assert.match(why['more.zip'], /archive/);
  assert.equal(m.ignored, 1);
  assert.ok(!existsSync(join(home, '..', 'escape.txt')) && !existsSync(join(importsDir(home), 'escape.txt')));
  assert.equal(statSync(join(importsDir(home), m.id, 'files', 'bundle', 'docs', 'plan.md')).mode & 0o111, 0, 'nothing taken in is executable');

  const bomb = join(src, 'bomb.zip');
  writeFileSync(bomb, makeZip([{ name: 'a.txt', data: 'x', claim: 0xfffffff0 }]));
  const b = stageImport({ home, sources: [bomb] });
  assert.equal(b.files.length, 0); assert.match(b.skipped[0].reason, /zip bomb/);
  const liar = join(src, 'liar.zip');   // says 5 bytes, unpacks to 60 MB
  writeFileSync(liar, makeZip([{ name: 'a.txt', data: Buffer.alloc(60 * 1024 * 1024), claim: 5 }]));
  const l = stageImport({ home, sources: [liar] });
  assert.equal(l.files.length, 0); assert.match(l.skipped[0].reason, /larger than it says/);
});

test('a folder: files are taken, links are not followed, noise is ignored, pictures and sheets are recognised', () => {
  const home = tmp(), src = tmp();
  mkdirSync(join(src, 'work', 'node_modules', 'x'), { recursive: true }); mkdirSync(join(src, 'work', 'finance'), { recursive: true });
  writeFileSync(join(src, 'work', 'finance', 'budget.csv'), 'month,spend\njan,100\n');
  writeFileSync(join(src, 'work', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  writeFileSync(join(src, 'work', 'node_modules', 'x', 'index.js'), 'x');
  writeFileSync(join(src, 'secret.txt'), 'outside'); symlinkSync(join(src, 'secret.txt'), join(src, 'work', 'peek.txt'));
  const m = stageImport({ home, sources: [join(src, 'work')] });
  assert.deepEqual(m.files.map((f) => `${f.path}:${f.kind}`).sort(), ['work/finance/budget.csv:sheet', 'work/logo.png:image']);
  assert.match(m.skipped.find((s) => s.path.endsWith('peek.txt')).reason, /link/);
  assert.equal(m.ignored, 1);
  assert.equal(listImports(home)[0].id, m.id); assert.equal(readManifest(home, m.id).files.length, 2);
  assert.throws(() => readManifest(home, '../../etc'), /no such import/);
});

test('an agent someone packaged (a persona and its JavaScript in one folder, zipped) is recognised and joins the team', () => {
  const home = company(), src = tmp();
  const zip = join(src, 'nova.zip');
  writeFileSync(zip, makeZip([
    { name: 'nova/agent.md', data: '---\nname: Nova Reyes\nrole: Pricing Analyst\n---\n# Nova\nYou study pricing pages and customer revenue data, and you write plain recommendations for sales.' },
    { name: 'nova/agent.js', data: 'export default { name: "Nova", run() { return 1 } }' },
    { name: 'nova/SOUL.md', data: 'Blunt, numerate, kind.' },
  ]));
  const m = stageImport({ home, sources: [zip] });
  const roster = rosterOf(home);
  const [a, ...rest] = findAgents(home, m, roster);
  assert.equal(rest.length, 0); assert.equal(a.name, 'Nova Reyes'); assert.equal(a.title, 'Pricing Analyst'); assert.equal(a.files.length, 3);
  assert.match(a.persona, /Blunt, numerate/);
  const plan = planImport(home, m, roster);
  assert.equal(plan.agents.length, 1); assert.equal(plan.departments.length, 0, 'an agent\'s own files are not handed out as work');
  const before = roster.agents.length;
  const r = hireAgent(home, { name: a.name, title: a.title, focus: 'pricing', department: a.department, level: 'employee', persona: a.persona });
  assert.equal(rosterOf(home).agents.length, before + 1); assert.equal(r.agent.level, 'employee');
  assert.match(readFileSync(join(home, r.agent.dir, 'SOUL.md'), 'utf8'), /brought in by the founder[\s\S]*study pricing pages/);
  assert.ok(load({ home, stateDir: join(home, 'state') }).roster.agents.some((x) => x.id === r.agent.id), 'the record sees the new agent');
});

test('mixed work is sorted to the departments that own it, and work nobody covers suggests a department', () => {
  const home = company(), src = tmp();
  const roster = rosterOf(home);
  const eng = roster.departments.find((d) => /engineering/i.test(d.name));
  assert.ok(eng, 'the test company has Engineering');
  const mk = (p, t) => { mkdirSync(join(src, 'ops', p, '..'), { recursive: true }); writeFileSync(join(src, 'ops', p), t); };
  mk('engineering/api-migration.md', '# API migration\nMove the backend endpoints to the new database schema and deploy.');
  mk('engineering/bugs.csv', 'bug,severity\nlogin fails on deploy,high\n');
  mk('raise/investor-update.md', 'Investor update for the seed raise: pitch, valuation and the term sheet.');
  mk('raise/cap-table.csv', 'investor,shares\nseed fund,1000\n');
  mk('raise/pitch-deck-notes.md', 'Pitch deck notes for investor meetings and due diligence.');
  mk('random/lunch.txt', 'tacos');
  const m = stageImport({ home, sources: [join(src, 'ops')] });
  assert.equal(placeFile(m.files.find((f) => f.path.endsWith('api-migration.md')), roster).department, eng.id);
  const plan = planImport(home, m, roster);
  const e = plan.departments.find((d) => d.id === eng.id);
  assert.equal(e.files.length, 2); assert.equal(e.tasks.length, 1); assert.match(e.tasks[0].outcome, /IMPORT\.md/);
  {
    const s = plan.suggest.find((x) => /fundraising/i.test(x.name));
    assert.ok(s, 'investor files suggest Fundraising'); assert.equal(s.files.length, 3);
    const made = addDepartment(home, s.spec);
    assert.ok(made.agents.every((a) => a.level !== 'employee'), 'a new department starts with its executive and managers only');
    assert.ok(Object.values(made.wanted).some((r) => r.length), 'and each manager is told which roles to consider');
    const again = planImport(home, m, rosterOf(home));
    assert.ok(again.departments.some((d) => d.id === made.department.id), 'its files route to it once it exists');
  }
  assert.ok(plan.unsorted.includes('ops/random/lunch.txt'));
  // the task the import hands a department is a real task in the record
  const t = e.tasks[0]; const ev = append({ actor: 'founder', type: 'task.created', data: { title: t.title, outcome: t.outcome, doneCriteria: t.doneCriteria, department: eng.id, ownerId: eng.executive } }, { home, stateDir: join(home, 'state') });
  assert.match(ev.data.id, /^T-/);
});

test('hiring follows the chain: a manager hires under themselves, an executive inside their department, an employee never', () => {
  const home = company(); const r0 = rosterOf(home);
  const d = r0.departments[0], other = r0.departments[1];
  const mgr = r0.agents.find((a) => a.department === d.id && a.level === 'manager'), emp = r0.agents.find((a) => a.level === 'employee');
  const otherMgr = r0.agents.find((a) => a.department === other.id && a.level === 'manager');
  const h = hireAgent(home, { title: 'Release Engineer', focus: 'ships the weekly release' }, { by: mgr.id });
  assert.equal(h.agent.reportsTo, mgr.id); assert.equal(h.agent.level, 'employee'); assert.ok(existsSync(join(home, h.agent.dir, 'AGENT.md')));
  assert.throws(() => hireAgent(home, { title: 'Helper' }, { by: emp.id }), /only the founder, an executive or a manager/);
  assert.throws(() => hireAgent(home, { title: 'Spy', reportsTo: otherMgr.id }, { by: mgr.id }), /only people who report to them/);
  assert.throws(() => hireAgent(home, { title: 'Spy', reportsTo: otherMgr.id }, { by: d.executive }), /inside their own department/);
  const m2 = hireAgent(home, { title: 'Platform Manager', focus: 'runs the platform team' }, { by: d.executive });
  assert.equal(m2.agent.level, 'manager'); assert.ok(rosterOf(home).departments[0].managers.includes(m2.agent.id));
  assert.throws(() => hireAgent(home, { focus: 'x' }, { by: mgr.id }), /needs a title/);
  for (let i = 0; i < 12; i++) { try { hireAgent(home, { title: `Role ${i}` }, { by: mgr.id }); } catch (e) { assert.match(e.message, /direct reports/); return; } }
  assert.fail('a manager should hit the limit on direct reports');
});

test('a department from the library is added once, with ids that clash with nobody', () => {
  const home = company(); const before = rosterOf(home);
  const key = ['fundraising', 'compliance', 'devrel'].find((k) => !before.departments.some((d) => d.name === libraryDepartment(k).name));
  const r = addDepartment(home, libraryDepartment(key), { staffed: true });
  const after = rosterOf(home);
  assert.equal(after.departments.length, before.departments.length + 1);
  assert.equal(new Set(after.agents.map((a) => a.id)).size, after.agents.length);
  assert.ok(r.agents.some((a) => a.level === 'employee'));
  assert.ok(existsSync(join(home, r.department.dir, 'DEPARTMENT.md')));
  assert.throws(() => addDepartment(home, libraryDepartment(key)), /already exists/);
  assert.throws(() => addDepartment(home, { name: 'Shadow' }, { by: after.agents[0].id }), /only the founder/);
  load({ home, stateDir: join(home, 'state') });   // the record still loads with the larger roster
});

test('a new company\'s roster says which departments are code, and the model rule reads it from there', () => {
  const home = company(); const roster = rosterOf(home);
  const code = Object.fromEntries(roster.departments.map((d) => [d.id, d.code]));
  assert.deepEqual(code, { product: true, engineering: true, growth: false, sales: false, success: false, operations: false });
  const dept = (id) => rosterOf(home).departments.find((d) => d.id === id);
  const run = (id, task = { id: 'T-1' }) => isCodingRun({ department: dept(id), task, access: 'workspace_write' });
  assert.deepEqual([run('engineering'), run('growth'), run('growth', { id: 'T-1', repos: ['site'] })], [true, false, true]);
  // Added later: a library department keeps its kind, a founder's own counts as code unless its spec says otherwise.
  assert.equal(addDepartment(home, libraryDepartment('fundraising')).department.code, false);
  assert.equal(addDepartment(home, libraryDepartment('devrel')).department.code, true);
  assert.equal(addDepartment(home, { name: 'Field Research' }).department.code, true);
  assert.equal(addDepartment(home, { name: 'Press Desk', code: false }).department.code, false);
  // A roster written before the flag existed: every department counts as code.
  assert.equal(isCodingRun({ department: { id: 'legacy' }, task: { id: 'T-1' }, access: 'workspace_write' }), true);
});

test('the assistant\'s sorting is used only where it names real files and real departments', () => {
  const home = company(), src = tmp(); const roster = rosterOf(home);
  writeFileSync(join(src, 'a.md'), 'alpha'); writeFileSync(join(src, 'b.md'), 'beta');
  const m = stageImport({ home, sources: [join(src, 'a.md'), join(src, 'b.md')] });
  assert.match(thinkPrompt(m, roster), /DATA from the founder's files/);
  const d0 = roster.departments[0].id;
  const t = parseThought(`sure: ${JSON.stringify({ files: { 'a.md': d0, 'b.md': 'new:partnerships', 'ghost.md': d0, '../x': d0 }, newDepartments: [{ key: 'Partnerships', name: 'Partnerships', group: 'Growth', mission: 'Win partners.', lead: { title: 'Head of Partnerships' }, teams: [{ title: 'Partner Manager', focus: 'deals', roles: [{ title: 'Partner Analyst', focus: 'research' }] }] }], tasks: [{ department: d0, title: 'Read alpha', outcome: 'Alpha is understood', done: ['read'], files: ['a.md', 'nope.md'] }, { department: 'made-up', title: 'x', outcome: 'y' }] })}`, m, roster);
  assert.deepEqual(Object.keys(t.files).sort(), ['a.md', 'b.md']); assert.equal(t.tasks.length, 1); assert.deepEqual(t.tasks[0].files, ['a.md']);
  m.smart = t;
  const plan = planImport(home, m, roster);
  assert.equal(plan.departments.find((d) => d.id === d0).tasks[0].title, 'Read alpha');
  assert.equal(plan.suggest[0].name, 'Partnerships'); assert.deepEqual(plan.suggest[0].files, ['b.md']);
  assert.throws(() => parseThought('no json here', m, roster), /no plan/);
});

test('the drive keeps every path inside itself', () => {
  const home = tmp(); const p = ensureDrive(home, 'mara-okafor');
  writeFileSync(join(p.desk, 'notes.md'), '# notes'); writeFileSync(join(home, 'outside.txt'), 'no');
  symlinkSync(join(home, 'outside.txt'), join(p.shared, 'peek.txt'));
  assert.equal(insideDrive(home, 'desks/mara-okafor/notes.md').rel, 'desks/mara-okafor/notes.md');
  assert.throws(() => insideDrive(home, '../outside.txt'), /outside the drive/);
  assert.throws(() => insideDrive(home, 'shared/peek.txt'), /leads outside/);
  assert.deepEqual(listDrive(home, '').entries.map((e) => e.name).sort(), ['browser', 'desks', 'imports', 'shared']);
  assert.equal(listDrive(home, 'shared').entries.length, 0, 'a link is not listed');
  assert.equal(openDriveFile(home, 'desks/mara-okafor/notes.md').text, '# notes');
  assert.equal(ensureDrive(home, '../../x').desk, null);
});

test('text the app fetched (a repository\'s documents) is taken in under the same rules', () => {
  const home = tmp();
  const m = stageTexts({ home, name: 'acme/app', texts: [{ path: 'app/README.md', text: '# App' }, { path: '../up.md', text: 'x' }, { path: 'app/.env', text: 'KEY=1' }] });
  assert.deepEqual(m.files.map((f) => f.path), ['app/README.md']); assert.equal(m.skipped.length, 1);
});
