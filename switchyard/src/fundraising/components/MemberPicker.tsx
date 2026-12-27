import {useId, useLayoutEffect, useRef, useState} from "react";
import {Check, ChevronDown, Search, Users} from "lucide-react";

import {Teammate,type Member} from "./Teammate";
type Props = {
    team:Member[]; value:string; onChange:(id:string)=>void;
    disabled:boolean; optional?:boolean;
};

export function MemberPicker({team,value,onChange,disabled,optional=false}:Props) {
    const label=optional?"Switchyard role":"Team member";
    const trigger=useRef<HTMLButtonElement>(null);
    const popup=useRef<HTMLDivElement>(null);
    const input=useRef<HTMLInputElement>(null);
    const list=useId();
    const [open,setOpen]=useState(false);
    const [query,search]=useState("");
    const [index,highlight]=useState(0);
    const current=team.find(a=>a.id===value);
    const words=query.toLowerCase().trim().split(/\s+/);
    const matches: (Member | {id:"";name:string;title:string})[]=team.filter(person=>{
        const text=(person.name+" "+person.title).toLowerCase();
        return words.every(word=>text.includes(word));
    });
    if(optional && !query.trim()) matches.unshift({id:"",name:"No teammate",title:"Use the selected ACP agent directly"});
    const active=Math.min(index,matches.length-1);
    function close(){
        popup.current?.hidePopover();
        trigger.current?.focus({preventScroll:true});
    }
    function show(){
        const panel=popup.current;
        if(!panel || disabled)return;
        if(panel.matches(":popover-open"))return close();
        search("");
        const selected=team.findIndex(a=>a.id===value);
        highlight(selected<0?0:selected+Number(optional));
        panel.showPopover();
        setOpen(true);
        input.current?.focus({preventScroll:true});
    }
    useLayoutEffect(()=>{
        if(!open)return;
        const place=()=>{
            const panel=popup.current;
            if(!panel || !trigger.current)return;
            const r=trigger.current.getBoundingClientRect();
            const below=innerHeight-r.bottom-14, above=r.top-14;
            const up=below<368 && above>below;
            Object.assign(panel.style,{
                left:Math.max(8,Math.min(r.left,innerWidth-panel.offsetWidth-8))+"px",
                maxHeight:Math.max(96,up?above:below)+"px",
                top:up?"auto":r.bottom+6+"px",
                bottom:up?innerHeight-r.top+6+"px":"auto"
            });
        };
        place();
        window.addEventListener("resize",place);
        return ()=>window.removeEventListener("resize",place);
    },[open]);
    useLayoutEffect(()=>{
        if(open) document.getElementById(list+"-"+active)?.scrollIntoView({block:"nearest"});
    },[open,active,list,query]);
    function choose(item:{id:string}){
        onChange(item.id);
        close();
    }
    return <>
        <button type="button" className={optional?"yard-member":"yard-member wide"} ref={trigger}
            aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={list}
            title={current?current.name+" · "+current.title:"Choose a Switchyard teammate"}
            value={value} disabled={disabled} onClick={show}
            onKeyDown={e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();show()}}}>
            {current?<Teammate member={current} size={optional?22:30}/>:<Users size={14}/>}<span className="yard-name">{current?.name??"Choose teammate"}</span><ChevronDown size={13}/>
        </button>
        <div className="yard-picker" ref={popup} popover="auto"
            onToggle={e=>setOpen(e.currentTarget.matches(":popover-open"))}
            onKeyDown={e=>{
                e.stopPropagation();
                if(e.nativeEvent.isComposing)return;
                if(e.key==="Escape"){e.preventDefault();close()}
                if(e.key==="Tab"){popup.current?.hidePopover();trigger.current?.focus();return}
                if(e.key==="Enter"){e.preventDefault();if(matches[active])choose(matches[active]!)}
                if(e.key==="ArrowDown"||e.key==="ArrowUp"){
                    e.preventDefault();
                    if(matches.length)highlight((active+(e.key==="ArrowDown"?1:-1)+matches.length)%matches.length);
                }
            }}>
            <div className="yard-search">
                <Search size={16}/>
                <input ref={input} placeholder="Search by name or role" value={query} role="combobox"
                    aria-label="Search teammates" aria-expanded={open} aria-autocomplete="list" aria-controls={list}
                    aria-activedescendant={active>=0?list+"-"+active:undefined}
                    onChange={e=>{search(e.target.value);highlight(0)}}/>
                <small>{matches.length-(optional&&!query.trim()?1:0)}</small>
            </div>
            <div id={list} role="listbox" aria-label={label}>
                {open && matches.map((a,i)=><div key={a.id} id={list+"-"+i} role="option" aria-selected={value===a.id}
                    data-active={i===active} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(a)}>
                    {"department" in a?<Teammate member={a} size={34}/>:<span className="yard-default"><Users size={15}/></span>}
                    <span><b>{a.name}</b><small>{a.title}</small></span>
                    {a.id===value&&<Check size={16}/>}
                </div>)}
                {!matches.length&&<div role="status">No matching teammates</div>}
            </div>
        </div>
    </>;
}
