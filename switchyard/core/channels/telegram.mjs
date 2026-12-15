/**
 * Telegram (core/gateway.mjs): a bot the founder makes with @BotFather. Long polling: this computer asks Telegram for
 * new messages, so nothing has to reach in. Private chats only; a group is ignored.
 * start({ secrets: { token }, on: { message, status }, apiBase? }) -> { send(chatId, text, { html }), typing(chatId), stop() }.
 */
const COMMANDS = [['status', 'What needs you'], ['tasks', 'Open tasks'], ['team', 'Who is working'], ['new', 'Start a fresh chat'], ['stop', 'Stop all work'], ['resume', 'Resume work'], ['startups', 'Your startups'], ['help', 'What I can do']];

export async function start({ secrets, on, apiBase = 'https://api.telegram.org' }) {
  const token = String(secrets?.token ?? '').trim();
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) throw new Error('that is not a Telegram bot token (it looks like 123456789:AA…, from @BotFather)');
  let stopped = false, ctl = null, offset = 0;
  const call = async (method, body, signal) => {
    const r = await fetch(`${apiBase}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw Object.assign(new Error(j.description ?? `Telegram answered ${r.status}`), { code: j.error_code ?? r.status });
    return j.result;
  };
  on.status({ state: 'connecting' });
  let me;
  try { me = await call('getMe'); } catch (e) { throw new Error(e.code === 401 || e.code === 404 ? 'Telegram does not know that token. Copy it again from @BotFather.' : `Telegram could not be reached: ${e.message}`); }
  void call('setMyCommands', { commands: COMMANDS.map(([command, description]) => ({ command, description })) }).catch(() => {});
  on.status({ state: 'online', identity: { name: me.first_name, username: me.username, link: `https://t.me/${me.username}` } });

  (async () => {
    let wait = 1000;
    while (!stopped) {
      try {
        ctl = new AbortController();
        const ups = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, ctl.signal);
        wait = 1000;
        for (const u of ups) {
          offset = u.update_id + 1;
          const m = u.message; if (!m?.text || m.chat?.type !== 'private' || m.from?.is_bot) continue;
          on.message({ chatId: String(m.chat.id), senderId: String(m.from.id), senderName: [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') || m.from.username || 'someone', text: m.text });
        }
        on.status({ state: 'online' });
      } catch (e) {
        if (stopped) return;
        if (e.code === 401) { on.status({ state: 'error', detail: 'Telegram no longer accepts this token (it was revoked in @BotFather).' }); return; }
        on.status({ state: 'error', detail: e.code === 409 ? 'Another program is using this bot. A bot can answer from one place at a time.' : `Telegram is not answering (${e.message}). Trying again.` });
        await new Promise((ok) => setTimeout(ok, wait)); wait = Math.min(wait * 2, 30_000);
      }
    }
  })();

  return {
    async send(chatId, text, { html = null } = {}) {
      const base = { chat_id: chatId, link_preview_options: { is_disabled: true } };
      if (html) { try { await call('sendMessage', { ...base, text: html, parse_mode: 'HTML' }); return; } catch (e) { if (e.code !== 400) throw e; } }   // marks Telegram could not read: send the words
      await call('sendMessage', { ...base, text });
    },
    typing: (chatId) => call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {}),
    stop() { stopped = true; try { ctl?.abort(); } catch { /* done */ } },
  };
}
