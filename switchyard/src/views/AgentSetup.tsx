
import {useState} from "react";
import {Character} from "../components/Character";
import {characterFor} from "../lib/characters";
import {accessMessage,models,type ModelsState} from "../lib/models";
import {Tile} from "./Connections";
import "./agent-setup.css";

const setupHints:Record<string,string>={
};
const cast=characterFor({id:"switchyard-code",title:"Engineer",department:"engineering",level:"employee"});
export function AgentSetup({state}:{state:ModelsState}){
  const [job,setJob]=useState(""),[step,setStep]=useState(""),[error,setError]=useState("");
  const [waiting,setWaiting]=useState("");
  const [failed,setFailed]=useState("");
  const agents=state.agents??[];
  const [filter,setFilter]=useState("");
  const [onlyIssues,setOnlyIssues]=useState(false);
  const readyIds=new Set(state.sources.filter(s=>s.on&&["signed in","session ready"].includes(s.readiness??"")).map(s=>s.id));
  const visible=agents.filter(a=>job===a.id||((!onlyIssues||!readyIds.has(a.id))&&(a.id+" "+a.name).toLowerCase().includes(filter.trim().toLowerCase())));
  const locked=!!job||state.readOnly||state.busy;
  const browserEnabled=!(window as any).switchyard?.onAgentLogin;
  async function reopen(){
    try{
      await models.reopenLogin(waiting);
      setStep("Approval reopened. Confirm access in your browser.");
    }catch(e){setStep((e as Error).message);}
  }
  async function connect(id:string,name:string,installed:boolean,on:boolean,native:boolean,interactive=true,reauth=false){
    setJob(id);setStep(installed||agents.find(a=>a.id===id)?.included?"Configuring…":"Downloading and verifying…");setError("");setFailed("");
    try{
      let next=!installed?await models.install(id):!on?await models.enable({id}):state;
      if(next.pending){
        setStep("Connecting the engine…");
        if(next.busy)throw Error("Saved. Retry after active tasks finish.");
        next=await models.apply();
      }
      setStep("Checking your account…");
      if(!reauth)next=await models.probe(id);
      const status=()=>next.sources.find(x=>x.id===id)?.readiness;
      if(interactive&&(reauth||status()==="needs sign-in")&&!state.readOnly&&state.loginIds?.length){
        if(!browserEnabled)throw Error("Restart Switchyard to load browser sign-in.");
        if(!native&&!state.loginIds.includes(id))return;
        setStep("Approve access in your browser…");
        setWaiting(id);
        next=await models.probe(id,true);
        if(status()==="needs sign-in")throw Error("Approval hasn’t been confirmed. Please try again.");
      }
      if(!status())throw Error("Connection wasn’t verified. Retry to check again.");
      if(accessMessage(next.sources.find(x=>x.id===id)))return;
      if(status()==="unavailable")throw Error("Couldn’t reach the agent. Retry to check the connection.");
    }catch(e){setFailed(id);setError((e as Error).message);}
    finally{setWaiting("");setStep("");setJob("");}
  }
  async function run(id:string,label:string,task:()=>Promise<ModelsState>,probe=false){
    setFailed("");setJob(id);setStep(label);setError("");
    try {
      let next=await task();
      if(next.pending&&!next.busy){setStep("Connecting the engine…");next=await models.apply();}
      if(probe&&!next.pending){
        setStep("Checking ACP capabilities…");
        await models.probe(id);
      }

    }catch(e){setError((e as Error).message);}
    finally{setStep("");setJob("");}
  }
  const [blockedPaste,setBlockedPaste]=useState(false);
  if(!state.agents)return null;
  return <section className="sy-setup" aria-label="Agent setup">
    <header><Character c={cast} size={42} mood={job?"busy":"idle"}/>
      <div><strong>Connect an agent</strong><p role="status">{waiting?"Waiting for approval…":step||"Choose an agent. We’ll check your account and open your browser if needed."}</p></div>
      {job&&step.startsWith("Downloading")&&<button onClick={()=>void models.cancel(job)}>Cancel</button>}
    </header>
    {error&&!failed&&<p role="alert">{error}</p>}
    <div className="sy-agent-filter">
      {blockedPaste&&<span role="alert">API keys can’t go in search. Use the provider’s own sign-in.</span>}
      <input type="search" aria-label="Find an agent" placeholder="Find an agent…" value={filter}
        onPaste={e=>{
          if(/\bsk-[\w-]{8,}/i.test(e.clipboardData.getData("text"))){e.preventDefault();setBlockedPaste(true);}
        }}
        onChange={e=>{
          if(/\bsk-[\w-]{8,}/i.test(e.target.value)){setBlockedPaste(true);return;}
          setBlockedPaste(false);setFilter(e.target.value);
        }}/>
      <span>{agents.filter(a=>readyIds.has(a.id)).length} ready</span>
      <button aria-pressed={onlyIssues} onClick={()=>setOnlyIssues(!onlyIssues)}>Needs setup</button>
    </div>
    {!visible.length&&<p className="sy-note">No matching agents. <button onClick={()=>{setFilter("");setOnlyIssues(false);}}>Show all</button></p>}
    {visible.map(a=>{
      const source=state.sources.find(x=>x.id===a.id);
      const native=a.id==="claude"||a.id==="codex";
      const local=!!source?.installed&&!a.installed;
      const installed=a.installed||local, on=installed&&!!source?.on;
      const ready=on&&["signed in","session ready"].includes(source?.readiness??"");
      const restoring=!!source?.checkingConnection&&!source?.readiness;
      const pending=job===a.id,fail=failed===a.id;
      const canSignIn=native||state.loginIds?.includes(a.id);
      const notice=on&&accessMessage(source);
      const label=fail?"Retry":notice?"Recheck":ready?"Check":source?.readiness==="needs sign-in"?(canSignIn?"Sign in":"Check"):installed||a.included?"Connect":"Install";
      const status=pending?step:restoring?"Checking saved connection…":fail?error:notice?notice:!canSignIn&&source?.readiness==="needs sign-in"?(setupHints[a.id]??"Needs sign-in, set up in "+a.name):ready?(source?.readiness==="signed in"?"Signed in":"Session ready"):on?source?.readiness??"Enabled · Check connection":local?"Installed on this computer":a.included?"Included with Switchyard":a.license;
      return <article key={a.id} aria-busy={pending} data-status={fail?"error":ready?"ready":"idle"}>
        <Tile id={`model-${a.id}`} name={a.name} size={38}/>
        <div><b>{a.name}</b> {!local&&<code>{a.version}</code>}<p role={fail?"alert":"status"}>{status}</p>
        </div>
        {notice&&!pending&&canSignIn&&<button disabled={locked} onClick={()=>void connect(a.id,a.name,installed,on,native,true,true)}>Sign in again</button>}
        {waiting===a.id&&a.id==="grok"&&<button className="sy-install" onClick={()=>void reopen()}>Reopen approval</button>}
        {a.rollback&&<button disabled={locked} onClick={()=>void run(a.id,"Restoring…",()=>models.rollback(a.id),true)}>Restore</button>}
        {waiting===a.id?<button onClick={()=>void models.cancelLogin(a.id)}>Cancel</button>:
        <button className={ready?"":"sy-install"} aria-label={label+" "+a.name} disabled={locked||restoring}
          onClick={()=>void connect(a.id,a.name,installed,on,native,!ready)}>{pending?"Working…":restoring?"Checking…":label}</button>}
      </article>;
    })}
  </section>;
}
