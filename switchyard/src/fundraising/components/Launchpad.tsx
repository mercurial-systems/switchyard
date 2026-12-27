import {MemberPicker} from "./MemberPicker";
import {useTeam} from "./Team";
import { useEffect, useRef, useState } from "react";
import { Button } from "@fund/controls";
import { PromptInput } from "@fund/components/agents/prompt-input";
import { Artwork } from "./Artwork";
import { ArrowUpRight, History, ShieldCheck, LoaderCircle, Settings2 } from "lucide-react";
import type { AgentId, Bootstrap } from "@shared/contracts";
import { runwayStore, defaultAutonomy } from "../state/runwayStore";

const starters = [
    ["deck", "Build a deck", "/deck Create a seed pitch deck from my company profile. Ask me about any missing evidence."],
    ["targets", "Find investors", "/targets Build a shortlist of investors for my round. Show the reason for each match."],
    ["prep", "Prep a meeting", "/prep Help me prepare for a meeting with "],
    ["onboard", "Set up company", "/onboard"],
] as const;

export function Launchpad({
    bootstrap,
    company,
    settings,
    resume,
    started,
}: {
    bootstrap: Bootstrap;
    company?: string | null;
    resume: () => void;
    settings: () => void;
    started: (id: string, prompt: string) => void;
}) {
    const agents = bootstrap.agents.filter((a) => a.state === "ready");
    const [choice, setChoice] = useState<AgentId | null>(null);
    const agent = agents.find((a) => a.id === (choice ?? bootstrap.defaultAgentId)) ?? agents[0];
    const [text, setText] = useState("");
    const field = useRef<HTMLTextAreaElement>(null);
    const team=useTeam();
    const [member,setMember]=useState("");
    useEffect(()=>{
        const draft=(e:Event)=>{
            const {id,text}=(e as CustomEvent<{id:string;text:string}>).detail;
            setMember(id);setText(text);requestAnimationFrame(()=>field.current?.focus());
        };
        window.addEventListener("yard-draft",draft);
        return ()=>window.removeEventListener("yard-draft",draft);
    },[]);
    const [busy, setBusy] = useState(false);
    const send = async () => {
        if (!agent || !text.trim() || text.trim() === "/" || busy || runwayStore.get().loadingSession) return;
        setBusy(true);
        try {
            if (!bootstrap.onboardingComplete) await runwayStore.completeOnboarding(agent.id);
            else if (agent.id !== bootstrap.defaultAgentId) await runwayStore.setDefaultAgent(agent.id);
            if (runwayStore.get().error) return;
            await runwayStore.createSession(agent.id,member||undefined);
            const { active, error } = runwayStore.get();
            if (error || !active || active.summary.agentId !== agent.id) return;
            await runwayStore.send(text.trim(), defaultAutonomy());
            if (!runwayStore.get().error) {
                started(active.summary.id, text.trim());
                setText(""); setMember("");
            }
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="launchpad flex min-h-0 flex-1 overflow-y-auto">
            <div className="launch-inner">
                <header className="launch-title">
                    {company && <p className="truncate">{company}</p>}
                    <h1>What’s next for <em>your raise?</em></h1>
                </header>
                <div className="no-drag launch-actions">
                <PromptInput
                    inputRef={field}
                    autoFocus
                    aria-label="Start a conversation"
                    value={text}
                    readOnly={busy}
                    onValueChange={setText}
                    onSubmit={() => void send()}
                    sendDisabled={!agent || busy || text.trim() === "/"}
                    className="raise-prompt border-line-strong bg-card p-5"
                    minRows={3}
                    commands={starters.map(([, label, prompt]) => ({ value: prompt.split(" ")[0]!.slice(1), label }))}
                    placeholder="Ask about your raise, or type / for commands…"
                    leadingAction={
                        <>
                            {team.length>0 && <MemberPicker team={team} value={member} optional disabled={busy} onChange={setMember}/>}
                            {agent ? (
                                <label className="flex items-center gap-2 rounded-xl border border-line-strong bg-panel px-3 py-2 text-xs">
                                    <span className="signal-dot" />
                                    <select
                                        disabled={busy}
                                        aria-label="Agent"
                                        className="bg-transparent outline-none"
                                        value={agent.id}
                                        onChange={(e) => setChoice(e.target.value as AgentId)}
                                    >
                                        {agents.map((a) => (
                                            <option key={a.id} value={a.id}>
                                                {a.label}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            ) : bootstrap.daemon.state === "starting" ? (
                                <span className="flex items-center gap-2 text-xs text-ink-2">
                                    <LoaderCircle className="animate-spin" size={14} />
                                    Connecting agents…
                                </span>
                            ) : null}
                            <Button
                                variant="ghost"
                                type="button"
                                disabled={busy}
                                onClick={settings}
                                className="flex items-center gap-2 text-xs text-ink-2 hover:text-signal"
                            >
                                <Settings2 size={15} />
                                {!agent && bootstrap.daemon.state !== "starting" ? "Connect an agent" : "Manage agents"}
                            </Button>
                        </>
                    }
                />
                <div className="workflows">
                    {starters.map(([kind, label, prompt]) => (
                        <Button
                            variant="outline"
                            key={label}
                            disabled={busy}
                            onClick={() => {
                                setText(prompt);
                                field.current?.focus();
                            }}
                            className="workflow"
                            data-kind={kind}
                        >
                            <Artwork kind={kind} />
                            <ArrowUpRight aria-hidden size={15}/>
                            <span>{label}</span>
                        </Button>
                    ))}
                </div>
                <p className="launch-note">
                    <ShieldCheck size={14}/>
                    {bootstrap.preferences.defaultAutonomy === "full-access"
                        ? "Full Access · Automatic approvals enabled"
                        : "Switchyard runtime · Approval required before sending or publishing"}
                </p>
                {bootstrap.sessions.length > 0 && <Button variant="ghost" className="resume-chat" onClick={resume}>
                    <History size={15}/> Resume <span className="truncate">{runwayStore.get().active?.summary.title ?? "last conversation"}</span>
                    <ArrowUpRight size={14}/>
                </Button>}
                </div>
            </div>
        </div>
    );
}
