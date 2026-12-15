/**
 * iMessage (core/gateway.mjs), on a Mac signed in to Messages. The founder texts themselves (their own number or Apple
 * ID email), or texts the Apple ID this Mac is signed in to from their phone. Switchyard reads new messages in that one
 * conversation from Messages' own database (read-only; the Mac asks for Full Disk Access once) and answers through the
 * Messages app (the Mac asks once to let Switchyard control Messages).
 *
 * Only the one-to-one conversation with config.handle is ever read: group chats and every other person are left alone.
 * start({ config: { handle }, on, dbPath?, sendFn?, pollMs? }) -> { send(chatId, text), stop() }.
 */
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { attributedText, loopGuard, sameHandle, MARK } from '../gateway.mjs';

const QUERY = `SELECT m.ROWID AS id, m.text AS text, hex(m.attributedBody) AS body, m.is_from_me AS me, h.id AS handle
  FROM message m JOIN handle h ON h.ROWID = m.handle_id JOIN chat_message_join j ON j.message_id = m.ROWID JOIN chat c ON c.ROWID = j.chat_id
  WHERE m.ROWID > ? AND c.style = 45 AND m.associated_message_type = 0 ORDER BY m.ROWID LIMIT 100`;

/** Sends through the Messages app. The text and the handle are passed as arguments, never pasted into the script. */
export function sendWithMessages(handle, text) {
  const script = (word) => ['-e', 'on run {t, h}', '-e', 'tell application "Messages"', '-e', 'set s to 1st account whose service type = iMessage', '-e', `send t to ${word} h of s`, '-e', 'end tell', '-e', 'end run'];
  const run = (word) => new Promise((ok, no) => execFile('/usr/bin/osascript', [...script(word), '--', text, handle], { timeout: 30_000 }, (e, _o, err) => (e ? no(new Error(String(err || e.message).trim())) : ok())));
  return run('participant').catch((e) => (/participant|syntax|Can.t get/i.test(e.message) ? run('buddy') : Promise.reject(e))).catch((e) => {
    throw new Error(/not authori[sz]ed|-1743/i.test(e.message) ? 'macOS has not allowed Switchyard to control Messages. Allow it in System Settings → Privacy & Security → Automation.' : `Messages could not send: ${e.message}`);
  });
}

export async function start({ config, on, dbPath = join(homedir(), 'Library', 'Messages', 'chat.db'), sendFn = sendWithMessages, pollMs = 2000 }) {
  if (process.platform !== 'darwin' && sendFn === sendWithMessages) throw new Error('iMessage works on a Mac that is signed in to Messages');
  const handle = String(config?.handle ?? '').trim();
  if (!/^\+?[\d\s().-]{7,}$/.test(handle) && !/^\S+@\S+\.\S+$/.test(handle)) throw new Error('enter the phone number or Apple ID email you use for iMessage');
  const { DatabaseSync } = await import('node:sqlite');
  const guard = loopGuard({ dupMs: 8000 });   // one text to yourself lands as two rows, moments apart
  let db = null, stmt = null, cursor = null, stopped = false, timer = null, denied = false;
  const open = () => {
    db = new DatabaseSync(dbPath, { readOnly: true });
    stmt = db.prepare(QUERY);
    if (cursor == null) cursor = Number(db.prepare('SELECT COALESCE(MAX(ROWID), 0) AS n FROM message').get().n);   // from now on: never the history
  };
  const tick = () => {
    if (stopped) return;
    try {
      if (!db) { open(); denied = false; on.status({ state: 'online', identity: { name: handle } }); }
      for (const r of stmt.all(cursor)) {
        cursor = Number(r.id);
        if (!sameHandle(r.handle, handle)) continue;
        const text = String(r.text || attributedText(r.body) || '').trim();
        if (!text || text.startsWith(MARK) || guard.mine(text) || guard.twice(text)) continue;   // our own reply coming back, or the second copy of one message
        on.message({ chatId: r.handle, senderId: handle, senderName: 'you', text, self: true });
      }
    } catch (e) {
      try { db?.close(); } catch { /* closed */ } db = null; stmt = null;
      const perm = /authorization denied|unable to open|not permitted|EPERM|EACCES/i.test(e.message);
      if (!denied || !perm) on.status(perm ? { state: 'needs-permission', detail: 'macOS has not let Switchyard read Messages yet. Turn on Switchyard under System Settings → Privacy & Security → Full Disk Access, then come back.' } : { state: 'error', detail: `Messages could not be read: ${e.message}` });
      denied = perm;
    }
  };
  on.status({ state: 'connecting' });
  tick(); timer = setInterval(tick, pollMs);

  return {
    async send(_chatId, text) { guard.sent(text); guard.sent(MARK + text); await sendFn(handle, MARK + text); },
    stop() { stopped = true; clearInterval(timer); try { db?.close(); } catch { /* closed */ } },
  };
}
