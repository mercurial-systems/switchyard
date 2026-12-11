// core/drive.mjs — the company's own computer: one folder (<home>/drive) that the agents live in.
//   drive/desks/<agent>   that agent's own files (only they write here)
//   drive/shared          files every agent may write and the founder sees
//   drive/imports/<id>    what the founder brought in (reference: agents read it, never change it)
//   drive/browser         pictures and pages the agents' browser saved
// Nothing here is a second machine: it is a folder the runs are fenced into. Every path a caller gives is checked to
// stay inside it, and links are never followed out of it.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

export const driveRoot = (home) => join(home, 'drive');
export const drivePaths = (home, agentId = null) => ({
  root: driveRoot(home), shared: join(driveRoot(home), 'shared'), imports: join(driveRoot(home), 'imports'), browser: join(driveRoot(home), 'browser'),
  desk: agentId && /^[a-z0-9][a-z0-9-]{0,63}$/.test(agentId) ? join(driveRoot(home), 'desks', agentId) : null,
});
/** Make the drive (and one agent's desk). Returns its paths. */
export function ensureDrive(home, agentId = null) {
  const p = drivePaths(home, agentId);
  for (const d of [p.shared, p.imports, p.browser, p.desk]) if (d) mkdirSync(d, { recursive: true });
  return p;
}
/** A path inside the drive, or a thrown plain reason. `rel` is relative to the drive ('' = its top). */
export function insideDrive(home, rel = '') {
  const root = driveRoot(home);
  const abs = resolve(root, String(rel ?? '').replace(/^[/\\]+/, ''));
  if (abs !== root && !abs.startsWith(root + sep)) throw new Error('that path is outside the drive');
  if (existsSync(abs)) {
    const real = realpathSync(abs), realRoot = existsSync(root) ? realpathSync(root) : root;
    if (real !== realRoot && !real.startsWith(realRoot + sep)) throw new Error('that path leads outside the drive');
  }
  return { abs, rel: relative(root, abs).split(sep).join('/') };
}
const TEXT = new Set(['.md', '.markdown', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.toml', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.xml', '.sql', '.sh', '.log', '.rst', '.ini', '.rb', '.go', '.rs', '.java', '.c', '.h', '.swift', '.sol']);
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp' };
/** One folder of the drive: [{ name, path, dir, size, mtime, kind }], folders first. */
export function listDrive(home, rel = '') {
  const { abs, rel: clean } = insideDrive(home, rel);
  if (!existsSync(abs)) return { path: clean, entries: [] };
  const entries = [];
  for (const name of readdirSync(abs).sort((a, b) => a.localeCompare(b))) {
    if (name.startsWith('.') || name.endsWith('.tmp')) continue;
    let st; try { st = lstatSync(join(abs, name)); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    const ext = extname(name).toLowerCase();
    entries.push({ name, path: clean ? `${clean}/${name}` : name, dir: st.isDirectory(), size: st.isDirectory() ? null : st.size, mtime: st.mtimeMs, kind: st.isDirectory() ? 'folder' : IMAGE[ext] ? 'image' : TEXT.has(ext) ? 'text' : 'file' });
    if (entries.length >= 2000) break;
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir));
  return { path: clean, entries };
}
/** A file of the drive for showing: text (up to 400 KB) or a picture (up to 12 MB) as a data address. Nothing else opens. */
export function openDriveFile(home, rel) {
  const { abs, rel: clean } = insideDrive(home, rel);
  const st = statSync(abs); if (!st.isFile()) throw new Error('not a file');
  const ext = extname(abs).toLowerCase();
  if (IMAGE[ext]) { if (st.size > 12 * 1048576) throw new Error('too large to show'); return { path: clean, kind: 'image', size: st.size, data: `data:${IMAGE[ext]};base64,${readFileSync(abs).toString('base64')}` }; }
  if (TEXT.has(ext) || !ext) { const buf = readFileSync(abs).subarray(0, 400_000); return { path: clean, kind: 'text', size: st.size, text: buf.toString('utf8'), cut: st.size > 400_000 }; }
  return { path: clean, kind: 'file', size: st.size };
}
/** How much the drive holds: { files, bytes } (stops counting at 20,000 files). */
export function driveUsage(home) {
  let files = 0, bytes = 0;
  const walk = (dir, depth) => {
    if (depth > 12 || files > 20_000) return;
    let names; try { names = readdirSync(dir); } catch { return; }
    for (const n of names) { let st; try { st = lstatSync(join(dir, n)); } catch { continue; } if (st.isSymbolicLink()) continue; if (st.isDirectory()) walk(join(dir, n), depth + 1); else { files++; bytes += st.size; } }
  };
  walk(driveRoot(home), 0);
  return { files, bytes };
}
