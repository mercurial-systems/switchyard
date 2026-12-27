import switchyardMark from "../assets/brand/switchyard-mark.png";
import {Attachments,mergeFiles,prepareFiles} from "./Attachments";
import { ContextPrompt } from "./ContextPrompt";
import { SwarmMark } from "./Finish";
import { useEffect, useMemo, useRef, useState } from "react";
import { Cpu, Globe, Terminal, Search, MessageSquarePlus, History, ListChecks, Bot, FileText, Paperclip, MessageCircle, ArrowUp, Brain, AtSign, Folder, Users, Plug, GitPullRequest, Layers3, Map, PencilRuler, ShieldAlert, Square } from "lucide-react";
import { appIcon } from "../lib/appIcons";
import { Icon } from "../components";
import { Character } from "../components/Character";
import { characterFor } from "../lib/characters";
import { accessLabel, accessMessage, models, useModels } from "../lib/models";
import { navigate } from "../lib/routes";
import type { Agent } from "../lib/types";
import { code, directFamily, modelLabel, modelOptions, running, type Options, type TeamSeat, type Detail, type Project, type Thread, type Provider } from "./api";
import {TeamModel,teamModels} from "./TeamModel";
import { ModelRow, ModelVersions, variants, type ModelHover } from "./ModelRow";
import { ProjectMemory } from "./ProjectMemory";
import "./routes.css";
import art from "../assets/art/yard-b.webp";

// Rank the provider itself ahead of resellers carrying similarly named models.
function providerMatchesFirst(providers:Provider[],query:string) {
  if(!query)return providers;
  const rank=(p:Provider)=>{
    const names=[p.id.toLowerCase(),p.name.toLowerCase()];
    if(names.includes(query))return 0;
    if(names.some(name=>name.startsWith(query)))return 1;
    if(names.some(name=>name.includes(query)))return 2;
    return p.kind==="key" ? 3 : 4;
  };
  return [...providers].sort((a,b)=>rank(a)-rank(b));
}

function ModelMark({provider,header=false}:{provider?:Provider;header?:boolean}) {
  const id=provider?.id==="codex_acp_adapter"?"codex":provider?.id;
  const mark=id && (appIcon("model-"+id) ?? (id==="local"?switchyardMark:null));
  const mono=mark?.includes(".svg") || mark?.startsWith("data:image/svg");
  return mark?<img className={mono?"cx-model-mark cx-model-vector":"cx-model-mark"} src={mark} width={header?18:16} height={header?18:16} alt="" draggable={false}/>:
    <Icon name={header&&provider?.kind==="builtin"?"harness":"chip"} size={15}/>;
}

const off = { roster:undefined as TeamSeat[]|undefined, swarm:"", shareImages:false, specialists:false, deepBuild:false, tryForms:false };
// A draft can outlive this session. Per-turn approvals never belong to a saved draft.
export type Draft = Omit<Options, keyof typeof off> & { text: string; files?:File[] };
type Props = {
  threads:Thread[]; checking:string[]; refreshModels:(force:boolean)=>void; inspectModel:(id:string,model:string)=>void;
  project?:Project; session?:Detail; providers:Provider[]; agents: Agent[];
  draftKey:string; drafts:Map<string,Draft>; mention?:{path:string};
  shortcuts:Record<"new"|"search"|"import"|"changes"|"browser"|"terminal"|"tasks"|"chat",()=>void>;
  onPick:()=>void; onInspect:()=>void; onError:(e:unknown)=>void;
  onSend:(prompt:string,opts:Options & {swarmApproval?:string})=>Promise<void>;
};
const starters = [
  [Map,"Explore the codebase","Read the project and explain how it fits together. Show me the entry points and where to make changes."],
  [GitPullRequest,"Review changes","Review these files for bugs, missing edge cases and tests. Cite file paths and line numbers. Focus on "],
  [PencilRuler,"Plan a feature","Inspect the project and propose an implementation plan for "],
] as const;
const assistant = characterFor({id:"switchyard-code",title:"Engineer",department:"engineering",level:"employee"});
const nameOf = (m:string) => m.split("/").at(-1) || m;
type Menu = "agent" | "thinking" | "model" | "access";
export function Composer({ shortcuts,threads,project,session,providers,checking,refreshModels,agents,draftKey,drafts,mention,onPick,onInspect,onSend,onError,inspectModel }:Props) {
  const [draft,setDraft] = useState<Draft>(()=>drafts.get(draftKey) ?? {
    routing:session?.routing??"manual",text:"",reasoningEffort:session?.reasoningEffort,providerId:session?.providerId??"",model:session?.model??"",agentId:session?.agentId,access:session?.access??"read_only",
    reviewWebsites:session?.reviewWebsites ?? true,
  });
  const [teamOpen,setTeamOpen]=useState(false);
  const [staged,setStaged]=useState<TeamSeat[]>([]);
  useEffect(()=>{setStaged([]);setTeamOpen(false);},[draftKey,project?.id]);
  const [turn,setTurn] = useState(off);
  const [switching,setSwitching]=useState(false);
  const [timing,setTiming]=useState("");
  const efforts=useRef(new globalThis.Map<string,string|undefined>());
  const [pending,setBusy] = useState<boolean | "approval">(false);
  const busy=!!pending;
  const [menu,setMenu] = useState<Menu>();
  const hover=useRef<ModelHover>({});
  const [filter,setFilter] = useState("");
  useEffect(()=>{hover.current.close?.();},[menu,filter]);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const refs=useRef<NonNullable<Options["appRefs"]>>([]);
  const box = useRef<HTMLDivElement>(null);
  const lastMention = useRef<typeof mention>(undefined);
  const who = agents.find(a=>a.id === draft.agentId);
  const provider = draft.providerId ? providers.find(p=>p.id===draft.providerId) : providers[0];
  // An agent can be chosen before its models load. Its default is then the
  // first one it lists, never a missing model.
  const model = draft.providerId && (draft.model || provider?.kind!=="agent") ? draft.model : provider ? modelOptions(provider)[0] : "";
  const unavailable=provider && !checking.includes(provider.id) && !modelOptions(provider).includes(model) &&
    !Object.values(provider.versions??{}).some(rows=>rows.some(row=>row.id===model));
  const swarm=!!turn.swarm;
  const access=swarm?"full_access":draft.access;
  const full=access==="full_access";
  const editable=access!=="read_only";
  const active = running(session);
  const external = provider?.kind==="agent";
  const blocked=external && !active && (provider.readiness==="needs sign-in" || provider.readiness==="unavailable");
  function failed(e:unknown) {
    // A send can discover an expired account before a thread exists.
    if(external)inspectModel(provider.id,model);
    onError(e);
  }
  // Offer only levels the provider reported for this model. An agent that
  // hasn't answered yet, or has none, shows no control.
  const reported=provider?.efforts && Object.hasOwn(provider.efforts,model) ? provider.efforts[model] : undefined;
  const levels=reported ?? [];
  const effort=levels.includes(draft.reasoningEffort??"") ? draft.reasoningEffort : undefined;
  const inspected=useRef(new Set<string>());
  const waitingForModels=!!provider && checking.includes(provider.id);
  useEffect(()=>{
    if(!external || !provider || waitingForModels || provider.stale) return;
    if(reported){inspected.current.delete(JSON.stringify([provider.id,model]));return;}
    const key=JSON.stringify([provider.id,model]);
    if(inspected.current.has(key)) return;
    inspected.current.add(key);
    inspectModel(provider.id,model);
  },[external,provider?.id,model,!!reported,waitingForModels,provider?.stale]);
  const effortName=(v?:string)=>v==="xhigh"?"Extra high":v?v[0].toUpperCase()+v.slice(1):"Auto";
  useEffect(()=>{
    if(menu==="thinking" && !levels.length) setMenu(undefined);
  },[menu,levels.length]);
  const supportsReview = external || provider?.kind==="key";
  const deep = external && full && turn.deepBuild;
  const canTryForms = deep && draft.reviewWebsites!==false;
  const tryForms = canTryForms && turn.tryForms;
  const toggleDeep = () => setTurn({...turn,deepBuild:!deep,tryForms:false});
  useEffect(()=>{ setTurn(off); setTiming(""); },[draftKey,project?.id,draft.access,active]);
  // A one-turn grant belongs to its provider. Returning to it must not revive consent.
  useEffect(()=>{ setTurn(off); },[provider?.id,model,draft.agentId,draft.reasoningEffort,effort]);
  useEffect(()=>()=>{
    if(turn.swarm)void code.cancelSwarm(turn.swarm).catch(()=>{});
  },[turn.swarm]);
  async function toggleSwarm(roster?:TeamSeat[],lead?:TeamSeat){
    if(active || busy || switching)return;
    setMenu(undefined);
    if(swarm&&!roster){setTurn(off);prompt.current?.focus();return;}
    if(!project){onPick();return;}
    if(!provider || unavailable){toggle("model");return;}
    setBusy("approval");
    try {
      if(roster)setTurn(off);
      if(lead)change({...lead,reasoningEffort:lead.reasoningEffort,routing:"manual",localFallback:false});
      const token=await code.prepareSwarm({roster,shareImages:supportsReview && full && turn.shareImages,reviewWebsites:draft.reviewWebsites,projectId:project.id,id:session?.id,providerId:provider.id,
        model:lead?.model??model,agentId:draft.agentId,reasoningEffort:lead?lead.reasoningEffort:effort});
      if(token){
        if(!box.current){void code.cancelSwarm(token).catch(()=>{});return;}
        setTurn({...off,roster,shareImages:supportsReview && full && turn.shareImages,swarm:token});
      }
    }catch(e){failed(e);}
    finally{setBusy(false);requestAnimationFrame(()=>prompt.current?.focus());}
  }
  const change = (patch:Partial<Draft>) => {
    const next = {...draft,...patch};
    drafts.set(draftKey,next);
    setDraft(next);
  };
  useEffect(()=>{
    function reference(event:Event){
      const detail=(event as CustomEvent).detail;
      if(!project||detail?.projectId!==project.id||busy||typeof detail.text!=="string")return;
      change({text:[draft.text,detail.text+" — "].filter(Boolean).join("\n")});
      requestAnimationFrame(()=>prompt.current?.focus());
    }
    window.addEventListener("sy:reference",reference);
    return ()=>window.removeEventListener("sy:reference",reference);
  },[project,draft,busy,draftKey]);
  function toggle(m?:Menu) {
    if (m==="model" && menu!==m) refreshModels(false);
    setMenu(menu===m?undefined:m); setFilter("");
  }
  function choose(patch:Partial<Draft>) {
    toggle(); prompt.current?.focus();
    if(swarm && patch.access && patch.access!=="full_access")setTurn(off);
    if(session && project && !active && draft.access==="full_access" &&
      (patch.access==="read_only" || patch.access==="workspace_write")) {
      setBusy(true);
      void code.lowerAccess(session.id,project.id,patch.access).then(()=>change(patch)).catch(onError).finally(()=>setBusy(false));
      return;
    }
    if ("text" in patch || "access" in patch || !provider) {change(patch);return;}
    const providerId=patch.providerId??provider.id;
    const selected=patch.model??model;
    const key=JSON.stringify([providerId,selected]);
    efforts.current.set(JSON.stringify([provider.id,model]),effort);
    const options={...("model" in patch?{routing:"manual" as const,localFallback:false,backupProvider:undefined}:{}),providerId,model:selected,agentId:"agentId" in patch?patch.agentId:draft.agentId,
      reasoningEffort:"reasoningEffort" in patch?patch.reasoningEffort:efforts.current.get(key)};
    if(!active || !session || !project) {
      // A change of provider must never transfer a write grant.
      if(providerId!==provider.id && editable) {
        const reset={...options,access:"read_only" as const};
        if(session && project && draft.access==="full_access") {
          setBusy(true);
          void code.lowerAccess(session.id,project.id,"read_only").then(()=>change(reset)).catch(onError).finally(()=>setBusy(false));
        } else change(reset);
      } else change(options);
      return;
    }
    setSwitching(true);
    void code.profile(session.id,project.id,options).then(when=>{
      const next={...(drafts.get(draftKey)??draft),...options};
      drafts.set(draftKey,next);
      setDraft(next);
      setTiming(when==="call"?"Applies to the next request. Running calls continue unchanged.":"Applies on your next turn. This run keeps its current settings.");
    }).catch(onError).finally(()=>setSwitching(false));
  }
  useEffect(()=>{
    if (mention && mention!==lastMention.current) {
      lastMention.current=mention;
      const area=prompt.current;
      if (!area) return;
      const value = mention.path.includes(" ") ? '@"'+mention.path+'" ' : '@'+mention.path+' ';
      const pos = area.selectionStart ?? draft.text.length;
      const before=draft.text.slice(0,pos);
      const next=before+(before && !/\s$/.test(before)?" ":"")+value;
      choose({text:next+draft.text.slice(area.selectionEnd ?? pos)});
      requestAnimationFrame(()=>area.setSelectionRange(next.length,next.length));
    }
  },[mention]);
  useEffect(()=>{
    if (!menu) return;
    const outside = (e:PointerEvent)=>{if(!box.current?.contains(e.target as Node)) setMenu(undefined);};
    const close = (e:globalThis.KeyboardEvent)=>{ if(e.key==="Escape"){setMenu(undefined);prompt.current?.focus();} };
    window.addEventListener("pointerdown",outside);window.addEventListener("keydown",close);
    return ()=>{window.removeEventListener("pointerdown",outside);window.removeEventListener("keydown",close);};
  },[menu]);
  const files=draft.files??[];
  const [dragging,setDragging]=useState(false);
  const picker=useRef<HTMLInputElement>(null);
  function attach(items:File[]) {
    if(busy || !items.length) return;
    try {change({files:mergeFiles(files,items)});setMenu(undefined);prompt.current?.focus();}
    catch(e){onError(e);}
  }
  useEffect(()=>{
    const canvas=box.current?.closest<HTMLElement>(".code-canvas");
    if(!canvas) return;
    const handle=(e:DragEvent)=>{
      const data=e.dataTransfer;
      if(!data?.types.includes("Files")) return;
      e.preventDefault();e.stopPropagation();
      if(e.type==="dragleave"){
        if(!(e.relatedTarget instanceof Node && canvas.contains(e.relatedTarget))) setDragging(false);
      } else if(e.type==="drop"){
        setDragging(false);
        if(Array.from(data.items).some(i=>i.webkitGetAsEntry?.()?.isDirectory)) return onError(Error("Drop files or images, not folders."));
        attach(Array.from(data.files));
      } else {data.dropEffect="copy";setDragging(true);}
    };
    const events=["dragenter","dragover","dragleave","drop"] as const;
    events.forEach(name=>canvas.addEventListener(name,handle,true));
    return ()=>events.forEach(name=>canvas.removeEventListener(name,handle,true));
  },[draft,busy]);
  async function submit(allowEdits=false) {
    const text=draft.text.trim() || (files.length?"Review the attached files.":"");
    if (!text || busy) return;
    if (!project) { onPick(); return; }
    if ((!provider || unavailable) && !active) { setMenu("model");setFilter("");return; }
    const needsAccess=external && !editable && !active;
    if (needsAccess && !allowEdits) { setMenu("access"); setFilter(""); return; }
    const sendAccess=needsAccess?"workspace_write":access;
    setBusy(true);setMenu(undefined);
    try {
      const attachments=files.length ? await prepareFiles(files,full) : undefined;
      await onSend(text,{roster:turn.roster,routing:turn.roster?"manual":draft.routing,localFallback:draft.localFallback,backupProvider:draft.backupProvider,attachments,appRefs:refs.current,access:sendAccess,swarmApproval:turn.swarm||undefined,reviewWebsites:draft.reviewWebsites,
        shareImages:supportsReview && full && draft.reviewWebsites!==false && turn.shareImages,
        swarm,specialists:supportsReview && turn.specialists,deepBuild:deep,tryForms,
        providerId:provider?.id??"",model,reasoningEffort:effort,agentId:draft.agentId});
      setTurn(off);
      if (session) change({text:"",files:undefined,access:sendAccess});
    } catch(e){if(swarm)setTurn(off);failed(e);} finally {setBusy(false);}
  }
  const [kiloOpen,setKiloOpen]=useState(()=>{
    try{return localStorage.getItem("switchyard.code.kiloOpen")==="true";}catch{return false;}
  });
  const showKilo=kiloOpen || !!filter.trim();
  const groups=useMemo(()=>{
    if(menu!=="model") return [];
    const query=filter.trim().toLowerCase();
    return providerMatchesFirst(providers,query).map(p=>{
      const options=p.id==="deepseek" && Object.keys(p.versions??{}).length ? Object.keys(p.versions!) : modelOptions(p);
      const values=!query ? options : options.filter(value=>
        [p.name,p.id,directFamily(p,value),value,modelLabel(p,value),...variants(p,value).map(row=>modelLabel(p,row.id)+" "+row.version+" "+row.id)].join(" ").toLowerCase().includes(query));
      return {p,values};
    }).filter(group=>group.values.length);
  },[menu,filter,providers]);
  const people=menu==="agent" ? agents.filter(a=>(a.name+" "+a.title+" "+a.department).toLowerCase().includes(filter.toLowerCase())) : [];
  const workingWith=who?characterFor(who):assistant;
  return <div className="cx-compose-wrap">
    {!session && <img src={art} className="cx-yard" alt="" />}
    {!session && <div className="cx-welcome">
      <div className="cx-mascot"><span>&lt;</span><Character c={workingWith} size={66} /><span>/&gt;</span></div>
      <h1>{project?"What shall we build?":"Where shall we start?"}</h1>
    </div>}
    {active && (switching || timing) && <div className="cx-timing" role="status">{switching?"Checking selection…":timing}</div>}
    {blocked && session?.events.at(-1)?.name!=="agent-sign-in" &&
      <AgentConnection key={provider.id} provider={provider} refresh={()=>inspectModel(provider.id,model)}
        choose={()=>toggle("model")} />}
    <div className="cx-compose" ref={box}>
      {teamOpen && provider && !active && <TeamPicker providers={providers} lead={{providerId:provider.id,model,reasoningEffort:effort}}
        initial={turn.roster??staged} inspect={inspectModel} close={()=>setTeamOpen(false)}
        apply={(rows,lead)=>{setStaged(rows);setTeamOpen(false);void toggleSwarm(rows,lead);}}/>}
      {menu && <div className={"cx-pop cx-"+menu} role="dialog" aria-label={"Choose "+menu}>
        {menu!=="access" && menu!=="thinking" && <label className="cx-filter"><Icon name="search" size={15}/>
          <input autoFocus placeholder={menu==="model"?"Find a model…":"Find a teammate…"} value={filter} onChange={e=>setFilter(e.target.value)}/></label>}
        <div className="cx-options">
          {menu==="thinking" && <>
            <strong>Thinking level · {provider && (model?nameOf(modelLabel(provider,model)):provider.name)}</strong>
            {[undefined,...levels].map(level=><button key={level??"auto"} data-effort={level??"auto"} aria-pressed={effort===level} onClick={()=>choose({reasoningEffort:level})}>
              <span className="cx-label">{effortName(level)}{level==="medium"&&<span className="cx-recommend">Recommended</span>}</span>
              {level==="medium"&&<span aria-hidden="true"><Character c={workingWith} size={22}/></span>}{effort===level && <Icon name="check" size={15}/>}</button>)}
            <p>Auto uses the model’s default. Higher levels may take longer.</p>
          </>}
          {menu==="access" && <>
            {external && !editable && !active && <>
              <p>{provider.name} controls its own permissions and can’t run read-only.</p>
              {(draft.text.trim()||files.length>0)&&<button data-code="allow-send" disabled={busy} onClick={()=>void submit(true)}>
                <Icon name="pen"/><span className="cx-label">Allow edits and send<small>Start this request with {provider.name}.</small></span>
              </button>}
              <button onClick={()=>toggle("model")}><Icon name="eye"/><span className="cx-label">Choose another provider<small>Keep read-only access.</small></span></button>
            </>}
            {!external && <button data-access="read_only" onClick={()=>choose({access:"read_only"})}>
              <Icon name="eye"/><span className="cx-label">Read only<small>Explore and plan without changing files.</small></span>{!editable && <Icon name="check" />}</button>}
            <button data-access="workspace_write" onClick={()=>choose({access:"workspace_write"})}>
              <Icon name="pen"/><span className="cx-label">Allow edits<small>{external?"Ask before approving tool requests from "+provider.name+".":"Apply edits directly to files in this project."}</small></span>{access==="workspace_write" && <Icon name="check"/>}</button>
            <button data-access="full_access" onClick={()=>choose({access:"full_access"})}>
              <ShieldAlert size={18} strokeWidth={1.6}/><span className="cx-label">Full access<small>{external?"Approve supported tool requests automatically. The agent controls its own sandbox.":"Run commands, change files outside the project and use the network."}</small></span>{full && <Icon name="check"/>}</button>
            {!swarm && <>
            {external && full && <button className="cx-review-sites" data-code="deep-build" role="switch" aria-checked={deep}
              onClick={toggleDeep}>
              <Layers3 size={18} strokeWidth={1.6}/><span className="cx-label">Deep build this turn
                <small>Uses ACP quota for one build, up to three reviews, six token-cutoff continuations and two additional repairs.</small>
              </span><i aria-hidden="true"/></button>}
            <button className="cx-review-sites" role="switch" aria-checked={draft.reviewWebsites!==false}
              onClick={()=>{if(swarm)setTurn(off);change({reviewWebsites:draft.reviewWebsites===false});if(!swarm)setTurn({...turn,shareImages:false,tryForms:false});}}>
              <Icon name="globe"/><span className="cx-label">Review websites
                <small>{deep ? "Check desktop, tablet and mobile layouts during review." : "Check desktop and mobile. Mega Cook can use extra calls to compare and refine designs."}</small>
              </span><i aria-hidden="true"/></button>
            {canTryForms && <label className="cx-try-forms">
              <input type="checkbox" data-code="try-forms" checked={tryForms}
                onChange={e=>setTurn({...turn,tryForms:e.target.checked})}/>
              <span>Try forms offline
                <small>This turn only. Try creating records with sample data in a temporary browser. Page scripts may run. External requests are blocked.</small>
              </span>
            </label>}
            {supportsReview && full && draft.reviewWebsites!==false &&
              <button className="cx-review-sites" data-code="share-images" role="switch" aria-checked={turn.shareImages}
                onClick={()=>setTurn({...turn,shareImages:!turn.shareImages})}>
                <Icon name="eye"/><span className="cx-label">Share previews this turn
                  <small>{deep ? "Share desktop and mobile screenshots with " : "Send desktop and mobile views per review to "}{provider?.name} for visual review, if supported.</small>
                </span><i aria-hidden="true"/></button>}
            {supportsReview && <button className="cx-review-sites" data-code="specialists" role="switch" aria-checked={turn.specialists}
              onClick={()=>setTurn({...turn,specialists:!turn.specialists})}>
              <Icon name="agent"/><span className="cx-label">Consult specialists this turn
                <small>{external ? "Share project excerpts with two specialist sessions. Both reviews and a follow-up may use quota." :
                  "Let a researcher and a reviewer read this project. Up to six extra requests to this model may use quota."}</small>
              </span><i aria-hidden="true"/></button>}
            </>}
            {external && <p>Only use installed agents you trust. They control their own file access and permission requests.</p>}
          </>}
          {menu==="model" && <>
            {!filter && !active && <section className="sy-routes" aria-label="Routing preference">
              <div>{(["auto","fast","balanced","maximum","manual"] as const).map(mode=>
                <button type="button" key={mode} aria-pressed={(draft.routing??"manual")===mode}
                  onClick={()=>change({routing:mode,localFallback:false,backupProvider:undefined})}>{mode[0].toUpperCase()+mode.slice(1)}
                  {mode==="auto" && <small>Recommended</small>}</button>)}</div>
              {draft.routing && draft.routing!=="manual" && <>
                <p>Uses {provider?.name}. Explicit effort, attachments and Mega Cook keep the approved model. Choose a model below to switch to Manual.</p>
                {!session&&!active&&!effort&&!editable&&!files.length&&!swarm&&<label>Backup for a new read-only request
                  <select aria-label="Backup provider" value={draft.backupProvider??""} onChange={e=>change({backupProvider:e.target.value||undefined,localFallback:false})}>
                    <option value="">None</option>
                    {providers.filter(p=>p.kind==="builtin"&&p.id!==provider?.id&&p.models.length).map(p=><option key={p.id} value={p.id}>{p.name} · use my plan</option>)}
                  </select>
                </label>}
                {!session && providers.some(p=>p.id==="local") && provider?.id!=="local" &&
                  <label><input type="checkbox" checked={!!draft.localFallback} onChange={e=>change({localFallback:e.target.checked,backupProvider:undefined})}/> Allow this Mac as a fallback before sending</label>}
              </>}
            </section>}
            {unavailable && <p role="alert">This provider no longer lists {model}. Choose another model to continue.</p>}
            {groups.map(({p,values})=><section key={p.id} aria-label={p.name} className="cx-provider">
              {p.id==="kilo" && !filter.trim()?<button type="button" className="cx-provider-title cx-kilo-toggle"
                aria-expanded={kiloOpen} aria-label={(kiloOpen?"Hide":"Show")+" Kilo models"}
                onClick={e=>{
                  hover.current.close?.();
                  const section=e.currentTarget.parentElement;
                  const list=section?.parentElement;
                  if(kiloOpen && list && section)list.scrollTop+=Math.min(0,section.getBoundingClientRect().top-list.getBoundingClientRect().top);
                  setKiloOpen(!kiloOpen);
                  try{localStorage.setItem("switchyard.code.kiloOpen",String(!kiloOpen));}catch{/* session only */}
                }}>
                <ModelMark provider={p} header/><strong>{p.name}</strong>
                <small>{checking.includes(p.id)?"Checking…":p.readiness==="needs sign-in"?"Sign in":accessLabel(p)?accessLabel(p):p.stale?"Refresh failed":p.models.length?p.models.length+" models":"Provider default"}</small>
                <Icon name="down" size={14}/>
              </button>:<div className="cx-provider-title"><ModelMark provider={p} header/>
                <strong>{p.name}</strong>
                <small>{checking.includes(p.id)?"Checking…":p.readiness==="needs sign-in"?"Sign in":accessLabel(p)?accessLabel(p):p.stale?"Refresh failed":p.kind==="agent"?(p.models.length?"ACP":"ACP · Default only"):p.id==="deepseek"?"Direct API":p.kind==="key"?"Configured":""}</small>
              </div>}
              {(p.id!=="kilo"||showKilo) && values.map(value=><ModelRow key={value} p={p} value={value} hover={hover.current}
                selected={provider?.id===p.id?model:undefined} choose={id=>choose({providerId:p.id,model:id})}/>)}
            </section>)}
            {!groups.length && <p>{providers.length?"No matching models":"Connect a provider in Models to start coding."}</p>}
          </>}
          {menu==="agent" && <>
            {!filter && <button onClick={()=>choose({agentId:undefined})}><Character c={assistant} size={25}/><span className="cx-label">Switchyard<small>Coding assistant</small></span>{!draft.agentId && <Icon name="check" size={16}/>}</button>}
            {people.map(a=><button key={a.id} data-teammate={a.id} onClick={()=>choose({agentId:a.id})}>
              <Character c={characterFor(a)} size={25}/><span className="cx-label">{a.name}<small>{a.title}</small></span>{draft.agentId===a.id && <Icon name="check" size={16}/>}</button>)}
            {!people.length && filter && <p>No matching teammates</p>}
          </>}
        </div>
        {menu==="model" && <ModelVersions hover={hover.current} providers={providers} providerId={provider?.id}
          model={model} choose={(providerId,model)=>choose({providerId,model})}/>}
        {menu==="model" && <div className="cx-model-actions">
          {!active && <button className="cx-manage" data-code="build-team" disabled={!provider||!!unavailable||blocked} onClick={()=>{toggle();setTeamOpen(true);}}><Users size={16}/>Build team</button>}
          <button className="cx-manage" onClick={()=>{setMenu(undefined);navigate({name:"models"});}}><Icon name="settings" size={16}/>Manage models</button>
          <button data-code="refresh-models" disabled={checking.length>0} onClick={()=>refreshModels(true)}
            aria-label="Refresh agent models" title="Refresh agent models"><Icon name="refresh" size={16}/></button>
        </div>}
      </div>}
      <input hidden type="file" multiple ref={picker} onChange={e=>{attach(Array.from(e.target.files??[]));e.target.value="";}}/>
      {dragging && <div className="cx-file-drop">Drop files and images to attach</div>}
      {!!files.length && <Attachments files={files} busy={busy} change={files=>change({files})}/>}
      <div className="cx-writing">
      <ContextPrompt agents={agents} refs={refs} area={prompt} value={draft.text} change={text=>change({text})} busy={busy}
        projectId={project?.id} threads={threads} sessionId={session?.id} department={who?.department}
        write={full} submit={()=>void submit()} closeMenus={()=>setMenu(undefined)} onError={onError}
        commands={[
          {group:"Session",title:"/model",icon:<Cpu/>,detail:provider?modelLabel(provider,model):"Choose model",run:()=>toggle("model"),disabled:switching},
          {group:"Session",title:"/permissions",icon:<ShieldAlert/>,detail:active?"Available after this turn":full?"Full access":editable?"Allow edits":external?"Choose access":"Read only",run:()=>toggle("access"),disabled:active},
          ...(levels.length?[{group:"Session",title:"/thinking",icon:<Brain/>,detail:effortName(effort),run:()=>toggle("thinking"),disabled:switching}]:[]),
          {group:"Session",title:"/team",icon:<Users/>,detail:who?.name??"Choose a teammate",run:()=>toggle("agent"),disabled:switching},
          {group:"Session",title:"/mcp",icon:<Plug/>,detail:"Manage connections",run:()=>navigate({name:"connections"})},
          ...(!active?[{group:"Session",title:"/megacook",icon:<Layers3/>,detail:swarm?"Disable Mega Cook for this turn":"Enable Mega Cook with Full access",run:()=>void toggleSwarm()}]:[]),
          ...(session?[{group:"Tasks",title:"/agent",icon:<Bot/>,detail:"Delegate to a nested session",insert:"/agent ",run:()=>{}}]:[]),
          ...(active?[{group:"Tasks",title:"/next",icon:<ListChecks/>,detail:"Queue a separate task",insert:"/next ",run:()=>{}}]:[]),
          ...starters.map(([Glyph,detail,text],i)=>({group:"Tasks",title:["/explore","/review","/plan"][i],icon:<Glyph/>,detail,insert:text+" ",run:()=>{}})),
          ...(session?[{group:"Tasks",title:"/report",icon:<FileText/>,detail:"Draft a final report request",insert:"Give me a final report",run:()=>{}}]:[]),
          {group:"Workspace",title:"/attach",icon:<Paperclip/>,detail:"Attach files and images",run:()=>picker.current?.click()},
          {group:"Workspace",title:"/files",icon:<Folder/>,detail:"Browse project files",run:project?onInspect:onPick},
          {group:"Workspace",title:"/changes",icon:<GitPullRequest/>,detail:"Inspect changes",run:shortcuts.changes},
          {group:"Workspace",title:"/browser",icon:<Globe/>,detail:"Open browser",run:shortcuts.browser},
          {group:"Workspace",title:"/terminal",icon:<Terminal/>,detail:"Open terminal",run:shortcuts.terminal},
          {group:"Workspace",title:"/tasks",icon:<ListChecks/>,detail:"Background tasks",run:shortcuts.tasks},
          {group:"Workspace",title:"/chat",icon:<MessageCircle/>,detail:"Open side chat",run:shortcuts.chat},
          {group:"History",title:"/search",icon:<Search/>,detail:"Search sessions",run:shortcuts.search},
          {group:"History",title:"/new",icon:<MessageSquarePlus/>,detail:"New session",run:shortcuts.new},
          {group:"History",title:"/import",icon:<History/>,detail:"Import session",run:shortcuts.import},
        ]}
        actions={[
          {title:"Attach files and images",icon:<Folder/>,run:()=>picker.current?.click()},
          {title:"Files and folders",icon:<Folder/>,detail:project?.name,run:project?onInspect:onPick},
          {title:"Teammates",icon:<Users/>,detail:"Choose a coding partner",run:()=>toggle("agent")},
          ...starters.map(([Symbol,title,text])=>({title,icon:<Symbol/>,insert:text+" ",run:()=>{}})),
          {title:"Manage connections",icon:<Plug/>,run:()=>navigate({name:"connections"})}
        ]}
        placeholder={session?.question?"Add context here, or answer above…":active?"Update this task or type /next for a separate task…":session?"Ask a follow-up or type / for commands…":"Describe a change or type / for commands…"}/>
        <div className="cx-send-actions">
        {session && active && <button data-code="stop" aria-label="Stop session" title="Stop this session" onClick={()=>void code.stop(session.id).catch(onError)}><Square fill="currentColor" size={13}/></button>}
        {(!active || draft.text.trim() || files.length>0) && <button data-code="submit" aria-label={active?"Steer":"Send"}
          title={active?"Send without stopping (Enter) · /next queues a separate task":"Send (Enter)"} disabled={(!draft.text.trim() && !files.length) || busy} onClick={()=>void submit()}>
          <ArrowUp size={19} strokeWidth={2.1}/></button>}
        </div>
      </div>
      {turn.roster && !active && <button className="cx-lineup" data-code="lineup" disabled={busy} onClick={()=>{toggle();setTeamOpen(true);}}>
        <ModelMark provider={provider}/>{turn.roster.map((r,i)=><ModelMark key={i} provider={providers.find(p=>p.id===r.providerId)}/>)}
        <b>{turn.roster.length+1} models</b><span>Edit team</span><Icon name="down" size={12}/></button>}
      <div className="cx-tools">
        <button title="Add context" aria-label="Add context" onClick={()=>{
          const input=prompt.current;
          if(!input||busy)return;
          input.focus();
          document.execCommand("insertText",false,/\S$/.test(input.value.slice(0,input.selectionStart))?" @":"@");
        }}><AtSign size={16}/></button>
        <button data-code="agent" title="Work with a teammate" aria-expanded={menu==="agent"} disabled={switching || busy} onClick={()=>toggle("agent")}>
          <Character c={workingWith} size={20} mood={active?"busy":"idle"}/><span className="cx-label">{who?.name??"Switchyard"}</span><Icon name="down" size={12}/></button>
        <button data-code="model" title={provider ? (provider.name+" "+model).trim() : "Choose a model"} aria-expanded={menu==="model"} disabled={switching || busy} onClick={()=>toggle("model")}>
          <ModelMark provider={provider}/><span className="cx-label">{!turn.roster && draft.routing && draft.routing!=="manual" ? draft.routing[0].toUpperCase()+draft.routing.slice(1) : model && provider ? nameOf(modelLabel(provider,model)) : provider ? "Provider" : "Choose model"}</span><Icon name="down" size={12}/></button>
        {levels.length>0 && <button data-code="thinking" title="Thinking level" aria-label={"Thinking level, "+effortName(effort)}
          aria-expanded={menu==="thinking"} disabled={switching || busy} onClick={()=>toggle("thinking")}>
          <Brain size={15}/>{effortName(effort)}<Icon name="down" size={12}/></button>}
        <button data-code="access" data-mode-access={external&&!editable?"pending":access} aria-expanded={menu==="access"} disabled={active || busy} onClick={()=>toggle("access")}>
          {full?<ShieldAlert size={15} strokeWidth={1.6}/>:<Icon name={editable?"pen":"eye"} size={15}/>}{full?"Full access":editable?"Allow edits":external?"Choose access":"Read only"}<Icon name="down" size={12}/></button>
        {!active && !turn.roster && <button data-code="team" aria-label="Build a coding team" title="Build a coding team with multiple models"
          disabled={busy||switching||!provider||!!unavailable||blocked} onClick={()=>{toggle();refreshModels(false);setTeamOpen(true);}}>
          <Users size={16}/><span className="cx-label">Team</span></button>}
        {!active && <button type="button" data-code="swarm" role="switch" aria-checked={swarm} aria-label="Mega Cook" aria-busy={pending==="approval"}
          disabled={busy||switching} title={swarm?"Turn off Mega Cook for this message":"Run up to 48 workers with Full access. Workers share your provider quota."}
          onClick={()=>void toggleSwarm()}>
          <SwarmMark/>Mega Cook<i aria-hidden="true"/></button>}
        {deep && <button data-code="deep-active" title="Turn off Deep build" aria-label="Turn off Deep build" onClick={toggleDeep}>
          <Layers3 size={14} strokeWidth={1.7}/>{tryForms?"Deep build + forms":"Deep build"}<Icon name="x" size={12}/></button>}
      </div>
    </div>
    <div className="cx-under">
      <button className="cx-context" title={project?.path} disabled={Boolean(session)} onClick={onPick}>
        <Icon name="folder" size={15}/><span className="ellipsis">{project?.name ?? "Choose folder"}</span>{!session && <Icon name="down" size={12}/>}
      </button>
      <ProjectMemory project={project} provider={provider}/>
      {full ? <span className="cx-warning">Commands run with your account’s permissions.</span> :
        external ? <span>Installed agents control their own permissions.</span> :
        session && session.providerId!==provider?.id ? <span>Switching providers starts a fresh context.</span> :
        !providers.length ? <button onClick={()=>navigate({name:"models"})}>Set up a model →</button> :
        editable ? <span>Edits apply directly to this folder.</span> : null}
    </div>
    {!session && <div className="cx-starters">
      {starters.map(([Glyph,title,text])=><button key={title} onClick={()=>{choose({text,access:"read_only"});}}><Glyph size={16} strokeWidth={1.55}/>{title}</button>)}
    </div>}
  </div>;
}


function AgentConnection({provider,refresh,choose}:{provider:Provider;refresh:()=>void;choose:()=>void}) {
  const setup=useModels();
  const [step,setStep]=useState<"checking"|"approval">();
  const [error,setError]=useState("");
  const {id,name}=provider;
  const needsLogin=provider.readiness==="needs sign-in";
  const browser=needsLogin && setup?.loginIds?.includes(id);
  async function check() {
    setError("");
    setStep(browser?"approval":"checking");
    try {
      const state=await models.probe(id,!!browser);
      if(state.sources.find(s=>s.id===id)?.readiness!=="session ready")
        setError(accessMessage(state.sources.find(s=>s.id===id))??name+" hasn’t confirmed the connection yet.");
    } catch(e) {setError((e as Error).message);}
    finally {refresh();setStep(undefined);}
  }
  return <div className="cx-connection" data-code="agent-connection">
    <ModelMark provider={provider}/>
    <span role="status">{error || (step==="approval"?"Approve "+name+" in your browser.":step?"Checking "+name+"…":
      accessMessage(provider)??(needsLogin?name+" needs sign-in.":name+" couldn’t connect."))}</span>
    {step==="approval" ? <>
      {(id==="qwen"||id==="grok"||id==="muse_code") && <button onClick={()=>void models.reopenLogin(id).catch(e=>setError(e.message))}>Reopen browser</button>}
      <button onClick={()=>void models.cancelLogin(id).catch(e=>setError(e.message))}>Cancel</button>
    </> : !step && <>
      <button onClick={choose}>Switch model</button>
      {((needsLogin && !browser)||provider.connectionIssue) && <button onClick={()=>navigate({name:"models"})}>Open Models</button>}
      <button onClick={()=>void check()}>{browser?"Sign in":provider.connectionIssue?"Recheck":"Retry connection"}</button>
    </>}
  </div>;
}

// Keep the staged roster separate from the one-turn approval and the session draft.
function TeamPicker({providers,lead:original,initial,inspect,close,apply}:{
  providers:Provider[];lead:TeamSeat;initial:TeamSeat[];inspect:Props["inspectModel"];
  close:()=>void;apply:(rows:TeamSeat[],lead:TeamSeat)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [lead,setLead]=useState(original);
  const [rows,setRows]=useState(initial);
  const [query,setQuery]=useState("");
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const find=(seat:TeamSeat)=>providers.find(p=>p.id===seat.providerId);
  const used=(id:string,m:string,except=-1)=>[...rows,lead].some((r,i)=>i!==except&&r.providerId===id&&r.model===m);
  const ready=(p:Provider)=>p.readiness!=="needs sign-in"&&p.readiness!=="unavailable";
  const valid=rows.length>0 && [...rows,lead].every((r,i)=>{
    const p=find(r);
    return p && ready(p) && teamModels(p).includes(r.model) && !used(p.id,r.model,i) &&
      (!r.reasoningEffort||p.efforts?.[r.model]?.includes(r.reasoningEffort));
  });
  const level=(s:string)=>s==="xhigh"?"Extra high":s[0].toUpperCase()+s.slice(1);
  const probe=(p:Provider,m:string)=>{
    if(p.kind==="agent"&&!p.efforts?.[m])inspect(p.id,m);
  };

  return <dialog ref={dialog} aria-labelledby="team-title" className="cx-team" onCancel={close}>
    <header><div><h2 id="team-title">Build a coding team</h2>
      <p>One prompt · {rows.length+1} of 8 models</p></div>
      <button aria-label="Close team" onClick={close}><Icon name="x" size={18}/></button></header>
    <div className="cx-team-body">
      {[lead,...rows].map((r,index)=>{
        const isLead=index===0,i=isLead?rows.length:index-1;
        const p=find(r);
        const levels=p?.efforts?.[r.model]??[];
        const update=(row:TeamSeat)=>isLead?setLead(row):setRows(rows.map((x,j)=>i===j?row:x));
        return <section key={r.providerId+"-"+index} className={isLead?"cx-team-lead":undefined}>
          <ModelMark provider={p} header/>
          <b>{p?.name??r.providerId}{isLead&&<small>Lead · plans &amp; reviews</small>}</b>
          {p&&<TeamModel provider={p} value={r.model} used={id=>used(p.id,id,i)} choose={id=>{
            if(r.model!==id){update({providerId:r.providerId,model:id});probe(p,id);}
          }}/>}
          <select aria-label={r.providerId+" thinking"} value={r.reasoningEffort??""} disabled={!levels.length&&!r.reasoningEffort}
            onChange={e=>update({...r,reasoningEffort:e.target.value||undefined})}>
            <option value="">Auto</option>{levels.map(l=><option key={l} value={l}>{level(l)}</option>)}
          </select>
          {isLead?<span className="cx-lead-space"/>:<button aria-label={"Remove "+r.providerId} onClick={()=>setRows(rows.filter((_,j)=>i!==j))}><Icon name="x" size={15}/></button>}
        </section>;
      })}
      {rows.length>0&&!valid&&<p role="alert">Check the selected models and thinking levels or remove unavailable providers.</p>}
      {rows.length<7&&<>
        <label><Search size={16}/><input placeholder="Find a provider or model…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="cx-team-list">{providerMatchesFirst(providers,query.trim().toLowerCase()).map(p=>{
          const q=query.trim().toLowerCase();
          const matches=teamModels(p).filter(m=>[p.name,m,modelLabel(p,m)].join(" ").toLowerCase().includes(q));
          if(!matches.length)return null;
          const m=matches.find(m=>!used(p.id,m));
          return <button key={p.id} data-add={p.id} disabled={!ready(p)||m===undefined} onClick={()=>{
            if(m===undefined)return;
            setRows([...rows,{providerId:p.id,model:m}]);probe(p,m);setQuery("");
          }}><ModelMark provider={p} header/><span>{p.name}</span><small>{!ready(p)?(accessLabel(p)??"Check account"):m===undefined?"Added":"+ Add"}</small></button>;
        })}<p className="cx-team-empty">No matching providers or models.</p></div>
      </>}
    </div>
    <footer><p>Workers use isolated checkouts. Project results and workload guide assignments. Extra models review the plan. Each provider receives task context and uses its own quota.</p>
      <div><button onClick={close}>Cancel</button><button data-code="team-enable" disabled={!valid} onClick={()=>apply(rows,lead)}>Enable Mega Cook</button></div></footer>
  </dialog>;
}
