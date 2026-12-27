import { useId } from "react";

// Small line illustrations share the same stroke weight and tinted glass fill.
export function Artwork({ kind }: { kind: "deck" | "targets" | "prep" | "onboard" }) {
    const id = useId();
    const fill = 'url(#' + id + ')';
    return <svg className="workflow-art" width="78" height="56" viewBox="0 0 78 56" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
        <defs><linearGradient id={id} x2="0.8" y2="1">
            <stop stopColor="currentColor" stopOpacity=".75"/>
            <stop offset="1" stopColor="currentColor" stopOpacity=".07"/>
        </linearGradient></defs>
        {kind === "deck" && <g transform="rotate(-9 38 28)">
            {[0,1,2].map(i=><g key={i} transform={`translate(${i*5} ${12-i*5})`}>
                <rect x="7" y="6" width="48" height="31" rx="4" fill="#1d1c34"/>
                <rect x="7" y="6" width="48" height="31" rx="4" fill={fill} opacity={.35+i*.3}/>
            </g>)}
            <path d="M24 17h13m-13 5h8M43 31v-6m5 6V21m5 10V16" strokeWidth="2"/>
        </g>}
        {kind === "targets" && <g>
            <path d="m10 34 17-23 15 17 19-17 7 26-26-9-14 17-18-11 32-6" opacity=".6"/>
            {[[10,34,5],[27,11,5],[42,28,10],[61,11,4],[68,37,5],[28,45,4]].map(([x,y,r])=><g key={x}>
                <circle cx={x} cy={y} r={r} fill="#162534"/><circle cx={x} cy={y} r={r} fill={fill}/>
            </g>)}<circle cx="42" cy="28" r="3" fill="currentColor"/>
        </g>}
        {kind === "prep" && <g transform="rotate(7 40 28)">
            <rect x="13" y="9" width="49" height="38" rx="6" fill={fill}/>
            <path d="M13 20h49M25 5v9m25-9v9" strokeWidth="2"/>
            <path d="M22 28h3m7 0h3m7 0h3m-23 9h3m7 0h3" strokeWidth="3"/>
            <circle cx="57" cy="38" r="12" fill="#372834"/><path d="M57 31v7l5 3"/>
        </g>}
        {kind === "onboard" && <g>
            <path d="M10 49h58M15 49V24l15-5v30M30 49V12l20-7v44M50 25l13 5v19" fill={fill}/>
            <path d="M21 29v14m4-15v15m12-24v3m6-5v3m-6 8v3m6-5v3m-6 8v3m6-5v3m13-4v10" strokeWidth="2"/>
        </g>}
    </svg>;
}
