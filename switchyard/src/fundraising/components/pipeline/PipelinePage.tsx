import { Artwork } from "../Artwork";
import {Action} from "@fund/controls";
import { Button, Input, RollingNumber, Segmented, StatusBadge } from "@fund/controls";
import { useEffect, useMemo, useState } from "react";
import { Kanban, Plus, Rows3 } from "lucide-react";
import { buildGraph, findWarmPaths, scoreFit, type CompanyContext, type Deal } from "@investors";
import type { Bootstrap } from "@shared/contracts";
import type { DomainSnapshot } from "@shared/domain";
import { STAGES, STAGE_LABEL, committedTotal, followUpDue, isOverdue, lastTouch, type PipelineCard, type Stage } from "@shared/pipeline";
import { graphStore, useGraph } from "../../state/graphStore";
import { pipelineStore, usePipeline } from "../../state/pipelineStore";
import { runwayStore,defaultAutonomy } from "../../state/runwayStore";
import { usd } from "../ConsolePage";
import { CardPanel } from "./CardPanel";

export interface Insight {
    fit: number | null;
    /** "via Jane Doe" / "direct", or null when there is no warm path. */
    path: string | null;
}

export interface PipelineActions {
    /** Sends a request to the agent in the console (creating a session if needed) and opens the dock. */
    ask: (label: string, prompt: string) => Promise<void>;
    openGraph: (id: string) => void;
}

/** Kanban/table of the raise: the same cards the agent moves through pipeline_* tools. */
export function PipelinePage({ domain, bootstrap, onShowConsole, onOpenGraph }: { domain: DomainSnapshot; bootstrap: Bootstrap; onShowConsole: () => void; onOpenGraph: (id: string) => void }) {
    const state = usePipeline();
    const [mode, setMode] = useState<"board" | "table">("board");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    useEffect(() => {
        pipelineStore.load();
        void graphStore.load();
    }, []);
    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 4200);
        return () => clearTimeout(timer);
    }, [toast]);

    const insights = useInsights(state.cards, domain);
    const pendingByCard = useMemo(() => {
        const counts = new Map<string, number>();
        for (const draft of state.drafts) if (draft.status === "pending_approval") counts.set(draft.investorId, (counts.get(draft.investorId) ?? 0) + 1);
        return counts;
    }, [state.drafts]);
    const overdue = state.cards.filter((card) => isOverdue(card));
    const committed = committedTotal(state.cards);
    const selected = state.cards.find((card) => card.id === selectedId) ?? null;

    const actions: PipelineActions = {
        ask: async (label, prompt) => {
            if (!runwayStore.get().active) await runwayStore.createSession(bootstrap.defaultAgentId ?? "claude");
            await runwayStore.send(prompt, defaultAutonomy());
            onShowConsole();
            setToast(`${label} — sent to the console`);
        },
        openGraph: onOpenGraph,
    };
    const move = (id: string, stage: Stage) => {
        void pipelineStore.run(() => window.runway.pipeline.move({ id, stage }));
        // Committed needs an amount: open the card so the founder can enter it.
        if (stage === "committed" || stage === "term_sheet") setSelectedId(id);
    };

    return (
        <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
                <header className="flex min-h-[64px] flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-6 py-2">
                    <div className="min-w-0">
                        <div className="mb-1 text-lg font-medium tracking-tight">Pipeline</div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 whitespace-nowrap font-mono text-[10px] text-ink-2">
                            <span>{state.cards.filter((card) => card.stage !== "passed").length} active</span>
                            <span className="flex items-center gap-1.5"><span className="text-gold"><RollingNumber value={committed} format={usd} /></span><span className="text-ink-3">committed of {domain.raise.targetUsd ? usd(domain.raise.targetUsd) : "—"}</span></span>
                            {pendingByCard.size ? <span className="text-ember">{[...pendingByCard.values()].reduce((a, b) => a + b, 0)} awaiting approval</span> : null}
                            {overdue.length ? <Action className="text-ember underline-offset-2 hover:underline" onClick={() => void actions.ask("Follow-ups", "/followups")} title="Ask the agent to draft follow-ups for every overdue card">{overdue.length} overdue · draft follow-ups</Action> : null}
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <AddInvestor cards={state.cards} onAdded={(id, name) => { setSelectedId(id); setToast(`${name} added to Researching`); }} />
                        <Segmented
                            items={[
                                { value: "board", label: <span className="flex items-center gap-1.5"><Kanban size={12} />Board</span> },
                                { value: "table", label: <span className="flex items-center gap-1.5"><Rows3 size={12} />Table</span> },
                            ]}
                            value={mode}
                            onValueChange={(value) => setMode(value as "board" | "table")}
                            className="text-[11px]"
                        />
                    </div>
                </header>
                {state.error ? <div role="alert" className="flex items-center justify-between border-b border-danger/30 bg-danger/5 px-6 py-2 text-[11px] text-danger">{state.error}<Action className="text-ink-3 hover:text-ink" onClick={() => pipelineStore.run(async () => undefined)}>Dismiss</Action></div> : null}
                <div className="relative min-h-0 flex-1 overflow-hidden">
                    {state.loaded && state.cards.length === 0 ? <EmptyPipeline onAsk={actions.ask} /> : mode === "board"
                        ? <Board cards={state.cards} insights={insights} pending={pendingByCard} selectedId={selectedId} onSelect={setSelectedId} onMove={move} onOpenGraph={onOpenGraph} />
                        : <Table cards={state.cards} insights={insights} pending={pendingByCard} selectedId={selectedId} onSelect={setSelectedId} onMove={move} onOpenGraph={onOpenGraph} />}
                    {toast ? <div role="status" className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full border border-line-strong bg-card/95 px-4 py-2 text-[11px] text-ink shadow-xl">{toast}</div> : null}
                </div>
            </div>
            {selected ? <CardPanel key={selected.id} card={selected} drafts={state.drafts.filter((draft) => draft.investorId === selected.id)} approvals={domain.approvals} insight={insights.get(selected.id) ?? null} actions={actions} onClose={() => setSelectedId(null)} /> : null}
        </div>
    );
}

/** Fit and best warm path per card, from the same graph the Investor Graph page shows. */
function useInsights(cards: PipelineCard[], domain: DomainSnapshot): Map<string, Insight> {
    const graph = useGraph();
    const company: CompanyContext = useMemo(() => ({ stage: domain.profile.stage ?? domain.raise.round, sector: domain.profile.sector, oneLiner: domain.profile.oneLiner, location: domain.profile.location, targetUsd: domain.raise.targetUsd }), [domain.profile, domain.raise]);
    const model = useMemo(() => buildGraph({ nodes: [...graph.nodes.values()], edges: [...graph.edges.values()] }), [graph.version]);
    return useMemo(() => {
        const deals = new Map<string, Deal[]>();
        for (const deal of graph.deals.values()) for (const id of deal.investorIds) deals.set(id, [...(deals.get(id) ?? []), deal]);
        const out = new Map<string, Insight>();
        for (const card of cards) {
            const node = graph.nodes.get(card.id);
            const fit = node && (node.kind === "firm" || node.kind === "fund") ? scoreFit(node, deals.get(card.id) ?? [], company).score : null;
            const best = model.hasNode(card.id) ? findWarmPaths(model, card.id, { limit: 1 })[0] : undefined;
            out.set(card.id, { fit, path: best ? (best.connectorId ? `via ${best.steps[0]!.toLabel}` : "direct") : null });
        }
        return out;
    }, [cards, model, company, graph.version]);
}

interface ViewProps {
    cards: PipelineCard[];
    insights: Map<string, Insight>;
    pending: Map<string, number>;
    selectedId: string | null;
    onSelect: (id: string) => void;
    onMove: (id: string, stage: Stage) => void;
    onOpenGraph: (id: string) => void;
}

function Board({ cards, insights, pending, selectedId, onSelect, onMove, onOpenGraph }: ViewProps) {
    const [over, setOver] = useState<Stage | null>(null);
    return (
        <div className="flex h-full gap-2.5 overflow-x-auto p-4" aria-label="Pipeline board">
            {STAGES.map((stage) => {
                const column = cards.filter((card) => card.stage === stage);
                const sum = stage === "committed" || stage === "term_sheet" ? column.reduce((total, card) => total + (card.amountUsd ?? 0), 0) : 0;
                return (
                    <section
                        key={stage}
                        aria-label={`${STAGE_LABEL[stage]}, ${column.length} cards`}
                        onDragOver={(event) => { event.preventDefault(); setOver(stage); }}
                        onDragLeave={() => setOver((current) => (current === stage ? null : current))}
                        onDrop={(event) => {
                            event.preventDefault();
                            setOver(null);
                            const id = event.dataTransfer.getData("text/runway-card");
                            if (id && cards.find((card) => card.id === id)?.stage !== stage) onMove(id, stage);
                        }}
                        className={`flex w-[236px] shrink-0 flex-col rounded-xl border bg-panel transition-colors ${over === stage ? "border-line-strong bg-raised/60" : "border-line"}`}
                    >
                        <header className="flex items-center justify-between px-3 pb-2 pt-3">
                            <h2 className={`text-[11px] font-medium ${stage === "committed" ? "text-gold" : stage === "passed" ? "text-ink-3" : "text-ink"}`}>{STAGE_LABEL[stage]}</h2>
                            <span className="font-mono text-[10px] text-ink-3">{sum ? `${usd(sum)} · ` : ""}{column.length}</span>
                        </header>
                        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                            {column.map((card) => <Card key={card.id} card={card} insight={insights.get(card.id)} pending={pending.get(card.id) ?? 0} selected={card.id === selectedId} onSelect={onSelect} onMove={onMove} onOpenGraph={onOpenGraph} />)}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

function Card({ card, insight, pending, selected, onSelect, onMove, onOpenGraph }: { card: PipelineCard; insight: Insight | undefined; pending: number; selected: boolean; onSelect: (id: string) => void; onMove: (id: string, stage: Stage) => void; onOpenGraph: (id: string) => void }) {
    const late = isOverdue(card);
    const touched = lastTouch(card);
    const index = STAGES.indexOf(card.stage);
    return (
        <article
            draggable
            onDragStart={(event) => { event.dataTransfer.setData("text/runway-card", card.id); event.dataTransfer.effectAllowed = "move"; }}
            className={`group cursor-grab rounded-[9px] border bg-card p-2.5 transition-colors active:cursor-grabbing ${selected ? "border-line-strong bg-raised" : "border-line hover:border-line-strong"}`}
            data-card={card.name}
        >
            <div className="flex items-start justify-between gap-2">
                <Action className="min-w-0 truncate text-left text-[12px] font-medium text-ink hover:underline" onClick={() => onOpenGraph(card.id)} title={`Open ${card.name} in the Investor Graph`}>{card.name}</Action>
                {insight?.fit !== null && insight?.fit !== undefined ? <span className="shrink-0 font-mono text-[10px] text-ink-3" title="Fit score">{insight.fit}</span> : null}
            </div>
            <Action
                className="mt-1 block w-full space-y-1 text-left"
                onClick={() => onSelect(card.id)}
                onKeyDown={(event) => {
                    // Keyboard alternative to dragging: Alt+←/→ moves one stage.
                    if (!event.altKey || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
                    event.preventDefault();
                    const next = STAGES[index + (event.key === "ArrowRight" ? 1 : -1)];
                    if (next) onMove(card.id, next);
                }}
                aria-label={`${card.name}: ${STAGE_LABEL[card.stage]}. Open details. Alt+arrow keys move stage.`}
            >
                <div className={`truncate text-[10px] ${insight?.path ? "text-signal" : "text-ink-3"}`}>{insight?.path ?? "No warm path"}</div>
                {card.nextStep ? <div className={`truncate text-[11px] ${late ? "text-ember" : "text-ink-2"}`}>→ {card.nextStep.text}{card.nextStep.due ? ` · ${shortDate(card.nextStep.due)}` : ""}</div> : null}
                {card.amountUsd !== null && (card.stage === "committed" || card.stage === "term_sheet") ? <div className="font-mono text-[11px] text-gold">{usd(card.amountUsd)}</div> : null}
                <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-3">
                    <span>{touched ? `touched ${ago(touched)}` : "no touch yet"}</span>
                    {card.owner ? <span className="truncate">{card.owner}</span> : null}
                </div>
            </Action>
            {pending || late ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {pending ? <StatusBadge live variant="secondary" className="rim-ember text-[10px]">{pending} awaiting approval</StatusBadge> : null}
                    {late ? <span className="rounded-full border border-ember/30 px-2 py-0.5 text-[10px] text-ember">Overdue {ago(followUpDue(card)!, "")}</span> : null}
                </div>
            ) : null}
        </article>
    );
}

function Table({ cards, insights, pending, selectedId, onSelect, onMove, onOpenGraph }: ViewProps) {
    const sorted = [...cards].sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || a.name.localeCompare(b.name));
    return (
        <div className="h-full overflow-auto px-6 py-4">
            <table className="w-full min-w-[920px] border-separate border-spacing-0 text-left text-[11px]">
                <thead className="sticky top-0 bg-canvas text-[9px] uppercase tracking-[0.14em] text-ink-3">
                    <tr>{["Investor", "Stage", "Fit", "Warm path", "Last touch", "Next step", "Owner", "Committed", "Drafts"].map((label) => <th key={label} className="border-b border-line px-2 py-2 font-normal">{label}</th>)}</tr>
                </thead>
                <tbody>
                    {sorted.map((card) => {
                        const insight = insights.get(card.id);
                        const touched = lastTouch(card);
                        const late = isOverdue(card);
                        return (
                            <tr key={card.id} className={`cursor-pointer ${card.id === selectedId ? "bg-raised" : "hover:bg-raised/50"}`} onClick={() => onSelect(card.id)}>
                                <td className="border-b border-line px-2 py-2"><Action className="text-ink hover:underline" onClick={(event) => { event.stopPropagation(); onOpenGraph(card.id); }}>{card.name}</Action></td>
                                <td className="border-b border-line px-2 py-1.5" onClick={(event) => event.stopPropagation()}><StageSelect value={card.stage} onChange={(stage) => onMove(card.id, stage)} label={`${card.name} stage`} /></td>
                                <td className="border-b border-line px-2 py-2 font-mono text-ink-2">{insight?.fit ?? "—"}</td>
                                <td className={`border-b border-line px-2 py-2 ${insight?.path ? "text-signal" : "text-ink-3"}`}>{insight?.path ?? "—"}</td>
                                <td className="border-b border-line px-2 py-2 font-mono text-ink-3">{touched ? ago(touched) : "—"}</td>
                                <td className={`max-w-[220px] truncate border-b border-line px-2 py-2 ${late ? "text-ember" : "text-ink-2"}`}>{card.nextStep ? `${card.nextStep.text}${card.nextStep.due ? ` · ${shortDate(card.nextStep.due)}` : ""}` : late ? "Follow-up due" : "—"}</td>
                                <td className="border-b border-line px-2 py-2 text-ink-2">{card.owner ?? "—"}</td>
                                <td className="border-b border-line px-2 py-2 font-mono text-gold">{card.stage === "committed" && card.amountUsd ? usd(card.amountUsd) : ""}</td>
                                <td className="border-b border-line px-2 py-2">{pending.get(card.id) ? <span className="text-ember">{pending.get(card.id)} awaiting</span> : null}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export function StageSelect({ value, onChange, label }: { value: Stage; onChange: (stage: Stage) => void; label: string }) {
    return (
        <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value as Stage)} className="h-7 rounded-md border border-line-strong bg-card px-2 text-[11px] text-ink outline-none focus:border-signal/50">
            {STAGES.map((stage) => <option key={stage} value={stage}>{STAGE_LABEL[stage]}</option>)}
        </select>
    );
}

/** Pick any investor or person from the graph that is not in the pipeline yet. */
function AddInvestor({ cards, onAdded }: { cards: PipelineCard[]; onAdded: (id: string, name: string) => void }) {
    const graph = useGraph();
    const [value, setValue] = useState("");
    const inPipeline = new Set(cards.map((card) => card.id));
    const options = useMemo(() => [...graph.nodes.values()].filter((node) => node.kind !== "program").sort((a, b) => Number(b.kind !== "person") - Number(a.kind !== "person") || a.name.localeCompare(b.name)).slice(0, 2000), [graph.version]);
    const submit = async () => {
        const name = value.trim().toLowerCase();
        const node = options.find((option) => option.name.toLowerCase() === name);
        if (!node) return pipelineStore.fail(new Error(`"${value}" is not in your Investor Graph. Add it there (or ask the agent to research it) first.`));
        if (inPipeline.has(node.id)) return pipelineStore.fail(new Error(`${node.name} is already in the pipeline.`));
        if (await pipelineStore.run(() => window.runway.pipeline.add({ investorId: node.id }))) {
            setValue("");
            onAdded(node.id, node.name);
        }
    };
    return (
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <Input list="pipeline-investors" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Add investor from graph…" aria-label="Add an investor from the graph" className="h-7 w-52 text-[11px]" />
            <datalist id="pipeline-investors">{options.filter((node) => !inPipeline.has(node.id)).map((node) => <option key={node.id} value={node.name}>{node.kind}</option>)}</datalist>
            <Button type="submit" variant="outline" size="sm" disabled={!value.trim()}><Plus />Add</Button>
        </form>
    );
}

function EmptyPipeline({ onAsk }: { onAsk: PipelineActions["ask"] }) {
    return (
        <div className="flex h-full items-center justify-center">
            <div className="pipeline-welcome max-w-md text-center">
                <Artwork kind="targets" />
                <h2 className="page-title mb-3">Find your first investors</h2>
                <p className="mb-6 text-[13px] leading-6 text-ink-2">Search above to add an investor, or ask your agent to build a shortlist based on your round.</p>
                <Button variant="primary" onClick={() => void onAsk("Build target list", "/targets")}>Build my target list</Button>
            </div>
        </div>
    );
}

export function ago(at: number, suffix = " ago"): string {
    const days = Math.floor(Math.abs(Date.now() - at) / 86_400_000);
    if (days === 0) return "today";
    return `${days}d${suffix}`;
}

function shortDate(day: string): string {
    return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
