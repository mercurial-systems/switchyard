import { memo, useId, useLayoutEffect, useRef } from "react";

// A single 1280×720 composition for the editor, thumbnails, print and PPTX.
const Sculpture = memo(function Sculpture({ twist }: { twist: number }) {
    const id = useId().replace(/[^a-z0-9]/gi, "");
    return <svg aria-hidden="true" viewBox="-480 -480 960 960" width="960" height="960" style={{position:"absolute",left:twist===3?165:505,top:twist===3?4:-120}}>
        <defs>
            <linearGradient id={id} x1="0" x2="1" y1="0" y2="1">
                {["#bddfff","#316aff","#081f91","#699fff","#123bef","#030927"].map((color,i)=><stop key={color} offset={i/5} stopColor={color}/>)}
            </linearGradient>
        </defs>
        <g transform={`rotate(${twist*42-30})`}>
            {Array.from({length:76},(_,i)=>{
                const u=i/75, a=u*Math.PI*2;
                return <ellipse key={i} cx={146*Math.cos(a)} cy={138*Math.sin(a)} rx={180+38*Math.cos(a*twist)} ry={68+25*Math.sin(a*2)}
                    transform={`rotate(${u*180*twist} ${146*Math.cos(a)} ${138*Math.sin(a)})`}
                    fill="#061353" fillOpacity=".075" stroke={`url(#${id})`} strokeWidth={1.25+u*1.7}/>;
            })}
        </g>
    </svg>;
});

function Copy({ value, x, y, w, h, size, tone="#f6f8ff", weight=500 }: {
    value:string; x:number; y:number; w:number; h:number; size:number; tone?:string; weight?:number;
}) {
    const ref=useRef<HTMLDivElement>(null);
    useLayoutEffect(()=>{
        const el=ref.current!;
        let px=size;
        el.style.fontSize=px+"px";
        while ((el.scrollHeight>h || el.scrollWidth>w) && px>12) {
            px-=2;
            el.style.fontSize=px+"px";
        }
    },[size,w,h,value]);
    return <div ref={ref} data-rw-slot="" style={{position:"absolute",left:x,top:y,width:w,maxHeight:h,fontSize:size,fontWeight:weight,
        color:tone,lineHeight:size>=48?1.055:1.32,letterSpacing:size>=48?"-.046em":size<20?".075em":"-.012em",
        whiteSpace:"pre-line",overflowWrap:"anywhere",textWrap:"balance"}}>{value}</div>;
}

export function Cobalt({id,copy,className,fixedSize}:{id:string;copy:Record<string,string>;className?:string;fixedSize?:boolean}) {
    const outer=useRef<HTMLDivElement>(null);
    const inner=useRef<HTMLDivElement>(null);
    useLayoutEffect(()=>{
        if(fixedSize) return;
        const resize=()=>{inner.current!.style.transform=`scale(${outer.current!.clientWidth/1280})`;};
        const observer=new ResizeObserver(resize);
        observer.observe(outer.current!);
        resize();
        return ()=>observer.disconnect();
    },[fixedSize]);
    const blue="#82afff", gray="#bbc7df";
    function text(key:string,x:number,y:number,w:number,h:number,size:number,tone?:string,weight?:number) {
        return <Copy value={copy[key]??""} {...{x,y,w,h,size,tone,weight}}/>;
    }
    const rule=(y:number)=><div style={{position:"absolute",left:76,right:76,top:y,height:1,background:"#31405d"}}/>;
    const hero=id==="cover"||id==="focus";
    return <div className={className} ref={outer} style={{position:"relative",overflow:"hidden",aspectRatio:"16/9",width:fixedSize?1280:"100%"}}>
        <div ref={inner} style={{position:"absolute",left:0,top:0,transformOrigin:"top left",width:1280,height:720,overflow:"hidden",fontFamily:"Arial, sans-serif",textAlign:"left",
            background:"radial-gradient(ellipse at 86% 72%,#0a1b47 0%,#04091a 31%,#020408 65%)"}}>
            {(hero||id==="close"||id==="signal")&&<Sculpture twist={id==="cover"?1:id==="focus"?2:id==="close"?3:4}/>}
            {id==="close"&&<div style={{position:"absolute",inset:0,background:"linear-gradient(#020408 30%,#020408ed 48%,transparent 85%)"}}/>}
            {text("label",76,52,1010,32,17,blue,600)}
            {hero?<>{text("title",72,173,603,235,id==="cover"?98:72)}
                {text("body",76,429,578,226,29,gray,400)}</>:
            id==="signal"?<>{text("value",67,138,595,164,148,blue)}{text("title",74,320,585,127,51)}
                {text("body",76,465,570,144,26,gray,400)}{text("source",76,640,1110,55,16,gray)}</>:
            id==="close"?<>{text("title",72,116,1125,174,81)}{text("body",76,304,1100,117,29,gray)}</>:
            <>{text("title",72,119,1135,167,72)}{rule(310)}
                {id==="sequence"?[1,2,3].map((i)=><div key={i} style={{position:"absolute",left:76+(i-1)*384}}>
                    <div style={{position:"absolute",top:295,width:32,height:32,borderRadius:16,background:"#1d4ce3",border:"6px solid #081733"}}/>
                    <div style={{position:"absolute",top:353,color:blue,fontSize:21}}>0{i}</div>
                    {text("step"+i,0,411,347,95,36)}{text("detail"+i,0,518,337,154,24,gray,400)}
                </div>):<>
                    {text("left",70,342,530,143,126,blue)}{text("right",652,342,536,143,126)}
                    {text("first",76,504,510,104,27,gray)}{text("second",658,504,522,104,27,gray)}
                    {rule(626)}{text("source",76,645,1126,54,16,gray)}
                </>}
            </>}
        </div>
    </div>;
}
