import { navigate } from "../lib/routes";
import { cursorsOn } from "../agentic/AgentCursors";
import { lazy, Suspense, useEffect, useState } from "react";
export const raiseSpaces = [
  ["home","New fundraising chat"],["overview","Fundraising overview"],["company","Company profile and metrics"],
  ["deck","Pitch decks"],["graph","Investor graph"],["pipeline","Investor pipeline"],["dataroom","Data room"],
  ["applications","Applications"],["approvals","Fundraising approvals"],["browser","Research browser"],
  ["console","Fundraising conversations"],["settings","Fundraising agents and permissions"],
] as const;
const Fundraising = lazy(() => import("./Fundraising"));
type Visit = { cursors: boolean; page: string };
type Summary = {target:number|null;committed:number|null;active:number;decks:number;approvals:number};
type Host = {switchyard?:{raiseSummary?:()=>Promise<Summary|null>;raise?:(data: Visit|null)=>Promise<void>}};

const loading = <div className="raise-stage" role="status">Loading fundraising tools…</div>;

export default function Raise({tab}: {tab?:string}) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const page = raiseSpaces.find(([key]) => key === tab)?.[0] ?? "home";
  const visit = (window as unknown as Host).switchyard?.raise;

  // Navigation belongs to the shell. Only start the per-company service here.
  // Keeping the view mounted across tabs preserves the editor and chat state.
  useEffect(() => {
    if (!visit) { setError("Open Switchyard on desktop to use Raise."); return; }
    let current = true;
    const sync = () => {
      void visit({ page, cursors: cursorsOn.get() }).then(() => {
        if (current) { setError(""); setReady(true); }
      }).catch(e => {
        if (current) setError(String(e.message || e));
      });
    };
    sync();
    const stop = cursorsOn.sub(sync);
    return () => { current = false; stop(); };
  }, [visit, page, attempt]);
  useEffect(() => () => { void visit?.(null).catch(() => {}); }, [visit]);

  if (error) return <div className="raise-stage">
    <div role="alert">{error} <button onClick={() => { setError(""); retry(i => i + 1); }}>Retry</button></div>
  </div>;
  if (!ready) return loading;
  return <Suspense fallback={loading}><Fundraising tab={page} /></Suspense>;
}

const money = Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:1});
export function RaiseBrief() {
  const [summary,setSummary] = useState<Summary|null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => {
      if (!document.hidden) void (window as unknown as Host).switchyard?.raiseSummary?.().then(value=>{if(alive)setSummary(value)}).catch(()=>{});
    };
    read();
    const timer = setInterval(read,15000);
    return () => { alive=false; clearInterval(timer); };
  },[]);
  const progress = summary ? money.format(summary.committed ?? 0) + (summary.target ? " of " + money.format(summary.target) : " committed") : "Plan your round";
  const links = [
    ["overview","Fundraising",progress],
    ["deck","Pitch decks",summary?.decks ?? "Open studio"],
    ["pipeline","Active investors",summary?.active ?? "View pipeline"],
    ["approvals","Approvals",summary?.approvals ?? "Review requests"],
  ] as const;
  return <section className="raise-brief" aria-label="Fundraising">
    {links.map(([tab,label,value])=><button key={tab} data-sy-id={"raise."+tab} onClick={()=>navigate({name:"raise",tab})}>
      {label}<strong>{value}<span aria-hidden="true">↗</span></strong>
    </button>)}
  </section>;
}
