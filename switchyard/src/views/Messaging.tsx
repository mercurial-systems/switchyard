// Messaging (electron/gateway.cjs, core/gateway.mjs): text your startup. The founder's assistant answers on Telegram,
// Discord, Slack, iMessage and Signal: what needs you, hand out work, decide, stop. Each app is connected once; it then
// answers one person only. Every channel dials out from this computer, so there is no address or account of ours.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { Icon } from "../components/Icon";
import { Select } from "../components";
import { Tile } from "./Connections";
import "../settings.css";

type Kind = "telegram" | "discord" | "slack" | "imessage" | "signal";
type Channel = { id: string; kind: Kind; name: string; enabled: boolean; home: string; owner: { name: string } | null; pairedAt: string | null; lastAt: string | null; notify: boolean; autoApply: boolean; canApprove: boolean;
  config: { handle?: string; account?: string }; hasSecrets: boolean; status: "off" | "connecting" | "online" | "error" | "needs-permission" | "needs-link"; detail: string | null;
  identity: { name?: string; username?: string; link?: string } | null; qr: string | null; pairMode: "code" | "self"; pair: { code: string; expires: number; link: string | null } | null };
type View = { platform: string; channels: Channel[]; signalCli: boolean; homes: { home: string; company: string }[]; openAtLogin: boolean; stayAwake: boolean; vault: boolean };
type Api = { gateway(op: string, arg?: unknown): Promise<unknown>; onGateway(cb: () => void): () => void };
const api = (): Api | null => { const w = (window as unknown as { switchyard?: Partial<Api> }).switchyard; return w?.gateway && w.onGateway ? (w as Api) : null; };
const call = <T,>(op: string, arg?: unknown) => (api() ?? (() => { throw new Error("this lives in the desktop app"); })()).gateway(op, arg) as Promise<T>;
const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

const APPS: { kind: Kind; name: string; how: string; mac?: boolean }[] = [
  { kind: "telegram", name: "Telegram", how: "Your own bot. About two minutes." },
  { kind: "imessage", name: "iMessage", how: "Text yourself. This Mac answers.", mac: true },
  { kind: "discord", name: "Discord", how: "Your own bot, in direct messages." },
  { kind: "slack", name: "Slack", how: "Your own app in your workspace." },
  { kind: "signal", name: "Signal", how: "Note to Self. This computer answers." },
];
const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
const ago = (iso: string | null) => { if (!iso) return null; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 2 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

function QR({ text, size = 168 }: { text: string; size?: number }) {
  const svg = useMemo(() => { const q = qrcode(0, "M"); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }, [text]);
  return <span className="ms-qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button className="sp-btn" onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}>{done ? "Copied" : label}</button>;
}
const Step = ({ title, children }: { title: string; children: ReactNode }) => <div className="ya-step"><b>{title}</b>{children}</div>;
const Ext = ({ href, children }: { href: string; children: ReactNode }) => <a className="sp-btn" href={href} target="_blank" rel="noreferrer">{children}</a>;

export default function Messaging() {
  const [v, setV] = useState<View | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Kind | null>(null);
  const refresh = () => void call<View>("state").then(setV, (e) => setErr(clean(e)));
  useEffect(() => { if (!api()) return; refresh(); const off = api()!.onGateway(refresh); const t = setInterval(refresh, 20_000); return () => { off(); clearInterval(t); }; }, []);
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr(clean(e)); } setBusy(""); refresh(); };

  if (!api()) return <div className="sp"><div className="sp-col"><h1>Messaging</h1><p className="sp-lede">Messaging lives in the desktop app.</p></div></div>;
  if (!v) return <div className="sp"><div className="sp-col"><div className="empty">{err ?? "Opening…"}</div></div></div>;
  const of = (k: Kind) => v.channels.find((c) => c.kind === k) ?? null;
  const live = v.channels.filter((c) => c.enabled && c.owner && c.status === "online");
  const mac = v.platform === "darwin";

  return <div className="sp"><div className="sp-col wide">
    <div className="cn-top"><div><h1>Messaging</h1>
      <p className="sp-lede" style={{ marginTop: 10 }}>Text your startup. Your chief of staff answers on the apps you already use: ask what needs you, hand out work, make a decision, press Stop. It tells you when something is waiting, and it answers only you.</p></div></div>
    {err && <div className="sp-err">{err}</div>}
    {!v.vault && <div className="sp-note ya-warn">This computer has no key vault available, so bot tokens cannot be kept safely here yet.</div>}

    <div className="ms-apps">{APPS.filter((a) => !a.mac || mac).map((a) => { const c = of(a.kind); const on = c?.enabled && c.status === "online";
      return <button key={a.kind} className={`ms-app ${open === a.kind ? "on" : ""}`} onClick={() => setOpen(open === a.kind ? null : a.kind)}>
        <Tile name={a.name} id={a.kind} size={40} />
        <span><b>{a.name}</b><i>{!c ? a.how : !c.enabled ? "Turned off" : c.status === "error" || c.status === "needs-permission" ? "Needs attention" : c.status === "needs-link" ? "Finish linking" : c.status === "connecting" ? "Connecting…" : c.owner ? `Connected${c.lastAt ? ` · ${ago(c.lastAt)}` : ""}` : "Waiting for you"}</i></span>
        <em className={`ms-dot ${!c || !c.enabled ? "" : on && c.owner ? "ok" : c.status === "error" || c.status === "needs-permission" ? "bad" : "wait"}`} />
      </button>; })}</div>

    {open && <div className="cn-manage ya-manage ms-panel">
      {open === "telegram" && <Telegram c={of("telegram")} busy={busy} run={run} />}
      {open === "discord" && <Discord c={of("discord")} busy={busy} run={run} />}
      {open === "slack" && <Slack c={of("slack")} busy={busy} run={run} />}
      {open === "imessage" && <IMessage c={of("imessage")} busy={busy} run={run} />}
      {open === "signal" && <Signal c={of("signal")} cli={v.signalCli} busy={busy} run={run} />}
      {of(open) && <Options c={of(open)!} v={v} busy={busy} run={run} close={() => setOpen(null)} />}
    </div>}

    <div className="sp-h"><b>What you can say</b><span>Plain words work. These are instant.</span></div>
    <div className="ms-says">{[["status", "what needs you"], ["have marketing draft the launch post", "hands out work"], ["go with option 2", "answers a decision"], ["tasks", "open tasks"], ["stop", "stops all work"], ["new", "a fresh chat"], ["switch <name>", "another startup"]].map(([a, b]) => <span key={a}><code>{a}</code><i>{b}</i></span>)}</div>

    <div className="sp-h"><b>Keep answering</b><span>{live.length ? "Switchyard stays in the menu bar when you close its window." : "Once an app is connected, Switchyard stays in the menu bar when you close its window."}</span></div>
    <div className="sp-group">
      <div className="sp-row"><span className="sp-ico"><Icon name="play" size={17} /></span>
        <span className="sp-t"><b>Open when this computer starts</b><i>Quietly, in the menu bar, so your messages are answered without opening the app.</i></span>
        <span className="sp-acts"><Select value={v.openAtLogin ? "on" : "off"} onChange={(x) => void run("always", () => call("alwaysOn", { openAtLogin: x === "on" }))} options={[{ value: "off", label: "Off" }, { value: "on", label: "On" }]} /></span></div>
      <div className="sp-row"><span className="sp-ico"><Icon name="computer" size={17} /></span>
        <span className="sp-t"><b>Keep this computer awake</b><i>A sleeping computer cannot answer. Telegram holds your messages until it wakes; the other apps answer only while it is awake. A closed laptop lid still sleeps.</i></span>
        <span className="sp-acts"><Select value={v.stayAwake ? "on" : "off"} onChange={(x) => void run("always", () => call("alwaysOn", { stayAwake: x === "on" }))} options={[{ value: "off", label: "Off" }, { value: "on", label: "On" }]} /></span></div>
    </div>
    <p className="sp-note">Each app connects from this computer outward: nothing listens for the internet, and no service sits in between. Bot tokens are sealed in this computer's key vault. Review items (payments, personal information, private keys, authority) stay in the app unless you allow a channel to approve them.</p>
  </div></div>;
}

type P = { c: Channel | null; busy: string; run(what: string, f: () => Promise<unknown>): Promise<void> };
const Trouble = ({ c, run }: { c: Channel; run: P["run"] }) => (c.status === "error" && c.detail ? <div className="sp-note ya-warn">{c.detail} <button className="ya-link" onClick={() => void run("retry", () => call("retry", { id: c.id }))}>Try again</button></div> : null);
const add = async (kind: Kind, arg: Record<string, unknown>) => { const r = await call<{ id: string; error?: string }>("add", { kind, ...arg }); if (r.error) throw new Error(r.error); };

/** The founder pairs their own account: scan, tap, or send the six digits. */
function Pairing({ c, where, children }: { c: Channel; where: string; children?: ReactNode }) {
  if (!c.pair) return <div className="sp-note">Getting a code…</div>;
  return <div className="ms-pair">
    {c.pair.link && <QR text={c.pair.link} />}
    <div>
      {c.pair.link ? <><b>Scan this with your phone</b><p>It opens your bot in Telegram. Press Start and you are connected.</p><div className="ms-row"><Ext href={c.pair.link}>Open Telegram on this computer</Ext></div></>
        : <><b>Send it this code</b><p>{where}</p></>}
      <div className="ms-code"><span>{spaced(c.pair.code)}</span><Copy text={c.pair.code} label="Copy code" /></div>
      <p className="ms-fine">{c.pair.link ? "Or send the code to the bot yourself. " : ""}The first person to send it becomes the only one this bot answers. It works once, for 15 minutes.</p>
      {children}
    </div>
  </div>;
}
const Paired = ({ c, hint }: { c: Channel; hint: string }) => <div className="ms-ok"><Icon name="check" size={15} /><span><b>Connected{c.owner?.name && c.owner.name !== "you" ? ` to ${c.owner.name}` : ""}{c.identity?.username ? ` through ${c.kind === "telegram" ? "@" : ""}${c.identity.username}` : ""}.</b> {hint}</span></div>;

function Telegram({ c, busy, run }: P) {
  const [token, setToken] = useState("");
  if (c && c.status !== "error" && c.hasSecrets) return c.owner ? <Paired c={c} hint={`Open the chat and say "status".`} /> : c.status === "online" ? <Pairing c={c} where="" /> : <div className="sp-note">Connecting to Telegram…</div>;
  return <>
    {c && <Trouble c={c} run={run} />}
    <Step title="Make your bot"><p>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code>, and give it a name. BotFather answers with a token.</p><div className="ms-row"><Ext href="https://t.me/BotFather">Open BotFather</Ext></div></Step>
    <Step title="Paste the token"><div className="ms-row"><input className="sp-in mono" type="password" placeholder="123456789:AA…" value={token} onChange={(e) => setToken(e.target.value)} />
      <button className="sp-btn primary" disabled={!!busy || token.trim().length < 20} onClick={() => void run("add", async () => { await add("telegram", { secrets: { token } }); setToken(""); })}>{busy === "add" ? "Connecting…" : "Connect"}</button></div></Step>
  </>;
}
function Discord({ c, busy, run }: P) {
  const [token, setToken] = useState("");
  if (c && c.status !== "error" && c.hasSecrets) return c.owner ? <Paired c={c} hint={`Message it "status".`} /> : c.status === "online" ? <>
    <Step title="Add it to a server you are in"><p>Discord lets you message a bot once you share a server with it. Any server of yours will do; it reads nothing there.</p><div className="ms-row">{c.identity?.link && <Ext href={c.identity.link}>Add to a server</Ext>}</div></Step>
    <Pairing c={c} where={`Open a direct message with ${c.identity?.name ?? "your bot"} (click it in the server's member list) and send:`} />
  </> : <div className="sp-note">Connecting to Discord…</div>;
  return <>
    {c && <Trouble c={c} run={run} />}
    <Step title="Make your bot"><p>In the Discord Developer Portal: <b>New Application</b>, then <b>Bot</b>, then <b>Reset Token</b>. Copy the token.</p><div className="ms-row"><Ext href="https://discord.com/developers/applications">Open the Developer Portal</Ext></div></Step>
    <Step title="Paste the token"><div className="ms-row"><input className="sp-in mono" type="password" placeholder="the bot token" value={token} onChange={(e) => setToken(e.target.value)} />
      <button className="sp-btn primary" disabled={!!busy || token.trim().length < 50} onClick={() => void run("add", async () => { await add("discord", { secrets: { token } }); setToken(""); })}>{busy === "add" ? "Connecting…" : "Connect"}</button></div></Step>
  </>;
}
function Slack({ c, busy, run }: P) {
  const [token, setToken] = useState(""); const [appToken, setAppToken] = useState(""); const [manifest, setManifest] = useState("");
  useEffect(() => { void call<string>("slackManifest").then(setManifest, () => {}); }, []);
  if (c && c.status !== "error" && c.hasSecrets) return c.owner ? <Paired c={c} hint={`Message the Switchyard app "status".`} /> : c.status === "online" ? <Pairing c={c} where="In Slack, open Switchyard under Apps and send it:" /> : <div className="sp-note">Connecting to Slack…</div>;
  return <>
    {c && <Trouble c={c} run={run} />}
    <Step title="Create the app from our manifest"><p>At api.slack.com: <b>Create New App</b>, then <b>From a manifest</b>, pick your workspace and paste. Then <b>Install to Workspace</b>.</p><div className="ms-row"><Copy text={manifest} label="Copy the manifest" /><Ext href="https://api.slack.com/apps?new_app=1">Open Slack's app page</Ext></div></Step>
    <Step title="Paste its two tokens"><p><b>Bot token</b>: OAuth &amp; Permissions → Bot User OAuth Token. <b>App token</b>: Basic Information → App-Level Tokens → generate one with <code>connections:write</code>.</p>
      <div className="ms-row"><input className="sp-in mono" type="password" placeholder="xoxb-… (bot token)" value={token} onChange={(e) => setToken(e.target.value)} /><input className="sp-in mono" type="password" placeholder="xapp-… (app token)" value={appToken} onChange={(e) => setAppToken(e.target.value)} />
        <button className="sp-btn primary" disabled={!!busy || !token.trim() || !appToken.trim()} onClick={() => void run("add", async () => { await add("slack", { secrets: { token, appToken } }); setToken(""); setAppToken(""); })}>{busy === "add" ? "Connecting…" : "Connect"}</button></div></Step>
  </>;
}
function IMessage({ c, busy, run }: P) {
  const [handle, setHandle] = useState(c?.config.handle ?? "");
  if (c?.status === "online") return <Paired c={c} hint={`In Messages, text ${c.config.handle} (yourself) and say "status". The first reply asks once to let Switchyard control Messages: allow it.`} />;
  return <>
    {c?.status === "needs-permission" && <div className="sp-note ya-warn">{c.detail}<div className="ms-row" style={{ marginTop: 8 }}><button className="sp-btn" onClick={() => void call("openPrivacy", { what: "files" })}>Open Full Disk Access</button><button className="sp-btn" onClick={() => void run("retry", () => call("retry", { id: c.id }))}>I turned it on</button></div></div>}
    {c && <Trouble c={c} run={run} />}
    <Step title="Text yourself"><p>Switchyard reads one conversation only: the one with your own number or Apple ID email. You text yourself from your phone and this Mac answers. Nobody else's messages are read.</p>
      <div className="ms-row"><input className="sp-in" placeholder="+1 555 010 0000 or you@icloud.com" value={handle} onChange={(e) => setHandle(e.target.value)} />
        <button className="sp-btn primary" disabled={!!busy || handle.trim().length < 5} onClick={() => void run("add", () => add("imessage", { config: { handle } }))}>{busy === "add" ? "Turning on…" : c ? "Save" : "Turn on"}</button></div></Step>
    <p className="ms-fine">macOS asks twice, once each: Full Disk Access (to read that conversation) and permission to control Messages (to reply).</p>
  </>;
}
function Signal({ c, cli, busy, run }: P & { cli: boolean }) {
  if (c?.status === "online") return <Paired c={c} hint={`In Signal, open Note to Self and say "status".`} />;
  if (!cli) return <Step title="Signal needs one helper"><p>Switchyard links to your Signal account through signal-cli, the open-source Signal client. Install it, then come back.</p><div className="ms-row"><code className="ms-cmd">brew install signal-cli</code><Copy text="brew install signal-cli" /><Ext href="https://github.com/AsamK/signal-cli#installation">Other systems</Ext></div></Step>;
  return <>
    {c && <Trouble c={c} run={run} />}
    {c?.qr ? <div className="ms-pair"><QR text={c.qr} /><div><b>Scan this with Signal on your phone</b><p>Signal → Settings → Linked devices → Link a new device. Switchyard joins as a linked device, like Signal Desktop, and listens to Note to Self only.</p></div></div>
      : <Step title="Link your Signal"><p>Switchyard joins your account as a linked device and listens to Note to Self only: you write yourself a note and the answer comes back there.</p>
        <div className="ms-row"><button className="sp-btn primary" disabled={!!busy || c?.status === "connecting"} onClick={() => void run("link", async () => { if (!c) await add("signal", {}); const id = (await call<View>("state")).channels.find((x) => x.kind === "signal")!.id; await call("signalLink", { id }); })}>{busy === "link" || c?.status === "connecting" ? "Asking Signal…" : "Show the link code"}</button></div></Step>}
  </>;
}

function Options({ c, v, busy, run, close }: { c: Channel; v: View; busy: string; run: P["run"]; close(): void }) {
  const [sure, setSure] = useState(false);
  const set = (patch: Record<string, unknown>) => void run("set", () => call("set", { id: c.id, ...patch }));
  return <>
    {c.owner && <div className="cn-opts">
      {v.homes.length > 1 && <div className="cn-opt"><span><b>Startup</b><i>Which startup this app talks to. You can also say "switch &lt;name&gt;" in the chat.</i></span><Select value={c.home} onChange={(x) => set({ home: x })} options={v.homes.map((h) => ({ value: h.home, label: h.company }))} /></div>}
      <div className="cn-opt"><span><b>Tell me when something needs me</b><i>Review items, decisions for you and finished work, within a minute.</i></span><Select value={c.notify ? "on" : "off"} onChange={(x) => set({ notify: x === "on" })} options={[{ value: "on", label: "Yes" }, { value: "off", label: "No" }]} /></div>
      <div className="cn-opt"><span><b>Do what I plainly ask</b><i>On: "have marketing write the launch post" is done at once. Off: it always asks "Shall I?" first. Its own suggestions always wait for your yes.</i></span><Select value={c.autoApply ? "on" : "off"} onChange={(x) => set({ autoApply: x === "on" })} options={[{ value: "on", label: "At once" }, { value: "off", label: "Ask first" }]} /></div>
      <div className="cn-opt"><span><b>May approve review items</b><i>Payments, personal information, private keys and authority. Off: approve those in the app. On: "approve B-…" works here, so anyone holding your unlocked phone could too.</i></span><Select value={c.canApprove ? "on" : "off"} onChange={(x) => set({ canApprove: x === "on" })} options={[{ value: "off", label: "No, only in the app" }, { value: "on", label: "Yes, on my word" }]} /></div>
    </div>}
    <div className="cn-foot"><span className="sp-note">{c.pairMode === "self" ? "Only your own conversation with yourself is read." : c.owner ? `Only ${c.owner.name} is answered. Everyone else gets nothing.` : "Nobody is answered until you connect."}</span>
      {sure ? <><span className="ya-sure">Remove {c.name}? Its token is erased from this computer.</span><button className="sp-btn" onClick={() => setSure(false)}>Keep</button><button className="sp-btn danger" onClick={() => void run("remove", async () => { await call("remove", { id: c.id }); close(); })}>Remove</button></>
        : <>{c.owner && c.status === "online" && <button className="sp-btn" disabled={!!busy} onClick={() => void run("test", () => call("test", { id: c.id }))}>{busy === "test" ? "Sending…" : "Send me a test"}</button>}
          {c.owner && c.pairMode === "code" && <button className="sp-btn" disabled={!!busy} onClick={() => void run("unpair", () => call("unpair", { id: c.id }))}>Connect a different account</button>}
          <button className="sp-btn" disabled={!!busy} onClick={() => set({ enabled: !c.enabled })}>{c.enabled ? "Turn off" : "Turn on"}</button>
          <button className="sp-btn danger" onClick={() => setSure(true)}>Remove</button></>}</div>
  </>;
}
