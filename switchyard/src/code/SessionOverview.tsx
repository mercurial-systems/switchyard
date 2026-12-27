import {Insights} from "./Insights";
import yard from "../assets/art/yard-b.webp";
import {useEffect,useMemo,useRef,useState} from "react";
import {Blocks, BookOpen, Bot, Columns2, FileText, Files, GitBranch, GitPullRequest, Globe, ListChecks, MessageCircle, MoreHorizontal, PanelRight, SlidersHorizontal, Terminal} from "lucide-react";
import {navigate} from "../lib/routes";
import {connections} from "../lib/connections";
import {code,describe,type Project,type Detail,type State,type Thread} from "./api";
import type {Target} from "./ToolPanel";
import {ProjectMemory} from "./ProjectMemory";

type Show=(tab:Target["tab"],path?:string)=>void;
const storage="switchyard.code.shortcuts";
export function Shortcuts({show}:{show:Show}){
  const [open,setOpen]=useState(false);
  const [edit,setEdit]=useState(false);
  const [pins,setPins]=useState<string[]>(()=>{
    try{const ids=JSON.parse(localStorage.getItem(storage)??"null");if(Array.isArray(ids))return ids;}catch{}
    return ["Summary","Plugins"];
  });
  const items=[
    ["Summary",PanelRight,()=>show("summary")],
    ["Code review",GitPullRequest,()=>show("changes")],
    ["Plugins",Blocks,()=>navigate({name:"connections"})],
    ["Library",BookOpen,()=>navigate({name:"library"})],
    ["Agents",Bot,()=>navigate({name:"agents"})],
    ["Background tasks",ListChecks,()=>show("tasks")],
    ["Side chat",MessageCircle,()=>show("chat")],
    ["Files",Files,()=>show("files")],
    ["Browser",Globe,()=>show("browser")],
    ["Terminal",Terminal,()=>show("terminal")],
  ] as const;
  const buttons=(primary:boolean)=>items.map(([label,Glyph,run])=>{
    const pinned=pins.includes(label);
    if((primary||!edit)&&pinned!==primary)return null;
    if(edit&&!primary)return <label key={label}><Glyph size={16}/>{label}<input type="checkbox" checked={pinned} onChange={()=>{
      const next=pinned?pins.filter(v=>v!==label):[...pins,label];
      setPins(next);
      try{localStorage.setItem(storage,JSON.stringify(next));}catch{}
    }}/></label>;
    return <button key={label} onClick={()=>{setOpen(false);run();}}><Glyph size={16}/>{label}</button>;
  });
  return <>{buttons(true)}
    <div className="cx-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){setOpen(false);setEdit(false);}}}
      onKeyDown={e=>{if(e.key==="Escape"){setOpen(false);setEdit(false);e.currentTarget.querySelector("button")?.focus();}}}>
      <button aria-expanded={open} onClick={()=>{setOpen(!open);setEdit(false);}}><MoreHorizontal size={16}/>More</button>
      {open&&<div>{buttons(false)}<button onClick={()=>setEdit(!edit)}><SlidersHorizontal size={16}/>{edit?"Done":"Customize sidebar"}</button></div>}
    </div>
  </>;
}

export function SessionOverview({project,detail,state,show,choose}:{project:Project;detail?:Detail;state:State;show:Show;choose:(t:Thread)=>void}){
  const [editing,setEditing]=useState(false);
  const [branch,setBranch]=useState("Checking folder…");
  const [count,setCount]=useState<number>();
  const [more,setMore]=useState(false);
  const [all,setAll]=useState(false);
  useEffect(()=>{
    let live=true;
    code.changes(project.id).then(r=>{if(live)setBranch(r.git?r.branch||"Detached HEAD":"Local folder");},
      ()=>{if(live)setBranch("Branch unavailable");});
    connections.state().then(s=>{if(live)setCount(s.items.filter(i=>i.enabled&&i.status==="ok").length);},()=>{});
    return ()=>{live=false;};
  },[project.id]);
  const files=detail?.report?.files??[];
  const sources=useMemo(()=>[...new Set(detail?.events.flatMap(e=>e.type==="user"?e.text.split("\n📎 ").slice(1).map(s=>s.split("\n")[0]):[])??[])],[detail?.events]);
  const children=state.threads.filter(t=>t.projectId===project.id&&!t.archived&&t.parentId&&t.parentId===detail?.id);
  const workers=detail?.swarm?.nodes??[];
  return <section className="cx-overview" aria-label="Session summary">
    <h3>Environment</h3>
    <button title={project.path} onClick={()=>show("files")}><Columns2 size={16}/><span>{project.name}</span><small>Local</small></button>
    <button onClick={()=>show("changes")}><GitBranch size={16}/><span>{branch}</span></button>
    <button onClick={()=>setEditing(true)}><FileText size={16}/>Instructions</button>
    {editing&&<Instructions project={project} close={()=>setEditing(false)}/>}
    <Insights key={project.id} project={project}/>
    <ProjectMemory project={project} provider={state.providers.find(p=>p.id===detail?.providerId)}/>
    <button onClick={()=>navigate({name:"connections"})}><Blocks size={16}/>Connectors<small>{count!==undefined&&count+" active"}</small></button>
    <h3>Conversations</h3>
    <button onClick={()=>show("chat")}><MessageCircle size={16}/>Side chat</button>
    {children.map(t=><button key={t.id} onClick={()=>choose(t)}><span>{t.title}</span><small>{t.state}</small></button>)}
    <button onClick={()=>show("tasks")}><ListChecks size={16}/>Background tasks</button>
    {!!workers.length&&<><h3>Mega Cook · {detail?.swarm?.phase}</h3>{workers.map((n,i)=><div key={i} title={n.title}><Bot size={16}/><span>{n.displayName||n.title}</span><small>{n.status}</small></div>)}</>}
    <h3>Sources</h3>
    {sources.slice(0,all?undefined:4).map(name=><div key={name} title={name}><FileText size={16}/><span>{name}</span></div>)}
    {sources.length>4&&<button onClick={()=>setAll(!all)}>{all?"Show less":"View all sources"}</button>}
    <button onClick={()=>show("files")}><Files size={16}/>Browse project files</button>
    <h3>Outputs · {files.length}</h3>
    {files.slice(0,more?undefined:5).map(path=><button key={path} title={path} onClick={()=>show("files",path)}><FileText size={16}/><span>{path}</span></button>)}
    {files.length>5&&<button onClick={()=>setMore(!more)}>{more?"Show less":"View all outputs"}</button>}
    <button onClick={()=>show("changes")}><GitPullRequest size={16}/>Review changes</button>
    <img className="cx-overview-yard" src={yard} alt="" draggable={false} decoding="async"/>
  </section>;
}

function Instructions({project,close}:{project:Project;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [saved,setSaved]=useState<Awaited<ReturnType<typeof code.instructions>>>();
  const [text,setText]=useState("");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [discard,setDiscard]=useState(false);
  useEffect(()=>{
    let live=true;
    const dialog=ref.current!;
    dialog.showModal();
    code.instructions(project.id).then(data=>{if(live){setSaved(data);setText(data.text);}},
      e=>{if(live)setError(describe(e));});
    return ()=>{live=false;dialog.close();};
  },[project.id]);
  const dirty=!!saved&&saved.text!==text;
  function cancel(){if(!saving){if(dirty)setDiscard(true);else close();}}
  async function save(){
    if(!saved||!dirty||saving)return;
    setSaving(true);
    try{await code.saveInstructions(project.id,saved.revision,text);close();}
    catch(e){setError(describe(e));setSaving(false);}
  }
  return <dialog className="cx-instructions" ref={ref} aria-label="Project instructions" onCancel={e=>{e.preventDefault();cancel();}}>
    <h2>Instructions for {project.name}</h2>
    <p>AGENTS.md · Shared with coding tools that read this project file.</p>
    <textarea disabled={!saved||saving} value={text} aria-label="AGENTS.md" spellCheck={false} placeholder="Describe how to build, test and work in this project…" onChange={e=>{setText(e.target.value);setDiscard(false);}}/>
    {error&&<p role="alert">{error}</p>}
    <footer>{discard?<><button onClick={()=>setDiscard(false)}>Keep editing</button><button onClick={close}>Discard changes</button></>:<>
      <button disabled={saving} onClick={cancel}>Cancel</button><button disabled={saving||!dirty} onClick={()=>void save()}>Save</button>
    </>}</footer>
  </dialog>;
}
