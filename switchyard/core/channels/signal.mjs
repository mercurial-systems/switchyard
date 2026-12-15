/**
 * Signal (core/gateway.mjs), through signal-cli (the open-source Signal client, which the founder installs). Switchyard
 * joins the founder's own Signal account as a linked device, like Signal Desktop does, and listens to Note to Self only:
 * the founder writes a note to themselves and the answer comes back in the same place. No other conversation is read.
 *
 * link({ bin, on }) -> { done: Promise<account>, stop() }: shows the link as a QR code (on.status needs-link) and
 *   resolves with the account's number once the phone has scanned it.
 * start({ config: { account }, on, bin?, args? }) -> { send(chatId, text), stop() }.
 */
import { spawn } from 'node:child_process';
import { loopGuard } from '../gateway.mjs';

export const INSTALL = 'Signal needs signal-cli on this computer. On a Mac: brew install signal-cli. On Linux and Windows: github.com/AsamK/signal-cli (it needs Java 21 or newer).';

export function link({ bin = 'signal-cli', args = [], name = 'Switchyard', on }) {
  let child; let out = '', err = '';
  const done = new Promise((ok, no) => {
    try { child = spawn(bin, [...args, 'link', '-n', name], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return no(new Error(`${INSTALL} (${e.message})`)); }
    let shown = false;
    child.stdout.on('data', (d) => {
      out += d;
      const uri = /(sgnl:\/\/linkdevice\?\S+|tsdevice:\/?\?\S+)/.exec(out)?.[1];
      if (uri && !shown) { shown = true; on.status({ state: 'needs-link', qr: uri, detail: 'On your phone: Signal → Settings → Linked devices → Link a new device, then scan this.' }); }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => no(new Error(e.code === 'ENOENT' ? INSTALL : e.message)));
    child.on('close', (code) => {
      const acct = /Associated with:\s*(\+\d{6,})/.exec(out + err)?.[1];
      if (code === 0 && acct) return ok(acct);
      no(new Error(code === 0 ? 'signal-cli linked but did not say which number' : /timeout|timed out/i.test(err) ? 'The link was not scanned in time. Try again.' : `signal-cli could not link: ${err.trim().split('\n').pop() || `exit ${code}`}`));
    });
  });
  return { done, stop: () => { try { child?.kill(); } catch { /* gone */ } } };
}

export async function start({ config, on, bin = 'signal-cli', args = [] }) {
  const account = String(config?.account ?? '').trim();
  if (!/^\+\d{6,}$/.test(account)) throw new Error('link Signal first');
  const guard = loopGuard();
  let stopped = false, child = null, buf = '', id = 0, wait = 2000, up = false;
  const waiting = new Map();
  const rpc = (method, params) => new Promise((ok, no) => {
    if (!child || child.exitCode != null) return no(new Error('Signal is not connected'));
    const n = ++id; waiting.set(n, { ok, no });
    setTimeout(() => { if (waiting.delete(n)) no(new Error('Signal did not answer in time')); }, 60_000);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
  });
  const launch = () => {
    if (stopped) return;
    on.status({ state: 'connecting' }); up = false; let err = '';
    child = spawn(bin, [...args, '-a', account, 'jsonRpc'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const me = child;
    me.stdout.on('data', (d) => {
      buf += d; let i;
      if (!up) { up = true; wait = 2000; on.status({ state: 'online', identity: { name: account } }); }
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j; try { j = JSON.parse(line); } catch { continue; }
        if (j.id != null && waiting.has(j.id)) { const w = waiting.get(j.id); waiting.delete(j.id); if (j.error) w.no(new Error(j.error.message ?? 'Signal refused')); else w.ok(j.result); continue; }
        if (j.method !== 'receive') continue;
        const env = j.params?.envelope; const sent = env?.syncMessage?.sentMessage;
        // Note to Self only: something the founder sent, from another of their devices, to their own number
        if (!sent?.message || !(sent.destinationNumber === account || sent.destination === account)) continue;
        const text = String(sent.message).trim();
        if (!text || guard.mine(text)) continue;
        on.message({ chatId: account, senderId: account, senderName: 'you', text, self: true });
      }
    });
    me.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    me.on('error', (e) => { on.status({ state: 'error', detail: e.code === 'ENOENT' ? INSTALL : e.message }); });
    me.on('close', (code) => {
      for (const w of waiting.values()) w.no(new Error('Signal disconnected')); waiting.clear();
      if (stopped || child !== me) return;
      const why = err.trim().split('\n').pop() ?? '';
      if (/not registered|unregistered|authorization failed|403/i.test(why)) { on.status({ state: 'error', detail: 'Signal no longer counts this computer as a linked device. Remove it here and link again.' }); return; }
      on.status({ state: 'error', detail: `signal-cli stopped (${why || `exit ${code}`}). Starting it again.` });
      setTimeout(launch, wait); wait = Math.min(wait * 2, 60_000);
    });
    // signal-cli says nothing until a message arrives: a harmless call tells us it is up
    setTimeout(() => { if (child === me && !up) void rpc('version', {}).catch(() => {}); }, 1500);
  };
  launch();

  return {
    async send(_chatId, text) { guard.sent(text); await rpc('send', { recipient: [account], message: text }); },
    stop() { stopped = true; try { child?.kill(); } catch { /* gone */ } },
  };
}
