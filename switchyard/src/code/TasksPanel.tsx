import { useState } from "react";
import { Check, ChevronsRight, CircleAlert, CirclePause, Layers2, MessageCircleQuestion, Square, X } from "lucide-react";
import { code, describe, running, type State, type Thread } from "./api";
import "./side-sessions.css";

type Props = {
  projectId: string;
  state: State;
  mainId?: string;
  onSession: (thread: Thread) => void;
};

const status = {
  running:[ChevronsRight,"Running"], waiting:[MessageCircleQuestion,"Needs a reply"],
  idle:[Check,"Finished"], stopped:[CirclePause,"Stopped"], error:[CircleAlert,"Failed"],
} as const;

export default function TasksPanel({projectId,state,mainId,onSession}: Props) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const threads = state.threads.filter(t=>t.projectId===projectId).sort((a,b)=>b.updatedAt-a.updatedAt);
  const live = threads.filter(running);
  const recent = threads.filter(t=>!running(t)).slice(0,20);

  async function stop(id:string) {
    if (busy) return;
    setBusy(id); setError("");
    try { await code.stop(id); }
    catch (e) { setError(describe(e)); }
    finally { setBusy(""); }
  }

  function task(t:Thread) {
    const [Glyph,label] = status[t.state];
    const current = t.id===mainId;
    const when = new Date(t.updatedAt);
    const time = when.toDateString()===new Date().toDateString()
      ? when.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})
      : when.toLocaleDateString(undefined,{month:"short",day:"numeric"});
    const provider = state.providers.find(p=>p.id===t.providerId)?.name ?? t.providerId;
    return <li key={t.id} data-state={t.state}>
      <button className="sc-task" data-task-id={t.id} aria-current={current?"page":undefined}
        onClick={()=>onSession(t)} title={t.title}>
        <Glyph size={16}/>
        <span>
          <span className="sc-name">{t.title}</span>
          <small>{[label,provider,current?"Main chat":""].filter(Boolean).join(" · ")}</small>
        </span>
        {!running(t) && <time title={when.toLocaleString()} dateTime={when.toISOString()}>{time}</time>}
      </button>
      {running(t) && <button className="sc-stop" data-task-stop={t.id} title="Stop task"
        aria-label={"Stop "+t.title} disabled={!!busy} onClick={()=>stop(t.id)}><Square size={12} fill="currentColor"/></button>}
    </li>;
  }
  return <section className="sc-tasks" data-code="background-tasks" aria-label="Background tasks">
    {error && <div className="sc-error" role="alert"><span>{error}</span>
      <button aria-label="Dismiss" onClick={()=>setError("")}><X size={15}/></button></div>}
    <h2>Active <span>{live.length}</span></h2>
    {live.length ? <ul>{live.map(task)}</ul> :
      <div className="sc-quiet"><Layers2 size={22} strokeWidth={1.5}/><p>No active tasks in this project</p></div>}
    {!!recent.length && <><h2>Recent</h2><ul>{recent.map(task)}</ul></>}
  </section>;
}
