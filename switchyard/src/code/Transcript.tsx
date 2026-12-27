import {SessionMemory,SourceText} from "./SessionMemory";
import {PromptBody,promptSize} from "./PromptFold";
import { Timeline } from "./Timeline";
import {appIcon} from "../lib/appIcons";
import { SwarmMark, Finish } from "./Finish";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, Markdown } from "../components";
import { Character } from "../components/Character";
import { characterFor, type Mood } from "../lib/characters";
import type { Agent } from "../lib/types";
import { code, describe, megaPreflight, type CodeEvent, type RecallRow, type Detail, type Provider, type Recovery } from "./api";
import { accessMessage, models, useModels } from "../lib/models";
import { navigate } from "../lib/routes";
import "./transcript.css";

type Actions = { onOpen: (path: string) => void; onReview: () => void; onBrowse?: (path:string)=>void; onError: (error: unknown) => void };
type Props = Actions & { onRetry?:(model?:string,revision?:string)=>Promise<void>; freeModel?:string; onSignedIn?:()=>void; providerName?:string; onRetarget?:()=>void; detail: Detail; agents: Agent[]; recoveryProvider?: Provider };
type Question = NonNullable<Detail["question"]>;
const assistant = characterFor({id:"switchyard-code",title:"Engineer",department:"engineering",level:"employee"});
const tools: Record<string, [string,string]> = {
  switchyard:["globe","Connection request"],
  build_review:["code","Build review"], delegate_specialist:["agent","Specialist review"], visual_review:["eye","Visual review"],
  recall_context:["search","Read earlier context"],
  search_session:["search","Search session"],
  session_range:["search","Read session messages"],
  browser_check:["globe","Desktop and mobile"], roots:["folder","Workspace"], read_file:["file","Read"], search:["search","Search"],
  list_files:["folder","List files"], edit_file:["pen","Edit"], undo_edit:["back","Undo edit"],
  create_directory:["folder","Create folder"], check_syntax:["code","Check syntax"],
  ask_founder:["message","Question"], run_command:["harness","Command"], command_execution:["harness","Command"], file_change:["pen","File change"],
};

function Speaker({agent,mood,activity,actions}: {agent?: Agent; mood: Mood; activity:CodeEvent[]; actions:Actions}) {
  const [open,setOpen]=useState(false);
  return <>
    <div className="ct-speaker">
      <Character size={28} c={agent ? characterFor(agent) : assistant} mood={mood} title={agent?.title ?? "Coding assistant"}/>
      <b>{agent?.name ?? "Switchyard"}</b>
      {agent && <span>{agent.title}</span>}
      {activity.length>0 && <button className="ct-history" data-code="activity-log" aria-expanded={open}
        onClick={()=>setOpen(value=>!value)} title="Show or hide activity">
        Activity <Icon name={open?"down":"chevron"} size={13}/>
      </button>}
    </div>
    {open && activity.length>0 && <div className="ct-history-items">
      {activity.map((event,i)=>{
        if(event.type==="assistant") return <Markdown key={i} text={event.text} onLink={actions.onOpen}/>;
        if(routine(event)) {
          if(routine(activity[i-1]) && activity[i-1].agentId===event.agentId) return null;
          let end=i+1;
          while(routine(activity[end]) && activity[end].agentId===event.agentId) end++;
          if(end>i+1) return <ConnectionCalls key={i} calls={activity.slice(i,end)}/>;
        }
        return <Tool key={i} event={event} {...actions}/>;
      })}
    </div>}
  </>;
}

// Keep a single response per tool-using turn. Do not mount tool output or
// parse streaming Markdown while the provider is still producing its reply.
function replies(events:CodeEvent[],active:boolean) {
  const result=new Map<number,CodeEvent[]>();
  let steps:CodeEvent[]=[], reply=-1, start=-1;
  function close() {
    if(start<0) return;
    if(!steps.some(event=>event.type==="tool")) {
      // Imported conversations can contain consecutive assistant messages.
      for(let i=start;i<=reply;i++) if(events[i].type==="assistant") result.set(i,[]);
    } else if(reply<0) result.set(start,steps);
    else result.set(reply,steps.filter(event=>event!==events[reply]));
  }
  events.forEach((event,i)=>{
    if(event.type==="user" && !event.inTurn) {
      close();
      steps=[]; reply=start=-1;
    }
    if(event.type!=="assistant" && event.type!=="tool") return;
    if(start<0) start=i;
    if(event.type==="assistant") reply=i;
    steps.push(event);
  });
  if(!active) close();
  return result;
}

function Working({agent}:{agent?:Agent}) {
  return <div className="ct-working" role="status">
    <Character size={38} c={agent ? characterFor(agent) : assistant} mood="busy" title={agent?.name ?? "Switchyard"}/>
    <span className="ct-thinking" aria-hidden="true"><i/><i/><i/></span>
    <span className="sr-only">Working</span>
  </div>;
}

function Copy({text,onError}: Pick<Actions,"onError"> & {text:string}) {
  const [copied,setCopied] = useState(false);
  return <button className="ct-copy" title={copied?"Copied":"Copy message"} aria-label={copied?"Copied":"Copy message"}
    onClick={()=>navigator.clipboard.writeText(text).then(()=>{
      setCopied(true); setTimeout(()=>setCopied(false),1400);
    }).catch(onError)}><Icon name={copied?"check":"copy"} size={15}/></button>;
}

// These are the exact strings replaced by the workspace tool, not an estimate
// of the entire Git diff (the project may have had changes before this turn).
function replacement(event:CodeEvent) {
  if (event.name!=="edit_file" || event.status!=="completed") return;
  try {
    const edit = JSON.parse(event.text);
    if (edit.type==="edit" && typeof edit.before==="string" && typeof edit.after==="string") {
      return {before:edit.before as string,after:edit.after as string};
    }
  } catch { /* Plain tool results still belong in the transcript. */ }
}

function PagePreview({previewId}: {previewId:string}) {
  const [images,setImages] = useState<string[]>();
  const [screen,setScreen] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    let current = true;
    code.preview(previewId).then(value=>{if(current && value) setImages(value);}).catch(()=>{});
    return ()=>{current=false;};
  },[previewId]);
  if (!images?.length) return null;
  const devices = ["Desktop","Mobile"];
  return <div className="ct-preview" data-code="web-preview">
    {images.map((image,i)=><button key={i} aria-label={"Enlarge "+devices[i]+" preview"} onClick={()=>{
      setScreen(i);dialog.current?.showModal();
    }}><img loading="lazy" alt={devices[i]+" rendering"} src={image}/></button>)}
    <dialog ref={dialog} aria-label="Website preview" onClick={e=>{if(e.target===e.currentTarget) dialog.current?.close();}}>
      <header>
        {images.map((_,i)=><button key={i} aria-pressed={screen===i} onClick={()=>setScreen(i)}>{devices[i]}</button>)}
        <button aria-label="Close preview" onClick={()=>dialog.current?.close()}><Icon name="x"/></button>
      </header>
      <img src={images[screen]} alt={devices[screen]+" preview"}/>
    </dialog>
  </div>;
}

const actionIcons=new Map(Object.entries({
  bash:"terminal", execute:"terminal", shell:"terminal", run_command:"terminal", command_execution:"terminal",
  read:"book", read_file:"book", recall_context:"book", glob:"folder", ls:"folder", list:"folder",
  grep:"search", websearch:"globe", webfetch:"globe", fetch:"globe", edit:"pen", write:"pen", multiedit:"pen",
  delete:"trash", move:"arrow-right", think:"ai-chip", task:"network", agent:"network", delegate_specialist:"network",
  planner:"map", lead:"network", worker:"code", checks:"terminal", reviewer:"task", repair:"pen", resolver:"refresh",
  verifying:"task", building:"code", planning:"map", merging:"network", repairing:"pen", applying:"folder"
}));
function ActionIcon({name,active=false,fallback="bolt"}:{name:string;active?:boolean;fallback?:string}) {
  const glyph=actionIcons.get(name.toLowerCase())??fallback;
  return <Icon name={glyph} size={17} className={"ct-action ct-action-"+glyph+(active?" live":"")}/>;
}

function routine(e?:CodeEvent) {
  return e?.type==="tool" && e.name==="switchyard" && e.status==="completed" &&
    !e.path && !e.previewId && (!e.text || e.text===e.title);
}

function ConnectionCalls({calls}:{calls:CodeEvent[]}) {
  const counts=new Map<string,number>();
  for(const event of calls) {
    const name=event.title||"Earlier calls without action details";
    counts.set(name,(counts.get(name)||0)+1);
  }
  return <details className="ct-connections">
    <summary><Icon name="globe" size={16}/>{calls.length} connection calls<Icon name="chevron" size={13}/></summary>
    <ul>{Array.from(counts,([name,count])=><li key={name}>{name}{count>1 && <small> × {count}</small>}</li>)}</ul>
  </details>;
}

function Tool({event,onOpen,onReview,onBrowse}: Pick<Actions,"onOpen"|"onReview"|"onBrowse"> & {event:CodeEvent}) {
  const {name="",status,path,text} = event;
  const [icon,defaultLabel] = Object.hasOwn(tools,name) ? tools[name] : ["bolt",name];
  const label = event.title || defaultLabel;
  const edit = replacement(event);
  const active = status==="running" || status==="pending" || status==="in_progress";
  const failed = status==="failed";
  const skipped = status==="unavailable";
  const file = path && !["list_files","create_directory"].includes(name) ? path : null;
  const expandable = !!(text && text!==label);
  const [open,setOpen] = useState<boolean>();
  const expanded = expandable && (open ?? !!(edit || failed || skipped));
  return <div className={"ct-tool"+(expanded?" expanded":"")} data-status={status}>
    <div className="ct-tool-line">
      <button className="ct-tool-toggle" disabled={!expandable} aria-expanded={expandable?expanded:undefined}
        onClick={()=>setOpen(!expanded)}>
        <ActionIcon name={event.kind || name} active={active} fallback={icon}/><span>{label}</span>
        {expandable && <Icon className="ct-chevron" name={expanded?"down":"chevron"} size={13}/>}
      </button>
      {file ? <button className="ct-file" title={file} onClick={()=>onOpen(file)}>{file}</button> :
        path && <span className="ct-file">{path}</span>}
      {active ? <span className="ct-pulse" role="status">Running</span> :
        failed ? <span className="ct-failed">Failed</span> : skipped ? <span>Skipped</span> :
        status==="stopped" ? <span>Stopped</span> : <Icon name="check" size={13}/>}
      {name==="browser_check" && onBrowse && file && <button className="ct-review" onClick={()=>onBrowse(file)}>
        Open in Browser <Icon name="forward" size={14}/></button>}
      {(edit || name==="file_change" || name==="undo_edit") && !active && !failed &&
        <button className="ct-review" onClick={onReview}>Review changes <Icon name="forward" size={14}/></button>}
    </div>
    {event.previewId && <PagePreview key={event.previewId} previewId={event.previewId}/>}
    {expanded && (edit ? <pre className="ct-diff">
      {edit.before && <del>{edit.before}</del>}
      {edit.after && <ins>{edit.after}</ins>}
    </pre> : <pre className="ct-output">{text}</pre>)}
  </div>;
}

function Answer({id,question,onError}: Pick<Actions,"onError"> & {id:string;question:Question}) {
  const [text,setText] = useState("");
  const [busy,setBusy] = useState(false);
  async function submit(value:string) {
    if (busy || !value.trim()) return;
    setBusy(true);
    try { await code.answer(id,question.id,value); }
    catch (e) { setBusy(false); onError(e); }
  }
  return <div className="ct-question" data-code="question">
    <div className="ct-title">{question.title}</div>
    {question.options?.length ? <div className="ct-options">{question.options.map(o=>
      <button key={o.id} disabled={busy} onClick={()=>submit(o.id)}>{o.label}</button>)}</div> :
      <form onSubmit={e=>{e.preventDefault(); void submit(text);}}>
        <input aria-label="Answer" data-code="answer" placeholder="Your answer…" autoComplete="off" spellCheck={false}
          value={text} maxLength={8000} disabled={busy} onChange={e=>setText(e.target.value)}/>
        <button data-code="answer-submit" title="Send answer" aria-label="Send answer" disabled={!text.trim() || busy}>
          <Icon name="send" size={17}/>
        </button>
      </form>}
  </div>;
}

function SignIn({detail}:{detail:Detail}) {
  const [error,setError]=useState("");
  const name=detail.providerId==="claude"?"Claude Code":"Codex";

  const waiting=detail.login==="waiting";
  const existing=detail.login==="existing";
  useEffect(()=>{
    if (detail.login==="needed") void code.login(detail.id,"check").catch(e=>setError(describe(e)));
  },[detail.login,detail.id,detail.updatedAt]);
  async function act() {
    setError("");
    try {
      if(waiting) await code.cancelLogin(detail.id);
      else await code.login(detail.id,existing?"renew":"connect");
    } catch(e) {setError(describe(e));}
  }
  if (detail.login==="checking" || (detail.login==="needed" && !error)) return <p role="status">Checking your {name} session…</p>;
  return <>
    <p role="status">{existing ? name+" found a saved session. Try it again or sign in if it has expired." : waiting ? "Finish signing in with "+name+" in your browser. Switchyard will return here when you’re connected."
      : detail.login==="failed" ? "Sign-in didn’t complete. Reopen browser sign-in or check your account in Models."
      : "Your "+name+" session needs a new sign-in. Your task is saved."}</p>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button data-code={waiting?"login-cancel":"login"} onClick={act}>
        <Icon name={waiting?"stop":"integration"} size={15}/>{waiting?"Cancel sign-in":existing?"Sign in again":"Sign in to "+name}
      </button>
    </footer>
  </>;
}

// The agent never started, so there is nothing to review. Offer the one step
// that unblocks it and then send the same message again.
const effortError=/^The selected ACP model does not offer \S+ reasoning effort\.$/;
const needsRetry=(event?:CodeEvent)=>event?.type==="error" && (megaPreflight(event) || event.name==="agent-sign-in" || event.name==="not-started" || event.name==="agent-credits" || effortError.test(event.text));
function NotStarted({detail,event,name,freeModel,onRetry,onSignedIn}:{detail:Detail;event:CodeEvent;name:string;freeModel?:string;onRetry?:(model?:string,revision?:string)=>Promise<void>;onSignedIn?:()=>void}) {
  const setup=useModels();
  const [step,setStep]=useState<"idle"|"waiting"|"sending">("idle");
  const [connected,setConnected]=useState(false);
  const [error,setError]=useState("");
  const id=detail.providerId;
  const signIn=event.name==="agent-sign-in" && !connected;
  const browser=!!setup?.loginIds?.includes(id);
  const original=detail.events.findLast(e=>e.type==="user" && !e.inTurn)?.text;
  const attached=original?.includes("\n\n📎 ");
  const [revision,revise]=useState<string>();
  async function connect() {
    if(step==="waiting") { void models.cancelLogin(id); return; }
    setStep("waiting");setError("");
    try {
      const state=await models.probe(id,true);
      if(state.sources.find(s=>s.id===id)?.readiness!=="session ready") throw Error(accessMessage(state.sources.find(s=>s.id===id))??name+" hasn’t confirmed the sign-in. Try again.");
      setConnected(true);onSignedIn?.();
    } catch(e) {setError(describe(e));}
    finally {setStep("idle");}
  }
  async function again(model?:string) {
    setStep("sending");setError("");
    try {await onRetry?.(model,revision);}
    catch(e) {setError(describe(e));setStep("idle");}
  }
  return <section className="ct-recovery" data-code="not-started" aria-label={signIn?"Sign in to "+name:"Not started"}>
    <header><Icon name={signIn?"integration":connected?"check":"alert"} size={16}/><b>{signIn?"Sign in to "+name:connected?"Signed in to "+name:event.name==="agent-credits"?name+" needs credits for this model":"This message wasn’t started"}</b></header>
    <p role="status">{step==="waiting" ? "Approve "+name+" in your browser. This will update when you’re done."
      : signIn ? browser ? name+" turned the request down because its sign-in is missing or expired. Nothing was changed."
        : name+" turned the request down because its sign-in or API key is missing. Finish setup in "+name+", then try again, or choose another agent. Nothing was changed."
      : megaPreflight(event) ? (event.name==="mega-preflight"?event.text:"The earlier Mega Cook check stopped before planning. Retry to check this request again.")+" Retrying sends the request with Full access and may use provider quota."
      : connected ? "You can send your message again." : effortError.test(event.text) ? "The model didn’t support the selected thinking level. It will now use its default. Nothing was changed." : event.text+(/[.!?]$/.test(event.text)?"":".")+" Nothing was changed."}</p>
    {revision!==undefined && <label>Request to retry
      <textarea className="ct-retry-text" autoFocus rows={5} value={revision} disabled={step==="sending"} onChange={e=>revise(e.target.value)}/>
    </label>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {megaPreflight(event) && original && !attached && onRetry && <button disabled={step==="sending"}
        onClick={()=>revise(revision===undefined?original:undefined)}>{revision===undefined?"Edit request":"Discard edits"}</button>}
      {signIn && browser && <button data-code="agent-login" disabled={step==="sending"} onClick={()=>void connect()}>
        <Icon name={step==="waiting"?"stop":"integration"} size={15}/>{step==="waiting"?"Cancel":"Sign in to "+name}</button>}
      {signIn && setup && !browser && <button onClick={()=>navigate({name:"models"})}><Icon name="settings" size={15}/>Open Models</button>}
      {event.name==="agent-credits" && freeModel && onRetry && !attached && <button data-code="agent-login" disabled={step==="sending"} title={freeModel} onClick={()=>void again(freeModel)}>
        <Icon name="play" size={15}/>Use a free model</button>}
      {onRetry && !attached && step!=="waiting" && <button data-code={signIn || event.name==="agent-credits"?"retry-anyway":"resume"} disabled={step==="sending" || (revision!==undefined&&!revision.trim())} onClick={()=>void again()}>
        <Icon name="play" size={15}/>{step==="sending"?"Sending…":megaPreflight(event)?"Retry Mega Cook":"Try again"}</button>}
    </footer>
  </section>;
}

function RecoveryCard({detail,record,provider,onReview}:{
  detail:Detail; record:Recovery; provider:Provider; onReview:()=>void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const {external,reviewOnly,directions,completed,pending,goal} = record;
  const manual = external && reviewOnly;
  const access = external ? "workspace_write" : reviewOnly ? "read_only" : detail.access;
  const label = external ? "Review interruption" : reviewOnly ? "Review read-only" : "Resume task";
  const hint = manual ? "An action may still be incomplete. Inspect the files and send new instructions when you’re ready."
    : external ? "Start a fresh review with one-time permissions. The external agent controls its own file access."
    : reviewOnly ? "Check the current files in read-only mode before making further changes."
    : access==="full_access" ? "Continuing with full access requires your approval again."
    : access==="workspace_write" ? "The agent can edit this project when it continues." : "The agent will continue in read-only mode.";
  async function resume() {
    if (busy || manual || provider.id!==detail.providerId) return;
    setBusy(true); setError("");
    try { await code.resume(detail.id,detail.projectId,detail.providerId,access); }
    catch (e) { setError(describe(e)); }
    finally { setBusy(false); }
  }
  const describeStep = (step:string)=>{
    const [name,...path] = step.split(" ");
    return Object.hasOwn(tools,name) ? [tools[name][1],...path].join(" ") : step;
  };
  return <section className="ct-recovery" data-code="recovery" aria-label="Interrupted task">
    <header><Icon name="harness" size={16}/><b>Interrupted task</b>
      <span className="ellipsis" title={provider.name}>{provider.name}</span></header>
    <details>
      <summary><Icon className="ct-chevron" name="chevron" size={13}/>
        <span>{goal}</span>
      </summary>
      {directions.length>0 && <><h4>Follow-up instructions</h4>
        {directions.map((line,i)=><p key={i}>{line}</p>)}</>}
      {completed.length>0 && <><h4>Reported complete</h4>
        {completed.map(step=><p key={step}><Icon name="check" size={13}/>{describeStep(step)}</p>)}</>}
      {pending.length>0 && <><h4>Unresolved</h4>
        {pending.map((step,i)=><p key={i}>{describeStep(step)}</p>)}</>}
      {!directions.length && !completed.length && !pending.length && <p>No completed steps were recorded.</p>}
    </details>
    {detail.login && detail.login!=="connected" && <SignIn detail={detail}/>}
    {detail.login==="connected" && <p className="ct-connected" role="status"><Icon name="check" size={15}/> Signed in to {provider.name}</p>}
    {(!detail.login || detail.login==="connected") && <p>{hint}</p>}
    {error && <p role="alert">{error}</p>}
    {(!detail.login || detail.login==="connected" || detail.login==="existing" || detail.login==="failed") && <footer>
      <button onClick={onReview}><Icon name="file" size={15}/>Review changes</button>
      {!manual && <button data-code="resume" disabled={busy} onClick={resume}>
        <Icon name={external || reviewOnly ? "eye" : "play"} size={15}/>{busy ? "Opening…" : label}</button>}
    </footer>}
  </section>;
}

export function Transcript(props: Props) {
  const {id,projectId,providerId}=props.detail;
  return <ThreadTranscript key={JSON.stringify([id,projectId,providerId])} {...props}/>;
}

function ThreadTranscript({freeModel,onRetry,onSignedIn,providerName,onRetarget,detail,agents,onOpen,onReview,onBrowse,onError,recoveryProvider}: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [jump,setJump] = useState(false);
  const {id,state,question,agentId} = detail;
  const [source,setSource]=useState<RecallRow>();
  const excerpt=useRef<HTMLElement>(null);
  const [hit,setHit]=useState<RecallRow>();
  function locate(row:RecallRow){
    pinned.current=false;
    setJump(true);
    const target=column.current?.querySelector<HTMLElement>(`[data-event="${row.n}"]`);
    // Render long, formatted or off-page sources as plain text around the
    // actual match. Never expand the whole transcript to reach one event.
    if(target && row.role==="user" && !promptSize(row.text) && !row.before && !row.after &&
       !row.corrected && events[row.n-archive.earlier]?.text===row.text){
      setSource(undefined);
      setHit(row);
    }else{
      setHit(undefined);
      setSource(row);
    }
  }
  useLayoutEffect(()=>{
    const target=source?excerpt.current:hit?column.current?.querySelector<HTMLElement>(`[data-event="${hit.n}"]`):null;
    if(!target)return;
    target.focus({preventScroll:true});
    (target.querySelector("mark")??target).scrollIntoView({block:"center"});
  },[source,hit]);
  const boundary=detail.earlier??0;
  const previous=useRef(detail);
  const [archive,setArchive]=useState({boundary,earlier:boundary,events:[] as CodeEvent[]});
  // Keep only the already displayed prefix when the live tail rotates.
  // Event numbers, including those in a pending source inspection, stay absolute.
  useLayoutEffect(()=>{
    const prior=previous.current;
    previous.current=detail;
    if(archive.boundary===boundary)return;
    const count=boundary-archive.boundary;
    if(!pinned.current && count>0 && count<=prior.events.length){
      setArchive({...archive,boundary,events:archive.events.concat(prior.events.slice(0,count))});
    }else setArchive({boundary,earlier:boundary,events:[]});
  },[detail,boundary,archive]);
  const [loading,setLoading] = useState(false);
  const anchor = useRef<{node:HTMLElement; top:number} | null>(null);
  const events = archive.events.length ? archive.events.concat(detail.events) : detail.events;
  const last = events.at(-1);
  const oldRootError="Open the Git project root to use Swarm.";
  const finalEvent=detail.report && (state==="idle" || detail.report.final)
    ? events.findLast(e=>e.type==="assistant") : undefined;
  const latest = () => {
    pinned.current = true;
    setJump(false);
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  };
  function returnLatest(){
    setSource(undefined);
    setHit(undefined);
    latest();
    scroll.current?.focus({preventScroll:true});
  }
  function trackScroll() {
    const el=scroll.current;
    if(!el) return;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setJump(!pinned.current);
  }
  useLayoutEffect(()=>{
    latest();
    const observer = new ResizeObserver(()=>{ if (pinned.current) latest(); else trackScroll(); });
    observer.observe(scroll.current!);
    observer.observe(column.current!);
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    const el=scroll.current, report=column.current?.querySelector(".turn-finish");
    if(!el || !report || !pinned.current) return;
    const offset=report.getBoundingClientRect().top-el.getBoundingClientRect().top;
    if(offset<0 && report.clientHeight>el.clientHeight-48) {
      pinned.current=false;
      el.scrollTop+=offset-20;
    }
  },[finalEvent?.text]);
  async function loadEarlier() {
    if (loading || !archive.earlier) return;
    setLoading(true);
    try {
      const page = await code.earlier(id,archive.earlier);
      if (!column.current) return;
      // Keep the first existing message still, even if a reply streams in below.
      // A speaker heading may disappear when a page continues a tool sequence.
      // offsetTop shares scrollTop's units even with the desktop CSS zoom.
      const node = column.current.querySelector<HTMLElement>(":scope > :not(.ct-earlier, .ct-speaker)");
      if (node) anchor.current = {node, top:node.offsetTop};
      setArchive(current=>current.earlier===archive.earlier
        ? {...current,earlier:page.earlier,events:page.events.concat(current.events)} : current);
    } catch (e) { if (column.current) onError(e); }
    finally { setLoading(false); }
  }
  useLayoutEffect(()=>{
    const el = scroll.current, prior = anchor.current;
    anchor.current = null;
    if (!el || !prior || !prior.node.isConnected) return;
    el.scrollTop += prior.node.offsetTop - prior.top;
  },[archive]);
  const working = state==="running";
  const responses=replies(events,working || state==="waiting");
  const names=new Map(detail.swarm?.nodes.filter(n=>n.role==="worker" && n.id).map(n=>[n.id,n.displayName]));
  const roster = new Map(agents.map(a=>[a.id,a]));
  return <div className="code-transcript" data-code="transcript" aria-label="Session transcript" role="region" tabIndex={-1} ref={scroll}
    onScroll={trackScroll}>
    <SessionMemory key={detail.providerId} detail={detail} jump={locate}/>
    <Timeline id={id} events={events} earlier={archive.earlier} scroll={scroll} onJump={()=>{pinned.current=false;}}/>
    <div ref={column} className="ct-column">
      {source && <section className="ct-source" tabIndex={-1} ref={excerpt}>
        <b>Session excerpt · #{source.n}</b>
        <SourceText row={source}/>
        {source.neighbors?.map(row=><p key={row.n}><small>#{row.n} · {row.role}</small> {row.text}</p>)}
        <button onClick={returnLatest}>Return to latest</button>
      </section>}
      {archive.earlier > 0 && <button className="ct-earlier" data-code="earlier" disabled={loading}
        onClick={loadEarlier}>{loading ? "Loading…" : "Show earlier messages"}</button>}
      {events.map((event,i)=>{
        const {type,text} = event;
        const key = archive.earlier+i;
        // Hide only the old generated heartbeat. Preserve stored history and user messages.
        if(type==="note" && event.name==="progress" && /No new milestone in the last (?:\d+ )?minutes?\.$/.test(text)) return null;
        if (type==="user") return <div key={key} className="ct-user" tabIndex={-1} data-event={key} data-prompt={key}><Copy text={text} onError={onError}/>
          <PromptBody text={text} hit={hit?.n===key?hit:undefined} onExpand={()=>{pinned.current=false;}}/>
        </div>;
        if (type==="error" && event===last && detail.login) {
          if (detail.recovery && recoveryProvider) return null;
          return <section key={key} className="ct-recovery">
            {detail.login==="connected"?<p role="status">Signed in. You can send your message again.</p>:<SignIn detail={detail}/>}
          </section>;
        }
        if (event===last && detail.state==="error" && needsRetry(event))
          return <NotStarted key={key+":"+detail.updatedAt} detail={detail} event={event} name={providerName??detail.providerId} freeModel={freeModel} onRetry={onRetry} onSignedIn={onSignedIn}/>;
        if(type==="error" && text.startsWith("Swarm verification failed.")) {
          const report=text.slice("Swarm verification failed.".length).trim();
          const reasons=report.split(/\n\n+/).filter(s=>/^(?:why this fails|external blocker|simulated|blocked|requires? |missing )/i.test(s));
          return <section key={key} className="ct-update ct-blocked" role="alert">
            <strong>Verification stopped before the changes were applied.</strong>
            {(reasons.length?reasons:[report.split("\n\n")[0]]).slice(0,4).map((reason,j)=>
              <p key={j}>{reason.length>240?reason.slice(0,237)+"…":reason}</p>)}
            {report.length>240 || report.includes("\n\n") ? <details><summary>Full review</summary>{report}</details>:null}
          </section>;
        }
        if(type==="error" && text===oldRootError) return <div key={key} className="ct-note">
          Mega Cook previously stopped before starting. This version supports folders inside Git repositories.
        </div>;
        if (type==="error") return <div key={key} className="ct-error" role="alert"><Icon name="alert" size={17}/>{text}</div>;
        if (type==="note" && event.name==="progress") return <section key={key} className="ct-update" data-code="check-in" role="status">
          <span className="sr-only">{event.title||"Progress"}</span>
          {text.split("\n").filter(Boolean).map((line,i)=><p key={i}>{line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,k)=>
            part.startsWith("**")?<strong key={k}>{names.get(part.slice(2,-2))||part.slice(2,-2)}</strong>:part.startsWith("`")?<code key={k}>{part.slice(1,-1)}</code>:part)}</p>)}
          {event.activity && <div className="ct-activity"><ActionIcon name={event.title||""} fallback="task"/>{event.activity}</div>}
        </section>;
        if (type==="note" && event.name==="import-log") return <details className="ci-log" key={key}>
          <summary>{event.title}</summary><pre>{text}</pre></details>;
        if (type==="note") return question && event===last && question.title===text ? null :
          <div key={key} className={event.name==="compaction" ? "ct-note ct-checkpoint" : "ct-note"}>{text}</div>;
        const activity=responses.get(i);
        if(!activity) return null;
        return <Fragment key={key}>
          {event===finalEvent && detail.swarm && <SwarmBoard swarm={detail.swarm}/>}
          <Speaker agent={event.agentId ? roster.get(event.agentId) : undefined} mood="idle"
            activity={activity} actions={{onOpen,onReview,onBrowse,onError}}/>
          {event===finalEvent ? <Finish detail={detail} text={text} onOpen={onOpen} onReview={onReview} onBrowse={onBrowse}>
            <Copy text={text} onError={onError}/>
          </Finish> : type==="assistant" &&
            <div className="ct-reply" tabIndex={-1} data-event={key}>
              <Markdown card={event.card} text={text} onLink={onOpen}/>
              <Copy text={text} onError={onError}/>
            </div>}
        </Fragment>;
      })}
      {!finalEvent && detail.swarm && <SwarmBoard swarm={detail.swarm}/>}

      {working && !detail.queuedForEdits && <Working agent={agentId ? roster.get(agentId) : undefined}/>}
      {(detail.savedPlan || (detail.state==="error" && detail.swarm?.phase==="Failed" && detail.swarm.nodes.length===1 &&
        detail.swarm.nodes[0].role==="planner" && detail.swarm.nodes[0].status==="failed" && !detail.recovery?.reviewOnly))&&onRetry?<SavedPlan detail={detail} retry={onRetry}/>:needsRetry(last) && detail.state==="error" ? null : onRetarget && detail.state==="error" && detail.swarm?.phase==="Failed" && detail.swarm.peak===0 && !detail.swarm.nodes.length ?
        last?.type==="error" && last.text===oldRootError ?
          <section className="ct-recovery"><b>Ready to retry in this folder</b>
            <p>Send “Retry” to run the original request with Mega Cook in this chat.</p>
          </section> :
        <section className="ct-recovery"><b>No workers started</b>
          <p>Mega Cook prepares the selected folder, including its subfolders. If it contains multiple projects, choose the app folder to keep this chat and retry there.</p>
          <footer><button onClick={onRetarget}>Choose app folder</button></footer>
        </section> : detail.recovery && recoveryProvider && <RecoveryCard key={detail.updatedAt} detail={detail}
        record={detail.recovery} provider={recoveryProvider} onReview={onReview}/>}
      {question && <Answer key={question.id} id={id} question={question} onError={onError}/>}
    </div>
    {(jump || source || hit) && <div className="ct-jump"><button onClick={returnLatest} aria-label="Jump to latest message" title="Jump to latest message">
      <Icon name="down" size={18}/></button></div>}
  </div>;
}

function SavedPlan({detail,retry}:{detail:Detail;retry:()=>Promise<void>}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const jobs=detail.swarm?.nodes.filter(n=>n.role==="worker")??[];
  return <section className="ct-recovery" aria-label="Saved Mega Cook plan">
    <b>{detail.savedPlan?"resume Mega Cooking":"Planning stopped before workers started"}</b>
    {detail.savedPlan?<p>{jobs.filter(n=>n.status==="merged").length} of {jobs.length} assignments merged. Verify the project and continue unfinished work with the original team. Check external actions before retrying.</p>:<p>Retry the original request with the same team. Planning uses provider quota.</p>}
    {error&&<p role="alert">{error}</p>}
    <footer><button disabled={busy} onClick={async()=>{
      setError("");setBusy(true);
      try{await retry();}catch(e){setError(describe(e));}finally{setBusy(false);}
    }}>{busy?"Checking project…":detail.savedPlan?"Resume saved plan":"Retry Mega Cook"}</button></footer>
  </section>;
}

function SwarmBoard({swarm:s}:{swarm:NonNullable<Detail["swarm"]>}) {
  const jobs=s.nodes.filter(n=>n.role===(s.phase==="Repairing"?"repair":"worker"));
  const merged=jobs.filter(n=>n.status==="merged").length;
  return <section className="ct-swarm" aria-label="Mega Cook progress">
    <header><SwarmMark/><strong>Mega Cook · {s.phase==="Applied" && s.externalSetup?.length ? "Applied locally" : s.phase}</strong><span>{s.running} active · {s.nodes.filter(n=>(n.role==="worker"||n.role==="repair")&&n.status==="queued").length} queued</span></header>
    {jobs.length===1 && <progress value={merged} max={jobs.length} aria-label="Merged assignments"/>}
    <footer>{jobs.length ? `${merged} of ${jobs.length} merged · Peak ${s.peak}`
      : s.phase==="Failed" || s.phase==="Stopped" ? "No workers started" : "Preparing assignments"}<span>{s.estimated?"~":""}{s.tokens.toLocaleString()} tokens used{Boolean(s.cacheRead) && <> · {s.cacheRead?.toLocaleString()} cached reads</>}</span></footer>
    {jobs.length>1&&<div className="sy-tracks" aria-label="Assignment progress">{jobs.map((n,i)=>
      <i key={n.id??i} title={[n.route,n.title,n.status].filter(Boolean).join(" · ")} data-status={n.status}/>)}</div>}
    <div className="ct-jobs">
      {s.nodes.map((n,i)=><details key={i} data-state={n.status}>
        <summary><b>{n.provider&&appIcon("model-"+n.provider)?<img className="sy-run-logo" alt="" src={appIcon("model-"+n.provider)??undefined}/>:<ActionIcon name={n.role} active={n.status==="running"}/>}{n.displayName||n.team||n.role}</b><span title={n.route}>{n.route ? n.route+" · "+n.title : n.title}</span><em>{n.status}</em></summary>
        {n.area&&<p>{n.area} · {n.reason}</p>}
        {n.depends.length>0 && <p>Depends on {n.depends.map(id=>s.nodes.find(j=>j.id===id)?.displayName||id).join(", ")}</p>}
        {n.files && <p>{n.files.join(" · ")}</p>}
        <p>{n.result||n.title} {n.tokens && " · "+n.tokens.toLocaleString()+" tokens"}{n.ms!=null&&" · "+(n.ms/1000).toFixed(1)+"s"}{n.cost!=null&&" · $"+n.cost.toFixed(4)}</p>
      </details>)}
    </div>
  </section>;
}
