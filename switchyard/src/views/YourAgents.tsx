// Your agents (electron/bridge.cjs, core/bridge.mjs): the founder's own always-on agent runs this startup from wherever the
// founder talks to it.
//  - On this computer: Hermes Agent and OpenClaw connect in one click (a local MCP server entry and the Switchyard skill).
//    Nothing goes over the network and there is no key.
//  - Elsewhere: only over HTTPS, through Tailscale (private to your devices, or public with Funnel), your own HTTPS
//    address, or a temporary link for a quick try. Claude and ChatGPT sign in (OAuth) and you approve each one here;
//    the rest get a key that lives in their own secret file and is shown masked here.
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { Select } from "../components";
import { useSnapshot } from "../lib/store";
import { Tile } from "./Connections";
import "../settings.css";

type Kind = "hermes" | "openclaw" | "claw" | "grok" | "claude" | "chatgpt" | "other";
type Agent = { id: string; kind: Kind; name: string; createdAt: string; connectedAt?: string; canApprove: boolean; lastSeen: string | null; hasToken: boolean; notifySecretSet: boolean; oauthClient?: string; tokenExpires?: string; notify: { url: string; kind: "openclaw" | "generic"; last?: { at: string; ok: boolean; status?: number; sent?: number; error?: string } | null } | null };
type TS = { installed: boolean; running?: boolean; state?: string; host?: string | null; port?: number | null; mode?: "private" | "public" | null };
type Addr = { private: string | null; public: string | null; best: string | null; tailscale: TS; ownUrl: string | null; quick: { url: string | null; starting: boolean; error: string | null; on: boolean } };
type View = { enabled: boolean; port: number; listening: { port: number } | null; error: string | null; company: string; addresses: Addr; agents: Agent[] };
type Fill = { text: string; shown: string };
type Setup = { name: string; envName: string; launcher: string; hasKey: boolean; masked: string; base: string | null; url: string | null; private: string | null; public: string | null; oauth: boolean;
  local: { hermes: string; openclaw: string; openclawJson: string; claw: string };
  remote: { hermesEnv: Fill; hermes: string; hermesSkill: string; openclawEnv: Fill; openclaw: string; claw: string; grok: Fill; rest: string; key: Fill } | null };
type BridgeApi = { bridge(op: string, arg?: unknown): Promise<unknown>; onBridge(cb: () => void): () => void };
const api = (): BridgeApi | null => { const w = (window as unknown as { switchyard?: Partial<BridgeApi> }).switchyard; return w?.bridge && w.onBridge ? (w as BridgeApi) : null; };
const call = <T,>(op: string, arg?: unknown) => (api() ?? (() => { throw new Error("this lives in the desktop app"); })()).bridge(op, arg) as Promise<T>;
const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

const SIGN_IN: Kind[] = ["chatgpt"];   // cloud only: no local way in, so the card opens its sign-in steps
const KINDS: { kind: Kind; name: string; logo: string | null; where: string; blurb: string }[] = [
  { kind: "hermes", name: "Hermes Agent", logo: "agent-hermes", where: "This computer or your server", blurb: "Nous Research's agent: iMessage, WhatsApp, Telegram, Discord, Slack, Signal, email and its own app." },
  { kind: "openclaw", name: "OpenClaw", logo: "agent-openclaw", where: "This computer or your server", blurb: "The always-on claw: WhatsApp, Telegram, iMessage, Discord, Slack, Signal and many more channels." },
  { kind: "claw", name: "NanoClaw, PicoClaw, ZeroClaw", logo: null, where: "Any claw that takes MCP servers", blurb: "The smaller claws and their forks: the same setup, one MCP server entry." },
  { kind: "claude", name: "Claude", logo: "agent-claude", where: "One click in the Claude app", blurb: "The Claude desktop app on this computer in one click; Claude on the web and phone by signing in." },
  { kind: "chatgpt", name: "ChatGPT", logo: "agent-chatgpt", where: "Sign in with ChatGPT", blurb: "An app in ChatGPT developer mode, with OAuth. You approve the sign-in here." },
  { kind: "grok", name: "Grok", logo: "agent-grok", where: "xAI API remote MCP", blurb: "Grok and Grok bots built on the xAI API's remote MCP tool." },
  { kind: "other", name: "Another agent or bot", logo: null, where: "MCP or a JSON API", blurb: "Anything that speaks MCP over HTTPS, or a bot that can call a JSON API with a key." },
];
const kindOf = (k: Kind) => KINDS.find((x) => x.kind === k) ?? KINDS[KINDS.length - 1];
const ago = (iso: string | null) => { if (!iso) return "not used yet"; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 2 ? "used just now" : m < 60 ? `used ${m} min ago` : m < 1440 ? `used ${Math.round(m / 60)} h ago` : `used ${Math.round(m / 1440)} d ago`; };

/** A block to copy. `shown` is what the window draws (a key masked); `text` is what the copy carries. */
function Copy({ text, shown, label }: { text: string; shown?: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <div className="ya-copy"><pre title="Click to copy" onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}>{shown ?? text}</pre><i>{done ? "copied" : label ?? "copy"}</i></div>;
}
function Step({ n, title, children }: { n?: string; title: string; children: ReactNode }) { return <div className="ya-step"><b>{n && <em>{n}</em>}{title}</b>{children}</div>; }

export default function YourAgents() {
  const s = useSnapshot();
  const [v, setV] = useState<View | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<string | null>(null); const [guide, setGuide] = useState<Kind | null>(null);
  const [setup, setSetup] = useState<Record<string, Setup>>({}); const [result, setResult] = useState<Record<string, { done: string[]; todo: string[] }>>({});
  const refresh = () => void call<View>("state").then(setV, (e) => setErr(clean(e)));
  useEffect(() => { if (!api()) return; refresh(); return api()!.onBridge(refresh); }, []);
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr(clean(e)); } setBusy(""); refresh(); };
  // reading a setup never blocks the buttons (it can take a moment while Tailscale answers)
  const load = (id: string) => call<Setup>("setup", { id }).then((x) => setSetup((m) => ({ ...m, [id]: x })), (e) => setErr(clean(e)));
  const show = async (id: string) => { if (open === id) { setOpen(null); return; } setOpen(id); setGuide(null); await load(id); };
  // the address an agent elsewhere uses changes when Tailscale or a link turns on: the open setup follows
  const addrKey = v ? `${v.addresses.best}` : "";
  useEffect(() => { if (open) void load(open); }, [addrKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!api()) return <div className="sp"><div className="sp-col"><h1>Your agents</h1><p className="sp-lede">Connecting your own agent lives in the desktop app.</p></div></div>;
  if (!v) return <div className="sp"><div className="sp-col"><div className="empty">{err ?? "Opening…"}</div></div></div>;
  const company = v.company || s.roster.company || "your startup";
  const add = (kind: Kind) => {
    if (SIGN_IN.includes(kind)) { setGuide(guide === kind ? null : kind); setOpen(null); return; }
    // one connection per agent: a card for an agent already here opens it instead of adding a copy
    void run(`add-${kind}`, async () => { const r = await call<{ id: string }>("add", { kind }); setOpen(r.id); setGuide(null); void load(r.id); });
  };
  const A = v.addresses;

  return <div className="sp"><div className="sp-col wide">
    <div className="cn-top"><div><h1>Your agents</h1>
      <p className="sp-lede" style={{ marginTop: 10 }}>Run {company} from the agent you already talk to. Message Hermes, OpenClaw, Claude, ChatGPT or Grok on iMessage, WhatsApp, Telegram, Discord, Slack or its own app: it asks Switchyard what needs you, gives the team work, answers decisions, signs off work and presses Stop, as you.</p></div></div>
    {err && <div className="sp-err">{err}</div>}

    <div className="sp-h"><b>Connect an agent</b><span>Each connection is its own, for this startup. Remove it and that agent is out.</span></div>
    <div className="ya-kinds">{KINDS.map((k) => <button key={k.kind} className={`ya-kind ${guide === k.kind ? "on" : ""}`} disabled={!!busy} onClick={() => add(k.kind)}>
      <Tile name={k.name} id={k.logo} size={34} /><span><b>{k.name}</b><i>{k.blurb}</i><small>{k.where}</small></span>
    </button>)}</div>
    {guide && <SignInGuide kind={guide} addr={A} company={company} />}

    {v.agents.length > 0 && <><div className="sp-h"><b>Connected</b><span>Everything you can do in the app, as you. Review items (payments, personal information, private keys, authority) stay with you in the app unless you allow a connection to approve them.</span></div>
      <div className="sp-group">{v.agents.map((a) => <div key={a.id}>
        <Row a={a} open={open === a.id} busy={busy} toggle={() => void show(a.id)}
          rename={(name) => run("rename", () => call("set", { id: a.id, name }))}
          remove={() => run("remove", async () => { await call("remove", { id: a.id }); if (open === a.id) setOpen(null); })} />
        {open === a.id && <Manage a={a} v={v} setup={setup[a.id]} result={result[a.id]} busy={busy}
          connect={() => run("connect", async () => { const r = await call<{ done: string[]; todo: string[] }>("connect", { id: a.id }); setResult((m) => ({ ...m, [a.id]: r })); })}
          makeKey={() => run("key", async () => { const x = await call<Setup>("key", { id: a.id }); setSetup((m) => ({ ...m, [a.id]: x })); })}
          test={() => run("test", async () => { const r = await call<{ ok: boolean; tools: number | null; via: string }>("test", { id: a.id }); if (!r.ok) throw new Error(`${r.via} did not answer`); setResult((m) => ({ ...m, [a.id]: { done: [r.tools == null ? `${r.via} answers.` : `${r.via} answered with ${r.tools} Switchyard tools.`], todo: m[a.id]?.todo ?? [] } })); })}
          set={(patch) => run("set", () => call("set", { id: a.id, ...patch }))} />}
      </div>)}</div></>}

    <Reach v={v} busy={busy} run={run} />
    <p className="sp-note">Every connection acts as you and is recorded as you. Plain HTTP never leaves this computer; keys and sign-ins are kept on this computer, never in the startup's folder.</p>
  </div></div>;
}

/** How agents that are not on this computer reach Switchyard: always HTTPS, never this computer's own address. */
function Reach({ v, busy, run }: { v: View; busy: string; run(what: string, f: () => Promise<unknown>): Promise<void> }) {
  const A = v.addresses; const t = A.tailscale;
  const [own, setOwn] = useState(A.ownUrl ?? ""); const [editOwn, setEditOwn] = useState(false);
  const inUse = Boolean(t.mode || A.ownUrl || A.quick.on);
  const [shown, setShown] = useState(inUse);
  const ts = (mode: "private" | "public" | "off") => run(`ts-${mode}`, () => call("tailscale", { mode }));
  if (!shown) return <button className="ya-more" onClick={() => setShown(true)}>
    <span><b>Agents on another machine or in the cloud</b><i>Only for ChatGPT, Grok, Claude on your phone, or an agent on a server. An agent on this computer needs none of this.</i></span><Icon name="down" size={16} /></button>;
  return <>
    <div className="sp-h"><b>Agents on another machine or in the cloud</b><span>Switchyard only listens on this computer. Pick one way to carry it safely over HTTPS; you need just one.{!inUse && <> <button className="ya-link" onClick={() => setShown(false)}>Hide</button></>}</span></div>
    {!v.enabled || !v.listening ? <div className="sp-group"><div className="sp-row"><span className="sp-ico"><Icon name="link" size={17} /></span>
      <span className="sp-t"><b>{v.enabled ? "Not answering" : "Turned off"}</b><i>{v.error ?? "Agents on this computer still work: they start Switchyard themselves."}</i></span>
      <span className="sp-acts"><button className="sp-btn" disabled={!!busy} onClick={() => void run("server", () => call("server", { enabled: true }))}>Turn on</button></span></div></div>
    : <div className="sp-group">
      <div className="sp-row ya-reach"><span className="sp-ico"><Icon name="shield" size={17} /></span>
        <span className="sp-t"><b>Tailscale{t.running && <span className="sp-tag">on this computer</span>}</b>
          <i>{!t.installed ? "A free app that links your own devices privately. Worth it if your agent runs on your own server; skip it otherwise."
            : !t.running ? `Installed, ${String(t.state ?? "not connected").toLowerCase()}. Open Tailscale and sign in.`
            : t.mode === "private" ? <>Private: <code>{A.private}</code>. Only your own devices on your tailnet can reach it, like a Hermes or OpenClaw on your server.</>
            : t.mode === "public" ? <>Public with Funnel: <code>{A.public}</code>. Anyone can reach the address; only a connection's key or an approved sign-in gets in. Use this for Claude, ChatGPT and Grok.</>
            : <>Connected as <code>{t.host}</code>. Choose private (your devices only) or public (Funnel, for cloud agents).</>}</i></span>
        <span className="sp-acts">{!t.installed ? <a className="sp-btn" href="https://tailscale.com/download" target="_blank" rel="noreferrer">Get Tailscale</a>
          : t.running ? <Select value={t.mode ?? "off"} onChange={(x) => void ts(x as "private" | "public" | "off")} options={[{ value: "off", label: "Not through Tailscale" }, { value: "private", label: "Private to my devices" }, { value: "public", label: "Public (Funnel)" }]} />
          : null}</span></div>
      <div className="sp-row ya-reach"><span className="sp-ico"><Icon name="globe" size={17} /></span>
        <span className="sp-t"><b>Your own HTTPS address</b>
          <i>{A.ownUrl && !editOwn ? <>Agents use <code>{A.ownUrl}/mcp</code>. Your proxy (Caddy, nginx, a Cloudflare named tunnel) forwards it to <code>127.0.0.1:{v.listening.port}</code> on this computer.</> : <>Already run a reverse proxy or a named tunnel with your own domain? Point it at <code>127.0.0.1:{v.listening.port}</code> and enter its address.</>}</i>
          {(editOwn || !A.ownUrl) && <span className="ya-own"><input className="sp-in mono" placeholder="https://agents.example.com" value={own} onChange={(e) => setOwn(e.target.value)} />
            <button className="sp-btn" disabled={!!busy || !own.trim()} onClick={() => void run("own", async () => { await call("server", { ownUrl: own.trim() }); setEditOwn(false); })}>Save</button></span>}</span>
        <span className="sp-acts">{A.ownUrl && !editOwn && <><button className="sp-btn" onClick={() => setEditOwn(true)}>Change</button><button className="sp-btn" disabled={!!busy} onClick={() => void run("own", () => call("server", { ownUrl: null }))}>Remove</button></>}</span></div>
      <div className="sp-row ya-reach"><span className="sp-ico"><Icon name="clock" size={17} /></span>
        <span className="sp-t"><b>Temporary link</b>
          <i>{A.quick.error ?? (A.quick.url ? <>Open at <code>{A.quick.url}</code> until you close it or quit. The address changes every time, so agents set up with it stop working when it closes.</> : A.quick.starting ? "Opening…" : "To try a cloud agent in a minute, through a free Cloudflare quick tunnel. For everyday use, choose Tailscale or your own address.")}</i></span>
        <span className="sp-acts"><button className="sp-btn" disabled={!!busy || A.quick.starting} onClick={() => void run("quick", () => call("quick", { on: !A.quick.on }))}>{A.quick.on ? "Close it" : "Open one"}</button></span></div>
    </div>}
  </>;
}

/** Claude and ChatGPT: no key. They sign in, and the founder approves the sign-in in this app and picks the startup. */
function SignInGuide({ kind, addr, company, inline }: { kind: Kind; addr: Addr; company: string; inline?: boolean }) {
  const k = kindOf(kind); const url = addr.public ? `${addr.public}/mcp` : null;
  return <div className={inline ? "ya-guide-inline" : "cn-manage ya-manage ya-guide"}>
    {!url ? <div className="sp-note ya-warn">{k.name} {kind === "claude" ? "on the web and phone" : ""} connects from {kind === "claude" ? "Anthropic's" : "OpenAI's"} servers, so it needs an address the internet can reach: open "Agents on another machine or in the cloud" at the bottom of this page.{kind === "claude" ? " On this computer, the Claude app connects in one click with nothing to set up." : ""}</div> : <>
      <Step title={kind === "claude" ? "In Claude: Settings → Connectors → Add custom connector" : "In ChatGPT: Settings → Apps → Advanced settings → Developer mode, then Create app"}>
        <p>Name it Switchyard and paste this address{kind === "chatgpt" ? ". For authentication choose OAuth" : ""}. Leave the client ID and secret empty: {k.name} registers itself.</p>
        <Copy text={url} label="copy address" />
      </Step>
      <Step title={`Sign in, then allow it here`}>
        <p>{k.name} opens a sign-in. Switchyard comes to the front and asks you to allow it and which startup it runs ({company} or another). Nothing connects until you press Allow. It then appears under Connected, where you can remove it at any time.</p>
      </Step>
      <Step title="Talk to it">
        <p>{kind === "claude" ? "Turn on the Switchyard connector in a chat, on any device you use Claude on." : "Pick the Switchyard app in a chat (developer mode)."} Then: "What needs me in Switchyard?"</p>
      </Step>
    </>}
  </div>;
}

/** A connection's row: its name (rename in place), what it is, and Remove right there, asked once. */
function Row({ a, open, busy, toggle, rename, remove }: { a: Agent; open: boolean; busy: string; toggle(): void; rename(n: string): void; remove(): void }) {
  const [editing, setEditing] = useState(false); const [name, setName] = useState(a.name); const [sure, setSure] = useState(false);
  const status = a.oauthClient ? ago(a.lastSeen) : a.lastSeen ? ago(a.lastSeen) : a.connectedAt ? "connected, waiting for its first message" : "not set up yet";
  const save = () => { setEditing(false); if (name.trim() && name.trim() !== a.name) rename(name.trim()); else setName(a.name); };
  return <div className="sp-row ya-row"><Tile name={a.name} id={kindOf(a.kind).logo} size={34} />
    <span className="sp-t">{editing
      ? <input className="sp-in ya-name" autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setName(a.name); setEditing(false); } }} />
      : <b><button className="ya-name-btn" title="Click to rename" onClick={() => { setName(a.name); setEditing(true); }}>{a.name}</button>{a.oauthClient && <span className="sp-tag">signed in</span>}{a.canApprove && <span className="sp-tag">may approve reviews</span>}{a.notify && <span className="sp-tag">pushes to it</span>}</b>}
      <i>{kindOf(a.kind).name} · {status}</i></span>
    <span className="sp-acts">{sure
      ? <><span className="ya-sure">Remove {a.name}? It loses access at once.</span><button className="sp-btn" onClick={() => setSure(false)}>Keep</button><button className="sp-btn danger" disabled={busy === "remove"} onClick={() => { setSure(false); remove(); }}>Remove</button></>
      : <><button className="sp-btn" onClick={toggle}>{open ? "Close" : a.oauthClient || a.connectedAt || a.lastSeen ? "Manage" : "Set up"}</button><button className="sp-btn ya-trash" title="Remove" onClick={() => setSure(true)}><Icon name="trash" size={15} /></button></>}</span>
  </div>;
}

function Manage({ a, v, setup, result, busy, connect, makeKey, test, set }: { a: Agent; v: View; setup?: Setup; result?: { done: string[]; todo: string[] }; busy: string; connect(): void; makeKey(): void; test(): void; set(p: Record<string, unknown>): void }) {
  const [hook, setHook] = useState(a.notify?.url ?? ""); const [hookKind, setHookKind] = useState<"openclaw" | "generic">(a.notify?.kind ?? (a.kind === "openclaw" ? "openclaw" : "generic")); const [secret, setSecret] = useState("");
  const cloud = a.kind === "grok";
  const [where, setWhere] = useState<"here" | "remote">(cloud || a.oauthClient ? "remote" : "here");
  const k = kindOf(a.kind);
  const oneClick = (a.kind === "hermes" || a.kind === "openclaw" || a.kind === "claude") && where === "here";
  const R = setup?.remote ?? null;
  return <div className="cn-manage ya-manage">
    {a.oauthClient ? <Step title="Signed in">
      <p>{a.name} signed in and you allowed it{a.tokenExpires ? `; its access renews by itself (next by ${new Date(a.tokenExpires).toLocaleDateString()})` : ""}. Remove it here to cut it off at once.</p>
    </Step> : setup ? <>
      {!cloud && <div className="cn-ways"><button className={where === "here" ? "on" : ""} onClick={() => setWhere("here")}>{a.kind === "claude" ? "Claude app on this computer" : "On this computer"}</button><button className={where === "remote" ? "on" : ""} onClick={() => setWhere("remote")}>{a.kind === "claude" ? "Claude on the web and phone" : "On a server or another computer"}</button></div>}
      {where === "here" && <>
        {oneClick && <Step title="Connect in one click">
          <p>{a.kind === "claude" ? "Adds Switchyard to the Claude desktop app." : `Adds Switchyard to ${k.name} and installs the Switchyard skill, which teaches it when and how to run the startup.`} {k.name} starts Switchyard itself: nothing goes over the network, there is no key and nothing else to install. Your {k.name} settings are backed up first.</p>
          <div><button className="sp-btn primary" disabled={!!busy} onClick={connect}>{busy === "connect" ? "Connecting…" : `Connect ${k.name}`}</button></div>
        </Step>}
        {result && <div className="ya-result">{result.done.map((x) => <div key={x} className="sp-ok"><Icon name="check" size={13} /> {x}</div>)}{result.todo.map((x) => <div key={x} className="sp-note">→ {x}</div>)}</div>}
        {a.kind === "hermes" && <Step title="Or by hand, in ~/.hermes/config.yaml"><Copy text={setup.local.hermes} /></Step>}
        {a.kind === "openclaw" && <Step title="Or by hand, in a terminal"><Copy text={setup.local.openclaw} /></Step>}
        {(a.kind === "claw" || a.kind === "other") && <Step title="Add this MCP server to its config"><Copy text={setup.local.claw} /><span className="sp-note">PicoClaw: under tools.mcp.servers in ~/.picoclaw/config.json. NanoClaw and ZeroClaw: their MCP server settings, same command and arguments.</span></Step>}
      </>}
      {where === "remote" && a.kind === "claude" && <SignInGuide kind="claude" addr={v.addresses} company={v.company} inline />}
      {where === "remote" && a.kind !== "claude" && <>
        {!setup.base ? <div className="sp-note ya-warn">An agent on another machine needs a way to reach this computer: open "Agents on another machine or in the cloud" at the bottom of this page and pick one. Then come back here.</div>
        : cloud && !setup.public ? <div className="sp-note ya-warn">Grok calls Switchyard from xAI's servers, so it needs an address the internet can reach: open "Agents on another machine or in the cloud" at the bottom of this page.</div>
        : !setup.hasKey ? <Step title="Create a key for this connection">
            <p>Every call from {k.name} carries it. You put it in {k.name}'s own secret file once; it never sits in a config file or a chat. You can replace or revoke it here at any time.</p>
            <div><button className="sp-btn primary" disabled={!!busy} onClick={makeKey}>{busy === "key" ? "Creating…" : "Create the key"}</button></div>
          </Step>
        : R && <>
          <div className="ya-addr"><span>Address</span><code>{setup.url}</code><span className="ya-addr-tag">{setup.url?.startsWith(setup.private ?? "\u0000") ? "Tailscale, private" : "public HTTPS"}</span></div>
          <div className="ya-addr"><span>Key</span><code>{R.key.shown}</code><KeyCopy fill={R.key} /></div>
          {a.kind === "hermes" && <>
            <Step title="On the server, put the key in Hermes's secret file"><Copy text={R.hermesEnv.text} shown={R.hermesEnv.shown} /></Step>
            <Step title="Add Switchyard to ~/.hermes/config.yaml"><Copy text={R.hermes} /><span className="sp-note">Hermes fills in <code>{`\${${setup.envName}}`}</code> from its .env when it starts, so the key never sits in the config.</span></Step>
            <Step title="Install the Switchyard skill"><Copy text={R.hermesSkill} /><span className="sp-note">Then restart Hermes, or send it /reload-mcp.</span></Step>
          </>}
          {a.kind === "openclaw" && <>
            <Step title="On the server, put the key in OpenClaw's secret file"><Copy text={R.openclawEnv.text} shown={R.openclawEnv.shown} /></Step>
            <Step title="Add Switchyard to ~/.openclaw/openclaw.json"><Copy text={R.openclaw} /><span className="sp-note">Then restart the gateway: <code>openclaw gateway restart</code>.</span></Step>
          </>}
          {a.kind === "claw" && <Step title="Add this MCP server, with the key in an environment variable"><Copy text={R.claw} /><span className="sp-note">Set <code>{setup.envName}</code> where the claw keeps its secrets.</span></Step>}
          {a.kind === "grok" && <Step title="Grok (xAI API, Python SDK)"><Copy text={R.grok.text} shown={R.grok.shown} /><span className="sp-note">Keep <code>{setup.envName}</code> in your bot's secret store. Any Grok bot built on the xAI API passes the same remote MCP tool.</span></Step>}
          {a.kind === "other" && <>
            <Step title="An MCP client (streamable HTTP)"><p>Address above, with the header <code>Authorization: Bearer &lt;key&gt;</code>.</p></Step>
            <Step title="A bot without MCP: the JSON API"><Copy text={R.rest} /><span className="sp-note">GET /v1/tools lists the tools; POST /v1/call runs one; POST /v1/ask asks the Switchyard assistant; GET /v1/updates?since=N is what changed.</span></Step>
          </>}
          {result && <div className="ya-result">{result.done.map((x) => <div key={x} className="sp-ok"><Icon name="check" size={13} /> {x}</div>)}</div>}
        </>}
      </>}
      <Step title="Talk to it">
        <p>Message your agent from any of its channels: "What needs me in Switchyard?" · "Have engineering ship the pricing page by Friday" · "Go with option 2" · "Stop everything".</p>
      </Step>
    </> : <div className="sp-note">Getting the setup…</div>}

    <div className="cn-opts">
      <div className="cn-opt"><span><b>May approve review items</b><i>Payments, personal information, private keys and authority & upgrades. Off: your agent reads them to you and you approve in the app. On: it may approve on your word in the chat, so anyone who can message it as you could too.</i></span>
        <Select value={a.canApprove ? "on" : "off"} onChange={(x) => set({ canApprove: x === "on" })} options={[{ value: "off", label: "No, only in the app" }, { value: "on", label: "Yes, on my word" }]} /></div>
      <div className="cn-opt ya-hook"><span><b>Tell it when something needs me</b><i>{a.notify?.last ? (a.notify.last.ok ? `Last sent ${new Date(a.notify.last.at).toLocaleString()} (${a.notify.last.sent ?? 0}).` : `Last try failed: ${a.notify.last.error ?? `HTTP ${a.notify.last.status}`}.`) : "Switchyard posts review items, decisions for you and finished work to your agent's webhook within a minute, and it messages you on your usual channel. Or ask your agent to check Switchyard every 15 minutes."}</i>
        <div className="ya-hook-f">
          <Select value={hookKind} onChange={(x) => setHookKind(x as "openclaw" | "generic")} options={[{ value: "openclaw", label: "OpenClaw /hooks/agent" }, { value: "generic", label: "Any webhook (signed)" }]} />
          <input className="sp-in mono" placeholder={hookKind === "openclaw" ? "https://your-server/hooks/agent" : "https://… (a Hermes webhook route, n8n, your bot)"} value={hook} onChange={(e) => setHook(e.target.value)} />
          <input className="sp-in mono" type="password" placeholder={a.notifySecretSet ? "secret saved; type to replace" : hookKind === "openclaw" ? "the hooks token" : "a signing secret"} value={secret} onChange={(e) => setSecret(e.target.value)} />
          <button className="sp-btn" disabled={!!busy || !hook.trim()} onClick={() => set({ notify: { url: hook.trim(), kind: hookKind, ...(secret ? { secret } : {}) } })}>Save</button>
          {a.notify && <button className="sp-btn" disabled={!!busy} onClick={() => { setHook(""); set({ notify: null }); }}>Turn off</button>}
        </div></span></div>
    </div>
    <div className="cn-foot"><span className="sp-note">{a.oauthClient ? "Its sign-in is kept on this computer only." : "Its key is kept on this computer only, never in the startup's folder."}</span>
      {v.listening && (setup?.hasKey || a.oauthClient) && <button className="sp-btn" disabled={!!busy} onClick={test}>Test</button>}
      {!a.oauthClient && setup?.hasKey && <button className="sp-btn" disabled={!!busy} onClick={makeKey}>Replace key</button>}</div>
  </div>;
}

function KeyCopy({ fill }: { fill: Fill }) {
  const [done, setDone] = useState(false);
  return <button className="sp-btn" onClick={() => { void navigator.clipboard.writeText(fill.text); setDone(true); setTimeout(() => setDone(false), 1400); }}>{done ? "Copied" : "Copy key"}</button>;
}
