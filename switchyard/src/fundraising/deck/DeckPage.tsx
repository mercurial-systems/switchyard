import {Action} from "@fund/controls";
import { Direction } from "./Direction";
// Deck builder, after Presenton's presentation editor (slide rail, canvas, layout picker, notes —
// servers/nextjs/app/(presentation-generator)/presentation, Apache-2.0), on Switchyard’s version store.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Columns2,
    List,
    Palette,
    X,
    ArrowLeft,
    Bookmark,
    Download,
    FolderOpen,
    ImagePlus,
    Link2,
    MonitorPlay,
    Plus,
    Redo2,
    Sparkles,
    Trash2,
    Undo2,
    Wand2,
} from "lucide-react";
import { FileDiff, type FileDiffLine } from "@fund/components/agents/file-diff";
import {
    SortableList,
    SortableListGroup,
    SortableListHandle,
    SortableListItem,
    SortableListItemContent,
} from "@fund/components/motion/sortable-list";
import { diffDecks, slideTitle, type Critique, type DeckChange, type DeckState, type Slide } from "@shared/deck";
import type { DomainSnapshot } from "@shared/domain";
import { contentLines, getContentPath, layoutSlots, sampleContent, setContentPath, type SlotSpec } from "@shared/presenton/slots";
import type { PresentonLayout, PresentonTemplate } from "@shared/presenton/templates";
import { runwayStore } from "../state/runwayStore";
import { Dashboard } from "./Dashboard";
import { deckStore, useDeck } from "./deckStore";
import { Presenter } from "./Presenter";
import { PresentonSlide, layoutOf, useTemplate } from "./presenton";
import { ShareDialog } from "./ShareDialog";

type Tab = "slide" | "critique" | "history" | "exports";

/** Sends work to the active agent session (starting one if needed) and shows the console dock. */
export async function askAgent(text: string, openConsole: () => void): Promise<boolean> {
    const { active, bootstrap } = runwayStore.get();
    const upgrade =
        active &&
        !active.summary.modelId.startsWith("acp/") &&
        bootstrap?.models.some((m) => m.agentId === active.summary.agentId && m.modelId.startsWith("acp/"));
    if (!active || upgrade) {
        const ready = bootstrap?.agents.filter((a) => a.state === "ready") ?? [];
        const agent = ready.find((a) => a.id === (active?.summary.agentId ?? bootstrap?.defaultAgentId)) ?? ready[0];
        if (!agent) {
            runwayStore.reportError(new Error("Connect an agent in Settings, then try again. Your deck is saved locally."));
            return false;
        }
        if (runwayStore.get().loadingSession) return false;
        await runwayStore.createSession(agent.id);
        if (!runwayStore.get().active || runwayStore.get().error) return false;
    }
    openConsole();
    await runwayStore.send(text, bootstrap?.preferences.defaultAutonomy ?? "ask-external");
    return !runwayStore.get().error;
}

export const DeckPage = memo(function DeckPage({
    compact,
    domain,
    openConsole,
}: {
    compact?: boolean;
    domain: DomainSnapshot;
    openConsole: () => void;
}) {
    const { deckId, state } = useDeck();
    if (!deckId) return <Dashboard openConsole={openConsole} />;
    if (!state)
        return (
            <div className="flex flex-1 items-center justify-center">
                <div className="skeleton h-40 w-2/3 rounded-xl" />
            </div>
        );
    return <Builder compact={compact} state={state} domain={domain} openConsole={openConsole} />;
});

function Builder({
    compact,
    state,
    domain,
    openConsole,
}: {
    compact?: boolean;
    state: DeckState;
    domain: DomainSnapshot;
    openConsole: () => void;
}) {
    const { lastActor } = useDeck();
    const template = useTemplate(state.deck.templateId);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>("slide");
    const [presenting, setPresenting] = useState(false);
    const [sharing, setSharing] = useState(false);
    const closeShare = useCallback(() => setSharing(false), []);
    const { deck } = state;
    const selected = deck.slides.find((slide) => slide.id === selectedId) ?? deck.slides[0] ?? null;
    const index = selected ? deck.slides.indexOf(selected) : -1;

    const [panel, setPanel] = useState(false);
    const [outline, setOutline] = useState(false);
    const lastCount = useRef(deck.slides.length);
    useEffect(() => {
        if (lastCount.current !== deck.slides.length && selected && lastActor === "founder") {
            document.getElementById("card-" + selected.id)?.scrollIntoView({ block: "center" });
        }
        lastCount.current = deck.slides.length;
    }, [deck.slides.length, selected, lastActor]);
    const jump = (id: string) => {
        setSelectedId(id);
        requestAnimationFrame(() => document.getElementById("card-" + id)?.scrollIntoView({ block: "center" }));
    };
    const [focus, setFocus] = useState(false);
    useEffect(() => {
        setFocus(!!compact);
        setPanel(false);
    }, [compact]);
    const duplicate = async () => {
        if (!selected) return;
        const { layoutId, content, sources, speakerNotes } = selected;
        const next = await deckStore.act({
            op: "create",
            position: index + 1,
            slide: { layoutId, content, sources, speakerNotes },
            summary: "Duplicate slide " + (index + 1),
        });
        const added = next?.deck.slides[index + 1];
        if (added) jump(added.id);
    };
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (
                presenting ||
                sharing ||
                document.querySelector('[role="dialog"]') ||
                (e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")
            )
                return;
            if (e.metaKey || e.ctrlKey) {
                if (e.key.toLowerCase() === "z") {
                    e.preventDefault();
                    void deckStore.act({ op: e.shiftKey ? "redo" : "undo" });
                }
                if (e.key.toLowerCase() === "d") {
                    e.preventDefault();
                    void duplicate();
                }
                return;
            }
            if (e.key === "Escape") setFocus(false);
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                const next = deck.slides[index + (e.key === "ArrowLeft" ? -1 : 1)];
                if (next) {
                    e.preventDefault();
                    jump(next.id);
                }
            }
        };
        window.addEventListener("keydown", key);
        return () => window.removeEventListener("keydown", key);
    });
    useEffect(() => {
        document.querySelector('[data-slide-active="true"]')?.scrollIntoView({ block: "nearest" });
    }, [selected?.id]);

    return (
        <div className="studio-builder flex min-h-0 flex-1 flex-col">
            <Toolbar state={state} onPresent={() => setPresenting(true)} onShare={() => setSharing(true)}>
                {selected && (
                    <>
                        <Action
                            role="tab"
                            aria-selected={panel && tab === "critique"}
                            className="studio-tool"
                            onClick={() => {
                                setPanel(true);
                                setTab("critique");
                            }}
                        >
                            Critique
                        </Action>
                        <Action
                            className="studio-tool"
                            onClick={() => {
                                setPanel(true);
                                setTab("slide");
                                requestAnimationFrame(() =>
                                    document.querySelector('[aria-label^="Use layout"]')?.scrollIntoView({ block: "center" }),
                                );
                            }}
                        >
                            <Palette size={15} />
                            Styles
                        </Action>
                        <Action
                            className="studio-tool border border-line-strong"
                            onClick={() => {
                                setPanel(true);
                                setTab("slide");
                                requestAnimationFrame(() =>
                                    document.querySelector<HTMLTextAreaElement>('[aria-label="Agent instructions"]')?.focus(),
                                );
                            }}
                        >
                            <Sparkles size={15} />
                            Agent
                        </Action>
                    </>
                )}
            </Toolbar>
            {!template ? (
                <div className="flex flex-1 items-center justify-center">
                    <div className="skeleton h-40 w-2/3 rounded-xl" />
                </div>
            ) : deck.slides.length === 0 ? (
                <EmptyDeck state={state} template={template} openConsole={openConsole} />
            ) : (
                <div className="flex min-h-0 flex-1">
                    {!focus && !compact && (
                        <Rail
                            outline={outline}
                            setOutline={setOutline}
                            state={state}
                            template={template}
                            selectedId={selected?.id ?? null}
                            onSelect={jump}
                            agentEdited={lastActor?.startsWith("agent:") ?? false}
                        />
                    )}
                    <section
                        className="min-w-0 flex-1 overflow-auto px-8 pb-16"
                        aria-label="Slide canvas"
                        onScrollEnd={(e) => {
                            if (document.activeElement?.closest("[contenteditable],textarea,input")) return;
                            const box = e.currentTarget,
                                center = box.getBoundingClientRect().top + box.clientHeight / 2;
                            const hit = Array.from(box.querySelectorAll<HTMLElement>("[data-card]")).find((el) => {
                                const rect = el.getBoundingClientRect();
                                return center >= rect.top && center <= rect.bottom;
                            });
                            if (hit?.dataset.card) setSelectedId(hit.dataset.card);
                        }}
                    >
                        <div className="sticky top-0 z-20 mx-auto flex max-w-[1150px] items-center gap-4 bg-canvas py-3 text-xs text-ink-2">
                            {(compact || focus) && (
                                <select
                                    aria-label="Current slide"
                                    className="max-w-40 rounded-md bg-panel p-2"
                                    value={selected?.id}
                                    onChange={(e) => jump(e.target.value)}
                                >
                                    {deck.slides.map((item, i) => (
                                        <option key={item.id} value={item.id}>
                                            {i + 1} · {slideTitle(item)}
                                        </option>
                                    ))}
                                </select>
                            )}
                            <span className="mr-auto font-mono text-ink-3">
                                {index + 1} / {deck.slides.length}
                            </span>
                            <Action className="hover:text-signal" onClick={() => void duplicate()}>
                                Duplicate ⌘D
                            </Action>
                            <Action
                                onClick={() => {
                                    setPanel(true);
                                    setTab("history");
                                }}
                            >
                                History
                            </Action>
                            {!compact && (
                                <Action
                                    className="hover:text-signal"
                                    onClick={() => {
                                        setFocus(!focus);
                                        setPanel(false);
                                    }}
                                >
                                    {focus ? "Show panels" : "Focus"}
                                </Action>
                            )}
                        </div>
                        {deck.slides.map((item, i) => (
                            <article
                                id={"card-" + item.id}
                                data-card={item.id}
                                key={item.id}
                                onPointerDown={() => setSelectedId(item.id)}
                                className="studio-card group relative mx-auto my-14 max-w-[1150px] rounded-xl"
                                aria-current={item.id === selected?.id}
                            >
                                <div className="absolute -top-10 left-1 flex items-center rounded-xl border border-line-strong bg-panel text-xs opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 group-aria-current:opacity-100">
                                    <Action
                                        className="studio-tool"
                                        onClick={() => {
                                            setSelectedId(item.id);
                                            setPanel(true);
                                            setTab("slide");
                                        }}
                                    >
                                        <Columns2 size={14} />
                                        Slide {i + 1}
                                    </Action>
                                    <Action
                                        aria-label={"Ask about slide " + (i + 1)}
                                        className="studio-tool"
                                        onClick={() => {
                                            setSelectedId(item.id);
                                            setPanel(true);
                                            setTab("slide");
                                            requestAnimationFrame(() =>
                                                document
                                                    .querySelector<HTMLTextAreaElement>('[aria-label="Agent instructions"]')
                                                    ?.focus(),
                                            );
                                        }}
                                    >
                                        <Sparkles size={14} />
                                    </Action>
                                </div>
                                <div className="overflow-hidden rounded-xl [content-visibility:auto] aspect-video">
                                    <EditableSlide slide={item} index={i} template={template} />
                                </div>
                            </article>
                        ))}
                    </section>
                    {panel && (
                        <aside className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel">
                            <div className="flex border-b border-line px-2" role="tablist">
                                {(["slide", "critique", "history", "exports"] as const).map((key) => (
                                    <Action
                                        key={key}
                                        role={key === "critique" ? "button" : "tab"}
                                        aria-selected={tab === key}
                                        className={`px-2 py-3 text-[11px] capitalize ${tab === key ? "text-ink shadow-[inset_0_-2px_0_var(--signal)]" : "text-ink-3 hover:text-ink-2"}`}
                                        onClick={() => setTab(key)}
                                    >
                                        {key}
                                    </Action>
                                ))}
                                <Action aria-label="Close inspector" className="ml-auto px-2" onClick={() => setPanel(false)}>
                                    <X size={14} />
                                </Action>
                            </div>
                            <div className="min-h-0 flex-1 overflow-y-auto p-4">
                                {tab === "slide" && selected ? (
                                    <SlideInspector
                                        state={state}
                                        slide={selected}
                                        index={index}
                                        template={template}
                                        openConsole={openConsole}
                                    />
                                ) : null}
                                {tab === "critique" ? (
                                    <CritiquePanel
                                        state={state}
                                        onSelect={(id) => {
                                            jump(id);
                                            setTab("slide");
                                        }}
                                        openConsole={openConsole}
                                    />
                                ) : null}
                                {tab === "history" ? <History state={state} /> : null}
                                {tab === "exports" ? <Exports /> : null}
                            </div>
                        </aside>
                    )}
                </div>
            )}
            {sharing ? <ShareDialog state={state} approvals={domain.approvals} onClose={closeShare} /> : null}
            {presenting && template && deck.slides.length ? (
                <Presenter deck={deck} template={template} start={Math.max(0, index)} onClose={() => setPresenting(false)} />
            ) : null}
        </div>
    );
}

function Toolbar({
    children,
    state,
    onPresent,
    onShare,
}: {
    children: React.ReactNode;
    state: DeckState;
    onPresent: () => void;
    onShare: () => void;
}) {
    const { exporting } = useDeck();
    const [naming, setNaming] = useState(false);
    const headVersion = state.versions.find((version) => version.version === state.head);
    return (
        <header className="studio-bar flex min-h-[50px] shrink-0 flex-wrap items-center gap-1 py-2 border-b border-line bg-panel pl-3 pr-3">
            <IconButton label="All decks" onClick={() => void deckStore.open(null)}>
                <ArrowLeft size={14} />
            </IconButton>
            <div className="mr-1 min-w-0">
                <input
                    aria-label="Deck title"
                    key={state.deck.title}
                    defaultValue={state.deck.title}
                    className="w-[150px] truncate bg-transparent text-[13px] font-medium tracking-[-0.02em] outline-none focus:text-signal"
                    onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    onBlur={(event) => {
                        const title = event.target.value.trim();
                        if (title && title !== state.deck.title)
                            void deckStore.act({ op: "rename", title, summary: `Rename to “${title}”` });
                    }}
                />
                <div className="font-mono text-[9px] text-ink-3">
                    v{state.head}
                    {headVersion?.name ? ` · ${headVersion.name}` : ""} · {state.deck.slides.length} slides · {state.deck.templateId}
                </div>
            </div>
            <IconButton label="Undo" disabled={!state.canUndo} onClick={() => void deckStore.act({ op: "undo" })}>
                <Undo2 size={14} />
            </IconButton>
            <IconButton label="Redo" disabled={!state.canRedo} onClick={() => void deckStore.act({ op: "redo" })}>
                <Redo2 size={14} />
            </IconButton>
            {naming ? (
                <form
                    className="flex items-center gap-1"
                    onSubmit={(event) => {
                        event.preventDefault();
                        const name = new FormData(event.currentTarget).get("name");
                        if (typeof name === "string" && name.trim()) void deckStore.act({ op: "snapshot", name: name.trim() });
                        setNaming(false);
                    }}
                >
                    <input
                        name="name"
                        autoFocus
                        placeholder="Sent to Sequoia v3"
                        aria-label="Version name"
                        className="h-8 w-44 rounded-md border border-line-strong bg-card px-2 text-[11px] outline-none focus:border-signal/50"
                        onBlur={() => setNaming(false)}
                    />
                </form>
            ) : (
                <ToolButton onClick={() => setNaming(true)}>
                    <Bookmark size={13} />
                    Name version
                </ToolButton>
            )}
            <div className="flex-1" />
            <PicturesToAdd state={state} />
            <ToolButton disabled={!state.deck.slides.length || exporting !== null} onClick={() => void deckStore.exportDeck("pdf")}>
                <Download size={13} />
                {exporting === "pdf" ? "Exporting…" : "PDF"}
            </ToolButton>
            <ToolButton disabled={!state.deck.slides.length || exporting !== null} onClick={() => void deckStore.exportDeck("pptx")}>
                <Download size={13} />
                {exporting === "pptx" ? "Exporting…" : "PPTX"}
            </ToolButton>
            <ToolButton disabled={!state.deck.slides.length} onClick={onShare}>
                <Link2 size={13} />
                Share
            </ToolButton>
            {children}
            <Action
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-signal px-4 text-[13px] font-semibold text-black disabled:opacity-40"
                disabled={!state.deck.slides.length}
                onClick={onPresent}
            >
                <MonitorPlay size={13} />
                Present
            </Action>
        </header>
    );
}

/** Picture slots still showing the template placeholder; no stock or AI images, so the founder uploads them. */
function PicturesToAdd({ state }: { state: DeckState }) {
    const template = useTemplate(state.deck.templateId);
    const count = useMemo(
        () =>
            template
                ? state.deck.slides.reduce((total, slide) => {
                      const layout = layoutOf(template, slide.layoutId);
                      if (!layout) return total;
                      return (
                          total +
                          layoutSlots(layout)
                              .flatMap((component) => imageSlots(component.slots, component.key))
                              .filter((path) => !String(getContentPath(slide.content, path) ?? "").startsWith("runway-asset:")).length
                      );
                  }, 0)
                : 0,
        [template, state.deck.slides],
    );
    if (!count) return null;
    return (
        <span
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-gold/30 px-2.5 text-[10px] text-gold"
            title="These use the template artwork. Click a picture on a slide to upload yours."
        >
            <ImagePlus size={12} />
            {count} template {count === 1 ? "image" : "images"}
        </span>
    );
}

function EmptyDeck({ state, template, openConsole }: { state: DeckState; template: PresentonTemplate; openConsole: () => void }) {
    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-8">
            <div className="mx-auto max-w-5xl">
                <h2 className="text-[18px] font-medium tracking-[-0.03em]">Start “{state.deck.title}”</h2>
                <p className="mt-1 text-[12px] text-ink-2">
                    Ask your agent to draft it from the Company page, or pick a {template.name} layout to start by hand.
                </p>
                <Action
                    className="mt-4 flex h-9 items-center gap-2 rounded-md bg-signal px-4 text-[12px] font-medium text-primary-foreground"
                    onClick={() =>
                        void askAgent(
                            `/deck Draft “${state.deck.title}”\n\n<runway-context>Use existing deck ${state.deckId}, template ${state.deck.templateId}.</runway-context>`,
                            openConsole,
                        )
                    }
                >
                    <Sparkles size={14} />
                    Draft with /deck
                </Action>
                <LayoutPicker
                    template={template}
                    onPick={(layout) =>
                        void deckStore.act({
                            op: "create",
                            slide: { layoutId: layout.id, content: sampleContent(layout), speakerNotes: "", sources: [] },
                            summary: `Add ${layout.id}`,
                        })
                    }
                />
            </div>
        </div>
    );
}

function LayoutPicker({
    template,
    current,
    onPick,
}: {
    template: PresentonTemplate;
    current?: string;
    onPick: (layout: PresentonLayout) => void;
}) {
    return (
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
            {template.layouts.map((layout) => (
                <Action
                    key={layout.id}
                    title={layout.description}
                    aria-label={`Layout ${layout.id}`}
                    onClick={() => onPick(layout)}
                    className={`overflow-hidden rounded-md border text-left ${layout.id === current ? "border-signal/60" : "border-line hover:border-line-strong"}`}
                >
                    <div className="pointer-events-none">
                        <PresentonSlide template={template} layout={layout} />
                    </div>
                    <div className="truncate px-1.5 py-1 font-mono text-[8px] text-ink-3">{layout.id}</div>
                </Action>
            ))}
        </div>
    );
}

function Rail({
    outline,
    setOutline,
    state,
    template,
    selectedId,
    onSelect,
    agentEdited,
}: {
    outline: boolean;
    setOutline: (v: boolean) => void;
    state: DeckState;
    template: PresentonTemplate;
    selectedId: string | null;
    onSelect: (id: string) => void;
    agentEdited: boolean;
}) {
    const [order, setOrder] = useState<Slide[] | null>(null);
    const [adding, setAdding] = useState(false);
    const slides = order ?? state.deck.slides;
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => {
        setOrder(null);
    }, [state.head]);
    // SortableList reports every intermediate position while dragging; commit one version once it settles.
    const reorder = (next: Slide[]) => {
        setOrder(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            if (next.some((slide, i) => slide.id !== state.deck.slides[i]?.id))
                void deckStore.act({ op: "reorder", slideIds: next.map((slide) => slide.id), summary: "Reorder slides" });
        }, 450);
    };
    useEffect(() => () => clearTimeout(timer.current), []);
    const changed = useChangedSlides(state);
    return (
        <nav className="m-2 flex w-[164px] shrink-0 flex-col rounded-2xl border border-line-strong bg-panel" aria-label="Slides">
            <div className="mx-2 mt-2 flex items-center gap-1">
                <Action
                    aria-label="Filmstrip"
                    aria-pressed={!outline}
                    className="rounded-full p-2 aria-pressed:bg-raised"
                    onClick={() => setOutline(false)}
                >
                    <Columns2 size={14} />
                </Action>
                <Action
                    aria-label="Outline"
                    aria-pressed={outline}
                    className="rounded-full p-2 aria-pressed:bg-raised"
                    onClick={() => setOutline(true)}
                >
                    <List size={14} />
                </Action>
                <Action
                    aria-label="Add slide"
                    className="ml-auto flex h-8 items-center gap-1 rounded-full border border-line-strong px-3 text-xs"
                    onClick={() => setAdding(true)}
                >
                    <Plus size={14} />
                    New
                </Action>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
                <SortableList
                    items={slides}
                    onItemsChange={reorder}
                    getItemLabel={(slide) => slideTitle(slide)}
                    label="Slides"
                    showUndo={false}
                >
                    {(items) => (
                        <SortableListGroup className="space-y-2">
                            {items.map((slide, i) => (
                                <SortableListItem
                                    key={slide.id}
                                    id={slide.id}
                                    className="list-none !rounded-xl !border-transparent !bg-transparent !p-0"
                                >
                                    <SortableListItemContent
                                        className={`group relative flex gap-1 rounded-[8px] border p-1 ${slide.id === selectedId ? "border-signal ring-2 ring-signal" : "border-transparent hover:border-line-strong"}`}
                                    >
                                        <div className="flex w-3 flex-col items-center gap-1 pt-0.5">
                                            <span className="font-mono text-[9px] text-ink-3">{i + 1}</span>
                                            <SortableListHandle className="text-ink-3 opacity-0 group-hover:opacity-100" />
                                        </div>
                                        <Action
                                            data-slide-active={selectedId === slide.id}
                                            className="min-w-0 flex-1 text-left"
                                            onClick={() => onSelect(slide.id)}
                                            aria-label={`Slide ${i + 1}: ${slideTitle(slide)}`}
                                        >
                                            {!outline && (
                                                <div className="pointer-events-none overflow-hidden rounded-[3px]">
                                                    <PresentonSlide
                                                        template={template}
                                                        layout={layoutOf(template, slide.layoutId)}
                                                        content={slide.content}
                                                    />
                                                </div>
                                            )}
                                            {outline && <div className="py-2 text-[11px] text-ink-2">{slideTitle(slide)}</div>}
                                        </Action>
                                        {changed.has(slide.id) ? (
                                            <span
                                                className={`absolute right-2 top-2 ${agentEdited ? "signal-dot" : "size-1.5 rounded-full bg-ink-2"}`}
                                                title="Changed in the latest version"
                                            />
                                        ) : null}
                                    </SortableListItemContent>
                                </SortableListItem>
                            ))}
                        </SortableListGroup>
                    )}
                </SortableList>
            </div>
            {adding ? (
                <div
                    className="fixed inset-0 z-[150] overflow-y-auto bg-black/80 px-6 py-8"
                    onMouseDown={(event) => event.target === event.currentTarget && setAdding(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Choose a layout"
                        className="mx-auto max-w-5xl rounded-[14px] border border-line-strong bg-card p-5"
                    >
                        <div className="text-[14px] font-medium">Add a {template.name} slide</div>
                        <LayoutPicker
                            template={template}
                            onPick={(layout) => {
                                setAdding(false);
                                void deckStore
                                    .act({
                                        op: "create",
                                        slide: { layoutId: layout.id, content: sampleContent(layout), speakerNotes: "", sources: [] },
                                        position: selectedId
                                            ? state.deck.slides.findIndex((slide) => slide.id === selectedId) + 1
                                            : undefined,
                                        summary: `Add ${layout.id}`,
                                    })
                                    .then((next) => {
                                        const added = next?.deck.slides.find((s) => !state.deck.slides.some((old) => old.id === s.id));
                                        if (added) onSelect(added.id);
                                    });
                            }}
                        />
                    </div>
                </div>
            ) : null}
        </nav>
    );
}

/** Slides the head version changed relative to its parent. */
function useChangedSlides(state: DeckState): Set<string> {
    const [changed, setChanged] = useState<Set<string>>(new Set());
    useEffect(() => {
        const head = state.versions.find((version) => version.version === state.head);
        if (!head?.parent) {
            setChanged(new Set());
            return;
        }
        let live = true;
        void window.runway.deckVersion(state.deckId, head.parent).then((parent) => {
            if (live)
                setChanged(new Set(diffDecks(parent, state.deck).flatMap((change) => ("slideId" in change ? [change.slideId] : []))));
        });
        return () => {
            live = false;
        };
    }, [state.deckId, state.head, state.versions, state.deck]);
    return changed;
}

/**
 * The slide through Presenton's renderer, edited in place: a click hit-tests the rendered slot
 * elements (data-rw-slot) and opens an editor over the clicked text, or a file picker for a picture.
 */
function EditableSlide({ slide, index, template }: { slide: Slide; index: number; template: PresentonTemplate }) {
    const box = useRef<HTMLDivElement>(null);
    const file = useRef<HTMLInputElement>(null);
    const [editing, setEditing] = useState<{
        path: string;
        value: string;
        rect: { left: number; top: number; width: number; height: number };
        font: string;
    } | null>(null);
    const [imagePath, setImagePath] = useState<string | null>(null);
    const layout = layoutOf(template, slide.layoutId);

    const click = (event: React.MouseEvent) => {
        const root = box.current;
        if (!root || editing) return;
        const hits = [...root.querySelectorAll<HTMLElement>("[data-rw-slot]")].filter((node) => {
            const rect = node.getBoundingClientRect();
            return (
                event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
            );
        });
        const text = hits.filter((node) => node.tagName === "DIV" && node.innerText.trim()).sort((a, b) => area(a) - area(b))[0];
        const path = (text ?? hits[0])?.dataset.rwSlot;
        if (!path) return;
        if (text) {
            const rect = text.getBoundingClientRect();
            const outer = root.getBoundingClientRect();
            const value = getContentPath(slide.content, path);
            const span = text.querySelector("span span") ?? text;
            const style = getComputedStyle(span);
            setEditing({
                path,
                value: typeof value === "string" ? value : text.innerText,
                rect: { left: rect.left - outer.left, top: rect.top - outer.top, width: rect.width, height: rect.height },
                font: `${style.fontWeight} ${Math.max(11, parseFloat(style.fontSize) * (rect.width / Math.max(1, text.offsetWidth)))}px ${style.fontFamily}`,
            });
        } else {
            setImagePath(path);
            file.current?.click();
        }
    };
    const commit = (value: string) => {
        const path = editing?.path;
        setEditing(null);
        if (!path || value === getContentPath(slide.content, path)) return;
        void deckStore.act({
            op: "update",
            slideId: slide.id,
            patch: { content: setContentPath(slide.content, path, value) },
            summary: `Edit ${path.split(".").pop()} on slide ${index + 1}`,
        });
    };

    return (
        <div
            ref={box}
            className="relative cursor-text rounded-[6px] shadow-[0_0_0_1px_var(--line-1),0_24px_80px_rgb(0_0_0/0.6)]"
            onClick={click}
        >
            <PresentonSlide template={template} layout={layout} content={slide.content} className="rounded-[6px]" />
            {editing ? (
                <textarea
                    autoFocus
                    aria-label="Edit text"
                    defaultValue={editing.value}
                    style={{
                        left: editing.rect.left - 4,
                        top: editing.rect.top - 4,
                        width: editing.rect.width + 8,
                        minHeight: editing.rect.height + 8,
                        font: editing.font,
                    }}
                    className="absolute z-10 resize-none rounded-[4px] border-2 border-signal bg-white/95 p-1 text-neutral-900 shadow-xl outline-none"
                    onKeyDown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            commit(event.currentTarget.value);
                        }
                        if (event.key === "Escape") setEditing(null);
                    }}
                    onBlur={(event) => commit(event.target.value)}
                />
            ) : null}
            <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (event) => {
                    const picked = event.target.files?.[0];
                    event.target.value = "";
                    if (!picked || !imagePath) return;
                    const url = await deckStore.upload(picked);
                    if (url)
                        void deckStore.act({
                            op: "update",
                            slideId: slide.id,
                            patch: { content: setContentPath(slide.content, imagePath, url) },
                            summary: `Upload image on slide ${index + 1}`,
                        });
                }}
            />
        </div>
    );
}
const area = (node: HTMLElement) => {
    const rect = node.getBoundingClientRect();
    return rect.width * rect.height;
};

function SlideInspector({
    state,
    slide,
    index,
    template,
    openConsole,
}: {
    state: DeckState;
    slide: Slide;
    index: number;
    template: PresentonTemplate;
    openConsole: () => void;
}) {
    const review = state.critique?.slides.find((item) => item.slideId === slide.id);
    const layout = layoutOf(template, slide.layoutId);
    const images = useMemo(
        () => (layout ? layoutSlots(layout).flatMap((component) => imageSlots(component.slots, component.key)) : []),
        [layout],
    );
    const switchLayout = (next: PresentonLayout) => {
        if (next.id === slide.layoutId) return;
        // Carry the slide's copy into the new layout's text slots, in order; the rest keeps the layout's sample copy to edit.
        const values = contentLines(slide.content);
        const assets = values.filter((line) => line.startsWith("runway-asset:"));
        const lines = values.filter((line) => !line.startsWith("runway-asset:"));
        const slots = layoutSlots(next);
        let content = sampleContent(next);
        for (const path of slots.flatMap((component) => imageSlots(component.slots, component.key))) {
            const asset = assets.shift();
            if (!asset) break;
            content = setContentPath(content, path, asset);
        }
        for (const path of textPaths(slots)) {
            const line = lines.shift();
            if (line === undefined) break;
            content = setContentPath(content, path, line);
        }
        if (
            (lines.length || assets.length) &&
            !window.confirm("Some content won’t fit this layout. You can restore the original from History. Switch layouts?")
        )
            return;
        void deckStore.act({
            op: "update",
            slideId: slide.id,
            patch: { layoutId: next.id, content },
            summary: `Slide ${index + 1} layout → ${next.id}`,
        });
    };
    return (
        <div className="space-y-5 text-[11px]">
            <Direction key={slide.id} state={state} slide={slide} openConsole={openConsole} />
            <Field label={`Layout · ${slide.layoutId}`}>
                <div className="max-h-[260px] overflow-y-auto pr-1">
                    <LayoutPickerCompact template={template} current={slide.layoutId} onPick={switchLayout} />
                </div>
            </Field>
            {images.length ? (
                <Field label="Pictures">
                    <ul className="space-y-1">
                        {images.map((path) => (
                            <li key={path} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                                <ImagePlus size={12} className="text-ink-2" />
                                <span className="min-w-0 flex-1 truncate font-mono text-[9px]">{path}</span>
                                <span className="text-[9px] text-ink-3">
                                    {String(getContentPath(slide.content, path) ?? "").startsWith("runway-asset:")
                                        ? "yours"
                                        : "template"}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <p className="mt-1 text-[10px] text-ink-3">
                        Click a picture on the slide to upload your own (PNG, JPEG, WebP). Images are stored locally until you share
                        the deck.
                    </p>
                </Field>
            ) : null}
            <Field label="Speaker notes">
                <textarea
                    key={`${slide.id}-${slide.speakerNotes}`}
                    defaultValue={slide.speakerNotes}
                    rows={6}
                    placeholder="What you say on this slide"
                    className="w-full resize-y rounded-md border border-line-strong bg-card p-2 leading-5 outline-none focus:border-signal/50"
                    onBlur={(event) =>
                        event.target.value.trim() !== slide.speakerNotes &&
                        void deckStore.act({
                            op: "update",
                            slideId: slide.id,
                            patch: { speakerNotes: event.target.value.trim() },
                            summary: `Edit notes on slide ${index + 1}`,
                        })
                    }
                />
            </Field>
            <Field label={`Sources (${slide.sources.length})`}>
                {slide.sources.length === 0 ? (
                    <p className="text-ink-3">No sources cited. Agent-written claims should cite the Company record or a dated URL.</p>
                ) : (
                    <ul className="space-y-1">
                        {slide.sources.map((source, i) => (
                            <li key={i} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                                <span
                                    className={`rounded px-1 font-mono text-[9px] ${source.kind === "external" ? "bg-sky/10 text-sky" : "bg-raised text-ink-2"}`}
                                >
                                    {source.kind}
                                </span>
                                <span className="min-w-0 flex-1 truncate" title={source.ref}>
                                    {source.ref}
                                    {source.kind === "external" ? ` · ${source.retrievedAt}` : ""}
                                </span>
                                <Action
                                    aria-label="Remove source"
                                    className="text-ink-3 hover:text-danger"
                                    onClick={() =>
                                        void deckStore.act({
                                            op: "update",
                                            slideId: slide.id,
                                            patch: { sources: slide.sources.filter((_, j) => j !== i) },
                                            summary: `Remove source on slide ${index + 1}`,
                                        })
                                    }
                                >
                                    <Trash2 size={11} />
                                </Action>
                            </li>
                        ))}
                    </ul>
                )}
            </Field>
            <Field label="Investor Lens">
                {review ? (
                    <SlideReview review={review} slide={slide} index={index} openConsole={openConsole} />
                ) : (
                    <p className="text-ink-3">
                        Not critiqued yet. Run <code className="font-mono text-signal">/critique</code>.
                    </p>
                )}
            </Field>
            <Action
                className="flex items-center gap-1.5 text-ink-3 hover:text-danger"
                onClick={() =>
                    void deckStore.act({
                        op: "delete",
                        slideId: slide.id,
                        summary: `Delete slide ${index + 1} (${slideTitle(slide)})`,
                    })
                }
            >
                <Trash2 size={12} />
                Delete slide
            </Action>
        </div>
    );
}

function LayoutPickerCompact({
    template,
    current,
    onPick,
}: {
    template: PresentonTemplate;
    current: string;
    onPick: (layout: PresentonLayout) => void;
}) {
    return (
        <div className="grid grid-cols-2 gap-1.5">
            {template.layouts.map((layout) => (
                <Action
                    key={layout.id}
                    title={`${layout.id}: ${layout.description ?? ""}`}
                    aria-label={`Use layout ${layout.id}`}
                    onClick={() => onPick(layout)}
                    className={`overflow-hidden rounded border ${layout.id === current ? "border-signal/70" : "border-line hover:border-line-strong"}`}
                >
                    <div className="pointer-events-none">
                        <PresentonSlide template={template} layout={layout} />
                    </div>
                </Action>
            ))}
        </div>
    );
}

function textPaths(components: Array<{ key: string; slots: SlotSpec[] }>): string[] {
    return components.flatMap((component) =>
        component.slots.flatMap((slot) => (slot.kind === "text" ? [`${component.key}.${slot.key}`] : [])),
    );
}
function imageSlots(slots: SlotSpec[], prefix: string): string[] {
    return slots.flatMap((slot) =>
        slot.kind === "image" && !slot.icon
            ? [`${prefix}.${slot.key}`]
            : slot.kind === "repeat"
              ? imageSlots(slot.item, `${prefix}.${slot.key}.0`)
              : [],
    );
}

function SlideReview({
    review,
    slide,
    index,
    openConsole,
}: {
    review: Critique["slides"][number];
    slide: Slide;
    index: number;
    openConsole: () => void;
}) {
    return (
        <div className="space-y-3">
            <div className="grid grid-cols-4 gap-1.5">
                {(["clarity", "evidence", "narrative", "objections"] as const).map((key) => (
                    <Score key={key} label={key} value={review.scores[key]} />
                ))}
            </div>
            {review.objections.length ? (
                <div>
                    <div className="mb-1 text-[9px] uppercase tracking-wider text-ink-3">Likely objections</div>
                    <ul className="space-y-1 text-ink">
                        {review.objections.map((item, i) => (
                            <li key={i}>“{item}”</li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {review.fixes.map((fix, i) => (
                <FixRow key={i} fix={fix} slide={slide} index={index} openConsole={openConsole} />
            ))}
        </div>
    );
}

function Score({ label, value }: { label: string; value: number }) {
    const color = value >= 4 ? "var(--signal)" : value === 3 ? "var(--gold)" : "var(--ember)";
    return (
        <div className="rounded-md border border-line bg-card px-1.5 py-2 text-center">
            <div className="numeric font-mono text-[15px]" style={{ color }}>
                {value}
            </div>
            <div className="mt-0.5 text-[8px] uppercase tracking-wider text-ink-3">{label}</div>
        </div>
    );
}

function FixRow({ fix, slide, index, openConsole }: { fix: string; slide: Slide | null; index: number; openConsole: () => void }) {
    const [sent, setSent] = useState(false);
    const target = slide ? `slide ${index + 1} "${slideTitle(slide)}" (id ${slide.id})` : "the deck";
    return (
        <div className="flex items-start gap-2 rounded-md border border-line bg-card p-2.5">
            <Wand2 size={12} className="mt-0.5 shrink-0 text-iris" />
            <p className="flex-1 leading-5 text-ink">{fix}</p>
            <Action
                className="shrink-0 rounded border border-line-strong px-2 py-1 text-[10px] text-ink-2 hover:border-signal/40 hover:text-ink disabled:opacity-50"
                disabled={sent}
                onClick={() => {
                    setSent(true);
                    void askAgent(
                        `Apply this fix: ${fix}\n\n<runway-context>In deck ${deckStore.get().deckId} ${target}. Use deck_update_slide (or deck_add_slide / deck_reorder if the fix needs it; content must fit the layout from deck_template_layouts) with a clear summary; if those tools are not loaded yet, search your tools for "update slide". Use only facts recorded in Raise or that I confirm; if the fix needs a fact you don't have, ask me instead of inventing it.</runway-context>`,
                        openConsole,
                    );
                }}
            >
                {sent ? "Sent" : "Apply fix"}
            </Action>
        </div>
    );
}

function CritiquePanel({
    state,
    onSelect,
    openConsole,
}: {
    state: DeckState;
    onSelect: (id: string) => void;
    openConsole: () => void;
}) {
    const { critique, deck } = state;
    if (!critique) {
        return (
            <div className="space-y-3 text-[11px] leading-5 text-ink-2">
                <p>
                    Investor Lens reads the deck the way a partner would: per-slide clarity, evidence, narrative flow and likely
                    objections, the five fixes that matter most, and a 60-second spoken version.
                </p>
                <Action
                    className="flex h-8 items-center gap-2 rounded-md bg-signal px-3 font-medium text-primary-foreground"
                    onClick={() => void askAgent(`/critique deck ${state.deckId}`, openConsole)}
                >
                    <Sparkles size={13} />
                    Run /critique
                </Action>
            </div>
        );
    }
    const slideOf = (id: string | null) => deck.slides.find((slide) => slide.id === id) ?? null;
    return (
        <div className="space-y-5 text-[11px]">
            <div className="flex items-center justify-between text-[10px] text-ink-3">
                <span>
                    Critique of v{critique.version}
                    {critique.version !== state.head ? <span className="text-gold"> · deck changed since</span> : null}
                </span>
                <Action
                    className="text-ink-2 hover:text-signal"
                    onClick={() => void askAgent(`/critique deck ${state.deckId}`, openConsole)}
                >
                    Re-run
                </Action>
            </div>
            <section>
                <h3 className="mb-2 text-[9px] uppercase tracking-[0.16em] text-ink-3">Top fixes</h3>
                <div className="space-y-1.5">
                    {critique.topFixes.map((item, i) => {
                        const slide = slideOf(item.slideId);
                        return (
                            <div key={i}>
                                {slide ? (
                                    <Action
                                        className="mb-0.5 text-[9px] text-ink-3 hover:text-ink-2"
                                        onClick={() => onSelect(slide.id)}
                                    >
                                        Slide {deck.slides.indexOf(slide) + 1} · {slideTitle(slide)}
                                    </Action>
                                ) : null}
                                <FixRow
                                    fix={item.fix}
                                    slide={slide}
                                    index={slide ? deck.slides.indexOf(slide) : -1}
                                    openConsole={openConsole}
                                />
                            </div>
                        );
                    })}
                </div>
            </section>
            <section>
                <h3 className="mb-2 text-[9px] uppercase tracking-[0.16em] text-ink-3">Narrative check · 60 seconds</h3>
                <p className="rounded-md border border-line bg-card p-3 leading-5 text-ink">{critique.narrative.spoken}</p>
                {critique.narrative.flagged.length ? (
                    <ul className="mt-2 space-y-1.5">
                        {critique.narrative.flagged.map((flag, i) => {
                            const slide = slideOf(flag.slideId);
                            return (
                                <li key={i}>
                                    <Action
                                        className="w-full rounded-md border border-ember/20 bg-ember/5 p-2 text-left leading-5"
                                        onClick={() => slide && onSelect(slide.id)}
                                    >
                                        <span className="text-ember">
                                            Slide {slide ? deck.slides.indexOf(slide) + 1 : "?"} doesn't advance the story.
                                        </span>{" "}
                                        <span className="text-ink-2">{flag.reason}</span>
                                    </Action>
                                </li>
                            );
                        })}
                    </ul>
                ) : null}
            </section>
            <section>
                <h3 className="mb-2 text-[9px] uppercase tracking-[0.16em] text-ink-3">Per slide</h3>
                <table className="w-full text-left">
                    <thead className="text-[8px] uppercase tracking-wider text-ink-3">
                        <tr>
                            <th className="pb-1 font-normal">Slide</th>
                            <th className="font-normal">Clr</th>
                            <th className="font-normal">Evd</th>
                            <th className="font-normal">Flow</th>
                            <th className="font-normal">Obj</th>
                        </tr>
                    </thead>
                    <tbody>
                        {deck.slides.map((slide, i) => {
                            const review = critique.slides.find((item) => item.slideId === slide.id);
                            return (
                                <tr
                                    key={slide.id}
                                    className="cursor-pointer border-t border-line hover:bg-raised"
                                    onClick={() => onSelect(slide.id)}
                                >
                                    <td className="max-w-[150px] truncate py-1.5 pr-2 text-ink">
                                        {i + 1}. {slideTitle(slide)}
                                    </td>
                                    {(["clarity", "evidence", "narrative", "objections"] as const).map((key) => (
                                        <td
                                            key={key}
                                            className="numeric font-mono"
                                            style={{
                                                color: review
                                                    ? review.scores[key] >= 4
                                                        ? "var(--signal)"
                                                        : review.scores[key] === 3
                                                          ? "var(--gold)"
                                                          : "var(--ember)"
                                                    : "var(--text-2)",
                                            }}
                                        >
                                            {review?.scores[key] ?? "–"}
                                        </td>
                                    ))}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </section>
        </div>
    );
}

function History({ state }: { state: DeckState }) {
    const [open, setOpen] = useState<number | null>(state.head || null);
    return (
        <ol className="space-y-1.5 text-[11px]">
            {state.versions.map((version) => (
                <li
                    key={version.version}
                    className={`rounded-md border ${version.version === state.head ? "border-signal/30 bg-signal/5" : "border-line"}`}
                >
                    <Action
                        className="flex w-full items-start gap-2 p-2.5 text-left"
                        onClick={() => setOpen(open === version.version ? null : version.version)}
                        aria-expanded={open === version.version}
                    >
                        <span className="numeric mt-px font-mono text-[10px] text-ink-3">v{version.version}</span>
                        <span className="min-w-0 flex-1">
                            <span className="block leading-5 text-ink">{version.summary}</span>
                            {version.name ? (
                                <span className="mt-1 inline-flex items-center gap-1 rounded bg-gold/10 px-1.5 py-0.5 text-[10px] text-gold">
                                    <Bookmark size={9} />
                                    {version.name}
                                </span>
                            ) : null}
                            <span className="mt-0.5 block font-mono text-[9px] text-ink-3">
                                {version.actor === "founder" ? "you" : "agent"} ·{" "}
                                {new Date(version.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                {version.version === state.head ? " · current" : ""}
                            </span>
                        </span>
                    </Action>
                    {open === version.version ? (
                        <VersionDiff version={version.version} parent={version.parent} isHead={version.version === state.head} />
                    ) : null}
                </li>
            ))}
            {state.versions.length === 0 ? (
                <li className="text-ink-3">No versions yet. Every edit — yours or the agent's — becomes a version here.</li>
            ) : null}
        </ol>
    );
}

function VersionDiff({ version, parent, isHead }: { version: number; parent: number; isHead: boolean }) {
    const [changes, setChanges] = useState<DeckChange[] | null>(null);
    useEffect(() => {
        let live = true;
        void (
            parent
                ? Promise.all([
                      window.runway.deckVersion(deckStore.get().deckId!, parent),
                      window.runway.deckVersion(deckStore.get().deckId!, version),
                  ])
                : Promise.all([
                      window.runway.deckVersion(deckStore.get().deckId!, version).then((after) => ({ ...after, slides: [] })),
                      window.runway.deckVersion(deckStore.get().deckId!, version),
                  ])
        ).then(([before, after]) => live && setChanges(diffDecks(before, after)));
        return () => {
            live = false;
        };
    }, [version, parent]);
    if (!changes) return <div className="skeleton mx-2.5 mb-2.5 h-10 rounded" />;
    return (
        <div className="space-y-2 px-2.5 pb-2.5">
            {changes.length === 0 ? <p className="text-ink-3">No content change.</p> : null}
            {changes.map((change, i) => (
                <ChangeView key={i} change={change} />
            ))}
            {!isHead ? (
                <Action
                    className="text-[10px] text-ink-2 hover:text-signal"
                    onClick={() => void deckStore.act({ op: "restore", version })}
                >
                    Restore this version
                </Action>
            ) : null}
        </div>
    );
}

function ChangeView({ change }: { change: DeckChange }) {
    if (change.kind === "title")
        return (
            <p className="text-ink-2">
                Title “{change.before}” → “{change.after}”
            </p>
        );
    if (change.kind === "moved")
        return (
            <p className="text-ink-2">
                Moved “{change.title}” from {change.from + 1} to {change.to + 1}
            </p>
        );
    const lines: FileDiffLine[] =
        change.kind === "changed"
            ? lineDiff(change.before, change.after)
            : change.lines.map((content, i) => ({ id: String(i), type: change.kind === "added" ? "added" : "removed", content }));
    return (
        <FileDiff
            file={`${change.kind === "changed" ? "" : `${change.kind} · `}${change.title}`}
            lines={lines}
            status="complete"
            defaultOpen
            maxHeight={260}
            language="text"
        />
    );
}

/** Minimal LCS line diff for the version timeline. */
export function lineDiff(before: string[], after: string[]): FileDiffLine[] {
    const table = Array.from({ length: before.length + 1 }, () => Array.from({ length: after.length + 1 }, () => 0));
    for (let i = before.length - 1; i >= 0; i--)
        for (let j = after.length - 1; j >= 0; j--)
            table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    const lines: FileDiffLine[] = [];
    let i = 0;
    let j = 0;
    while (i < before.length || j < after.length) {
        if (i < before.length && j < after.length && before[i] === after[j]) {
            lines.push({ id: `${i}-${j}`, type: "context", content: before[i]! });
            i++;
            j++;
        } else if (i < before.length && (j >= after.length || table[i + 1]![j]! >= table[i]![j + 1]!)) {
            lines.push({ id: `r${i}`, type: "removed", content: before[i]! });
            i++;
        } else {
            lines.push({ id: `a${j}`, type: "added", content: after[j]! });
            j++;
        }
    }
    return lines;
}

function Exports() {
    const { exports, exporting } = useDeck();
    const size = useMemo(
        () => new Intl.NumberFormat("en", { notation: "compact", style: "unit", unit: "byte", unitDisplay: "narrow" }),
        [],
    );
    return (
        <div className="space-y-3 text-[11px]">
            <p className="leading-5 text-ink-3">
                Switchyard saves exports locally in the <span className="font-mono">exports/</span> folder. Exporting a deck does not share it.
            </p>
            <div className="flex gap-2">
                <ToolButton disabled={exporting !== null} onClick={() => void deckStore.exportDeck("pdf")}>
                    <Download size={13} />
                    {exporting === "pdf" ? "Exporting…" : "Export PDF"}
                </ToolButton>
                <ToolButton disabled={exporting !== null} onClick={() => void deckStore.exportDeck("pptx")}>
                    <Download size={13} />
                    {exporting === "pptx" ? "Exporting…" : "Export PPTX"}
                </ToolButton>
            </div>
            <ul className="space-y-1.5">
                {exports.map((file) => (
                    <li key={file.name} className="rounded-md border border-line p-2.5">
                        <div className="truncate font-mono text-[10px] text-ink" title={file.name}>
                            {file.name}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[10px] text-ink-3">
                            <span className="uppercase">{file.format}</span>
                            <span>{size.format(file.bytes)}</span>
                            <span>{new Date(file.createdAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</span>
                            <span className="flex-1" />
                            <Action className="hover:text-ink" onClick={() => void deckStore.openFile(file.name)}>
                                Open
                            </Action>
                            <Action
                                className="flex items-center gap-1 hover:text-ink"
                                onClick={() => void deckStore.reveal(file.name)}
                            >
                                <FolderOpen size={11} />
                                Reveal
                            </Action>
                        </div>
                    </li>
                ))}
                {exports.length === 0 ? <li className="text-ink-3">No exports yet.</li> : null}
            </ul>
        </div>
    );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div>
            <div className="mb-1.5 text-[9px] uppercase tracking-[0.16em] text-ink-3">{label}</div>
            {children}
        </div>
    );
}

function IconButton({
    label,
    disabled,
    onClick,
    children,
}: {
    label: string;
    disabled?: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <Action
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onClick}
            className="flex size-8 items-center justify-center rounded-md border border-line text-ink-2 hover:border-line-strong hover:text-ink disabled:opacity-30"
        >
            {children}
        </Action>
    );
}

function ToolButton({ disabled, onClick, children }: { disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
    return (
        <Action
            disabled={disabled}
            onClick={onClick}
            className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-line px-2.5 text-[11px] text-ink-2 hover:border-line-strong hover:text-ink disabled:opacity-30"
        >
            {children}
        </Action>
    );
}
