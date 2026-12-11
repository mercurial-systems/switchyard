import {
    VerityHarnessApiError,
    type VerityHarnessClient,
    type VerityHarnessEvent,
    type Space,
    type SpaceBatch,
    type SpaceBatchPosition,
    type SpaceSection,
} from "@verity-harness/client";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { verityHarnessSyncRead } from "../verityHarnessConnection/verityHarnessSyncRead.js";
import { verityHarnessUserError } from "../verityHarness/verityHarnessSupport.js";
import type { UserError } from "../types.js";
import { sidebarDocumentInsert, sidebarDocumentView } from "./spacesSidebarDocument.js";
import { cuid2Create } from "../utils/cuid2Create.js";
import { orderKeyDecimalBetween, stringCompare } from "../utils/orderKeyDecimal.js";
import type {
    VerityHarnessSpace,
    VerityHarnessSpaceBatch,
    VerityHarnessSpaceId,
    VerityHarnessSpacePosition,
    VerityHarnessSpaceSection,
    VerityHarnessSpaceSectionId,
} from "./spaceTypes.js";

/** The journal events that change the sidebar. */
const SPACE_EVENT_TYPES = [
    "space.created",
    "space.updated",
    "space.removed",
    "space.section.created",
    "space.section.updated",
    "space.section.removed",
    "space.batch.applied",
    "artifact.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

type SpaceEvent = Extract<VerityHarnessEvent, { type: (typeof SPACE_EVENT_TYPES)[number] }>;

function spaceEventIs(event: VerityHarnessEvent): event is SpaceEvent {
    return (SPACE_EVENT_TYPES as readonly string[]).includes(event.type);
}

/** The daemon's IDs, branded at the one place they enter the store. */
function spaceOf(space: Space): VerityHarnessSpace {
    return {
        ...space,
        id: space.id as VerityHarnessSpaceId,
        sectionId: space.sectionId as VerityHarnessSpaceSectionId | null,
    };
}

function sectionOf(section: SpaceSection): VerityHarnessSpaceSection {
    return { ...section, id: section.id as VerityHarnessSpaceSectionId };
}

function positionOf(position: SpaceBatchPosition): VerityHarnessSpacePosition {
    return { ...position, sectionId: position.sectionId as VerityHarnessSpaceSectionId | null };
}

function batchOf(batch: SpaceBatch): VerityHarnessSpaceBatch {
    return {
        ...batch,
        changes: batch.changes.map((change) => ({
            ...change,
            spaceId: change.spaceId as VerityHarnessSpaceId,
            from: positionOf(change.from),
            to: positionOf(change.to),
        })),
    };
}

/** What the daemon answers when it makes new work. */
export interface VerityHarnessStemCell {
    readonly space: VerityHarnessSpace;
    /** The conversation the first message goes to, and the workspace it runs in. */
    readonly agentId: string;
    readonly workspaceId: string;
}

/**
 * The person's sidebar document: the HTML the manager and this window edit, at
 * the version this window last saw or wrote. Absent on a daemon without it.
 */
export interface VerityHarnessSpacesSidebarDocument {
    readonly artifactId: string;
    readonly version: number;
    readonly html: string;
}

export interface VerityHarnessSpacesSnapshot {
    /** `unsupported` for a daemon from before spaces, which answers 404. */
    readonly availability: "loading" | "available" | "unsupported";
    /** Every space, with this window's own moves applied until the daemon confirms them. */
    readonly spaces: ReadonlyMap<VerityHarnessSpaceId, VerityHarnessSpace>;
    /** Sections in their order. */
    readonly sections: readonly VerityHarnessSpaceSection[];
    /** Applied batches, newest first. */
    readonly batches: readonly VerityHarnessSpaceBatch[];
    /**
     * A batch applied while this window was open whose note the reader has not
     * looked at in Verity Harness yet. Batches from before the window opened are read.
     */
    readonly noteUnread: boolean;
    /** The workspace each conversation this window made runs in, before any list names it. */
    readonly agentWorkspaces: ReadonlyMap<string, string>;
    /** Whether the reader opened the Older fold. A window's own choice. */
    readonly olderExpanded: boolean;
    /** When the sidebar was last read, which picks the day's Make Stuff phrase. */
    readonly readAt: number;
    /** The sidebar document, which arranges the rows when present. */
    readonly sidebar?: VerityHarnessSpacesSidebarDocument;
    /** The last act the daemon refused. */
    readonly error?: UserError;
}

/** Whether the reader is mid-gesture in the sidebar, or calm enough for it to change. */
export type VerityHarnessSpacesAttention = "interacting" | "calm";

export interface VerityHarnessSpacesStore {
    get(): VerityHarnessSpacesSnapshot;
    subscribe(listener: () => void): () => void;
    /**
     * Makes new work: under Verity Harness for `null`, or at the top of a section. It
     * resolves with the conversation to open once the daemon has made it.
     */
    stemCellCreate(sectionId: VerityHarnessSpaceSectionId | null): Promise<VerityHarnessStemCell>;
    /** Moves a row after another in a section, or first for `null`. */
    spaceMove(
        spaceId: VerityHarnessSpaceId,
        sectionId: VerityHarnessSpaceSectionId | null,
        afterId: VerityHarnessSpaceId | null,
    ): void;
    sectionCollapsedUpdate(sectionId: VerityHarnessSpaceSectionId, collapsed: boolean): void;
    sectionTailExpandedUpdate(sectionId: VerityHarnessSpaceSectionId, expanded: boolean): void;
    olderExpandedUpdate(expanded: boolean): void;
    /** Whether Verity Harness's chat is on screen; opening it reads its note. */
    verityFocusUpdate(focused: boolean): void;
    /**
     * Holds queued sidebar changes back while the reader is in the sidebar, or
     * lets them land now that a navigation gesture is done.
     */
    attentionUpdate(state: VerityHarnessSpacesAttention): void;
    /** Asks the manager to tidy now; its batch applies as soon as it is done. */
    tidyRequest(): void;
    /**
     * Drops new work nobody started: the daemon removes the row and its empty
     * chat, and refuses once the chat has any message, which leaves it alone.
     */
    stemCellDiscard(spaceId: VerityHarnessSpaceId): void;
    /**
     * Writes the sidebar document this window edited, against the version it
     * edited. It shows at once; a stale base reads the daemon's version back
     * and reports the refusal, without merging.
     */
    sidebarWrite(html: string): void;
    /** Holds the document and daemon edits through the gesture and its saved drop. */
    sidebarDragUpdate(active: boolean): void;
    /** Which spaces the reader can see, reported at most once a second. */
    sidebarObserve(visibleSpaceIds: readonly string[]): void;
    [Symbol.dispose](): void;
}

export interface VerityHarnessSpacesDeps {
    readonly client: VerityHarnessClient;
    readonly sync: VerityHarnessSync;
    readonly now?: () => number;
}

const EMPTY: VerityHarnessSpacesSnapshot = {
    availability: "loading",
    spaces: new Map(),
    sections: [],
    batches: [],
    noteUnread: false,
    agentWorkspaces: new Map(),
    olderExpanded: false,
    readAt: 0,
};

/**
 * How many applied batches the store keeps: the daemon's most, so every note
 * Verity Harness's chat is likely to show reads as its batch.
 */
const BATCH_LIMIT = 100;
/** Comfortably inside the daemon's ten-minute hold on an "interacting" report. */
const ATTENTION_RENEW_MS = 60_000;

function sectionsOrdered(
    sections: Iterable<VerityHarnessSpaceSection>,
): readonly VerityHarnessSpaceSection[] {
    return [...sections].sort(
        (left, right) =>
            stringCompare(left.orderKey, right.orderKey) || stringCompare(left.id, right.id),
    );
}

/**
 * The rows shown in one place, in order: under Verity Harness for `null`, or in one
 * section. Shared by the store's optimistic moves and the window's projection,
 * so both agree on what "after" means.
 */
export function verityHarnessSpacesIn(
    spaces: ReadonlyMap<VerityHarnessSpaceId, VerityHarnessSpace>,
    sectionId: VerityHarnessSpaceSectionId | null,
): readonly VerityHarnessSpace[] {
    return [...spaces.values()]
        .filter((space) => space.visibility === "shown" && space.sectionId === sectionId)
        .sort(
            (left, right) =>
                stringCompare(left.orderKey, right.orderKey) || stringCompare(left.id, right.id),
        );
}

/** The Older fold: everything folded away, most recently changed first. */
export function verityHarnessSpacesOlder(
    spaces: ReadonlyMap<VerityHarnessSpaceId, VerityHarnessSpace>,
): readonly VerityHarnessSpace[] {
    return [...spaces.values()]
        .filter((space) => space.visibility === "folded")
        .sort((left, right) => right.updatedAt - left.updatedAt);
}

/**
 * One person's sidebar on one Verity Harness: Verity Harness, the flat sections the
 * manager keeps, and the batches it applied. It reads the sidebar once
 * something subscribes and follows the journal from then on; every entity
 * carries its version, and a gap in delivery reads it again.
 */
export function verityHarnessSpacesStoreCreate(deps: VerityHarnessSpacesDeps): VerityHarnessSpacesStore {
    const idCreate = cuid2Create(deps.now ?? Date.now);
    const listeners = new Set<() => void>();
    let snapshot = EMPTY;
    let disposed = false;
    let following: AbortController | undefined;
    let reading: AbortController | undefined;
    let loading: Promise<void> | undefined;
    /** Events that arrived while the authoritative read was in flight. */
    let held: SpaceEvent[] | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const life = new AbortController();
    // Authored document sections need not have a legacy SpaceSection row.
    // Keep the requested placement until both the creation event and reply agree.
    const creating = new Map<string, VerityHarnessSpaceSectionId | null>();

    const publish = (next: Partial<VerityHarnessSpacesSnapshot>): void => {
        const html = snapshot.sidebar?.html;
        snapshot = { ...snapshot, ...next };
        for (const listener of listeners) listener();
        if (snapshot.sidebar !== undefined && snapshot.sidebar.html !== html)
            queueMicrotask(() => store.sidebarObserve(sidebarVisibleIds(snapshot.sidebar?.html)));
    };

    const failed = (error: unknown): void => {
        if (disposed) return;
        publish({ error: verityHarnessUserError(error) });
    };

    const spaceAdopt = (
        spaces: Map<VerityHarnessSpaceId, VerityHarnessSpace>,
        space: VerityHarnessSpace,
    ): boolean => {
        const current = spaces.get(space.id);
        if (current !== undefined && current.version > space.version) return false;
        spaces.set(space.id, space);
        return true;
    };

    let verityOnScreen = false;
    const verityFocused = (): boolean => verityOnScreen;

    /** Whether the batches were read once; the first read is history, not news. */
    let batchesRead = false;
    const batchesLoad = (signal: AbortSignal): void => {
        void deps.client
            .listSpaceBatches({ limit: BATCH_LIMIT, signal })
            .then((response) => {
                if (disposed || signal.aborted) return;
                const batches = response.batches.map(batchOf);
                // A read after a gap can be the first word of a batch whose
                // event was skipped, so it is news here too.
                const known = snapshot.batches[0]?.id;
                publish({
                    batches,
                    ...(batchesRead &&
                    batches[0] !== undefined &&
                    batches[0].id !== known &&
                    !verityFocused()
                        ? { noteUnread: true }
                        : {}),
                });
                batchesRead = true;
            })
            .catch(() => undefined);
    };

    /** Writes in flight; while any is, a read could only show an older document. */
    let sidebarWrites = 0;
    let sidebarDragging = false;
    let sidebarStale = false;
    const sidebarLoad = (): void => {
        if (sidebarWrites > 0 || sidebarDragging || creating.size > 0) {
            sidebarStale = true;
            return;
        }
        void deps.client
            .getSpaceSidebar({ signal: life.signal })
            .then((answer) => {
                if (disposed) return;
                if (sidebarWrites > 0 || sidebarDragging || creating.size > 0) {
                    sidebarStale = true;
                    return;
                }
                const current = snapshot.sidebar;
                if (current && current.version > answer.version) return;
                if (current?.version === answer.version && current.html === answer.html) return;
                publish({
                    sidebar: {
                        artifactId: answer.artifactId,
                        version: answer.version,
                        html: answer.html,
                    },
                });
            })
            .catch(() => undefined);
    };
    /** One write at a time, each against the version the last one produced. */
    let sidebarQueue: Promise<void> = Promise.resolve();
    let observed: { ids: string; at: number } | undefined;
    let observeTimer: ReturnType<typeof setTimeout> | undefined;
    let observePending: readonly string[] | undefined;

    const load = (): Promise<void> => {
        const active = reading;
        if (!active || active.signal.aborted) return Promise.resolve();
        if (loading) return loading;
        held = [];
        const task = verityHarnessSyncRead(
            active.signal,
            () => deps.client.listSpaces({ signal: active.signal }),
            (error) => {
                if (error instanceof VerityHarnessApiError && error.status === 404) {
                    publish({ availability: "unsupported" });
                    throw error;
                }
            },
        )
            .then((response) => {
                if (disposed || active.signal.aborted) return;
                const spaces = new Map<VerityHarnessSpaceId, VerityHarnessSpace>();
                for (const space of response.spaces.map(spaceOf)) spaces.set(space.id, space);
                const pending = held ?? [];
                held = undefined;
                snapshot = {
                    ...snapshot,
                    availability: "available",
                    readAt: (deps.now ?? Date.now)(),
                    spaces,
                    sections: sectionsOrdered(response.sections.map(sectionOf)),
                };
                for (const event of pending) eventApply(event, false);
                publish({});
                batchesLoad(active.signal);
                sidebarLoad();
            })
            .catch(() => {
                if (reading === active) held = undefined;
            })
            .finally(() => {
                if (loading === task) loading = undefined;
            });
        loading = task;
        return task;
    };

    /** Applies one journal event; an older version than the one held is stale. */
    const eventApply = (event: SpaceEvent, announce: boolean): void => {
        if (held !== undefined) {
            held.push(event);
            return;
        }
        const next: Partial<{
            -readonly [Key in keyof VerityHarnessSpacesSnapshot]: VerityHarnessSpacesSnapshot[Key];
        }> = {};
        switch (event.type) {
            case "space.created":
            case "space.updated": {
                const spaces = new Map(snapshot.spaces);
                if (spaceAdopt(spaces, spaceOf(event.payload.space))) next.spaces = spaces;
                if (
                    event.type === "space.created" &&
                    snapshot.sidebar &&
                    creating.has(event.payload.space.id)
                ) {
                    const space = event.payload.space;
                    const html = sidebarDocumentInsert(
                        snapshot.sidebar.html,
                        space.id,
                        creating.get(space.id) ?? null,
                    );
                    if (html !== undefined) next.sidebar = { ...snapshot.sidebar, html };
                }
                // New work is written into the document where it was made.
                if (event.type === "space.created" && snapshot.sidebar !== undefined) sidebarLoad();
                break;
            }
            case "space.section.created":
            case "space.section.updated": {
                const section = sectionOf(event.payload.section);
                const current = snapshot.sections.find((entry) => entry.id === section.id);
                if (current !== undefined && current.version > section.version) break;
                next.sections = sectionsOrdered([
                    ...snapshot.sections.filter((entry) => entry.id !== section.id),
                    section,
                ]);
                break;
            }
            case "space.section.removed":
                next.sections = snapshot.sections.filter(
                    (entry) => entry.id !== event.payload.sectionId,
                );
                break;
            case "space.removed": {
                const spaceId = event.payload.spaceId as VerityHarnessSpaceId;
                if (snapshot.spaces.has(spaceId)) {
                    const spaces = new Map(snapshot.spaces);
                    spaces.delete(spaceId);
                    next.spaces = spaces;
                }
                // The daemon takes it out of the document too, as a new version.
                if (snapshot.sidebar !== undefined) sidebarLoad();
                break;
            }
            case "artifact.updated": {
                const artifact = (
                    event.payload as {
                        readonly artifact?: {
                            readonly id?: string;
                            readonly latestVersion?: number;
                        };
                    }
                ).artifact;
                const sidebar = snapshot.sidebar;
                // A version this window already holds, its own write included, needs no read.
                if (
                    artifact?.id !== undefined &&
                    artifact.id === sidebar?.artifactId &&
                    (artifact.latestVersion === undefined ||
                        artifact.latestVersion > sidebar.version)
                )
                    sidebarLoad();
                break;
            }
            case "space.batch.applied": {
                const batch = batchOf(event.payload.batch);
                // A batch is where the manager's queued document edits land.
                if (snapshot.sidebar !== undefined) sidebarLoad();
                if (!verityFocused() && !snapshot.batches.some((entry) => entry.id === batch.id))
                    next.noteUnread = true;
                next.batches = [
                    batch,
                    ...snapshot.batches.filter((entry) => entry.id !== batch.id),
                ].slice(0, BATCH_LIMIT);
                break;
            }
        }
        if (announce) publish(next);
        else snapshot = { ...snapshot, ...next };
    };

    const start = (): void => {
        if (disposed || following || listeners.size === 0) return;
        reading ??= new AbortController();
        const active = new AbortController();
        following = active;
        void (async () => {
            for await (const input of deps.sync.follow({
                signal: active.signal,
                events: SPACE_EVENT_TYPES,
            })) {
                if (input.kind === "error") continue;
                if (
                    input.kind === "bootstrap" ||
                    input.kind === "reconcile" ||
                    (input.kind === "update" && input.update.kind === "connected")
                ) {
                    void load();
                    continue;
                }
                if (input.kind !== "update" || input.update.kind !== "event") continue;
                const event = input.update.event;
                if (spaceEventIs(event)) eventApply(event, true);
            }
        })()
            .catch(() => undefined)
            .finally(() => {
                if (following === active) following = undefined;
                if (!active.signal.aborted && !disposed && listeners.size > 0)
                    retry = setTimeout(start, 1_000);
            });
    };

    const stop = (): void => {
        reading?.abort();
        reading = undefined;
        loading = undefined;
        held = undefined;
        following?.abort();
        following = undefined;
        if (retry) clearTimeout(retry);
        retry = undefined;
    };

    /** Sends one act under one mutation ID, retrying until it is heard or refused. */
    const send = <Answer>(
        act: (mutationId: string) => Promise<Answer>,
        heard: (answer: Answer) => void,
    ): void => {
        const mutationId = idCreate();
        void verityHarnessSyncRead(
            life.signal,
            async (): Promise<{ readonly answer: Answer } | undefined> => {
                try {
                    return { answer: await act(mutationId) };
                } catch (error) {
                    // A refusal is final; only a request that was not heard is retried.
                    if (error instanceof VerityHarnessApiError && error.status < 500) {
                        failed(error);
                        void load();
                        return undefined;
                    }
                    throw error;
                }
            },
            () => undefined,
        )
            .then((answered) => {
                if (disposed || answered === undefined) return;
                heard(answered.answer);
            })
            .catch(() => undefined);
    };

    const spaceHeard = ({ space }: { readonly space: Space }): void => {
        const spaces = new Map(snapshot.spaces);
        if (spaceAdopt(spaces, spaceOf(space))) publish({ spaces });
    };

    const sectionHeard = ({ section: answered }: { readonly section: SpaceSection }): void => {
        const section = sectionOf(answered);
        const current = snapshot.sections.find((entry) => entry.id === section.id);
        if (current === undefined || current.version <= section.version)
            publish({
                sections: sectionsOrdered([
                    ...snapshot.sections.filter((entry) => entry.id !== section.id),
                    section,
                ]),
            });
    };

    const sectionPatch = (
        sectionId: VerityHarnessSpaceSectionId,
        patch: Partial<Pick<VerityHarnessSpaceSection, "collapsed" | "tailExpanded">>,
    ): void => {
        publish({
            sections: snapshot.sections.map((section) =>
                section.id === sectionId ? { ...section, ...patch } : section,
            ),
        });
        send(
            (mutationId) =>
                deps.client.updateSpaceSection(
                    sectionId,
                    { ...patch, mutationId },
                    { signal: life.signal },
                ),
            sectionHeard,
        );
    };

    let attention: { state: VerityHarnessSpacesAttention; at: number } | undefined;
    let attentionQueue: Promise<void> = Promise.resolve();
    const attentionSend = (state: VerityHarnessSpacesAttention): void => {
        if (snapshot.availability !== "available") return;
        if (state === "calm" && (sidebarDragging || sidebarWrites > 0)) return;
        const at = (deps.now ?? Date.now)();
        if (
            attention?.state === state &&
            (state === "calm" || at - attention.at < ATTENTION_RENEW_MS)
        )
            return;
        attention = { state, at };
        attentionQueue = attentionQueue.then(async () => {
            await deps.client
                .reportSpaceAttention({ state }, { signal: life.signal })
                .catch(() => undefined);
        });
    };
    const sidebarReleased = (): void => {
        if (sidebarDragging || sidebarWrites > 0) return;
        attentionSend("calm");
        if (sidebarStale) {
            sidebarStale = false;
            sidebarLoad();
        }
    };

    const store: VerityHarnessSpacesStore = {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            start();
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) stop();
            };
        },
        async stemCellCreate(sectionId) {
            const id = idCreate();
            const mutationId = idCreate();
            creating.set(id, sectionId);
            try {
                const response = await verityHarnessSyncRead(
                    life.signal,
                    async () => {
                        try {
                            return await deps.client.createStemCell(
                                { sectionId, id, mutationId },
                                { signal: life.signal },
                            );
                        } catch (error) {
                            if (error instanceof VerityHarnessApiError && error.status < 500)
                                return { refused: error };
                            throw error;
                        }
                    },
                    () => undefined,
                );
                if ("refused" in response) throw response.refused;
                const space = spaceOf(response.space);
                const spaces = new Map(snapshot.spaces);
                spaceAdopt(spaces, space);
                const html =
                    snapshot.sidebar &&
                    sidebarDocumentInsert(snapshot.sidebar.html, space.id, sectionId);
                publish({
                    spaces,
                    ...(html && snapshot.sidebar ? { sidebar: { ...snapshot.sidebar, html } } : {}),
                    agentWorkspaces: new Map(snapshot.agentWorkspaces).set(
                        response.agent.id,
                        response.agent.workspaceId,
                    ),
                });
                return {
                    space,
                    agentId: response.agent.id,
                    workspaceId: response.agent.workspaceId,
                };
            } catch (error) {
                throw verityHarnessUserError(error);
            } finally {
                creating.delete(id);
                if (creating.size === 0 && sidebarStale) sidebarLoad();
            }
        },
        spaceMove(spaceId, sectionId, afterId) {
            const space = snapshot.spaces.get(spaceId);
            if (space === undefined) return;
            const peers = verityHarnessSpacesIn(snapshot.spaces, sectionId).filter(
                (peer) => peer.id !== spaceId,
            );
            const afterIndex =
                afterId === null ? -1 : peers.findIndex((peer) => peer.id === afterId);
            if (afterId !== null && afterIndex === -1) return;
            const before = afterIndex === -1 ? null : peers[afterIndex]!.orderKey;
            const after = peers[afterIndex + 1]?.orderKey ?? null;
            let orderKey: string;
            try {
                orderKey = orderKeyDecimalBetween(before, after);
            } catch {
                // Two peers share a key; the daemon's answer settles the order.
                orderKey = space.orderKey;
            }
            const spaces = new Map(snapshot.spaces);
            spaces.set(spaceId, {
                ...space,
                sectionId,
                orderKey,
                visibility: "shown",
                placement: "settled",
            });
            publish({ spaces });
            send(
                (mutationId) =>
                    deps.client.updateSpace(
                        spaceId,
                        { sectionId, afterId, mutationId },
                        { signal: life.signal },
                    ),
                spaceHeard,
            );
        },
        sectionCollapsedUpdate(sectionId, collapsed) {
            sectionPatch(sectionId, { collapsed });
        },
        sectionTailExpandedUpdate(sectionId, expanded) {
            sectionPatch(sectionId, { tailExpanded: expanded });
        },
        olderExpandedUpdate(expanded) {
            if (snapshot.olderExpanded === expanded) return;
            publish({ olderExpanded: expanded });
        },
        verityFocusUpdate(focused) {
            verityOnScreen = focused;
            if (focused && snapshot.noteUnread) publish({ noteUnread: false });
        },
        attentionUpdate(state) {
            attentionSend(state);
        },
        sidebarDragUpdate(active) {
            sidebarDragging = active;
            if (active) attentionSend("interacting");
            else queueMicrotask(sidebarReleased);
        },
        tidyRequest() {
            send(
                (mutationId) => deps.client.tidySpaces({ mutationId, signal: life.signal }),
                () => undefined,
            );
        },
        sidebarWrite(html) {
            const current = snapshot.sidebar;
            if (current === undefined || current.html === html) return;
            publish({ sidebar: { ...current, html } });
            sidebarWrites += 1;
            sidebarQueue = sidebarQueue.then(async () => {
                await attentionQueue;
                const base = snapshot.sidebar;
                try {
                    if (disposed || base === undefined) return;
                    const answer = await deps.client.updateSpaceSidebar(
                        { html, baseVersion: base.version, mutationId: idCreate() },
                        { signal: life.signal },
                    );
                    if (disposed) return;
                    const latest = snapshot.sidebar;
                    publish({
                        sidebar: {
                            artifactId: answer.artifactId,
                            version: answer.version,
                            // A later edit already on screen stays there until it is written.
                            html:
                                latest !== undefined && latest.html !== html
                                    ? latest.html
                                    : answer.html,
                        },
                    });
                } catch (error) {
                    // Stale or refused: the daemon's document stands and the reader is told.
                    failed(error);
                    sidebarStale = true;
                    if (snapshot.sidebar)
                        publish({ sidebar: { ...snapshot.sidebar, version: -1 } });
                } finally {
                    sidebarWrites -= 1;
                    sidebarReleased();
                }
            });
        },
        sidebarObserve(visibleSpaceIds) {
            const ids = [...visibleSpaceIds].sort().join(" ");
            if (observed?.ids === ids && observeTimer === undefined) return;
            observePending = visibleSpaceIds;
            if (observeTimer !== undefined) return;
            const at = (deps.now ?? Date.now)();
            const wait = observed === undefined ? 0 : Math.max(0, observed.at + 1_000 - at);
            observeTimer = setTimeout(() => {
                observeTimer = undefined;
                const next = observePending;
                observePending = undefined;
                if (disposed || next === undefined) return;
                const nextIds = [...next].sort().join(" ");
                if (observed?.ids === nextIds) return;
                observed = { ids: nextIds, at: (deps.now ?? Date.now)() };
                void deps.client
                    .reportSpaceSidebarObservations(
                        { visibleSpaceIds: [...next] },
                        { signal: life.signal },
                    )
                    .catch(() => undefined);
            }, wait);
        },
        stemCellDiscard(spaceId) {
            const mutationId = idCreate();
            void verityHarnessSyncRead(
                life.signal,
                async () => {
                    try {
                        await deps.client.removeSpace(spaceId, {
                            mutationId,
                            signal: life.signal,
                        });
                        return undefined;
                    } catch (error) {
                        // A chat that has a message is real work and stays.
                        if (error instanceof VerityHarnessApiError && error.status < 500)
                            return undefined;
                        throw error;
                    }
                },
                () => undefined,
            ).catch(() => undefined);
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            stop();
            if (observeTimer !== undefined) clearTimeout(observeTimer);
            life.abort();
            listeners.clear();
        },
    };
    return store;
}

/** The spaces a reader can see in a document: those outside folded sections. */
function sidebarVisibleIds(html: string | undefined): readonly string[] {
    if (html === undefined) return [];
    try {
        const view = sidebarDocumentView(html);
        return [
            ...view.top,
            ...view.sections
                .filter((section) => !section.collapsed)
                .flatMap((section) => section.entries),
        ].flatMap((entry) => (entry.kind === "space" ? [entry.ref] : []));
    } catch {
        return [];
    }
}

const UNSUPPORTED: VerityHarnessSpacesSnapshot = { ...EMPTY, availability: "unsupported" };

/** The sidebar of a window with no Verity Harness behind it: nothing, and nothing to do. */
export const verityHarnessSpacesStoreNoop: VerityHarnessSpacesStore = {
    get: () => UNSUPPORTED,
    subscribe: () => () => undefined,
    stemCellCreate: () => Promise.reject(new Error("No Verity Harness is connected.")),
    spaceMove: () => undefined,
    sectionCollapsedUpdate: () => undefined,
    sectionTailExpandedUpdate: () => undefined,
    olderExpandedUpdate: () => undefined,
    verityFocusUpdate: () => undefined,
    attentionUpdate: () => undefined,
    tidyRequest: () => undefined,
    stemCellDiscard: () => undefined,
    sidebarWrite: () => undefined,
    sidebarDragUpdate: () => undefined,
    sidebarObserve: () => undefined,
    [Symbol.dispose]: () => undefined,
};
