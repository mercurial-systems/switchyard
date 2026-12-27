import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { usdRange, type GraphNode } from "@investors";
import { COLORS, KIND_LABEL, type GraphView } from "./view";

/**
 * Keyboard/screen-reader alternative to the canvas: every node that passes the filters, best fit
 * first. ↑/↓/Home/End move, Enter opens the dossier. Virtualised for 10k rows.
 */
export function ListView({ view, nodes, selectedId, onSelect }: { view: GraphView; nodes: GraphNode[]; selectedId: string | null; onSelect: (id: string) => void }) {
    const rows = useMemo(() => nodes.toSorted((a, b) => (view.fit.get(b.id)?.score ?? -1) - (view.fit.get(a.id)?.score ?? -1) || (view.distance.get(a.id) ?? 99) - (view.distance.get(b.id) ?? 99) || a.name.localeCompare(b.name)), [nodes, view]);
    const [active, setActive] = useState(() => Math.max(0, rows.findIndex((row) => row.id === selectedId)));
    const scroller = useRef<HTMLDivElement>(null);
    const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 40, overscan: 12 });

    useEffect(() => {
        if (active >= rows.length) setActive(Math.max(0, rows.length - 1));
    }, [rows.length, active]);

    const move = (index: number) => {
        const next = Math.max(0, Math.min(rows.length - 1, index));
        setActive(next);
        virtual.scrollToIndex(next);
    };
    const keydown = (event: React.KeyboardEvent) => {
        const page = 10;
        const actions: Record<string, () => void> = {
            ArrowDown: () => move(active + 1),
            ArrowUp: () => move(active - 1),
            PageDown: () => move(active + page),
            PageUp: () => move(active - page),
            Home: () => move(0),
            End: () => move(rows.length - 1),
            Enter: () => rows[active] && onSelect(rows[active].id),
        };
        const action = actions[event.key];
        if (!action) return;
        event.preventDefault();
        action();
    };

    if (!rows.length) return <div className="flex flex-1 items-center justify-center text-xs text-ink-3">Nothing matches these filters.</div>;
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="grid grid-cols-[minmax(0,2.2fr)_70px_56px_minmax(0,1.6fr)_96px_minmax(0,1fr)] gap-3 border-b border-line px-6 py-2 text-[9px] uppercase tracking-[0.14em] text-ink-3" aria-hidden>
                <span>Name</span><span>Type</span><span>Fit</span><span>Warm path</span><span>Check</span><span>Focus</span>
            </div>
            <div
                ref={scroller}
                role="listbox"
                tabIndex={0}
                aria-label={`${rows.length} graph entries. Arrow keys to move, Enter to open.`}
                aria-activedescendant={rows[active] ? `row-${rows[active].id}` : undefined}
                onKeyDown={keydown}
                className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-signal/40"
            >
                <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
                    {virtual.getVirtualItems().map((item) => {
                        const node = rows[item.index]!;
                        const fit = view.fit.get(node.id)?.score;
                        const hops = view.distance.get(node.id);
                        const f = node.facts;
                        return (
                            <div
                                key={node.id}
                                id={`row-${node.id}`}
                                role="option"
                                aria-selected={node.id === selectedId}
                                onClick={() => { setActive(item.index); onSelect(node.id); }}
                                className={`absolute inset-x-0 grid cursor-pointer grid-cols-[minmax(0,2.2fr)_70px_56px_minmax(0,1.6fr)_96px_minmax(0,1fr)] items-center gap-3 border-b border-line px-6 text-[11px] ${item.index === active ? "bg-raised" : "hover:bg-card"} ${node.id === selectedId ? "text-ink" : "text-ink"}`}
                                style={{ top: item.start, height: item.size }}
                            >
                                <span className="flex min-w-0 items-center gap-2"><span className="size-1.5 shrink-0 rounded-full" style={{ background: COLORS[node.kind] }} /><span className="truncate">{node.name}</span>{f.title || f.company ? <span className="truncate text-[10px] text-ink-3">{[f.title?.value, f.company?.value].filter(Boolean).join(" · ")}</span> : null}</span>
                                <span className="text-[10px] text-ink-3">{KIND_LABEL[node.kind]}</span>
                                <span className="font-mono text-[10px]">{fit ?? "—"}</span>
                                <span className="truncate text-[10px] text-ink-2">{hops === undefined ? "none yet" : hops === 1 ? "you know them" : `${hops}° away`}</span>
                                <span className="font-mono text-[10px] text-ink-2">{f.checkMinUsd || f.checkMaxUsd ? usdRange(f.checkMinUsd?.value ?? null, f.checkMaxUsd?.value ?? null) : f.deadline ? f.deadline.value : "—"}</span>
                                <span className="truncate text-[10px] text-ink-3">{[...(f.stages?.value ?? []), ...(f.sectors?.value ?? [])].slice(0, 4).join(", ") || f.location?.value || ""}</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
