import {useEffect,useRef,useState} from "react";
import {Icon} from "../components";
import {code,describe,type ImportRow,type Project,type Provider,type Thread} from "./api";
import "./import.css";

import {appIcon} from "../lib/appIcons";
const date=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",year:"numeric"});
const time=new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
function Mark({id}:{id:string}) {
  const src=appIcon("model-"+(id==="codex_acp_adapter"?"codex":id));
  return <span className="hist-mark">{src?<img src={src} alt=""/>:<Icon name="terminal" size={24}/>}</span>;
}
function group(at:number) {
  const d=new Date();d.setHours(0,0,0,0);
  if(at>=+d)return "Today";
  d.setDate(d.getDate()-1);
  if(at>=+d)return "Yesterday";
  d.setDate(d.getDate()-6);
  return at>=+d?"Past week":"Earlier";
}
export function ImportSession({providers,close,folders,open}:{
  providers:Provider[];close:()=>void;folders:(p:Project[])=>void;open:(t:Thread)=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [rows,setRows]=useState<ImportRow[]>([]);
  const [names,setNames]=useState<Record<string,string>>({});
  const [pending,setPending]=useState(1),[revision,refresh]=useState(0);
  const [failed,setFailed]=useState<string[]>([]);
  const [source,filter]=useState(""),[query,search]=useState("");
  const [selected,select]=useState<ImportRow>();
  const [folder,setFolder]=useState<string|null>(),[provider,setProvider]=useState("");
  const [target,setTarget]=useState<Project>();
  const [picking,setPicking]=useState(false);
  const [importing,setImporting]=useState(false),[error,setError]=useState("");
  const busy=importing||picking;
  const [count,more]=useState(60);
  useEffect(()=>{
    const d=dialog.current!;
    d.showModal();
    d.querySelector("input")?.focus();
    return ()=>d.close();
  },[]);
  useEffect(()=>{
    let live=true;
    setError("");setFailed([]);setRows([]);select(undefined);setPending(1);
    void code.importSources().then(({sources,keys})=>{
      if(!live) return;
      setNames(Object.fromEntries(sources.map(s=>[s.id,s.name])));
      setPending(keys.length);
      const queue=keys.slice();
      async function consume() {
        while(live && queue.length) {
          const key=queue.shift()!;
          try {
            const batch=await code.importList(key);
            if(!live) return;
            setNames(old=>({...old,...Object.fromEntries(batch.map(r=>[r.source,r.name]))}));
            setRows(old=>[...old,...batch].sort((a,b)=>b.at-a.at));
          } catch {if(live)setFailed(old=>[...old,key]);}
          finally {if(live)setPending(n=>n-1);}
        }
      }
      for(let i=0;i<4;i++) void consume();
    }).catch(e=>{if(live){setPending(0);setError(describe(e));}});
    return ()=>{live=false;};
  },[revision]);
  useEffect(()=>{
    let live=true;
    if(selected) void code.importTarget(selected.token).then(path=>{if(live)setFolder(path);})
      .catch(e=>{if(live)setError(describe(e));});
    return ()=>{live=false;};
  },[selected]);
  const shown=rows.filter(r=>r.source===source&&(r.title+" "+r.cwd).toLowerCase().includes(query.trim().toLowerCase()));
  function focus(id:string) {
    filter(id);select(undefined);search("");more(60);setError("");
  }
  function choose(r:ImportRow) {
    select(selected===r?undefined:r);setError("");setFolder(undefined);setTarget(undefined);
    setProvider((providers.find(p=>p.id===r.source)||providers[0])?.id||"");
  }
  async function chooseFolder() {
    if(busy) return;
    setPicking(true);setError("");
    try {
      const project=await code.pick();
      if(project) {
        setTarget(project);
        folders(await code.projects());
      }
    } catch(e){setError(describe(e));}
    finally {setPicking(false);}
  }
  async function confirm(r:ImportRow) {
    if(busy) return;
    setImporting(true);setError("");
    try {
      const thread=await code.importSession(r.token,provider,target?.id);
      folders(await code.projects());
      open(thread);
    } catch(e){setError(describe(e));}
    finally{setImporting(false);}
  }
  const ids=Object.keys(names).sort((a,b)=>names[a].localeCompare(names[b]));
  return <dialog ref={dialog} className="ci-dialog beui" aria-labelledby="hist-title"
    onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!busy){if(source)focus("");else close();}}}
    onClick={e=>{if(e.target===dialog.current&&!busy)close();}}>
    <div className="hist-wrap">
      <div className="hist-toolbar">
        {source?<button disabled={busy} onClick={()=>focus("")}><Icon name="back" size={16}/>Agents</button>:
          <span><Icon name="download" size={16}/>Import Session</span>}
        <button aria-label="Refresh sessions" disabled={busy||!!pending} onClick={()=>refresh(n=>n+1)}><Icon name="refresh" size={16}/></button>
        <button aria-label="Close" disabled={busy} onClick={close}><Icon name="x" size={18}/></button>
      </div>
      {!source?<div className="hist-agents">
        <h2 id="hist-title">Pick up where you left off.</h2>
        <p>Choose an agent to see your conversations.</p>
        <div className="hist-grid">
          {ids.map(id=>{
            const n=rows.filter(r=>r.source===id).length;
            return <button key={id} data-history={id} onClick={()=>focus(id)}>
              <Mark id={id}/><span><b>{names[id]}</b><small>{n?n.toLocaleString()+(n===1?" session":" sessions"):
                pending?"Searching…":failed.includes(id)?"History unavailable":"No sessions"}</small></span>
              <Icon name="chevron" size={16}/>
            </button>;
          })}
        </div>
        {!ids.length&&<p>{pending?"Finding installed agents…":"No agent histories found on this computer."}</p>}
      </div>:<div className="hist-browser" key={source}>
        <div className="hist-agent"><Mark id={source}/><h2 id="hist-title">{names[source]}</h2>
          <span>{shown.length.toLocaleString()}</span>
        </div>
        <label className="hist-search"><Icon name="search" size={17}/><input aria-label="Search sessions" type="search"
          placeholder="Search sessions" disabled={busy} value={query} onChange={e=>{search(e.target.value);select(undefined);more(60);}}/></label>
        <div className="hist-list" key={query} onScroll={e=>{
          const d=e.currentTarget;if(d.scrollTop+d.clientHeight>d.scrollHeight-120)more(n=>n+60);
        }}>
          {shown.slice(0,count).map((r,i)=><div key={r.token}>
            {(!i||group(shown[i-1].at)!==group(r.at))&&<h3>{group(r.at)}</h3>}
            <article>
              <button className="hist-row" disabled={busy} aria-expanded={selected===r} onClick={()=>choose(r)}>
                <span><b>{r.title}</b>{r.cwd&&<small title={r.cwd}><Icon name="folder" size={13}/>{r.cwd.split(/[\\/]/).pop()}</small>}</span>
                <time>{r.at?(group(r.at)==="Today"?time:date).format(r.at):""}</time>
                <Icon name="chevron" size={15}/>
              </button>
              {selected===r && <div className="hist-confirm" ref={el=>{el?.closest("article")?.scrollIntoView({block:"nearest"});}}>
                <strong>Import to Switchyard?</strong>
                <p>{folder===undefined?"Finding the app in this session…":(target||folder)?"Project · "+(target?.path??folder):"A new workspace will keep this chat separate. The original folder is unavailable."}</p>
                <button className="hist-folder" disabled={busy||folder===undefined} onClick={()=>void chooseFolder()}><Icon name="folder" size={14}/>Change folder</button>
                {providers.length>1&&<label className="hist-provider">Continue with
                  <select value={provider} disabled={busy} onChange={e=>setProvider(e.target.value)}>
                    {providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>}
                <p>{provider?"Chat context goes to "+providers.find(p=>p.id===provider)?.name+" on your next message.":"Connect a coding provider in Models to continue."}</p>
                <div><button disabled={busy} onClick={()=>select(undefined)}>Cancel</button>
                  <button className="ci-go" disabled={busy||!provider||folder===undefined} onClick={()=>void confirm(r)}>{importing?"Importing…":"Import to Switchyard"}</button></div>
              </div>}
            </article>
          </div>)}
          {!shown.length&&<p>{pending?"Finding sessions…":query?"No matching sessions.":failed.includes(source)?"History unavailable. Check the agent’s sign-in and refresh.":"No sessions available."}</p>}
        </div>
      </div>}
      {error&&<div className="hist-error" role="alert">{error}</div>}
    </div>
  </dialog>;
}
