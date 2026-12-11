// A whole company in one file: export a Switchyard folder to a zip and bring it back in an empty one.
//
// The export holds the company itself (org, departments, company, atlas, the founder's office, the record under state/,
// the drive, anything else the founder keeps in the folder) and, when the app passes them, a few files of the app on this
// computer (the sign-in file and its sealed vault, the engine's session history). It never holds the product's own code
// (switchyard/, engine/, workbench/), git history, installed packages or running-process files.
//
// A restore checks every file against the list in the export (size and sha256) before it writes anything, never leaves
// the folder it was given, never runs anything, and refuses a folder that already holds a company. When the folder is not
// the one the export came from, mentions of the old folder in text files are pointed at the new one.
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, utimesSync, writeFileSync, writeSync, chmodSync, rmSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { dirname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { readZip } from './intake.mjs';

export const FORMAT = 'switchyard-workspace';
export const FORMAT_VERSION = 1;
export const MANIFEST = 'switchyard-export.json';

// ------------------------------------------------------------------ what belongs to the company
// The product's own code sits beside the company in the folder this app was first built in; it is not the company.
const SOURCE_TOPS = ['switchyard', 'engine', 'workbench'];
const isSource = (home, top) => SOURCE_TOPS.includes(top) && (existsSync(join(home, top, 'package.json')) || existsSync(join(home, top, 'pnpm-workspace.yaml')));
const SKIP_TOP = new Set(['.git', '.gitignore', '.gitattributes', 'node_modules', '.DS_Store']);
const SKIP_NAME = new Set(['.DS_Store', 'Thumbs.db', '.gateway.json']);
// Packages an agent installed and package caches: large, rebuilt on demand, and full of links.
const SKIP_DIR = new Set(['node_modules', '_cacache', 'npmcache', '.git', '__pycache__', '.venv', 'venv']);
const RUNTIME = /\.(sock|lock|pid)$|\.sqlite-(shm|wal)$|\.lock-journal$/;
const LIMITS = { files: 60_000, fileBytes: 1024 * 1024 * 1024, totalBytes: 3 * 1024 * 1024 * 1024 };

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const posix = (p) => p.split(sep).join('/');

function walk(root, rel, out, left) {
  let names; try { names = readdirSync(join(root, rel)).sort(); } catch { return; }
  if (!names.length && rel) out.dirs.push(posix(rel));
  for (const n of names) {
    const r = rel ? join(rel, n) : n, abs = join(root, r);
    let st; try { st = lstatSync(abs); } catch { continue; }
    if (st.isSymbolicLink()) { left.push({ path: posix(r), why: 'a link (links are not carried)' }); continue; }
    if (st.isDirectory()) {
      if (SKIP_DIR.has(n)) { left.push({ path: `${posix(r)}/`, why: n === '.git' ? 'git history' : 'installed packages or a package cache (rebuilt on demand)' }); continue; }
      walk(root, r, out, left); continue;
    }
    if (!st.isFile()) { left.push({ path: posix(r), why: 'not a regular file' }); continue; }
    if (SKIP_NAME.has(n) || RUNTIME.test(n)) continue;
    if (st.size > LIMITS.fileBytes) { left.push({ path: posix(r), why: 'larger than 1 GB' }); continue; }
    out.files.push({ rel: posix(r), abs, size: st.size, mode: st.mode & 0o111 ? 0o755 : 0o644, mtime: Math.floor(st.mtimeMs) });
  }
}

/** What an export of this folder would hold, without reading file contents. */
export function planExport(home) {
  home = resolve(home);
  if (!existsSync(join(home, 'org', 'roster.json'))) throw new Error('this folder holds no company to export');
  const out = { files: [], dirs: [] }, left = [];
  for (const top of readdirSync(home).sort()) {
    if (SKIP_TOP.has(top)) continue;
    if (isSource(home, top)) { left.push({ path: `${top}/`, why: 'the Switchyard product\'s own code, not the company' }); continue; }
    let st; try { st = lstatSync(join(home, top)); } catch { continue; }
    if (st.isSymbolicLink()) { left.push({ path: top, why: 'a link (links are not carried)' }); continue; }
    if (st.isDirectory()) { if (SKIP_DIR.has(top)) continue; walk(home, top, out, left); }
    else if (st.isFile() && !SKIP_NAME.has(top) && !RUNTIME.test(top)) out.files.push({ rel: top, abs: join(home, top), size: st.size, mode: st.mode & 0o111 ? 0o755 : 0o644, mtime: Math.floor(st.mtimeMs) });
  }
  return { home, files: out.files, dirs: out.dirs, left };
}

// ------------------------------------------------------------------ a small zip writer (stored or deflated, no zip64)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const dosTime = (ms) => { const d = new Date(ms); const y = Math.max(1980, d.getFullYear()); return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; };

function zipWriter(file) {
  const fd = openSync(file, 'wx', 0o600); let at = 0; const index = [];
  const put = (b) => { writeSync(fd, b); at += b.length; };
  return {
    add(name, data, { mode = 0o644, mtime = Date.now() } = {}) {
      const nb = Buffer.from(name, 'utf8'); if (nb.length > 0xffff) throw new Error(`a path is too long to export: ${name.slice(0, 80)}…`);
      const crc = crc32(data); let body = data, method = 0;
      if (data.length > 64) { const d = deflateRawSync(data, { level: 6 }); if (d.length < data.length) { body = d; method = 8; } }
      if (at + body.length + nb.length + 30 > 0xfffffff0 || index.length >= 0xfffe) throw new Error('this company is too large for one export file (over 4 GB or 65,000 files)');
      const { time, date } = dosTime(mtime); const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
      h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26); h.writeUInt16LE(0, 28);
      index.push({ nb, crc, method, packed: body.length, size: data.length, at, mode, time, date });
      put(h); put(nb); put(body);
    },
    end() {
      const start = at;
      for (const e of index) {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(e.method, 10); c.writeUInt16LE(e.time, 12); c.writeUInt16LE(e.date, 14);
        c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.packed, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(e.nb.length, 28);
        c.writeUInt32LE(((0o100000 | e.mode) << 16) >>> 0, 38); c.writeUInt32LE(e.at, 42);
        put(c); put(e.nb);
      }
      const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(index.length, 8); end.writeUInt16LE(index.length, 10); end.writeUInt32LE(at - start, 12); end.writeUInt32LE(start, 16);
      put(end); closeSync(fd); return { bytes: at, entries: index.length };
    },
    abort() { try { closeSync(fd); } catch { /* closed */ } try { rmSync(file, { force: true }); } catch { /* gone */ } },
  };
}

// ------------------------------------------------------------------ export
const countLines = (buf) => { let n = 0; for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++; return n; };
function summaryOf(home, eventsBuf) {
  let roster = {}; try { roster = JSON.parse(readFileSync(join(home, 'org', 'roster.json'), 'utf8')); } catch { /* reported by the caller */ }
  const agents = Array.isArray(roster.agents) ? roster.agents : [];
  return {
    company: String(roster.company ?? ''), founder: String(roster.ceo?.name ?? roster.ceo?.id ?? ''),
    departments: Array.isArray(roster.departments) ? roster.departments.length : 0, agents: agents.length,
    executives: agents.filter((a) => a.level === 'executive').length, managers: agents.filter((a) => a.level === 'manager').length, employees: agents.filter((a) => a.level === 'employee').length,
    events: eventsBuf ? countLines(eventsBuf) : 0,
  };
}

/**
 * Write the export. `extra` is [{ name: 'app/…', abs }] from the app (sign-in file, engine history).
 * Returns { file, bytes, files, summary, left }.
 */
export function exportWorkspace({ home, out, extra = [], app = {}, now = new Date() }) {
  const plan = planExport(home); home = plan.home;
  const total = plan.files.reduce((n, f) => n + f.size, 0);
  if (plan.files.length > LIMITS.files) throw new Error(`this company has ${plan.files.length} files, more than one export holds`);
  if (total > LIMITS.totalBytes) throw new Error('this company is larger than one export holds (3 GB)');
  out = resolve(out); mkdirSync(dirname(out), { recursive: true });
  const part = `${out}.part-${randomBytes(4).toString('hex')}`;
  const z = zipWriter(part); const files = []; const appFiles = []; let eventsBuf = null;
  try {
    for (const f of plan.files) {
      let data; try { data = readFileSync(f.abs); } catch (e) { plan.left.push({ path: f.rel, why: `could not be read (${e.code ?? e.message})` }); continue; }
      // The record is appended to while the app runs: keep whole lines only, so a line cut mid-write never travels.
      if (f.rel === 'state/events.jsonl') { const cut = data.lastIndexOf(10); data = cut < 0 ? Buffer.alloc(0) : data.subarray(0, cut + 1); eventsBuf = data; }
      z.add(`home/${f.rel}`, data, { mode: f.mode, mtime: f.mtime });
      files.push({ path: f.rel, size: data.length, sha256: sha(data), mode: f.mode, mtime: f.mtime });
    }
    for (const x of extra) {
      if (!/^app\/[A-Za-z0-9._/-]+$/.test(x.name) || x.name.includes('..')) continue;
      let data; try { data = readFileSync(x.abs); } catch { continue; }
      z.add(x.name, data, { mode: 0o600 });
      appFiles.push({ path: x.name, size: data.length, sha256: sha(data), note: x.note ?? null });
    }
    const manifest = {
      format: FORMAT, version: FORMAT_VERSION, createdAt: now.toISOString(), app: { name: 'Switchyard', version: app.version ?? null, core: app.core ?? null },
      home, homeTilde: home.startsWith(homedir() + sep) ? `~/${posix(home.slice(homedir().length + 1))}` : null,
      summary: summaryOf(home, eventsBuf), tops: [...new Set(files.map((f) => f.path.split('/')[0]))].sort(),
      files, dirs: plan.dirs, appFiles, leftOut: plan.left,
    };
    z.add(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 1) + '\n'));
    const done = z.end();
    if (existsSync(out)) throw new Error(`a file is already at ${out}`);
    renameSync(part, out);
    return { file: out, bytes: done.bytes, files: files.length, appFiles: appFiles.length, summary: manifest.summary, left: plan.left, total };
  } catch (e) { z.abort(); throw e; }
}

// ------------------------------------------------------------------ reading an export
const safe = (p) => typeof p === 'string' && p.length > 0 && p.length < 1000 && !p.startsWith('/') && !p.includes('\\') && !p.includes('\0') && !/^[A-Za-z]:/.test(p) && p.split('/').every((s) => s && s !== '.' && s !== '..');

/** Is this file a Switchyard export? Cheap: looks for the manifest name in the zip's index. Never throws. */
export function isExport(file) {
  try { const buf = readFileSync(file); return readZip(buf, { maxEntries: 70_000 }).some((e) => e.name === MANIFEST); } catch { return false; }
}

function open(file) {
  const st = statSync(file); if (st.size > 4 * 1024 * 1024 * 1024) throw new Error('this file is too large to be a Switchyard export');
  const buf = readFileSync(file);
  const entries = new Map(); for (const e of readZip(buf, { maxEntries: 70_000 })) if (!e.dir) entries.set(e.name, e);
  const me = entries.get(MANIFEST); if (!me) throw new Error('this zip is not a Switchyard export (it has no export list)');
  if (me.link || me.locked) throw new Error('this export is damaged');
  let m; try { m = JSON.parse(me.read(64 * 1024 * 1024).toString('utf8')); } catch { throw new Error('this export\'s list cannot be read'); }
  if (m?.format !== FORMAT) throw new Error('this zip is not a Switchyard export');
  if (!(m.version >= 1 && m.version <= FORMAT_VERSION)) throw new Error(`this export was made by a newer Switchyard (format ${m.version}); update the app first`);
  if (!Array.isArray(m.files) || !m.files.length) throw new Error('this export lists no files');
  return { m, entries };
}

/** The export's own description, for the screen that asks before restoring. Checks the list, not the contents. */
export function inspectExport(file) {
  const { m, entries } = open(file);
  const missing = m.files.filter((f) => !safe(f.path) || !entries.has(`home/${f.path}`)).length;
  return {
    file, createdAt: m.createdAt, app: m.app ?? null, home: m.home, homeTilde: m.homeTilde ?? null, summary: m.summary ?? {}, tops: m.tops ?? [],
    files: m.files.length, bytes: m.files.reduce((n, f) => n + (Number(f.size) || 0), 0), appFiles: (m.appFiles ?? []).map((f) => f.path),
    leftOut: (m.leftOut ?? []).slice(0, 200), problems: missing ? [`${missing} listed file${missing === 1 ? ' is' : 's are'} missing from the zip`] : [],
  };
}

// Text we are willing to re-point at a new folder: by name, and only when it really is text.
const TEXTY = /\.(md|markdown|txt|json|jsonl|ya?ml|toml|sh|zsh|bash|mjs|cjs|js|ts|tsx|py|rb|html?|css|csv|env\.example|service|timer|plist|ini|conf|cfg)$/i;
const isText = (rel, buf) => (TEXTY.test(rel) || !rel.split('/').pop().includes('.')) && buf.length < 8 * 1024 * 1024 && !buf.subarray(0, 8192).includes(0);
// Run logs and past conversations are transcripts: what they say happened at the old folder stays as written. The record
// itself is re-pointed, because it holds live links (where a deliverable is) that must keep opening.
const HISTORY = /^state\/(runs\/|assistant\/)/;

function repoint(buf, pairs) {
  let s = buf.toString('utf8'); if (Buffer.from(s, 'utf8').length !== buf.length) return null;   // not clean UTF-8: leave it be
  let n = 0;
  for (const [from, to] of pairs) { if (!s.includes(from)) continue; const parts = s.split(from); n += parts.length - 1; s = parts.join(to); }
  return n ? { buf: Buffer.from(s, 'utf8'), n } : null;
}

/**
 * Bring an export back into `home`, which must not hold a company. Every listed file is checked first; nothing is
 * written if any check fails. `launcher(home)` returns the text of bin/switchyard for this install (the exported one
 * pointed at the old install). `appDir` receives the app's own files under <appDir>/… for the caller to place.
 * Returns { home, written, kept, moved, repointed, summary, appFiles, from }.
 */
export function restoreWorkspace({ file, home, launcher = null, appDir = null, onProgress = null }) {
  home = resolve(home);
  if (existsSync(join(home, 'org', 'roster.json'))) throw new Error('this folder already holds a company; a restore needs an empty Switchyard');
  const { m, entries } = open(file);
  // 1. check everything before touching the disk
  const seen = new Set(); const ready = [];
  for (const f of m.files) {
    if (!safe(f.path)) throw new Error(`the export lists an unsafe path (${String(f.path).slice(0, 80)})`);
    if (seen.has(f.path.toLowerCase())) throw new Error(`the export lists ${f.path} twice`); seen.add(f.path.toLowerCase());
    const e = entries.get(`home/${f.path}`); if (!e) throw new Error(`the export is missing ${f.path}`);
    if (e.link || e.locked) throw new Error(`the export holds a link or a locked entry (${f.path})`);
    if (!(Number.isInteger(f.size) && f.size >= 0 && f.size <= LIMITS.fileBytes) || e.size !== f.size) throw new Error(`${f.path} is not the size the export lists`);
    const data = e.read(f.size + 1);
    if (data.length !== f.size || sha(data) !== f.sha256) throw new Error(`${f.path} does not match the export's list (the file is damaged or was changed)`);
    ready.push({ f, data });
  }
  const top = (p) => p.split('/')[0];
  if (!ready.some((r) => r.f.path === 'org/roster.json')) throw new Error('the export holds no company (no roster)');
  // 2. re-point mentions of the old folder when the company lands somewhere else
  const from = typeof m.home === 'string' ? m.home : null; const moved = Boolean(from) && resolve(from) !== home;
  const tops = [...new Set(m.files.map((f) => top(f.path)))];
  const pairs = moved ? tops.flatMap((t) => [[`${from}/${t}`, `${home}/${t}`], ...(m.homeTilde ? [[`${m.homeTilde}/${t}`, `${home}/${t}`]] : [])]) : [];
  let repointed = 0, repointedFiles = 0;
  if (moved) for (const r of ready) {
    if (HISTORY.test(r.f.path) || !isText(r.f.path, r.data)) continue;
    const x = repoint(r.data, pairs); if (x) { r.data = x.buf; repointed += x.n; repointedFiles++; }
  }
  // 3. write: the roster last, so a restore that stops half way leaves a folder that still asks to be set up
  mkdirSync(home, { recursive: true });
  const aside = join(home, `.before-restore-${Date.now().toString(36)}`); let written = 0, kept = 0, movedAside = 0;
  const order = ready.filter((r) => r.f.path !== 'org/roster.json').concat(ready.filter((r) => r.f.path === 'org/roster.json'));
  for (const d of m.dirs ?? []) if (safe(d)) mkdirSync(join(home, ...d.split('/')), { recursive: true });
  let i = 0;
  for (const { f, data } of order) {
    const p = join(home, ...f.path.split('/'));
    if (!resolve(p).startsWith(home + sep)) throw new Error('a path leaves the folder');
    let body = data, mode = f.mode === 0o755 ? 0o755 : 0o644;
    if (f.path === 'bin/switchyard' && launcher) { const text = launcher(home); if (text) { body = Buffer.from(text, 'utf8'); mode = 0o755; } }
    mkdirSync(dirname(p), { recursive: true });
    let st = null; try { st = lstatSync(p); } catch { /* new */ }
    if (st) {
      if (st.isFile() && st.size === body.length && sha(readFileSync(p)) === sha(body)) { kept++; if (onProgress && ++i % 200 === 0) onProgress(i, order.length); continue; }
      const to = join(aside, ...f.path.split('/')); mkdirSync(dirname(to), { recursive: true }); renameSync(p, to); movedAside++;
    }
    writeFileSync(p, body, { flag: 'wx', mode }); chmodSync(p, mode);
    if (Number.isFinite(f.mtime) && f.mtime > 0) { try { utimesSync(p, new Date(f.mtime), new Date(f.mtime)); } catch { /* the time is a nicety */ } }
    written++; if (onProgress && ++i % 200 === 0) onProgress(i, order.length);
  }
  // 4. the app's own files go to a holding folder; the app decides what it can use on this computer
  const appFiles = [];
  if (appDir) for (const a of m.appFiles ?? []) {
    if (!safe(a.path) || !a.path.startsWith('app/')) continue;
    const e = entries.get(a.path); if (!e || e.link || e.locked || e.size !== a.size) continue;
    const data = e.read(a.size + 1); if (sha(data) !== a.sha256) continue;
    const p = join(appDir, ...a.path.slice(4).split('/')); if (!resolve(p).startsWith(resolve(appDir) + sep)) continue;
    mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data, { mode: 0o600 }); appFiles.push(a.path);
  }
  const receipt = { restoredAt: new Date().toISOString(), from: { file, createdAt: m.createdAt, home: from, app: m.app ?? null }, home, written, kept, movedAside, repointed, repointedFiles };
  try { mkdirSync(join(home, 'state'), { recursive: true }); writeFileSync(join(home, 'state', 'restore.json'), JSON.stringify(receipt, null, 1) + '\n'); } catch { /* a receipt only */ }
  return { ...receipt, summary: m.summary ?? {}, appFiles, aside: movedAside ? aside : null };
}

/** Compare a folder with an export, file by file. Returns { same, differ: [...], missing: [...] } (paths, capped). */
// Two texts are the same but for re-pointed mentions when pointing every old mention of `orig` at the new folder gives `now`.
function sameBut(now, orig, pairs) { if (!orig) return false; const x = repoint(orig, pairs); return Boolean(x) && x.buf.equals(now); }

export function verifyAgainst({ file, home, ignore = (p) => p === 'bin/switchyard' || p === 'state/restore.json' }) {
  const { m, entries } = open(file); home = resolve(home); const differ = [], missing = []; let same = 0, repointed = 0;
  const readOriginal = (f) => { try { return entries.get(`home/${f.path}`).read(f.size + 1); } catch { return null; } };
  const from = typeof m.home === 'string' ? m.home : null; const tops = [...new Set(m.files.map((f) => f.path.split('/')[0]))];
  const moved = from && resolve(from) !== home;
  const pairs = moved ? tops.flatMap((t) => [[`${from}/${t}`, `${home}/${t}`]]) : [];
  const tilde = moved && m.homeTilde ? tops.flatMap((t) => [[`${m.homeTilde}/${t}`, `${home}/${t}`]]) : [];
  for (const f of m.files) {
    if (ignore(f.path)) continue;
    const p = join(home, ...f.path.split('/'));
    let data; try { data = readFileSync(p); } catch { missing.push(f.path); continue; }
    if (data.length === f.size && sha(data) === f.sha256) { same++; continue; }
    // restored into another folder: the only allowed difference is the old folder's path pointed at the new one
    if (pairs.length && !HISTORY.test(f.path) && isText(f.path, data)) { const back = repoint(data, pairs.map(([a, b]) => [b, a])); if (back && sha(back.buf) === f.sha256) { same++; repointed++; continue; }
      // a file may name the old folder both in full and from the home folder (~/…): accept it when every place the two differ is such a mention
      if (tilde.length && sameBut(data, readOriginal(f), [...pairs, ...tilde])) { same++; repointed++; continue; } }
    differ.push(f.path);
  }
  return { same, repointed, differ: differ.slice(0, 500), differCount: differ.length, missing: missing.slice(0, 500), missingCount: missing.length, listed: m.files.length };
}

export const _readlink = readlinkSync;   // kept for tests that build odd folders
