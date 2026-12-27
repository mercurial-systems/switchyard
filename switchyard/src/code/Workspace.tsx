import {useMemo} from "react";
import {SessionOverview} from "./SessionOverview";
import {ImportSession} from "./ImportSession";
import {delegation} from "./delegate";
import { Activity, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../components";
import { useSnapshot } from "../lib/store";
import { useHarness } from "../lib/harness";
import { navigate } from "../lib/routes";
import { MOD } from "../os";
import { code, describe, freeModel, megaPreflight, running, type Detail, type Options, type Project, type State, type Thread } from "./api";
import { ModeSwitch } from "./ModeSwitch";
import { ProjectRail } from "./ProjectRail";
import { Composer, type Draft } from "./Composer";
import { Transcript } from "./Transcript";
import ToolPanel, { isTool, shortcut, type Target } from "./ToolPanel";
import "./workspace.css";
import {SwarmWatch,WatchButton} from "./SwarmWatch";

type Selection = { projectId?: string; id?: string };
type Shell = { visible:boolean; folded: boolean; fold: (folded:boolean)=>void; startup: ReactNode; banners: ReactNode };
const saved = () => {
  try { return JSON.parse(localStorage.getItem("switchyard.code.selection") ?? "{}") as Selection; }
  catch { return {}; }
};

export default function Workspace({visible, folded, fold, startup, banners}: Shell) {
  const s = useSnapshot();
  const engine = useHarness();
  const [watch,setWatch]=useState(false);
  const [importing,setImporting]=useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [data, setData] = useState<State>({providers:[],threads:[]});
  const [loaded, setLoaded] = useState(false);
  const [selection, select] = useState<Selection>({});
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [panel, setTarget] = useState<Target>();
  const [panelHidden,setPanelHidden] = useState(false);
  const sequence = useRef(0);
  const [revision, setRevision] = useState(0);
  const [mention, setMention] = useState<{path:string}>();
  const drafts = useRef(new Map<string,Draft>());
  const {id,projectId} = selection;
  const project = projects.find(p => p.id === projectId);
  const target:Target|undefined = panelHidden ? undefined : panel ?? (project ? {tab:"summary",seq:0} : undefined);
  const thread = data.threads.find(t => t.id === id);
  const selected = id && detail?.id === id && detail.projectId===projectId ? detail : undefined;
  // Resume is bound to the interrupted turn, independent of a new composer draft.
  const recoveryProvider = project && selected?.recovery
    ? data.providers.find(p=>p.id===selected.providerId && (p.kind==="agent")===selected.recovery?.external)
    : undefined;
  const [composer,setComposer] = useState(0);
  const draftKey = id ?? "new:" + (projectId ?? "");
  const report = useCallback((e:unknown) => { setError(describe(e)); }, []);
  const change = useCallback((next: Selection) => {
    setError(""); setMention(undefined); setSearching(false); setExpanded(false);
    select({projectId:next.projectId, id:next.id});
  }, []);
  const choose = (t: Thread) => change(t);
  const show = (tab:Target["tab"],path?:string) => {
    if (!project && tab!=="menu" && (tab!=="browser" || !!path)) { void pick(tab); return; }
    setPanelHidden(false);
    setTarget({tab,path,seq:++sequence.current});
  };
  const hide = () => {setPanelHidden(true);setExpanded(false);};
  const newSession = (p = project?.id ?? projects[0]?.id) => {
    if (p === projectId && !id) {
      document.querySelector<HTMLTextAreaElement>('[data-code="prompt"]')?.focus();
      return;
    }
    change({projectId:p});
  };

  const [checking,setChecking]=useState<string[]>([]);
  const generation=useRef(0);
  const lastDiscovery=useRef({at:0,installed:false});
  const discover=useCallback((providers:State["providers"],force=false,installed=force)=>{
    lastDiscovery.current={at:Date.now(),installed};
    const seq=++generation.current;
    const ids=providers.filter(p=>p.id==="deepseek" || (p.kind!=="key" && (installed || !p.managed))).map(p=>p.id);
    setChecking(ids);
    // Each check starts the agent, so only a few run together.
    const queue=[...ids];
    const next=()=>{
      const id=queue.shift();
      if(!id || seq!==generation.current) return;
      code.catalogue(id,force).then(state=>{
        const updated=state.providers.find(p=>p.id===id);
        if (seq===generation.current && updated) setData(old=>({...old,providers:old.providers.map(p=>p.id===id?updated:p)}));
      }).catch(e=>{ if(seq===generation.current) report(e); })
        .finally(()=>{ if(seq===generation.current) setChecking(old=>old.filter(key=>key!==id)); next(); });
    };
    for(let i=0;i<4;i++) next();
  },[report]);
  const inspectModel=useCallback((id:string,model:string)=>{
    code.inspect(id,model).then(state=>{
      const updated=state.providers.find(p=>p.id===id);
      if(updated) setData(old=>({...old,providers:old.providers.map(p=>p.id===id?updated:p)}));
    }).catch(()=>{/* The agent keeps its default level. */});
  },[]);
  async function retry(t:Detail,model=t.model,revision?:string) {
    // Attachments aren't stored with a session, so only a plain message can be repeated.
    const last=t.events.at(-1);
    const preflight=megaPreflight(last);
    const text=revision??(t.swarm || preflight ? "Retry" : t.events.findLast(e=>e.type==="user" && !e.inTurn)?.text);
    if(!text)throw Error("Re-enter the original request to retry.");
    await code.send({id:t.id,projectId:t.projectId,providerId:t.providerId,model,agentId:t.agentId,
      access:preflight?"full_access":t.access,roster:preflight?t.swarm?.roster:undefined,
      routing:t.routing,reasoningEffort:t.reasoningEffort,reviewWebsites:t.reviewWebsites,swarm:preflight||!!t.swarm,prompt:text});
  }
  // Read the registry at entry and whenever the shared model engine changes.
  // Streaming notifications refresh just their own session, never the file tree.
  useEffect(() => {
    let alive = true;
    Promise.all([code.projects(), code.state()]).then(([folders,state])=>{
      if (!alive) return;
      setProjects(folders); setData(state); discover(state.providers);
      if (!loaded) {
        const prev = saved();
        const folder = folders.find(p=>p.id === prev?.projectId) ?? folders[0];
        const prior = state.threads.find(t=>t.id === prev?.id && t.projectId === folder?.id);
        select({projectId:folder?.id, id:prior?.id});
        setLoaded(true);
      }
    }).catch(e=>{ if (alive) report(e); });
    return () => { alive=false; generation.current++; };
  },[engine?.since, report, discover]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem("switchyard.code.selection",JSON.stringify(selection)); } catch { /* optional */ }
  },[selection,loaded]);

  useEffect(() => {
    let alive = true;
    // Stream bursts can arrive faster than the main process can serialize a
    // long transcript. Keep one in flight and always fetch the final state.
    const pending=new Set<string>(), dirty=new Set<string>();
    function sync(key:string) {
      if(pending.has(key)){ dirty.add(key); return; }
      pending.add(key);
      const request = key === id ? code.thread(key).then(detail=>{
        if (alive) setDetail(current=>current?.id===key && current.projectId===detail.projectId &&
          (current.earlier??0)>(detail.earlier??0) ? current : detail);
        const {events,earlier,question,recovery,login,swarm,report:turnReport,...summary} = detail;
        return summary;
      }) : code.threadSummary(key);
      request.then(row=>{
        if (!alive) return;
        setData(prev=>{
          const old = prev.threads.find(t=>t.id===key);
          if (old && old.state===row.state && old.queuedForEdits===row.queuedForEdits && old.title===row.title && old.pinned===row.pinned && running(row)) return prev;
          return {...prev, threads:[row,...prev.threads.filter(t=>t.id!==key)].sort((a,b)=>b.updatedAt-a.updatedAt)};
        });
        if (row.projectId===projectId && !running(row)) setRevision(r=>r+1);
      }).catch(e=>{ if (alive && key===id) report(e); }).finally(()=>{
        pending.delete(key);
        if(alive && dirty.delete(key)) sync(key);
      });
    }
    const unsubscribe = code.listen(n => sync(n.id));
    if (id) sync(id);
    return () => { alive=false; unsubscribe?.(); };
  },[id,projectId,report]);

  const lastProject = useRef(projectId);
  useEffect(() => {
    if (projectId === lastProject.current) return;
    lastProject.current = projectId;
    setTarget(t=> t && projectId ? {tab:t.tab,seq:t.seq+1} : undefined);
    setRevision(v=>v+1);
  },[projectId]);

  async function pick(tool?:Target["tab"]) {
    if (picking) return;
    setPicking(true); setError("");
    try {
      const folder = await code.pick();
      if (folder) {
        setProjects(await code.projects());
        const draft = drafts.current.get("new:");
        if (!projectId && draft) {
          drafts.current.set("new:"+folder.id,draft);
          drafts.current.delete("new:");
        }
        change({projectId:folder.id});
        if (tool) {setPanelHidden(false);setTarget({tab:tool,seq:++sequence.current});}
      }
    } catch(e){ report(e); } finally { setPicking(false); }
  }

  async function child(t:Thread,prompt:string,access:Options["access"],appRefs?:Options["appRefs"],attachments?:Options["attachments"]) {
    const result=await code.send({routing:t.routing,parentId:t.id,projectId:t.projectId,providerId:t.providerId,model:t.model,
      access,prompt,appRefs,attachments,reasoningEffort:t.reasoningEffort,reviewWebsites:false});
    change({projectId:t.projectId,id:result.id});
  }
  async function send(text:string,options:Options) {
    setError("");
    if (!projectId || !project) throw Error("Open a project folder to begin.");
    const goal=delegation(text);
    if(selected && goal && !options.swarm) {
      const inspect=/^(?:review|investigate|research|explain|analyze|analyse|inspect|check|audit|trace|summarize|compare|find)\b/i.test(goal)
        && !/\b(?:edit|implement|change|build|fix|update|write)\b/i.test(goal);
      const external=data.providers.some(p=>p.id===selected.providerId && p.kind==="agent");
      const access=running(selected) ? selected.access==="read_only" || (inspect && !external) ? "read_only" : "workspace_write" : options.access;
      await child(selected,goal,access,options.appRefs,options.attachments);
      drafts.current.delete(draftKey);
      return;
    }
    if (id && running(selected)) {
      if (!options.attachments?.length && /^(?:please )?(?:stop|cancel|abort)(?: (?:the |this |current )?(?:task|run|session|swarm|work))?[.!]*$/i.test(text.trim())) await code.stop(id);
      else if(await code.steer(id,text,options.appRefs,options.attachments)==="finished") {
        // The turn ended while the renderer was preparing the files.
        await code.send({...options,id,projectId,prompt:text});
      }
      return;
    }
    const result = await code.send({...options,id,projectId,prompt:text});
    if (!id) {
      drafts.current.delete(draftKey);
      setMention(undefined);
      select(prev => prev.projectId===projectId && !prev.id ? {projectId,id:result.id} : prev);
    }
  }
  async function deleteClosed(ids:string[]) {
    const removed=new Set(await code.deleteClosed(ids));
    for(const key of removed) {
      drafts.current.delete(key);
      try {localStorage.removeItem("sy.timeline."+key);} catch { /* optional */ }
    }
    setData(prev=>({...prev,threads:prev.threads.filter(t=>!removed.has(t.id))}));
    if(id && removed.has(id)) change({projectId:projects[0]?.id});
    if(removed.size!==ids.length) throw Error("Some sessions could not be deleted. Close this dialog and check the remaining list.");
  }
  async function remove(what:"project"|"session",key:string) {
    if (what==="session") {
      await code.remove(key);
      try {localStorage.removeItem("sy.timeline."+key);} catch { /* optional */ }
      drafts.current.delete(key);
      setData(prev=>({...prev,threads:prev.threads.filter(t=>t.id!==key)}));
      if (id===key) change({projectId});
    } else {
      await code.forget(key);
      const folders = await code.projects();
      setProjects(folders);
      if (projectId===key) change({projectId:folders[0]?.id});
    }
  }
  async function rename(key:string,title:string) {
    await code.rename(key,title);
    setData(await code.state());
  }
  function search() { fold(false); setSearching(true); }
  useEffect(()=>{
    if (!visible) return;
    const onTool=(e:Event)=>{
      const tool=(e as CustomEvent).detail;
      if (isTool(tool) && !document.querySelector("dialog:modal")) show(tool);
    };
    const onKey=(e:KeyboardEvent)=>{
      if (document.querySelector("dialog:modal")) return;
      const tool=shortcut(e);
      if (tool) { e.preventDefault(); show(tool); return; }
      if (!(e.ctrlKey||e.metaKey) || e.altKey || e.shiftKey || e.defaultPrevented) return;
      switch(e.key.toLowerCase()) {
        case "n": newSession(); break;
        case "k": search(); break;
        case "o": void pick(); break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown",onKey);
    window.addEventListener("code:tool",onTool);
    return ()=>{ window.removeEventListener("keydown",onKey); window.removeEventListener("code:tool",onTool); };
  });
  const working = data.threads.filter(running);
  const agents = useMemo(()=>s.roster.agents.filter(a=>a.id!==s.roster.ceo?.id && !["system","founder"].includes(a.id)),[s.roster]);
  const title = thread?.title ?? selected?.title ?? "New session";
  // Suspend the chat UI offscreen, but keep the user’s PTY and loaded web
  // page alive when switching to the company and back.
  const mode = visible ? "visible" : "hidden";
  return <>
    <Activity mode={mode}>
    <aside className="side code-side" aria-hidden={folded}>
      <div className="side-top"><button className="icon ghost" onClick={()=>fold(true)} title={`Hide the sidebar (${MOD}B)`}><Icon name="sidebar" size={15}/></button></div>
      <ModeSwitch coding />
      {startup}
      <ProjectRail show={show} projects={projects} threads={data.threads} selection={selection}
        onPick={()=>void pick()} onSession={choose} onChild={child} onError={report} onNew={newSession} onRename={rename} onRemove={remove} onDeleteClosed={deleteClosed}
        searching={searching} search={setSearching} picking={picking} />
      <div className="code-foot beui"><button title="Shared connections" aria-label="Connections" onClick={()=>navigate({name:"connections"})}><Icon name="plug" size={16}/></button><button onClick={()=>navigate({name:"models"})} title="Manage providers in Switchyard">
        <Icon name="chip" size={16}/>Models</button><span title={engine?.error || "Switchyard runtime"}><i className={"code-state "+engine?.state}/>{engine?.state==="ready" ? "Engine ready" : engine?.state ?? "Starting"}</span></div>
    </aside>
    </Activity>
    <div className="main code-main" style={visible?undefined:{display:"none"}}>
      <header className="bar code-bar">
        {folded && <><button className="icon ghost" title={`Show the sidebar (${MOD}B)`} onClick={()=>fold(false)}><Icon name="sidebar" size={16}/></button>
          <ModeSwitch coding compact /></>}
        <div className="bar-here">
          <button className="code-project" title={project?.path ?? "Open a local folder"} onClick={()=>void pick()}>
            <Icon name={project?"folder":"code"} size={16}/><span className="ellipsis">{project?.name ?? "Code"}</span>
          </button><i>/</i><b className="ellipsis">{title}</b>
        </div>
        <div className="code-actions beui">
          <WatchButton on={watch} toggle={()=>setWatch(v=>!v)}/>
          <button data-code="import" aria-label="Import Session" title="Import Session" onClick={()=>{setImporting(true);}}>
            <Icon name="download" size={16}/><span>Import Session</span>
          </button>
          {working.length>0 && <button onClick={()=>choose(working.find(t=>t.state==="waiting")??working[0])}>
            <i className={"code-state "+(working.some(t=>t.state==="waiting")?"waiting":"running")}/>{working.length} active</button>}
          <button data-code="new" aria-label="New session" title={`New session (${MOD}N)`} onClick={()=>newSession()}><Icon name="plus" size={17}/></button>
          <button data-code="toggle-inspector" title={target ? "Hide side panel" : "Open side panel"}
            aria-label="Toggle side panel" aria-pressed={Boolean(target)} onClick={()=>target?hide():project || panel?.tab==="browser"?setPanelHidden(false):show("menu")}><Icon name="panel" size={17}/></button>
        </div>
      </header>
      {importing && visible && <ImportSession providers={data.providers}
        close={()=>setImporting(false)} folders={setProjects}
        open={t=>{setImporting(false);choose(t);}}/>}
      {banners}
      <main className="stage full code-work beui">
        <Activity mode={mode}>
        <section className={"code-canvas"+(id?"":" empty-session")} aria-label="Coding session">
          {watch && selected && <SwarmWatch key={"watch:"+selected.id} project={project?.name??"Project"} detail={selected}/>}
          {error && <div role="alert" className="code-error">{error}<button aria-label="Dismiss" onClick={()=>setError("")}><Icon name="x"/></button></div>}
          {id && selected && <Transcript providerName={data.providers.find(p=>p.id===selected.providerId)?.name} freeModel={freeModel(data.providers.find(p=>p.id===selected.providerId))} onRetry={async (model,revision)=>{
            await retry(selected,model,revision);
            // The composer keeps its own draft. Follow the model that was just chosen.
            if(model) {
              const {providerId,agentId,access,reviewWebsites,reasoningEffort}=selected;
              drafts.current.set(selected.id,{text:"",agentId,access,reviewWebsites,reasoningEffort,...drafts.current.get(selected.id),
                providerId,model,routing:"manual"});
              setComposer(n=>n+1);
            }
          }} onSignedIn={()=>inspectModel(selected.providerId,selected.model)} onRetarget={async()=>{
            try {
              const moved=await code.retarget(selected.id,selected.projectId);
              if(moved) {
                setProjects(await code.projects());
                change(moved);
              }
            } catch(e){ report(e); }
          }} detail={selected} agents={agents} recoveryProvider={recoveryProvider} onOpen={path=>show("files",path)}
            onReview={()=>show("changes")} onBrowse={path=>show("browser",path)} onError={report} />}
          {id && !selected && <div className="code-loading">Opening session…</div>}
          {(!id || selected) && (!id || project) && <Composer threads={data.threads} key={draftKey+":"+composer} draftKey={draftKey} drafts={drafts.current} providers={data.providers}
            checking={checking} inspectModel={inspectModel} refreshModels={force=>{if(force || !lastDiscovery.current.installed || Date.now()-lastDiscovery.current.at>15000) discover(data.providers,force,true);}}
            project={project} agents={agents} session={selected} onPick={()=>void pick()}
            shortcuts={{new:()=>newSession(),search,import:()=>{setImporting(true);},
              changes:()=>show("changes"),browser:()=>show("browser"),terminal:()=>show("terminal"),
              tasks:()=>show("tasks"),chat:()=>show("chat")}}
            onInspect={()=>show("files")} onSend={send} onError={report} mention={mention} />}
          {id && !project && <div className="code-loading">This folder is closed. Open it again to start a new session.</div>}
        </section>
        </Activity>
        <ToolPanel summary={project&&<SessionOverview key={id} project={project} detail={selected} state={data} show={show} choose={choose}/>} key={project?.id ?? "none"} projectId={project?.id} mainId={id} target={visible&&!importing?target:undefined} state={data}
          revision={revision} expanded={expanded} onExpand={()=>setExpanded(v=>!v)} onHide={hide} show={show}
          onAttach={path=>{setMention({path});setExpanded(false);}} onSession={choose}/>
      </main>
    </div>
  </>;
}
