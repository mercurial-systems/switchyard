import {useLayoutEffect,useMemo,useRef,useState} from "react";
import {Check,ChevronDown,ChevronRight,Search} from "lucide-react";
import {directFamily,modelLabel,modelOptions,type Provider} from "./api";

type Choice={id:string;title:string;note?:string};
type Family={name:string;choices:Choice[]};

export function teamModels(p:Provider){
  if(p.id!=="claude")return modelOptions(p);
  return [...new Set([...modelOptions(p),...Object.values(p.versions??{}).flat().map(v=>v.id)])];
}

// A family is for navigation only. Only real model IDs or provider aliases leave this component.
function families(p:Provider){
  const groups=new Map<string,Family>();
  const pins=new Set<string>();
  if(p.id==="claude")for(const v of Object.values(p.versions??{}).flat())pins.add(v.id);
  for(const id of modelOptions(p)){
    if(pins.has(id))continue;
    const label=modelLabel(p,id);
    const versions=p.versions?.[id];
    if(p.id==="deepseek" && Object.keys(p.versions??{}).length){
      if(versions?.length)groups.set(id,{name:directFamily(p,id),choices:versions.map(v=>({id:v.id,title:v.version}))});
      continue;
    }
    if(p.id==="claude" && versions?.length){
      groups.set(id,{name:label,choices:[
        {id,title:"Auto · "+label,note:"Follow provider updates"},
        ...versions.map(v=>({id:v.id,title:label+" "+v.version,note:v.current?"Current":!v.listed?"Unverified":undefined}))
      ]});
      continue;
    }
    const gpt=p.id==="codex" && /^gpt-(\d+(?:\.\d+)*)(?:[- ]+)([a-z][a-z0-9-]*)$/i.exec(id);
    const match=!gpt && (versions?.length??0)>1 && /^(.+?[-:/ ])(\d+(?:\.\d+)*)(.*)$/.exec(id);
    const name=gpt?gpt[2][0].toUpperCase()+gpt[2].slice(1):match?match[1].slice(0,-1)+match[3]:label;
    const key=gpt?"gpt:"+gpt[2]:match?"group:"+versions![0].id:"id:"+id;
    if(!groups.has(key))groups.set(key,{name,choices:[]});
    groups.get(key)!.choices.push({id,title:label});
  }
  return [...groups.values()];
}

export function TeamModel({provider:p,value,used,choose}:{
  provider:Provider;value:string;used:(id:string)=>boolean;choose:(id:string)=>void;
}){
  const anchor=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState("");
  const [family,setFamily]=useState("");
  const all=useMemo(()=>open?families(p):[],[open,p]);
  const q=query.trim().toLowerCase();
  const groups=all.filter(g=>!q||g.name.toLowerCase().includes(q)||g.choices.some(c=>
    (c.title+" "+c.id).toLowerCase().includes(q)));
  const hasMenu=(g:Family)=>g.choices.length>1 || !!directFamily(p,g.choices[0].id);
  const nested=groups.some(hasMenu);
  const selected=groups.find(g=>g.choices[0].id===family&&hasMenu(g)) ?? (q&&nested&&groups.length===1?groups[0]:undefined);
  const close=()=>{panel.current?.hidePopover();setOpen(false);anchor.current?.focus();};
  const pick=(id:string)=>{if(!used(id)){choose(id);close();}};
  useLayoutEffect(()=>{
    if(!open)return;
    const el=panel.current!,button=anchor.current!;
    const hide=()=>{if(!el.matches(":popover-open"))setOpen(false);};
    const place=()=>{
      const r=button.getBoundingClientRect(),b=el.getBoundingClientRect(),zoom=b.width/el.offsetWidth||1;
      const top=r.bottom+b.height+12<innerHeight?r.bottom+5:r.top-b.height-5;
      el.style.left=Math.max(8,Math.min(innerWidth-b.width-8,r.left-r.width/2))/zoom+"px";
      el.style.top=Math.max(8,Math.min(top,innerHeight-b.height-8))/zoom+"px";
    };
    el.showPopover();place();el.querySelector("input")?.focus();
    const resize=new ResizeObserver(place);resize.observe(el);
    el.addEventListener("toggle",hide);
    const body=button.closest(".cx-team-body");
    body?.addEventListener("scroll",place);
    window.addEventListener("resize",place);
    return ()=>{resize.disconnect();el.removeEventListener("toggle",hide);body?.removeEventListener("scroll",place);
      window.removeEventListener("resize",place);if(el.matches(":popover-open"))el.hidePopover();};
  },[open]);
  const title=modelLabel(p,value);
  return <>
    <button type="button" className="cx-seat-model" ref={anchor} aria-label={p.id+" model"} aria-expanded={open}
      title={value||title} onClick={()=>{if(open)return close();setQuery("");setFamily("");setOpen(true);}}>
      <span>{title}</span><ChevronDown size={14}/></button>
    {open&&<div ref={panel} popover="auto" className="cx-seat-pop" role="dialog" aria-label={p.name+" models"}
      onKeyDown={e=>{
        const el=e.currentTarget;
        const target=e.target as HTMLElement;
        const right=target.closest(".cx-seat-versions");
        if(e.key==="Escape"||e.key==="ArrowLeft"&&right){
          e.preventDefault();e.stopPropagation();
          if(right){el.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();setFamily("");}
          else close();
        }
        if(e.key==="ArrowDown"||e.key==="ArrowUp"){
          e.preventDefault();
          const buttons=Array.from((right??el.querySelector(".cx-seat-groups"))!.querySelectorAll<HTMLButtonElement>("button:enabled"));
          const i=buttons.indexOf(target as HTMLButtonElement);
          buttons[i===-1?(e.key==="ArrowDown"?0:buttons.length-1):(i+(e.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length]?.focus();
        }
      }}>
      <label><Search size={14}/><input aria-label="Search models and versions" placeholder="Find model or version…" value={query}
        onChange={e=>{setQuery(e.target.value);setFamily("");}}/></label>
      <div className="cx-seat-columns" data-nested={nested}>
        <div className="cx-seat-groups">
          {groups.map(g=>{
            const sub=hasMenu(g),first=g.choices[0];
            const expand=()=>{setFamily(first.id);requestAnimationFrame(()=>panel.current?.querySelector<HTMLButtonElement>(".cx-seat-versions button:enabled")?.focus());};
            return <button key={first.id} type="button" data-family={g.name} aria-expanded={sub?selected===g:undefined}
              disabled={!sub&&used(first.id)} onPointerEnter={()=>setFamily(sub?first.id:"")}
              onKeyDown={e=>{if(sub&&e.key==="ArrowRight"){e.preventDefault();expand();}}}
              onClick={()=>sub?expand():pick(first.id)}>
              <span>{sub?g.name:first.title}</span>{g.choices.some(c=>c.id===value)&&<Check size={14}/>}
              {sub&&<ChevronRight size={15}/>}</button>;
          })}
          {!groups.length&&<p>No matching models</p>}
        </div>
        {nested&&!selected&&<p>Choose a family to see versions</p>}
        {selected&&<div className="cx-seat-versions" key={selected.choices[0].id}>
          {selected.choices.map(c=><button type="button" key={c.id} data-version={c.id} disabled={used(c.id)}
            aria-pressed={value===c.id} onClick={()=>pick(c.id)}><span>{c.title}<small>{c.id}</small></span>
            {used(c.id)?<em>On team</em>:c.note&&<em>{c.note}</em>}{value===c.id&&<Check size={14}/>}</button>)}
        </div>}
      </div>
    </div>}
  </>;
}
