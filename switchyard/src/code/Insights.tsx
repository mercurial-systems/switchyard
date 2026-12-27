import {useEffect,useRef,useState} from "react";
import {Activity,Check,X} from "lucide-react";
import {appIcon} from "../lib/appIcons";
import {code,describe,type Project} from "./api";
import "./insights.css";

export type Policy={cents:number;tokenLimit:number;blockKeys:boolean;shareMap:boolean};
type Row={starts?:number;firstMs?:number;provider:string;model:string;area:string;ms:number;runs:number;wins:number;tokens:number;cost:number;priced:number;estimated:number};
export type InsightsData={structure?:{folders:string[];stacks:string[]};policy:Partial<Policy>;rows:Row[];areas:string[]};
const number=(v:number)=>v.toLocaleString();
export function Insights({project}:{project:Project}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [data,setData]=useState<InsightsData>();
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [saved,setSaved]=useState(false);
  const [usd,setUsd]=useState("0");
  const [limit,setLimit]=useState("0"),[keys,setKeys]=useState(false),[share,setShare]=useState(false);
  const [open,setOpen]=useState(false);
  useEffect(()=>{if(!open)return;let live=true;setError("");setSaved(false);setData(undefined);
    code.insights(project.id).then(d=>{
      if(!live)return;
      setData(d);setUsd(String((d.policy.cents??0)/100));setLimit(String(d.policy.tokenLimit??0));setKeys(!!d.policy.blockKeys);setShare(!!d.policy.shareMap);
    },e=>{if(live)setError(describe(e));});
    return ()=>{live=false;};
  },[project.id,open]);
  const totals=(key:keyof Pick<Row,"tokens"|"cost"|"runs"|"wins"|"priced">)=>data?.rows.reduce((n,r)=>n+r[key],0)??0;
  return <>
    <button onClick={()=>{setOpen(true);dialog.current?.showModal();}}><Activity size={16}/>Usage &amp; routing</button>
    <dialog ref={dialog} onClose={()=>setOpen(false)} className="sy-insights" aria-label="Usage and routing">
      <header><div><small>{project.name}</small><h2>Usage &amp; routing</h2></div>
      <button aria-label="Close usage" onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
      {error&&<p role="alert">{error}</p>}
      {data&&<>
        <section>{[["Completed",number(totals("wins"))+" / "+number(totals("runs"))],["Tokens",number(totals("tokens"))],["Reported cost",totals("priced")?"$"+totals("cost").toFixed(4):"Unavailable"]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</section>
        <p>Local history for this project. Each Mega Cook assignment counts separately. Tokens may be estimated or missing. Costs cover {totals("priced")} of {totals("runs")} runs.</p>
        {data.structure&&<p><b>Project structure</b> · {[...data.structure.stacks,...data.structure.folders.map(f=>f+"/")].join(" · ")||"No standard entry points detected"}</p>}
        <div className="si-results">
          {data.rows.length===0&&<p>Run a task to start measuring performance. Auto uses project results after three runs in a category.</p>}
          {data.rows.map(r=>{
            const logo=appIcon("model-"+r.provider);
            return <article key={JSON.stringify([r.provider,r.model,r.area])}>
              {logo?<img alt="" width="23" height="23" src={logo}/>:<Activity size={20}/>}
              <div><b>{r.model||r.provider}</b><small>{r.provider} · {r.area}</small></div>
              <div>{r.wins}/{r.runs} complete<small>{(r.ms/r.runs/1000).toFixed(1)}s avg.{r.starts?" · "+Math.round((r.firstMs??0)/r.starts)+" ms to first action":""}</small></div>
              <div>{r.tokens?number(r.tokens)+" tokens":"—"}<small>{r.priced?"$"+r.cost.toFixed(4):"Cost unknown"}</small></div>
            </article>;
          })}
        </div>
        <form onChange={()=>setSaved(false)} onSubmit={async e=>{
          e.preventDefault();setSaving(true);setError("");
          try{const result=await code.insights(project.id,{cents:Math.round(Number(usd)*100),tokenLimit:Number(limit),blockKeys:keys,shareMap:share});setData({...result,structure:data.structure});setSaved(true);}
          catch(err){setError(describe(err));}finally{setSaving(false);}
        }}>
          <label>Mega Cook token threshold<input type="number" min={0} max={100000000} required value={limit} onChange={e=>setLimit(e.target.value)}/></label>
          <p>Zero disables the threshold. Stops on reported usage. In-flight work can exceed it.</p>
          <label>Share recent folder names across project providers<input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)}/></label>
          <p>{data.areas.length?data.areas.join(" · "):"No recorded project folders yet."}</p>
          <button disabled={saving}>{saved?<><Check size={14}/> Saved</>:saving?"Saving…":"Save settings"}</button>
        </form>
      </>}
    </dialog>
  </>;
}
