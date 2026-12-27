import { navigate as navigateShell } from "../../lib/routes";
import { RaiseNavigation, pageFromTab, type Page } from "./RaiseNavigation";
import { Action } from "@fund/controls";
import { Launchpad } from "./Launchpad";
import { deckStore } from "../deck/deckStore";
import { Overview } from "./Overview";
import { lazy, Suspense, useEffect, useState, useCallback } from "react";
import { LayoutDashboard, Bot, Building2, CheckSquare, Command, FolderLock, Globe, ClipboardList, Kanban,  MessageSquareText, Network, Presentation, Plus, Settings2 } from "lucide-react";

import type { Bootstrap, SessionSnapshot } from "@shared/contracts";
import type { DomainSnapshot } from "@shared/domain";
import { ApprovalsPage } from "./ApprovalsPage";
import { CommandPalette, type CommandItem } from "./CommandPalette";
import { CompanyPage } from "./CompanyPage";
import { runwayStore } from "../state/runwayStore";
import { SettingsPage } from "./SettingsPage";
import { TranscriptBench, transcriptBenchSize } from "./TranscriptBench";
import { PageSkeleton } from "./Page";
import { ConsolePage } from "./ConsolePage";
const DeckPage = lazy(() => import("../deck/DeckPage").then(m=>({default:m.DeckPage})));
import { DesignPage } from "./DesignPage";
import { agentLabel } from "./Transcript";
import { BrowserPane } from "./BrowserPane";
import { useBrowser } from "../state/browserStore";
const GraphPage = lazy(() => import("./graph/GraphPage").then(m=>({default:m.GraphPage})));
const PipelinePage = lazy(() => import("./pipeline/PipelinePage").then(m=>({default:m.PipelinePage})));
const ApplicationsPage = lazy(() => import("./ApplicationsPage").then(m=>({default:m.ApplicationsPage})));
import { DataroomPage } from "./DataroomPage";

export function Shell({ tab, bootstrap, domain }: { tab?: string; bootstrap: Bootstrap; domain: DomainSnapshot | null }) {
    const page = pageFromTab(tab);
    const setPage = (next: Page) => navigateShell({name:"raise", tab:next});
    const [teamOpen,setTeamOpen] = useState(false);
    const [paletteOpen, setPaletteOpen] = useState(false);
    const [dockOpen, setDockOpen] = useState(false);
    const showDock = useCallback(() => setDockOpen(true), []);
    const [inspector, setInspector] = useState(false);
    const toggleInspector = () => setInspector((current) => !current);
    const [graphFocus, setGraphFocus] = useState<{ id: string; at: number } | null>(null);
    const active = runwayStore.get().active;
    const ready = bootstrap.agents.filter(a=>a.state==="ready");
    const preferred = ready.find(a=>a.id===bootstrap.defaultAgentId) ?? ready[0];
    const [follow,setFollow] = useState<string|null>(null);
    useEffect(()=>{
        if(!follow || page!=="console" || active?.summary.id!==follow)return;
        return window.runway.subscribe(event=>{
            if(event.type!=="deck" || event.actor!=="agent:"+follow)return;
            setFollow(null);
            void deckStore.open(event.state.deckId);
            setPage("deck");
            setDockOpen(true);
        });
    },[follow,page,active?.summary.id]);
    const browser = useBrowser();
    const transcriptBench = transcriptBenchSize();
    const pendingCount = domain?.approvals.filter((approval) => approval.status === "pending").length ?? 0;

    useEffect(() => {
        const keydown = (event: KeyboardEvent) => {
            // Cmd/Ctrl+K always belongs to Switchyard's global search.
            if (event.defaultPrevented || document.querySelector(".scrim,.palette,[data-overlay],.sy-veil,dialog[open],[role=dialog]")) return;
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
                event.preventDefault();
                setDockOpen((current) => !current);
            }
        };
        // /resume in the console opens the palette on the session list.
        const palette = () => setPaletteOpen(true);
        window.addEventListener("keydown", keydown);
        window.addEventListener("runway:palette", palette);
        return () => {
            window.removeEventListener("keydown", keydown);
            window.removeEventListener("runway:palette", palette);
        };
    }, []);

    const navigate = (next: Page) => {
        setFollow(null);
        setDockOpen(false);
        setPage(next === "console" && !active && !preferred && !bootstrap.sessions.length && bootstrap.daemon.state !== "starting" ? "settings" : next);
        setPaletteOpen(false);
    };
    useEffect(() => {
        const edit = () => {
            setFollow(null);
            setDockOpen(false);
            navigateShell({name:"raise",tab:"deck"});
        };
        window.addEventListener("raise:edit-deck", edit);
        return () => window.removeEventListener("raise:edit-deck", edit);
    }, []);
    const commands: CommandItem[] = [
        {id:"home",label:"New conversation",group:"Actions",icon:Plus,onSelect:()=>navigate("home")},
        { id: "overview", label: "Fundraising overview", group: "Navigate", icon: LayoutDashboard, onSelect: () => navigate("overview") },
        { id: "console", label: "Open chat", group: "Navigate", icon: MessageSquareText, onSelect: () => navigate("console") },
        { id: "company", label: "Go to Company", group: "Navigate", icon: Building2, onSelect: () => navigate("company") },
        { id: "deck", label: "Go to Deck", group: "Navigate", icon: Presentation, onSelect: () => navigate("deck") },
        { id: "graph", label: "Go to Investor Graph", group: "Navigate", icon: Network, onSelect: () => navigate("graph") },
        { id: "pipeline", label: "Go to Pipeline", group: "Navigate", icon: Kanban, onSelect: () => navigate("pipeline") },
        { id: "browser", label: "Go to Browser", group: "Navigate", icon: Globe, onSelect: () => navigate("browser") },
        { id: "applications", label: "Go to Applications", group: "Navigate", icon: ClipboardList, onSelect: () => navigate("applications") },
        { id: "dataroom", label: "Go to Data Room", group: "Navigate", icon: FolderLock, onSelect: () => navigate("dataroom") },
        { id: "approvals", label: "Go to Approvals", group: "Navigate", icon: CheckSquare, onSelect: () => navigate("approvals") },
        { id: "settings", label: "Settings", group: "Navigate", icon: Settings2, onSelect: () => navigate("settings") },
        ...(import.meta.env.DEV ? [{ id: "design", label: "Design system", group: "Development", icon: Command, onSelect: () => navigate("design" as Page) }] : []),
        ...bootstrap.agents.filter((agent) => agent.state === "ready").map((agent) => ({
            id: `new-${agent.id}`,
            label: `New ${agent.label} session`,
            group: "Actions",
            icon: Plus,
            onSelect: () => {
                void runwayStore.createSession(agent.id);
                navigate("console");
            },
        })),
        ...bootstrap.sessions.map((session) => ({
            id: `session-${session.id}`,
            label: session.title,
            group: "Sessions",
            hint: session.agentId,
            icon: Bot,
            onSelect: () => {
                void runwayStore.selectSession(session.id);
                navigate("console");
            },
        })),
    ];

    return (
        <section className="raise-page" aria-label="Fundraising">
            <RaiseNavigation bootstrap={bootstrap} page={page} go={navigate} pending={pendingCount}
                handoff={browser.control === "founder" && !!browser.handoff}
                setTeamOpen={setTeamOpen} openPalette={() => setPaletteOpen(true)}/>
            <div className="flex min-h-0 flex-1">
                <div data-page={page} className="flex min-h-0 min-w-0 flex-1 flex-col">
                    <div className={page==="home"?"flex min-h-0 flex-1":"hidden"}>
                        <Launchpad resume={()=>navigate("console")} bootstrap={bootstrap} company={domain?.profile.name} settings={()=>navigate("settings")} started={(id,text)=>{
                            setPage("console");
                            setDockOpen(false);
                            setFollow(/\b(deck|slides?|presentation)\b/i.test(text)?id:null);
                        }}/>
                    </div>
                    <Suspense fallback={<PageSkeleton />}>
                    {page === "console" && transcriptBench ? <TranscriptBench size={transcriptBench} /> : page === "console" && !active && bootstrap.daemon.state==="starting" ? <PageSkeleton/> : page === "console" && !active && !preferred ? <SettingsPage bootstrap={bootstrap}/> : page === "console" ? <ConsolePage active={active} domain={domain} defaultAgentId={preferred?.id ?? "claude"} preferences={bootstrap.preferences} contextOpen={inspector} onToggleContext={toggleInspector} /> : null}
                    {page === "overview" && domain ? <Overview domain={domain} go={navigate}/> : null}
                    {page === "settings" ? <SettingsPage bootstrap={bootstrap} /> : null}
                    {page === "company" ? (domain ? <CompanyPage domain={domain} /> : <PageSkeleton />) : null}
                    {page === "deck" ? (domain ? <DeckPage compact={dockOpen} domain={domain} openConsole={showDock} /> : <PageSkeleton />) : null}
                    {page === "graph" ? (domain ? <GraphPage domain={domain} bootstrap={bootstrap} focus={graphFocus} onShowConsole={showDock} /> : <PageSkeleton />) : null}
                    {page === "pipeline" ? (domain ? <PipelinePage domain={domain} bootstrap={bootstrap} onShowConsole={showDock} onOpenGraph={(id) => { setGraphFocus({ id, at: Date.now() }); navigate("graph"); }} /> : <PageSkeleton />) : null}
                    {page === "applications" ? (domain ? <ApplicationsPage domain={domain} bootstrap={bootstrap} onShowConsole={showDock} /> : <PageSkeleton />) : null}
                    {page === "dataroom" ? <DataroomPage /> : null}
                    {page === "approvals" ? (domain ? <ApprovalsPage approvals={domain.approvals} /> : <PageSkeleton />) : null}
                    {page === "browser" ? <BrowserPane variant="page" hidden={paletteOpen||teamOpen} /> : null}
                    {page === "design" && import.meta.env.DEV ? <DesignPage /> : null}
                    </Suspense>
                </div>
                {dockOpen && page !== "console" && page!=="home" ? <aside className="flex w-[clamp(380px,31vw,500px)] shrink-0 flex-col border-l border-line-strong bg-panel">
                    <div className="flex items-center justify-between px-4 pt-3 text-xs text-ink-2">
                        <Action onClick={()=>navigate("console")} className="hover:text-signal">Open conversation ↗</Action>
                        <Action className="hover:text-signal" onClick={()=>setDockOpen(false)}>Close ⌘J</Action>
                    </div>
                    {active ? <ConsolePage active={active} domain={domain} compact deckContext={page==="deck"}/> : <Action className="m-auto text-sm text-signal" onClick={()=>navigate("home")}>Start a conversation →</Action>}
                </aside> : null}
                {page === "console" && browser.tabs.length ? (
                    <div className="flex w-[46%] min-w-[420px] border-l border-line"><BrowserPane variant="docked" hidden={paletteOpen||teamOpen} /></div>
                ) : page === "console" && inspector ? <Inspector bootstrap={bootstrap} active={active} open={inspector} /> : null}
            </div>
            <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} items={commands} placeholder="Jump, resume, or start a session…" />
        </section>
    );
}

function Inspector({ bootstrap, active, open }: { bootstrap: Bootstrap; active: SessionSnapshot | null; open: boolean }) {
    return (
        <aside id="session-context" className={`w-[248px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-line bg-panel p-5 ${open ? "flex" : "hidden"}`} aria-label="Session context">
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">Session context</div>
            {active ? <dl className="grid grid-cols-2 gap-x-3 gap-y-4 text-[12px]">
                <Detail label="Agent" value={agentLabel(active.summary.agentId)} />
                <Detail label="Status" value={active.summary.status === "idle" ? "Idle" : "Working"} />
                <Detail label="Messages" value={String(active.messages.length)} mono />
                <div className="col-span-2"><Detail label="Model" value={active.summary.modelId} mono /></div>
            </dl> : <p className="text-[12px] leading-5 text-ink-3">No active session.</p>}
            <div className="rounded-lg border border-line bg-card p-3">
                <div className="mb-1.5 text-[11px] font-medium text-ink">Founder control</div>
                <p className="text-[11px] leading-5 text-ink-3">History is stored on this computer. Native permissions follow the autonomy you pick in the composer. Full Access can approve sends and submissions automatically.</p>
            </div>
            <div className="mt-auto font-mono text-[10px] leading-5 text-ink-3">{bootstrap.models.length} local model option{bootstrap.models.length === 1 ? "" : "s"} discovered</div>
        </aside>
    );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
    return <div><dt className="mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">{label}</dt><dd className={`break-words text-ink ${mono ? "font-mono text-[11px]" : ""}`}>{value}</dd></div>;
}
