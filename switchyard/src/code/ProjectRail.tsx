import {Shortcuts} from "./SessionOverview";
import { useState, useRef, useEffect } from "react";
import { MoreHorizontal } from "lucide-react";
import { Icon } from "../components";
import { MOD } from "../os";
import { code, describe, running, type Project, type Thread } from "./api";

type Props = {
  show: Parameters<typeof Shortcuts>[0]["show"];
  projects: Project[]; threads: Thread[]; selection: {projectId?:string;id?:string};
  onPick: ()=>void; onNew: (project?:string)=>void; onSession: (t:Thread)=>void;
  onChild:(t:Thread,prompt:string,access:Thread["access"])=>Promise<void>; onError:(e:unknown)=>void;
  onDeleteClosed:(ids:string[])=>Promise<void>;
  onRemove: (what:"project"|"session",key:string)=>Promise<void>;
  onRename: (id:string,title:string)=>Promise<void>;
  searching: boolean; search:(value:boolean)=>void; picking:boolean;
};
type Edit = {kind:"closed"; ids:string[]; archived:number} | { kind:"child"|"rename"|"session"|"project"; id:string; label:string };
function age(ts:number) {
  const minutes = Math.max(0, Math.floor((Date.now()-ts)/60000));
  if (!minutes) return "Now";
  if (minutes<60) return minutes+"m";
  if (minutes<1440) return Math.floor(minutes/60)+"h";
  return Math.floor(minutes/1440)+"d";
}

export function ProjectRail({show,projects,threads,selection,onPick,onNew,onSession,onRename,onRemove,onDeleteClosed,onChild,onError,search,searching,picking}:Props) {
  const [filter,setFilter] = useState("");
  const [folded,setFolded] = useState(new Set<string>());
  const [archived,setArchived]=useState(false);
  const [collapsed,setCollapsed]=useState(new Set<string>());
  const parent=threads.find(t=>t.id===selection.id)?.parentId;
  useEffect(()=>{
    if(!parent) return;
    setCollapsed(old=>{
      if(!old.has(parent)) return old;
      const next=new Set(old);
      next.delete(parent);
      return next;
    });
  },[selection.id,parent]);
  const [menu,setMenu] = useState("");
  const [edit,setEdit] = useState<Edit>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(searching) input.current?.select();
    else setFilter("");
  },[searching]);
  useEffect(()=>{
    if (edit) { setError(""); dialog.current?.showModal(); }
    else dialog.current?.close();
  },[edit]);
  useEffect(()=>{
    if (!menu) return;
    const dismiss=(e:Event)=>{ if(!(e.target as HTMLElement)?.closest?.(".cx-thread-menu")) setMenu(""); };
    const cancel=(e:KeyboardEvent)=>{if(e.key==="Escape") setMenu("");};
    document.addEventListener("pointerdown",dismiss);
    document.addEventListener("keydown",cancel);
    return ()=>{document.removeEventListener("pointerdown",dismiss);document.removeEventListener("keydown",cancel);};
  },[menu]);
  function tree(items:Thread[]) {
    const ids=new Set(items.map(t=>t.id));
    const list:{t:Thread;depth:number;children:boolean}[]=[];
    const byParent=new Map<string,Thread[]>();
    for(const item of items.slice().sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned))){
      const key=item.parentId && ids.has(item.parentId)?item.parentId:"";
      if(!byParent.has(key)) byParent.set(key,[]);
      byParent.get(key)!.push(item);
    }
    function visit(key:string,depth:number){
      for(const t of byParent.get(key)??[]){
        const children=byParent.has(t.id);
        list.push({t,depth,children});
        if(children && (q || !collapsed.has(t.id))) visit(t.id,depth+1);
      }
    }
    visit("",0);
    return list;
  }
  const q=filter.trim().toLowerCase();
  const closed = threads.filter(t=>!projects.some(p=>p.id===t.projectId));
  const removable=closed.filter(t=>!running(t) && !t.queuedForEdits);
  const folders = closed.length ? [...projects,{id:"",name:"Closed projects",path:"Saved sessions without folder access"}] : projects;
  const groups = folders.map(folder=>({
    folder, items:(folder.id ? threads.filter(t=>t.projectId===folder.id) : closed)
      .filter(t=>!!t.archived===archived).filter(t=>!q || (folder.name+" "+t.title).toLowerCase().includes(q)),
  })).filter(({folder,items})=>!q || items.length || folder.name.toLowerCase().includes(q));
  const showAll = (key:string) => setFolded(old=>{ const n=new Set(old); if(n.has(key)) n.delete(key); else n.add(key); return n; });

  return <section className="cx-rail beui">
    <div className="cx-shortcuts">
      <button data-code="new-session" onClick={()=>onNew()}><Icon name="plus" size={16}/>New session<kbd>{MOD}N</kbd></button>
      <button data-code="open-folder" disabled={picking} onClick={onPick}><Icon name="folder" size={16}/>Open folder<kbd>{MOD}O</kbd></button>
      {searching ? <div className="cx-filter"><Icon name="search" size={15}/>
        <input aria-label="Search sessions" ref={input} value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Find a session…"
          onKeyDown={e=>{ if(e.key==="Escape") search(false); if(e.key==="Enter" && groups[0]?.items[0])onSession(groups[0].items[0]); }}/>
        <button aria-label="Close search" onClick={()=>search(false)}><Icon name="x" size={14}/></button>
      </div> : <button onClick={()=>search(true)}><Icon name="search" size={16}/>Search<kbd>{MOD}K</kbd></button>}
      <Shortcuts show={show}/>
    </div>
    <nav aria-label="Coding projects" className="cx-folders">
      <div className="cx-kicker">{archived?"Archived":"Projects"}
        {(archived || threads.some(t=>t.archived)) && <button style={{float:"right"}} onClick={()=>setArchived(!archived)}>{archived?"Back":"Archived"}</button>}</div>
      {!groups.length && <p className="cx-rail-empty">{q ? "No matching sessions" : "Open a folder to keep its sessions here."}</p>}
      {groups.map(({folder,items})=>{
        const {id,name}=folder;
        const shut=folded.has(id)&&!q;
        return <div className="cx-folder" key={id}>
          <div className="cx-folder-name">
            <button aria-expanded={!shut} title={folder.path} onClick={()=>showAll(id)}>
              <Icon name={shut?"chevron":"down"} size={12}/><span className="ellipsis">{name}</span>
            </button>
            {id && <><button aria-label={"Close folder "+name} title="Close folder" onClick={()=>setEdit({kind:"project",id,label:name})}><Icon name="x" size={14}/></button>
              <button title={"New session in "+name} aria-label={"New session in "+name} onClick={()=>{ if(shut)showAll(id);onNew(id); }}><Icon name="plus" size={15}/></button></>}
          </div>
          {!id && <div className="cx-thread-menu cx-closed-menu">
            <button aria-label="Closed projects options" aria-expanded={menu==="closed"} onClick={()=>setMenu(menu==="closed"?"":"closed")}><MoreHorizontal size={17}/></button>
            {menu==="closed" && <div className="cx-flyout" role="group" aria-label="Closed project actions">
              <button disabled={!!q} onClick={()=>{setMenu("");showAll(id);}}>{shut?"Expand":"Collapse"}</button>
              <button disabled={!removable.length} onClick={()=>{setMenu("");setEdit({kind:"closed",ids:removable.map(t=>t.id),archived:removable.filter(t=>t.archived).length});}}>Delete All</button>
            </div>}
          </div>}
          {!shut && <>
            {id && selection.projectId===id && !selection.id && <div className="cx-thread current"><Icon name="pen" size={14}/>New session</div>}
            {!items.length && id && selection.projectId!==id && <button className="cx-first" onClick={()=>onNew(id)}>Start a session</button>}
            {tree(items).map(({t,depth,children})=><div key={t.id} style={{marginLeft:Math.min(depth,4)*12}} className={"cx-thread"+(t.id===selection.id?" current":"")}>
              {children && <button className="cx-fold" aria-label="Nested sessions" aria-expanded={!collapsed.has(t.id)} onClick={()=>setCollapsed(old=>{
                const set=new Set(old); if(set.has(t.id))set.delete(t.id);else set.add(t.id);return set;
              })}><Icon name={collapsed.has(t.id)?"chevron":"down"} size={11}/></button>}
              <button title={t.title} aria-current={t.id===selection.id?"page":undefined} data-session={t.id} onClick={()=>onSession(t)}>
                <i className={"code-state "+t.state} title={t.state}/><span className="ellipsis">{t.pinned?"★ ":""}{depth?"↳ ":""}{t.title}</span>
                <span className="cx-age">{t.queuedForEdits?"Queued":t.state==="waiting"?"Reply":running(t)?"Live":age(t.updatedAt)}</span>
              </button>
              <div className="cx-thread-menu">
                <button title="Session options" aria-expanded={menu===t.id} aria-label="Session options" onClick={()=>setMenu(menu===t.id?"":t.id)}><MoreHorizontal size={16}/></button>
                {menu===t.id && <div className="cx-flyout" role="group" aria-label="Session actions">
                  <button onClick={()=>{setMenu("");onSession(t);}}>Open session</button>
                  {id && !archived && <button onClick={()=>{setMenu("");setEdit({kind:"child",id:t.id,label:t.title});}}>Launch child agent…</button>}
                  {t.parentId && threads.some(p=>p.id===t.parentId) && <button onClick={()=>{setMenu("");onSession(threads.find(p=>p.id===t.parentId)!);}}>Open parent</button>}
                  <button onClick={()=>{setMenu("");void code.organize(t.id,"pinned",!t.pinned).catch(onError);}}>{t.pinned?"Unpin":"Pin to top"}</button>
                  <button onClick={()=>{setMenu("");void navigator.clipboard.writeText(t.title).catch(onError);}}>Copy title</button>
                  {running(t)?<button onClick={()=>{setMenu("");void code.stop(t.id).catch(onError);}}>Stop session</button>:
                    <button onClick={()=>{setMenu("");void code.organize(t.id,"archived",!archived).catch(onError);}}>{archived?"Restore":"Archive"}</button>}
                  <button onClick={()=>{setMenu("");setEdit({kind:"rename",id:t.id,label:t.title});}}>Rename</button>
                  <button disabled={running(t)} onClick={()=>{setMenu("");setEdit({kind:"session",id:t.id,label:t.title});}}>Delete session</button>
                </div>}
              </div>
            </div>)}
          </>}
        </div>;
      })}
    </nav>
    <dialog ref={dialog} onCancel={e=>{if(busy)e.preventDefault();else setEdit(undefined);}} aria-label="Project and session options">
      {edit && <form onSubmit={async e=>{
        e.preventDefault();
        try {
          setBusy(true);
          if(edit.kind==="closed") await onDeleteClosed(edit.ids);
          else if(edit.kind==="child") {
            const data=new FormData(e.currentTarget);
            await onChild(threads.find(t=>t.id===edit.id)!,String(data.get("goal")).trim(),data.get("write")?"workspace_write":"read_only");
            setCollapsed(new Set());
          } else if (edit.kind==="rename") await onRename(edit.id,String(new FormData(e.currentTarget).get("title")).trim());
          else await onRemove(edit.kind,edit.id);
          setEdit(undefined);
        } catch(e){setError(describe(e));}finally{setBusy(false);}
      }}>
        <h2>{edit.kind==="closed"?"Delete all closed sessions?":edit.kind==="child"?"Launch child agent":edit.kind==="rename"?"Rename session":edit.kind==="session"?"Delete session?":"Close folder?"}</h2>
        {edit.kind==="closed"?<p>Permanently delete {edit.ids.length} {edit.ids.length===1?"session":"sessions"} from all closed projects{edit.archived ? `, including ${edit.archived} archived` : ""}? This includes saved recovery data and sessions hidden by search. Running sessions and project files stay untouched.</p>:edit.kind==="child"?<>
          <p>Uses this session’s provider and project. Only your instructions and the parent task are passed along.</p>
          <textarea name="goal" aria-label="Agent instructions" required autoFocus placeholder="What should this agent do?"/>
          <label><input type="checkbox" name="write"/> Allow project edits</label>
        </>:edit.kind==="rename" ? <input name="title" aria-label="Session title" defaultValue={edit.label} maxLength={160} required autoFocus/> :
          <p>{edit.kind==="project" ? `Close “${edit.label}” and clear its project memory for all providers? Your files and saved conversations will stay on disk.` :
            `Permanently delete “${edit.label}” from your history? This leaves all file changes in place.`}</p>}
        {error && <p role="alert">{error}</p>}
        <footer><button disabled={busy} type="button" onClick={()=>setEdit(undefined)}>Cancel</button>
          <button type="submit" disabled={busy} data-danger={edit.kind==="closed"||undefined}>{edit.kind==="closed"?(busy?"Deleting…":"Delete All"):edit.kind==="child"?"Launch":edit.kind==="rename"?"Save":edit.kind==="session"?"Delete":"Close folder"}</button></footer>
      </form>}
    </dialog>
  </section>;
}
