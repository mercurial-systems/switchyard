// The connections store: the apps the company runs on, connected so agents can read and act in them. Connected apps
// first (with who may use each and whether it may change things), then the catalogue by category, then anything from
// the open registry. Keys and approvals go to this computer's key vault (electron/connections.cjs); nothing here
// ever shows one back.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { connections, hasDesktop, useConnections, type App, type Conn, type ConnectFields, type ConnState, type Field, type RegistryHit, type Way } from "../lib/connections";
import { PALETTE, hash } from "../lib/characters";
import { appIcon } from "../lib/appIcons";
import { Icon } from "../components/Icon";
import { useSnapshot } from "../lib/store";
import { fmtAgo, toMs, useNow } from "../components";
import "../settings.css";
import {OrganizationPicker} from "../components/OrganizationPicker";

const WAY_NAME: Record<Way["kind"], string> = { approve: "Approve in your browser", app: "With an app you register", key: "With a key", local: "Runs on this computer", open: "No sign-in needed" };
const tint = (name: string) => PALETTE[hash(name) % PALETTE.length][1];
const GLYPH: Record<string, string> = { browser: "atlas", files: "folder", fetch: "download", "model-local": "chip" };
const bleed = new Map<string, boolean>();
/** Whether a mark brings its own filled background (its corners are opaque): then it fills the tile like an app icon. */
function useBleed(src: string | null): boolean {
  const [full, setFull] = useState(src ? bleed.get(src) ?? false : false);
  useEffect(() => {
    if (!src || bleed.has(src)) { setFull(src ? bleed.get(src)! : false); return; }
    const img = new Image();
    img.onload = () => {
      let v = false;
      try { const c = document.createElement("canvas"); c.width = c.height = 24; const g = c.getContext("2d")!; g.drawImage(img, 0, 0, 24, 24); const at = (x: number, y: number) => g.getImageData(x, y, 1, 1).data[3]; v = [at(2, 2), at(21, 2), at(2, 21), at(21, 21), at(1, 12), at(22, 12)].every((a) => a > 200); } catch { /* stays a bare mark */ }
      bleed.set(src, v); setFull(v);
    };
    img.src = src;
  }, [src]);
  return full;
}
/** An app's own mark, drawn as an app icon; a Bridle glyph for a tool that is not an app; else a tinted letter. */
export function Tile({ name, id, size = 38 }: { name: string; id?: string | null; size?: number }) {
  const src = appIcon(id); const full = useBleed(src);
  const box = { width: size, height: size, borderRadius: size * 0.27 };
  if (src) return <span className={`sp-ico cn-tile mark ${full ? "full" : ""}`} style={box}><img src={src} alt="" draggable={false} /></span>;
  if (id && GLYPH[id]) return <span className="sp-ico cn-tile" style={box}><Icon name={GLYPH[id]} size={size * 0.5} /></span>;
  const c = tint(name);
  return <span className="sp-ico cn-tile" style={{ ...box, background: `color-mix(in srgb, ${c} 16%, #0b0b0b)`, borderColor: `color-mix(in srgb, ${c} 34%, transparent)`, color: c, fontSize: size * 0.42 }}>{name.replace(/^(A |The )/, "")[0]?.toUpperCase()}</span>;
}
const OfficialServers=lazy(()=>import("./OfficialServers"));

type Target = { app: App; hostedIndex?:number } | { custom: true; name?:string } | { hit: RegistryHit };

export default function Connections() {
  const st = useConnections(); const s = useSnapshot(); const now = useNow(30_000);
  const [q, setQ] = useState(""); const [cat, setCat] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [hits, setHits] = useState<RegistryHit[] | null>(null); const [searching, setSearching] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState("");

  const query = q.trim().toLowerCase();
  const official=cat==="official";
  useEffect(() => {
    let live=true;
    setHits(null); if (official || query.length < 3 || !hasDesktop) return;
    setSearching(true);
    const t = setTimeout(() => { connections.search(query).then((h) => live && setHits(h), () => live && setHits([])).finally(() => live && setSearching(false)); }, 450);
    return () => { live=false; clearTimeout(t); setSearching(false); };
  }, [query,official]);

  const connectedIds = useMemo(() => new Set((st?.items ?? []).map((c) => c.catalogId).filter(Boolean)), [st]);
  const stack = useMemo(() => new Set((s.roster.profile?.tools ?? []).map((t) => t.id)), [s.roster.profile]);
  const apps = useMemo(() => (st?.catalog ?? []).filter((a) => (cat === "all" || a.cat === cat) && (!query || `${a.name} ${a.blurb}`.toLowerCase().includes(query))), [st, cat, query]);
  const mine = useMemo(() => (st?.catalog ?? []).filter((a) => !connectedIds.has(a.id) && [...stack].some((t) => a.id === t || a.id.startsWith(`${t}-`) || t.startsWith(a.id))), [st, stack, connectedIds]);
  const usesOf = (id: string) => (st?.uses ?? []).filter((u) => u.connection === id);
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr((e as Error).message); } setBusy(""); };

  if (!hasDesktop) return <div className="sp"><div className="sp-col"><h1>Connections</h1><p className="sp-lede">Connections live in the desktop app.</p></div></div>;
  if (!st) return <div className="sp"><div className="sp-col"><div className="empty">Reading your connections…</div></div></div>;

  function manage(id:string){
    setOpen(id);
    requestAnimationFrame(()=>document.getElementById("connection-"+id)?.scrollIntoView({block:"center"}));
  }
  return <div className="sp"><div className="sp-col wide">
    <div className="cn-top">
      <div><h1>Connections</h1>
        <p className="sp-lede" style={{ marginTop: 10 }}>Connect the apps {s.roster.company || "your company"} runs on. Agents ask Switchyard to use them, so no agent ever holds a key, and every connection starts read-only until you allow changes.</p></div>
      <button className="sp-btn" onClick={() => setTarget({ custom: true })}><Icon name="plus" size={14} />Add your own</button>
    </div>
    {st.readOnly && <div className="sp-note">This is a test window: connections can be looked at here, not changed.</div>}
    {err && <div className="sp-err">{err}</div>}

    {st.items.length > 0 && <>
      <div className="sp-h"><b>Connected</b><span>{st.items.length} {st.items.length === 1 ? "app" : "apps"}</span></div>
      <div className="sp-group">{st.items.map((c) => {
        const uses = usesOf(c.id); const last = uses[0];
        return <div key={c.id} id={"connection-"+c.id} className="cn-item">
          <div className="sp-row">
            <Tile name={c.name} id={c.catalogId} />
            <span className="sp-t"><b>{c.name}
              {!c.enabled ? <span className="sp-tag">off</span> : c.status === "ok" ? <span className="sp-tag on">connected</span> : c.status === "approve" ? <span className="sp-tag warn">approve again</span> : <span className="sp-tag bad">not working</span>}
              <span className="sp-tag">{c.changes ? "can make changes" : "read-only"}</span></b>
              <i>{c.supportsOrganizations && (c.organization?.name ?? "Choose organization")+" · "}{c.tools.length} {c.tools.length === 1 ? "tool" : "tools"}{c.way.kind === "local" ? " · runs on this computer" : ` · ${new URL(c.way.url).host}`}{last ? ` · last used ${fmtAgo(toMs(last.ts), now)} by ${last.who === "founder" ? "you" : last.who === "assistant" ? "your assistant" : `@${last.who}`}` : " · not used yet"}</i>
              {c.status !== "ok" && c.error && <i style={{ color: "#f0a596" }}>{c.error}</i>}</span>
            <span className="sp-acts">
              {c.status === "approve" && c.way.kind === "oauth" && <button className="sp-btn primary" disabled={!!busy} onClick={() => run(`re:${c.id}`, () => connections.reconnect(c.id))}>{busy === `re:${c.id}` ? "Waiting for you…" : "Approve again"}</button>}
              <button className="sp-btn" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Close" : "Manage"}</button>
            </span>
          </div>
          {open === c.id && <Manage c={c} st={st} busy={busy} run={run} depts={s.roster.departments.map((d) => ({ id: d.id, name: d.name }))} />}
        </div>;
      })}</div>
    </>}

    <div className={official?"cn-find hosted-tabs":"cn-find"}>
      {!official&&<label className="cn-search"><Icon name="search" size={15} /><input value={q} placeholder="Search apps" onChange={(e) => setQ(e.target.value)} />{q && <button onClick={() => setQ("")} aria-label="Clear"><Icon name="x" size={13} /></button>}</label>}
      <div className="cn-cats">{[["all", "All"], ["official","Official MCP"], ...st.categories].map(([id, name]) => <button key={id} className={cat === id ? "on" : ""} onClick={() => setCat(id)}>{name}</button>)}</div>
    </div>

    {official?<Suspense fallback={<div className="sp-note">Opening directory…</div>}>
      <OfficialServers initialQuery={q} st={st} manage={manage}
        choose={(app,hostedIndex)=>setTarget({app,hostedIndex})}/>
    </Suspense>:<>
    {mine.length > 0 && !query && cat === "all" && <>
      <div className="sp-h"><b>From your setup</b><span>You said {s.roster.company || "the company"} runs on these.</span></div>
      <div className="cn-grid">{mine.map((a) => <Card key={a.id} a={a} onConnect={() => setTarget({ app: a })} />)}</div>
    </>}

    {(query || cat !== "all" ? [[cat, query ? "Apps" : st.categories.find(([id]) => id === cat)?.[1] ?? "Apps"] as [string, string]] : st.categories).map(([id, name]) => {
      const list = query || cat !== "all" ? apps : apps.filter((a) => a.cat === id); if (!list.length) return null;
      return <div key={id} className="cn-sec">
        <div className="sp-h"><b>{name}</b></div>
        <div className="cn-grid">{list.map((a) => <Card key={a.id} a={a} connected={connectedIds.has(a.id)} onConnect={() => setTarget({ app: a })} />)}</div>
      </div>;
    })}
    {apps.length === 0 && <div className="sp-note">No app in the catalogue matches “{q}”.{query.length >= 3 ? " The open registry below may have it, or add your own." : ""}</div>}

    {query.length >= 3 && <div className="cn-sec">
      <div className="sp-h"><b>From the open registry</b><span>Published by their own makers at registry.modelcontextprotocol.io. Switchyard has not checked these.</span></div>
      {searching && !hits ? <div className="sp-note">Searching…</div> : hits && hits.length === 0 ? <div className="sp-note">Nothing there for “{q}”.</div>
        : <div className="sp-group">{(hits ?? []).map((h) => <div key={h.name} className="sp-row">
          <Tile name={h.title} />
          <span className="sp-t"><b>{h.title} <span className="sp-tag warn">unchecked</span></b><i>{h.description || h.name}</i><i><code>{h.name}</code>{h.version ? ` · ${h.version}` : ""} · {h.ways.map((w) => (w.kind === "remote" ? "hosted" : "runs here")).filter((x, i, a) => a.indexOf(x) === i).join(" or ")}</i></span>
          <span className="sp-acts"><button className="sp-btn" disabled={st.readOnly} onClick={() => setTarget({ hit: h })}>Connect</button></span>
        </div>)}</div>}
    </div>}

    </>}
    {!target && st.githubCode && <div className="cn-veil"><div className="sp-group" style={{padding:24}}><GitHubCode code={st.githubCode}/><button className="sp-btn" onClick={()=>void connections.cancel()}>Cancel</button></div></div>}
    {target && <ConnectDialog target={target} st={st} onClose={() => { void connections.cancel(); setTarget(null); }} onDone={(id) => { setTarget(null); if(id)manage(id); }} />}
  </div></div>;
}

function Card({ a, connected, onConnect }: { a: App; connected?: boolean; onConnect(): void }) {
  const w = a.ways[0];
  return <button className={`cn-card ${a.closed ? "closed" : ""}`} onClick={onConnect}>
    <Tile name={a.name} id={a.id} size={40} />
    <span className="cn-card-t"><b>{a.name}</b><i>{a.blurb}</i></span>
    <span className="cn-card-f">{connected ? <span className="sp-tag on">connected</span> : <span className="cn-how">{a.closed ? "Not open to Switchyard yet" : WAY_NAME[w.kind]}</span>}<span className="cn-go">{connected ? "Add another" : a.closed && a.ways.length < 2 ? "Why" : "Connect"}</span></span>
  </button>;
}

function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange(v: boolean): void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`cn-switch ${on ? "on" : ""}`} onClick={() => onChange(!on)}><i /></button>;
}

function Manage({ c, st, busy, run, depts }: { c: Conn; st: ConnState; busy: string; run(what: string, f: () => Promise<unknown>): Promise<void>; depts: { id: string; name: string }[] }) {
  const [armed, setArmed] = useState(false); const [pick, setPick] = useState(false);
  const ro = st.readOnly || !!busy;
  const writers = c.tools.filter((t) => !t.readOnly).length;
  const allowed = c.departments;
  const toggleDept = (id: string) => { const cur = new Set(allowed ?? depts.map((d) => d.id)); if (cur.has(id)) cur.delete(id); else cur.add(id); return connections.toggle(c.id, { departments: cur.size === depts.length ? null : [...cur] }); };
  return <div className="cn-manage">
    <div className="cn-opts">
      {c.supportsOrganizations && <OrganizationPicker key={c.connectedAt} app={c} disabled={ro}/>}
      <Opt title="On" note="Off keeps the connection but nobody can use it." right={<Switch label="On" on={c.enabled} disabled={ro} onChange={(v) => void run("t", () => connections.toggle(c.id, { enabled: v }))} />} />
      <Opt title="Allow changes" note={writers ? `${writers} of its ${c.tools.length} tools can change things in ${c.name}. While this is off, agents can only read.` : `Every tool ${c.name} lists only reads, so this changes nothing today.`} right={<Switch label="Allow changes" on={c.changes} disabled={ro} onChange={(v) => void run("t", () => connections.toggle(c.id, { changes: v }))} />} />
      <Opt title="Your assistant may use it" note="The assistant on Home and in the Founder's Office." right={<Switch label="Assistant" on={c.assistant} disabled={ro} onChange={(v) => void run("t", () => connections.toggle(c.id, { assistant: v }))} />} />
      <Opt title="Departments" note={allowed ? `Open to ${allowed.length} of ${depts.length}: ${allowed.map((id) => depts.find((d) => d.id === id)?.name ?? id).join(", ") || "none"}.` : "Open to every department."} right={<button className="sp-btn" disabled={ro || !depts.length} onClick={() => setPick(!pick)}>{pick ? "Done" : "Choose"}</button>} />
      {pick && <div className="cn-depts">
        <button className={!allowed ? "on" : ""} disabled={ro} onClick={() => void run("t", () => connections.toggle(c.id, { departments: null }))}>Every department</button>
        {depts.map((d) => <button key={d.id} className={!allowed || allowed.includes(d.id) ? "on" : ""} disabled={ro} onClick={() => void run("t", () => toggleDept(d.id))}>{d.name}</button>)}
      </div>}
    </div>
    <div className="cn-tools">
      <div className="cn-tools-h"><span>What agents can do with it</span><button className="sp-btn quiet" disabled={ro} onClick={() => void run(`test:${c.id}`, () => connections.test(c.id))}><Icon name="refresh" size={13} />{busy === `test:${c.id}` ? "Checking…" : "Check again"}</button></div>
      {c.tools.length === 0 ? <div className="sp-note">It has not listed any tools yet.</div> : <ul>{c.tools.map((t) => <li key={t.name} className={!t.readOnly && !c.changes ? "off" : ""}><code>{t.name}</code>{!t.readOnly && <span className="sp-tag">{c.changes ? "changes things" : "off: changes things"}</span>}<span>{t.description}</span></li>)}</ul>}
    </div>
    <div className="cn-foot">
      <span className="sp-note">Agents reach it with <code>switchyard use {c.id} &lt;tool&gt;</code>. {c.way.kind === "local" ? <>Started with <code>{[c.way.command, ...c.way.args].join(" ")}</code>.</> : null}</span>
      {armed ? <><button className="sp-btn danger" disabled={ro} onClick={() => void run("d", () => connections.disconnect(c.id))}>Yes, disconnect</button><button className="sp-btn quiet" onClick={() => setArmed(false)}>Cancel</button></>
        : <button className="sp-btn danger" disabled={ro} onClick={() => setArmed(true)}><Icon name="trash" size={13} />Disconnect</button>}
    </div>
  </div>;
}
function Opt({ title, note, right }: { title: string; note: ReactNode; right: ReactNode }) { return <div className="cn-opt"><span><b>{title}</b><i>{note}</i></span>{right}</div>; }

/** The connect dialog: for a catalogue app (choose a way), the founder's own server, or a registry entry. */
function GitHubCode({code}:{code:string}) {
  const [copy,setCopy]=useState("Copy code");
  return <div role="status" style={{padding:"16px 0"}}>
    <p>Enter this one-time code at github.com/login/device. Only approve a sign-in you started.</p>
    <strong style={{fontFamily:"monospace",fontSize:24,letterSpacing:2,userSelect:"all",marginRight:18}}>{code}</strong>
    <button className="sp-btn" onClick={()=>void navigator.clipboard.writeText(code).then(()=>setCopy("Copied"),()=>setCopy("Select code to copy"))}>{copy}</button>
  </div>;
}

function ConnectDialog({ target, st, onClose, onDone }: { target: Target; st: ConnState; onClose(): void; onDone(id: string | null): void }) {
  const app = "app" in target ? target.app : null; const hit = "hit" in target ? target.hit : null;
  const hostedIndex="app" in target?target.hostedIndex:undefined;
  const ways: Way[] = app ? (hostedIndex===undefined?app.ways:[app.ways[hostedIndex]]) : hit ? hit.ways.map((w) => (w.kind === "remote"
    ? { kind: w.needsKey ? "key" : "approve", host: new URL(w.url).host, command: null, label: "Key", where: null, app: null, env: [], ask: [], note: null }
    : { kind: "local", host: null, command: w.command, label: null, where: null, app: null, env: w.env, ask: [], note: null })) as Way[] : [];
  const [wi, setWi] = useState(() => { const k = ways.findIndex((w) => !(app?.closed && (w.kind === "approve" || w.kind === "app"))); return Math.max(0, k); });
  const [f, setF] = useState<ConnectFields>({ env: {}, ask: {} });
  const [name, setName] = useState(hit?.title ?? ("custom" in target?target.name:"") ?? ""); const [address, setAddress] = useState(""); const [kind, setKind] = useState<"address" | "command">("address"); const [envText, setEnvText] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", onKey); return () => removeEventListener("keydown", onKey); }, [onClose]);
  const w = ways[wi] as Way | undefined;
  const closedHere = Boolean(app?.closed && w && (w.kind === "approve" || w.kind === "app"));
  const missing = w?.kind === "local" && w.command ? (w.command.startsWith("npx") && !st.programs.npx ? "Node.js (nodejs.org), which provides npx" : w.command.startsWith("uvx") && !st.programs.uvx ? "uv (docs.astral.sh/uv), which provides uvx" : null) : null;
  const title = app ? `Connect ${app.name}` : hit ? `Connect ${hit.title}` : "Add your own";
  const waits = w?.kind === "approve" || w?.kind === "app" || (!app && !hit && kind === "address" && !f.key);

  async function go() {
    setErr(null); setBusy(true);
    try {
      const before = new Set(st.items.map((c) => c.id));
      let next: ConnState;
      if (app) next = await connections.connect({ catalogId: app.id, way: hostedIndex??wi, fields: f });
      else if (hit) { const src = hit.ways[wi]; next = await connections.connect({ custom: src.kind === "remote" ? { name: name.trim() || hit.title, address: src.url } : { name: name.trim() || hit.title, command: src.command }, fields: f }); }
      else {
        const env: Record<string, string> = {}; for (const line of envText.split("\n")) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line); if (m) env[m[1]] = m[2].trim(); }
        next = await connections.connect({ custom: kind === "address" ? { name, address } : { name, command: address }, fields: { ...f, env } });
      }
      onDone(next.items.find((c) => !before.has(c.id))?.id ?? null);
    } catch (e) { const m = (e as Error).message; if (m !== "cancelled") setErr(m); setBusy(false); }
  }
  const env = (e: Field, group: "env" | "ask") => <label key={e.name} className="cn-field"><span>{e.label ?? e.name}{e.where ? <i> · {e.where}</i> : null}</span>
    <input className={`sp-in ${e.secret ? "mono" : ""}`} type={e.secret ? "password" : "text"} autoComplete="off" spellCheck={false} value={f[group]?.[e.name] ?? ""} placeholder={e.secret ? "Paste it here" : ""} onChange={(ev) => setF((x) => ({ ...x, [group]: { ...x[group], [e.name]: ev.target.value } }))} /></label>;

  return <div className="cn-veil" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className="cn-dialog" ref={box} role="dialog" aria-label={title}>
      <header><Tile name={app?.name ?? hit?.title ?? (name || "+")} id={app?.id} size={44} /><div><h2>{title}</h2><p>{app ? app.blurb : hit ? hit.description || hit.name : "Any tool server that speaks MCP: a web address, or a program on this computer."}</p></div><button className="cn-x" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button></header>

      {hit && <div className="sp-note cn-warn">This comes from the open registry and Switchyard has not checked it. Connect it only if you trust who makes it{hit.source ? <> (<code>{hit.source.replace(/^https?:\/\//, "")}</code>)</> : null}.</div>}
      {ways.length > 1 && <div className="cn-ways">{ways.map((x, k) => <button key={k} className={k === wi ? "on" : ""} disabled={busy} onClick={() => { setWi(k); setErr(null); }}>{WAY_NAME[x.kind]}</button>)}</div>}

      {(app || hit) && w && <div className="cn-body">
        {closedHere && <div className="sp-note cn-warn">{app?.closed}</div>}
        {app?.id==="github" && (busy && st.githubCode ? <GitHubCode code={st.githubCode}/> : <>
          <p>Approve Switchyard in GitHub with a one-time code. GitHub grants read and write access to public repositories. Switchyard keeps agent edits off until you enable them.</p>
          <label><input type="checkbox" disabled={busy} checked={!!f.includePrivate} onChange={e=>setF({...f,includePrivate:e.target.checked})}/> Include private repositories (full repository access)</label>
        </>)}
        {!closedHere && app?.id!=="github" && w.kind === "approve" && <p>{app?.name ?? hit?.title} opens in your browser. Approve there and come back: Switchyard keeps the approval in this computer's key vault and never sees your password.</p>}
        {!closedHere && w.kind === "app" && w.app && <>
          <p>{app?.name} only connects apps registered with it, so this uses {w.app.label} that you make once: {w.app.where}.</p>
          <p>When it asks where to send people back, give it <code className="cn-copy" onClick={() => void navigator.clipboard.writeText(st.returnAddress)} title="Click to copy">{st.returnAddress}</code></p>
          <label className="cn-field"><span>Client ID</span><input className="sp-in mono" autoComplete="off" spellCheck={false} value={f.clientId ?? ""} onChange={(e) => setF((x) => ({ ...x, clientId: e.target.value }))} /></label>
          {w.app.secret && <label className="cn-field"><span>Client secret</span><input className="sp-in mono" type="password" autoComplete="off" value={f.clientSecret ?? ""} onChange={(e) => setF((x) => ({ ...x, clientSecret: e.target.value }))} /></label>}
        </>}
        {w.kind === "key" && <>
          <p>Make a key in {app?.name ?? hit?.title}{w.where ? <> ({w.where})</> : null} and paste it here. It goes straight into this computer's key vault.</p>
          <label className="cn-field"><span>{w.label ?? "Key"}</span><input className="sp-in mono" type="password" autoFocus autoComplete="off" spellCheck={false} value={f.key ?? ""} placeholder="Paste it here" onChange={(e) => setF((x) => ({ ...x, key: e.target.value }))} /></label>
        </>}
        {w.kind === "local" && <>
          <p>This one runs on this computer, started with <code>{w.command}</code>. The first start downloads it, which can take a minute.</p>
          {missing && <div className="sp-note cn-warn">It needs {missing}. Install that first.</div>}
          {w.env.map((e) => env(e, "env"))}{w.ask.map((e) => env(e, "ask"))}
        </>}
        {w.kind === "open" && <p>No sign-in is needed{w.host ? <> for <code>{w.host}</code></> : null}.</p>}
        {w.note && <p className="sp-note">{w.note}</p>}
        {hit && <label className="cn-field"><span>Name in Switchyard</span><input className="sp-in" value={name} onChange={(e) => setName(e.target.value)} /></label>}
      </div>}

      {!app && !hit && <div className="cn-body">
        <label className="cn-field"><span>Name</span><input className="sp-in" autoFocus value={name} placeholder="What to call it" onChange={(e) => setName(e.target.value)} /></label>
        <div className="cn-ways"><button className={kind === "address" ? "on" : ""} onClick={() => setKind("address")}>A web address</button><button className={kind === "command" ? "on" : ""} onClick={() => setKind("command")}>A program on this computer</button></div>
        {kind === "address" ? <>
          <label className="cn-field"><span>Address</span><input className="sp-in mono" spellCheck={false} value={address} placeholder="https://example.com/mcp" onChange={(e) => setAddress(e.target.value)} /></label>
          <label className="cn-field"><span>Key <i>· leave empty to approve in your browser, or if it needs no sign-in</i></span><input className="sp-in mono" type="password" autoComplete="off" value={f.key ?? ""} onChange={(e) => setF((x) => ({ ...x, key: e.target.value }))} /></label>
        </> : <>
          <label className="cn-field"><span>Command</span><input className="sp-in mono" spellCheck={false} value={address} placeholder="npx -y some-server --flag" onChange={(e) => setAddress(e.target.value)} /></label>
          <label className="cn-field"><span>Keys it needs <i>· one NAME=value per line; kept in the key vault</i></span><textarea className="sp-in mono cn-env" rows={3} spellCheck={false} value={envText} placeholder="API_KEY=…" onChange={(e) => setEnvText(e.target.value)} /></label>
        </>}
      </div>}

      {err && <div className="sp-err">{err}</div>}
      <footer>
        <span className="sp-note">{busy && waits ? "Waiting for you to approve in the browser…" : "Starts read-only. You choose who may use it after it connects."}</span>
        <button className="sp-btn quiet" onClick={onClose}>{busy ? "Cancel" : "Close"}</button>
        <button className="sp-btn primary" disabled={busy || st.readOnly || closedHere || !!missing || (!app && !hit && (!name.trim() || !address.trim()))} onClick={() => void go()}>{busy ? "Connecting…" : app?.id==="github" ? "Continue with GitHub" : "Connect"}</button>
      </footer>
    </div>
  </div>;
}
