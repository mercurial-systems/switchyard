import { useEffect, useId, useRef, useState } from "react";
import { NotebookPen, Search, Plus, FileText, Pencil, Trash2, Copy, History, Sparkles } from "lucide-react";
import { Icon } from "../components";
import { MOD_ENTER } from "../os";
import { code, describe, type Memory, type Project, type Provider } from "./api";
import "./memory.css";

type Scope = {project:Project; provider:Provider};
const labels:Record<string,string> = {
  changed:"Changed", edit_file:"Edited", undo_edit:"Reverted edit", check_syntax:"Checked syntax",
  browser_check:"Checked layout", create_directory:"Created folder",
};

export function ProjectMemory({project,provider}:Partial<Scope>) {
  if (!project || !provider) return null;
  // Changing provider must never show or save the previous provider's draft.
  return <MemoryButton key={JSON.stringify([project.id,provider.id])} project={project} provider={provider}/>;
}

function MemoryButton({project,provider}:Scope) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" className="cx-memory" aria-label="Project memory" aria-haspopup="dialog" data-code="memory"
      title={"Project memory · "+project.name+" · "+provider.name} onClick={()=>setOpen(true)}>
      <NotebookPen size={15} strokeWidth={1.65}/><span>Memory</span>
    </button>
    {open && <MemoryDialog project={project} provider={provider} close={()=>setOpen(false)}/>}
  </>;
}

// Keep the existing plain-text format readable by older clients and the agent.
const divider = "\n\n---\n\n";
function MemoryDialog({project,provider,close}:Scope & {close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [saved,setSaved] = useState<Memory>();
  const [selected,select] = useState("n0");
  const [query,search] = useState("");
  const [draft,edit] = useState<string>();
  const [confirm,ask] = useState<"discard"|"clear"|"delete">();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const notes = saved?.text ? saved.text.split(divider) : [];
  const files = saved?.activity.slice().reverse() ?? [];
  const items = [
    ...notes.map((body,i)=>({id:"n"+i,title:body.split("\n")[0] || "Project note",body,action:"Project note",file:false})),
    ...(saved?.entries??[]).map(e=>({id:e.id,title:e.body.split("\n")[0],body:e.body,action:e.kind,file:false})),
    ...files.map((body,i)=>{
      const [verb,...parts]=body.split(" "), path=parts.join(" ");
      return {id:"f"+i,title:path.split("/").pop()||path,body:path,action:labels[verb]??verb,file:true};
    }),
  ];
  const visible=items.filter(item=>(item.action+" "+item.body).toLowerCase().includes(query.trim().toLowerCase()));
  const current=visible.find(item=>item.id===selected)??visible[0];
  const editing=draft!==undefined;
  const adding=editing && selected==="new";
  const index=Number(selected.slice(1));
  const learned=adding?undefined:saved?.entries?.find(e=>e.id===current?.id);
  const original=adding?"":learned?.body??notes[index]??"";
  const dirty=editing && draft.trim()!==original;
  const remaining=learned?4000:4000-(saved?.text.length??0)+original.length-(adding && notes.length?divider.length:0);
  const locked=busy||!!confirm;

  useEffect(()=>{
    let alive=true;
    const element=dialog.current!;
    element.showModal();
    code.memory(project.id,provider.id).then(memory=>{
      if(!alive)return;
      setSaved(memory);
      if(!memory.text&&!memory.activity.length&&!memory.entries?.length){select("new");edit("");}
    }).catch(e=>{if(alive)setError(describe(e));});
    return ()=>{alive=false;element.close();};
  },[project.id,provider.id]);

  function dismiss(){
    if(busy)return;
    if(confirm)ask(undefined);
    else if(dirty)ask("discard");
    else close();
  }
  async function toggleCapture(){
    if(!saved||locked)return;
    setBusy(true);setError("");
    try{setSaved(await code.memory(project.id,provider.id,{action:"capture",paused:!saved.paused}));}
    catch(e){setError(describe(e));}finally{setBusy(false);}
  }
  async function submit(){
    if(busy || !saved)return;
    if(confirm==="discard")return close();
    if(!confirm && (!dirty||!draft?.trim()))return;
    const next=notes.slice();
    if(!learned){
      if(confirm==="delete")next.splice(index,1);
      else if(adding)next.push(draft?.trim()??"");
      else if(editing)next[index]=draft.trim();
    }
    setBusy(true);setError("");
    try{
      await code.memory(project.id,provider.id,confirm==="clear"?{action:"clear"}:learned?
        {action:confirm==="delete"?"deleteEntry":"updateEntry",id:learned.id,updated:learned.updated,text:draft}:
        {action:"save",text:next.join(divider),previous:saved.text});
      close();
    }catch(e){setError(describe(e));ask(undefined);setBusy(false);}
  }
  return <dialog className="cx-notebook" ref={dialog} aria-labelledby={heading}
    onCancel={e=>{e.preventDefault();dismiss();}} data-code="memory-dialog">
    <header><h2 id={heading}>Memory</h2>
      <button aria-label="Close project memory" onClick={dismiss} disabled={busy}><Icon name="x" size={18}/></button>
    </header>
    <div className="mn-scope"><Icon name="folder" size={15}/><span title={project.path}>{project.name}</span>
      <i>·</i>{provider.name}<i>·</i>Saved on this device</div>
    {saved && <div className="mn-grid">
      <aside>
        <div className="mn-tools">
          <label><Search size={15}/><input type="search" aria-label="Search memory" placeholder="Search memory" value={query}
            disabled={editing||locked} onChange={e=>search(e.target.value)}/></label>
          <button title="New note" aria-label="New note" disabled={editing||locked} onClick={()=>{search("");select("new");edit("");setError("");}}><Plus size={18}/></button>
        </div>
        <div className="mn-list">
          {["Saved by Switchyard","Project notes","Recent file activity"].map((group,i)=>{
            const file=i===2;
            const rows=visible.filter(row=>file?row.file:!row.file&&(i===1)===(row.action==="Project note"));
            if(!rows.length)return null;
            const Glyph=file?History:i===0?Sparkles:FileText;
            return <section key={group}>
              <h3>{group}<small>{rows.length}</small></h3>
              {rows.map(row=><button key={row.id} title={row.body} aria-pressed={row.id===(editing?selected:current?.id)}
                disabled={editing||locked} onClick={()=>{select(row.id);setError("");}}>
                <Glyph size={15}/><span>{row.title}</span>{file&&<small>{row.action}</small>}</button>)}
            </section>;
          })}
          {!visible.length&&<p>{items.length?"No results":"Your saved notes and recent files will appear here."}</p>}
        </div>
        <button className="mn-auto" role="switch" aria-checked={!saved.paused} disabled={locked||(editing&&!adding)} onClick={toggleCapture}>
          <Sparkles size={15}/>Auto memory <span>{saved.paused?"Off":"On"}</span></button>
      </aside>
      <section className="mn-detail">
        {editing?<><h3>{adding?"New note":"Edit note"}</h3>
          <p>Use the first line as a title. Leave out secrets and pasted code.</p>
          <textarea autoFocus aria-label="Project note" maxLength={Math.max(0,remaining)} data-code="memory-note" value={draft}
            placeholder="What should Switchyard remember?" disabled={locked}
            onChange={e=>{edit(e.target.value);setError("");}}
            onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==="Enter"&&!e.nativeEvent.isComposing){e.preventDefault();void submit();}}}/>
          <div className="mn-actions"><small>{remaining<=0?"Edit an existing note to free space":(remaining-draft.length).toLocaleString()+" characters left"}</small>
            <button disabled={locked} onClick={()=>{edit(undefined);setError("");}}>Cancel</button>
            <button className="mn-primary" data-code="memory-save" title={"Save note ("+MOD_ENTER+")"}
              disabled={locked||!dirty||!draft.trim()} onClick={submit}>Save note</button></div>
        </>:current?<><small>{current.action}</small>
          {learned?<div className="mn-learned"><h3>{learned.body.split("\n")[0]}</h3>
            <time dateTime={new Date(learned.updated).toISOString()}>Saved by Switchyard · {new Date(learned.updated).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}</time>
            <p>{learned.kind==="Reference"?"Recalled for related requests.":"Available in future sessions for this project and provider."}</p></div>:<h3>{current.title}</h3>}
          {current.file?<FileMemory key={current.id} project={project} path={current.body}/>:
            <><div className="mn-actions">
              <button disabled={locked} onClick={()=>{select(current.id);edit(current.body);}}><Pencil size={14}/>Edit</button>
              <button disabled={locked} onClick={()=>{select(current.id);ask("delete");}}><Trash2 size={14}/>Delete</button>
            </div>
            {current.body.includes("\n")&&<div className="mn-paper">{current.body.slice(current.body.indexOf("\n")+1).trim()}</div>}</>}
        </>:<p>{items.length?"Try another search.":"Use + to add a project note."}</p>}
      </section>
    </div>}
    {!saved&&!error&&<p role="status">Opening memory…</p>}
    {error&&<p role="alert">{error}</p>}
    <footer>{confirm?<><span role="alert">{confirm==="discard"?"Discard your unsaved edits?":confirm==="delete"?"Delete this note?":"Clear all memories, notes and file activity for this project and provider? Chats will stay intact."}</span>
      <button disabled={busy} onClick={()=>ask(undefined)}>Go back</button>
      <button className="mn-danger" data-code="memory-confirm" disabled={busy} onClick={submit}>
        {confirm==="discard"?"Discard":confirm==="delete"?"Delete note":"Clear memory"}</button></>:
      <><span>{saved?.paused?"Saving is paused. Existing memories can still be used.":"Switchyard saves preferences, decisions and recent file activity for this project. Relevant memories are shared with "+provider.name+"."}</span>
        <button disabled={busy||dirty||!(saved?.text||saved?.entries?.length||saved?.activity.length)} data-code="memory-clear" onClick={()=>ask("clear")}>Clear memory</button></>}
    </footer>
  </dialog>;
}

function FileMemory({project,path}:{project:Project;path:string}){
  const [preview,setPreview]=useState<{text:string;truncated:boolean}>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [copied,setCopied]=useState(false);
  return <>
    <code>{path}</code>
    <div className="mn-actions">
      <button disabled={busy} onClick={async()=>{
        if(preview){setPreview(undefined);return;}
        setBusy(true);setError("");
        try{setPreview(await code.read(project.id,path));}catch(e){setError(describe(e));}finally{setBusy(false);}
      }}><FileText size={14}/>{busy?"Opening…":preview?"Hide preview":"Preview current file"}</button>
      <button onClick={()=>navigator.clipboard.writeText(path).then(()=>setCopied(true),()=>setError("Could not copy path."))}><Copy size={14}/>{copied?"Copied":"Copy path"}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {preview?<pre className="mn-paper">{preview.text||"Empty file"}{preview.truncated?"\n… Preview truncated":""}</pre>:
      <div className="mn-paper"><small>Project folder</small><code>{project.path}</code>
        <small>File activity</small><p>Switchyard remembers this path. The preview reads the current file from your project.</p></div>}
  </>;
}
