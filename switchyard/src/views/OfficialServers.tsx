import {memo, useMemo, useRef, useState} from "react";
import {Search, X, ChevronDown, Check} from "lucide-react";
import type {App, ConnState} from "../lib/connections";
import {appIcon} from "../lib/appIcons";

// Only reviewed catalog destinations with an MCP handshake and supported sign-in.
// Never turn registry text or a name match into an authorization destination.
const hosts:Record<string,string>={
  airtable:"mcp.airtable.com", amplitude:"mcp.amplitude.com", atlassian:"mcp.atlassian.com",
  attio:"mcp.attio.com", calendly:"mcp.calendly.com", canva:"mcp.canva.com",
  clickup:"mcp.clickup.com", cloudflare:"mcp.cloudflare.com", datadog:"mcp.datadoghq.com",
  exa:"mcp.exa.ai", firecrawl:"mcp.firecrawl.dev", github:"api.githubcopilot.com",
  gitlab:"gitlab.com", granola:"mcp.granola.ai", huggingface:"huggingface.co",
  intercom:"mcp.intercom.com", linear:"mcp.linear.app", mercury:"mcp.mercury.com",
  mixpanel:"mcp.mixpanel.com", monday:"mcp.monday.com", neon:"mcp.neon.tech",
  notion:"mcp.notion.com", perplexity:"api.perplexity.ai", pipedrive:"mcp.pipedrive.ai",
  posthog:"mcp.posthog.com", sentry:"mcp.sentry.dev", stripe:"mcp.stripe.com",
  supabase:"mcp.supabase.com", webflow:"mcp.webflow.com", zapier:"mcp.zapier.com",
};
const normalize=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
type Props={st:ConnState; initialQuery:string; choose:(app:App,index:number)=>void; manage:(id:string)=>void};

export default function OfficialServers({st,initialQuery,choose,manage}:Props){
  const [q,setQ]=useState(initialQuery);
  const [category,setCategory]=useState("");
  const input=useRef<HTMLInputElement>(null);
  const entries=useMemo(()=>st.catalog.flatMap(app=>{
    if(app.closed || !Object.hasOwn(hosts,app.id))return [];
    const host=hosts[app.id];
    const index=app.ways.findIndex(w=>w.host===host && (w.kind==="approve"||w.kind==="open")
      && !w.command && !w.app && !w.ask.length && !w.env.length);
    if(index<0)return [];
    const categoryName=st.categories.find(([id])=>id===app.cat)?.[1]??"";
    const key=normalize([app.name,app.id,categoryName,host,app.blurb,app.id==="atlassian"?"jira confluence":""].join(" "));
    const connection=st.items.find(c=>c.catalogId===app.id && c.way.kind!=="local");
    return [{app,host,index,key,connection}];
  }).sort((a,b)=>a.app.name.localeCompare(b.app.name)),[st.catalog,st.categories,st.items]);
  const categories=useMemo(()=>st.categories.filter(([id])=>entries.some(e=>e.app.cat===id)),[entries,st.categories]);
  const words=normalize(q).split(" ");
  const rows=new Set(entries.filter(e=>(!category||e.app.cat===category)&&words.every(w=>e.key.includes(w))));
  function clear(){setQ("");input.current?.focus();}
  return <section className="hosted-directory" aria-label="Official MCP servers">
    <header><h2>Official MCP servers</h2><span role="status">{rows.size} of {entries.length} hosted</span></header>
    <div className="hosted-filters">
      <div className="hosted-search"><Search size={18}/>
        <input ref={input} type="search" autoComplete="off" spellCheck={false} value={q} aria-label="Search hosted MCP servers"
          placeholder="Search by app, domain or task" onChange={e=>setQ(e.target.value)}
          onKeyDown={e=>{if(e.key==="Escape"&&q){e.preventDefault();e.stopPropagation();clear();}}}/>
        {q&&<button aria-label="Clear search" onClick={clear}><X size={16}/></button>}
      </div>
      <label><select aria-label="Server category" value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">All categories</option>{categories.map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select><ChevronDown size={15}/></label>
    </div>
    <div className="hosted-grid">{entries.map(entry=><Server hidden={!rows.has(entry)} key={entry.app.id} entry={entry} choose={choose} manage={manage} readOnly={st.readOnly}/>)}</div>
    {!rows.size&&<div className="hosted-empty"><Search size={22}/><h3>No matching hosted servers</h3>
      <button className="sp-btn" onClick={()=>{setCategory("");clear();}}>Reset filters</button></div>}
  </section>;
}
const Server=memo(function Server({entry,choose,manage,readOnly,hidden}:Pick<Props,"choose"|"manage">&{
  entry:{app:App;host:string;index:number;connection?:ConnState["items"][number]};readOnly:boolean;hidden:boolean;
}){
  const {app,host,index,connection}=entry;
  const icon=appIcon(app.id);
  const ready=connection?.enabled&&connection.status==="ok";
  return <article hidden={hidden} data-server={app.id}>
    <span className="hosted-icon">{icon?<img width="30" height="30" decoding="async" alt="" src={icon}/>:app.name[0]}</span>
    <div><h3>{app.name}</h3><small>{host}</small></div>
    <button className="sp-btn" disabled={!connection&&readOnly} onClick={()=>connection?manage(connection.id):choose(app,index)}>
      {ready&&<Check size={14}/>}{connection?"Manage":"Connect"}</button>
    <p>{app.blurb}</p>
  </article>;
});
