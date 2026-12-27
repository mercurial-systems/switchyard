import { Action } from "@fund/controls";
import { Button, Panel } from "@fund/controls";
import { memo, useEffect, useState } from "react";
import { ListChecks } from "lucide-react";

import { ThinkingShimmer } from "@fund/components/agents/loading-states";
import { Message, MessageAvatar, MessageContent, MessageHeader, MessageMarker } from "@fund/components/agents/message";
import { MessageBubble, MessageBubbleContent } from "@fund/components/agents/message-bubble";
import { MessageScroller } from "@fund/components/agents/message-scroller";
import { StreamingResponse } from "@fund/components/agents/streaming-response";
import type { SessionSummary, TranscriptMessage } from "@shared/contracts";
import { Markdown } from "./Markdown";

const HISTORY_WINDOW = 120;

export function Transcript({
    messages,
    summary,
    planMode,
    awaitingInput = false,
    onApprovePlan,
    onRevisePlan,
}: {
    messages: TranscriptMessage[];
    summary: SessionSummary;
    planMode: boolean;
    awaitingInput?: boolean;
    onApprovePlan: () => void;
    onRevisePlan: () => void;
}) {
    const busy = summary.status !== "idle";
    // The ACP bridge can briefly report idle between tool results. Keep the
    // same indicator mounted until the final message and status have settled.
    const [settling, setSettling] = useState(busy);
    useEffect(() => {
        if (busy) {
            setSettling(true);
            return;
        }
        if (!settling) return;
        const timer = window.setTimeout(() => setSettling(false), 500);
        return () => window.clearTimeout(timer);
    }, [busy, settling, messages]);
    const pending = busy || settling || awaitingInput;
    const [windowSize, setWindowSize] = useState(HISTORY_WINDOW);
    const { visible, hidden } = conversation(messages, pending, windowSize);
    const latest = visible.at(-1);
    const plan = planMode && !pending && latest?.role === "agent" ? planSteps(latest.text) : [];
    return (
        <MessageScroller className="min-h-0 flex-1" contentClassName="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-5">
            {hidden ? (
                <Action
                    className="mx-auto min-h-8 rounded-lg border border-line px-3 font-mono text-[11px] text-ink-2 hover:bg-raised hover:text-ink"
                    onClick={() => setWindowSize((size) => size + HISTORY_WINDOW)}
                >
                    Show earlier messages
                </Action>
            ) : null}
            {visible.map((message) => (
                <div key={message.id} className="[contain-intrinsic-size:auto_160px] [content-visibility:auto]">
                    <MessageRow role={message.role} createdAt={message.createdAt} text={message.text} agentId={summary.agentId} />
                </div>
            ))}
            {pending && !awaitingInput && <Working key="working" />}
            {plan.length ? <PlanCard steps={plan} onApprove={onApprovePlan} onRevise={onRevisePlan} /> : null}
        </MessageScroller>
    );
}

const Working = memo(function Working() {
    return (
        <div role="status" aria-label="Agent working" className="agent-working">
            <div aria-hidden="true" className="agent-wave">
                {Array.from({ length: 17 }, (_, index) => (
                    <i key={index} style={{
                        height: 7 + Math.round(22 * Math.sin(Math.PI * index / 16)),
                        animationDelay: (-1.6 + index * .085) + "s",
                    }} />
                ))}
            </div>
            <ThinkingShimmer duration={2.2} className="text-sm">Working…</ThinkingShimmer>
        </div>
    );
});

type Row = Pick<TranscriptMessage, "id" | "role" | "createdAt"> & { text: string };

function boundary(message: TranscriptMessage) {
    return message.role === "user" || (message.role === "service" && message.blocks.some(b => b.type === "text"));
}

// Walk backwards by visible rows. A tool-heavy run must never push the user's
// prompt out of history. Skip the entire unfinished turn, including failed calls.
export function conversation(messages: TranscriptMessage[], pending: boolean, limit = HISTORY_WINDOW) {
    const rows: Row[] = [];
    let end = messages.length;
    while (end && rows.length < limit) {
        const message = messages[end - 1]!;
        if (boundary(message)) {
            const text = message.blocks.filter(b => b.type === "text").map(b => b.text).join("\n");
            if (text.trim()) rows.push({ id: message.id, createdAt: message.createdAt, role: message.role, text });
            end--;
            continue;
        }
        let start = end - 1;
        while (start > 0 && !boundary(messages[start - 1]!)) start--;
        if (!pending || end !== messages.length) {
            const row = finalReply(messages, start, end);
            if (row) rows.push(row);
        }
        end = start;
    }
    return { visible: rows.reverse(), hidden: end };
}

function finalReply(messages: TranscriptMessage[], start: number, end: number): Row | null {
    // Providers may split commentary, actions and the answer across many
    // messages. Only the final text after the last action belongs in chat.
    for (let i = end - 1; i >= start; i--) {
        const { id, role, blocks, createdAt } = messages[i]!;
        const lastTool = blocks.findLastIndex(b => b.type === "tool");
        const text = blocks.slice(lastTool + 1).filter(b => b.type === "text").map(b => b.text.trim()).filter(Boolean).join("\n\n");
        if (text) return { id, role, createdAt, text };
        if (lastTool >= 0) {
            const failed = blocks.some(b => b.type === "tool" && b.status === "failed");
            return { id, role: "agent", createdAt, text: failed
                ? "I couldn’t finish this request. Please try again."
                : "The session ended without a written reply." };
        }
    }
    return null;
}

const MessageRow = memo(function MessageRow({ role, text, createdAt, agentId }: Omit<Row, "id"> & { agentId: string }) {
    const time = new Date(createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (role === "user") {
        return (
            <Message from="user">
                <MessageContent className="max-w-[78%]">
                    <MessageHeader className="text-ink-3">You · {time}</MessageHeader>
                    <MessageBubble variant="soft">
                        <MessageBubbleContent className="whitespace-pre-wrap text-[13px] leading-6">{text}</MessageBubbleContent>
                    </MessageBubble>
                </MessageContent>
            </Message>
        );
    }
    if (role !== "agent") return <MessageMarker className="text-[11px]">{text}</MessageMarker>;
    return (
        <Message from="assistant">
            <AgentAvatar />
            <MessageContent className="min-w-0 gap-1">
                <MessageHeader className="text-ink-3">{agentLabel(agentId)} · {time}</MessageHeader>
                <Answer text={text} />
            </MessageContent>
        </Message>
    );
});

function Answer({ text }: { text: string }) {
    const [open, setOpen] = useState(false);
    const long = text.length > 900 || text.split("\n", 16).length > 15;
    const preview = long && !open;
    const excerpt = preview ? text.split("\n", 8).join("\n").slice(0, 550).trimEnd() + "…" : text;
    return (
        <div className="min-w-0">
            <StreamingResponse status="complete" showActions={false} className="w-full">
                <Markdown>{excerpt}</Markdown>
            </StreamingResponse>
            {long && (
                <Action aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1 py-1 text-xs font-medium text-signal">
                    {open ? "Show less" : "Show full answer"}
                </Action>
            )}
        </div>
    );
}

function AgentAvatar() {
    // ponytail: static gradient, not the warp shader — one WebGL context per message would not scale.
    return (
        <MessageAvatar className="rounded-full bg-[conic-gradient(from_200deg,var(--iris),var(--sky),var(--iris-deep),var(--iris))] ring-1 ring-white/10" />
    );
}

type PlanStep = { id: string; title: string; detail: string; status: "pending" };

/** The agent's proposed plan, one tab per step, waiting for the founder's go-ahead. */
function PlanCard({ steps, onApprove, onRevise }: { steps: PlanStep[]; onApprove: () => void; onRevise: () => void }) {
    return (
        <Panel aria-label="Proposed plan" className="rim-iris">
            <div className="flex items-center gap-2 px-5 pt-4 text-[11px] text-iris">
                <ListChecks size={13} />
                Proposed plan · {steps.length} step{steps.length === 1 ? "" : "s"}
            </div>
            <ol className="list-decimal space-y-1 px-9 py-3 text-[13px]">
                {steps.map((step) => (
                    <li key={step.id}>
                        {step.title}
                        {step.detail && <span className="text-ink-2"> · {step.detail}</span>}
                    </li>
                ))}
            </ol>
            <div className="flex items-center justify-between gap-4 border-t border-line px-5 py-3">
                <p className="text-[11px] leading-5 text-ink-2">
                    Approving asks the agent to execute this plan. External actions still need your approval.
                </p>
                <div className="flex shrink-0 items-center gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            onRevise();
                            document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Message the agent']")?.focus();
                        }}
                    >
                        Revise
                    </Button>
                    <Button className="rim-signal" onClick={onApprove}>
                        Approve & execute
                    </Button>
                </div>
            </div>
        </Panel>
    );
}

/** Turns the agent's last numbered list into plan steps: bold lead (or whole line) as title, the rest as detail. */
export function planSteps(text: string): PlanStep[] {
    return [...text.matchAll(/^\s*\d+[.)]\s+(.+)$/gm)].map((match, index) => {
        const line = match[1] ?? "";
        const bold = /^\*\*(.+?)\*\*[\s:.—-]*(.*)$/.exec(line);
        return {
            id: `step-${index}`,
            title: (bold?.[1] ?? line.replaceAll("**", "")).replace(/[.:]$/, "").trim(),
            detail: (bold?.[2] ?? "").replaceAll("**", "").trim(),
            status: "pending" as const,
        };
    });
}

export function agentLabel(agentId: string): string {
    return agentId === "claude" ? "Claude Code" : agentId === "codex" ? "Codex" : agentId === "gemini" ? "Gemini" : agentId === "switchyard" ? "Switchyard" : "Agent";
}
