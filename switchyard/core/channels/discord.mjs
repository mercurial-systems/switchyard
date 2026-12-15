/**
 * Discord (core/gateway.mjs): a bot the founder makes in the Discord developer portal. It keeps one outgoing connection
 * to Discord's gateway and hears direct messages only (a bot reads those without any privileged intent). The founder
 * adds the bot to a server of theirs once, so Discord lets them message it.
 * start({ secrets: { token }, on, apiBase?, WebSocketImpl? }) -> { send(chatId, text), typing(chatId), stop() }.
 */
const DIRECT_MESSAGES = 1 << 12;

export async function start({ secrets, on, apiBase = 'https://discord.com/api/v10', WebSocketImpl = globalThis.WebSocket }) {
  const token = String(secrets?.token ?? '').trim();
  if (token.length < 50 || /\s/.test(token)) throw new Error('that is not a Discord bot token (Developer Portal → your application → Bot → Reset Token)');
  const api = async (method, path, body) => {
    const r = await fetch(`${apiBase}${path}`, { method, headers: { authorization: `Bot ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 204) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.message ?? `Discord answered ${r.status}`), { code: r.status, retryAfter: j.retry_after });
    return j;
  };
  on.status({ state: 'connecting' });
  let me, appId = null;
  try { me = await api('GET', '/users/@me'); } catch (e) { throw new Error(e.code === 401 ? 'Discord does not know that token. Reset it in the Developer Portal and paste the new one.' : `Discord could not be reached: ${e.message}`); }
  try { appId = (await api('GET', '/oauth2/applications/@me')).id; } catch { appId = me.id; }
  const identity = { name: me.global_name ?? me.username, username: me.username, link: `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=0`, dm: `https://discord.com/users/${me.id}` };

  let stopped = false, ws = null, beat = null, seq = null, wait = 1000;
  const connect = async () => {
    if (stopped) return;
    let url;
    try { url = (await api('GET', '/gateway/bot')).url; } catch (e) { on.status({ state: 'error', detail: `Discord is not answering (${e.message}). Trying again.` }); setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000); return; }
    ws = new WebSocketImpl(`${url}${url.includes('?') ? '&' : '/?'}v=10&encoding=json`);
    const sock = ws;
    sock.onmessage = (ev) => {
      let p; try { p = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (p.s != null) seq = p.s;
      if (p.op === 10) {   // hello: start the heartbeat, say who we are
        clearInterval(beat); beat = setInterval(() => { try { sock.send(JSON.stringify({ op: 1, d: seq })); } catch { /* closing */ } }, p.d.heartbeat_interval);
        sock.send(JSON.stringify({ op: 2, d: { token, intents: DIRECT_MESSAGES, properties: { os: process.platform, browser: 'switchyard', device: 'switchyard' } } }));
      } else if (p.op === 0 && p.t === 'READY') { wait = 1000; on.status({ state: 'online', identity });
      } else if (p.op === 0 && p.t === 'MESSAGE_CREATE') {
        const d = p.d; if (d.guild_id || d.author?.bot || !d.content) return;
        on.message({ chatId: String(d.channel_id), senderId: String(d.author.id), senderName: d.author.global_name ?? d.author.username ?? 'someone', text: d.content });
      } else if (p.op === 7 || p.op === 9) { try { sock.close(); } catch { /* closed */ } }   // reconnect asked, or the session is no longer valid
    };
    sock.onclose = (ev) => {
      clearInterval(beat); if (stopped || ws !== sock) return;
      if (ev?.code === 4004) { on.status({ state: 'error', detail: 'Discord no longer accepts this token (it was reset in the Developer Portal).' }); return; }
      on.status({ state: 'connecting' }); setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000);
    };
    sock.onerror = () => { /* onclose follows */ };
  };
  await connect();

  return {
    async send(chatId, text) {
      try { await api('POST', `/channels/${chatId}/messages`, { content: text, allowed_mentions: { parse: [] } }); }
      catch (e) { if (e.code !== 429) throw e; await new Promise((ok) => setTimeout(ok, Math.min(10_000, (e.retryAfter ?? 1) * 1000))); await api('POST', `/channels/${chatId}/messages`, { content: text, allowed_mentions: { parse: [] } }); }
    },
    typing: (chatId) => api('POST', `/channels/${chatId}/typing`).catch(() => {}),
    stop() { stopped = true; clearInterval(beat); try { ws?.close(); } catch { /* closed */ } },
  };
}
