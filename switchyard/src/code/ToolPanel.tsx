import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { PanelRight, Folder, Globe, Maximize2, Minimize2, Plus, Terminal, X } from "lucide-react";
import { MAC, MOD } from "../os";
import { running, type State, type Thread } from "./api";
import Inspector from "./Inspector";
import BrowserPanel from "./BrowserPanel";
import SideChat from "./SideChat";
import TasksPanel from "./TasksPanel";
import "./tool-panel.css";

const TerminalPanel = lazy(()=>import("./TerminalPanel"));
const shift = MAC ? "⇧⌘" : "Ctrl+Shift+";
function PanelGlyph({size, path}:{size?:string|number; path:string}) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;
}
const Changes = ({size}:{size:number})=><PanelGlyph size={size} path="M6 2.5h12A3 3 0 0 1 21 5.5v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-13a3 3 0 0 1 3-3M9 8h6m-3-3v6M9 16h6"/>;
const Tasks = ({size}:{size:number})=><PanelGlyph size={size} path="M12 8 8 4l-7 8 7 8 4-4-4-4 8-8 7 8-7 8-4-4 4-4-4-4Z"/>;
const Chat = ({size}:{size:number})=><PanelGlyph size={size} path="M9 17H2l1.5-3A8 8 0 1 1 18 8M16.5 10a5.4 5.4 0 1 0 0 10.8H22l-.9-2.6A5.4 5.4 0 0 0 16.5 10Z"/>;

const tools = [
  {id:"changes", label:"Changes", icon:Changes, shortcut:shift+"D"},
  {id:"browser", label:"Browser", icon:Globe, shortcut:shift+"B"},
  {id:"files", label:"Files", icon:Folder, shortcut:shift+"F"},
  {id:"terminal", label:"Terminal", icon:Terminal, shortcut:MOD+"J"},
  {id:"chat", label:"Side chat", icon:Chat, shortcut:MOD+";"},
  {id:"tasks", label:"Background tasks", icon:Tasks, shortcut:""},
  {id:"summary", label:"Summary", icon:PanelRight, shortcut:""},
] as const;
type Tool = typeof tools[number]["id"];
export type Target = { tab: Tool | "menu"; path?: string; seq: number };

export function shortcut(e: globalThis.KeyboardEvent) {
  if (!(MAC ? e.metaKey : e.ctrlKey) || e.altKey || e.isComposing || e.defaultPrevented) return;
  return tools.find(tool=>tool.shortcut === (e.shiftKey ? shift : MOD)+e.key.toUpperCase())?.id;
}
export function isTool(value: unknown): value is Tool {
  return tools.some(t=>t.id===value);
}
type Props = {
  summary?:React.ReactNode;
  projectId?:string; mainId?:string; target?:Target; state:State; revision:number;
  expanded:boolean; onExpand:()=>void; onHide:()=>void; onSession:(thread:Thread)=>void;
  onAttach:(path:string)=>void; show:(tab:Target["tab"],path?:string)=>void;
};
function initialWidth() {
  try { return Number(localStorage.getItem("switchyard.code.panelWidth")) || undefined; } catch { return; }
}

export default function ToolPanel({summary,projectId,mainId,target,state,revision,expanded,onExpand,onHide,onSession,onAttach,show}:Props) {
  const panel = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(initialWidth);
  const [tabs, setTabs] = useState<Tool[]>([]);
  const current = target?.tab;
  const active = current && current!=="menu" ? current : undefined;
  const last = useRef<Tool>(undefined);
  const open = active && !tabs.includes(active) ? [...tabs,active] : tabs;
  useEffect(()=>{
    if (active) {
      last.current = active;
      setTabs(list=>list.includes(active) ? list : [...list,active]);
    }
  },[active]);
  useEffect(()=>{
    if (current==="menu") panel.current?.querySelector<HTMLElement>(".cd-tools")?.focus({preventScroll:true});
  },[current]);
  const count = state.threads.filter(t=>t.projectId===projectId && running(t)).length;
  function close(tab:Tool) {
    const next=tabs.filter(t=>t!==tab);
    setTabs(next);
    const adjacent = next[Math.min(tabs.indexOf(tab),next.length-1)];
    if (last.current===tab) last.current=adjacent;
    if (active===tab) show(adjacent ?? "menu");
  }
  function menuKey(e:KeyboardEvent<HTMLElement>) {
    if (e.key==="Escape") {
      e.preventDefault();
      if (last.current) show(last.current); else onHide();
      return;
    }
    const rows = Array.from(e.currentTarget.querySelectorAll("button"));
    const pos = rows.indexOf(document.activeElement as HTMLButtonElement);
    const index = e.key==="ArrowDown" ? pos+1 : e.key==="ArrowUp" ? Math.max(0,pos)-1 :
      e.key==="Home" ? 0 : e.key==="End" ? rows.length-1 : null;
    if (index!==null) { e.preventDefault(); rows[(index+rows.length)%rows.length].focus(); }
  }
  function resize(px:number) {
    if (expanded) onExpand();
    const w = Math.round(Math.min((panel.current?.parentElement?.clientWidth ?? 1180)-410, Math.max(325,px)));
    setWidth(w);
    try { localStorage.setItem("switchyard.code.panelWidth",String(w)); } catch { /* optional */ }
  }
  function drag(e:PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !panel.current) return;
    resize(panel.current.getBoundingClientRect().right-e.clientX);
  }
  return <aside className={"code-review"+(expanded?" wide":"")} hidden={!current} ref={panel}
    style={!expanded && width ? {width} : undefined} aria-label="Code side panel">
    <div className="cd-resize" title="Resize panel" role="separator" aria-label="Resize panel"
      aria-orientation="vertical" tabIndex={0} aria-valuenow={Math.round(panel.current?.clientWidth??width??420)}
      aria-valuemin={325} aria-valuemax={Math.max(325,(panel.current?.parentElement?.clientWidth??1440)-410)}
      onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={drag} onKeyDown={e=>{
        if (e.key!=="ArrowLeft" && e.key!=="ArrowRight") return;
        e.preventDefault(); resize((panel.current?.clientWidth??420)+(e.key==="ArrowLeft"?32:-32));
      }}/>
    <div className="cd-strip">
      {open.map(tab=>{
        const {icon:Glyph, label, shortcut} = tools.find(t=>t.id===tab)!;
        return <div className="cd-tab" key={tab} data-current={tab===active}>
          <button data-code={tab} title={label+(shortcut?" ("+shortcut+")":"")} aria-label={label} aria-pressed={tab===active}
            onClick={()=>show(tab)} onAuxClick={e=>{if(e.button===1) close(tab);}}>
            <Glyph size={16}/><span>{label}</span>
          </button>
          {tab===active && <button aria-label={"Close "+label} title={"Close "+label} onClick={()=>close(tab)}><X size={13}/></button>}
        </div>;
      })}
      <button data-code="add-tool" title="Open a tool" aria-label="Open a tool" onClick={()=>show("menu")}><Plus size={19}/></button>
      <div className="cd-spacer"/>
      <button data-code="expand-inspector" title={expanded?"Restore width":"Expand panel"} aria-label={expanded?"Restore width":"Expand panel"} onClick={onExpand}>
        {expanded ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}
      </button>
      <button data-code="close-inspector" aria-label="Hide side panel" title="Hide side panel" onClick={onHide}><X size={17}/></button>
    </div>
    {current==="menu" && <nav className="cd-tools" aria-label="Code tools" tabIndex={-1} onKeyDown={menuKey}>
      {tools.map(({id,label,icon:Glyph,shortcut})=><button key={id} data-tool={id} onClick={()=>show(id)}>
        <Glyph size={19}/><span>{label}</span>{shortcut && <kbd>{shortcut}</kbd>}{id==="tasks" && count>0 && <small>{count}</small>}
      </button>)}
    </nav>}
    {open.map(tab=><div key={tab} hidden={active!==tab} className="cd-pane">
      {projectId && (tab==="files" || tab==="changes") && <Inspector projectId={projectId} tab={tab} revision={revision} onBrowse={path=>show("browser",path)}
        target={target?.tab===tab && target.path ? target : undefined} onAttach={onAttach} onClose={onHide}/>}
      {tab==="browser" && <BrowserPanel projectId={projectId??":web"} active={active===tab}
        entry={active===tab && target?.path ? {path:target.path,seq:target.seq} : undefined}/>}
      {projectId && tab==="terminal" && <Suspense fallback={<span className="code-loading">Opening terminal…</span>}>
        <TerminalPanel projectId={projectId} active={active===tab}/>
      </Suspense>}
      {tab==="summary" && active===tab && summary}
      {projectId && tab==="chat" && <SideChat projectId={projectId} active={active===tab} mainId={mainId} state={state}
        onSession={onSession} onOpen={path=>show("files",path)} onReview={()=>show("changes")} onAttach={onAttach}/>}
      {projectId && tab==="tasks" && <TasksPanel projectId={projectId} mainId={mainId} state={state} onSession={onSession}/>}
    </div>)}
  </aside>;
}
