/**
 * Slack (core/gateway.mjs): an app the founder creates in their own workspace from MANIFEST below. Socket Mode: this
 * computer opens the connection to Slack, so there is no public address. It hears direct messages to the app only.
 * secrets: token (the Bot User OAuth Token, xoxb-…) and appToken (the App-Level Token with connections:write, xapp-…).
 * start({ secrets, on, apiBase?, WebSocketImpl? }) -> { send(chatId, text), stop() }.
 */
export const MANIFEST = JSON.stringify({
  display_information: { name: 'Switchyard', description: 'Message your startup: what needs you, hand out work, decide, stop.', background_color: '#0b0b0b' },
  features: { app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false }, bot_user: { display_name: 'Switchyard', always_online: true } },
  oauth_config: { scopes: { bot: ['chat:write', 'im:history', 'im:read', 'im:write', 'users:read'] } },
  settings: { event_subscriptions: { bot_events: ['message.im'] }, interactivity: { is_enabled: false }, org_deploy_enabled: false, socket_mode_enabled: true, token_rotation_enabled: false },
}, null, 2);

export async function start({ secrets, on, apiBase = 'https://slack.com/api', WebSocketImpl = globalThis.WebSocket }) {
  const token = String(secrets?.token ?? '').trim(), appToken = String(secrets?.appToken ?? '').trim();
  if (!/^xoxb-/.test(token)) throw new Error('the bot token starts with xoxb- (your Slack app → OAuth & Permissions → Bot User OAuth Token)');
  if (!/^xapp-/.test(appToken)) throw new Error('the app token starts with xapp- (your Slack app → Basic Information → App-Level Tokens, with connections:write)');
  const api = async (method, body, tok = token) => {
    const r = await fetch(`${apiBase}/${method}`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body ?? {}) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw Object.assign(new Error(j.error ?? `Slack answered ${r.status}`), { code: j.error });
    return j;
  };
  on.status({ state: 'connecting' });
  let me;
  try { me = await api('auth.test'); } catch (e) { throw new Error(['invalid_auth', 'not_authed', 'token_revoked', 'account_inactive'].includes(e.code) ? 'Slack does not accept that bot token. Install the app to your workspace, then copy the Bot User OAuth Token again.' : `Slack could not be reached: ${e.message}`); }
  const identity = { name: me.user, username: me.team, link: me.url };
  const names = new Map();
  const nameOf = async (id) => { if (!names.has(id)) { try { const u = (await api('users.info', { user: id })).user; names.set(id, u.real_name || u.name || id); } catch { names.set(id, id); } } return names.get(id); };

  let stopped = false, ws = null, wait = 1000;
  const connect = async () => {
    if (stopped) return;
    let url;
    try { url = (await api('apps.connections.open', {}, appToken)).url; }
    catch (e) {
      if (['invalid_auth', 'not_authed', 'not_allowed_token_type'].includes(e.code)) { on.status({ state: 'error', detail: 'Slack does not accept the app token (xapp-…), or Socket Mode is off for the app.' }); return; }
      on.status({ state: 'error', detail: `Slack is not answering (${e.message}). Trying again.` }); setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000); return;
    }
    ws = new WebSocketImpl(url); const sock = ws;
    sock.onmessage = (ev) => {
      let p; try { p = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (p.envelope_id) { try { sock.send(JSON.stringify({ envelope_id: p.envelope_id })); } catch { /* closing */ } }   // Slack sends it again unless told it arrived
      if (p.type === 'hello') { wait = 1000; on.status({ state: 'online', identity }); return; }
      if (p.type === 'disconnect') { try { sock.close(); } catch { /* closed */ } return; }
      const e = p.type === 'events_api' ? p.payload?.event : null;
      if (!e || e.type !== 'message' || e.channel_type !== 'im' || e.bot_id || e.subtype || !e.text || e.user === me.user_id) return;
      void nameOf(e.user).then((senderName) => on.message({ chatId: String(e.channel), senderId: String(e.user), senderName, text: e.text.replace(/<(https?:[^|>]+)\|?[^>]*>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') }));
    };
    sock.onclose = () => { if (stopped || ws !== sock) return; on.status({ state: 'connecting' }); setTimeout(connect, wait); wait = Math.min(wait * 2, 30_000); };
    sock.onerror = () => { /* onclose follows */ };
  };
  await connect();

  return {
    send: (chatId, text) => api('chat.postMessage', { channel: chatId, text, mrkdwn: true, unfurl_links: false }).then(() => {}),
    stop() { stopped = true; try { ws?.close(); } catch { /* closed */ } },
  };
}
