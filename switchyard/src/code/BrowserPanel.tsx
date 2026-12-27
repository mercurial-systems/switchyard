import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Globe, RotateCw, X } from "lucide-react";
import { MAC, MOD } from "../os";
import { describe } from "./api";
import "./browser-panel.css";

type Shot={width:number;height:number;image:string;boxes:{x:number;y:number;width:number;height:number;tag:string}[]};
type Props = { projectId: string; active: boolean; entry?:{path:string;seq:number} };
type Page = { instance?:string; entry?:string; url:string; error:string; loading:boolean; back:boolean; forward:boolean };
type Notice = Page & {projectId:string; id:string; shortcut?:string};
type Host = {
  code:(op:"browser",args:object)=>Promise<Shot|undefined>;
  onCodeBrowser:(receive:(notice:Notice)=>void)=>()=>void;
};
const host = (window as unknown as {switchyard?:Host}).switchyard;

export default function BrowserPanel(props:Props) {
  return <Browser key={props.projectId} {...props}/>;
}

function Browser({projectId,active,entry}:Props) {
  const [id] = useState(()=>crypto.randomUUID());
  const [page,setPage] = useState<Page>({url:"",error:"",loading:false,back:false,forward:false});
  const [shot,setShot]=useState<Shot>(),[baseline,setBaseline]=useState<Shot>();
  const [taking,setTaking]=useState(false),[split,setSplit]=useState(50);
  const [diff,setDiff]=useState("");
  const [draft,setDraft] = useState<string>();
  const [message,setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const lastRequest = useRef<number | undefined>(undefined);
  const call = useCallback((action:string,args:object={})=>{
    if (!host) return setMessage("Use the desktop app to open the browser.");
    void host.code("browser",{id,projectId,action,...args}).catch(e=>setMessage(describe(e)));
  },[id,projectId]);
  const local = useCallback((path:string)=>{
    setMessage("");
    setDraft(undefined);
    input.current?.blur();
    call("local",{path});
  },[call]);
  const go = (url:string)=>{
    setMessage("");
    input.current?.blur();
    if (page.entry && page.url===url) local(page.entry);
    else call("navigate",{url});
  };

  useLayoutEffect(()=>{
    const unsubscribe=host?.onCodeBrowser(notice=>{
      if (notice.id!==id || notice.projectId!==projectId) return;
      if (notice.shortcut==="address") input.current?.select();
      else if (notice.shortcut) window.dispatchEvent(new CustomEvent("code:tool",{detail:notice.shortcut}));
      else {
        setPage(notice);
        if (document.activeElement!==input.current) setDraft(undefined);
      }
    });
    return ()=>{ unsubscribe?.(); lastRequest.current=undefined; call("close"); };
  },[call,id,projectId]);

  useLayoutEffect(()=>{
    // Restoring the tool panel after a mode switch should preserve this
    // document, including any in-page edits and the current scroll position.
    if (entry && lastRequest.current!==entry.seq) {
      lastRequest.current=entry.seq;
      local(entry.path);
    }
  },[local,entry?.path,entry?.seq]);

  useLayoutEffect(()=>{
    if (!active) return;
    if (!page.url) input.current?.select();
    function address(e:KeyboardEvent) {
      if ((MAC ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase()==="l") {
        e.preventDefault();
        input.current?.select();
      }
    }
    window.addEventListener("keydown",address);
    return ()=>window.removeEventListener("keydown",address);
  },[active,page.url]);

  // A native view is composited above the renderer. Keep its frame aligned
  // through sidebar resizes and remove it while a dialog covers this panel.
  async function capture(width:number){
    setTaking(true);setMessage("");setDiff("");setShot(undefined);
    try{
      // Native views stop painting while detached. Let the live surface reattach first.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const next=await host?.code("browser",{id,projectId,action:"snapshot",bounds:{width}});
      if(!next)throw Error("Reopen the local preview to capture this page.");
      setShot(next);
      if(baseline?.width===width){
        const pixels=async(s:Shot)=>{
          const img=new Image();img.src=s.image;await img.decode();
          const canvas=document.createElement("canvas");canvas.width=width;canvas.height=s.height;
          const c=canvas.getContext("2d")!;c.drawImage(img,0,0);return c.getImageData(0,0,width,s.height).data;
        };
        const [a,b]=await Promise.all([pixels(baseline),pixels(next)]);
        let different=0;
        for(let i=0;i<a.length;i+=4)if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>16)different++;
        setDiff((different*400/a.length).toFixed(2)+"% changed");
      }
    }catch(e){setMessage(describe(e));}finally{setTaking(false);}
  }
  useLayoutEffect(()=>{setShot(undefined);setBaseline(undefined);},[page.entry]);
  const visible = !shot && active && !!page.url && !page.error && !message;
  useLayoutEffect(()=>{
    const element=area.current;
    if (!visible || !element) return;
    let previous="", frame=0;
    const measure=()=>{
      frame=0;
      const {x,y,width,height}=element.getBoundingClientRect();
      const shown=width>0 && height>0 && !document.querySelector("dialog[open], .cd-tools") &&
        document.elementFromPoint(x+width/2,y+height/2)===element;
      const key=shown ? [x,y,width,height].map(Math.round).join() : "hide";
      if (key===previous) return;
      previous=key;
      if (shown) call("show",{bounds:{x,y,width,height}});
      else call("hide");
    };
    const schedule=()=>{ if (!frame) frame=requestAnimationFrame(measure); };
    const resize=new ResizeObserver(schedule);
    resize.observe(element);
    const mutations=new MutationObserver(schedule);
    mutations.observe(document.body,{childList:true,subtree:true,attributeFilter:["open","hidden"]});
    window.addEventListener("resize",schedule);
    window.addEventListener("transitionend",schedule);
    measure();
    return ()=>{
      cancelAnimationFrame(frame);
      window.removeEventListener("resize",schedule);
      window.removeEventListener("transitionend",schedule);
      resize.disconnect();
      mutations.disconnect();
      call("hide");
    };
  },[call,visible,page.instance]);

  return <section className="code-browser" aria-label="Browser" data-code="browser-panel">
    <form onSubmit={e=>{e.preventDefault();go(draft??page.url);}}>
      <button data-code="browser-back" type="button" disabled={!page.back} aria-label="Back" title={`Back (${MOD}[)`} onClick={()=>call("back")}><ArrowLeft/></button>
      <button data-code="browser-forward" type="button" disabled={!page.forward} aria-label="Forward" title={`Forward (${MOD}])`} onClick={()=>call("forward")}><ArrowRight/></button>
      <button data-code="browser-reload" type="button" disabled={!page.url} aria-label={page.loading?"Stop loading":"Reload"}
        title={page.loading?"Stop loading":"Reload"} onClick={()=>!page.loading && page.entry ? local(page.entry) : call(page.loading?"stop":"reload")}>{page.loading?<X/>:<RotateCw/>}</button>
      {page.entry && <span data-code="browser-offline" title={"Local project preview · "+page.entry}>Offline</span>}
      <input aria-label="Browser address" data-code="browser-address" ref={input} value={draft??page.url}
        placeholder="Enter URL or localhost" spellCheck={false} autoComplete="off" maxLength={8192} inputMode="url"
        onChange={e=>setDraft(e.target.value)} onFocus={e=>e.target.select()}
        onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();setDraft(undefined);setMessage("");e.currentTarget.blur();}}}/>
      <button type="submit" title="Go" aria-label="Go" disabled={!(draft??page.url).trim()}><ArrowRight/></button>
    </form>
    {page.entry&&<div className="sy-sizes">
      {[[390,"Phone"],[768,"Tablet"],[1440,"Desktop"]].map(([width,label])=><button key={width} disabled={page.loading||taking} aria-pressed={shot?.width===width}
        onClick={()=>void capture(Number(width))}>{label}</button>)}
      {shot&&<button onClick={()=>setShot(undefined)}>Live</button>}
    </div>}
    {message && <div className="cb-alert" role="alert">{message}<button aria-label="Dismiss" onClick={()=>{setDraft(undefined);setMessage("");}}><X/></button></div>}
    {shot&&<div className="sy-compare">
      <div className="sy-sizes"><span>{shot.width} × {shot.height}</span>
        <button onClick={()=>{setBaseline(shot);setShot(undefined);}}>Set before</button>
        {baseline&&<button onClick={()=>setBaseline(undefined)}>Clear before</button>}
      </div>
      {baseline?.width===shot.width&&<label>Before · {diff} · After<input type="range" aria-label="Compare before and after" value={split} onChange={e=>setSplit(Number(e.target.value))}/></label>}
      <p>Click the current page image to reference an element in your draft.</p>
      <div style={{position:"relative"}}><img src={shot.image} alt="Current page" onClick={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        const x=Math.floor((e.clientX-rect.left)*shot.width/rect.width),y=Math.floor((e.clientY-rect.top)*shot.height/rect.height);
        const hit=shot.boxes.filter(b=>x>=b.x&&y>=b.y&&x<b.x+b.width&&y<b.y+b.height).sort((a,b)=>a.width*a.height-b.width*b.height)[0];
        window.dispatchEvent(new CustomEvent("sy:reference",{detail:{projectId,text:"Preview "+page.entry+" ("+shot.width+"×"+shot.height+"), "+(hit?.tag||"element")+" at ("+x+", "+y+")"}}));
      }}/>
      {baseline?.width===shot.width&&<img alt="Before" src={baseline.image} style={{position:"absolute",inset:0,clipPath:"inset(0 "+(100-split)+"% 0 0)",pointerEvents:"none"}}/>}</div>
    </div>}
    <div className="cb-surface" ref={area} hidden={!!shot}>
      {!page.url || page.error ? <div className="cb-intro">
        <Globe size={30} strokeWidth={1.4}/>
        {page.error ? <>
          <strong>Couldn’t open this page</strong>
          <p role="alert">{page.error}</p>
          <button onClick={()=>go(page.url)}>Try again</button>
        </> : <>
          <strong>Open a website</strong>
          <p>{projectId===":web"?"Enter a web address or choose a development server.":"Enter a web address, open a project page or choose a development server."}</p>
          {projectId!==":web" && <button data-code="browser-local" onClick={()=>local("index.html")}>Open index.html<ArrowRight/></button>}
          {[3000,5173,8080].map(port=><button key={port} onClick={()=>go("localhost:"+port)}>localhost:{port}<ArrowRight/></button>)}
        </>}
      </div> : null}
    </div>
  </section>;
}
