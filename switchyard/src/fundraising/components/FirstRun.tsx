import {Action} from "@fund/controls";
import { Button } from "@fund/controls";
import { useEffect, useState } from "react";
import { ArrowUpRight, Check, X } from "lucide-react";
import type { Preferences, SessionSnapshot } from "@shared/contracts";
import type { DomainSnapshot } from "@shared/domain";
import { defaultAutonomy, runwayStore } from "../state/runwayStore";
import { ImportButton } from "./graph/ImportButton";
import { agentLabel } from "./Transcript";

/**
 * First run, after the founder picks an agent: company interview → raise → contacts (optional) →
 * first suggested actions. Progress is read from the store the agent writes, so the guide moves
 * on when the work is actually recorded, not when a button was clicked.
 */
export function FirstRun({ active, domain, preferences }: { active: SessionSnapshot; domain: DomainSnapshot; preferences: Preferences }) {
    const [contacts, setContacts] = useState<number | null>(null);
    const [importNote, setImportNote] = useState<string | null>(null);
    useEffect(() => {
        if (preferences.contactsSkipped) return;
        void window.runway.graph.snapshot().then((graph) => setContacts(graph.nodes.filter((node) => node.kind === "person").length), () => setContacts(0));
    }, [preferences.contactsSkipped, importNote]);

    const busy = active.summary.status !== "idle";
    const asked = (command: string) => active.messages.some((message) => message.role === "user" && message.blocks.some((block) => block.type === "text" && block.text.startsWith(command)));
    const send = (text: string) => void runwayStore.send(text, defaultAutonomy());
    const steps = [
        { id: "agent", label: `${agentLabel(active.summary.agentId)} picked`, done: true },
        { id: "company", label: "Company interview", done: !!domain.profile.name },
        { id: "raise", label: "Your raise", done: !!(domain.raise.round || domain.raise.targetUsd) },
        { id: "contacts", label: "Contacts (optional)", done: preferences.contactsSkipped || (contacts ?? 0) > 0 },
    ];
    const current = steps.find((step) => !step.done)?.id ?? "next";

    return (
        <section aria-label="Getting started" className="border-b border-line bg-panel px-7 py-3">
            <div className="flex items-center gap-5">
                <ol className="flex min-w-0 flex-1 items-center gap-1 text-[11px]">
                    {steps.map((step, index) => (
                        <li key={step.id} aria-current={step.id === current ? "step" : undefined} className="flex items-center gap-1">
                            {index ? <span aria-hidden className="mx-1 h-px w-4 bg-line-strong" /> : null}
                            <span className={`flex size-4 items-center justify-center rounded-full border ${step.done ? "border-signal/50 text-signal" : step.id === current ? "border-ink-2 text-ink" : "border-line-strong text-ink-3"}`}>
                                {step.done ? <Check size={10} aria-hidden /> : <span className="font-mono text-[9px]">{index + 1}</span>}
                            </span>
                            <span className={step.id === current ? "text-ink" : step.done ? "text-ink-2" : "text-ink-3"}>{step.label}<span className="sr-only">{step.done ? " (done)" : ""}</span></span>
                        </li>
                    ))}
                </ol>
                <Action className="flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-raised hover:text-ink" aria-label="Hide getting started" onClick={() => void runwayStore.updatePreferences({ firstRunDismissed: true })}><X size={13} /></Action>
            </div>
            <div className="mt-2.5 flex min-h-8 items-center gap-3 text-[12px] text-ink-2">
                {current === "company" ? (
                    busy || asked("/onboard") ? <span>{agentLabel(active.summary.agentId)} is interviewing you below. Answer in the console; the Company page fills in as you go.</span> : (
                        <><span className="flex-1">The agent interviews you and records only what you confirm.</span><Button className="rim-signal" onClick={() => send("/onboard")}>Start the interview</Button></>
                    )
                ) : current === "raise" ? (
                    busy || asked("/raise") ? <span>{busy ? "Working… answer the agent below; the raise strip updates as it saves." : "Answer the agent below; the raise strip updates as it saves."}</span> : (
                        <><span className="flex-1">Next, the round: size, instrument and timeline.</span><Button className="rim-signal" onClick={() => send("/raise")}>Shape my raise</Button></>
                    )
                ) : current === "contacts" ? (
                    <>
                        <span className="flex-1">{importNote ?? "Import your contacts to find warm intros. Imported on this computer."}</span>
                        <ImportButton onDone={setImportNote} />
                        <Button variant="ghost" size="sm" onClick={() => void runwayStore.updatePreferences({ contactsSkipped: true })}>Skip for now</Button>
                    </>
                ) : (
                    <>
                        <span className="mr-1">You're set up. Good first moves:</span>
                        {suggestions.map((suggestion) => (
                            <Button key={suggestion.label} variant="outline" size="sm" disabled={busy} onClick={() => { send(suggestion.prompt); void runwayStore.updatePreferences({ firstRunDismissed: true }); }}>
                                {suggestion.label}<ArrowUpRight />
                            </Button>
                        ))}
                    </>
                )}
            </div>
        </section>
    );
}

const suggestions = [
    { label: "Build my deck", prompt: "/deck Build a first pitch deck from my company profile and raise." },
    { label: "Find target investors", prompt: "/targets Build a sourced list of investors who fit my company and round." },
    { label: "Find programs to apply to", prompt: "Find accelerators, grants and programs that fit my company, recording each with its own page as the source." },
];
