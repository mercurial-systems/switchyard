// What one agent (or the Switchyard) hands another stays small: a brief within a token budget, the whole thing kept by
// reference in <stateDir>/handoffs/<ref>.txt and read on demand (`switchyard handoff read <ref>`). A burst of events or
// requests shares one char budget (budgetBatch): every id and one-line summary is kept, bodies are shortened first, the
// oldest items are folded into a count last. Node built-ins only.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Tokens a forwarded text may take before it goes by reference. */
export const BRIEF_TOKENS = 300;
/** Chars a batch of events/requests shares in one run's starting note. */
export const BATCH_CHARS = 12000;
/** The usual chars/4 estimate. */
export const estimateTokens = (s) => Math.ceil(String(s ?? '').length / 4);

const REF_RE = /^H-[0-9a-f]{10}$/;
const handoffDir = (stateDir) => join(stateDir, 'handoffs');
const debug = (m) => { if (process.env.SWITCHYARD_DEBUG_PROMPTS === '1') console.error(`[prompt] ${m}`); };
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The start of `s` within `n` chars, cut on a line break or a space when one is near the end, with an ellipsis. */
export function cutAt(s, n) {
  s = String(s ?? '');
  if (s.length <= n) return s;
  if (n <= 1) return n === 1 ? '…' : '';
  const room = s.slice(0, n - 1);
  const nl = room.lastIndexOf('\n'), sp = room.search(/\s\S*$/);
  const at = nl >= room.length * 0.6 ? nl : sp >= room.length * 0.6 ? sp : room.length;
  return `${room.slice(0, at).trimEnd()}…`;
}

// An object's brief: the short scalar fields first (ids, names, titles, dates, status, the ask), long strings cut, lists
// and nested records named by their size rather than copied.
const KEY_RANK = [/(^|_)id$|Id$|^ref$/i, /name|title|subject/i, /ask|need|question|request|summary|choice|decision/i, /date|^ts$|At$|deadline|due/i, /status|state|priority|severity|kind|type|to$|from$|owner|department/i];
const rankOf = (k) => { const i = KEY_RANK.findIndex((re) => re.test(k)); return i < 0 ? KEY_RANK.length : i; };
function objectBrief(v, depth = 0) {
  if (Array.isArray(v)) return v.length <= 3 && v.every((x) => x === null || typeof x !== 'object') ? v.map((x) => objectBrief(x, depth + 1)) : `[${v.length} items]`;
  if (v && typeof v === 'object') {
    if (depth >= 2) return `{${Object.keys(v).length} fields}`;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => rankOf(a) - rankOf(b)).map(([k, x]) => [k, objectBrief(x, depth + 1)]));
  }
  return typeof v === 'string' && v.length > 120 ? cutAt(oneLine(v), 120) : v;
}

/** Write once: a ref names its text (sha256), so an existing file is already right and is never rewritten. Written to a
 * temp file and renamed, so a reader never sees half of it. */
function saveOnce(stateDir, ref, text) {
  const dir = handoffDir(stateDir), file = join(dir, `${ref}.txt`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${ref}.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
  return file;
}

/**
 * Something forwarded to an agent (a long note, a review, a packet), within `budget` tokens. Under it: as is, ref null.
 * Over it: the whole text saved write-once to <stateDir>/handoffs/<ref>.txt (ref H-<10 hex of sha256>, the same text
 * always the same ref) and a brief (the start of a text, or an object's short scalar fields) that ends with the line to
 * read it in full. `text` may be an object (sent as JSON). → { text, ref, tokens, truncated }
 */
export function forwardBrief({ stateDir, text, budget = BRIEF_TOKENS, label = '' }) {
  const isObj = text !== null && typeof text === 'object';
  const full = isObj ? JSON.stringify(text) ?? '' : String(text ?? '');
  const max = Math.max(1, budget) * 4;
  if (full.length <= max) return { text: full, ref: null, tokens: estimateTokens(full), truncated: false };
  if (!stateDir) throw new Error('forwardBrief: a text over budget needs a stateDir to keep the full text');
  const ref = `H-${createHash('sha256').update(full).digest('hex').slice(0, 10)}`;
  saveOnce(stateDir, ref, full);
  const tail = `\n[full text: switchyard handoff read ${ref}]`;
  const room = Math.max(40, max - tail.length);
  const brief = cutAt(isObj ? JSON.stringify(objectBrief(text)) : full, room);
  const out = brief + tail;
  debug(`forwarded${label ? ` ${label}` : ''} over budget: ${full.length} chars (~${estimateTokens(full)} tokens) > ${max}; sent a ${out.length}-char brief + ${ref}`);
  return { text: out, ref, tokens: estimateTokens(out), truncated: true };
}

/** One page of a forwarded text. → { text, page, pages }. Throws for an unknown ref or a page past the end. */
export function readHandoff({ stateDir, ref, page = 1, pageChars = 6000 }) {
  ref = String(ref ?? '').trim();
  if (!REF_RE.test(ref)) throw new Error(`not a handoff reference: "${ref}" (they look like H-0123456789)`);
  let all;
  try { all = readFileSync(join(handoffDir(stateDir), `${ref}.txt`), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') throw new Error(`no handoff ${ref} in ${handoffDir(stateDir)}`); throw e; }
  const size = Math.max(200, Math.floor(pageChars) || 6000);
  const pages = Math.max(1, Math.ceil(all.length / size));
  const p = Math.floor(Number(page)) || 1;
  if (p < 1 || p > pages) throw new Error(`${ref} has ${pages} page${pages === 1 ? '' : 's'}; there is no page ${page}`);
  return { text: all.slice((p - 1) * size, p * size), page: p, pages };
}

// An item as { head, body }: render may return a string (first line = head, the rest = body), { head, body }, or
// { id, summary, body }; the default reads id/summary/body (or text/note) from the item itself.
function entryOf(x, render) {
  const r = render ? render(x) : x;
  if (typeof r === 'string') { const i = r.indexOf('\n'); return { head: oneLine(i < 0 ? r : r.slice(0, i)), body: i < 0 ? '' : r.slice(i + 1).trim() }; }
  const head = r?.head ?? [r?.id, r?.summary ?? r?.title].filter(Boolean).join(' ');
  return { head: oneLine(head), body: String(r?.body ?? r?.text ?? r?.note ?? '').trim() };
}
const show = (e) => (e.body ? `- ${e.head}\n  ${e.body}` : `- ${e.head}`);   // body already indented
const HEAD_CHARS = 240, MIN_BODY = 40;

/**
 * A batch of items (newest last) rendered within one shared char budget: every item's id + one-line summary (head) is
 * kept; bodies are shortened first (an equal cap for all, cut on a word boundary, dropped when the cap gets too small);
 * only when the heads alone do not fit are the oldest items folded into "N earlier items: switchyard inbox --all".
 */
export function budgetBatch(items, { totalChars = BATCH_CHARS, render } = {}) {
  const es = (items ?? []).map((x) => entryOf(x, render)).map((e) => ({ head: cutAt(e.head, HEAD_CHARS), body: e.body.replace(/\n/g, '\n  ') }));
  const join_ = (list) => list.map(show).join('\n');
  const all = join_(es);
  if (all.length <= totalChars) return all;
  // Bodies: find the largest equal cap c (water-filling) so heads + bodies fit.
  const headsLen = es.reduce((n, e) => n + 2 + e.head.length + 1, 0) - 1;   // "- " + head + "\n"
  const withBody = es.filter((e) => e.body);
  let room = totalChars - headsLen - withBody.length * 3;                     // "\n  " per body
  if (room >= MIN_BODY * withBody.length && withBody.length) {
    const lens = withBody.map((e) => e.body.length).sort((a, b) => a - b);
    let cap = 0, used = 0;
    for (let i = 0; i < lens.length; i++) {
      const left = lens.length - i, even = Math.floor((room - used) / left);
      if (lens[i] <= even) { used += lens[i]; continue; }
      cap = even; break;
    }
    const out = join_(es.map((e) => (cap && e.body.length > cap ? { ...e, body: cutAt(e.body, cap) } : e)));
    if (out.length <= totalChars) return out;
  }
  // Heads only; if they still do not fit, fold the oldest into a count line.
  const heads = es.map((e) => ({ head: e.head, body: '' }));
  let text = join_(heads);
  if (text.length <= totalChars) return text;
  let keep = heads.length;
  const foldLine = (n) => `${n} earlier item${n === 1 ? '' : 's'}: switchyard inbox --all`;
  let len = text.length;
  while (keep > 0) {
    len -= heads[heads.length - keep].head.length + 3;   // drop the oldest kept line
    keep--;
    if (foldLine(heads.length - keep).length + 1 + len <= totalChars) break;
  }
  text = [foldLine(heads.length - keep), join_(heads.slice(heads.length - keep))].filter(Boolean).join('\n');
  return cutAt(text, totalChars);
}
