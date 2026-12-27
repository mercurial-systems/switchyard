import { useEffect, useLayoutEffect, useRef, useMemo, useState, type RefObject } from "react";
import type { CodeEvent } from "./api";
import "./timeline.css";

type Props = {
  id: string;
  events: CodeEvent[];
  earlier: number;
  scroll: RefObject<HTMLDivElement | null>;
  onJump: () => void;
};

function readMarks(key: string): Set<number> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]").filter(Number.isSafeInteger));
  } catch { return new Set(); }
}

export function Timeline({id, events, earlier, scroll, onJump}: Props) {
  const turns = useMemo(()=>events.flatMap((event,i) => event.type === "user" ?
    [{key: earlier+i, label: event.text.slice(0,240).trim() || "Attachment"}] : []),[events,earlier]);
  const count = turns.length;
  const storage = "sy.timeline."+id;
  const [marks,setMarks] = useState(() => readMarks(storage));
  const [current,setCurrent] = useState(0);
  const [preview,setPreview] = useState<number|null>(null);
  const [height,setHeight] = useState(0);
  const [offset,setOffset] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  const index = preview === null ? -1 : turns.findIndex(t=>t.key===preview);
  const selected = turns[index];
  const active = Math.min(current,count-1);
  const step = 10;
  const size = Math.min(count*step, Math.floor((height-56)/step)*step);

  useEffect(()=>{
    const el = scroll.current;
    if (!el || count<2) return;
    const column = el.querySelector<HTMLElement>(".ct-column")!;
    const nodes = column.querySelectorAll<HTMLElement>(".ct-user");
    // Find the last prompt crossing the reading line without measuring every message.
    const track = () => {
      let lo = 0, hi = nodes.length;
      const line = el.scrollTop + Math.max(32,el.clientHeight*.2);
      while(lo<hi) {
        const mid = (lo+hi)>>>1;
        if(nodes[mid].offsetTop<=line) lo=mid+1;
        else hi=mid;
      }
      setCurrent(el.scrollTop+el.clientHeight>=el.scrollHeight-2 ? count-1 : Math.max(0,lo-1));
    };
    const observer = new ResizeObserver(()=>{setHeight(el.clientHeight); track();});
    observer.observe(el);
    observer.observe(column);
    el.addEventListener("scroll",track);
    return ()=>{observer.disconnect(); el.removeEventListener("scroll",track);};
  },[scroll,count,earlier]);

  useLayoutEffect(()=>{
    const list = rail.current;
    if (!list || index>=0) return;
    list.scrollTop = (active+.5)*step - size/2;
    setOffset(list.scrollTop);
  },[active,index,size,count]);

  if(count<2 || size<20) return null;
  function jump(key:number) {
    const el = scroll.current;
    const target = el?.querySelector<HTMLElement>('[data-prompt="'+key+'"]');
    if(!el || !target) return;
    onJump();
    el.scrollTop = target.offsetTop-24;
    setPreview(null);
  }
  function toggle(key:number) {
    const next = new Set(marks);
    if(next.has(key)) next.delete(key); else next.add(key);
    setMarks(next);
    try { localStorage.setItem(storage,JSON.stringify([...next])); } catch { /* session only */ }
  }
  const y = (index+.5)*step-offset;
  return <nav className="ct-timeline" aria-label="Prompt timeline"
    onPointerLeave={e=>{if(e.pointerType==="mouse" && !e.currentTarget.querySelector(":focus-visible")) setPreview(null);}}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) setPreview(null);}}
    onKeyDown={e=>{
      if(e.key==="Escape") { e.stopPropagation(); rail.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({preventScroll:true}); setPreview(null); }
    }}>
    <div className="ct-track" style={{height:size}} ref={rail} onScroll={e=>setOffset(e.currentTarget.scrollTop)}>
      {turns.map(({key,label},i)=><button key={key} type="button"
        aria-label={'Prompt '+(i+1)+' of '+count+', '+(marks.has(key)?'bookmarked, ':'')+label}
        aria-current={i===active?"location":undefined} tabIndex={i===(index<0?active:index)?0:-1}
        data-mark={marks.has(key)||undefined} data-distance={index<0?undefined:Math.abs(i-index)}
        onPointerEnter={()=>setPreview(key)} onFocus={()=>setPreview(key)}
        onClick={()=>jump(key)} onKeyDown={e=>{
          const to = ({ArrowUp:i-1,ArrowDown:i+1,Home:0,End:count-1} as Record<string,number>)[e.key];
          if(to===undefined) return;
          e.preventDefault();
          const row = Math.min(count-1,Math.max(0,to));
          const list = rail.current!;
          list.scrollTop=Math.max((row+1)*step-size,Math.min(list.scrollTop,row*step));
          setOffset(list.scrollTop);
          (list.children[row] as HTMLElement).focus({preventScroll:true});
        }}><span/></button>)}
    </div>
    {selected && y>=0 && y<=size && <div className="ct-peek" style={{top:y-size/2}}>
      <button type="button" tabIndex={-1} onClick={()=>jump(selected.key)}>{selected.label}</button>
      <button type="button" aria-label="Bookmark prompt" aria-pressed={marks.has(selected.key)}
        title={marks.has(selected.key)?"Remove bookmark":"Bookmark prompt"} onClick={()=>toggle(selected.key)}>
        <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" fill={marks.has(selected.key)?"currentColor":"none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M4 17V5Q4 2 7 2H13Q16 2 16 5V17Q16 19 14 18L10 15.5L6 18Q4 19 4 17Z"/>
        </svg>
      </button>
    </div>}
  </nav>;
}
