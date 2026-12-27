import { Character } from "../components/Character";
import { characterFor } from "../lib/characters";
import type { Detail } from "./api";
import "./finish.css";

const cast=["Design","Growth","Engineering","Sales","Support"].map((department,i)=>
  characterFor({id:"orbit-"+i,department,title:"Builder",level:"employee"}));

export function SwarmMark(){
  return <span className="orbit-mark" aria-hidden="true">
    {cast.map((c,i)=><span key={i} style={{animationDelay:-i*.92+"s"}}><Character c={c} mood="busy" size={14}/></span>)}
  </span>;
}

import {motion,useReducedMotion} from "motion/react";
import {useState,type ReactNode} from "react";
import {Layers,RotateCcw} from "lucide-react";
import {Markdown} from "../components";
import {ReportFigure} from "./ReportFigure";
import {ReportFigure as OriginalFigure} from "./OriginalFigure";

const reportStyles=[
  {id:"original",name:"Original 3D"},
  {id:"motion",name:"Motion · Task artwork"},
  {id:"mix",name:"Mix by report"}
] as const;
const preference="switchyard.code.reportStyle";
function preferredStyle(){
  try{return reportStyles.find(style=>style.id===localStorage.getItem(preference))?.id??"original";}
  catch{return "original";}
}

function presentation(text:string,goal:string){
  let body=text.replace(/^\*\*Final report\*\*\s*\n+/i,"").trim();
  if(goal && body.startsWith(goal+"\n")) body=body.slice(goal.length).trim();
  const note="Based on saved session activity. No new checks or edits were run.";
  const saved=body.endsWith(note);
  if(saved) body=body.slice(0,-note.length).trim();
  const excerpt=body.startsWith("The previous report produced no file changes.\n\nSaved worker excerpt\n\n");
  if(excerpt){
    body=body.split("\n\n").slice(2).join("\n\n").replace(/^(?:#+\s*)?(?:\*\*)?FINAL REPORT(?:\*\*)?\s*\n+/i,"");
    if(body.length>420 && !/[.!?…]$/.test(body)) body=body.trimEnd()+"…";
  }
  const heading=body.match(/^#{1,3}\s+([^\n]{2,72})\n/);
  if(heading && !/^(?:continue|resume|final report|summary|what changed|done|verification|try it)\b/i.test(heading[1]) &&
     heading[1].trim().toLowerCase()!==goal.trim().toLowerCase()){
    return {body:body.slice(heading[0].length).trim(),project:heading[1].replaceAll("**",""),excerpt,saved,note};
  }
  const project=body.match(/^([\p{L}\d][\p{L}\d ’'._-]{1,48}), (?:a|an|the)\b/iu)?.[1];
  return {body:body||goal,project,excerpt,saved,note};
}

export function Finish({detail,text,onOpen,onReview,onBrowse,children}:{detail:Detail;text:string;onOpen:(path:string)=>void;onReview:()=>void;onBrowse?:(path:string)=>void;children:ReactNode}){
  const reduced=useReducedMotion();
  const reveal=(delay:number)=>({
    initial:reduced?false as const:{opacity:0,y:10},
    animate:{opacity:1,y:0},
    transition:{duration:.52,delay,ease:[.16,.82,.26,1] as const}
  });
  const [style,setStyle]=useState(preferredStyle);
  const [play,replay]=useState(0);
  const {files,goal,actions,seconds}=detail.report!;
  const {body,project,excerpt,saved,note}=presentation(text,goal);
  const game=/\b(game|playable|simulation|simulator|orbital|astronomy)\b/i.test(goal+" "+body.slice(0,160));
  const ui=files.some(f=>/\.(tsx|jsx|css|html|vue|svelte)$/.test(f));
  const kind=game?"orbit":ui?"layers":"core";
  const seed=[goal,...files].join("").split("").reduce((a,v)=>(a*31+v.charCodeAt(0))>>>0,7);
  const original=style==="original"||(style==="mix"&&seed%2===0);
  const merged=detail.swarm?.nodes.filter(n=>n.status==="merged").length;
  const applied=detail.swarm?.phase==="Applied";
  const subjects=detail.swarm?.nodes.filter(n=>n.role==="worker" && n.status==="merged").map(n=>n.displayName).filter(Boolean);
  const title=(applied && detail.swarm?.delivery?.title) || project ||
    (detail.swarm && !applied ? "Work in progress" : subjects?.length===1 ? subjects[0] :
      game?"Game update":ui?"Web application":files.length===1?files[0].split("/").pop():"Project update");
  const delivery=detail.swarm?.delivery;
  const legacy=delivery?.legacy && applied;
  const story=legacy ? body.replace(/^Applied \d+ files from \d+ assignments\. /,"").replace(/\n\nChecks: /,"\n\n### Verification\n\n") : body;
  const staticEntry=files.includes("index.html") && !files.some(f=>/(?:package\.json|\.tsx?$|\.jsx$|\.vue$|\.svelte$)/.test(f));
  const metrics=[
    seconds>0 && (seconds<60?seconds+"s":Math.floor(seconds/60)+"m "+seconds%60+"s"),
    merged?merged+" assignments merged":actions>0 && actions+" tool actions",
    files.length>0 && files.length+(files.length===1?" file":" files")
  ].filter(Boolean);
  return <article className="turn-finish ct-reply" aria-label="Turn report" data-kind={kind}>
    <div className="tf-scene">
      <header key={play}>
        <figure aria-hidden="true" className={original?"tf-original":"tf-motion"}>
          {original?<OriginalFigure kind={kind} seed={seed} play={play}/>:<ReportFigure title={title||""} goal={goal} files={files} count={merged||files.length||actions}
          label={merged?"MERGED":files.length?(files.length===1?"FILE":"FILES"):actions===1?"ACTION":"ACTIONS"}/> }
        </figure>
        <motion.div {...reveal(0)} className="tf-kicker">Final report</motion.div>
        <motion.h2 {...reveal(.08)}>{title}</motion.h2>
        {!!metrics.length && <motion.div {...reveal(.17)} className="tf-meta">{metrics.join("   ·   ")}</motion.div>}
      </header>
      <motion.div {...reveal(.22)} className="tf-story">
        {excerpt && <small>Saved worker excerpt · Partial record</small>}
        <Markdown card={detail.events.findLast(e=>e.type==="assistant")?.card ?? detail.report?.card} text={story} onLink={onOpen}/>
        {legacy && !!delivery.steps?.length && <Markdown text={"### Try it\n\n"+delivery.steps.map((s,i)=>(i+1)+". "+s).join("\n")} onLink={onOpen}/>}
        {staticEntry && onBrowse && (!detail.swarm || applied) && <button className="tf-preview" onClick={()=>onBrowse("index.html")}>Open in Browser ↗</button>}
        {saved && <aside>{note}</aside>}
      </motion.div>
      {files.length>0 && <footer>{files.slice(0,3).map(f=><button key={f} title={f} onClick={()=>onOpen(f)}>{f.split("/").pop()}</button>)}
        <button onClick={onReview}>View changes ↗</button></footer>}
    </div>
    <div className="tf-controls">{children}
      <label className="tf-style" title={"Report style · "+reportStyles.find(option=>option.id===style)?.name}>
        <Layers size={14} aria-hidden="true"/>
        <select aria-label="Report style" value={style} onChange={e=>{
          const next=reportStyles.find(option=>option.id===e.target.value);
          if(!next)return;
          setStyle(next.id);
          try{localStorage.setItem(preference,next.id);}catch{}
        }}>
          {reportStyles.map(option=><option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </label>
      <button aria-label="Replay report animation" title="Replay animation" onClick={()=>replay(n=>n+1)}><RotateCcw size={14}/></button></div>
  </article>;
}
