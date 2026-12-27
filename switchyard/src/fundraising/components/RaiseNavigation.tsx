import { useState } from "react";
import type { Bootstrap } from "@shared/contracts";
import { Popover, PopoverContent, PopoverTrigger } from "@fund/cult/ui/popover";
import { Icon } from "../../components/Icon";
import { runwayStore } from "../state/runwayStore";
import { Team } from "./Team";
import { agentLabel } from "./Transcript";

const sections = [
    ["overview", "Overview", "home"],
    ["company", "Company", "building"],
    ["deck", "Deck", "panel"],
    ["graph", "Investor graph", "hub"],
    ["pipeline", "Pipeline", "map"],
    ["applications", "Applications", "file"],
    ["dataroom", "Data room", "folder"],
    ["approvals", "Approvals", "review"],
    ["browser", "Browser", "globe"],
] as const;

export type Page = typeof sections[number][0] | "home" | "console" | "settings" | "design";

export function pageFromTab(tab?: string): Page {
    if (tab === "console" || tab === "settings" || (tab === "design" && import.meta.env.DEV)) return tab;
    return sections.find(([id]) => id === tab)?.[0] ?? "home";
}

type Navigation = {
    page: Page;
    go: (page: Page) => void;
    bootstrap: Bootstrap;
    pending: number;
    handoff: boolean;
    setTeamOpen: (open: boolean) => void;
    openPalette: () => void;
};

export function RaiseNavigation({page, go, bootstrap, pending, handoff, setTeamOpen, openPalette}: Navigation) {
    return (
        <header className="raise-heading">
            <div className="raise-actions">
                <h1>Raise</h1>
                {bootstrap.preferences.defaultAutonomy === "full-access" && (
                    <button className="raise-access" title="Turn off automatic approvals"
                            onClick={() => void runwayStore.updatePreferences({defaultAutonomy:"ask-external"})}>
                        Full Access · Turn off
                    </button>
                )}
                <Team page={page} visibility={setTeamOpen} draft={(id,text)=>{
                    go("home");
                    window.dispatchEvent(new CustomEvent("yard-draft",{detail:{id,text}}));
                }}/>
                <Chats page={page} go={go} bootstrap={bootstrap} />
                <button onClick={openPalette} aria-label="Search Raise" title="Search Raise">
                    <Icon name="search" size={17}/>
                </button>
                <button data-raise-tab="settings" data-sy-id="raise.settings" onClick={()=>go("settings")}
                        aria-current={page === "settings" ? "page" : undefined} aria-label="Settings" title="Raise settings">
                    <Icon name="settings" size={17}/>
                </button>
                <button data-raise-tab="home" data-sy-id="raise.home" className="raise-new"
                        aria-current={page === "home" ? "page" : undefined} onClick={()=>go("home")}>
                    <Icon name="plus" size={16}/>New chat
                </button>
            </div>
            <nav className="raise-tabs" aria-label="Raise navigation">
                {sections.map(([id,label,icon])=>{
                    const badge = id === "approvals" && pending ? pending : id === "browser" && handoff ? "Your turn" : null;
                    return (
                        <button key={id} data-raise-tab={id} data-sy-id={"raise."+id} onClick={()=>go(id)}
                                aria-current={id === page ? "page" : undefined}>
                            <Icon name={icon} size={16}/>{label}
                            {badge && <span>{badge}</span>}
                        </button>
                    );
                })}
            </nav>
        </header>
    );
}

function Chats({page, go, bootstrap}: Pick<Navigation,"page"|"go"|"bootstrap">) {
    const [open, setOpen] = useState(false);
    const [filter, setFilter] = useState("");
    const query = filter.trim().toLowerCase();
    const activeId = runwayStore.get().active?.summary.id;
    const sessions = bootstrap.sessions.filter(s => !query || [s.title, s.agentId, s.memberId].some(v => v?.toLowerCase().includes(query)));
    const busy = bootstrap.sessions.filter(s => s.status !== "idle").length;
    return <div className="raise-chats">
        <button data-raise-tab="console" data-sy-id="raise.console" aria-current={page === "console" ? "page" : undefined}
                onClick={()=>go("console")} title="Open conversation">
            <Icon name="message" size={16}/>Chats{busy > 0 && <span className="raise-count">{busy}</span>}
        </button>
        <Popover open={open} onOpenChange={value=>{setOpen(value);setFilter("");}}>
            <PopoverTrigger data-raise-sessions title="Recent conversations" aria-label="Recent conversations">
                <Icon name="down" size={14}/>
            </PopoverTrigger>
            <PopoverContent className="raise-recent" align="end" sideOffset={6} aria-label="Raise conversations">
                <label>
                    <Icon name="search" size={16}/>
                    <input aria-label="Find a conversation" placeholder="Find a conversation" value={filter}
                           onChange={e=>setFilter(e.target.value)}/>
                </label>
                <div data-session-list>
                    {sessions.map(session=>(
                        <button key={session.id} title={session.title} aria-current={activeId === session.id || undefined}
                                onClick={()=>{
                                    setOpen(false);
                                    void runwayStore.selectSession(session.id);
                                    go("console");
                                }}>
                            <Icon name="message" size={16}/>
                            <span className="truncate">{session.title}</span>
                            <small>{agentLabel(session.agentId)} · {session.status === "idle" ? "Idle" : "Working"}</small>
                        </button>
                    ))}
                    {!sessions.length && <p>{query ? "No matching conversations" : "No fundraising conversations yet"}</p>}
                </div>
                <button onClick={()=>{setOpen(false);go("home");}}><Icon name="plus" size={15}/>New chat</button>
            </PopoverContent>
        </Popover>
    </div>;
}
