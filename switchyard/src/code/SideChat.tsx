import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpLeft, ChevronDown, Eye, GitPullRequest, SearchCode, Square, SquarePen, X } from "lucide-react";
import { code, modelLabel, modelOptions, describe, running, type Detail, type State, type Thread } from "./api";
import {useDraftFold} from "./PromptFold";
import { Transcript } from "./Transcript";
import "./side-sessions.css";

type Props = {
  projectId: string;
  active: boolean;
  state: State;
  mainId?: string;
  onSession: (thread: Thread) => void;
  onAttach: (path: string) => void;
  onOpen: (path: string) => void;
  onReview: () => void;
};

const suggestions = [
  [SearchCode, "Explain this project", "Where does this project start, and how do its main pieces fit together? Point me to the relevant files."],
  [GitPullRequest, "Check my changes", "Review the current changes for bugs and missing tests. Cite the relevant files and lines."],
] as const;
const modelKey = (provider: string, model: string) => JSON.stringify([provider, model]);

export default function SideChat(props: Props) {
  return <ProjectChat key={props.projectId} {...props}/>;
}

function ProjectChat({projectId, active, state, mainId, onSession, onOpen, onReview}: Props) {
  const [id, setId] = useState<string>();
  const [detail, setDetail] = useState<Detail>();
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const report = useCallback((e: unknown) => setError(describe(e)), []);
  const thread = state.threads.find(t=>t.projectId===projectId && t.id===id);
  const session = detail?.id===id ? detail : undefined;
  const working = running(session);
  // External ACP programs control their own file access. Use only providers
  // that can enforce the read-only grant for this separate conversation.
  const models = state.providers.filter(p=>p.kind!=="agent").flatMap(p=>
    [...new Set([...modelOptions(p),...Object.values(p.versions??{}).flatMap(rows=>rows.map(row=>row.id))])].map(model=>({
      key:modelKey(p.id,model), providerId:p.id, model,
      label:[p.name,modelLabel(p,model),p.id==="claude" && Object.values(p.versions??{}).some(rows=>rows.some(row=>row.id===model && !row.listed))?"Unverified":""].filter(Boolean).join(" · "),
    })));
  const [routing,setRouting]=useState<"auto"|"manual"|"fast"|"maximum"|"balanced">("manual");
  const selected = choice ? models.find(m=>m.key===choice) : models[0];

  function reset() {
    setId(undefined); setDetail(undefined); setText(""); setError("");
    input.current?.focus();
  }

  // Moving a side conversation to the main canvas must not leave two
  // composers steering the same run. Also release a deleted conversation.
  const known = useRef<string | undefined>(undefined);
  useEffect(()=>{
    if (id && (id===mainId || (known.current===id && !thread))) reset();
    known.current = thread?.id;
  },[id,mainId,thread]);

  useEffect(()=>{
    if (!active || !id || id===mainId) return;
    let latest = 0;
    function refresh() {
      const seq = ++latest;
      code.thread(id!).then(next=>{
        if (seq===latest && next.projectId===projectId) setDetail(next);
      }).catch(e=>{ if (seq===latest) report(e); });
    }
    const off = code.listen(change=>{ if (change.id===id) refresh(); });
    refresh();
    return ()=>{ ++latest; off?.(); };
  },[active,id,mainId,projectId,report]);

  useEffect(()=>{
    if (active) input.current?.focus({preventScroll:true});
  },[active]);

  const canSend = Boolean(text.trim() && !busy && (!id || session) && !session?.question && (working || selected));
  async function send() {
    if (!canSend) return;
    setBusy(true); setError("");
    try {
      if (working && id) await code.steer(id,text.trim());
      else if (selected) {
        const result = await code.send({id,projectId,prompt:text.trim(),access:"read_only",
          providerId:selected.providerId,routing,model:selected.model});
        setChoice(selected.key);
        setId(result.id);
      }
      setText("");
    } catch (e) { report(e); }
    finally { setBusy(false); }
  }
  async function stop() {
    if (!id || busy) return;
    setBusy(true);
    try { await code.stop(id); }
    catch (e) { report(e); }
    finally { setBusy(false); }
  }

  const fold=useDraftFold(text,input);
  return <section className="sc-chat" aria-label="Side chat" data-code="side-chat">
    <div className="sc-bar">
      <span className="sc-name" title={session?.title}>{session?.title ?? "New side chat"}</span>
      {session && <button data-code="side-open" title="Open in main chat" aria-label="Open in main chat"
        onClick={()=>onSession(session)}><ArrowUpLeft size={17}/></button>}
      <button data-code="side-new" title="New side chat" aria-label="New side chat" disabled={busy || !id}
        onClick={reset}><SquarePen size={16}/></button>
    </div>
    {session ? <Transcript detail={session} agents={[]} onOpen={onOpen} onReview={onReview} onError={report}/> :
      <div className="sc-start">
        {id ? <span role="status">Opening chat…</span> : <>
          <h2>Ask a quick question</h2>
          <p>This chat can read the project without interrupting your main session.</p>
          {suggestions.map(([Glyph,label,prompt])=><button key={label} onClick={()=>{setText(prompt);input.current?.focus();}}>
            <Glyph size={16}/>{label}</button>)}
        </>}
      </div>}
    {error && <div className="sc-error" role="alert"><span>{error}</span>
      <button aria-label="Dismiss" onClick={()=>setError("")}><X size={15}/></button></div>}
    {!models.length && <p className="sc-warning">Connect a provider that supports read-only access in Models.</p>}
    <div className="sc-compose" data-compact={fold.compact}>
      {fold.toggle}
      <textarea onInput={fold.onInput} aria-label="Side chat message" data-code="side-prompt" ref={input} rows={2}
        maxLength={working?8000:60000} readOnly={busy} disabled={!!session?.question}
        placeholder={session?.question?"Answer the question above":working?"Add guidance…":"Ask about this project…"}
        value={text} onChange={e=>setText(e.target.value)}
        onKeyDown={e=>{
          if (e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
        }}/>
      <div className="sc-tools">
        <label className="sc-model">
          <select aria-label="Side chat model" data-code="side-model" disabled={working || busy || !models.length}
            value={selected?.key ?? ""} onChange={e=>{setRouting("manual");setChoice(e.target.value);}}>
            {!selected && <option value="" disabled>Choose model</option>}
            {models.map(m=><option key={m.key} value={m.key} data-side-provider={m.providerId}>{m.label}</option>)}
          </select>
          <ChevronDown size={13}/>
        </label>
        <select aria-label="Side chat routing" style={{maxWidth:82,background:"transparent",color:"inherit",border:0}} disabled={working||busy} value={routing} onChange={e=>setRouting(e.target.value as typeof routing)}>
          <option value="manual">Manual</option><option value="auto">Auto</option><option value="fast">Fast</option><option value="balanced">Balanced</option><option value="maximum">Maximum</option>
        </select>
        <span className="sc-access"><Eye size={14}/>Read only</span>
        {working && <button data-code="side-stop" aria-label="Stop side chat" title="Stop side chat"
          disabled={busy} onClick={stop}><Square size={12} fill="currentColor"/></button>}
        {(!working || text.trim()) && <button data-code="side-send" disabled={!canSend} title="Send message"
          aria-label="Send side chat message" onClick={send}><ArrowUp size={18}/></button>}
      </div>
    </div>
  </section>;
}
