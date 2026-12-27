import {Action} from "@fund/controls";
import { Segmented } from "@fund/controls";
import { useEffect, useMemo, useRef, useState } from "react";
import { List, Network, Pause, Play, RotateCcw, Search, X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@fund/components/motion/select";
import { stageSchema, type CompanyContext, type GraphNode, type Stage } from "@investors";
import type { Bootstrap } from "@shared/contracts";
import type { DomainSnapshot } from "@shared/domain";
import { graphStore, useGraph } from "../../state/graphStore";
import { pipelineStore } from "../../state/pipelineStore";
import { runwayStore,defaultAutonomy } from "../../state/runwayStore";
import { GraphBench, benchSize } from "./GraphBench";
import { GraphCanvas } from "./GraphCanvas";
import { Inspector } from "./Inspector";
import { ListView } from "./ListView";
import { COLORS, LENSES, NO_FILTERS, buildView, isFiltering, matches, refreshColors, type CheckBucket, type Filters } from "./view";
import { ImportButton } from "./ImportButton";

export function useReducedMotion(): boolean {
    const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    useEffect(() => {
        const query = window.matchMedia("(prefers-reduced-motion: reduce)");
        const change = () => setReduced(query.matches);
        query.addEventListener("change", change);
        return () => query.removeEventListener("change", change);
    }, []);
    return reduced;
}

export function GraphPage({ domain, bootstrap, focus = null, onShowConsole }: { domain: DomainSnapshot; bootstrap: Bootstrap; focus?: { id: string; at: number } | null; onShowConsole: () => void }) {
    refreshColors();
    const size = benchSize();
    if (size) return <GraphBench size={size} />;
    return <InvestorGraphPage domain={domain} bootstrap={bootstrap} focus={focus} onShowConsole={onShowConsole} />;
}

function InvestorGraphPage({ domain, bootstrap, focus, onShowConsole }: { domain: DomainSnapshot; bootstrap: Bootstrap; focus: { id: string; at: number } | null; onShowConsole: () => void }) {
    const state = useGraph();
    const reducedMotion = useReducedMotion();
    const [mode, setMode] = useState<"graph" | "list">("graph");
    const [filters, setFilters] = useState<Filters>(NO_FILTERS);
    const [lens, setLens] = useState("all");
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [lassoIds, setLassoIds] = useState<Set<string>>(new Set());
    const [paths, setPaths] = useState<{ paths: string[][]; key: number }>({ paths: [], key: 0 });
    const [until, setUntil] = useState<number | null>(null);
    const [toast, setToast] = useState<string | null>(null);

    useEffect(() => {
        void graphStore.load();
        pipelineStore.load();
    }, []);
    // Pipeline cards link here: open that investor's dossier.
    useEffect(() => { if (focus) setSelectedId(focus.id); }, [focus]);

    const company: CompanyContext = useMemo(() => ({ stage: domain.profile.stage ?? domain.raise.round, sector: domain.profile.sector, oneLiner: domain.profile.oneLiner, location: domain.profile.location, targetUsd: domain.raise.targetUsd }), [domain.profile, domain.raise]);
    const founderLabel = domain.profile.name ? `You · ${domain.profile.name}` : "You";
    // ponytail: full rebuild per committed change (~50 ms at 10k); incremental layout if live upserts ever lag.
    const view = useMemo(() => buildView({ nodes: [...state.nodes.values()], edges: [...state.edges.values()], deals: [...state.deals.values()] }, company, founderLabel), [state.version, company, founderLabel]);
    const records = useMemo(() => [...state.nodes.values()], [state.version]);
    const [listId,setListId]=useState("");
    const audience=useMemo(()=>{
        const list=state.lists.get(listId);
        if(!list) return records;
        const members=new Set(list.members.map(m=>m.id));
        return records.filter(n=>members.has(n.id));
    },[listId,records,state.lists]);
    const matching = useMemo(() => (listId || isFiltering(filters) ? new Set(audience.filter((node) => matches(node, view, filters)).map((node) => node.id)) : null), [audience, view, filters,listId]);
    const listed = useMemo(() => (matching ? records.filter((node) => matching.has(node.id)) : records), [records, matching]);

    // An agent's graph_find_paths call animates its paths here and opens the target's dossier.
    const lastPaths = useRef(0);
    useEffect(() => {
        if (!state.paths || state.paths.at === lastPaths.current) return;
        lastPaths.current = state.paths.at;
        setPaths((current) => ({ paths: state.paths!.paths, key: current.key + 1 }));
        setSelectedId(state.paths.targetId);
    }, [state.paths]);

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 4200);
        return () => clearTimeout(timer);
    }, [toast]);

    const ask = async (label: string, prompt: string) => {
        if (!runwayStore.get().active) await runwayStore.createSession(bootstrap.defaultAgentId ?? "claude");
        await runwayStore.send(prompt, defaultAutonomy());
        onShowConsole();
        setToast(`${label} — sent to the console`);
    };

    const counts = useMemo(() => {
        const out = { firm: 0, fund: 0, person: 0, program: 0, warm: 0 };
        for (const node of records) {
            out[node.kind]++;
            const hops = view.distance.get(node.id);
            if ((node.kind === "firm" || node.kind === "fund") && hops !== undefined && hops <= 4) out.warm++;
        }
        return out;
    }, [records, view]);

    const applyLens = (id: string) => {
        setLens(id);
        setFilters(LENSES.find((candidate) => candidate.id === id)?.filters ?? NO_FILTERS);
    };
    const patch = (next: Partial<Filters>) => {
        setLens("custom");
        setFilters((current) => ({ ...current, ...next }));
    };
    const select = (id: string | null) => {
        setSelectedId(id);
        if (!id) setLassoIds(new Set());
    };
    const empty = state.loaded && records.length === 0;

    return (
        <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
                <header className="flex min-h-[64px] items-center justify-between gap-4 border-b border-line px-6">
                    <div className="min-w-0">
                        <div className="mb-1 text-[10px] uppercase tracking-[0.16em] text-ink-3">Investor Graph</div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-2">
                            <Count color={COLORS.firm} label="firms" value={counts.firm + counts.fund} />
                            <Count color={COLORS.person} label="people" value={counts.person} />
                            <Count color={COLORS.program} label="programs" value={counts.program} />
                            <Count color={COLORS.signal} label="reachable investors" value={counts.warm} />
                            {state.researching.size ? <span className="flex items-center gap-1.5 text-signal"><span className="signal-dot" />agent researching {state.researching.size}</span> : null}
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        {state.lists.size>0 && <select aria-label="Investor list" className="max-w-48 rounded-lg border border-line-strong bg-panel p-2 text-xs" value={listId} onChange={e=>{setListId(e.target.value);setMode("list");select(null);applyLens("all");}}>
                            <option value="">All records · {records.length}</option>
                            {[...state.lists.values()].map(l=><option key={l.id} value={l.id}>{l.name} · {l.members.length}</option>)}
                        </select>}
                        <ImportButton onDone={setToast} />
                        <Segmented
                            items={[
                                { value: "graph", label: <span className="flex items-center gap-1.5"><Network size={12} />Graph</span> },
                                { value: "list", label: <span className="flex items-center gap-1.5"><List size={12} />List</span> },
                            ]}
                            value={mode}
                            onValueChange={(value) => setMode(value as "graph" | "list")}
                            className="text-[11px]"
                        />
                    </div>
                </header>

                <Toolbar filters={filters} lens={lens} onLens={applyLens} onPatch={patch} records={audience} onPick={select} onReset={() => applyLens("all")} />

                <div className="relative min-h-0 flex-1 overflow-hidden bg-canvas">
                    {empty ? <EmptyGraph onAsk={ask} onImported={setToast} /> : mode === "graph" ? (
                        <>
                            <GraphCanvas view={view} matching={matching} until={until} selectedId={selectedId} lassoIds={lassoIds} paths={paths.paths} pathsKey={paths.key} researching={state.researching} touched={state.touched} activityKey={state} reducedMotion={reducedMotion} onSelect={select} onLasso={(ids) => setLassoIds(new Set(ids))} />
                            <div className="sr-only" tabIndex={0} aria-label="The graph canvas is visual. Switch to List view for a keyboard-navigable version of the same data." />
                            <Legend />
                            {lassoIds.size ? <LassoBar ids={lassoIds} view={view} onAsk={ask} onClear={() => setLassoIds(new Set())} /> : null}
                        </>
                    ) : <ListView view={view} nodes={listed} selectedId={selectedId} onSelect={select} />}
                    {toast ? <div role="status" className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full border border-line-strong bg-card/95 px-4 py-2 text-[11px] text-ink shadow-xl">{toast}</div> : null}
                    {!state.loaded && !state.error ? <div className="absolute inset-0 flex items-center justify-center"><div className="skeleton size-40 rounded-full opacity-40" /></div> : null}
                    {state.error ? <div role="alert" className="absolute inset-x-0 top-6 mx-auto w-fit rounded-md border border-danger/30 bg-card px-4 py-2 text-xs text-danger">{state.error}</div> : null}
                </div>

                {!empty && mode === "graph" ? <Timeline range={view.timeRange} until={until} onChange={setUntil} reducedMotion={reducedMotion} /> : null}
            </div>
            {selectedId ? <Inspector view={view} id={selectedId} lists={[...state.lists.values()]} onClose={() => select(null)} onSelect={select} onShowPaths={(next) => { setPaths((current) => ({ paths: next, key: current.key + 1 })); setMode("graph"); }} onAsk={(label, prompt) => void ask(label, prompt)} onMoveToPipeline={(id) => void pipelineStore.run(() => window.runway.pipeline.add({ investorId: id, stage: "targeted" })).then((card) => card && setToast(`${card.name} is in the pipeline`))} /> : null}
        </div>
    );
}

/** Neutral segmented control: the mint accent stays reserved for warm paths and live agent work. */
function Count({ color, label, value }: { color: string; label: string; value: number }) {
    return <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full" style={{ background: color }} />{value.toLocaleString()} {label}</span>;
}

const STAGE_LABEL: Record<Stage, string> = { "pre-seed": "Pre-seed", seed: "Seed", "series-a": "Series A", "series-b": "Series B", "series-c": "Series C+", growth: "Growth" };
const CHECKS: Array<[Exclude<CheckBucket, "">, string]> = [["lt250k", "< $250K"], ["250k-1m", "$250K–$1M"], ["1m-5m", "$1M–$5M"], ["5m+", "$5M+"]];

function Toolbar({ filters, lens, onLens, onPatch, records, onPick, onReset }: { filters: Filters; lens: string; onLens: (id: string) => void; onPatch: (next: Partial<Filters>) => void; records: GraphNode[]; onPick: (id: string) => void; onReset: () => void }) {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const results = useMemo(() => {
        const q = filters.query.trim().toLowerCase();
        if (!q) return [];
        // Name matches (prefix first) before people who merely work somewhere matching.
        const rank = (node: GraphNode) => {
            const name = node.name.toLowerCase();
            if (name.startsWith(q)) return 0;
            if (name.includes(q)) return 1;
            return (node.facts.company?.value ?? "").toLowerCase().includes(q) ? 2 : 3;
        };
        return records.filter((node) => rank(node) < 3).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, 8);
    }, [filters.query, records]);
    const pick = (node: GraphNode) => {
        onPick(node.id);
        setOpen(false);
    };
    return (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-2.5">
            <div className="relative">
                <label className="flex h-8 w-[220px] items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 focus-within:border-signal/40">
                    <Search size={12} className="shrink-0 text-ink-3" />
                    <input
                        value={filters.query}
                        onChange={(event) => { onPatch({ query: event.target.value }); setOpen(true); setActive(0); }}
                        onFocus={() => setOpen(true)}
                        onBlur={() => setTimeout(() => setOpen(false), 150)}
                        onKeyDown={(event) => {
                            if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => Math.min(results.length - 1, i + 1)); }
                            if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
                            if (event.key === "Enter" && results[active]) pick(results[active]);
                            if (event.key === "Escape") setOpen(false);
                        }}
                        placeholder="Search people, firms, programs"
                        aria-label="Search the graph"
                        role="combobox"
                        aria-expanded={open && results.length > 0}
                        aria-controls="graph-search-results"
                        aria-activedescendant={results[active] ? `search-${results[active].id}` : undefined}
                        className="min-w-0 flex-1 bg-transparent text-[11px] text-ink outline-none placeholder:text-ink-3"
                    />
                    {filters.query ? <Action onClick={() => onPatch({ query: "" })} aria-label="Clear search" className="flex size-7 items-center justify-center text-ink-3 hover:text-ink"><X size={11} /></Action> : null}
                </label>
                {open && results.length ? (
                    <ul id="graph-search-results" role="listbox" className="absolute left-0 top-9 z-30 w-[300px] overflow-hidden rounded-[9px] border border-line-strong bg-card py-1 shadow-2xl">
                        {results.map((node, index) => (
                            <li key={node.id} id={`search-${node.id}`} role="option" aria-selected={index === active} onMouseDown={(event) => { event.preventDefault(); pick(node); }} className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[11px] ${index === active ? "bg-raised text-ink" : "text-ink"}`}>
                                <span className="size-1.5 rounded-full" style={{ background: COLORS[node.kind] }} /><span className="truncate">{node.name}</span><span className="ml-auto truncate text-[10px] text-ink-3">{node.facts.company?.value ?? node.kind}</span>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </div>

            <Segmented
                items={LENSES.map((candidate) => ({ value: candidate.id, label: <span title={candidate.hint}>{candidate.label}</span> }))}
                value={LENSES.some((l) => l.id === lens) ? lens : ""}
                onValueChange={onLens}
                className="text-[11px]"
            />

            <div className="w-[118px]">
                <Select value={filters.stage || "any"} onValueChange={(value) => onPatch({ stage: value === "any" ? "" : (value as Stage) })}>
                    <SelectTrigger className="h-8 text-[11px]"><SelectValue placeholder="Stage" /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="any">Any stage</SelectItem>
                        {stageSchema.options.map((stage) => <SelectItem key={stage} value={stage}>{STAGE_LABEL[stage]}</SelectItem>)}
                    </SelectContent>
                </Select>
            </div>
            <div className="w-[118px]">
                <Select value={filters.check || "any"} onValueChange={(value) => onPatch({ check: value === "any" ? "" : (value as CheckBucket) })}>
                    <SelectTrigger className="h-8 text-[11px]"><SelectValue placeholder="Check size" /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="any">Any check</SelectItem>
                        {CHECKS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                    </SelectContent>
                </Select>
            </div>
            <TextFilter label="Sector" value={filters.sector} onChange={(sector) => onPatch({ sector })} />
            <TextFilter label="Geography" value={filters.geography} onChange={(geography) => onPatch({ geography })} />
            <label className="flex h-8 items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-[10px] text-ink-2">
                Fit ≥ <span className="w-5 font-mono text-ink">{filters.minFit}</span>
                <input type="range" min={0} max={100} step={5} value={filters.minFit} onChange={(event) => onPatch({ minFit: Number(event.target.value) })} aria-label="Minimum fit score" className="graph-range w-20" />
            </label>
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded-[7px] border border-line bg-card px-2.5 text-[10px] text-ink-2">
                <input type="checkbox" checked={filters.warmOnly} onChange={(event) => onPatch({ warmOnly: event.target.checked })} className="accent-signal" />
                Warm path exists
            </label>
            {isFiltering(filters) ? <Action onClick={onReset} className="flex h-8 items-center gap-1.5 px-2 text-[10px] text-ink-3 hover:text-ink"><RotateCcw size={11} />Reset</Action> : null}
        </div>
    );
}

function TextFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    return <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={label} aria-label={`Filter by ${label.toLowerCase()}`} className="h-8 w-[96px] rounded-[7px] border border-line bg-card px-2.5 text-[11px] text-ink outline-none placeholder:text-ink-3 focus:border-signal/40" />;
}

function Legend() {
    const items: Array<[string, string]> = [["You", COLORS.founder], ["Firm / fund", COLORS.firm], ["Person", COLORS.person], ["Program", COLORS.program], ["Warm path · agent live", COLORS.signal]];
    return (
        <div className="pointer-events-none absolute bottom-3 left-4 right-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-ink-2">
            {items.map(([label, color]) => <span key={label} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: color }} />{label}</span>)}
            <span className="flex items-center gap-1.5"><span className="w-3 border-t border-dashed border-ink-3" />Inferred</span>
            <span className="text-ink-3">Size = fit or connections · thickness = strength · glow = recent</span>
            <span className="ml-auto text-ink-3">Scroll to zoom · drag to pan · Shift-drag to lasso · List view for keyboard</span>
        </div>
    );
}

function LassoBar({ ids, view, onAsk, onClear }: { ids: Set<string>; view: ReturnType<typeof buildView>; onAsk: (label: string, prompt: string) => Promise<void>; onClear: () => void }) {
    const named = [...ids].slice(0, 20).map((id) => `${view.graph.getNodeAttribute(id, "label")} [${id}]`);
    return (
        <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-card/95 py-1.5 pl-4 pr-1.5 text-[11px] text-ink shadow-xl">
            <span>{ids.size} selected</span>
            <Action className="rounded-full border border-line-strong px-3 py-1 hover:bg-raised" onClick={() => void onAsk("Research selection", `Research these ${named.length} entries in my investor graph one at a time: call investors_enrich with each id first, then record what you verify with sources. Entries: ${named.join("; ")}.${ids.size > 20 ? ` (${ids.size - 20} more selected; start with these.)` : ""}`)}>Research these</Action>
            <Action className="rounded-full border border-line-strong px-3 py-1 hover:bg-raised" onClick={() => void onAsk("Draft outreach", `/outreach these ${named.length} investors, one saved draft each (intro request through the best connector where there is a warm path, otherwise a cold email). Skip people who are only connectors. Entries: ${named.join("; ")}.${ids.size > 20 ? ` (${ids.size - 20} more selected; start with these.)` : ""}`)}>Draft outreach for these {Math.min(ids.size, 20)}</Action>
            <Action className="rounded-full border border-line-strong px-3 py-1 hover:bg-raised" onClick={() => void onAsk("Add selection to list", `Create (or reuse) a target list named for what these have in common, and add them with lists_add, with a short note each: ${named.join("; ")}.`)}>Add to a list</Action>
            <Action className="flex size-7 items-center justify-center rounded-full text-ink-3 hover:text-ink" onClick={onClear} aria-label="Clear selection"><X size={12} /></Action>
        </div>
    );
}

function Timeline({ range, until, onChange, reducedMotion }: { range: [number, number]; until: number | null; onChange: (value: number | null) => void; reducedMotion: boolean }) {
    const [playing, setPlaying] = useState(false);
    const [min, max] = range;
    const value = until ?? max;
    useEffect(() => {
        if (!playing) return;
        const started = performance.now();
        let frame = 0;
        const step = (now: number) => {
            const t = Math.min(1, (now - started) / 6000);
            onChange(t >= 1 ? null : min + (max - min) * t);
            if (t < 1) frame = requestAnimationFrame(step);
            else setPlaying(false);
        };
        frame = requestAnimationFrame(step);
        return () => cancelAnimationFrame(frame);
    }, [playing, min, max]);
    if (max - min < 86_400_000) return null;
    return (
        <div className="flex h-11 items-center gap-3 border-t border-line px-6">
            <Action onClick={() => setPlaying((current) => !current)} disabled={reducedMotion} title={reducedMotion ? "Playback is off with reduced motion; drag the slider instead" : "Replay how your network grew"} aria-label={playing ? "Pause timeline" : "Play timeline"} className="flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-raised disabled:opacity-40">{playing ? <Pause size={13} /> : <Play size={13} />}</Action>
            <span className="font-mono text-[10px] text-ink-3">{new Date(min).getFullYear()}</span>
            <input type="range" min={min} max={max} step={86_400_000} value={value} onChange={(event) => { setPlaying(false); const next = Number(event.target.value); onChange(next >= max - 86_400_000 ? null : next); }} aria-label="Show the graph as of this date" aria-valuetext={new Date(value).toLocaleDateString()} className="graph-range flex-1" />
            <span className="w-[86px] text-right font-mono text-[10px] text-ink-2">{until === null ? "now" : new Date(value).toLocaleDateString()}</span>
        </div>
    );
}

function EmptyGraph({ onAsk, onImported }: { onAsk: (label: string, prompt: string) => Promise<void>; onImported: (message: string) => void }) {
    return (
        <div className="flex h-full items-center justify-center">
            <div className="max-w-md text-center">
                <div className="relative mx-auto mb-6 size-28">
                    {[1, 0.66, 0.33].map((scale) => <div key={scale} className="absolute inset-0 m-auto rounded-full border border-line" style={{ width: `${scale * 100}%`, height: `${scale * 100}%` }} />)}
                    <div className="absolute inset-0 m-auto size-3 rounded-full bg-ink" />
                </div>
                <h2 className="text-[17px] font-medium tracking-[-0.02em]">Map who can get you to which investor</h2>
                <p className="mt-2 text-[12px] leading-6 text-ink-2">Import your LinkedIn or address-book contacts from a local CSV file, then let the agent research investors that fit — every fact keeps its source.</p>
                <div className="mt-5 flex justify-center gap-2">
                    <ImportButton onDone={onImported} />
                    <Action onClick={() => void onAsk("Build target list", "/targets")} className="flex h-8 items-center gap-2 rounded-[7px] border border-signal/30 bg-signal/10 px-3 text-[11px] text-signal hover:bg-signal/15">Run /targets</Action>
                </div>
                <p className="mt-4 text-[10px] text-ink-3">LinkedIn: Settings → Data privacy → Get a copy of your data → Connections.</p>
            </div>
        </div>
    );
}
