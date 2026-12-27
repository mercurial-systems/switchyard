import { Action } from "@fund/controls";
import { PromptInput } from "@fund/components/agents/prompt-input";
import { Input, Button } from "@fund/controls";
// Deck dashboard, after Presenton's dashboard (deck grid, template library, prompt box —
// servers/nextjs/app/(presentation-generator)/(dashboard), Apache-2.0). Generation is answered by
// the founder's own agent through Runway's deck tools, not by a server-side LLM.
import { useSyncExternalStore, useEffect, useRef, useState } from "react";
import { graphStore, useGraph } from "../state/graphStore";
import { CirclePlus, Users, Layers, LayoutTemplate, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { DeckSummary } from "@shared/deck";
import { TEMPLATE_IDS } from "@shared/presenton/templates";
import { runwayStore } from "../state/runwayStore";
import { DeckResults } from "./DeckResults";
import { deckStore, useDeck } from "./deckStore";
import { askAgent } from "./DeckPage";
import { PresentonSlide, layoutOf, useTemplate } from "./presenton";

const examples = [
    "Make me a seed pitch deck for our round",
    "A Q4 investor update based on our metrics",
    "A 10-slide intro deck for angel investors",
];

export function Dashboard({ openConsole }: { openConsole: () => void }) {
    const { decks } = useDeck();
    const [brief, setBrief] = useState("");
    const [templateId, setTemplateId] = useState<string>("cobalt");
    const [preview, setPreview] = useState<string | null>(null);
    const [blank, setBlank] = useState(false);

    const bootstrap = useSyncExternalStore(runwayStore.subscribe, () => runwayStore.get().bootstrap);
    const ready = bootstrap?.agents.filter((a) => a.state === "ready") ?? [];
    const [choice, setChoice] = useState("");
    const agent = ready.find((a) => a.id === choice) || ready.find((a) => a.id === bootstrap?.defaultAgentId) || ready[0];
    const graph = useGraph();
    useEffect(() => {
        void graphStore.load();
    }, []);
    const [listId, setListId] = useState("");
    const [gallery, setGallery] = useState<boolean | null>(null);
    const templates = gallery ?? !decks?.length;
    const audience = graph.lists.get(listId);
    const [generating, setGenerating] = useState(false);
    const generate = async () => {
        if (generating) return;
        const { domain } = runwayStore.get();
        if (!agent) {
            runwayStore.reportError(new Error("Choose an agent in Settings or start a blank deck."));
            return;
        }
        setGenerating(true);
        await runwayStore.createSession(agent.id);
        if (runwayStore.get().error || runwayStore.get().active?.summary.agentId !== agent.id) {
            setGenerating(false);
            return;
        }
        const text = brief.trim() || examples[0]!;
        const title = (domain?.profile.name ? domain.profile.name + " · " + (domain.raise.round || "Pitch deck") : text).slice(0, 120);
        const counts = new Map<string, number>();
        for (const member of audience?.members ?? []) {
            const n = graph.nodes.get(member.id);
            const type = n?.importRows?.[audience?.name ?? ""]?.type || n?.kind || "unspecified";
            counts.set(type, (counts.get(type) ?? 0) + 1);
        }
        const context = audience
            ? " Audience mix (counts only): " +
              JSON.stringify(Object.fromEntries(counts)) +
              ". Adapt the story to this audience. Do not contact anyone."
            : "";
        const draft = await deckStore.create({ title, templateId });
        if (draft)
            await askAgent(
                `/deck ${text}\n\n<runway-context>Work in existing deck ${draft.deckId} using the "${templateId}" template. Use deck_get and deck_template_layouts, then deck_add_slide to build the full presentation. Vary layouts. Use supported company facts only and ask for missing evidence. Do not create another deck, publish, or send. ${context}</runway-context>`,
                openConsole,
            );
        setGenerating(false);
    };

    return (
        <div className="studio-home min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-6xl px-9 pb-12 pt-5">
                <header className="flex items-center justify-between">
                    <span className="flex items-center gap-2 font-semibold tracking-tight">
                        <Layers size={19} /> Pitch decks
                    </span>
                    <Action className="studio-chip" onClick={() => setBlank(true)}>
                        <Plus size={16} />
                        Blank deck
                    </Action>
                </header>
                <DeckResults dashboard/>
                <section aria-label="New deck" className="mx-auto mb-14 mt-6 max-w-[745px]">
                    <div className="studio-mark">
                        <Sparkles size={23} />
                    </div>
                    <h1 className="mb-6 text-center text-[34px] font-semibold tracking-[-0.045em]">What would you like to create?</h1>
                    <div className="rounded-[32px] bg-raised p-3">
                        <PromptInput
                            id="deck-brief"
                            minRows={3}
                            aria-label="What should your agent build?"
                            value={brief}
                            onValueChange={setBrief}
                            sendDisabled={generating}
                            onSubmit={() => void generate()}
                            labels={{ send: "Generate" }}
                            className="border-line-strong bg-card p-4 shadow-md focus-within:border-signal/60"
                            placeholder="Describe your pitch, paste an outline, or start with a few notes…"
                            leadingAction={
                                <>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        aria-label="Inspect selected template"
                                        title="Browse layouts"
                                        onClick={() => setPreview(templateId)}
                                    >
                                        <CirclePlus size={20} />
                                    </Button>
                                    <span className="text-xs text-ink-3">
                                        {audience ? "Send audience counts only" : "Use company context"}
                                    </span>
                                </>
                            }
                        />
                        <div className="flex flex-wrap items-center gap-3 px-3 pb-1 pt-4 text-[13px] font-medium">
                            <label className="flex items-center gap-1">
                                <LayoutTemplate size={16} />
                                <select
                                    aria-label="Template"
                                    className="max-w-36 capitalize"
                                    value={templateId}
                                    onChange={(e) => setTemplateId(e.target.value)}
                                >
                                    {TEMPLATE_IDS.map((id) => (
                                        <option key={id}>{id}</option>
                                    ))}
                                </select>
                            </label>
                            <label className="flex items-center gap-1">
                                <Users size={16} />
                                <select
                                    aria-label="Audience"
                                    className="max-w-48"
                                    value={listId}
                                    onChange={(e) => setListId(e.target.value)}
                                >
                                    <option value="">General audience</option>
                                    {[...graph.lists.values()].map((l) => (
                                        <option key={l.id} value={l.id}>
                                            {l.name} ({l.members.length})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <span className="ml-auto flex items-center gap-2 text-signal">
                                <Sparkles size={16} />{" "}
                                {generating ? (
                                    "Connecting…"
                                ) : agent ? (
                                    <select aria-label="Deck agent" value={agent.id} onChange={(e) => setChoice(e.target.value)}>
                                        {ready.map((a) => (
                                            <option key={a.id} value={a.id}>
                                                {a.label}
                                                {bootstrap?.models.some((m) => m.agentId === a.id && m.modelId.startsWith("acp/"))
                                                    ? " · ACP"
                                                    : ""}
                                            </option>
                                        ))}
                                    </select>
                                ) : (
                                    "Connect an agent"
                                )}
                            </span>
                        </div>
                    </div>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                        {examples.map((v, i) => (
                            <Action
                                key={v}
                                className="studio-chip"
                                onClick={() => {
                                    setBrief(v);
                                    document.getElementById("deck-brief")?.focus();
                                }}
                            >
                                {["Seed pitch", "Investor update", "Angel introduction"][i]}
                            </Action>
                        ))}
                    </div>
                </section>
                <div className="mb-5 flex gap-1 text-sm font-semibold">
                    <Action
                        className="rounded-full px-4 py-2 aria-pressed:bg-raised"
                        aria-pressed={templates}
                        onClick={() => setGallery(true)}
                    >
                        Suggested templates
                    </Action>
                    <Action
                        className="rounded-full px-4 py-2 aria-pressed:bg-raised"
                        aria-pressed={!templates}
                        onClick={() => setGallery(false)}
                    >
                        Your decks {decks?.length || ""}
                    </Action>
                </div>
                {!templates ? (
                    <section aria-label="Your decks">
                        {decks === null ? (
                            <div className="skeleton h-40 rounded-xl" />
                        ) : decks.length === 0 ? (
                            <p className="text-[12px] text-ink-3">No decks yet. Describe one above, or start blank.</p>
                        ) : (
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
                                {decks.map((deck) => (
                                    <DeckCard key={deck.id} deck={deck} />
                                ))}
                            </div>
                        )}
                    </section>
                ) : (
                    <section aria-label="Templates">
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
                            {TEMPLATE_IDS.map((id) => (
                                <TemplateCard key={id} id={id} onOpen={() => setPreview(id)} />
                            ))}
                        </div>
                    </section>
                )}
            </div>
            {preview ? (
                <TemplatePreview
                    id={preview}
                    onClose={() => setPreview(null)}
                    onUse={() => {
                        setTemplateId(preview);
                        setPreview(null);
                        setBlank(true);
                    }}
                />
            ) : null}
            {blank ? <BlankDeck templateId={templateId} onClose={() => setBlank(false)} onTemplate={setTemplateId} /> : null}
        </div>
    );
}

function DeckCard({ deck }: { deck: DeckSummary }) {
    const template = useTemplate(deck.templateId);
    return (
        <div className="group relative overflow-hidden rounded-[12px] border border-line bg-card hover:border-line-strong">
            <Action className="block w-full text-left" onClick={() => void deckStore.open(deck.id)} aria-label={`Open ${deck.title}`}>
                <div className="pointer-events-none aspect-video overflow-hidden bg-raised">
                    {template && deck.firstSlide ? (
                        <PresentonSlide
                            template={template}
                            layout={layoutOf(template, deck.firstSlide.layoutId)}
                            content={deck.firstSlide.content}
                        />
                    ) : (
                        <div className="flex h-full items-center justify-center text-[10px] text-ink-3">
                            {deck.slideCount ? "" : "Empty deck"}
                        </div>
                    )}
                </div>
                <div className="p-3">
                    <div className="truncate text-[12px] font-medium">{deck.title}</div>
                    <div className="mt-0.5 font-mono text-[9px] text-ink-3">
                        {deck.slideCount} slides · {deck.templateId} · v{deck.head} · {new Date(deck.updatedAt).toLocaleDateString()}
                    </div>
                </div>
            </Action>
            <Action
                aria-label={`Delete ${deck.title}`}
                className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-ink-2 opacity-0 hover:text-danger group-hover:opacity-100"
                onClick={() => {
                    if (confirm(`Delete “${deck.title}”? Its versions stay in the audit log.`)) void deckStore.remove(deck.id);
                }}
            >
                <Trash2 size={12} />
            </Action>
        </div>
    );
}

function TemplateCard({ id, onOpen }: { id: string; onOpen: () => void }) {
    const ref = useRef<HTMLButtonElement>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setVisible(true);
                    observer.disconnect();
                }
            },
            { rootMargin: "120px" },
        );
        if (ref.current) observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    const template = useTemplate(visible ? id : null);
    return (
        <Action
            ref={ref}
            className="overflow-hidden rounded-[12px] border border-line bg-card text-left hover:border-line-strong"
            onClick={onOpen}
            aria-label={`Preview template ${id}`}
        >
            <div className="pointer-events-none aspect-video overflow-hidden bg-raised">
                {template ? <PresentonSlide template={template} layout={template.layouts[0]} /> : null}
            </div>
            <div className="p-3">
                <div className="text-[12px] font-medium">{template?.name ?? id}</div>
                <div className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-ink-3">{template?.description}</div>
                <div className="mt-1 font-mono text-[9px] text-ink-3">{template?.layouts.length ?? "…"} layouts</div>
            </div>
        </Action>
    );
}

function TemplatePreview({ id, onClose, onUse }: { id: string; onClose: () => void; onUse: () => void }) {
    const template = useTemplate(id);
    return (
        <div
            className="fixed inset-0 z-[150] overflow-y-auto bg-black/80 px-6 py-8"
            onMouseDown={(event) => event.target === event.currentTarget && onClose()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={`${id} template`}
                className="mx-auto max-w-6xl rounded-[14px] border border-line-strong bg-card p-5"
            >
                <header className="mb-4 flex items-center gap-3">
                    <div className="flex-1">
                        <div className="text-[15px] font-medium">{template?.name ?? id}</div>
                        <div className="text-[11px] text-ink-2">{template?.description}</div>
                    </div>
                    <Action className="h-8 rounded-md bg-signal px-3 text-[11px] font-medium text-primary-foreground" onClick={onUse}>
                        Use template
                    </Action>
                    <Action aria-label="Close" className="p-1 text-ink-3 hover:text-ink" onClick={onClose}>
                        <X size={15} />
                    </Action>
                </header>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                    {template?.layouts.map((layout) => (
                        <figure key={layout.id} className="overflow-hidden rounded-md border border-line">
                            <div className="pointer-events-none">
                                <PresentonSlide template={template} layout={layout} />
                            </div>
                            <figcaption className="truncate px-2 py-1.5 font-mono text-[9px] text-ink-3" title={layout.description}>
                                {layout.id}
                            </figcaption>
                        </figure>
                    ))}
                </div>
            </div>
        </div>
    );
}

function BlankDeck({
    templateId,
    onClose,
    onTemplate,
}: {
    templateId: string;
    onClose: () => void;
    onTemplate: (id: string) => void;
}) {
    const [title, setTitle] = useState("Untitled deck");
    return (
        <div
            className="fixed inset-0 z-[150] flex items-start justify-center bg-black/70 px-4 py-[12vh]"
            onMouseDown={(event) => event.target === event.currentTarget && onClose()}
        >
            <form
                role="dialog"
                aria-modal="true"
                aria-label="New blank deck"
                className="w-full max-w-sm space-y-3 rounded-[14px] border border-line-strong bg-card p-5 text-[11px]"
                onSubmit={(event) => {
                    event.preventDefault();
                    void deckStore.create({ title: title.trim() || "Untitled deck", templateId });
                    onClose();
                }}
            >
                <div className="text-[14px] font-medium">New blank deck</div>
                <label className="block">
                    Title
                    <Input
                        autoFocus
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-line-strong bg-panel px-2 outline-none focus:border-signal/50"
                    />
                </label>
                <label className="block">
                    Template
                    <select
                        value={templateId}
                        onChange={(event) => onTemplate(event.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-line-strong bg-panel px-2 capitalize outline-none"
                    >
                        {TEMPLATE_IDS.map((id) => (
                            <option key={id} value={id}>
                                {id}
                            </option>
                        ))}
                    </select>
                </label>
                <div className="flex justify-end gap-2">
                    <Action type="button" className="h-8 px-3 text-ink-2" onClick={onClose}>
                        Cancel
                    </Action>
                    <Action type="submit" className="h-8 rounded-full bg-signal px-4 font-medium text-primary-foreground">
                        Create
                    </Action>
                </div>
            </form>
        </div>
    );
}
