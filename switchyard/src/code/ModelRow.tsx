import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Icon } from "../components";
import { directFamily, modelLabel, type Provider } from "./api";

export function variants(p:Provider,value:string) {
  return p.versions && Object.hasOwn(p.versions,value) ? p.versions[value] : [];
}

type Target = {button:HTMLButtonElement; provider:string; value:string; keyboard:boolean};
export type ModelHover = {
  open?:(target:Target)=>void;
  close?:()=>void;
  anchor?:HTMLButtonElement;
  edge?:{x:number;top:number;bottom:number};
  timer?:number;
  point?:{x:number;y:number};
};
type Props = {
  p:Provider; value:string; selected?:string; hover:ModelHover;
  choose:(id:string)=>void;
};
function cancel(hover:ModelHover) { window.clearTimeout(hover.timer); }
function leave(hover:ModelHover) {
  cancel(hover);
  hover.timer=window.setTimeout(()=>hover.close?.(),180);
}

export function ModelRow({p,value,selected,hover,choose}:Props) {
  const anchor=useRef<HTMLButtonElement>(null);
  const rows=variants(p,value);
  const family=directFamily(p,value);
  const pinned=(p.id==="claude" || !!family) && rows.some(row=>row.id===selected);
  const label=modelLabel(p,value);
  const show=(keyboard=false)=>{
    cancel(hover);
    const button=anchor.current;
    if(!button?.isConnected || (!keyboard && hover.anchor===button)) return;
    if(rows.length) hover.open?.({button,provider:p.id,value,keyboard});
    else hover.close?.();
  };
  // Preserve the open menu only on a trajectory into its near edge.
  function headingToPanel(x:number,y:number) {
    const {point,edge}=hover;
    if(hover.anchor===anchor.current || !point || !edge) return false;
    const dx=x-point.x;
    if(dx===0 || dx*(edge.x-point.x)<=0) return false;
    const projected=point.y+(y-point.y)*(edge.x-point.x)/dx;
    return projected>=edge.top-16 && projected<=edge.bottom+16;
  }

  return (
    <button ref={anchor} data-provider={p.id} data-model={value} title={value||p.name}
      aria-pressed={selected===value || pinned} aria-haspopup={rows.length?"menu":undefined}
      aria-expanded={rows.length?false:undefined}
      onPointerEnter={e=>{
        if(e.pointerType!=="mouse") return;
        cancel(hover);
        if(!headingToPanel(e.clientX,e.clientY)) show();
        else hover.timer=window.setTimeout(()=>show(),180);
      }}
      onPointerMove={e=>{
        if(e.pointerType!=="mouse") return;
        if(hover.anchor && hover.anchor!==anchor.current) {
          cancel(hover);
          if(headingToPanel(e.clientX,e.clientY)) hover.timer=window.setTimeout(()=>show(),180);
          else show();
        }
        hover.point={x:e.clientX,y:e.clientY};
      }} onPointerLeave={()=>leave(hover)}
      onKeyDown={e=>{
        if(e.key==="ArrowRight" && rows.length) {
          e.preventDefault();
          show(true);
        }
      }}
      onClick={e=>{if(family){show(e.detail===0);return;}if(rows.length && e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType==="touch" && hover.anchor!==anchor.current) show(); else choose(value);}}>
      <span className="cx-label">{family || (pinned && selected?modelLabel(p,selected):label)}</span>
      {(selected===value || pinned) && <Icon name="check" size={16}/>}
      {!!rows.length && <ChevronRight size={15} aria-hidden/>}
    </button>
  );
}

// One top-layer surface for the entire picker. Switching families only changes
// its contents. Keep scroll clipping, measurement and focus out of the hot path.
export function ModelVersions({hover,providers,providerId,model,choose}:{
  hover:ModelHover;providers:Provider[];providerId?:string;model:string;
  choose:(providerId:string,id:string)=>void;
}) {
  const [target,setTarget]=useState<Target>();
  const panel=useRef<HTMLDivElement>(null);
  const p=providers.find(item=>item.id===target?.provider);
  const value=target?.value??"";
  const rows=p?variants(p,value):[];
  const selected=p?.id===providerId?model:undefined;
  const visible=!!target && !!p && !!rows.length;
  useLayoutEffect(()=>{
    hover.open=setTarget;
    hover.close=()=>{cancel(hover);setTarget(undefined);};
    return ()=>{
      cancel(hover);
      hover.close=hover.open=hover.edge=hover.point=undefined;
    };
  },[hover]);
  useLayoutEffect(()=>{
    if(!visible || !target?.button.isConnected) {
      if(target) hover.close?.();
      return;
    }
    hover.anchor=target.button;
    target.button.setAttribute("aria-expanded","true");
    return ()=>{
      target.button.setAttribute("aria-expanded","false");
      hover.anchor=undefined;
    };
  },[target,visible,hover]);
  useLayoutEffect(()=>{
    const popup=panel.current;
    if(!visible || !popup) return;
    const menu=popup.closest(".cx-pop")!;
    const scroller=menu.querySelector(".cx-options");
    popup.showPopover();
    const position=()=>{
      const rect=menu.getBoundingClientRect();
      const bounds=popup.getBoundingClientRect();
      const zoom=bounds.width/popup.offsetWidth || 1;
      const right=rect.right+4, left=rect.left-bounds.width-4;
      const x=right+bounds.width<innerWidth-6 ? right : left>=6 ? left : innerWidth-bounds.width-6;
      const top=Math.max(8,Math.min(rect.top,innerHeight-bounds.height-8));
      hover.edge={x:x>=rect.right?x:x+bounds.width,top,bottom:top+bounds.height};
      popup.style.left=Math.max(6,x)/zoom+"px";
      popup.style.top=top/zoom+"px";
    };
    position();
    const resize=new ResizeObserver(position);
    resize.observe(menu);
    resize.observe(popup);
    const dismiss=()=>hover.close?.();
    scroller?.addEventListener("scroll",dismiss);
    window.addEventListener("resize",position);
    return ()=>{
      resize.disconnect();
      scroller?.removeEventListener("scroll",dismiss);
      window.removeEventListener("resize",position);
      if(popup.matches(":popover-open")) popup.hidePopover();
    };
  },[visible,hover]);
  useLayoutEffect(()=>{
    const popup=panel.current;
    if(!popup || !target) return;
    popup.scrollTop=0;
    if(target.keyboard) (popup.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? popup.querySelector("button"))?.focus();
  },[target]);
  if(!visible || !p || !target) return null;
  const label=directFamily(p,value)||modelLabel(p,value);
  return <div className="cx-provider"><div ref={panel} popover="manual" role="menu" aria-label={label+" versions"} className="cx-versions"
      onPointerEnter={()=>cancel(hover)} onPointerLeave={()=>leave(hover)}
      onKeyDown={e=>{
        if(e.key==="Escape" || e.key==="ArrowLeft") {
          e.stopPropagation(); e.preventDefault(); hover.close?.(); target.button.focus(); return;
        }
        const buttons=Array.from(e.currentTarget.querySelectorAll("button"));
        if(e.key==="ArrowUp" || e.key==="ArrowDown") {
          e.preventDefault();
          buttons[(buttons.indexOf(e.target as HTMLButtonElement)+(e.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length]?.focus();
        }
      }}>
      <header><strong>{label}</strong><small>{p.name}</small></header>
      {p.id==="claude" && <button role="menuitemradio" aria-checked={selected===value} onClick={()=>choose(p.id,value)}>
        <span>Auto<small>Follow {label} updates</small></span>{selected===value && <Icon name="check" size={16}/>}
      </button>}
      {rows.map(row=><button key={row.id} role="menuitemradio" data-version={row.id}
        aria-checked={selected===row.id} title={row.id} onClick={()=>choose(p.id,row.id)}>
        <span>{row.version}<small>{row.id}</small></span>
        {row.current ? <em data-current="">Current</em> : !row.listed ? <em>Unverified</em> : null}
        {selected===row.id && <Icon name="check" size={16}/>}
      </button>)}
      {p.id==="deepseek" && rows.length===1 && <footer>Only one ID listed by DeepSeek for this family.</footer>}
      {rows.some(row=>!row.listed) && <footer>Unverified versions may be unavailable on your plan.</footer>}
    </div></div>;
}
