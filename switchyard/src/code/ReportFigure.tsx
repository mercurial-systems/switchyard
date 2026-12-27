import {Artwork,artwork} from "./ReportArtwork";
import {memo,useEffect,useId,useRef,useState} from "react";
import {motion,useInView,useReducedMotion} from "motion/react";

const ease=[.22,.76,.2,1] as const;
const settle={duration:.95,ease};
const sweep={duration:3.5,ease:[.4,0,.24,1] as const,repeat:Infinity,repeatDelay:4.5};

// At thumbnail scale, group larger runs into at most eight tracks. The
// adjacent report metrics always show the exact totals.
export const ReportFigure=memo(function ReportFigure({count,label,title,goal,files}:{count:number;label:string;title:string;goal:string;files:string[]}){
  const id=useId();
  const scene=artwork(title,goal,files);
  const rails=scene.kind==="rails";
  const ref=useRef<SVGSVGElement>(null);
  const reduced=useReducedMotion();
  const visible=useInView(ref);
  const [foreground,setForeground]=useState(!document.hidden);
  useEffect(()=>{
    const sync=()=>setForeground(!document.hidden);
    document.addEventListener("visibilitychange",sync);
    return ()=>document.removeEventListener("visibilitychange",sync);
  },[]);
  const active=visible&&foreground&&!reduced;
  const ink=(key:string)=>`url(#${id}-${key})`;
  const n=Math.min(8,Math.max(1,count||1));
  const tracks=Array.from({length:n},(_,i)=>{
    const dy=(i-(n-1)/2)*Math.min(40,112/Math.max(1,n-1));
    const start=42+Math.abs(dy)*.86;
    const end=start+61+Math.abs(dy)*.57;
    return {y:90+dy,d:`M27 ${90+dy}H${start} C${start+40} ${90+dy} ${end-40} 90 ${end} 90 H207`};
  });
  const digits=String(count).padStart(2,"0");
  const size=Math.min(67,143/digits.length);
  return <motion.svg ref={ref} data-junction={scene.kind} viewBox="0 0 342 180" fill="none" aria-hidden="true"
    initial={reduced?false:"enter"} animate="settled">
    <defs>
      <linearGradient id={id+"-rail"} gradientUnits="userSpaceOnUse" x1="27" x2="207">
        <stop stopColor="#676967"/><stop offset=".52" stopColor="#a9aaa4"/><stop offset="1" stopColor="#faf3e3"/>
      </linearGradient>
      <linearGradient id={id+"-shine"}>
        <stop stopColor="#ffd6a1" stopOpacity="0"/><stop offset=".88" stopColor="#fff5db"/><stop offset="1" stopColor="#fff" stopOpacity="0"/>
      </linearGradient>
      <radialGradient id={id+"-halo"}><stop stopColor="#ffac61" stopOpacity=".55"/><stop offset="1" stopColor="#ff913c" stopOpacity="0"/></radialGradient>
      <clipPath id={id+"-counter"}><rect x="232" y="46" width="110" height="64"/></clipPath>
      <linearGradient id={id+"-type"} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#fffaf1"/><stop offset=".58" stopColor="#f8edda"/><stop offset="1" stopColor="#cfbda7"/>
      </linearGradient>
      <g id={id+"-drawing"}>{!rails&&<Artwork {...scene}/>}</g>
      <mask id={id+"-network"}>
        {!rails?<use href={"#"+id+"-drawing"}/>:tracks.map(({d},i)=><path key={i} d={d} stroke="white" strokeWidth="2"/>)}
        <path d="M207 90H262" stroke="white" strokeWidth="2"/>
      </mask>
    </defs>
    <g transform="translate(-8 0) scale(.85 1)">
    {!rails?<use href={"#"+id+"-drawing"}/>:tracks.map(({d,y},i)=><g key={i}>
      <motion.circle cx="24" cy={y} r="2.7" stroke="#c8c6ba" fill="#101010"
        variants={{enter:{opacity:0},settled:{opacity:1}}} transition={{duration:.3,delay:i*.055}}/>
      <motion.path data-track="" d={d} stroke={ink("rail")} strokeWidth="1.25"
        variants={{enter:{pathLength:0},settled:{pathLength:1}}} transition={{...settle,delay:i*.055}}/>
    </g>)}
    <motion.path d="M207 90H262" stroke="#eeb574" strokeWidth="1.6"
      variants={{enter:{pathLength:0},settled:{pathLength:1}}} transition={{duration:.48,delay:.76+n*.055,ease}}/>
    <motion.g variants={{enter:{opacity:0},settled:{opacity:1}}} transition={{duration:.4,delay:1+n*.055}}>
      <circle cx="266" cy="90" r="24" fill={ink("halo")}/>
      <circle cx="266" cy="90" r="8" stroke="#ffbd77" strokeOpacity=".45"/>
      <circle cx="266" cy="90" r="4" fill="#ffd39e"/>
    </motion.g>
    {active&&<g mask={ink("network")}>
      <motion.rect data-glint="" width="67" height="180" fill={ink("shine")} initial={{x:-72}}
        animate={{x:304}} transition={{...sweep,delay:1.5}}/>
    </g>}
    </g>
    <g clipPath={ink("counter")} fontFamily="var(--sans,system-ui)" fontWeight="550" fontSize={size}
      textAnchor="middle" style={{fontVariantNumeric:"tabular-nums"}}>
      {digits.split("").map((digit,i)=>
        <motion.text key={i} x={284+(i-(digits.length-1)/2)*size*.59} y={79+size*.35} fill={ink("type")}
          variants={{enter:{opacity:0,y:60},settled:{opacity:1,y:0}}}
          transition={{delay:.76+i*.075,duration:.8,ease:[.2,.82,.24,1]}}>{digit}</motion.text>)}
    </g>
    <motion.text x="285" y="130" fill="#efbd83" textAnchor="middle" fontSize="11" fontWeight="500"
      letterSpacing="2.3" fontFamily="var(--mono,monospace)" variants={{enter:{opacity:0},settled:{opacity:1}}}
      transition={{delay:1,duration:.58}}>{label}</motion.text>
  </motion.svg>;
});
