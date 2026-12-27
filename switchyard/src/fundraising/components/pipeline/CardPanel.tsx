import {Action} from "@fund/controls";
import { Button, Input, Textarea } from "@fund/controls";
import { useState } from "react";
import { CalendarClock, Mail, MessageSquareShare, Network, NotebookPen, Reply, X } from "lucide-react";
import type { Approval } from "@shared/domain";
import { INTENT_LABEL, STAGE_LABEL, followUpDue, isOverdue, type Channel, type DraftStatus, type Intent, type InteractionKind, type OutreachDraft, type PipelineCard, type Via } from "@shared/pipeline";
import { pipelineStore } from "../../state/pipelineStore";
import { ApprovalRequestCard } from "../ApprovalRequestCard";
import { ago, StageSelect, type Insight, type PipelineActions } from "./PipelinePage";

const EDITABLE: DraftStatus[] = ["draft", "rejected", "failed"];
const STATUS_LABEL: Record<DraftStatus, string> = { draft: "Draft", pending_approval: "Awaiting your approval", approved: "Approved · not sent yet", opened: "Opened in your mail client", sent: "Sent", rejected: "Rejected", failed: "Failed" };
const VIA_LABEL: Record<Via, string> = { mailto: "Open in my mail client", browser: "Agent sends in Raise's browser", manual: "I'll send it myself" };
const LOG_KINDS: InteractionKind[] = ["note", "email", "message", "call", "meeting", "intro"];

/** One investor's card: stage, amount, owner, next step, outreach drafts and the interaction log. */
export function CardPanel({ card, drafts, approvals, insight, actions, onClose }: { card: PipelineCard; drafts: OutreachDraft[]; approvals: Approval[]; insight: Insight | null; actions: PipelineActions; onClose: () => void }) {
    const ref = `${card.name} [${card.id}]`;
    const [creating, setCreating] = useState(false);
    const due = followUpDue(card);
    const pipeline = window.runway.pipeline;
    return (
        <aside className="flex h-full w-[392px] shrink-0 flex-col border-l border-line bg-panel" aria-label={`${card.name} pipeline card`}>
            <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div className="min-w-0">
                    <div className="mb-1.5 text-[9px] uppercase tracking-[0.16em] text-ink-3">{STAGE_LABEL[card.stage]}{insight?.fit !== null && insight?.fit !== undefined ? <span className="font-mono normal-case tracking-normal"> · fit {insight.fit}</span> : null}</div>
                    <h2 className="truncate text-[17px] font-medium tracking-[-0.02em] text-ink" title={card.name}>{card.name}</h2>
                    <Action className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-2 hover:text-ink" onClick={() => actions.openGraph(card.id)}><Network size={11} />Open in Investor Graph{insight?.path ? <span className="text-signal">· {insight.path}</span> : null}</Action>
                </div>
                <Action className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-raised hover:text-ink" onClick={onClose} aria-label="Close card"><X size={14} /></Action>
            </header>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Stage"><StageSelect value={card.stage} label="Stage" onChange={(stage) => void pipelineStore.run(() => pipeline.move({ id: card.id, stage }))} /></Field>
                    <Field label="Owner"><SavedInput value={card.owner ?? ""} placeholder="Who drives this" label="Owner" onSave={(owner) => pipeline.update({ id: card.id, owner: owner || null })} /></Field>
                    {card.stage === "committed" || card.stage === "term_sheet" || card.amountUsd !== null ? (
                        <Field label={card.stage === "committed" ? "Committed (USD)" : "Amount (USD)"}>
                            <SavedInput value={card.amountUsd?.toString() ?? ""} placeholder="e.g. 250000" label="Amount in USD" inputMode="numeric" onSave={(value) => {
                                const amount = value.trim() === "" ? null : Number(value.replace(/[$,\s]/g, ""));
                                if (amount !== null && (!Number.isFinite(amount) || amount < 0)) throw new Error("Enter the amount in whole US dollars.");
                                return pipeline.update({ id: card.id, amountUsd: amount });
                            }} />
                        </Field>
                    ) : null}
                </div>

                <NextStep card={card} due={due} />

                <Section title="Ask the agent">
                    <div className="grid grid-cols-2 gap-1.5">
                        <AskButton icon={<MessageSquareShare size={13} />} label="Draft intro request" disabled={insight?.path?.startsWith("via") ? undefined : "No warm path to ask through yet"} onClick={() => void actions.ask("Draft intro request", `/outreach ${ref} — an intro request through my best connector. Save the draft; do not request a send unless I ask.`)} />
                        <AskButton icon={<Mail size={13} />} label="Draft cold email" onClick={() => void actions.ask("Draft cold email", `/outreach ${ref} — a cold email. Save the draft; do not request a send unless I ask.`)} />
                        <AskButton icon={<Reply size={13} />} label="Draft follow-up" onClick={() => void actions.ask("Draft follow-up", `/followups ${ref}`)} />
                        <AskButton icon={<NotebookPen size={13} />} label="Prep meeting" onClick={() => void actions.ask("Prep meeting", `/prep ${ref}`)} />
                    </div>
                </Section>

                <Section title={`Outreach (${drafts.length})`} action={!creating ? <Button variant="link" size="xs" className="text-sky" onClick={() => setCreating(true)}>New draft</Button> : null}>
                    <div className="space-y-3">
                        {creating ? <DraftEditor investorId={card.id} defaultName={card.name} onDone={() => setCreating(false)} /> : null}
                        {drafts.map((draft) => <DraftEditor key={`${draft.id}:${draft.updatedAt}`} draft={draft} investorId={card.id} defaultName={card.name} approval={approvals.find((approval) => approval.id === draft.approvalId) ?? null} />)}
                        {!drafts.length && !creating ? <p className="text-[11px] leading-5 text-ink-3">No drafts yet. Ask the agent, or write one yourself. Use Approvals to review pending sends.</p> : null}
                    </div>
                </Section>

                <Log card={card} />
            </div>
        </aside>
    );
}

function NextStep({ card, due }: { card: PipelineCard; due: number | null }) {
    const [text, setText] = useState(card.nextStep?.text ?? "");
    const [date, setDate] = useState(card.nextStep?.due ?? "");
    const dirty = text.trim() !== (card.nextStep?.text ?? "") || date !== (card.nextStep?.due ?? "");
    const late = isOverdue(card);
    return (
        <Section title="Next step">
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void pipelineStore.run(() => window.runway.pipeline.update({ id: card.id, nextStep: text.trim() ? { text: text.trim(), due: date || null } : null })); }}>
                <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="e.g. Send the data room link" aria-label="Next step" className="h-8 text-[12px]" />
                <div className="flex items-center gap-2">
                    <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Due date" className="h-8 w-40 text-[12px]" />
                    <Button type="submit" variant="outline" size="sm" disabled={!dirty}>{text.trim() || !card.nextStep ? "Save" : "Clear"}</Button>
                </div>
            </form>
            <p className={`mt-2 flex items-center gap-1.5 text-[10px] leading-4 ${late ? "text-ember" : "text-ink-3"}`}>
                <CalendarClock size={11} />
                {due === null ? "No follow-up cadence in this stage." : late ? `Follow-up overdue by ${ago(due, "")}${card.nextStep?.due ? " (next step due date)" : " (no touch within this stage's cadence)"}.` : `Follow-up due ${new Date(due).toLocaleDateString()}${card.nextStep?.due ? "" : " by this stage's cadence"}.`}
            </p>
        </Section>
    );
}

function DraftEditor({ draft, investorId, defaultName, approval, onDone }: { draft?: OutreachDraft; investorId: string; defaultName: string; approval?: Approval | null; onDone?: () => void }) {
    const [intent, setIntent] = useState<Intent>(draft?.intent ?? "cold");
    const [channel, setChannel] = useState<Channel>(draft?.channel ?? "email");
    const [recipientName, setRecipientName] = useState(draft?.recipientName ?? defaultName);
    const [to, setTo] = useState(draft?.to ?? "");
    const [subject, setSubject] = useState(draft?.subject ?? "");
    const [body, setBody] = useState(draft?.body ?? "");
    const [via, setVia] = useState<Via>(draft?.via ?? (channel === "email" ? "mailto" : channel === "linkedin" ? "browser" : "manual"));
    const editable = !draft || EDITABLE.includes(draft.status);
    const vias: Via[] = channel === "email" ? ["mailto", "browser", "manual"] : ["browser", "manual"];
    const save = async () => await pipelineStore.run(() => window.runway.pipeline.saveDraft({ ...(draft ? { draftId: draft.id, recipientId: draft.recipientId } : {}), investorId, intent, channel, recipientName: recipientName.trim() || defaultName, to: to.trim() || null, subject: subject.trim() || null, body }));
    const requestSend = async () => {
        const saved = await save();
        if (saved) await pipelineStore.run(() => window.runway.pipeline.requestSend({ draftId: saved.id, via: vias.includes(via) ? via : vias[0] }));
    };

    if (!editable && draft) {
        return (
            <div className="space-y-2 rounded-[9px] border border-line bg-card p-3">
                <DraftHeader draft={draft} />
                {draft.status === "pending_approval" && approval ? <ApprovalRequestCard approval={approval} /> : (
                    <>
                        {draft.subject ? <div className="text-[11px] text-ink">{draft.subject}</div> : null}
                        <p className="whitespace-pre-wrap text-[11px] leading-5 text-ink-2">{draft.body}</p>
                    </>
                )}
                {draft.status === "opened" || draft.status === "approved" ? (
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
                        <span className="text-[10px] leading-4 text-ink-3">{draft.status === "opened" ? "Send it from your mail client, then confirm." : draft.via === "browser" ? "The agent is sending it in Raise's browser; the Send click asks you." : "Send it yourself, then confirm."}</span>
                        <Button variant="outline" size="sm" onClick={() => void pipelineStore.run(() => window.runway.pipeline.markSent(draft.id))}>Mark sent</Button>
                    </div>
                ) : null}
            </div>
        );
    }
    return (
        <form className="space-y-2 rounded-[9px] border border-line bg-card p-3" onSubmit={(event) => { event.preventDefault(); void save().then((saved) => saved && onDone?.()); }}>
            {draft ? <DraftHeader draft={draft} /> : null}
            <div className="grid grid-cols-2 gap-2">
                <Select label="Intent" value={intent} onChange={(value) => setIntent(value as Intent)} options={Object.entries(INTENT_LABEL)} />
                <Select label="Channel" value={channel} onChange={(value) => setChannel(value as Channel)} options={[["email", "Email"], ["linkedin", "LinkedIn"], ["other", "Other"]]} />
                <Input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} aria-label="Recipient name" placeholder="Recipient" className="h-7 text-[11px]" />
                <Input value={to} onChange={(event) => setTo(event.target.value)} aria-label="Recipient address" placeholder={channel === "email" ? "name@firm.com" : channel === "linkedin" ? "linkedin.com/in/…" : "Where to send"} className="h-7 text-[11px]" />
            </div>
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} aria-label="Subject" placeholder="Subject" className="h-7 text-[11px]" />
            <Textarea value={body} onChange={(event) => setBody(event.target.value)} aria-label="Message" placeholder="Message" rows={6} className="text-[11px] leading-5" />
            {channel === "linkedin" ? <p className="text-[10px] leading-4 text-ember">LinkedIn restricts automation. Raise sends one message at a time at your pace — no bulk messages or connection requests.</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Select label="How to send" value={vias.includes(via) ? via : vias[0]!} onChange={(value) => setVia(value as Via)} options={vias.map((option) => [option, VIA_LABEL[option]])} />
                <div className="flex gap-1.5">
                    {onDone ? <Button type="button" variant="ghost" size="sm" onClick={onDone}>Cancel</Button> : null}
                    <Button type="submit" variant="outline" size="sm" disabled={!body.trim()}>Save draft</Button>
                    {draft ? <Button type="button" size="sm" disabled={!body.trim() || !to.trim()} title={to.trim() ? "Creates one approval with this exact text; nothing is sent until you approve" : "Add the recipient's address first"} onClick={() => void requestSend()}>Request send</Button> : null}
                </div>
            </div>
        </form>
    );
}

function DraftHeader({ draft }: { draft: OutreachDraft }) {
    const tone = draft.status === "pending_approval" ? "text-ember" : draft.status === "sent" ? "text-signal" : draft.status === "rejected" || draft.status === "failed" ? "text-danger" : "text-ink-3";
    return (
        <div>
            <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className="truncate text-ink-2">{INTENT_LABEL[draft.intent]} · step {draft.sequenceStep} · to {draft.recipientName}{draft.to ? ` <${draft.to}>` : ""}</span>
                <span className={`shrink-0 font-mono ${tone}`}>{STATUS_LABEL[draft.status]}</span>
            </div>
            {draft.note && (draft.status === "rejected" || draft.status === "failed" || draft.status === "draft") ? <p className="mt-1 text-[10px] leading-4 text-ember">{draft.status === "failed" ? "" : "Your note: "}“{draft.note}”</p> : null}
            {draft.sentAt ? <p className="mt-1 font-mono text-[10px] text-ink-3">Sent {new Date(draft.sentAt).toLocaleString()}</p> : null}
        </div>
    );
}

function Log({ card }: { card: PipelineCard }) {
    const [kind, setKind] = useState<InteractionKind>("note");
    const [text, setText] = useState("");
    return (
        <Section title={`Interactions (${card.log.length})`}>
            <form className="mb-3 space-y-2" onSubmit={(event) => { event.preventDefault(); if (!text.trim()) return; void pipelineStore.run(() => window.runway.pipeline.log({ id: card.id, kind, text })).then((ok) => ok && setText("")); }}>
                <Textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Add a note, or log a call, meeting or email…" aria-label="New interaction" rows={2} className="text-[11px]" />
                <div className="flex items-center justify-between">
                    <Select label="Kind" value={kind} onChange={(value) => setKind(value as InteractionKind)} options={LOG_KINDS.map((option) => [option, option[0]!.toUpperCase() + option.slice(1)])} />
                    <Button type="submit" variant="outline" size="sm" disabled={!text.trim()}>Add</Button>
                </div>
            </form>
            <ol className="space-y-2.5">
                {[...card.log].reverse().map((entry) => (
                    <li key={entry.id} className="text-[11px] leading-5">
                        <div className="flex items-center gap-2 font-mono text-[10px] text-ink-3">
                            <span className={entry.kind === "stage" ? "text-ink-2" : entry.kind === "outreach" ? "text-sky" : entry.kind === "prep" ? "text-iris" : ""}>{entry.kind}</span>
                            <span>{new Date(entry.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                            <span>{entry.actor === "founder" ? "you" : "agent"}</span>
                        </div>
                        <p className="whitespace-pre-wrap text-ink-2">{entry.text}</p>
                    </li>
                ))}
            </ol>
        </Section>
    );
}

function SavedInput({ value, placeholder, label, inputMode, onSave }: { value: string; placeholder: string; label: string; inputMode?: "numeric"; onSave: (value: string) => Promise<unknown> }) {
    const [draft, setDraft] = useState(value);
    const commit = () => { if (draft.trim() !== value) void pipelineStore.run(() => onSave(draft.trim())); };
    return <Input value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") commit(); }} placeholder={placeholder} aria-label={label} inputMode={inputMode} className="h-7 text-[11px]" />;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<[string, string]> }) {
    return (
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className="h-7 rounded-md border border-line-strong bg-card px-2 text-[11px] text-ink outline-none focus:border-signal/50">
            {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
        </select>
    );
}

function AskButton({ icon, label, disabled, onClick }: { icon: React.ReactNode; label: string; disabled?: string; onClick: () => void }) {
    return (
        <Action disabled={Boolean(disabled)} title={disabled ?? `Ask the agent: ${label.toLowerCase()}`} onClick={onClick} className="flex min-h-8 items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-left text-[11px] text-ink hover:border-line-strong hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40">
            <span className="text-ink-3">{icon}</span>{label}
        </Action>
    );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return <label className="block"><span className="mb-1 block text-[9px] uppercase tracking-[0.14em] text-ink-3">{label}</span>{children}</label>;
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
    return <section><div className="mb-2.5 flex items-center justify-between"><h3 className="text-[9px] uppercase tracking-[0.16em] text-ink-3">{title}</h3>{action}</div>{children}</section>;
}
