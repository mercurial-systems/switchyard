import {Action} from "@fund/controls";
import { Button, Progress, RollingNumber } from "@fund/controls";
import { DeckResults } from "../deck/DeckResults";
import { deckStore } from "../deck/deckStore";
import { useState } from "react";
import { ArrowUpRight, PanelRight, Plus, X } from "lucide-react";
import { Compass } from "lucide-react";
import type { AgentId, Preferences, SessionSnapshot } from "@shared/contracts";
import { FirstRun } from "./FirstRun";
import type { DomainSnapshot } from "@shared/domain";
import { ApprovalRequestCard } from "./ApprovalRequestCard";
import { defaultAutonomy, runwayStore } from "../state/runwayStore";
import { ApprovalQuestion } from "./ApprovalQuestion";
import { PermissionPrompt } from "./PermissionPrompt";
import { Composer, type ComposerSubmission, type ContextToken } from "./Composer";
import { commands } from "./commands";
import { Transcript, agentLabel } from "./Transcript";

export function ConsolePage({ deckContext, compact, active, domain, defaultAgentId = "claude", preferences, contextOpen, onToggleContext }: { deckContext?:boolean; compact?:boolean; active: SessionSnapshot | null; domain: DomainSnapshot | null; defaultAgentId?: AgentId; preferences?: Preferences; contextOpen?: boolean | null; onToggleContext?: () => void }) {
    const [planReview, setPlanReview] = useState(false);
    const [notice, setNotice] = useState<Notice | null>(null);
    if (!active) return <EmptyConsole defaultAgentId={defaultAgentId} />;

    const submit = (submission: ComposerSubmission) => {
        const result = runCommand(submission.text, active);
        if (result === "handled") return setNotice(null);
        if (result) return setNotice(result);
        // Plan mode covers only a message sent with it on (the footer shows it). A typed reply to a
        // plan leaves plan mode; keeping it would add hidden plan-only instructions the founder can't see.
        const planning = submission.planMode;
        setPlanReview(planning);
        const deck = deckContext ? deckStore.get().state : null;
        const message = deck ? {...submission, instructions:[...submission.instructions,
            `The open deck is ${deck.deckId}, v${deck.head}. Use deck_get before editing and pass the returned version as expectedVersion for deck_update_slide.`]} : submission;
        void runwayStore.send(withContext(message, planning), submission.autonomy);
    };

    const busy = active.summary.status !== "idle";
    const recent = busy ? "" : active.messages.slice(-6).flatMap(m=>m.blocks.filter(b=>b.type==="text").map(b=>b.text)).join(" ");
    const awaitingInput = !!active.pendingQuestion || !!domain?.approvals.some(a => a.status === "pending" && a.sessionId === active.summary.id && busy);
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <header className="flex min-h-[60px] items-center justify-between gap-4 border-b border-line px-7">
                <div className="no-drag flex min-w-0 items-center gap-3">
                    <Compass className="size-6 shrink-0 text-signal"/>
                    <div className="min-w-0">
                        <h1 className="truncate text-[13px] font-medium tracking-[-0.01em] text-ink">{active.summary.title}</h1>
                        <div className="mt-0.5 font-mono text-[10px] text-ink-3">{active.summary.memberId ? "@"+active.summary.memberId+" · " : ""}{agentLabel(active.summary.agentId)} · {active.summary.modelId}</div>
                    </div>
                </div>
                <div className="no-drag flex items-center gap-2">
                    {!compact && <Button variant="outline" size="sm" onClick={() => void runwayStore.createSession(active.summary.agentId,active.summary.memberId)}>
                        <Plus /> New session
                    </Button>}
                    {onToggleContext ? (
                        <Button variant="ghost" size="sm" className="size-8 p-0" onClick={onToggleContext} aria-label="Session context" aria-controls="session-context" aria-pressed={contextOpen ?? undefined} title="Show or hide session context">
                            <PanelRight />
                        </Button>
                    ) : null}
                </div>
            </header>
            {domain && !compact ? <RaiseStrip domain={domain} guided={!!preferences && !preferences.firstRunDismissed} /> : null}
            {domain && preferences && !preferences.firstRunDismissed ? <FirstRun active={active} domain={domain} preferences={preferences} /> : null}
            {active.messages.length === 0 && !busy && !awaitingInput ? <SessionStart agentId={active.summary.agentId} /> : (
                <Transcript key={active.summary.id} awaitingInput={awaitingInput} messages={active.messages} summary={active.summary} planMode={planReview} onApprovePlan={() => {
                    setPlanReview(false);
                    void runwayStore.send("The plan is approved. Execute it now under the selected permission mode.", defaultAutonomy());
                }} onRevisePlan={() => setPlanReview(false)} />
            )}
            {/\b(decks?|slides?|presentations?|pdf|pptx|powerpoint)\b/i.test(recent) &&
                <DeckResults since={active.messages.findLast(m=>m.role==="user")?.createdAt}
                    expectsFile={active.messages.at(-1)?.blocks.some(b=>b.type==="text" && /\b(?:re)?attached\b/i.test(b.text))}/>}
            {domain?.approvals.filter((approval) => approval.status === "pending" && approval.sessionId === active.summary.id).map((approval) => (
                <div key={approval.id} className="mx-auto w-full max-w-4xl px-8 pb-4"><ApprovalRequestCard approval={approval} /></div>
            ))}
            {active.pendingQuestion?.permission ? (
                <PermissionPrompt key={active.pendingQuestion.id} question={active.pendingQuestion} permission={active.pendingQuestion.permission} onAnswer={(answers) => runwayStore.answerQuestion(answers)} />
            ) : active.pendingQuestion ? <ApprovalQuestion key={active.pendingQuestion.id} question={active.pendingQuestion} onSubmit={(answers) => runwayStore.answerQuestion(answers)} /> : null}
            {notice ? <div className="mx-auto w-full max-w-4xl px-8 pb-3"><CommandNotice notice={notice} onClose={() => setNotice(null)} /></div> : null}
            <Composer key={active.summary.id} summary={active.summary} context={contextTokens(active, domain)} onSubmit={submit} onAbort={() => void runwayStore.abort()} />
        </div>
    );
}

type Notice = { kind: "help" } | { kind: "text"; text: string };

/**
 * Console-only commands: /help, /clear, /agent, /resume. Returns "handled", a notice to show, or
 * null when the text should go to the agent (skills like /outreach expand in main).
 */
export function runCommand(text: string, active: SessionSnapshot): "handled" | Notice | null {
    const match = /^\/(help|clear|agent|resume)\b\s*([\s\S]*)$/.exec(text.trim());
    if (!match) return null;
    const [, command, rest = ""] = match;
    const bootstrap = runwayStore.get().bootstrap;
    const start = (agentId: AgentId, task: string) => {
        void runwayStore.createSession(agentId).then(() => {
            if (task && runwayStore.get().active?.summary.agentId === agentId) void runwayStore.send(task, defaultAutonomy());
        });
    };
    if (command === "help") return { kind: "help" };
    if (command === "clear") {
        start(active.summary.agentId, rest.trim());
        return "handled";
    }
    if (command === "agent") {
        const [name = "", ...task] = rest.trim().split(/\s+/);
        if (!name) return { kind: "help" };
        const agent = bootstrap?.agents.find((candidate) => candidate.id === name.toLowerCase() || candidate.label.toLowerCase().startsWith(name.toLowerCase()));
        if (!agent) return { kind: "text", text: `No agent called "${name}". Available choices include ${bootstrap?.agents.map(a => "/agent " + a.id).join(", ") || "the providers in Settings"}.` };
        if (agent.state !== "ready") return { kind: "text", text: `${agent.label} is not available: ${agent.detail}` };
        start(agent.id, task.join(" "));
        return "handled";
    }
    const query = rest.trim().toLowerCase();
    if (!query) {
        window.dispatchEvent(new CustomEvent("runway:palette"));
        return "handled";
    }
    const session = bootstrap?.sessions.find((candidate) => candidate.title.toLowerCase().includes(query));
    if (!session) return { kind: "text", text: `No session title contains "${rest.trim()}". /resume on its own lists them all.` };
    void runwayStore.selectSession(session.id);
    return "handled";
}

function CommandNotice({ notice, onClose }: { notice: Notice; onClose: () => void }) {
    const agents = runwayStore.get().bootstrap?.agents ?? [];
    return (
        <section role="status" aria-label={notice.kind === "help" ? "Commands" : "Command result"} className="relative rounded-xl border border-line bg-panel p-4 text-[12px]">
            <Action className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-raised hover:text-ink" onClick={onClose} aria-label="Close"><X size={12} /></Action>
            {notice.kind === "text" ? <p className="pr-6 text-ink-2">{notice.text}</p> : (
                <div className="grid grid-cols-2 gap-x-8 gap-y-4 pr-6">
                    {["Skills", "Session"].map((group) => (
                        <div key={group}>
                            <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{group}</h3>
                            <dl className="space-y-1.5">
                                {commands.filter((command) => command.category === group).map((command) => (
                                    <div key={command.id} className="grid grid-cols-[112px_1fr] gap-2 leading-5">
                                        <dt className="font-mono text-[11px] text-ink">{command.title}</dt>
                                        <dd className="text-ink-2">{command.description}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    ))}
                    <div className="col-span-2 border-t border-line pt-3 text-[11px] leading-5 text-ink-3">
                        Agents: {agents.map((agent) => `${agent.label} (${agent.state === "ready" ? "ready" : agent.state.replace("-", " ")})`).join(" · ") || "none detected"}. Skills take free text after the command, e.g. <code className="font-mono text-ink">/prep Seedcamp</code>. @ adds context; ⇧⇥ toggles plan mode; Esc interrupts.
                    </div>
                </div>
            )}
        </section>
    );
}

/** Hidden <runway-context> the agent reads: plan mode, toggled instructions, and what each @mention points at. */
export function withContext(submission: ComposerSubmission, planning: boolean): string {
    const notes: string[] = [];
    if (planning) notes.push("Plan mode: produce a numbered plan only, one short bold title per step. Do not execute it or make changes yet. The founder will review and explicitly approve the plan first.");
    notes.push(...submission.instructions);
    for (const [token, hint] of Object.entries(mentionHints)) {
        if (new RegExp(`(^|\\s)${token}\\b`).test(submission.text)) notes.push(hint);
    }
    return notes.length ? `${submission.text}\n\n<runway-context>${notes.join("\n")}</runway-context>` : submission.text;
}

const mentionHints: Record<string, string> = {
    "@company": "@company means the founder's company profile; read it with Switchyard’s company tools.",
    "@raise": "@raise means the current round; read it with Switchyard’s raise tools.",
    "@metrics": "@metrics means the recorded metrics; read them with Switchyard’s company tools.",
    "@approvals": "@approvals means the approval queue; check its state before proposing new external actions.",
};

function contextTokens(active: SessionSnapshot, domain: DomainSnapshot | null): ContextToken[] {
    const pending = domain?.approvals.filter((approval) => approval.status === "pending").length ?? 0;
    return [
        { token: "@company", detail: domain?.profile.name ? `${domain.profile.name}${domain.profile.oneLiner ? ` · ${domain.profile.oneLiner}` : ""}` : "Company profile (empty)" },
        { token: "@raise", detail: domain?.raise.round ? `${domain.raise.round}${domain.raise.targetUsd ? ` · ${usd(domain.raise.targetUsd)} target` : ""}` : "Round not set" },
        { token: "@metrics", detail: `${domain?.metrics.length ?? 0} recorded` },
        { token: "@approvals", detail: pending ? `${pending} waiting` : "Nothing waiting" },
        { token: "@session", detail: active.summary.title },
    ];
}

function EmptyConsole({ defaultAgentId }: { defaultAgentId: AgentId }) {
    return (
        <div className="flex flex-1 items-center justify-center">
            <div className="flex max-w-md flex-col items-center text-center">
                <Compass className="mb-6 size-14 text-signal"/>
                <h2 className="mb-2 text-xl tracking-[-0.025em]">Start a working session</h2>
                <p className="mb-6 text-sm leading-6 text-ink-2">Your conversation history is stored on this computer.</p>
                <Button className="rim-signal" onClick={() => void runwayStore.createSession(defaultAgentId)}>Start with {agentLabel(defaultAgentId)}</Button>
            </div>
        </div>
    );
}

const starters = [
    { title: "Interview me for my company profile", prompt: "/onboard", hint: "Fills the Company page as you answer" },
    { title: "Shape my pre-seed round", prompt: "Help me shape my pre-seed fundraising plan: size, instrument and timeline.", hint: "Uses @raise" },
    { title: "Find the gaps in my story", prompt: "Review my company profile and ask me for the missing facts an investor will ask about.", hint: "Reads @company" },
];

function SessionStart({ agentId }: { agentId: AgentId }) {
    return (
        <div className="flex flex-1 items-center justify-center px-8 py-10">
            <div className="w-full max-w-2xl">
                <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3">Ready when you are</div>
                <h2 className="mb-3 text-[30px] font-medium leading-[1.1] tracking-[-0.045em]">What should {agentLabel(agentId)} work on?</h2>
                <p className="mb-8 max-w-lg text-sm leading-6 text-ink-2">Start with your company, your round, or one concrete task. Follow each step and review requests in Approvals.</p>
                <div className="grid grid-cols-3 gap-2">
                    {starters.map((starter) => (
                        <Action key={starter.title} className="group flex min-h-[112px] flex-col justify-between rounded-xl border border-line bg-panel p-4 text-left transition-colors hover:border-line-strong hover:bg-card" onClick={() => void runwayStore.send(starter.prompt, defaultAutonomy())}>
                            <span className="text-[13px] leading-5 text-ink">{starter.title}</span>
                            <span className="flex items-center justify-between font-mono text-[10px] text-ink-3">{starter.hint}<ArrowUpRight size={13} className="transition-colors group-hover:text-ink" /></span>
                        </Action>
                    ))}
                </div>
            </div>
        </div>
    );
}

/** Raise overview: round, target, committed progress and what is waiting on the founder. */
function RaiseStrip({ domain, guided }: { domain: DomainSnapshot; guided: boolean }) {
    const { raise, profile } = domain;
    const pending = domain.approvals.filter((approval) => approval.status === "pending").length;
    const progress = raise.targetUsd && raise.committedUsd ? Math.min(100, (raise.committedUsd / raise.targetUsd) * 100) : 0;
    if (!raise.round && !raise.targetUsd && !profile.name) {
        if (guided) return null;
        return <div className="border-b border-line px-7 py-2 text-[11px] text-ink-3">No raise recorded yet. Type <code className="font-mono text-ink">/onboard</code> and the agent will interview you.</div>;
    }
    return (
        <div className="flex items-center gap-6 border-b border-line px-7 py-2 text-[11px] text-ink-2">
            <span className="text-ink">{profile.name ?? "Company"}</span>
            <span>{raise.round ?? "Round not set"}{raise.instrument ? ` · ${raise.instrument.replace("_", " ")}` : ""}</span>
            <span className="flex items-center gap-2.5">
                <span className="numeric font-mono text-gold"><RollingNumber value={raise.committedUsd ?? 0} format={usd} /></span>
                <span className="font-mono text-ink-3">of {raise.targetUsd ? usd(raise.targetUsd) : "—"}</span>
                <Progress value={progress} aria-label="Committed toward target" className="w-32 min-w-0" trackClassName="h-1" indicatorClassName="from-gold to-gold/80" />
            </span>
            {pending ? <span className="ml-auto text-ember">{pending} approval{pending === 1 ? "" : "s"} waiting</span> : null}
        </div>
    );
}

export function usd(value: number): string {
    return value >= 1_000_000 ? `$${(value / 1_000_000).toFixed(value % 1_000_000 ? 1 : 0)}M` : value >= 1_000 ? `$${Math.round(value / 1_000)}K` : `$${Math.round(value)}`;
}
