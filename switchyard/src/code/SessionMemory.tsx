import {useEffect,useRef,useState} from "react";
import {History, Pin, Search, X} from "lucide-react";
import {code,describe,type Coverage,type Detail,type EvidenceFilter,type RecallRow,type RecallRequest} from "./api";
import {Highlight} from "./PromptFold";
import "./session-memory.css";

const filters:Record<EvidenceFilter,string>={
  decisions:"Decisions",corrections:"Corrections",outstanding:"Reported remaining work",
  attempts:"Attempts and failures",verification:"Verification",files:"Files"
};
function Stamp({row}:{row:RecallRow}){
  if(!row.at)return null;
  const date=new Date(row.at);
  return <time dateTime={date.toISOString()} title={date.toISOString()}> · {date.toLocaleString()}</time>;
}

export function SourceText({row}:{row:RecallRow}){
  const lower=(s:string)=>s.replace(/[A-Z]/g,c=>c.toLowerCase());
  const at=row.corrected && row.query && row.correction ? lower(row.correction).indexOf(lower(row.query)):undefined;
  const source=useRef<HTMLPreElement>(null);
  const correction=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    (correction.current?.querySelector("mark")??source.current?.querySelector("mark"))?.scrollIntoView({block:"nearest"});
  },[row]);
  return <>
    {row.correction && <><strong>Correction{row.hidden?" · excluded":""}</strong>
      <p ref={correction} className="sr-correction"><Highlight text={row.correction} query={row.query} match={at}/></p></>}
    <small>{row.role==="host"?"Switchyard tool record":"Original message"}{row.before||row.after?" · excerpt":""}<Stamp row={row}/></small>
    <pre ref={source} tabIndex={0}>{row.before?"…":""}<Highlight text={row.text} query={row.query} match={row.match}/>{row.after?"…":""}</pre>
  </>;
}

type Props={detail:Detail;jump:(row:RecallRow)=>void};
export function SessionMemory({detail,jump}:Props){
  const [open,setOpen]=useState(false);
  return <div className="ct-memory">
    <button data-code="session-memory" title="Session memory" aria-label="Session memory" aria-haspopup="dialog"
      onClick={()=>setOpen(true)}><History size={17}/></button>
    {open && <Archive detail={detail} jump={jump} close={()=>setOpen(false)}/>}
  </div>;
}

function Archive({detail,jump,close}:Props & {close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [rows,setRows]=useState<RecallRow[]>([]);
  const [handoff,setHandoff]=useState<RecallRow[]>([]);
  const [saving,setSaving]=useState(false);
  const [item,select]=useState<RecallRow>();
  const [draft,edit]=useState("");
  const [q,search]=useState("");
  const [submitted,setSubmitted]=useState(false);
  const [filter,setFilter]=useState<EvidenceFilter>();
  const [coverage,setCoverage]=useState<Coverage>();
  const [page,setPage]=useState<{q:string;filter?:EvidenceFilter;offset:number;more:boolean}>({q:"",offset:0,more:false});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const locked=busy||detail.state==="running"||detail.state==="waiting";
  const pending=item && draft!==(item.correction??"");
  const generation=useRef(0);
  const handoffTicket=useRef(0);
  const [handoffError,setHandoffError]=useState("");
  const [readingHandoff,setReadingHandoff]=useState(true);
  async function refresh(){
    const ticket=++handoffTicket.current;
    setReadingHandoff(true);setHandoff([]);setHandoffError("");
    try{
      const result=await code.recall(detail,{action:"handoff"});
      if(ticket===handoffTicket.current){setHandoff(result.rows);setCoverage(result.coverage);}
    }catch(e){if(ticket===handoffTicket.current)setHandoffError(describe(e));}
    finally{if(ticket===handoffTicket.current)setReadingHandoff(false);}
  }
  useEffect(()=>{
    void refresh();
    return ()=>{handoffTicket.current++;};
  },[detail.state]);
  useEffect(()=>{
    if(!busy && !readingHandoff)return;
    let active=true,timer:number|undefined;
    async function poll(){
      try{
        const result=await code.recall(detail,{action:"coverage"});
        if(active && result.coverage)setCoverage(result.coverage);
      }catch{ /* The foreground request reports any index failure. */ }
      if(active)timer=window.setTimeout(poll,600);
    }
    void poll();
    return ()=>{active=false;window.clearTimeout(timer);};
  },[busy,readingHandoff]);
  function changeQuery(value:string){
    if(pending || saving)return;
    generation.current++;
    setSubmitted(false);
    search(value);setRows([]);select(undefined);setError("");setNotice("");setBusy(false);
    setPage({q:value,filter,offset:0,more:false});
  }
  async function request(args:RecallRequest){
    const write=!["search","inspect"].includes(args.action);
    if(saving || (pending && args.action!=="correct"))return;
    setSaving(write);
    if(args.action==="rebuild"){
      handoffTicket.current++;
      setHandoff([]);setReadingHandoff(false);setHandoffError("");setCoverage(undefined);
    }
    if(args.action==="search" || args.action==="rebuild"){
      setRows([]);select(undefined);setSubmitted(false);
      setPage({q:args.q??"",filter:args.filter,offset:0,more:false});
    }
    const ticket=++generation.current;
    setBusy(true);setError("");setNotice("");
    try{
      const {rows,more,coverage}=await code.recall(detail,args);
      if(ticket!==generation.current)return;
      if(coverage)setCoverage(coverage);
      if(args.action==="search"||args.action==="rebuild"){
        setSubmitted(true);setRows(rows);select(undefined);
        setPage({q:args.q??"",filter:args.filter,more:!!more,offset:args.offset??0});
        if(args.action==="rebuild"){
          void refresh();
          setNotice("Index rebuilt. Your memory settings are intact.");
        }
      }else{
        const row=rows[0];
        select(row);edit(row.correction??"");
        if(args.action!=="inspect"){
          void refresh();
          setRows([]);setNotice("Saved for future turns.");
          setPage({q,filter,offset:0,more:false});
          const result=await code.recall(detail,{action:"search",q,filter,offset:page.offset});
          if(ticket!==generation.current)return;
          setSubmitted(true);setRows(result.rows);setPage({q,filter,offset:page.offset,more:!!result.more});
        }
      }
    }catch(e){
      if(ticket===generation.current){
        setError(describe(e));
        if(args.action==="search")setPage({q,offset:0,more:false});
      }
    }finally{if(ticket===generation.current){setBusy(false);setSaving(false);}}
  }
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    void request({action:"search"});
    return ()=>{generation.current++;el.close();};
  },[]);
  function dismiss(){
    if(saving)return;
    if(pending){setError("Save the correction or discard it before closing.");return;}
    dialog.current?.close();close();
  }
  const update=(action:"pin"|"exclude"|"correct",value:string|boolean)=>
    request({action,n:item?.n,hash:item?.hash,value,q:item?.query});
  return <dialog ref={dialog} className="sy-recall" aria-label="Session memory" onCancel={e=>{e.preventDefault();dismiss();}}>
    <header><h2>Session memory</h2><button disabled={saving} aria-label="Close session memory" onClick={dismiss}><X size={18}/></button></header>
    <small>{detail.title} · {detail.providerId} · {detail.projectId}</small>
    <small>Indexed on this device for this chat, project and provider. Relevant excerpts may be sent to the provider. Exclusion keeps the original in your transcript.</small>
    {coverage && <div className="sr-coverage">
      <progress aria-label="Archive events scanned" max={coverage.total||1} value={coverage.through}/>
      <small>{coverage.through.toLocaleString()} of {coverage.total.toLocaleString()} events scanned{coverage.through<coverage.total?" · Checking scope before showing results":""}</small>
    </div>}
    <form onSubmit={e=>{e.preventDefault();if(!pending && !busy)void request({action:"search",q,filter});}}>
      <label><Search size={16}/> Search<input type="search" autoFocus maxLength={512} value={q} disabled={pending||saving} onChange={e=>changeQuery(e.target.value)}/></label>
      <label className="sr-filter">Evidence
        <select value={filter??""} disabled={pending||saving} onChange={e=>{
          const next=(e.target.value||undefined) as EvidenceFilter|undefined;
          setFilter(next);void request({action:"search",q,filter:next});
        }}>
          <option value="">All messages</option>
          {Object.entries(filters).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button disabled={busy||pending}>Find</button>
      <button type="button" disabled={locked||pending} onClick={()=>void request({action:"rebuild",q,filter})}>Rebuild index</button>
    </form>
    {filter && <small>Matches come from visible text and saved corrections. Historical mentions may be outdated. Switchyard records show the tool state at the time.</small>}
    <div role="status">{busy?"Reading session…":notice || (submitted?rows.length+" results on this page":"")}</div>
    {error && <p role="alert">{error}</p>}
    <div className="sr-columns">
      <nav aria-label="Memory results">
        {submitted && !busy && !rows.length && !error && <p>No matching messages. Try a shorter phrase.</p>}
        {rows.map(row=><button key={row.n} disabled={busy||pending} aria-pressed={item?.n===row.n}
          onClick={()=>void request({action:"inspect",n:row.n,q:page.q || (filter?row.text:"")})}>
          <small>{!!row.pin && <Pin size={12}/>} #{row.n} · {row.role==="host"?"Switchyard record":row.role+" · "+(row.hidden?"Excluded":row.correction?"Corrected":filter?"Historical mention":row.kind)}<Stamp row={row}/></small>
          <span>{row.text}</span>
          {!filter && row.correction && <span className="sr-correction">Correction · {row.correction}</span>}
        </button>)}
        <footer>{[[-30,"Newer"],[30,"Older"]].map(([delta,title])=>
          page.q===q && page.filter===filter && (Number(delta)<0?page.offset>0:page.more) && <button key={title} disabled={busy||pending}
            onClick={()=>void request({action:"search",q:page.q,filter,offset:page.offset+Number(delta)})}>{title}</button>)}</footer>
      </nav>
      <article>
        {!item?<section aria-label="Session handoff" className="sr-handoff">
          <h3>Session handoff</h3>
          <small>Historical excerpts for the next turn. Reported progress comes from replies. Check outcomes come from Switchyard.</small>
          {readingHandoff?<p>Reading sources…</p>:handoffError?<p role="alert">{handoffError} <button onClick={()=>void refresh()}>Retry</button></p>:
            !handoff.length && <p>No eligible handoff sources yet.</p>}
          {handoff.map(row=>{
            const label=<><small>{row.kind} · #{row.n} · {row.role}{row.corrected?" · corrected":""}<Stamp row={row}/></small><span>{row.text}{row.partial?"…":""}</span></>;
            return <button key={row.kind+row.n} disabled={busy} onClick={()=>void request({action:"inspect",n:row.n,q:row.text.slice(0,512).replace(/[\uD800-\uDBFF]$/,"")})}>{label}</button>;
          })}
        </section>:<>
          <button disabled={pending||busy} onClick={()=>select(undefined)}>Session handoff</button>
          <header><b>Source #{item.n} · {item.role}</b>
            <button disabled={pending||busy} onClick={()=>{dismiss();jump(item);}}>Jump to message</button></header>
          <SourceText row={item}/>
          {item.role!=="host" && <>
          <footer>
            <button disabled={locked||pending||!!item.hidden} aria-pressed={!!item.pin} onClick={()=>void update("pin",!item.pin)}>{item.pin?"Unpin":"Pin"}</button>
            <button disabled={locked||pending} onClick={()=>void update("exclude",!item.hidden)}>{item.hidden?"Include again":"Exclude"}</button>
          </footer>
          <label>Correction for future turns
            <textarea disabled={locked||!!item.hidden} maxLength={2000} value={draft} onChange={e=>edit(e.target.value)}/></label>
          <small>The original stays here. Clear the correction to use the original again. Keep credentials out.</small>
          <footer><button disabled={locked||!pending} onClick={()=>void update("correct",draft)}>Save correction</button>
            {pending && <button disabled={busy} onClick={()=>{edit(item.correction??"");setError("");}}>Discard</button>}</footer>
          </>}
        </>}
      </article>
    </div>
    {locked&&!busy&&<small>Editing is available when this turn finishes.</small>}
  </dialog>;
}
