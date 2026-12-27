import {useEffect,useState} from "react";
import {connections,type Conn,type Organization} from "../lib/connections";
import "./organization.css";

export function OrganizationPicker({app,disabled}:{app:Conn;disabled:boolean}){
  const [expanded,setExpanded]=useState(!app.organization);
  const [rows,setRows]=useState<Organization[]>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [attempt,retry]=useState(0);
  const {id,connectedAt,enabled}=app;
  useEffect(()=>{
    if(!enabled||!expanded||disabled)return;
    let live=true;
    setError("");setRows(undefined);
    connections.organizations(app).then(items=>{
      if(live)setRows(items);
    },()=>{if(live)setError("Couldn’t load organizations.");});
    return ()=>{live=false;};
  },[expanded,id,connectedAt,enabled,attempt,disabled]);
  async function select(choice:Organization){
    setSaving(true);setError("");
    try{await connections.organizations(app,choice.id);setExpanded(false);}
    catch{setError("Check access and try again.");}finally{setSaving(false);}
  }
  if(!enabled)return null;
  return <section className="sy-org" aria-label={app.name+" organization"}>
    <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)} disabled={saving||disabled}>
      <strong>{app.name}</strong><span>{app.organization?.name??"Choose organization"}</span>
      <small>{app.changes?"Changes need approval":"Read only"}</small><span>{expanded?"⌃":"⌄"}</span>
    </button>
    {expanded && <div>
      <p>Default organization for {app.name} on this Mac. {app.changes?"":"To provision resources, turn on Allow changes in Connections."}</p>
      {error?<button type="button" onClick={()=>retry(n=>n+1)}>{error} Retry</button>:
        !rows?<p role="status">Loading organizations…</p>:!rows.length?<p>No organizations available.</p>:
        rows.map(row=><button type="button" disabled={disabled||saving} key={row.id}
          aria-pressed={app.organization?.id===row.id} onClick={()=>void select(row)}>
          <strong>{row.name}</strong><small>{row.id}</small><span>{row.plan}</span>
        </button>)}
    </div>}
  </section>;
}
