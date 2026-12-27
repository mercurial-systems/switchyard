import Raise, { raiseSpaces } from "./views/Raise";
// The shell, laid out like a desktop chat app: a sidebar (brand, new chat, search, the spaces, the departments by group
// with health dots, and the founder's row) beside the main column (a slim bar with the page name, the company counts and
// the master STOP; the app banners; the stage = the current route's view). Home is the chat with the founder's
// assistant. The task drawer overlays. ⌘K quick jump, ⌘B folds the sidebar, esc closes overlays.
import { Activity, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CommandPalette, type CommandItem } from "@/components/motion/command-palette";
import { NumberTicker } from "@/components/motion/number-ticker";
import { Avatar, Dot, ErrorBoundary, Icon, Pill, useNow } from "./components";
import { bridge as assistant } from "./views/ceo-assistant";
import { useCodeSettings, closeCodeSettings, useCodeMode, setCodeMode, closeTask, navigate, openTask, parseRoute, routeKey, useOpenTask, useRoute, type Route } from "./lib/routes";
import { ceoItems, deptGroups, deptStats, isPendingReview, openCounts, presenceOf } from "./lib/select";
import { append, stopAll, useSwitchyard, useSnapshot } from "./lib/store";
import type { SwitchyardInfo, Snapshot } from "./lib/types";
import SwitchyardMap from "./views/SwitchyardMap";
import CeoOffice from "./views/CeoOffice";
import Home from "./views/Home";
import TownHall from "./views/TownHall";
import CoordinationHub from "./views/CoordinationHub";
import Library from "./views/Library";
import ReviewRoom from "./views/ReviewRoom";
import Department from "./views/Department";
import Agent from "./views/Agent";
import TaskDrawer from "./views/TaskDrawer";
import Harness from "./views/Harness";
import { api } from "./lib/api";

import { useWaiting } from "./lib/harness";
import { ModeSwitch } from "./code/ModeSwitch";
const CodeWorkspace = lazy(() => import("./code/Workspace"));
import { AgentCursors, CursorsToggle, setCursorsOn } from "./agentic/AgentCursors";
import Onboarding from "./views/Onboarding";
import yardArt from "./assets/art/yard-a.webp";
import "./settings.css";
// Atlas pulls in three.js: loaded only when it opens
const Atlas = lazy(() => import("./atlas/Atlas"));
import { DropToImport, ImportSheet } from "./views/ImportSheet";
import { archive, hasComputer, openImport } from "./lib/computer";
import { MOD } from "./os";
const Connections = lazy(() => import("./views/Connections"));
const YourAgents = lazy(() => import("./views/YourAgents"));
const Messaging = lazy(() => import("./views/Messaging"));
const Computer = lazy(() => import("./views/Computer"));
const Models = lazy(() => import("./views/Models"));
const Memory = lazy(() => import("./views/Memory"));
const Hire = lazy(() => import("./views/Hire"));

// ------------------------------------------------------------------ switching startups: the veil
// Switching is in place (electron/main.cjs switchTo): the window draws a veil with the startup's mark, the record under it
// changes, the page reloads into the new startup behind the veil, and the veil lifts once it is drawn. No restart.
type Veil = { name: string; phase: "in" | "hold" | "out" };
let setVeilNow: ((v: Veil | null) => void) | null = null;
const VEIL_KEY = "switchyard.switching";
export function beginSwitch(name: string) { try { sessionStorage.setItem(VEIL_KEY, name); } catch { /* a nicety */ } setVeilNow?.({ name, phase: "in" }); }
function intoStartup(name: string) {
  beginSwitch(name);
  try { localStorage.removeItem("switchyard.view"); } catch { /* a convenience */ }   // each startup opens on its Home
  setTimeout(() => location.reload(), 340);
}
function SwitchVeil() {
  const [v, setV] = useState<Veil | null>(() => { try { const n = sessionStorage.getItem(VEIL_KEY); return n !== null ? { name: n, phase: "hold" } : null; } catch { return null; } });
  setVeilNow = setV;
  useEffect(() => (window as unknown as { switchyard?: { onCompany?(cb: (m: { company?: string }) => void): () => void } }).switchyard?.onCompany?.((m) => intoStartup(m?.company || "your startup")) ?? undefined, []);
  useEffect(() => {
    if (v?.phase === "out") {
      const done = setTimeout(() => setV(null), 550);
      return () => clearTimeout(done);
    }
    if (v?.phase !== "hold") return;
    try { sessionStorage.removeItem(VEIL_KEY); } catch { /* a nicety */ }
    const t1 = setTimeout(() => setV((x) => (x ? { ...x, phase: "out" } : x)), 650);
    return () => clearTimeout(t1);
  }, [v?.phase]);
  if (!v) return null;
  return <div className={`sy-veil ${v.phase}`} aria-live="polite">
    <div className="sy-veil-in"><span className="sy-veil-tile">{(v.name.trim()[0] ?? "S").toUpperCase()}</span><b>{v.name}</b><i /></div>
  </div>;
}

export default function App() { return <><AppBody /><SwitchVeil /></>; }
function AppBody() {
  const { snapshot, loading, error, reload, setup } = useSwitchyard();
  const route = useRoute(); const task = useOpenTask();
  const coding = useCodeMode();
  const settings = useCodeSettings();
  const [visitedCode, setVisitedCode] = useState(false);
  useEffect(() => {
    if (coding) { setPalette(false); setVisitedCode(true); }
  }, [coding]);
  const [palette, setPalette] = useState(false);
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem("switchyard.side") === "folded"; } catch { return false; } });
  const fold = (v: boolean) => { setFolded(v); try { localStorage.setItem("switchyard.side", v ? "folded" : "open"); } catch { /* a convenience */ } };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "1" || e.key === "2") && !document.querySelector("dialog:modal")) {
        e.preventDefault(); setCodeMode(e.key === "2"); return;
      }
      if (!coding && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      if (!e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") { e.preventDefault(); setFolded((f) => { try { localStorage.setItem("switchyard.side", f ? "open" : "folded"); } catch { /* a convenience */ } return !f; }); return; }
      if (!coding && e.key === "Escape" && !palette && task) closeTask();
    };
    addEventListener("keydown", onKey); return () => removeEventListener("keydown", onKey);
  }, [coding, palette, task]);
  useEffect(() => archive.onMenu((what) => { if (what === "import" || what === "restore") setCodeMode(false); if (what === "import") openImport(); if (what === "restore") openImport({ restore: true }); }), []);
  useEffect(() => api.onNavigate((r) => { const x = parseRoute(r); if (x) { closeTask(); navigate(x); } }), []);

  const roster = snapshot?.roster;
  const [info, setInfo] = useState<SwitchyardInfo | null>(null);
  useEffect(() => { api.info().then(setInfo, () => setInfo(null)); }, []);
  const full = route.name === "raise" || route.name === "map" || route.name === "harness" || route.name === "atlas" || route.name === "home" || route.name === "computer";

  const settingUp = useRef(false); const [, bump] = useState(0);
  // Setup stays on screen until the founder walks in: the company appearing on disk must not cut the last screen short.
  if ((setup && !snapshot) || settingUp.current) { settingUp.current = true; return <div className="switchyard setup"><ErrorBoundary name="setup"><Onboarding onDone={async (code) => { navigate({ name: "home" }); await reload(); if(code){setCodeMode(true); navigate({name:"models"});} settingUp.current = false; bump((n) => n + 1); }} /></ErrorBoundary></div>; }

  return <div className={`switchyard ${folded ? "side-folded" : ""}`}>
    <Activity mode={coding && snapshot ? "hidden" : "visible"}>
    <ErrorBoundary name="sidebar"><Side route={route} folded={folded} onFold={() => fold(true)} onSearch={() => setPalette(true)} /></ErrorBoundary>
    <div className="main">
      <ErrorBoundary name="top bar"><Bar route={route} folded={folded} onUnfold={() => fold(false)} onSearch={() => setPalette(true)} /></ErrorBoundary>
      {snapshot && <Banners info={info} stopped={snapshot.settings.autonomyPaused} />}
      {snapshot && <StageArt at={route.name === "raise" ? "raise" : routeKey(route)} />}
      <main className={`stage ${full ? "full" : ""}`}>
        {error && snapshot && <div className="banner caution stage-banner"><Dot s="caution" /><div className="txt">Could not re-read the event log: {error}. Showing the last good copy.</div><button className="small" onClick={() => void reload()}>retry</button></div>}
        {!snapshot ? (loading
          ? <div className="view"><div className="empty">Reading the Switchyard…</div></div>
          : <div className="view"><div className="banner nogo"><Dot s="nogo" /><div className="txt">The Switchyard could not be loaded: {error}</div><button className="small" onClick={() => void reload()}>retry</button></div></div>)
          : <ErrorBoundary name={routeKey(route)}><View route={route} /></ErrorBoundary>}
      </main>
    </div>
    {snapshot && task && <ErrorBoundary name="task drawer"><TaskDrawer id={task} onClose={closeTask} /></ErrorBoundary>}
    {snapshot && <Palette s={snapshot} open={palette} onClose={() => setPalette(false)} />}
    {snapshot && <ErrorBoundary name="import"><ImportSheet /><DropToImport /></ErrorBoundary>}
    {snapshot && <ErrorBoundary name="agent cursors"><AgentCursors /></ErrorBoundary>}
    </Activity>
    {snapshot && coding && settings && <CodeSettings key={settings} page={settings}/>}
    {snapshot && (coding || visitedCode) && <ErrorBoundary name="Code">
        <Suspense fallback={<div className="code-opening">Opening Code…</div>}>
          <CodeWorkspace visible={coding} folded={folded} fold={fold} startup={<Startups company={snapshot.roster.company} />}
            banners={<Banners info={info} stopped={false} />} />
        </Suspense>
      </ErrorBoundary>}
  </div>;
}

function CodeSettings({page}:{page:"models"|"connections"}) {
  const ref=useRef<HTMLDialogElement>(null);
  const name=page==="models"?"Models":"Plugins";
  useEffect(()=>{
    const el=ref.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  return <dialog ref={ref} className="code-settings" aria-label={name}
    onCancel={e=>{e.preventDefault();closeCodeSettings();}}
    onKeyDown={e=>{if(e.key==="Escape" && ref.current?.querySelector(".cn-dialog")) e.preventDefault();}}>
    <header><Icon name={page==="models"?"chip":"plug"} size={17}/>{name}
      <button aria-label={"Close "+name} onClick={closeCodeSettings}><Icon name="x" size={17}/></button>
    </header>
    <ErrorBoundary name={name}><Suspense fallback={<p role="status">Opening {name}…</p>}>
      {page==="models"?<Models/>:<Connections/>}
    </Suspense></ErrorBoundary>
  </dialog>;
}

function View({ route }: { route: Route }) {
  switch (route.name) {
    case "home": return <Home />;
    case "raise": return <Raise tab={route.tab} />;
    case "map": return <SwitchyardMap />;
    case "ceo": return <CeoOffice />;
    case "townhall": return <TownHall />;
    case "hub": return <CoordinationHub />;
    case "library": return <Library path={route.path} />;
    case "review": return <ReviewRoom />;
    case "dept": return <Department key={route.id} id={route.id} tab={route.tab} />;
    case "agent": return <Agent key={route.id} id={route.id} />;
    case "harness": return <Harness />;
    case "connections": return <Suspense fallback={null}><Connections /></Suspense>;
    case "agents": return <Suspense fallback={null}><YourAgents /></Suspense>;
    case "messaging": return <Suspense fallback={null}><Messaging /></Suspense>;
    case "computer": return <Suspense fallback={null}><Computer route={route} /></Suspense>;
    case "models": return <Suspense fallback={null}><Models /></Suspense>;
    case "memory": return <Suspense fallback={null}><Memory /></Suspense>;
    case "hire": return <Suspense fallback={null}><Hire /></Suspense>;
    case "atlas": return <Suspense fallback={<div className="view"><div className="empty">Opening Atlas…</div></div>}><Atlas /></Suspense>;
  }
}

// ------------------------------------------------------------------ the spaces
const SPACES: { route: Route; label: string; icon: string }[] = [
  { route: { name: "home" }, label: "Home", icon: "home" },
  { route: { name: "ceo" }, label: "Founder's Office", icon: "ceo" },
  { route: { name: "raise" }, label: "Raise", icon: "wallet" },
  { route: { name: "review" }, label: "Review Room", icon: "review" },
  { route: { name: "townhall" }, label: "Town Hall", icon: "townhall" },
  { route: { name: "hub" }, label: "Coordination Hub", icon: "hub" },
  { route: { name: "hire" }, label: "Hire for a job", icon: "agent" },
  { route: { name: "memory" }, label: "Company memory", icon: "spark" },
  { route: { name: "map" }, label: "Company map", icon: "map" },
  { route: { name: "atlas" }, label: "Atlas", icon: "atlas" },
  { route: { name: "library" }, label: "Library", icon: "library" },
  { route: { name: "harness" }, label: "Harness", icon: "harness" },
  { route: { name: "computer" }, label: "Computer", icon: "computer" },
  { route: { name: "connections" }, label: "Connections", icon: "plug" },
  { route: { name: "messaging" }, label: "Messaging", icon: "message" },
  { route: { name: "agents" }, label: "Your agents", icon: "agent" },
  { route: { name: "models" }, label: "Models", icon: "chip" },
];
const go = (r: Route) => (e: { preventDefault(): void }) => { e.preventDefault(); navigate(r); };

// ------------------------------------------------------------------ sidebar
function Side({ route, folded, onFold, onSearch }: { route: Route; folded: boolean; onFold: () => void; onSearch: () => void }) {
  const s = useSnapshot();
  const waiting = useWaiting().length;
  const c = openCounts(s);
  const counts: Partial<Record<Route["name"], number>> = { ceo: ceoItems(s).count, review: s.deliverables.filter(isPendingReview).length, harness: waiting, memory: (s.lessons ?? []).filter((l) => l.status === "active" && l.needsRewrite).length };
  const deptId = route.name === "dept" ? route.id : route.name === "agent" ? s.roster.agents.find((a) => a.id === route.id)?.department : null;
  const [shut, setShut] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem("switchyard.groups") || "{}"); } catch { return {}; } });
  const toggle = (g: string) => setShut((x) => { const n = { ...x, [g]: !x[g] }; try { localStorage.setItem("switchyard.groups", JSON.stringify(n)); } catch { /* a convenience */ } return n; });
  const newChat = () => { navigate({ name: "home" }); void assistant?.assistantReset().catch(() => {}); };
  return <aside className="side" aria-hidden={folded}>
    <div className="side-top"><button className="icon ghost" onClick={onFold} title={`Hide the sidebar (${MOD}B)`}><Icon name="sidebar" size={15} /></button></div>
    <ModeSwitch coding={false} />
    <Startups company={s.roster.company} />
    <div className="side-acts">
      <button className="side-row" onClick={newChat} title="Start a new conversation with your assistant; the current one is kept on disk"><Icon name="plus" size={15} /><span>New chat</span></button>
      <button className="side-row" onClick={onSearch} title="Jump to an agent, department or task"><Icon name="search" size={15} /><span>Search</span><kbd>{MOD}K</kbd></button>
      <button className="side-row" onClick={() => openImport()} title="Bring in documents, folders, a zip or a GitHub repository. You can also drop them anywhere in this window."><Icon name="upload" size={15} /><span>Import</span></button>
    </div>
    <nav className="rail">
      {SPACES.map((x) => <a key={x.label} href="#" data-sy-id={`rail.${x.route.name}`} className={route.name === x.route.name ? "active" : ""} onClick={go(x.route)}>
        <Icon name={x.icon} size={15} /><span className="ellipsis">{x.label}</span>{counts[x.route.name] ? <span className="badge">{counts[x.route.name]}</span> : null}
      </a>)}
      <div className="rail-h">Departments</div>
      {deptGroups(s).map((g) => <div key={g.group} className={`grp ${shut[g.group] ? "shut" : ""}`}>
        <button className="grp-h" onClick={() => toggle(g.group)} aria-expanded={!shut[g.group]}><span className="ellipsis">{g.group}</span><Icon name="down" size={10} /></button>
        {!shut[g.group] && g.depts.map((d) => { const st = deptStats(s, d.id); return <a key={d.id} href="#" data-sy-id="rail.dept" data-dept={d.id} className={deptId === d.id ? "active" : ""} title={`${d.name} · health ${st.health === "unknown" ? "no activity" : st.health} · ${st.openTasks} open tasks · ${st.openBlockers} in review`} onClick={go({ name: "dept", id: d.id })}>
          <Dot s={st.health} /><span className="ellipsis">{d.name}</span>{st.openTasks > 0 && <span className="n">{st.openTasks}</span>}
        </a>; })}
      </div>)}
    </nav>
    <div className="side-foot">
      <button className="side-me" onClick={() => navigate({ name: "ceo" })} title="Founder's Office: what waits on you, and the levers">
        <Avatar name={s.roster.ceo.name} size={26} /><span className="who"><b>{s.roster.ceo.name}</b><i>{s.roster.company || s.roster.ceo.title}</i></span>
        {c.ceo > 0 && <span className="n" title={`${c.ceo} waiting on you`}>{c.ceo}</span>}
      </button>
    </div>
  </aside>;
}

// ------------------------------------------------------------------ startups: one app, many companies
/** The startup this window runs, and the others on this computer. With only one it offers to create another; once there
 *  are two or more it switches between them (each startup is its own folder; switching reopens the app on it). */
function Startups({ company }: { company: string }) {
  const [list, setList] = useState<{ path: string; company: string; current: boolean }[]>([]);
  const [open, setOpen] = useState(false); const [making, setMaking] = useState(false); const [name, setName] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const load = () => { if (hasComputer()) void archive.companies().then(setList, () => {}); };
  useEffect(load, [company]);
  useEffect(() => { if (!open) return; const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setMaking(false); setErr(null); } }; addEventListener("mousedown", off); return () => removeEventListener("mousedown", off); }, [open]);
  if (!hasComputer()) return null;
  const others = list.filter((x) => !x.current);
  const many = others.length > 0;
  const tile = (n: string) => (n.trim()[0] ?? "S").toUpperCase();
  const create = async (e: { preventDefault(): void }) => {
    e.preventDefault(); if (!name.trim()) return; setBusy(true); setErr(null);
    setOpen(false); beginSwitch(name.trim());
    try { await archive.create(name.trim()); } catch (x) { setVeilNow?.(null); setOpen(true); setErr((x as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); setBusy(false); }
  };
  const switchTo = async (p: string, name: string) => { setErr(null); setBusy(true); setOpen(false); beginSwitch(name); try { const ok = await archive.open(p); if (!ok) { setBusy(false); setVeilNow?.(null); } } catch (x) { setVeilNow?.(null); setOpen(true); setErr((x as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); setBusy(false); } };
  return <div className="side-co" ref={ref}>
    <button onClick={() => { setOpen((x) => !x); load(); if (!many) setMaking(true); }} title={many ? "Switch to another startup" : "Create another startup"} data-sy-id="side.startups">
      <span className="co-tile">{tile(company || "S")}</span><span className="co-name">{company || "Your startup"}</span>
      <span className="co-act">{many ? "Switch" : "+ New startup"}</span>
    </button>
    {open && <div className="side-co-menu" role="menu">
      {many && <><div className="co-h">Your startups</div>
        {list.map((x) => <button key={x.path} className="co-item" data-on={x.current || undefined} disabled={x.current || busy} onClick={() => void switchTo(x.path, x.company)} title={x.path}>
          <span className="co-tile">{tile(x.company)}</span><span className="ellipsis">{x.company}{list.filter((y) => y.company === x.company).length > 1 && <em className="co-where"> · {x.path.split(/[\\/]/).filter(Boolean).slice(-1)[0]}</em>}</span>{x.current && <small>open</small>}
        </button>)}
        <hr /></>}
      {!making ? <button className="co-item" onClick={() => setMaking(true)}><span className="co-tile">+</span><span>Create another startup</span></button>
        : <form onSubmit={(e) => void create(e)}>
          <div className="co-note">A new startup gets its own folder, team, record and agents. {company || "This one"} stays exactly as it is, one click away here.</div>
          <input autoFocus placeholder="The new startup's name" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="row"><button type="button" className="ghost small" onClick={() => { setMaking(false); if (!many) setOpen(false); }}>Cancel</button><button type="submit" className="primary small" disabled={!name.trim() || busy}>{busy ? "Opening…" : "Create and open"}</button></div>
        </form>}
      {err && <div className="co-err">{err}</div>}
    </div>}
  </div>;
}

// ------------------------------------------------------------------ the yard, behind every page
/** The painting sits at the foot of every page. Where a page's content reaches down into it, it goes soft and dark
 *  behind that content so everything on top stays easy to read; on a page that ends above it, it shows clear. */
function StageArt({ at }: { at: string }) {
  const [veil, setVeil] = useState(true); const [clip, setClip] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const look = () => {
      const stage = document.querySelector<HTMLElement>("main.stage"); const art = ref.current; if (!stage || !art) return;
      const box = stage.getBoundingClientRect(); const top = box.bottom - box.height * 0.3;   // where the picture begins to show
      const end = stage.querySelector<HTMLElement>("[data-art-end]") ?? (stage.classList.contains("full") ? null : stage.querySelector<HTMLElement>(".view > :last-child"));
      const all = !end || stage.scrollHeight > stage.clientHeight + 2 || end.getBoundingClientRect().bottom > top;
      setVeil(all);
      // a part of the page that always sits on the picture (Home's side panel) gets the soft copy under it, and only there
      const part = all ? null : stage.querySelector<HTMLElement>("[data-art-soft]");
      if (!part) { setClip(null); return; }
      const a = art.getBoundingClientRect(), r = part.getBoundingClientRect(); const pc = (n: number, of: number) => `${Math.max(0, (n / Math.max(1, of)) * 100).toFixed(2)}%`;   // shares, so the app's zoom does not matter
      setClip(`inset(${pc(r.top - a.top, a.height)} ${pc(a.right - r.right, a.width)} ${pc(a.bottom - r.bottom, a.height)} ${pc(r.left - a.left, a.width)})`);
    };
    look(); const t = setInterval(look, 500); addEventListener("resize", look);
    return () => { clearInterval(t); removeEventListener("resize", look); };
  }, [at]);
  return <div ref={ref} className={`stage-art ${veil ? "veil" : clip ? "part" : ""}`} aria-hidden>
    <img src={yardArt} alt="" draggable={false} />
    <div className="stage-art-soft" style={clip && !veil ? { clipPath: clip } : undefined}><img src={yardArt} alt="" draggable={false} /></div>
  </div>;
}

// ------------------------------------------------------------------ the bar over the stage
function Bar({ route, folded, onUnfold, onSearch }: { route: Route; folded: boolean; onUnfold: () => void; onSearch: () => void }) {
  const s = useSnapshot(); const now = useNow(1000); const c = openCounts(s); const d = new Date(now);
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const utc = d.toISOString().slice(11, 16);
  const here = (() => {
    if (route.name === "dept") { const x = s.roster.departments.find((q) => q.id === route.id); return { crumb: x?.group ?? "Department", title: x?.name ?? route.id }; }
    if (route.name === "agent") { const a = s.roster.agents.find((q) => q.id === route.id); const x = s.roster.departments.find((q) => q.id === a?.department); return { crumb: x?.name ?? "Agent", title: a?.name ?? route.id, to: x ? ({ name: "dept", id: x.id } as Route) : undefined }; }
    return { crumb: s.roster.company || "Switchyard", title: SPACES.find((x) => x.route.name === route.name)?.label ?? "" };
  })();
  return <header className="bar">
    {folded && <span className="bar-lead">
      <button className="icon ghost" onClick={onUnfold} title={`Show the sidebar (${MOD}B)`}><Icon name="sidebar" size={16} /></button>
      <button className="icon ghost" onClick={onSearch} title={`Search (${MOD}K)`}><Icon name="search" size={16} /></button>
    </span>}
    {folded && <ModeSwitch coding={false} compact />}
    <div className="bar-here">{here.to ? <a href="#" onClick={go(here.to)}>{here.crumb}</a> : <span>{here.crumb}</span>}<i>/</i><b className="ellipsis">{here.title}</b></div>
    <div className="bar-counts">
      <span title="agents working now: a live run, or their own Switchyard state"><Dot s={c.working ? "go" : "unknown"} /><b><NumberTicker value={c.working} /></b> working</span>
      <span title="open tasks (to do, in progress, in review, awaiting sign-off)"><b><NumberTicker value={c.tasks} /></b> open</span>
      <span title="items in review anywhere in the company: the sensitive ones wait on you, the rest are back with their owners"><b><NumberTicker value={c.blockers} /></b> in review</span>
      <span title="deliverables awaiting review"><b><NumberTicker value={c.reviews} /></b> in review</span>
      {s.corruptLines > 0 && <Pill s="caution" title="lines in state/events.jsonl that failed to parse were skipped">{s.corruptLines} unreadable log lines</Pill>}
    </div>
    <div className="bar-clock" title={`${d.toString()} · ${utc}Z`}>{hm}</div>
    <CursorsToggle />
    <StopControl s={s} />
  </header>;
}

// ------------------------------------------------------------------ the master STOP (Stop all sessions)
/** STOP: one click, no confirmation: autonomy.paused, and every session in every department stops (electron/main.cjs
 * switchyard:stopAll). Stopped: when it began, and Resume (autonomy.resumed). The Founder's Office and Review Room use the same
 * switch (ceo-levers.tsx KillSwitch). */
function StopControl({ s }: { s: Snapshot }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const act = (f: () => Promise<unknown>) => async () => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const fail = err && <span className="stop-err" title={err}>{err}</span>;
  if (!s.settings.autonomyPaused) return <span className="stop-ctl">
    <button className="stop-all big" disabled={busy} onClick={act(() => stopAll("the top bar"))} title="Stop company sessions and hold queues until you press Resume. Code sessions keep running."><Icon name="stop" size={11} />Stop all</button>{fail}
  </span>;
  const at = s.settings.pausedAt ? new Date(s.settings.pausedAt) : null;
  return <span className="stop-ctl">
    <span className="stopped-tag" title={at ? `Stopped · since ${at.toString()}` : "Stopped · this Switchyard has not been started yet"}><Dot s="nogo" /><b>Stopped</b><i>{at ? `since ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}` : "not started yet"}</i></span>
    <button className="resume" disabled={busy} onClick={act(() => { setCursorsOn(true); return append("autonomy.resumed", { note: "resumed from the top bar" }); })} title="let sessions, queues and the automatic steps start again">Resume</button>{fail}
  </span>;
}

/** Across every screen, under the bar: a test window, everything stopped, a core version mismatch. */
function Banners({ info, stopped }: { info: SwitchyardInfo | null; stopped: boolean }) {
  if (!info?.test && !stopped && !info?.coreNotice) return null;
  return <div className="app-banners">
    {info?.test && <div className="app-banner test" title={`state: ${info.stateDir} · home: ${info.home}`}><b>TEST · scratch data</b><span>This window works on a scratch record ({info.stateDir}), not the switchyard.</span></div>}
    {info?.coreNotice && <div className="app-banner caution"><b>{info.coreNotice}</b><span>This app runs its own copy of the Switchyard code ({info.core}).</span></div>}
    {stopped && <div className="app-banner stopped"><b>Company work is stopped.</b><span>Press Resume to restart department sessions and queues. Code sessions run independently.</span></div>}
  </div>;
}

// ------------------------------------------------------------------ ⌘K palette (beUI CommandPalette)
/** Spaces, departments, agents and tasks (newest first). ⌘K is the shell's own shortcut, so the palette's is off. */
function Palette({ s, open, onClose }: { s: Snapshot; open: boolean; onClose: () => void }) {
  // Keep the palette mounted for its exit animation, but don't build and
  // search every agent/task on each event while the palette is closed.
  const source = open ? s : null;
  const items = useMemo<CommandItem[]>(() => {
    if (!source) return [];
    const s = source;
    const out: CommandItem[] = SPACES.map((x) => ({ id: `space:${x.label}`, label: x.label, group: "Spaces", onSelect: () => navigate(x.route) }));
    out.push({ id: "workspace:code", label: "Code", group: "Spaces", keywords: ["project","coding","repository"], onSelect: () => setCodeMode(true) });
    for (const [tab,label] of raiseSpaces) out.push({ id: "raise:" + tab, label, group: "Raise", keywords: ["fundraising",tab], onSelect: () => navigate({name:"raise",tab}) });
    for (const d of s.roster.departments) out.push({ id: `dept:${d.id}`, label: d.name, group: "Departments", hint: d.group, keywords: [d.id, d.group], onSelect: () => navigate({ name: "dept", id: d.id }) });
    const dn = new Map(s.roster.departments.map((d) => [d.id, d.name]));
    for (const a of s.roster.agents) out.push({ id: `agent:${a.id}`, label: a.name, group: "Agents", keywords: [a.id, a.title, a.department, dn.get(a.department) ?? ""],
      badge: <span className="truncate text-xs text-muted-foreground">{a.title} · {dn.get(a.department) ?? a.department} · {presenceOf(s, a.id).replace("_", " ")}</span>, onSelect: () => navigate({ name: "agent", id: a.id }) });
    for (const t of [...s.tasks].reverse()) out.push({ id: `task:${t.id}`, label: t.title, group: "Tasks", keywords: [t.id, t.department, dn.get(t.department) ?? ""],
      badge: <span className="truncate text-xs text-muted-foreground">{t.id} · {dn.get(t.department) ?? t.department} · {t.status.replace("_", " ")}</span>, onSelect: () => openTask(t.id) });
    return out;
  }, [source]);
  return <>
    {open && <i data-overlay hidden />}
    <CommandPalette items={items} shortcut="" open={open} onOpenChange={(o) => { if (!o) onClose(); }} placeholder="Jump to an agent, department, space or task…" emptyMessage="No match." />
  </>;
}
