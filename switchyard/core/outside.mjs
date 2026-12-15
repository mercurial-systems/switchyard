/**
 * Outside work: what the founder did in their own agent apps (Claude Code, Codex, Cursor, Gemini) on this computer,
 * brought onto the company's record so everyone is on the same page: the window, the messaging apps, the agents.
 *
 * Those apps keep every session as a file in the founder's home folder. Switchyard reads the sessions that ran in the
 * folders the founder says belong to this startup (never its own agents' runs), boils each down to what was asked,
 * what the agent said it did, the files it changed and what it shipped, and then asks one question of the open tasks:
 * which are done now, which are out of date, which moved, and what new work was left open. The answer is a list of
 * proposed changes; each is applied as the founder (toEvents), on their click or, if they choose, on its own.
 *
 * Reading is local and read-only. The one thing that leaves the files is the digest, to the founder's own model.
 * State: <state>/outside/state.json (folders, how far each session file was read) and review.json (the proposals).
 */
import { existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { sigWords } from './known.mjs';

export const SOURCES = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini' };
const OPEN = (t) => !['done', 'cancelled'].includes(t.status);
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const st = (f) => { try { return statSync(f); } catch { return null; } };
const jsonOr = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) ?? d; } catch { return d; } };
const QUIET_MS = 120_000;   // a session written to in the last two minutes is still being worked in: read it next time

// ---------------------------------------------------------------- where each app keeps its sessions
/** Every place a source may keep sessions on this computer: { claude: [dirs], codex: [dirs], cursor: [dirs], gemini: [dirs] }. */
export function sessionRoots(env = process.env, h = homedir()) {
  const claude = new Set([join(h, '.claude', 'projects')]);
  if (env.CLAUDE_CONFIG_DIR) claude.add(join(env.CLAUDE_CONFIG_DIR, 'projects'));
  // the desktop apps keep their own copy of Claude Code's folder
  for (const base of [join(h, 'Library', 'Application Support'), env.APPDATA, join(h, '.config')].filter(Boolean))
    for (const d of ls(base)) if (d.isDirectory() && /^Claude/i.test(d.name)) claude.add(join(base, d.name, 'claude-config', 'projects'));
  return {
    claude: [...claude].filter(existsSync),
    codex: [join(env.CODEX_HOME || join(h, '.codex'), 'sessions')].filter(existsSync),
    cursor: [join(h, '.cursor', 'projects')].filter(existsSync),
    gemini: [join(h, '.gemini', 'tmp')].filter(existsSync),
  };
}
const slugClaude = (p) => resolve(p).replace(/[^a-zA-Z0-9]/g, '-');
const slugCursor = (p) => resolve(p).replace(/^[\\/]/, '').replace(/[^a-zA-Z0-9]/g, '-');
const inside = (p, dir) => { if (!p || !dir) return false; const a = resolve(p), b = resolve(dir); return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep); };
/** A slug back to the folder it names, by walking the real folders ("-Users-me-my-app" is /Users/me/my-app, not /Users/me/my/app). */
export function unslug(slug, root = sep) {
  const parts = String(slug).replace(/^-/, '').split('-'); if (!parts.length) return null;
  const walk = (dir, i, depth) => {
    if (i >= parts.length) return dir; if (depth > 40) return null;
    const names = new Map(ls(dir).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => [d.name.replace(/[^a-zA-Z0-9]/g, '-'), d.name]));
    for (let j = parts.length; j > i; j--) {   // the longest name first: "my-app" before "my"
      const real = names.get(parts.slice(i, j).join('-')); if (!real) continue;
      const got = walk(join(dir, real), j, depth + 1); if (got) return got;
    }
    return null;
  };
  return walk(root, 0, 0);
}

/**
 * The session files touched since `since` (ms). folders: only sessions that ran in one of them (a quick test on the
 * folder's name where the app names its files after it); null for all of them (the folder picker).
 * -> [{ source, file, mtimeMs, size, cwd? }]
 */
export function findSessions({ since = 0, folders = null, roots = sessionRoots() } = {}) {
  const out = []; const add = (source, file, extra = {}) => { const s = st(file); if (s && s.isFile() && s.mtimeMs >= since && s.size > 0) out.push({ source, file, mtimeMs: s.mtimeMs, size: s.size, ...extra }); };
  for (const root of roots.claude ?? []) {
    const want = folders?.map(slugClaude);
    for (const d of ls(root)) { if (!d.isDirectory()) continue; if (want && !want.some((w) => d.name === w || d.name.startsWith(`${w}-`))) continue;
      for (const f of ls(join(root, d.name))) if (f.isFile() && f.name.endsWith('.jsonl')) add('claude', join(root, d.name, f.name), { slug: d.name }); }
  }
  for (const root of roots.cursor ?? []) {
    const want = folders?.map(slugCursor);
    for (const d of ls(root)) { if (!d.isDirectory()) continue; if (want && !want.some((w) => d.name === w || d.name.startsWith(`${w}-`))) continue;
      const tdir = join(root, d.name, 'agent-transcripts');
      for (const s of ls(tdir)) { if (s.isFile() && s.name.endsWith('.jsonl')) add('cursor', join(tdir, s.name), { slug: d.name }); else if (s.isDirectory()) for (const f of ls(join(tdir, s.name))) if (f.isFile() && f.name.endsWith('.jsonl')) add('cursor', join(tdir, s.name, f.name), { slug: d.name }); } }
  }
  for (const root of roots.codex ?? []) {
    const day = (ms) => new Date(ms - 86_400_000).toISOString().slice(0, 10).replace(/-/g, '/');   // a day of slack for time zones
    const from = since ? day(since) : '';
    for (const y of ls(root)) for (const m of ls(join(root, y.name))) for (const d of ls(join(root, y.name, m.name))) {
      if (!d.isDirectory() || `${y.name}/${m.name}/${d.name}` < from) continue;
      for (const f of ls(join(root, y.name, m.name, d.name))) if (f.isFile() && /^rollout-.*\.jsonl$/.test(f.name)) add('codex', join(root, y.name, m.name, d.name, f.name));
    }
  }
  for (const root of roots.gemini ?? []) {
    const map = jsonOr(join(root, '..', 'projects.json'), {}).projects ?? {}; const byName = new Map(Object.entries(map).map(([p, n]) => [n, p]));
    for (const d of ls(root)) { if (!d.isDirectory()) continue; const cwd = byName.get(d.name) ?? null;
      if (folders && !(cwd && folders.some((f) => inside(cwd, f)))) continue;
      for (const f of ls(join(root, d.name, 'chats'))) if (f.isFile() && /\.jsonl?$/.test(f.name)) add('gemini', join(root, d.name, 'chats', f.name), { cwd }); }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

// ---------------------------------------------------------------- one session, read
const NOTABLE = /\bgit\s+(commit|push|merge|tag|revert)\b|\bgh\s+(pr|release|issue)\b|\b(deploy|release|publish|rollback|migrate)\b|\bwrangler\b|\bsystemctl\s+(re)?start\b|\bnpm\s+run\s+(dist|build|deploy)\b|\bcargo\s+(build|test)\b|\b(npm|pnpm|yarn)\s+test\b|\bpytest\b/i;
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit_file', 'write_file', 'search_replace', 'replace', 'create_file', 'apply_patch', 'str_replace_editor']);
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b?.type === 'text' || b?.type === 'input_text' || b?.type === 'output_text' || (b?.text && !b.type) ? b.text ?? '' : '')).filter(Boolean).join('\n') : c?.text ?? '');
/** What the founder typed, without what the app wrapped around it; '' when the "message" is the app's own (a reminder, a tool result, a command echo). */
export function humanText(raw) {
  let t = String(raw ?? '');
  const q = /<user_query>([\s\S]*?)<\/user_query>/.exec(t); if (q) t = q[1];
  t = t.replace(/<(system-reminder|environment_context|user_instructions|local-command-stdout|local-command-stderr|command-message|command-args|task-notification|ide_selection|ide_opened_file|attached_files|context|pasted_content[^>]*)>[\s\S]*?<\/\1>/g, ' ').replace(/<command-name>[\s\S]*?<\/command-name>/g, ' ').trim();
  if (!t || /^(Caveat: The messages below|\[Request interrupted|<local-command|This session is being continued from a previous conversation)/.test(t)) return '';
  return t;
}
function readLines(file, fromByte = 0, max = 48 * 1024 * 1024) {
  const s = st(file); if (!s) return { lines: [], end: 0 };
  let start = Math.min(fromByte, s.size); if (s.size - start > max) start = s.size - max;   // a huge file: its latest part
  const buf = Buffer.alloc(s.size - start); const fd = openSync(file, 'r'); try { readSync(fd, buf, 0, buf.length, start); } finally { closeSync(fd); }
  let raw = buf, base = start;
  if (start > 0 && start !== fromByte) { const nl = raw.indexOf(10); raw = raw.subarray(nl + 1); base += nl + 1; }   // started mid-line: from the next one
  const cut = raw.lastIndexOf(10);   // a last line still being written waits for next time
  if (cut < 0) return { lines: [], end: base };
  return { lines: raw.subarray(0, cut).toString('utf8').split('\n'), end: base + cut + 1 };
}
/**
 * One session as turns: what the founder asked, then what the agent said and did until the next ask.
 * fromByte: read only what was written after it. since: drop turns before it (ms) where the app stamps its lines.
 * -> { source, file, id, cwd, title, turns: [{ at, ask, said: [text], files: [path], ran: [command] }], end, updatedAt }
 */
export function readSession(ref, { fromByte = 0, since = 0 } = {}) {
  const { lines, end } = readLines(ref.file, fromByte);
  const s = { source: ref.source, file: ref.file, id: basename(ref.file).replace(/\.jsonl?$/, ''), cwd: ref.cwd ?? null, title: null, turns: [], end, updatedAt: new Date(ref.mtimeMs ?? Date.now()).toISOString() };
  let turn = null;
  const ask = (text, at) => { const t = humanText(text); if (!t) return; turn = { at: at ?? null, ask: t, said: [], files: [], ran: [] }; s.turns.push(turn); };
  const say = (text) => { const t = String(text ?? '').trim(); if (!t) return; if (!turn) { turn = { at: null, ask: '', said: [], files: [], ran: [] }; s.turns.push(turn); } turn.said.push(t); };
  const did = (name, input) => {
    if (!turn) return; let a = input; if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = { command: a }; } } a ??= {};
    const cmd = Array.isArray(a.command) ? a.command.join(' ') : a.command ?? a.cmd ?? a.script ?? null;
    if (cmd && /\*\*\* (Update|Add|Delete) File: /.test(cmd)) { for (const m of cmd.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)) turn.files.push(m[1].trim()); return; }
    if (EDITS.has(name)) { const p = a.file_path ?? a.path ?? a.target_file ?? a.notebook_path ?? a.filePath; if (p) turn.files.push(String(p)); if (typeof a.input === 'string') for (const m of a.input.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)) turn.files.push(m[1].trim()); return; }
    if (cmd && NOTABLE.test(cmd)) turn.ran.push(clip(cmd, 200));
  };
  if (ref.source === 'gemini' && ref.file.endsWith('.json')) { const j = jsonOr(ref.file, {}); for (const m of j.messages ?? []) (m.type === 'user' ? ask : say)(textOf(m.content ?? m.parts), m.timestamp); }
  else for (const line of lines) {
    if (!line) continue; let j; try { j = JSON.parse(line); } catch { continue; }
    if (ref.source === 'claude') {
      if (j.isSidechain || j.isMeta) continue;
      if (j.cwd) s.cwd = j.cwd;
      if (j.type === 'summary' && j.summary) s.title = j.summary; else if ((j.type === 'ai-title' || j.type === 'custom-title') && (j.title ?? j.aiTitle ?? j.customTitle)) s.title = j.title ?? j.aiTitle ?? j.customTitle;
      const c = j.message?.content;
      if (j.type === 'user') { if (j.origin?.kind && j.origin.kind !== 'human') continue; if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) continue; ask(textOf(c), j.timestamp); }
      else if (j.type === 'assistant' && Array.isArray(c)) for (const b of c) { if (b?.type === 'text') say(b.text); else if (b?.type === 'tool_use') did(b.name, b.input); }
    } else if (ref.source === 'codex') {
      const p = j.payload ?? j;
      if (j.type === 'session_meta' || (p.cwd && p.id && !p.role)) { if (p.cwd) s.cwd = p.cwd; if (p.id) s.id = p.id; continue; }
      if (j.type === 'turn_context' && p.cwd) { s.cwd = p.cwd; continue; }
      if (j.type === 'event_msg') continue;   // the same words again, as events
      if (p.type === 'message' && p.role === 'user') ask(textOf(p.content), j.timestamp);
      else if (p.type === 'message' && p.role === 'assistant') say(textOf(p.content));
      else if (p.type === 'function_call' || p.type === 'local_shell_call' || p.type === 'custom_tool_call') did(p.name ?? 'shell', p.arguments ?? p.action ?? p.input);
    } else if (ref.source === 'cursor') {
      const role = j.role ?? j.message?.role; const c = j.message?.content ?? j.content;
      if (role === 'user') ask(textOf(c), j.timestamp ?? null);
      else if (role === 'assistant') { if (Array.isArray(c)) for (const b of c) { if (b?.type === 'tool_use') did(b.name, b.input); } say(textOf(c)); }
    } else if (ref.source === 'gemini') {
      if (j.sessionId && j.startTime) continue;
      const role = j.type ?? j.role; const c = j.content ?? j.parts ?? j.message;
      if (role === 'user') ask(textOf(c), j.timestamp); else if (role === 'gemini' || role === 'model' || role === 'assistant') say(textOf(c));
    }
  }
  if (!s.cwd && ref.slug) s.cwd = unslug(ref.slug);
  if (since) s.turns = s.turns.filter((t) => !t.at || Date.parse(t.at) >= since);
  s.turns = s.turns.filter((t) => t.ask || t.said.length);
  s.title ??= clip(s.turns.find((t) => t.ask)?.ask ?? '', 70) || null;
  const last = [...s.turns].reverse().find((t) => t.at); if (last) s.updatedAt = last.at;
  return s;
}

/**
 * A session boiled down for the question "what changed for the company": the asks, what the agent reported at the end
 * of each, the files it changed and what it ran that ships. About `budget` characters; the latest turns win.
 */
export function digest(s, budget = 2600) {
  const turns = s.turns.slice(-8); const per = Math.max(260, Math.floor((budget - 300) / Math.max(1, turns.length)));
  const files = [...new Set(s.turns.flatMap((t) => t.files))]; const ran = [...new Set(s.turns.flatMap((t) => t.ran))];
  const short = (p) => (s.cwd && inside(p, s.cwd) ? p.slice(resolve(s.cwd).length + 1) : p.split(/[\\/]/).slice(-3).join('/'));
  const out = [];
  for (const t of turns) {
    if (t.ask) out.push(`Founder: ${clip(t.ask, Math.floor(per * 0.4))}`);
    const end = t.said.at(-1); if (end) out.push(`Agent, at the end: ${clip(end, Math.floor(per * 0.6))}`);
  }
  if (s.turns.length > turns.length) out.unshift(`(${s.turns.length - turns.length} earlier exchanges left out)`);
  if (files.length) out.push(`Files changed (${files.length}): ${files.slice(-14).map(short).join(', ')}${files.length > 14 ? ', …' : ''}`);
  if (ran.length) out.push(`Ran: ${ran.slice(-6).map((c) => clip(c, 110)).join(' | ')}`);
  return out.join('\n');
}

// ---------------------------------------------------------------- what is kept
export const outsidePaths = ({ stateDir }) => { const dir = join(stateDir, 'outside'); return { dir, state: join(dir, 'state.json'), review: join(dir, 'review.json'), latest: join(dir, 'latest.md') }; };
const put = (f, o) => { writeFileSync(f + '.tmp', typeof o === 'string' ? o : JSON.stringify(o, null, 1)); renameSync(f + '.tmp', f); };
/** { on, folders, auto, days, files: { [file]: bytes read }, lastSyncAt, lastCheckAt } */
export function readState(loc) { const s = jsonOr(outsidePaths(loc).state, {}); return { on: s.on !== false, folders: Array.isArray(s.folders) ? s.folders : [], auto: Boolean(s.auto), days: [7, 14, 30, 60].includes(s.days) ? s.days : 14, files: s.files && typeof s.files === 'object' ? s.files : {}, lastSyncAt: s.lastSyncAt ?? null, lastCheckAt: s.lastCheckAt ?? null, by: s.by ?? null }; }
export function writeState(loc, s) { const p = outsidePaths(loc); mkdirSync(p.dir, { recursive: true }); put(p.state, s); }
export const readReview = (loc) => { const r = jsonOr(outsidePaths(loc).review, null); return r && Array.isArray(r.items) ? r : { at: null, summary: '', sessions: [], items: [] }; };
export function writeReview(loc, r) { const p = outsidePaths(loc); mkdirSync(p.dir, { recursive: true }); put(p.review, r); }

/** The folders the founder's agents worked in, the busiest lately first: what the folder picker offers. */
export function activeFolders({ days = 30, roots = sessionRoots(), skip = [] } = {}) {
  const since = Date.now() - days * 86_400_000; const by = new Map();
  for (const ref of findSessions({ since, roots })) {
    let cwd = ref.cwd ?? null;
    if (!cwd && ref.source === 'codex') cwd = readSession(ref).cwd;
    if (!cwd && ref.slug) { const k = `${ref.source}:${ref.slug}`; if (!by.has(k)) by.set(k, { slug: ref.slug }); cwd = (by.get(k).cwd ??= unslug(ref.slug) ?? ''); }
    if (!cwd || skip.some((x) => inside(cwd, x))) continue;
    const e = by.get(cwd) ?? { folder: cwd, sessions: 0, lastAt: 0, sources: new Set() }; e.folder = cwd; e.sessions++; e.lastAt = Math.max(e.lastAt, ref.mtimeMs); e.sources.add(ref.source); by.set(cwd, e);
  }
  return [...by.values()].filter((e) => e.folder && e.sessions).map((e) => ({ folder: e.folder, name: basename(e.folder), sessions: e.sessions, lastAt: new Date(e.lastAt).toISOString(), sources: [...e.sources] }))
    .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)).slice(0, 60);
}

/**
 * What is new since the last look, in the founder's folders and not from Switchyard's own agents (skip: their folders).
 * A session still being written to waits. -> { sessions: [read session], files: { [file]: bytes }, waiting: n }
 */
export function gather(loc, { state = readState(loc), roots = sessionRoots(), skip = [], now = Date.now(), max = 240 } = {}) {
  const first = !state.lastSyncAt; const since = first ? now - state.days * 86_400_000 : Date.parse(state.lastSyncAt) - 3_600_000;
  const files = { ...state.files }; const sessions = []; let waiting = 0;
  for (const ref of findSessions({ since, folders: state.folders, roots })) {
    const read = files[ref.file] ?? 0; if (ref.size <= read) continue;
    if (now - ref.mtimeMs < QUIET_MS) { waiting++; continue; }
    const s = readSession(ref, { fromByte: read, since: read ? 0 : since });
    files[ref.file] = s.end || ref.size;
    if (!s.cwd || !state.folders.some((f) => inside(s.cwd, f)) || skip.some((x) => inside(s.cwd, x))) continue;
    if (s.turns.some((t) => t.said.length || t.files.length)) sessions.push(s);   // a session where nothing was answered says nothing
  }
  sessions.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return { sessions: sessions.slice(0, max), files, waiting, first };
}

// ---------------------------------------------------------------- the question, and its answer
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 16).replace('T', ' ') + 'Z'; };
export const sessionLabel = (s) => `${SOURCES[s.source] ?? s.source} in ${basename(s.cwd ?? '') || 'a folder'}`;
/** Everything the model needs: the open tasks, the departments, and each session's digest, numbered. */
export function reconcilePrompt(snap, sessions) {
  const tasks = snap.tasks.filter(OPEN); const dn = (id) => snap.roster.departments.find((d) => d.id === id)?.name ?? id;
  const total = Math.min(90_000, 14_000 + sessions.length * 2600); const each = Math.max(900, Math.floor((total - 6000) / Math.max(1, sessions.length)));
  return `You keep a company's task list true. The founder of ${snap.roster.company || 'this company'} also works directly in coding agents (Claude Code, Codex, Cursor, Gemini) outside the task system. Below are the open tasks, then what happened in those outside sessions since the last check. Decide what changed for the task list. Be strict: act only on what a session plainly shows.

OPEN TASKS (${tasks.length})
${tasks.map((t) => `${t.id} [${t.status}] ${dn(t.department)}: ${clip(t.title, 120)}${t.outcome ? ` — ${clip(t.outcome, 150)}` : ''}`).join('\n') || '(none)'}

DEPARTMENTS (id: name)
${snap.roster.departments.map((d) => `${d.id}: ${d.name}`).join('\n')}

OUTSIDE SESSIONS (${sessions.length})
${sessions.map((s, i) => `--- session ${i + 1}: ${sessionLabel(s)}, ${when(s.updatedAt)}${s.title ? `, "${clip(s.title, 80)}"` : ''}\n${digest(s, each)}`).join('\n\n')}

Answer with one JSON object and nothing else:
{"summary": "two plain sentences for the founder: what they did outside and what it means for the list",
 "items": [
  {"kind": "done", "taskId": "T-…", "why": "what in the session shows it is finished", "session": 1, "sure": true},
  {"kind": "outdated", "taskId": "T-…", "why": "why it no longer applies (replaced, removed, the code it is about is gone)", "session": 1, "sure": false},
  {"kind": "note", "taskId": "T-…", "text": "what moved on this task outside, and what is left", "session": 2, "sure": true},
  {"kind": "new", "department": "<department id>", "title": "…", "outcome": "what done looks like", "done": ["a check"], "why": "the founder asked for it or the agent left it open", "session": 2, "sure": true}
 ]}

Rules:
- "done" only when the session shows the work finished and checked or shipped (tests passed, deployed, merged, verified live). Half done is a "note".
- "outdated" when the session shows the task cannot or should not be done any more. When unsure, leave the task alone.
- "new" only for work that is still open: something the founder asked for that was not finished, or a next step, bug or follow-up the agent named. Never for work already finished. Never one that repeats an open task (then write a "note" on that task).
- "sure": true only when you would stake your name on it; false means the founder should look first.
- A session that has nothing to do with the open tasks and leaves no open work gets no items. An empty list is a fine answer.
- Plain words, no ids in titles, at most 30 items.`;
}
/** The model's answer, checked against the record: unknown tasks and departments dropped, repeats of open tasks dropped. */
export function parseReconcile(text, snap, sessions) {
  const m = /\{[\s\S]*\}/.exec(String(text ?? '').replace(/```(?:json)?/g, '')); let j = null; try { j = m ? JSON.parse(m[0]) : null; } catch { /* not json */ }
  if (!j || !Array.isArray(j.items)) throw new Error('the model did not answer in the form asked');
  const open = new Map(snap.tasks.filter(OPEN).map((t) => [t.id, t])); const items = []; const seen = new Set();
  const dept = (x) => snap.roster.departments.find((d) => d.id === x) ?? snap.roster.departments.find((d) => d.name.toLowerCase() === String(x ?? '').toLowerCase());
  for (const it of j.items.slice(0, 40)) {
    const s = sessions[Number(it.session) - 1] ?? sessions[0]; const from = s ? { source: s.source, folder: basename(s.cwd ?? ''), title: s.title, at: s.updatedAt } : null;
    const base = { sure: it.sure === true, from };
    if (['done', 'outdated', 'note'].includes(it.kind)) {
      const t = open.get(String(it.taskId ?? '').trim()); if (!t) continue;
      const words = clip(it.kind === 'note' ? it.text : it.why, 500); if (!words) continue;
      const key = `${it.kind === 'note' ? 'note' : 'close'}:${t.id}`; if (seen.has(key)) continue; seen.add(key);
      items.push({ ...base, kind: it.kind, taskId: t.id, title: t.title, text: words });
    } else if (it.kind === 'new') {
      const d = dept(it.department); const title = clip(it.title, 110); if (!d || !title) continue;
      const w = sigWords(title); if (!w.size) continue;
      // the same work under other words is already on the list
      if ([...open.values()].some((t) => { const o = sigWords(t.title); let n = 0; for (const x of w) if (o.has(x)) n++; return n >= Math.max(2, Math.ceil(Math.min(w.size, o.size) * 0.75)); })) continue;
      const key = `new:${[...w].sort().join(' ')}`; if (seen.has(key)) continue; seen.add(key);
      items.push({ ...base, kind: 'new', department: d.id, title, outcome: clip(it.outcome || it.why || title, 600), done: [].concat(it.done ?? []).map((x) => clip(x, 200)).filter(Boolean).slice(0, 6), text: clip(it.why, 400) });
    }
  }
  return { summary: clip(j.summary, 500), items };
}
/**
 * Several answers as one (a long look back is read in batches, the latest sessions first): one close per task, no note
 * on a task that is being closed, no new task twice.
 */
export function combine(parts) {
  const items = []; const close = new Set(), note = new Set(), fresh = [];
  for (const it of parts.flatMap((p) => p.items)) {
    if (it.kind === 'new') { const w = sigWords(it.title); if (fresh.some((o) => { let n = 0; for (const x of w) if (o.has(x)) n++; return n >= Math.max(2, Math.ceil(Math.min(w.size, o.size) * 0.75)); })) continue; fresh.push(w); items.push(it); }
    else if (it.kind === 'note') { if (note.has(it.taskId)) continue; note.add(it.taskId); items.push(it); }
    else { if (close.has(it.taskId)) continue; close.add(it.taskId); items.push(it); }
  }
  return { summary: clip(parts.map((p) => p.summary).find(Boolean) ?? '', 600), items: items.filter((it) => it.kind !== 'note' || !close.has(it.taskId)) };
}
/**
 * The tasks nothing has happened to: no change and no word on them in Switchyard for `days`, and none of the outside
 * sessions touched them (touched: task ids something else is being said about). Offered for the founder to retire,
 * never ticked for them. A task that waits on someone (blocked, in review) is not quiet, it is waiting.
 */
export function quietTasks(snap, { days = 10, now = Date.now(), touched = new Set() } = {}) {
  const said = new Map(); for (const m of snap.messages ?? []) { const id = /^task:(.+)$/.exec(m.channel ?? '')?.[1]; if (id && m.at && (said.get(id) ?? '') < m.at) said.set(id, m.at); }
  const out = [];
  for (const t of snap.tasks) {
    if (!['todo', 'in_progress'].includes(t.status) || touched.has(t.id)) continue;
    const last = [t.updatedAt, t.createdAt, said.get(t.id)].filter(Boolean).sort().at(-1); const age = last ? Math.floor((now - Date.parse(last)) / 86_400_000) : 0;
    if (age >= days) out.push({ kind: 'stale', taskId: t.id, title: t.title, sure: false, from: null, quietDays: age, text: `Nothing has happened on this in Switchyard for ${age} days, and none of your outside sessions touched it. Retire it if it no longer matters; leave it if it does.` });
  }
  return out.sort((a, b) => b.quietDays - a.quietDays);
}
/** Without a model: the tasks a session plainly touched, by their words, as notes for the founder to look at. Never a close. */
export function byWords(snap, sessions) {
  const items = [];
  for (const t of snap.tasks.filter(OPEN)) {
    const w = sigWords(t.title); if (w.size < 2) continue;
    for (const s of sessions) {
      const said = sigWords(s.turns.map((x) => `${x.ask} ${x.said.at(-1) ?? ''}`).join(' ')); let n = 0; for (const x of w) if (said.has(x)) n++;
      if (n >= Math.max(3, Math.ceil(w.size * 0.7))) { items.push({ kind: 'note', taskId: t.id, title: t.title, sure: false, from: { source: s.source, folder: basename(s.cwd ?? ''), title: s.title, at: s.updatedAt }, text: `Worked on in ${sessionLabel(s)}: ${clip(s.turns.at(-1)?.said.at(-1) ?? s.title ?? '', 300)}` }); break; }
    }
  }
  return { summary: `${sessions.length} outside ${sessions.length === 1 ? 'session' : 'sessions'} read. Sign in to a model for Switchyard to judge which tasks are done; for now these are the tasks they touched.`, items: items.slice(0, 30) };
}

/** A new set of proposals joins the ones still waiting (the same proposal is not asked twice). */
export function mergeReview(old, fresh, sessions, { by = 'model', now = new Date().toISOString() } = {}) {
  const key = (it) => `${it.kind === 'note' ? 'note' : it.kind === 'new' ? 'new' : 'close'}:${it.taskId ?? [...sigWords(it.title)].sort().join(' ')}`;
  const waiting = (old?.items ?? []).filter((it) => it.state === 'open'); const have = new Set(waiting.map(key));
  // what the founder said no to is not asked again for a month
  const month = Date.parse(now) - 30 * 86_400_000; const refused = new Set((old?.items ?? []).filter((it) => it.state === 'dismissed' && Date.parse(it.dismissedAt ?? it.foundAt ?? 0) >= month).map((it) => `${it.kind}:${key(it)}`));
  const stamp = Date.now().toString(36);
  const added = fresh.items.filter((it) => !have.has(key(it)) && !refused.has(`${it.kind}:${key(it)}`) && (have.add(key(it)), true)).map((it, i) => ({ id: `O${stamp}${i.toString(36)}`, state: 'open', foundAt: now, ...it }));
  const closed = (old?.items ?? []).filter((it) => it.state !== 'open').slice(-60);
  return { at: now, by, summary: fresh.summary || old?.summary || '', sessions: sessions.slice(0, 30).map((s) => ({ source: s.source, folder: basename(s.cwd ?? ''), cwd: s.cwd, title: s.title, at: s.updatedAt, turns: s.turns.length })), items: [...added, ...waiting, ...closed], added: added.length };
}

// ---------------------------------------------------------------- applied, as the founder
const src = (it) => (it.from ? `${SOURCES[it.from.source] ?? it.from.source}${it.from.folder ? `, ${it.from.folder}` : ''}` : 'outside work');
/** One proposal as the events that carry it out (actor: the founder). Throws when the record has moved on. */
export function toEvents(it, snap) {
  if (it.kind === 'new') {
    const d = snap.roster.departments.find((x) => x.id === it.department) ?? (() => { throw new Error('that department is gone'); })();
    return [{ type: 'task.created', data: { title: clip(it.title, 110), outcome: clip(it.outcome || it.title, 600), doneCriteria: it.done?.length ? it.done : ['The outcome is met and the checks that ran are named'], department: d.id, ownerId: d.executive ?? null, priority: 'P2' } }];
  }
  const t = snap.tasks.find((x) => x.id === it.taskId); if (!t) throw new Error('that task is gone'); if (!OPEN(t)) throw new Error(`already ${t.status}`);
  if (it.kind === 'done') return [{ type: 'task.status', data: { id: t.id, status: 'done', note: clip(`Done outside Switchyard (${src(it)}): ${it.text}`, 600) } }];
  if (it.kind === 'stale') return [{ type: 'task.status', data: { id: t.id, status: 'cancelled', note: clip(`Retired by the founder: nothing happened on it for ${it.quietDays ?? 'many'} days, in Switchyard or in outside work.`, 600) } }];
  if (it.kind === 'outdated') return [{ type: 'task.status', data: { id: t.id, status: 'cancelled', note: clip(`Out of date (${src(it)}): ${it.text}`, 600) } }];
  if (it.kind === 'note') return [{ type: 'message.posted', data: { channel: `task:${t.id}`, text: clip(`Outside work (${src(it)}): ${it.text}`, 1200) } }];
  throw new Error(`unknown kind ${it.kind}`);
}
/** One line for a chat or a list. */
export const itemLine = (it) => (it.kind === 'done' ? `Done: ${clip(it.title, 80)}` : it.kind === 'outdated' ? `Out of date: ${clip(it.title, 80)}` : it.kind === 'stale' ? `Retire, quiet ${it.quietDays} days: ${clip(it.title, 70)}` : it.kind === 'new' ? `New task: ${clip(it.title, 80)}` : `Note on "${clip(it.title, 60)}"`);
/** "3 done, 1 out of date, 2 new tasks, 4 notes" */
export function tally(items) {
  const n = { done: 0, outdated: 0, new: 0, note: 0, stale: 0 }; for (const it of items) if (it.state === 'open' || it.state == null) n[it.kind]++;
  return [n.done && `${n.done} done`, n.outdated && `${n.outdated} out of date`, n.new && `${n.new} new ${n.new === 1 ? 'task' : 'tasks'}`, n.note && `${n.note} ${n.note === 1 ? 'note' : 'notes'}`, n.stale && `${n.stale} gone quiet`].filter(Boolean).join(', ');
}
/** For the assistant's briefing: what Switchyard last read outside, in a few lines ('' when it never did). */
export function outsideBrief({ stateDir }) {
  const r = jsonOr(join(stateDir, 'outside', 'review.json'), null); if (!r?.at) return '';
  const open = (r.items ?? []).filter((x) => x.state === 'open');
  return `Outside work (the founder's own sessions in ${[...new Set((r.sessions ?? []).map((s) => SOURCES[s.source] ?? s.source))].join(', ') || 'their coding agents'}, last read ${when(r.at)}): ${r.summary || 'nothing of note'}${open.length ? ` ${open.length} proposed ${open.length === 1 ? 'change waits' : 'changes wait'} for the founder in Home (${tally(open)}).` : ''} The digests are in ${join(stateDir, 'outside', 'latest.md')}.`;
}
