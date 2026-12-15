/**
 * Messaging (electron/gateway.cjs, core/channels/*.mjs): the founder talks to Switchyard's assistant, their chief of staff,
 * from the apps they already message on. Telegram, Discord and Slack through a bot the founder makes; iMessage and Signal
 * by texting themselves. Every channel dials out from this computer: nothing listens for the internet, there is no
 * address to set up and no service of ours in between.
 *
 * This file is the part with no network in it: who may talk (pairing), what a message means (quick commands, yes / no to
 * what the assistant proposed), how a reply is written for each app, and the guards that keep a channel from answering
 * itself.
 */
import { createHash, randomInt } from 'node:crypto';

export const KINDS = {
  telegram: { name: 'Telegram', style: 'html', max: 3900, pair: 'code', secrets: ['token'] },
  discord: { name: 'Discord', style: 'markdown', max: 1900, pair: 'code', secrets: ['token'] },
  slack: { name: 'Slack', style: 'mrkdwn', max: 3500, pair: 'code', secrets: ['token', 'appToken'] },
  imessage: { name: 'iMessage', style: 'plain', max: 6000, pair: 'self', secrets: [], mac: true },
  signal: { name: 'Signal', style: 'plain', max: 4000, pair: 'self', secrets: [] },
};

// ---------------------------------------------------------------- pairing: only the founder commands it
export const PAIR_MINUTES = 15;
export const newPairCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
/** The six digits in a message ("/start 483921", "483 921", "code 483-921"), or null. */
export function codeIn(text) {
  const m = /(?:^|\D)(\d{3})[\s-]?(\d{3})(?:\D|$)/.exec(String(text ?? ''));
  return m ? m[1] + m[2] : null;
}
/**
 * One sender's try at pairing. pair: { code, expires, tries: { [senderId]: n } } (mutated). A sender gets five tries,
 * the code works once and for PAIR_MINUTES. -> 'paired' | 'wrong' | 'expired' | 'locked' | 'none' (no code in the text).
 */
export function tryPair(pair, senderId, text, now = Date.now()) {
  if (!pair?.code || now > pair.expires) return codeIn(text) ? 'expired' : 'none';
  const got = codeIn(text); if (!got) return 'none';
  pair.tries ??= {};
  if ((pair.tries[senderId] ?? 0) >= 5) return 'locked';
  if (got !== pair.code) { pair.tries[senderId] = (pair.tries[senderId] ?? 0) + 1; return pair.tries[senderId] >= 5 ? 'locked' : 'wrong'; }
  pair.code = null;
  return 'paired';
}

// ---------------------------------------------------------------- what a message means
const WORDS = {
  help: /^\/?(help|commands|\?)$/i,
  status: /^\/?(status|start(?:\s+\d{3}[\s-]?\d{3})?|what(?:'s| is)? (?:needs|waiting on|waits on) me\??|needs me\??|anything for me\??)$/i,
  stop: /^\/?(stop|stop everything|stop all|pause|pause everything)[.!]?$/i,
  resume: /^\/?(resume|resume everything|unpause|go again)[.!]?$/i,
  new: /^\/?(new|new chat|reset|fresh chat|start over)$/i,
  tasks: /^\/?(tasks|open tasks)$/i,
  team: /^\/?(team|who(?:'s| is) working\??)$/i,
  startups: /^\/?(startups|companies|switch)$/i,
  overview: /^\/?(overview|summary)$/i,
  sync: /^\/?(sync|catch up|catch me up|what did i miss\??|sync my work)$/i,
};
/**
 * A message that needs no thinking, or null for one the assistant should read.
 * -> { cmd: 'help'|'status'|'stop'|'resume'|'new'|'tasks'|'team'|'startups'|'overview' } | { cmd: 'switch', name }
 *  | { cmd: 'approve', id } | { cmd: 'yes', picks: null | number[] } | { cmd: 'no' }
 * pending: how many proposals wait for a yes (numbers and yes / no only mean something then).
 */
export function parseCommand(text, { pending = 0 } = {}) {
  const t = String(text ?? '').trim().replace(/@\S+$/, '').trim();   // "/status@my_bot"
  if (!t) return null;
  for (const [cmd, re] of Object.entries(WORDS)) if (re.test(t)) return { cmd };
  let m;
  if ((m = /^\/?(?:switch|use|open)\s+(?:to\s+)?(.{1,60})$/i.exec(t)) && !/\s(task|the|a|an)\s/i.test(` ${m[1]} `)) return { cmd: 'switch', name: m[1].trim() };
  if ((m = /^\/?approve\s+([A-Z]-[A-Z0-9]{4,})$/i.exec(t))) return { cmd: 'approve', id: m[1].toUpperCase() };
  if (pending > 0) {
    if (/^(yes|y|yep|yeah|ok|okay|do it|go|go ahead|apply|confirm|all|do all|yes to all|👍|✅)[.!]?$/i.test(t)) return { cmd: 'yes', picks: null };
    if (/^(no|n|nope|cancel|skip|don'?t|never mind|nevermind|👎|❌)[.!]?$/i.test(t)) return { cmd: 'no' };
    if ((m = /^(?:yes[,:]?\s*)?((?:\d{1,2})(?:\s*(?:,|and|&|\s)\s*\d{1,2})*)$/i.exec(t))) {
      const picks = [...new Set(m[1].match(/\d+/g).map(Number))].filter((n) => n >= 1 && n <= pending);
      if (picks.length) return { cmd: 'yes', picks };
    }
  }
  return null;
}

export const HELP = `You can just talk to me: ask what needs you, hand out work, answer a decision, or ask how anything is going.

Quick ones (no thinking, instant):
status — what needs you
tasks — open tasks
team — who is working
stop / resume — the master switch
new — start a fresh chat
sync — bring in what you did in Claude Code, Codex, Cursor or Gemini
startups — your startups, and "switch <name>" to change
approve <id> — approve a review item (if you allowed it here)`;

// ---------------------------------------------------------------- what the assistant proposes, in words
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
/** One proposed move as a plain line: titles and names, never ids. snap is the loaded record. */
export function actionLine(a, snap) {
  const task = (id) => clip(snap?.tasks?.find?.((x) => x.id === id)?.title ?? id, 70);
  const who = (id) => snap?.roster?.agents?.find((x) => x.id === id)?.name ?? id;
  const dept = (id) => snap?.roster?.departments?.find((x) => x.id === id)?.name ?? id;
  const q = (id) => clip(snap?.decisions?.find((x) => x.id === id)?.title ?? id, 70);
  switch (a.type) {
    case 'plan': return `Plan "${task(a.taskId)}"${a.dependsOn != null ? (a.dependsOn.length ? `: waits on ${[].concat(a.dependsOn).map((x) => `"${task(x)}"`).join(', ')}` : ': waits on nothing') : ''}${a.priority ? ` · priority ${a.priority}` : ''}`;
    case 'start': return `Start "${task(a.taskId)}" now`;
    case 'queue': return `Start ${dept(a.department)} on everything it can do`;
    case 'assign': return `Give "${task(a.taskId)}" to ${who(a.ownerId)}`;
    case 'decide': return `Decide "${q(a.decisionId)}": ${clip(a.choice, 90)}`;
    case 'directive': return `Directive${a.departments?.length ? ` to ${a.departments.map(dept).join(', ')}` : ' to everyone'}: ${clip(a.text, 110)}`;
    case 'message': return `Post in ${String(a.channel).replace(/^dept:(.+)$/, (_m, d) => dept(d)).replace(/^task:(.+)$/, (_m, t) => `"${task(t)}"`).replace(/^townhall$/, 'Town Hall')}: ${clip(a.text, 110)}`;
    case 'setting': return `Set ${a.key === 'maxConcurrentRuns' ? 'runs at once' : 'runs per department'} to ${a.value}`;
    case 'task': return `New task for ${dept(a.department)}: ${clip(a.title, 90)}`;
    case 'department': return `Create the ${a.name} department`;
    case 'hire': return `Hire a ${a.title}${a.under ? ` under ${who(a.under)}` : ''}`;
    case 'resume': return 'Resume: turn Stop off';
    default: return a.type;
  }
}
/**
 * What goes with every message that comes from a messaging app (the assistant's standing instructions are for the
 * window, where a proposal is a card). It asks for chat-sized replies and for "asked": true on a move the founder's
 * message plainly ordered, which the channel may then do at once.
 */
export const chatNote = (app, { auto = true } = {}) => `[The founder sent this from ${app} on their phone. Reply like a text message from a sharp chief of staff: a few short lines, plain words, no headings, no tables, no code blocks apart from the actions block. ${auto
  ? 'In the actions block add "asked": true to a move ONLY when this message plainly tells you to do exactly that (for example "have marketing write the launch post", "go with option 2", "resume"); those are done at once. Leave it off anything you are suggesting on your own: the founder is asked first.'
  : 'Every move you propose is shown to the founder, who answers yes or no.'} Say what you are doing or proposing in your words too; the founder does not see the block.]`;

// ---------------------------------------------------------------- a reply, written for each app
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The assistant writes light markdown. style: 'markdown' (as is) | 'html' (Telegram) | 'mrkdwn' (Slack) | 'plain'. */
export function format(text, style = 'plain') {
  let t = String(text ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (style === 'markdown') return t;
  t = t.replace(/^#{1,6}\s+(.+)$/gm, '**$1**').replace(/^\s*[-*]\s+/gm, '• ');
  if (style === 'html') {
    return esc(t).replace(/```[a-z]*\n?([\s\S]*?)```/g, (_m, c) => `<pre>${c.trim()}</pre>`).replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
  }
  if (style === 'mrkdwn') return t.replace(/\*\*([^*\n]+)\*\*/g, '*$1*').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<$2|$1>');
  return t.replace(/```[a-z]*\n?/g, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
}
/** The same text with every mark removed: what is sent when an app refuses the formatted one. */
export const plain = (text) => format(text, 'plain');
/** A long reply as several messages, cut at a paragraph, then a line, then a space. */
export function chunk(text, max = 3900) {
  const out = []; let rest = String(text ?? '').trim();
  while (rest.length > max) {
    let i = rest.lastIndexOf('\n\n', max); if (i < max * 0.4) i = rest.lastIndexOf('\n', max); if (i < max * 0.4) i = rest.lastIndexOf(' ', max); if (i < max * 0.4) i = max;
    out.push(rest.slice(0, i).trim()); rest = rest.slice(i).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// ---------------------------------------------------------------- a channel must not answer itself
/**
 * For the channels where the founder texts themselves (iMessage, Signal): what Switchyard sent comes back as a message
 * in the same thread, and one message can arrive as two rows. sent(text) before sending; mine(text) is true for an echo
 * of something sent; twice(key) is true for the second copy of the same thing within the window.
 */
export function loopGuard({ windowMs = 120_000, dupMs = 30_000 } = {}) {
  const sentAt = new Map(), seenAt = new Map();
  const h = (s) => createHash('sha256').update(String(s ?? '').replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 20);
  const sweep = (m, ms, now) => { for (const [k, t] of m) if (now - t > ms) m.delete(k); };
  return {
    sent(text, now = Date.now()) { sweep(sentAt, windowMs, now); sentAt.set(h(text), now); },
    mine(text, now = Date.now()) { const t = sentAt.get(h(text)); return t != null && now - t <= windowMs; },
    twice(text, now = Date.now()) { sweep(seenAt, dupMs, now); const k = h(text); const t = seenAt.get(k); seenAt.set(k, now); return t != null && now - t <= dupMs; },
  };
}
/** Marks a message as Switchyard's own where the app keeps invisible characters (a second guard beside loopGuard). */
export const MARK = '⁣';

/** The same person, however the number or address is written: an email lowercased, a phone as its last ten digits. */
export function sameHandle(a, b) {
  const n = (x) => { x = String(x ?? '').trim().toLowerCase(); if (x.includes('@')) return x; const d = x.replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : d; };
  return Boolean(n(a)) && n(a) === n(b);
}

/**
 * Messages on a Mac keeps most texts in `attributedBody` (a typedstream archive), not in `text`. This reads the string
 * out of it: the bytes after the NSString marker, a length (one byte, or 0x81 and two little-endian bytes, or 0x82 and
 * four), then UTF-8. hex: the column as hex. -> the text, or null.
 */
export function attributedText(hex) {
  if (!hex) return null;
  const b = Buffer.from(hex, 'hex');
  let i = b.indexOf('NSString'); if (i < 0) return null;
  i = b.indexOf(0x2b, i); if (i < 0 || i + 2 > b.length) return null;   // '+' opens the string's bytes
  i += 1;
  let len = b[i]; i += 1;
  if (len === 0x81) { len = b.readUInt16LE(i); i += 2; } else if (len === 0x82) { len = b.readUInt32LE(i); i += 4; }
  if (!len || i + len > b.length) return null;
  return b.subarray(i, i + len).toString('utf8');
}
