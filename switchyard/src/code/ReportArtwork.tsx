import {motion} from "motion/react";

// Keep titles, project paths and content local. Only geometry goes into the SVG.
export function artwork(title:string,goal:string,files:string[]){
  const formats=files.map(path=>path.split(".").pop()?.toLowerCase());
  const has=(extensions:string)=>formats.some(ext=>ext&&extensions.split(" ").includes(ext));
  const subject=(title+" "+goal.slice(0,400)).toLowerCase();
  const kind=has("wav mp3 flac mid aac m4a aiff ogg")?"audio":
    has("mov mp4 webm mkv")?"film":
    /\b(audio|song|music|sound|synth|mixer|daw|podcast)\b/.test(subject)?"audio":
    /\b(video|film|timeline|cinematic|movie)\b/.test(subject)?"film":
    /\b(game|arcade|platformer|gameplay)\b/.test(subject)?"game":
    /\b(website|web app|site|landing page|frontend|dashboard|ui)\b/.test(subject)||has("html css scss vue svelte tsx jsx")?"web":
    has("sql prisma")||/\b(api|database|schema|backend|migration)\b/.test(subject)?"data":
    has("pdf docx pptx")||files.length&&formats.every(ext=>ext==="md"||ext==="txt")?"document":"rails";
  let seed=7;
  for(const c of title+files.slice(0,32).join("|"))seed=(Math.imul(seed,31)+c.charCodeAt(0))>>>0;
  return {kind,seed};
}

type Scene=ReturnType<typeof artwork>;
const gold="#f6bc7a";
const light="#e7e2d8";
const line="#817e78";
const reveal=(delay:number)=>({
  variants:{enter:{opacity:0,y:6},settled:{opacity:1,y:0}},
  transition:{duration:.55,delay,ease:[.18,.8,.27,1] as const}
});
const range=(n:number)=>Array.from({length:n},(_,i)=>i);
export function Artwork({kind,seed}:Scene){
  const noise=(i:number)=>Math.abs(Math.sin(seed%503+i*7.23));
  if(kind==="audio")return <g>
    {range(44).map(i=>{
      const height=3+Math.pow(Math.sin(Math.PI*i/43),.8)*(14+32*noise(i)*noise(i*2+8)+12*Math.sin(i*.41));
      return <motion.path key={i} d={`M${28+i*4} ${90-height}v${height*2}`} stroke={i%11===0?gold:light}
        strokeWidth="2.1" strokeLinecap="round" style={{transformOrigin:"center"}}
        variants={{enter:{scaleY:.01},settled:{scaleY:1}}} transition={{duration:.55,delay:i*.015}}/>;
    })}
  </g>;
  if(kind==="film")return <g>
    {range(3).map(i=><motion.g key={i} {...reveal(.14*i)}>
      <rect x={25+60*i} y="58" width="55" height="64" rx="3" stroke={line}/>
      {range(6).map(j=><path key={j} d={`M${30+60*i+j*8} 64h4m-4 52h4`} stroke={light} strokeWidth="2"/>)}
      <path d={`M${28+60*i} 105l16 -${12+i*4} 8 7 12 -16 12 13`} stroke={i===1?gold:light}/>
    </motion.g>)}
    <path d={`M${90+seed%42} 42v96`} stroke={gold} strokeWidth="2"/>
  </g>;
  if(kind==="game")return <g>
    <path stroke={line} d="M24 124h56v-12h36v12h38v-24h46"/>
    {range(7).map(i=><motion.circle key={i} cx={52+i*21} cy={94-47*Math.sin(Math.PI*i/7)} r={i===seed%7?5:2} fill={gold} {...reveal(i*.1)}/>)}
    <path d="M39 111v-14h12v14zm2 0v6m9-6v6m128-17V54l20 8-20 7" stroke={light} strokeWidth="2"/>
  </g>;
  if(kind==="data")return <g>
    {range(3).map(i=><motion.g key={i} {...reveal(i*.14)}>
      <rect x="47" y={37+i*37} width="132" height="30" rx="6" stroke={line}/>
      <circle cx="61" cy={52+i*37} r="3" fill={gold}/>
      {range(11).map(j=><path key={j} d={`M${87+j*8} ${47+i*37}v10`} stroke={light} opacity={.14+.84*noise(i*11+j)} strokeWidth="3"/>)}
    </motion.g>)}
  </g>;
  const web=kind==="web";
  return <motion.g {...reveal(0)}>
    <rect x={web?35:73} y={web?40:30} width={web?156:90} height={web?100:120} rx="6" stroke={line} strokeWidth="1.4"/>
    {web&&<><path d="M35 58h156" stroke={line}/>{range(3).map(i=><circle key={i} cx={45+i*7} cy="49" r="1.7" fill={i?line:gold}/>)}
      <rect x="134" y="71" width="44" height="55" rx="3" fill={light} fillOpacity=".1"/>
      <circle cx="156" cy="98" r={9+seed%9} stroke={gold}/></>}
    {range(web?4:8).map(i=><motion.path key={i} {...reveal(.12+i*.07)}
      d={`M${web?49:86} ${(web?79:52)+i*11}h${24+noise(i)*37}`} stroke={i===0?gold:light} opacity={i===0?1:.55} strokeWidth={i===0?5:1.6}/>)}
  </motion.g>;
}
