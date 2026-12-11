// A whole company in one file: export, the checks a restore makes, and a round trip into another folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, statSync, chmodSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { exportWorkspace, inspectExport, restoreWorkspace, verifyAgainst, isExport, planExport, MANIFEST } from '../core/archive.mjs';
import { readZip } from '../core/intake.mjs';
import { createWorkspace, draftOrg } from '../core/setup.mjs';

function company() {
  const root = mkdtempSync(join(tmpdir(), 'sy-arch-')); const home = join(root, 'acme'); mkdirSync(home);
  createWorkspace(home, { ...draftOrg({ founder: { name: 'Rae Kim' }, company: 'Acme', what: 'a bookkeeping app', industry: 'saas', stage: 'building' }), founder: { name: 'Rae Kim' }, company: 'Acme' }, { cli: { exe: '/usr/bin/node', script: '/x/cli.mjs' } });
  mkdirSync(join(home, 'state', 'runs'), { recursive: true });
  writeFileSync(join(home, 'state', 'events.jsonl'), '{"id":"E-1","ts":"2026-01-01T00:00:00Z","actor":"founder","type":"note","data":{}}\n{"id":"E-2","ts":"2026-01-01T00:00:01Z","actor":"founder","type":"note","data":{"at":"' + home + '/departments"}}\n{"half":');
  writeFileSync(join(home, 'state', '.gateway.json'), '{"port":1,"token":"secret"}');
  writeFileSync(join(home, 'company', 'notes.md'), `Read ${home}/departments/engineering first, then ${home}/switchyard/scripts/x.sh (the product, not ours).\n`);
  writeFileSync(join(home, 'company', 'logo.bin'), Buffer.from([0, 1, 2, 255, 0, 9]));
  mkdirSync(join(home, 'company', 'tools')); writeFileSync(join(home, 'company', 'tools', 'run.sh'), '#!/bin/sh\necho hi\n'); chmodSync(join(home, 'company', 'tools', 'run.sh'), 0o755);
  mkdirSync(join(home, 'departments', 'engineering', 'node_modules', 'left-pad'), { recursive: true }); writeFileSync(join(home, 'departments', 'engineering', 'node_modules', 'left-pad', 'index.js'), 'x');
  symlinkSync('/etc/passwd', join(home, 'company', 'link'));
  mkdirSync(join(home, 'drive', 'shared', 'empty'), { recursive: true });
  // the product's own code beside the company is never part of it
  mkdirSync(join(home, 'switchyard')); writeFileSync(join(home, 'switchyard', 'package.json'), '{}'); writeFileSync(join(home, 'switchyard', 'main.js'), 'code');
  mkdirSync(join(home, '.git')); writeFileSync(join(home, '.git', 'HEAD'), 'ref');
  return { root, home };
}

test('an export holds the company and nothing else, and a standard zip reader accepts it', () => {
  const { root, home } = company(); const out = join(root, 'acme.zip');
  const r = exportWorkspace({ home, out });
  assert.equal(r.summary.company, 'Acme'); assert.ok(r.summary.agents > 3); assert.equal(r.summary.events, 2, 'the half-written last line of the record does not travel');
  const names = readZip(readFileSync(out), { maxEntries: 70_000 }).map((e) => e.name);
  assert.ok(names.includes(MANIFEST)); assert.ok(names.includes('home/org/roster.json')); assert.ok(names.includes('home/company/logo.bin'));
  for (const bad of ['home/switchyard/main.js', 'home/.git/HEAD', 'home/state/.gateway.json', 'home/company/link', 'home/departments/engineering/node_modules/left-pad/index.js']) assert.ok(!names.includes(bad), `${bad} stays out`);
  assert.ok(r.left.some((l) => l.path === 'switchyard/') && r.left.some((l) => l.path === 'company/link'));
  assert.ok(isExport(out)); assert.equal(isExport(join(home, 'org', 'roster.json')), false);
  assert.throws(() => exportWorkspace({ home, out }), /already at/);
  assert.throws(() => planExport(join(root, 'nowhere')), /no company/);
});

test('a restore into the same kind of folder is identical, file for file', () => {
  const { root, home } = company(); const out = join(root, 'acme.zip'); exportWorkspace({ home, out });
  const back = join(root, 'back'); const v0 = inspectExport(out); assert.equal(v0.summary.company, 'Acme'); assert.deepEqual(v0.problems, []);
  const r = restoreWorkspace({ file: out, home: back, launcher: (h) => `#!/bin/sh\n# launcher for ${h}\n` });
  assert.equal(r.written, v0.files); assert.equal(r.kept, 0);
  const v = verifyAgainst({ file: out, home: back }); assert.equal(v.differCount, 0); assert.equal(v.missingCount, 0); assert.ok(v.repointed >= 1);
  // the old folder's path now points at the new one, except for the product's code and the record's own history
  const notes = readFileSync(join(back, 'company', 'notes.md'), 'utf8');
  assert.ok(notes.includes(`${back}/departments/engineering`)); assert.ok(notes.includes(`${home}/switchyard/scripts/x.sh`), 'a path into the product is left alone');
  assert.ok(readFileSync(join(back, 'state', 'events.jsonl'), 'utf8').includes(`${back}/departments`), 'links in the record keep opening');
  assert.deepEqual([...readFileSync(join(back, 'company', 'logo.bin'))], [0, 1, 2, 255, 0, 9]);
  assert.equal(statSync(join(back, 'company', 'tools', 'run.sh')).mode & 0o111, 0o111); assert.equal(statSync(join(back, 'company', 'notes.md')).mode & 0o111, 0);
  assert.ok(readFileSync(join(back, 'bin', 'switchyard'), 'utf8').includes(`launcher for ${back}`));
  assert.ok(existsSync(join(back, 'drive', 'shared', 'empty')), 'empty folders come back');
  assert.ok(existsSync(join(back, 'state', 'restore.json')));
  assert.throws(() => restoreWorkspace({ file: out, home: back }), /already holds a company/);
});

test('a restore into the folder it came from changes nothing and keeps what is already there', () => {
  const { root, home } = company(); const out = join(root, 'acme.zip'); exportWorkspace({ home, out });
  const again = join(root, 'again'); restoreWorkspace({ file: out, home: again });
  // same place, roster removed (as after a clean-out that kept other files): identical files are kept, a changed one steps aside
  const out2 = join(root, 'again.zip'); exportWorkspace({ home: again, out: out2 });
  rmSync(join(again, 'org', 'roster.json')); appendFileSync(join(again, 'company', 'notes.md'), 'edited after the export\n');
  const r = restoreWorkspace({ file: out2, home: again });
  assert.equal(r.repointed, 0); assert.equal(r.movedAside, 1); assert.ok(r.kept > 5); assert.equal(r.written, 2);
  assert.equal(verifyAgainst({ file: out2, home: again, ignore: (p) => p === 'state/restore.json' }).differCount, 0);
});

// build a zip by hand with whatever the test wants in it
function zipOf(entries) {
  const parts = [], central = []; let at = 0;
  const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  for (const [name, data] of entries) {
    const nb = Buffer.from(name), body = deflateRawSync(data), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, nb, body); central.push(c, nb); at += 30 + nb.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}
const sha = async (b) => (await import('node:crypto')).createHash('sha256').update(b).digest('hex');

test('a damaged or dishonest export writes nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sy-arch-bad-')); const roster = Buffer.from('{"company":"X","departments":[],"agents":[]}');
  const make = async (files, listed) => {
    const m = { format: 'switchyard-workspace', version: 1, createdAt: new Date().toISOString(), home: '/old/home', files: listed ?? await Promise.all(files.map(async ([p, d]) => ({ path: p, size: d.length, sha256: await sha(d), mode: 0o644 }))), dirs: [] };
    const f = join(root, `x-${Math.random().toString(36).slice(2)}.zip`); writeFileSync(f, zipOf([...files.map(([p, d]) => [`home/${p}`, d]), [MANIFEST, Buffer.from(JSON.stringify(m))]])); return f;
  };
  const dest = () => join(root, `d-${Math.random().toString(36).slice(2)}`);
  // a path that climbs out
  let d = dest(); await assert.rejects(async () => restoreWorkspace({ file: await make([['org/roster.json', roster], ['../evil.txt', Buffer.from('x')]]), home: d }), /unsafe path/); assert.ok(!existsSync(d));
  // contents that do not match the list
  d = dest(); const good = [['org/roster.json', roster], ['a.md', Buffer.from('hello')]];
  const lied = [{ path: 'org/roster.json', size: roster.length, sha256: await sha(roster), mode: 0o644 }, { path: 'a.md', size: 5, sha256: await sha(Buffer.from('HELLO')), mode: 0o644 }];
  await assert.rejects(async () => restoreWorkspace({ file: await make(good, lied), home: d }), /does not match/); assert.ok(!existsSync(d));
  // a listed file that is not in the zip
  d = dest(); await assert.rejects(async () => restoreWorkspace({ file: await make([['org/roster.json', roster]], [{ path: 'org/roster.json', size: roster.length, sha256: await sha(roster), mode: 0o644 }, { path: 'gone.md', size: 1, sha256: 'x', mode: 0o644 }]), home: d }), /missing gone\.md/); assert.ok(!existsSync(d));
  // no roster: not a company
  d = dest(); await assert.rejects(async () => restoreWorkspace({ file: await make([['a.md', Buffer.from('hello')]]), home: d }), /no company/);
  // an ordinary zip, and a newer format
  const plain = join(root, 'plain.zip'); writeFileSync(plain, zipOf([['a.txt', Buffer.from('x')]])); assert.throws(() => inspectExport(plain), /not a Switchyard export/);
  const newer = join(root, 'newer.zip'); writeFileSync(newer, zipOf([[MANIFEST, Buffer.from(JSON.stringify({ format: 'switchyard-workspace', version: 99, files: [{}] }))]])); assert.throws(() => inspectExport(newer), /newer Switchyard/);
  // files in the zip that the list does not name are never written
  d = dest(); restoreWorkspace({ file: await (async () => { const f = await make([['org/roster.json', roster]]); return f; })(), home: d }); assert.ok(existsSync(join(d, 'org', 'roster.json')));
  const extra = join(root, 'extra.zip'); const m = { format: 'switchyard-workspace', version: 1, createdAt: '', home: '/old', files: [{ path: 'org/roster.json', size: roster.length, sha256: await sha(roster), mode: 0o644 }], dirs: ['../../up'] };
  writeFileSync(extra, zipOf([['home/org/roster.json', roster], ['home/unlisted.sh', Buffer.from('rm -rf')], ['../../outside', Buffer.from('x')], [MANIFEST, Buffer.from(JSON.stringify(m))]]));
  d = dest(); restoreWorkspace({ file: extra, home: d }); assert.ok(!existsSync(join(d, 'unlisted.sh'))); assert.ok(!existsSync(join(root, 'up'))); assert.ok(!existsSync(join(root, 'outside')));
});
