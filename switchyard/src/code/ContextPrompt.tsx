import {useDraftFold} from "./PromptFold";
import type {Agent} from "../lib/types";
import {Character} from "../components/Character";
import {characterFor} from "../lib/characters";
import {useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject} from "react";
import {ChevronRight, FileText, Folder, Globe, MessageCircle, Plug} from "lucide-react";
import {useConnections, type Conn} from "../lib/connections";
import {appIcon} from "../lib/appIcons";
import {code,type AppRef,type Thread} from "./api";
import "./context-prompt.css";
import {OrganizationPicker} from "../components/OrganizationPicker";

const colors:Record<string,string>={
  linear:"#a6aaff",notion:"#f3f3ee",github:"#e6edf3",fetch:"#83c7ff",browser:"#83c7ff",
  "google-drive":"#7ad99b","google-calendar":"#80b6ff",gmail:"#ff9285",slack:"#ed96cc",figma:"#ff977c",
  stripe:"#aca3ff",supabase:"#63dfa9",neon:"#55e9cb",vercel:"#fafafa",cloudflare:"#ffac63",
  gitlab:"#ff9167",discord:"#939dff",asana:"#ff91a7",canva:"#59dedc",zapier:"#ff935f",airtable:"#ffcb67",
  atlassian:"#80b9ff",hubspot:"#ff9d83",telegram:"#67caff",webflow:"#86adff",sentry:"#cc9aff",
  amplitude:"#72bffa",attio:"#ddd",brave:"#ff9973",calendly:"#79afff",clickup:"#bc98ff",datadog:"#c89afa",
  exa:"#9fafff",firecrawl:"#ff9659",granola:"#b5e99e",huggingface:"#ffcf59",imessage:"#79e883",
  intercom:"#98baff",mercury:"#adadfa","microsoft-365":"#91bdff",mixpanel:"#bd9aff",monday:"#ff8294",
  pagerduty:"#84da8a",perplexity:"#74d1d3",pipedrive:"#91dcac",posthog:"#ffa06b","shopify-dev":"#acd977",
  signal:"#88b7ff",square:"#eee"
};
function Mark({app}:{app:Conn}) {
  const id=app.catalogId||app.id,src=appIcon(id);
  return <span className="cx-app-mark" data-brand={id} aria-hidden="true">
    {src?<img alt="" draggable={false} src={src}/>:["fetch","browser"].includes(id)?<Globe/>:<Plug/>}
  </span>;
}
type Row={insert?:string;title:string; detail?:string; icon:React.ReactNode; run:()=>void; expand?:()=>void; disabled?:boolean; group:string};
type Props={
  agents:Agent[];
  refs:RefObject<AppRef[]>; area:RefObject<HTMLTextAreaElement|null>; value:string; change:(text:string)=>void;
  placeholder:string; busy:boolean; projectId?:string; threads:Thread[]; sessionId?:string;
  department?:string; write:boolean; submit:()=>void; closeMenus:()=>void;
  commands:Row[]; actions:Omit<Row,"group">[]; onError:(error:unknown)=>void;
};
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
export function ContextPrompt({agents,refs,area,value,change,placeholder,busy,projectId,threads,sessionId,department,write,
  submit,closeMenus,commands,actions,onError}:Props){
  const fold=useDraftFold(value,area);
  const connections=useConnections();
  const [query,setQuery]=useState<{start:number;end:number;term:string;slash?:boolean}>();
  const [index,setIndex]=useState(0);
  const [files,setFiles]=useState<Awaited<ReturnType<typeof code.tree>>>([]);
  const [fileError,setFileError]=useState(false);
  const menu=useRef<HTMLDivElement>(null),mirror=useRef<HTMLDivElement>(null);
  const term=query?.term??"";
  const dir=term.slice(0,term.lastIndexOf("/")+1);
  const open=!!query, slash=query?.slash===true;
  useEffect(()=>{
    setFiles([]);setFileError(false);
    if(!open||slash||!projectId||dir.split("/").includes(".."))return;
    let live=true;
    void code.tree(projectId,dir.slice(0,-1)).then(list=>{if(live)setFiles(list);},()=>{if(live)setFileError(true);});
    return ()=>{live=false;};
  },[projectId,open,dir,slash]);
  const apps=useMemo(()=>{
    const all=connections?.items??[];
    return all.map(app=>{
      const duplicate=all.some(a=>a!==app&&a.name.toLowerCase()===app.name.toLowerCase());
      const handle=duplicate || !/^[\p{L}\d][\p{L}\d .&+_-]*$/u.test(app.name)?app.id:app.name;
      return {app,handle,detail:connections?.catalog.find(c=>c.id===app.catalogId)?.blurb};
    }).sort((a,b)=>b.handle.length-a.handle.length);
  },[connections]);
  const people=useMemo(()=>agents.map(agent=>{
    const duplicate=agents.some(a=>a.id!==agent.id&&a.name===agent.name);
    return {agent,tag:"@["+agent.name+(duplicate?" · "+agent.id:"")+"]"};
  }),[agents]);
  const invited=value.includes("@[")?people.filter(p=>value.includes(p.tag)):[];
  const painted=useMemo(()=>{
    const bindings:AppRef[]=[];
    if(!apps.length || !value.includes("@"))return {bindings};
    const re=new RegExp("(?<!\\S)@("+apps.map(a=>escape(a.handle)).join("|")+")(?=$|[\\s,!?;:]|\\.(?:\\s|$))","gu");
    let from=0;
    const parts:React.ReactNode[]=[];
    for(const m of value.matchAll(re)){
      const {app}=apps.find(a=>a.handle===m[1])!;
      if(!bindings.some(b=>b.id===app.id))bindings.push({id:app.id,handle:m[1],connectedAt:app.connectedAt});
      parts.push(value.slice(from,m.index),<span key={m.index} style={{color:colors[app.catalogId||app.id]??"#9ccaff"}}>
        <span className="cx-at-slot">@<Mark app={app}/></span>{m[1].split(/(\s+)/).map((word,i)=>
          i%2 ? word : <span className="cx-connection-word" key={i}>{word}</span>
        )}</span>);
      from=m.index+m[0].length;
    }
    return {bindings,content:parts.length?[...parts,value.slice(from)]:undefined};
  },[value,apps]);
  useLayoutEffect(()=>{refs.current=painted.bindings;},[painted,refs]);
  function sync(){
    const input=area.current,layer=mirror.current;
    if(input&&layer){layer.style.width=input.clientWidth+"px";layer.scrollTop=input.scrollTop;}
  }
  useLayoutEffect(()=>{
    if(!painted.content||!area.current)return;
    sync();
    const resize=new ResizeObserver(sync);resize.observe(area.current);
    return ()=>resize.disconnect();
  },[painted]);
  function detect(input:HTMLTextAreaElement){
    const end=input.selectionStart;
    const left=input.value.slice(0,end);
    if(end===input.value.length && /^\/[a-z-]*$/i.test(left)){
      setIndex(0);
      setQuery({start:0,end,term:left.slice(1),slash:true});
      return;
    }
    const match=left.match(/(?:^|\s)@(super base|[^@\s]*)$/i);
    if(!match || end!==input.selectionEnd){setQuery(undefined);return;}
    const start=end-match[1].length-1;
    if(start!==query?.start || end!==query?.end || match[1]!==term)setIndex(0);
    setQuery({start,end,term:match[1]});
  }
  function insert(text:string,drill=false){
    const input=area.current;
    if(!input||!query||input.value!==value)return;
    setQuery(undefined);
    input.focus();
    input.setSelectionRange(query.start,query.end);
    // Preserve Chromium's native undo history for keyboard and mouse choices.
    if(!document.execCommand(text?"insertText":"delete",false,text)){
      input.setRangeText(text,query.start,query.end,"end");
      change(input.value);
    }
    if(drill)detect(input);else setQuery(undefined);
  }
  const rows:Row[]=[];
  if(slash){
    const q=term.toLowerCase();
    const matches=commands.filter(c=>c.title.slice(1).startsWith(q));
    for(const c of matches.length?matches:commands.filter(c=>(c.title+" "+c.detail).toLowerCase().includes(q))){
      const run=()=>{insert(c.insert??"");c.run();};
      rows.push({...c,run,expand:c.insert?undefined:run});
    }
  } else if(query){
    const q=term.toLowerCase().replace(/^super base$/, "supabase").replace(/^superb/, "supab");
    const matches=(...s:(string|undefined)[])=>s.some(x=>x?.toLowerCase().includes(q));
    const addAction=(action:Props["actions"][number],group:string)=>{
      if(matches(action.title))rows.push({...action,group,run:()=>{insert(action.insert??"");action.run();}});
    };
    actions.slice(0,2).forEach(action=>addAction(action,"Switchyard"));
    for(const {agent,tag} of people){
      if(!matches(agent.name,agent.title,agent.department,agent.id,agent.name.replaceAll(" ","")))continue;
      const selected=invited.some(p=>p.agent.id===agent.id);
      rows.push({group:"Employees",title:agent.name,detail:selected?"Already tagged":agent.title+" · "+agent.department,
        disabled:selected,icon:<span className="cx-employee"><Character c={characterFor(agent)} size={22}/></span>,
        run:()=>insert(tag+" ")});
    }
    for(const {app,handle,detail} of apps){
      if(!matches(app.name,app.id,detail,app.name.replaceAll(" ","")))continue;
      const blocked=!app.enabled?"Switched off":department!==undefined?app.departments&&!app.departments.includes(department)?"Unavailable to this team":"":
        !app.assistant?"Assistant access off":"";
      const reason=blocked||(!app.tools.some(t=>t.readOnly||(write&&app.changes))?"No available tools":"");
      rows.push({group:"Connections",title:app.name,detail:reason||(handle===app.id&&app.id!==app.name?app.id:detail),disabled:!!reason,
        icon:<Mark app={app}/>,run:()=>insert("@"+handle+" ")});
    }
    actions.slice(2).forEach(action=>addAction(action,"Shortcuts"));
    for(const t of threads.filter(t=>t.id!==sessionId&&t.projectId===projectId&&!t.archived&&matches(t.title)).slice(0,6)){
      rows.push({group:"Recent sessions",icon:<MessageCircle/>,title:t.title,detail:"Insert last reply",run:()=>{
        setQuery(undefined);
        void code.thread(t.id).then(s=>{
          const reply=s.events.findLast(e=>e.type==="assistant"&&e.text.trim());
          if(!reply)throw Error("This session has no reply to reference.");
          if(area.current?.value!==value) return;
          insert('Context from '+JSON.stringify(t.title)+' (quoted for reference)\n'+reply.text.slice(0,3000).replace(/^/gm,"> ")+(reply.text.length>3000?"…":"")+"\n");
        }).catch(onError);
      }});
    }
    for(const f of files.filter(f=>matches(f.path)).slice(0,80)){
      rows.push({group:"Project",icon:f.directory?<Folder/>:<FileText/>,title:f.name,detail:dir,
        run:()=>insert("@"+(/\s/.test(f.path)?JSON.stringify(f.path):f.path)+" "),
        expand:f.directory&&!/\s/.test(f.path)?()=>insert("@"+f.path+"/",true):undefined});
    }
  }
  const selected=rows[index]&&!rows[index].disabled?index:rows.findIndex(r=>!r.disabled);
  useLayoutEffect(()=>{menu.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:"nearest"});},[selected,term,open]);
  return <>
    {open&&<div ref={menu} className={slash?"cx-context cx-commands":"cx-context"} data-code={slash?"commands":"context"} role="listbox" id="cx-context" aria-label={slash?"Commands":"Add context"}
      onMouseDown={e=>e.preventDefault()}>
      {rows.map((row,i)=><div key={row.group+i}>
        {row.group!==rows[i-1]?.group&&<div className="cx-group">{row.group}</div>}
        <button role="option" id={"cx-context-"+i} tabIndex={-1} aria-selected={i===selected} disabled={row.disabled}
          onMouseMove={()=>{if(!row.disabled)setIndex(i);}} onClick={row.run}>
          {row.icon}<span>{row.title}</span><small>{row.detail}</small>
          {row.expand&&<ChevronRight aria-label={slash?"Open command":"Right arrow to browse"} onClick={e=>{e.stopPropagation();row.expand?.();}}/>}
        </button>
      </div>)}
      {!rows.length&&<div className="cx-group">{slash?"No matching commands · Esc to dismiss":fileError?"Couldn’t load this folder":"No matching context"}</div>}
    </div>}
    {!open && painted.bindings.map(ref=>{
      const app=connections?.items.find(c=>c.id===ref.id);
      return app?.supportsOrganizations && <OrganizationPicker key={app.id+app.connectedAt} app={app} disabled={busy||!!connections?.readOnly}/>;
    })}
    {!!invited.length&&<div className="cx-invited" aria-label="Tagged employees">
      {invited.map(({agent,tag})=><button key={agent.id} type="button" title={agent.title+" · Remove from request"}
        aria-label={"Remove "+agent.name+" from request"} onClick={()=>{change(value.replaceAll(tag,""));area.current?.focus();}}>
        <Character c={characterFor(agent)} size={18}/>{agent.name} ×</button>)}
    </div>}
    <div className="cx-input-wrap" data-compact={fold.compact}>
      {fold.toggle}
      <div className="cx-editor">
      {painted.content&&<div ref={mirror} aria-hidden="true" className="cx-mirror">{painted.content}</div>}
      <textarea onInput={fold.onInput} ref={area} data-code="prompt" aria-label="Coding prompt" rows={2} readOnly={busy}
        aria-controls={open?"cx-context":undefined} aria-autocomplete="list" aria-activedescendant={open&&selected>=0?"cx-context-"+selected:undefined}
        value={value} placeholder={placeholder} onScroll={sync} onFocus={closeMenus} onBlur={()=>setQuery(undefined)}
        onClick={e=>detect(e.currentTarget)} onChange={e=>{change(e.target.value);detect(e.target);}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(open){
            if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setQuery(undefined);return;}
            if(["ArrowUp","ArrowDown"].includes(e.key)&&selected>=0){
              e.preventDefault();let i=selected;
              do{i=(i+(e.key==="ArrowDown"?1:-1)+rows.length)%rows.length;}while(rows[i].disabled);
              setIndex(i);return;
            }
            if(e.key==="ArrowRight"&&rows[selected]?.expand){e.preventDefault();rows[selected].expand();return;}
            if((e.key==="Enter"||e.key==="Tab")&&!e.shiftKey&&selected>=0){e.preventDefault();rows[selected].run();return;}
            if(slash && e.key==="Enter" && !e.shiftKey){e.preventDefault();return;}
            if(["ArrowRight","ArrowLeft","Home","End"].includes(e.key))setQuery(undefined);
          }
          if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();void submit();}
        }}/>
      </div>
    </div>
  </>;
}
