// Community provider configuration.

import { useEffect, useState, type ReactNode } from "react";
import { accessLabel, models, hasModelsDesktop, useModels, providerName, useProviderOptions, type ModelsState, type Source } from "../lib/models";
import { Icon } from "../components/Icon";
import { Select } from "../components";
import { append, useSnapshot } from "../lib/store";
import { appIcon } from "../lib/appIcons";
import { Tile } from "./Connections";
import "../settings.css";
import {AgentSetup} from "./AgentSetup";

export default function Models() {
  const st = useModels(); const s = useSnapshot(); const provs = useProviderOptions();
  const [open, setOpen] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(""); 
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { setErr((e as Error).message); } setBusy(""); };
  const save = (key: string, value: unknown) => run("set", () => append("settings.updated", { key, value }));

  if (!hasModelsDesktop) return <div className="sp"><div className="sp-col"><h1>Models</h1><p className="sp-lede">Model sources live in the desktop app.</p></div></div>;
  if (!st) return <div className="sp"><div className="sp-col"><div className="empty">Looking at what is installed on this computer…</div></div></div>;
  const set = s.settings; const ro = st.readOnly || !!busy;
  // Keep enabled adapters manageable, but avoid advertising a second Codex.
  const nativeCodex = st.sources.some(x => x.id === "codex" && x.installed);
  const plans = st.sources.filter(x => x.kind !== "key" && x.on && (x.kind!=="builtin"||x.installed) && (x.id !== "codex_acp_adapter" || x.on || !nativeCodex));
  const status = (x: Source): ReactNode => {
    if (x.kind !== "key" && !x.installed) return <span className="sp-tag">not installed</span>;
    if (!x.on) return x.kind === "key" ? null : <span className="sp-tag">installed</span>;
    if (x.kind === "key" && !x.hasKey && !x.keyless) return <span className="sp-tag warn">needs its key</span>;
    if (x.kind !== "builtin" && !x.inEngine) return <span className="sp-tag warn">on · apply to use it</span>;
    if (x.kind === "builtin") return <span className={x.readiness==="needs sign-in"?"sp-tag warn":"sp-tag on"}>{x.readiness??"installed"}</span>;
    if (accessLabel(x)) return <span className="sp-tag warn">{accessLabel(x)}</span>;
    if (x.readiness) return <span className="sp-tag">{x.readiness}</span>;
    if (x.engineModels.length) return <span className="sp-tag on">ready · {x.engineModels.length} {x.engineModels.length === 1 ? "model" : "models"}</span>;
    return st.engine === "ready" ? <span className="sp-tag warn">no models listed</span> : <span className="sp-tag">engine {st.engine}</span>;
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
        <p className="sp-lede" style={{ marginTop: 10 }}>Run your agents on what you already pay for. Use Codex, Claude Code, Gemini, Grok or Devin with your own provider account. No Switchyard login is required.</p></div>
      <button className="sp-btn" disabled={!!busy} onClick={() => void run("scan", () => models.scan())}><Icon name="refresh" size={14} />{busy === "scan" ? "Looking…" : "Look again"}</button>
    </div>
    {st.readOnly && <div className="sp-note">This is a test window: model sources can be looked at here, not changed.</div>}
    {err && <div className="sp-err">{err}</div>}
    {st.vaultLocked && <div className="sp-err" role="alert">Saved API keys are locked. Unlock your system keychain, then choose Look again. Your existing keys are safe.</div>}
    <AgentSetup state={st}/>
    {st.pending && <div className="md-apply"><span><b>Changes are saved but not in use yet.</b> The engine reads its sources when it starts{st.busy ? "; agents are working now, so apply when they finish." : "."}</span>
      <button className="sp-btn primary" disabled={ro || st.busy} onClick={() => void run("apply", () => models.apply())}>{busy === "apply" ? "Restarting the engine…" : "Apply now"}</button></div>}

    <div className="sp-h"><b>Who does the work</b></div>
    <div className="sp-group">
      <div className="sp-row"><span className="sp-ico"><Icon name="chip" size={17} /></span><span className="sp-t"><b>Company default</b><i>What a run uses unless its department or agent says otherwise (Founder's Office → Runs &amp; autonomy).</i></span>
        <span className="sp-acts"><Select value={set.provider} onChange={(v) => { if (v !== set.provider) void save("provider", v); }} options={provs} /></span></div>
      <div className="sp-row"><span className="sp-ico"><Icon name="code" size={17} /></span><span className="sp-t"><b>Work on tasks and code</b><i>Any run that has a task, reviews work or writes files. Choose the default source for this company.</i></span>
        <span className="sp-acts"><Select value={set.codingProvider ?? "claude"} onChange={(v) => { if (v !== (set.codingProvider ?? "claude")) void save("codingProvider", v === "claude" ? null : v); }} options={provs} /></span></div>
    </div>

    {!!plans.length&&<><div className="sp-h"><b>Your connections</b><span>Manage connected agents and existing installations.</span></div>
    <div className="sp-group">{plans.map(row)}</div></>}

    <p className="sp-note">Used by: {provs.map((p) => p.label).join(", ")}. {providerName(set.provider)} is the company default.</p>
  </div></div>;
}

function Detail({ x, st, ro, busy, run, defaultModel, setDefault }: { x: Source; st: ModelsState; ro: boolean; busy: string; run(what: string, f: () => Promise<unknown>): Promise<void>; defaultModel: string; setDefault(m: string): void }) {
  return <div className="cn-manage">
    {x.kind !== "key" && <div className="cn-opts">
      <div className="cn-opt"><span><b>{x.installed ? "Installed" : "Not installed"}</b><i>{x.installed ? <>{x.path}{x.version ? ` · ${x.version}` : ""}</> : <>No verified installer is available for this system.</>}</i></span></div>
      {x.kind === "builtin" && <div className="cn-opt"><span><b>Built in</b><i>Uses the installed program and your existing sign-in. The first run checks access.</i></span></div>}
      {x.kind === "agent" && (x.on||!st.agents?.some(a=>a.id===x.id)) && <div className="cn-opt"><span><b>{x.on ? "On" : "Use it in Switchyard"}</b><i>{x.on ? (x.inEngine ? (x.engineModels.length ? "The engine started it and it answered." : "The agent has not listed any models yet.") : "Saved. Apply to start using it.") : "Only enable a program you trust. It runs with your operating system permissions and controls its own tools."}</i></span>
        {x.on ? <button className="sp-btn danger" disabled={ro} onClick={() => void run("off", () => models.disable(x.id))}>Turn off</button> : <button className="sp-btn primary" disabled={ro || !x.installed} onClick={() => void run("on", () => models.enable({ id: x.id }))}>Turn on</button>}</div>}
    </div>}
    {x.on && x.kind !== "builtin" && x.engineModels.length > 0 && <div className="cn-opts"><div className="cn-opt"><span><b>Model</b><i>The one runs on {x.name} use.</i></span>
      <Select value={x.engineModels.includes(defaultModel) ? defaultModel : ""} onChange={(v) => setDefault(v)} options={[{ value: "", label: `First listed (${x.engineModels[0]})` }, ...x.engineModels.map((m) => ({ value: m, label: m }))]} /></div></div>}
  </div>;
}

