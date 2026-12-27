import { useEffect, useRef, useState } from "react";
import { Eraser, RotateCcw, Square, Terminal as TerminalIcon } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { MAC } from "../os";
import { describe } from "./api";
import "@xterm/xterm/css/xterm.css";
import "./terminal-panel.css";

type Props = {projectId:string; active:boolean};
type Output = {sessionId:string; data?:string; exitCode?:number};
type Host = {
  code<T>(op:string,args:object):Promise<T>;
  onCodeTerminal(cb:(event:Output)=>void):()=>void;
};
const bridge = ()=>(window as unknown as {switchyard:Host}).switchyard;

export default function TerminalPanel({projectId,active}:Props) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>(null);
  const session = useRef<string | null>(null);
  const [status,setStatus] = useState<"idle"|"starting"|"ready"|"exited">("idle");
  const [shell,setShell] = useState("");
  const [error,setError] = useState("");
  function send<T = void>(sessionId:string,action:string,args:object={}) {
    return bridge().code<T>("terminal",{projectId,sessionId,action,...args});
  }
  function stop() {
    const id = session.current;
    session.current = null;
    if (id) void send(id,"close").catch(()=>{});
  }
  function end(message:string) {
    stop();
    if (terminal.current) {
      terminal.current.options.disableStdin = true;
      terminal.current.writeln("\r\n\x1b[0;90m"+message+"\x1b[0m");
    }
    setStatus("exited");
  }

  useEffect(()=>{
    const container = host.current!;
    const term = new Terminal({
      fontFamily:getComputedStyle(container).getPropertyValue("--mono").trim() || "monospace",
      fontSize:13, lineHeight:1.24, cursorBlink:true, scrollback:5000,
      disableStdin:true, allowProposedApi:false, linkHandler:{activate:()=>{}},
      theme:{background:"#101010", foreground:"#e6e4df", cursor:"#a6cdff", selectionBackground:"#365678"},
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    terminal.current = term;
    setStatus("idle"); setShell(""); setError("");
    // Leave app shortcuts and native copy/paste to Electron, while preserving
    // control keys (e.g. Ctrl+C) for the shell.
    term.attachCustomKeyEventHandler(e=>{
      if (e.metaKey || (!MAC && e.ctrlKey && (e.shiftKey || ["j",";","1","2"].includes(e.key)))) return false;
      if (e.ctrlKey) e.stopPropagation();
      return true;
    });
    function post(action:string,args:object) {
      const id = session.current;
      if (!id) return;
      void send(id,action,args).catch(e=>{
        if (id!==session.current) return;
        setError(describe(e)); end("Terminal disconnected.");
      });
    }
    const unsubscribe = bridge().onCodeTerminal(({sessionId,data,exitCode})=>{
      if (session.current!==sessionId) return;
      if (data) term.write(data,()=>{
        if (session.current===sessionId) post("ack",{count:data.length});
      });
      if (exitCode!==undefined) end("Process exited with code "+exitCode+".");
    });
    term.onData(data=>{
      for (let i=0;i<data.length;i+=65536) post("write",{data:data.slice(i,i+65536)});
    });
    term.onResize(({cols,rows})=>{
      if (!term.options.disableStdin) post("resize",{cols,rows});
    });
    const resize = () => { if (container.clientWidth && container.clientHeight) fit.fit(); };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return ()=>{
      stop(); unsubscribe(); observer.disconnect(); term.dispose(); terminal.current = null;
    };
  },[projectId]);

  useEffect(()=>{
    if (active && status==="ready") terminal.current?.focus();
    else terminal.current?.blur();
  },[active,status]);

  async function start() {
    const term = terminal.current;
    if (!term || session.current) return;
    const id = crypto.randomUUID();
    session.current=id;
    setStatus("starting"); setError(""); term.reset();
    try {
      const result = await send<{shell:string}>(id,"start",{cols:term.cols,rows:term.rows});
      if (session.current!==id) return;
      term.options.disableStdin=false;
      setShell(result.shell); setStatus("ready");
      await send(id,"resize",{cols:term.cols,rows:term.rows});
    } catch (e) {
      if (session.current!==id) return;
      stop(); term.options.disableStdin=true;
      setError(describe(e)); setStatus("idle");
    }
  }
  const idle = status==="idle" || status==="starting";
  return <section className="cterm" aria-label="Project terminal">
    {!idle && <header>
      <TerminalIcon size={15}/><span>{shell}</span>
      <button aria-label="Clear terminal" title="Clear terminal" onClick={()=>{
        terminal.current?.clear(); terminal.current?.focus();
      }}><Eraser size={15}/></button>
      {status==="ready" ?
        <button aria-label="Stop terminal" title="Stop terminal" onClick={()=>end("Stopped.")}><Square size={13}/></button> :
        <button aria-label="Restart terminal" data-code="terminal-start" title="Restart terminal" onClick={start}><RotateCcw size={15}/></button>}
    </header>}
    <div className="cterm-host" ref={host} style={{visibility:idle?"hidden":"visible"}}/>
    {idle && <div className="cterm-intro">
      <TerminalIcon size={28} strokeWidth={1.5}/>
      <p>Run a shell in this project. Terminal output stays out of your chats.</p>
      <button data-code="terminal-start" disabled={status==="starting"} onClick={start}>
        {status==="starting"?"Opening…":"Start terminal"}
      </button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
