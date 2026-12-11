// Models: what the company's agents run on. Every source is the founder's own (a plan they already pay for, a key they
// hold, or a model on their own machine); Switchyard is not a model router and sells no model access. A source is
// turned on here, applied by restarting the engine, then chosen as the company default or per department.
import { useEffect, useState, type ReactNode } from "react";
import { models, hasModelsDesktop, useModels, providerName, useProviderOptions, type ModelsState, type Source } from "../lib/models";
import { Icon } from "../components/Icon";
import { Select } from "../components";
import { append, useSnapshot } from "../lib/store";
import { appIcon } from "../lib/appIcons";
import { Tile } from "./Connections";
import "../settings.css";

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <code className="md-cmd" title="Click to copy" onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}>{text}<i>{done ? "copied" : "copy"}</i></code>;
}

export default function Models() {
  const st = useModels(); const s = useSnapshot(); const provs = useProviderOptions();
  const [open, setOpen] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(""); const [adding, setAdding] = useState(false);
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr((e as Error).message); } setBusy(""); };
  const save = (key: string, value: unknown) => run("set", () => append("settings.updated", { key, value }));

  if (!hasModelsDesktop) return <div className="sp"><div className="sp-col"><h1>Models</h1><p className="sp-lede">Model sources live in the desktop app.</p></div></div>;
  if (!st) return <div className="sp"><div className="sp-col"><div className="empty">Looking at what is installed on this computer…</div></div></div>;
  const set = s.settings; const ro = st.readOnly || !!busy;
  const plans = st.sources.filter((x) => x.kind !== "key"), keys = st.sources.filter((x) => x.kind === "key");
  const status = (x: Source): ReactNode => {
    if (x.kind !== "key" && !x.installed) return <span className="sp-tag">not installed</span>;
    if (!x.on) return x.kind === "key" ? null : <span className="sp-tag">installed</span>;
    if (x.kind === "key" && !x.hasKey && !x.keyless) return <span className="sp-tag warn">needs its key</span>;
    if (x.kind !== "builtin" && !x.inEngine) return <span className="sp-tag warn">on · apply to use it</span>;
    if (x.engineModels.length) return <span className="sp-tag on">ready · {x.engineModels.length} {x.engineModels.length === 1 ? "model" : "models"}</span>;
    return st.engine === "ready" ? <span className="sp-tag warn">not signed in</span> : <span className="sp-tag">engine {st.engine}</span>;
  };
  const row = (x: Source) => <div key={x.id} className="cn-item">
    <div className="sp-row">
      {appIcon(`model-${x.id}`) || x.id === "local" ? <Tile name={x.name} id={`model-${x.id}`} /> : <span className="sp-ico"><Icon name={x.kind === "key" ? "key" : "chip"} size={17} /></span>}
      <span className="sp-t"><b>{x.name}{status(x)}{set.provider === x.id && <span className="sp-tag">company default</span>}{(set.codingProvider ?? "claude") === x.id && <span className="sp-tag">tasks and code</span>}</b><i>{x.plan}</i></span>
      <span className="sp-acts"><button className="sp-btn" onClick={() => setOpen(open === x.id ? null : x.id)}>{open === x.id ? "Close" : x.kind === "builtin" ? "Details" : x.on ? "Manage" : "Set up"}</button></span>
    </div>
    {open === x.id && <Detail x={x} st={st} ro={ro} busy={busy} run={run} defaultModel={set.defaultModels?.[x.id] ?? ""} setDefault={(m) => save(`defaultModels.${x.id}`, m || null)} />}
  </div>;

  return <div className="sp"><div className="sp-col wide">
    <div className="cn-top">
      <div><h1>Models</h1>
        <p className="sp-lede" style={{ marginTop: 10 }}>Run your agents on what you already pay for. Switchyard does not sell or route model access: each source below is your own plan, your own key, or a model on your own machine.</p></div>
      <button className="sp-btn" disabled={!!busy} onClick={() => void run("scan", () => models.scan())}><Icon name="refresh" size={14} />{busy === "scan" ? "Looking…" : "Look again"}</button>
    </div>
    {st.readOnly && <div className="sp-note">This is a test window: model sources can be looked at here, not changed.</div>}
    {err && <div className="sp-err">{err}</div>}
    {st.pending && <div className="md-apply"><span><b>Changes are saved but not in use yet.</b> The engine reads its sources when it starts{st.busy ? "; agents are working now, so apply when they finish." : "."}</span>
      <button className="sp-btn primary" disabled={ro || st.busy} onClick={() => void run("apply", () => models.apply())}>{busy === "apply" ? "Restarting the engine…" : "Apply now"}</button></div>}

    <div className="sp-h"><b>Who does the work</b></div>
    <div className="sp-group">
      <div className="sp-row"><span className="sp-ico"><Icon name="chip" size={17} /></span><span className="sp-t"><b>Company default</b><i>What a run uses unless its department or agent says otherwise (Founder's Office → Runs &amp; autonomy).</i></span>
        <span className="sp-acts"><Select value={set.provider} onChange={(v) => { if (v !== set.provider) void save("provider", v); }} options={provs} /></span></div>
      <div className="sp-row"><span className="sp-ico"><Icon name="code" size={17} /></span><span className="sp-t"><b>Work on tasks and code</b><i>Any run that has a task, reviews work or writes files. Claude here means Opus 5.5 and nothing else; choose another source only if the company has no Claude plan.</i></span>
        <span className="sp-acts"><Select value={set.codingProvider ?? "claude"} onChange={(v) => { if (v !== (set.codingProvider ?? "claude")) void save("codingProvider", v === "claude" ? null : v); }} options={provs} /></span></div>
    </div>

    <div className="sp-h"><b>Your plans</b><span>Signed in on this computer with each vendor's own program. Switchyard starts that program; it never reads or copies its sign-in.</span></div>
    <div className="sp-group">{plans.map(row)}</div>

    <div className="sp-h"><b>Your keys and your own machines</b><span>Keys go into this computer's key vault ({st.vault === "test" ? "a test vault in this window" : "the system keychain"}) and are handed to the engine when it starts.</span></div>
    <div className="sp-group">{keys.map(row)}</div>
    {adding ? <Custom ro={ro} run={run} onDone={() => setAdding(false)} /> : <div><button className="sp-btn" disabled={ro} onClick={() => setAdding(true)}><Icon name="plus" size={14} />Add another</button></div>}
    <p className="sp-note">Used by: {provs.map((p) => p.label).join(", ")}. {providerName(set.provider)} is the company default.</p>
  </div></div>;
}

function Detail({ x, st, ro, busy, run, defaultModel, setDefault }: { x: Source; st: ModelsState; ro: boolean; busy: string; run(what: string, f: () => Promise<unknown>): Promise<void>; defaultModel: string; setDefault(m: string): void }) {
  const [key, setKey] = useState(""); const [list, setList] = useState(x.models.join(", ")); const [base, setBase] = useState(x.baseUrl ?? ""); const [found, setFound] = useState<string[] | null>(null); const [ferr, setFerr] = useState<string | null>(null);
  useEffect(() => { setList(x.models.join(", ")); }, [x.models.join(",")]);   // eslint-disable-line react-hooks/exhaustive-deps
  const find = async () => { setFerr(null); setFound(null); try { setFound(await models.findModels({ id: x.id, baseUrl: base, key })); } catch (e) { setFerr((e as Error).message); } };
  const picked = new Set(list.split(/[\s,]+/).filter(Boolean));
  const toggle = (m: string) => { const n = new Set(picked); if (n.has(m)) n.delete(m); else n.add(m); setList([...n].join(", ")); };
  return <div className="cn-manage">
    {x.kind !== "key" && <div className="cn-opts">
      <div className="cn-opt"><span><b>{x.installed ? "Installed" : "Not installed"}</b><i>{x.installed ? <>{x.path}{x.version ? ` · ${x.version}` : ""}</> : <>Install it from {x.install}, then press Look again.</>}</i></span></div>
      {x.signIn && <div className="cn-opt"><span><b>Sign in</b><i>In a terminal, with your own account. Switchyard does not see the sign-in.</i></span><Copy text={x.signIn} /></div>}
      {x.kind === "builtin" && <div className="cn-opt"><span><b>Always on</b><i>{x.engineModels.length ? `The engine lists ${x.engineModels.length} of its models.` : st.engine === "ready" ? "The engine does not list its models: it is not signed in on this computer." : `The engine is ${st.engine}.`}</i></span></div>}
      {x.kind === "agent" && <div className="cn-opt"><span><b>{x.on ? "On" : "Use it in Switchyard"}</b><i>{x.on ? (x.inEngine ? (x.engineModels.length ? "The engine started it and it answered." : "The engine started it, and it has not listed any models. It is usually not signed in: run the sign-in above, then Apply again.") : "Saved. Apply to start using it.") : "The engine will start this program for the agents you point at it."}</i></span>
        {x.on ? <button className="sp-btn danger" disabled={ro} onClick={() => void run("off", () => models.disable(x.id))}>Turn off</button> : <button className="sp-btn primary" disabled={ro || !x.installed} onClick={() => void run("on", () => models.enable({ id: x.id }))}>Turn on</button>}</div>}
    </div>}
    {x.kind === "key" && <div className="cn-body">
      {x.editable && <label className="cn-field"><span>Address <i>· where the model answers, in the OpenAI style</i></span><input className="sp-in mono" spellCheck={false} value={base} onChange={(e) => setBase(e.target.value)} /></label>}
      {!x.keyless && <label className="cn-field"><span>Key{x.where ? <i> · {x.where}</i> : null}</span><input className="sp-in mono" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={x.hasKey ? "A key is saved. Paste a new one to replace it." : "Paste it here"} onChange={(e) => setKey(e.target.value)} /></label>}
      <label className="cn-field"><span>Models <i>· the names this source should offer, separated by commas</i></span><input className="sp-in mono" spellCheck={false} value={list} onChange={(e) => setList(e.target.value)} /></label>
      <div className="md-find"><button className="sp-btn" disabled={!!busy || (!x.keyless && !key && !x.hasKey)} onClick={() => void find()}>Find models</button>
        {ferr && <span className="sp-err" style={{ margin: 0 }}>{ferr}</span>}
        {found && (found.length ? <span className="md-chips">{found.slice(0, 60).map((m) => <button key={m} className={picked.has(m) ? "on" : ""} onClick={() => toggle(m)}>{m}</button>)}</span> : <span className="sp-note">It listed none.</span>)}</div>
      <div className="cn-foot"><span className="sp-note">{x.on ? (x.inEngine ? "In use by the engine." : "Saved. Apply to start using it.") : "Nothing leaves this computer except your own requests to this address."}</span>
        {x.on && <button className="sp-btn danger" disabled={ro} onClick={() => void run("off", () => models.disable(x.id))}>Remove</button>}
        <button className="sp-btn primary" disabled={ro || !list.trim()} onClick={() => void run("on", async () => { await models.enable({ id: x.id, models: list, key, ...(x.editable ? { baseUrl: base } : {}) }); setKey(""); })}>{x.on ? "Save" : "Turn on"}</button></div>
    </div>}
    {x.on && x.kind !== "builtin" && x.engineModels.length > 0 && <div className="cn-opts"><div className="cn-opt"><span><b>Model</b><i>The one runs on {x.name} use.</i></span>
      <Select value={x.engineModels.includes(defaultModel) ? defaultModel : ""} onChange={(v) => setDefault(v)} options={[{ value: "", label: `First listed (${x.engineModels[0]})` }, ...x.engineModels.map((m) => ({ value: m, label: m }))]} /></div></div>}
  </div>;
}

function Custom({ ro, run, onDone }: { ro: boolean; run(what: string, f: () => Promise<unknown>): Promise<void>; onDone(): void }) {
  const [kind, setKind] = useState<"key" | "agent">("key"); const [name, setName] = useState(""); const [addr, setAddr] = useState(""); const [key, setKey] = useState(""); const [list, setList] = useState("");
  const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 28);
  return <div className="sp-group"><div className="cn-manage" style={{ padding: 16 }}>
    <div className="cn-ways"><button className={kind === "key" ? "on" : ""} onClick={() => setKind("key")}>A model API in the OpenAI style</button><button className={kind === "agent" ? "on" : ""} onClick={() => setKind("agent")}>An agent program (ACP)</button></div>
    <div className="cn-body">
      <label className="cn-field"><span>Name</span><input className="sp-in" value={name} onChange={(e) => setName(e.target.value)} /></label>
      {kind === "key" ? <>
        <label className="cn-field"><span>Address</span><input className="sp-in mono" spellCheck={false} placeholder="https://api.example.com/v1" value={addr} onChange={(e) => setAddr(e.target.value)} /></label>
        <label className="cn-field"><span>Key <i>· leave empty if it needs none</i></span><input className="sp-in mono" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        <label className="cn-field"><span>Models</span><input className="sp-in mono" spellCheck={false} placeholder="model-a, model-b" value={list} onChange={(e) => setList(e.target.value)} /></label>
      </> : <label className="cn-field"><span>Command <i>· the program and the arguments that start it speaking ACP</i></span><input className="sp-in mono" spellCheck={false} placeholder="my-agent acp" value={addr} onChange={(e) => setAddr(e.target.value)} /></label>}
      <div className="cn-foot"><span className="sp-note" />
        <button className="sp-btn quiet" onClick={onDone}>Cancel</button>
        <button className="sp-btn primary" disabled={ro || id.length < 2 || !addr.trim()} onClick={() => void run("on", async () => {
          const [command, ...args] = addr.trim().split(/\s+/);
          await models.enable(kind === "key" ? { id, name: name.trim(), baseUrl: addr.trim(), key, models: list, ...(key ? {} : { keyless: true } as object) } : { id, name: name.trim(), command, args });
          onDone();
        })}>Add</button></div>
    </div>
  </div></div>;
}
