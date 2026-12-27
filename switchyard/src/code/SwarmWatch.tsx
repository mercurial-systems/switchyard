import {useState,useEffect,type CSSProperties} from "react";
import {createPortal} from "react-dom";
import {Character} from "../components/Character";
import {characterFor,hash} from "../lib/characters";
import {code,type Detail} from "./api";
import "./swarm-watch.css";

type Job=NonNullable<Detail["swarm"]>["nodes"][number];

export function WatchButton({on,toggle}:{on:boolean;toggle:()=>void}) {
  const label=on?"Hide swarm agents":"Show swarm agents";
  return <button className="sw-eye" data-code="watch" aria-label={label} title={label} aria-pressed={on} onClick={toggle}>
    👀<svg viewBox="0 0 32 26" aria-hidden="true">
      <path pathLength="1" d="M3 23 14 13 13 16 29 3"/>
      <path pathLength="1" d="M3 23 14 13 13 16 29 3"/>
    </svg>
  </button>;
}

type Sample=NonNullable<Awaited<ReturnType<typeof code.workerPreview>>>;
type Tokens=Awaited<ReturnType<typeof import("./previewSyntax").colorize>>;

function Source({sample}:{sample:Sample}) {
  const [paint,setPaint]=useState<{sample:Sample;tokens:Tokens}>();
  useEffect(()=>{
    let stale=false;
    void import("./previewSyntax").then(m=>m.colorize(sample.file,sample.text)).then(tokens=>{
      if(!stale && tokens) setPaint({sample,tokens});
    }).catch(()=>{}); // Plain source remains visible if a grammar is unavailable.
    return ()=>{stale=true;};
  },[sample]);
  const tokens=paint?.sample===sample?paint.tokens:undefined;
  return <pre className="sw-source">{sample.text.split("\n").map((line,i)=>{
    const number=sample.first+i, active=number===sample.line;
    return <span className={"sw-row"+(active?" sw-edited":"")} key={number}>
      <span aria-hidden="true" className="sw-number">{number}</span>
      <code key={line}>{tokens?.[i]?.length?tokens[i].map((t,k)=><span key={k} style={{color:t.color}}>{t.content}</span>):line}
        {active&&<i aria-hidden="true"/>}</code>
    </span>;
  })}</pre>;
}

function Preview({id,job,anchor,project,accent}:{id:string;job:Job;anchor:HTMLElement;project:string;accent:string}) {
  const [sample,setSample]=useState<Sample|null>(null);
  const [,resize]=useState(0);
  const worker=job.previewKey;
  useEffect(()=>{
    if(!worker) return;
    let gone=false,timer:number;
    async function refresh(key:string) {
      const next=document.hidden?null:await code.workerPreview(id,key).catch(()=>null);
      if(gone) return;
      setSample(old=>old?.file===next?.file&&old?.text===next?.text&&old?.line===next?.line&&old?.first===next?.first&&old?.total===next?.total?old:next);
      timer=window.setTimeout(()=>void refresh(key),document.hidden?1200:job.role==="worker"?350:850);
    }
    void refresh(worker);
    return ()=>{gone=true;window.clearTimeout(timer);};
  },[id,worker,job.role]);
  useEffect(()=>{
    const reposition=()=>resize(v=>v+1);
    const stage=anchor.closest(".sw-stage");
    stage?.addEventListener("scroll",reposition);
    window.addEventListener("resize",reposition);
    return ()=>{stage?.removeEventListener("scroll",reposition);window.removeEventListener("resize",reposition);};
  },[anchor]);
  const box=anchor.getBoundingClientRect();
  const zoom=parseFloat(getComputedStyle(document.documentElement).zoom)||1;
  const width=Math.min(600,window.innerWidth/zoom-28);
  const left=Math.max(14,Math.min((box.x+box.width/2)/zoom-width/2,window.innerWidth/zoom-width-14));
  const top=box.bottom/zoom+9;
  const files=job.files??[];
  const status=job.role==="lead"?"Coordinating":job.role==="reviewer"?"Reviewing":job.role==="planner"?"Planning":sample?.line?"Editing":"Working";
  return createPortal(<div className="sw-peek" role="tooltip" style={{left,top,width,maxHeight:window.innerHeight/zoom-top-10,"--accent":accent} as CSSProperties}>
    <div className="sw-head"><b>{job.displayName||job.team||job.role}</b><span>{status}</span></div>
    <div className="sw-path"><span>{project}</span><i>›</i><strong>{sample?.file??(files.length?"Assigned files":"Project plan")}</strong></div>
    {sample?<Source sample={sample}/>:<div className="sw-pending">
      <p>{job.title}</p>
      {files.slice(0,5).map(f=><div key={f}><span>⌑</span>{f}</div>)}
      {files.length>5&&<small>+{files.length-5} more</small>}
    </div>}
    <div className="sw-status"><span>{sample?(sample.line?"Latest saved edit":"File snapshot"):job.role==="lead"?"Waiting for team files":files.length?"Waiting for source":"Preparing assignments"}</span>
      {sample?<span>{sample.line?"Ln "+sample.line+" · ":""}{sample.total} lines</span>:files.length>0&&<span>{files.length} assigned</span>}</div>
  </div>,document.body);
}
function Agent({id,job,project}:{id:string;job:Job;project:string}) {
  const [anchor,show]=useState<HTMLElement|null>(null);
  const name=job.displayName||job.team||job.role;
  const key=job.role+"-"+(job.id||job.team||job.role);
  const cast=characterFor({id:key,title:job.role,department:key,level:job.role==="lead"?"manager":"employee"});
  return <button className="sw-agent" style={{"--beam":cast.color,"--offset":-(hash(key)%5000)+"ms"} as CSSProperties}
    onMouseEnter={e=>show(e.currentTarget)} onMouseLeave={()=>show(null)}
    onFocus={e=>show(e.currentTarget)} onBlur={()=>show(null)} onKeyDown={e=>{if(e.key==="Escape") show(null);}}
    aria-label={name+" · "+job.title}>
    <Character c={cast} mood={job.role==="reviewer"?"review":"busy"} size={36}/>
    <span className="sw-pointer" aria-hidden="true">
      <svg viewBox="0 0 18 20"><path d="M2 2 16 12 9 13 6 18Z" fill="currentColor" stroke="#121212" strokeLinejoin="round"/></svg>
      <span>{name}</span>
    </span>
    {anchor&&<Preview id={id} job={job} anchor={anchor} project={project} accent={cast.color}/>}
  </button>;
}

export function SwarmWatch({detail,project}:{detail:Detail;project:string}) {
  const swarm=detail.swarm;
  if(!swarm) return null;
  const live=swarm.nodes.filter(n=>n.status==="running"&&n.role!=="checks");
  if(!live.length) return null;
  return <section className="sw-stage" aria-label="Live swarm agents">
    {live.map(n=><Agent key={[n.role,n.team,n.id].join("/")} job={n} project={project} id={detail.id}/>)}
  </section>;
}
