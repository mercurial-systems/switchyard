import {Action} from "@fund/controls";
import { useMemo, useState } from "react";
import { deadlineBadge } from "@shared/applications";
import { ExternalLink, Kanban, ListPlus, Mail, MessageSquareShare, Route, Search, Send, X } from "lucide-react";
import { Tooltip } from "@fund/components/motion/tooltip";
import { EDGE_LABEL, FOUNDER_ID, findWarmPaths, usd, usdRange, type Deal, type FitScore, type GraphNode, type Provenance, type TargetList, type WarmPath } from "@investors";
import { STAGE_LABEL } from "@shared/pipeline";
import { usePipeline } from "../../state/pipelineStore";
import { COLORS, KIND_LABEL, type GraphView } from "./view";

export interface InspectorProps {
    view: GraphView;
    id: string;
    lists: TargetList[];
    onClose: () => void;
    onSelect: (id: string) => void;
    onShowPaths: (paths: string[][]) => void;
    /** Sends a request to the agent in the console; resolves once queued. */
    onAsk: (label: string, prompt: string) => void;
    /** Adds the entity to the pipeline (Targeted) through the same action as the Pipeline page. */
    onMoveToPipeline: (id: string) => void;
}

/** Dossier for one graph node: facts with their sources, fit, deals, partners, paths and agent actions. */
export function Inspector({ view, id, lists, onClose, onSelect, onShowPaths, onAsk, onMoveToPipeline }: InspectorProps) {
    const graph = view.graph;
    const attributes = graph.hasNode(id) ? graph.getNodeAttributes(id) : null;
    const paths = useMemo(() => (attributes && id !== FOUNDER_ID ? findWarmPaths(graph, id, { limit: 3 }) : []), [graph, id, attributes]);
    if (!attributes) return null;
    const node = attributes.record;
    const fit = view.fit.get(id) ?? null;
    const deals = (view.dealsByInvestor.get(id) ?? []).toSorted((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    const relations = graph.edges(id).map((edge) => {
        const { record } = graph.getEdgeAttributes(edge);
        const other = graph.opposite(id, edge);
        return { edge: record, other, label: graph.getNodeAttribute(other, "label"), kind: graph.getNodeAttribute(other, "kind") };
    });
    const partners = relations.filter((r) => r.edge.kind === "works_at" && r.kind === "person");
    const memberOf = lists.filter((list) => list.members.some((member) => member.id === id));
    const name = attributes.label;
    const ref = `${name} [${id}]`;

    return (
        <aside className="flex h-full w-[372px] shrink-0 flex-col border-l border-line bg-panel" aria-label={`${name} dossier`}>
            <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div className="min-w-0">
                    <div className="mb-1.5 flex items-center gap-2 text-[9px] uppercase tracking-[0.16em] text-ink-3">
                        <span className="size-2 rounded-full" style={{ background: attributes.kind === "founder" ? COLORS.founder : COLORS[attributes.kind] }} />
                        {KIND_LABEL[attributes.kind]}
                        {view.distance.has(id) && id !== FOUNDER_ID ? <span className="font-mono normal-case tracking-normal">· {view.distance.get(id)}° from you</span> : null}
                    </div>
                    <h2 className="truncate text-[17px] font-medium tracking-[-0.02em] text-ink" title={name}>{name}</h2>
                    {node ? <p className="mt-1 truncate text-[11px] text-ink-2">{subtitle(node)}</p> : null}
                </div>
                <Action className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-raised hover:text-ink" onClick={onClose} aria-label="Close dossier"><X size={14} /></Action>
            </header>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
                <Actions node={node} ref_={ref} paths={paths} lists={lists} onAsk={onAsk} onMoveToPipeline={onMoveToPipeline} />

                {fit ? <FitSection fit={fit} /> : null}

                {node ? <Facts node={node} /> : <p className="text-[11px] leading-5 text-ink-3">You. Investors, people and programs are placed in rings by how many introductions away they are.</p>}

                {node && node.kind !== "person" ? <DealsSection deals={deals} /> : null}

                {partners.length ? (
                    <Section title={`People (${partners.length})`}>
                        <ul className="space-y-1">
                            {partners.map((partner) => (
                                <li key={partner.other}>
                                    <Action className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-raised" onClick={() => onSelect(partner.other)}>
                                        <span className="truncate text-ink">{partner.label}</span>
                                        <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-ink-3">{(graph.getNodeAttribute(partner.other, "record") as GraphNode | null)?.facts.title?.value ?? ""}<SourceDot source={partner.edge.provenance} /></span>
                                    </Action>
                                </li>
                            ))}
                        </ul>
                    </Section>
                ) : null}

                {id !== FOUNDER_ID ? (
                    <Section title="Warm paths">
                        {paths.length === 0 ? <p className="text-[11px] leading-5 text-ink-3">No path within four introductions yet. Import your contacts or ask the agent to research who knows them.</p> : (
                            <ol className="space-y-2">
                                {paths.map((path, index) => <PathCard key={path.nodes.join(">")} path={path} rank={index} onShow={() => onShowPaths([path.nodes])} />)}
                            </ol>
                        )}
                        {paths.length > 1 ? <Action className="mt-2 text-[10px] text-ink-2 underline-offset-2 hover:text-ink hover:underline" onClick={() => onShowPaths(paths.map((path) => path.nodes))}>Show all {paths.length} on the graph</Action> : null}
                    </Section>
                ) : null}

                {relations.length ? (
                    <Section title={`Relationships (${relations.length})`}>
                        <ul className="space-y-1.5">
                            {relations.slice(0, 40).map((relation) => (
                                <li key={relation.edge.id} className="text-[11px] leading-5">
                                    <Action className="text-left text-ink hover:text-ink hover:underline" onClick={() => onSelect(relation.other)}>{relation.label}</Action>
                                    <span className="text-ink-3"> · {relation.edge.source === id ? EDGE_LABEL[relation.edge.kind] : `${EDGE_LABEL[relation.edge.kind]} (them)`}{relation.edge.provenance.kind === "inferred" ? " · inferred" : ""}{relation.edge.since ? ` · since ${new Date(relation.edge.since).toISOString().slice(0, 7)}` : ""}</span>
                                    <SourceDot source={relation.edge.provenance} />
                                    {relation.edge.provenance.evidence ? <div className="truncate text-[10px] text-ink-3" title={relation.edge.provenance.evidence}>{relation.edge.provenance.evidence}</div> : null}
                                </li>
                            ))}
                        </ul>
                        <p className="mt-2 text-[10px] leading-4 text-ink-3">Meetings, emails and notes are on the investor's pipeline card.</p>
                    </Section>
                ) : null}

                {memberOf.length ? <Section title="Lists"><div className="flex flex-wrap gap-1.5">{memberOf.map((list) => <span key={list.id} className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-ink-2">{list.name}</span>)}</div></Section> : null}

                {Object.entries(node?.importRows??{}).map(([label,row])=><details key={label} className="rounded-lg border border-line p-3 text-xs">
                    <summary className="cursor-pointer text-ink-2">{label} · Source details</summary>
                    <dl className="select-text break-words">{Object.entries(row).map(([k,v])=>v&&<div key={k} className="mt-3"><dt className="mb-1 text-ink-3 capitalize">{k.replaceAll("_"," ")}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
                </details>)}
                {node ? <Section title="Record"><p className="text-[10px] leading-5 text-ink-3">Added {new Date(node.createdAt).toLocaleDateString()} · {originLabel(node.source)}<SourceDot source={node.source} />. Updated {new Date(node.updatedAt).toLocaleString()}.</p></Section> : null}
            </div>
        </aside>
    );
}

function Actions({ node, ref_, paths, lists, onAsk, onMoveToPipeline }: { node: GraphNode | null; ref_: string; paths: WarmPath[]; lists: TargetList[]; onAsk: InspectorProps["onAsk"]; onMoveToPipeline: InspectorProps["onMoveToPipeline"] }) {
    const [listOpen, setListOpen] = useState(false);
    const card = usePipeline().cards.find((candidate) => candidate.id === node?.id);
    const [listName, setListName] = useState(lists[0]?.name ?? "");
    const connector = paths[0]?.connectorId ? paths[0].steps[0]!.toLabel : null;
    const isProgram = node?.kind === "program";
    const actions: Array<{ label: string; icon: React.ReactNode; prompt: string; disabled?: string }> = node === null
        ? [
            { label: "Find programs", icon: <Search size={13} />, prompt: "/targets accelerators, grants and fellowships that fit my company, with their next application deadlines" },
            { label: "Build target list", icon: <ListPlus size={13} />, prompt: "/targets" },
            { label: "Rank warm paths", icon: <Route size={13} />, prompt: "/paths" },
        ]
        : [
            { label: "Research deeper", icon: <Search size={13} />, prompt: `/research ${ref_}` },
            { label: "Find path", icon: <Route size={13} />, prompt: `/paths ${ref_}` },
            ...(node.kind !== "program" ? [
                { label: "Draft intro request", icon: <MessageSquareShare size={13} />, disabled: connector ? undefined : "No warm path to ask through yet", prompt: `/outreach ${ref_} — an intro request through ${connector}. Save it with outreach_draft; do not request a send unless I ask.` },
                { label: "Draft cold email", icon: <Mail size={13} />, prompt: `/outreach ${ref_} — a cold email. Save it with outreach_draft; do not request a send unless I ask.` },
            ] : []),
            ...(isProgram ? [{ label: "Apply for program", icon: <Send size={13} />, prompt: `Help me prepare an application to ${ref_}. First call investors_enrich with its id to see what's known; check eligibility, amount and the next deadline on its official site and record them with sources. Then map my company profile, raise and metrics to the questions it typically asks and list the gaps I need to answer. Draft answers as text only — do not open forms or submit anything.` }] : []),
        ];
    return (
        <div>
            <div className="grid grid-cols-2 gap-1.5">
                {actions.map((action) => (
                    <Action key={action.label} disabled={Boolean(action.disabled)} title={action.disabled ?? `Ask the agent: ${action.label.toLowerCase()}`} onClick={() => onAsk(action.label, action.prompt)} className="flex min-h-8 items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-left text-[11px] text-ink hover:border-line-strong hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40">
                        <span className="text-ink-3">{action.icon}</span>{action.label}
                    </Action>
                ))}
                {node && node.kind !== "program" ? <Action onClick={() => onMoveToPipeline(node.id)} disabled={Boolean(card)} title={card ? `In the pipeline: ${STAGE_LABEL[card.stage]}` : "Add to the pipeline as Targeted"} className="flex min-h-8 items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-left text-[11px] text-ink hover:border-line-strong hover:bg-raised disabled:cursor-default disabled:opacity-60"><span className="text-ink-3"><Kanban size={13} /></span>{card ? `Pipeline · ${STAGE_LABEL[card.stage]}` : "Move to pipeline"}</Action> : null}
                {node ? <Action onClick={() => setListOpen((open) => !open)} aria-expanded={listOpen} className="flex min-h-8 items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-left text-[11px] text-ink hover:border-line-strong hover:bg-raised"><span className="text-ink-3"><ListPlus size={13} /></span>Add to list</Action> : null}
            </div>
            {listOpen && node ? (
                <form className="mt-2 flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (!listName.trim()) return; onAsk("Add to list", `Add ${ref_} to my target list "${listName.trim()}": find or create it with lists_create, then lists_add with a one-line note on why it belongs there (use graph_score_fit for "${node.id}" if it is an investor). Then suggest up to 3 similar entries already in my graph.`); setListOpen(false); }}>
                    <input list="runway-lists" value={listName} onChange={(event) => setListName(event.target.value)} placeholder="List name" aria-label="Target list name" className="min-h-8 min-w-0 flex-1 rounded-[7px] border border-line-strong bg-card px-2.5 text-[11px] text-ink outline-none focus:border-signal/50" autoFocus />
                    <datalist id="runway-lists">{lists.map((list) => <option key={list.id} value={list.name} />)}</datalist>
                    <Action type="submit" className="rounded-[7px] border border-line-strong px-3 text-[11px] text-ink hover:bg-raised">Add</Action>
                </form>
            ) : null}
            <p className="mt-2 text-[10px] leading-4 text-ink-3">Actions go to the agent in the console. Drafts are saved on the investor's pipeline card; nothing is sent until you approve each one.</p>
        </div>
    );
}

function FitSection({ fit }: { fit: FitScore }) {
    return (
        <Section title="Fit">
            <div className="mb-3 flex items-baseline gap-2">
                <span className="font-mono text-[28px] tracking-[-0.04em] text-ink">{fit.score ?? "—"}</span>
                <span className="text-[10px] text-ink-3">/100 · {Math.round(fit.coverage * 100)}% of criteria known</span>
            </div>
            <ul className="space-y-2.5">
                {fit.components.map((component) => (
                    <li key={component.key}>
                        <div className="mb-1 flex items-center justify-between text-[10px]">
                            <span className="text-ink-2">{component.label}</span>
                            <span className="flex items-center gap-1 font-mono text-ink-3">{component.score === null ? "unknown" : component.key === "conflicts" ? (component.score === 0 ? "conflict" : "clear") : `${Math.round(component.score * 100)}`}{component.sources.slice(0, 3).map((source, i) => <SourceDot key={i} source={source} />)}</span>
                        </div>
                        {component.key !== "conflicts" ? <div className="h-1 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-ink-2" style={{ width: `${(component.score ?? 0) * 100}%`, opacity: component.score === null ? 0 : 0.35 + (component.score ?? 0) * 0.65 }} /></div> : null}
                        <p className={`mt-1 text-[10px] leading-4 ${component.key === "conflicts" && component.score === 0 ? "text-ember" : "text-ink-3"}`}>{component.explanation}</p>
                    </li>
                ))}
            </ul>
        </Section>
    );
}

const FACT_LABELS: Array<[keyof GraphNode["facts"], string]> = [
    ["title", "Title"], ["company", "Company"], ["thesis", "Thesis"], ["stages", "Stages"], ["checkMinUsd", "Check from"], ["checkMaxUsd", "Check to"], ["leads", "Leads rounds"], ["sectors", "Sectors"], ["geographies", "Geographies"],
    ["fundSizeUsd", "Fund size"], ["vintage", "Vintage"], ["programType", "Program"], ["deadline", "Deadline"], ["amountUsd", "Amount"], ["location", "Location"], ["website", "Website"], ["linkedinUrl", "LinkedIn"], ["email", "Email"], ["bio", "About"],
];

function Facts({ node }: { node: GraphNode }) {
    const rows = FACT_LABELS.filter(([key]) => node.facts[key]);
    if (!rows.length) return <Section title="Facts"><p className="text-[11px] text-ink-3">Nothing researched yet. Ask the agent to research deeper; every fact it records keeps its source.</p></Section>;
    return (
        <Section title="Facts">
            <dl className="space-y-2.5">
                {rows.map(([key, label]) => {
                    const fact = node.facts[key]!;
                    return (
                        <div key={key} className="grid grid-cols-[86px_1fr] gap-2 text-[11px] leading-5">
                            <dt className="text-ink-3">{label}</dt>
                            <dd className={`min-w-0 break-words text-ink ${key === "deadline" ? "text-gold" : ""}`}>{formatFact(key, fact.value)}<SourceDot source={fact.source} /></dd>
                        </div>
                    );
                })}
            </dl>
        </Section>
    );
}

function DealsSection({ deals }: { deals: Deal[] }) {
    return (
        <Section title={`Recent deals (${deals.length})`}>
            {deals.length === 0 ? <p className="text-[11px] text-ink-3">No deals recorded yet.</p> : (
                <ul className="space-y-1.5">
                    {deals.slice(0, 12).map((deal) => (
                        <li key={deal.id} className="flex items-baseline justify-between gap-2 text-[11px]">
                            <span className={`truncate ${deal.competes ? "text-ember" : "text-ink"}`}>{deal.company}{deal.competes ? " · competes" : ""}</span>
                            <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-ink-3">{[deal.round, deal.amountUsd ? usd(deal.amountUsd) : null, deal.date].filter(Boolean).join(" · ")}<SourceDot source={deal.source} /></span>
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    );
}

function PathCard({ path, rank, onShow }: { path: WarmPath; rank: number; onShow: () => void }) {
    return (
        <li className={`rounded-[8px] border p-2.5 ${rank === 0 ? "border-signal/25 bg-signal/[0.04]" : "border-line bg-card"}`}>
            <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] text-ink">{path.connectorId ? `Ask ${path.steps[0]!.toLabel}` : "Direct"}</span>
                <span className="flex items-center gap-2"><span className="font-mono text-[10px] text-ink-3">{Math.round(path.strength * 100)}%</span><Action onClick={onShow} className="text-[10px] text-signal hover:underline">Show</Action></span>
            </div>
            <ol className="space-y-0.5">
                {path.steps.map((step) => <li key={step.edge.id} className={`text-[10px] leading-4 ${step.edge.provenance.kind === "inferred" ? "text-ink-3 italic" : "text-ink-2"}`}>{step.explanation}</li>)}
            </ol>
        </li>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return <section><h3 className="mb-2.5 text-[9px] uppercase tracking-[0.16em] text-ink-3">{title}</h3>{children}</section>;
}

/** A small dot after every fact; hover shows exactly where it came from. */
export function SourceDot({ source }: { source: Provenance }) {
    const color = source.kind === "agent_research" ? "var(--sky)" : source.kind === "inferred" ? "var(--text-inferred)" : "var(--text-1)";
    const content = (
        <div className="max-w-[280px] space-y-0.5 text-[10px] leading-4">
            <div className="text-ink">{originLabel(source)}</div>
            {source.sourceUrl ? <div className="flex items-center gap-1 break-all text-sky"><ExternalLink size={9} className="shrink-0" />{source.sourceUrl}</div> : null}
            {source.retrievedAt ? <div className="text-ink-3">Retrieved {new Date(source.retrievedAt).toLocaleDateString()}</div> : null}
            {source.evidence ? <div className="text-ink-2">“{source.evidence}”</div> : null}
            {source.confidence !== null ? <div className="text-ink-3">Confidence {Math.round(source.confidence * 100)}%</div> : null}
        </div>
    );
    return (
        <Tooltip content={content} side="left">
            <Action type="button" className="ml-1.5 inline-flex size-3 items-center justify-center align-middle" aria-label={`Source: ${originLabel(source)}${source.sourceUrl ? ` ${source.sourceUrl}` : ""}`} onClick={() => source.sourceUrl && void navigator.clipboard?.writeText(source.sourceUrl)}>
                <span className="size-1.5 rounded-full" style={{ background: color, outline: source.kind === "inferred" ? "1px dashed var(--text-inferred)" : undefined }} />
            </Action>
        </Tooltip>
    );
}

function originLabel(source: Provenance): string {
    if (source.kind === "agent_research") return `Agent research${source.sourceUrl ? ` · ${hostOf(source.sourceUrl)}` : ""}`;
    if (source.kind === "import") return source.evidence ?? "Your contacts export";
    if (source.kind === "founder") return "You told the agent";
    return "Inferred from recorded facts";
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

function subtitle(node: GraphNode): string {
    const f = node.facts;
    if (node.kind === "person") return [f.title?.value, f.company?.value].filter(Boolean).join(" · ") || "Person";
    if (node.kind === "program") return [f.programType?.value, f.deadline ? `${deadlineBadge(f.deadline.value)?.label ?? "deadline"} (${f.deadline.value})` : null].filter(Boolean).join(" · ") || "Program";
    return [f.stages?.value.join(", "), f.checkMinUsd || f.checkMaxUsd ? usdRange(f.checkMinUsd?.value ?? null, f.checkMaxUsd?.value ?? null) : null, f.location?.value].filter(Boolean).join(" · ") || KIND_LABEL[node.kind];
}

function formatFact(key: string, value: unknown): string {
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "number" && key.endsWith("Usd")) return usd(value);
    return String(value);
}
