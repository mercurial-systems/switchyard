import {
    VerityHarnessApiError,
    type ArtifactListQuery,
    type VerityHarnessClient,
} from "@verity-harness/client";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { verityHarnessSyncRead } from "../verityHarnessConnection/verityHarnessSyncRead.js";
import { verityHarnessUserError } from "../verityHarness/verityHarnessSupport.js";
import type { UserError } from "../types.js";
import {
    VERITY_HARNESS_ARTIFACT_EVENT_TYPES,
    verityHarnessArtifactCatalogApply,
    verityHarnessArtifactCatalogReplace,
    verityHarnessArtifactEventProject,
    verityHarnessArtifactFilterSame,
    type VerityHarnessArtifactEvent,
} from "./artifactCatalog.js";
import { verityHarnessArtifactAuthors } from "./artifactPeopleStore.js";
import { verityHarnessArtifactProject } from "./artifactProject.js";
import type {
    VerityHarnessArtifact,
    VerityHarnessArtifactAuthor,
    VerityHarnessArtifactFilter,
    VerityHarnessArtifactId,
    VerityHarnessArtifactsAvailability,
    VerityHarnessArtifactSourceKind,
    VerityHarnessArtifactType,
} from "./artifactTypes.js";

/** How many artifacts one catalog read asks for. */
const PAGE_LIMIT = 50;

/** One way a list can be narrowed to a place: by its source, or by its conversation. */
export type VerityHarnessArtifactNarrowing =
    | {
          readonly by: "source";
          readonly kind: VerityHarnessArtifactSourceKind;
          readonly id: string;
      }
    | { readonly by: "agent"; readonly agentId: string };

/**
 * The chat a list sits beside, as the two narrower lists it offers. `chat` is
 * the chat itself — its bot, its task, or its one conversation — and `place`
 * is the project root or workspace it works in, present only when that lists
 * more than the chat does.
 */
export interface VerityHarnessArtifactChatContext {
    readonly chat: VerityHarnessArtifactNarrowing;
    readonly place?: {
        readonly kind: "project" | "workspace";
        readonly narrowing: VerityHarnessArtifactNarrowing;
    };
}

/** How far a list beside a chat reaches: the chat, the place it works in, or everything. */
export type VerityHarnessArtifactScope = "chat" | "place" | "all";

export interface VerityHarnessArtifactCatalogSnapshot {
    /** Whether this Verity Harness has artifacts at all; an older one never will. */
    readonly availability: VerityHarnessArtifactsAvailability;
    /** What the list currently holds, derived from the choices below. */
    readonly filter: VerityHarnessArtifactFilter;
    /** The type the reader narrowed to, if any. */
    readonly type?: Exclude<VerityHarnessArtifactType, "unknown">;
    /** The source the reader narrowed to, if any; a chat context outranks it. */
    readonly source?: { readonly kind: VerityHarnessArtifactSourceKind; readonly id?: string };
    readonly deletedShown: boolean;
    readonly scope: VerityHarnessArtifactScope;
    /** The chat this list sits beside, when it sits beside one. */
    readonly context?: VerityHarnessArtifactChatContext;
    /** True until the first page of the current filter has been read. */
    readonly loading: boolean;
    /** Newest created first. */
    readonly artifacts: readonly VerityHarnessArtifact[];
    /** Whether older artifacts remain on pages not read yet. */
    readonly hasMore: boolean;
    readonly loadingMore: boolean;
    /** The last read failed; the retained list stays visible and the read is retried. */
    readonly error?: UserError;
}

export interface VerityHarnessArtifactCatalogStore {
    get(): VerityHarnessArtifactCatalogSnapshot;
    subscribe(listener: () => void): () => void;
    filterTypeUpdate(type: Exclude<VerityHarnessArtifactType, "unknown"> | undefined): void;
    filterSourceUpdate(
        source: { readonly kind: VerityHarnessArtifactSourceKind; readonly id?: string } | undefined,
    ): void;
    deletedShownUpdate(shown: boolean): void;
    scopeUpdate(scope: VerityHarnessArtifactScope): void;
    /** Reads the next page of older artifacts. */
    pageNextLoad(): void;
    /**
     * Owner input: the chat this list now sits beside, or none. Navigation
     * decides it, so it is applied rather than chosen, and an unchanged chat
     * keeps the list it already holds.
     */
    contextApply(context: VerityHarnessArtifactChatContext | undefined): void;
    [Symbol.dispose](): void;
}

export interface VerityHarnessArtifactCatalogDeps {
    readonly client: Pick<VerityHarnessClient, "listArtifacts" | "getArtifact">;
    readonly sync: VerityHarnessSync;
    /** Reports who a list credits, so the people among them can be named once for every surface. */
    readonly authorsSeen?: (authors: readonly (VerityHarnessArtifactAuthor | null)[]) => void;
}

const UNSUPPORTED: VerityHarnessArtifactCatalogSnapshot = {
    availability: "unsupported",
    filter: { includeDeleted: false },
    deletedShown: false,
    scope: "all",
    loading: false,
    artifacts: [],
    hasMore: false,
    loadingMore: false,
};

/**
 * A catalog with nothing behind it, for a surface whose Verity Harness has no
 * artifact stores — one still connecting, or none at all. It reads as a
 * Verity Harness without artifacts, so nothing offers them.
 */
export const verityHarnessArtifactCatalogStoreNoop: VerityHarnessArtifactCatalogStore = {
    get: () => UNSUPPORTED,
    subscribe: () => () => undefined,
    filterTypeUpdate: () => undefined,
    filterSourceUpdate: () => undefined,
    deletedShownUpdate: () => undefined,
    scopeUpdate: () => undefined,
    pageNextLoad: () => undefined,
    contextApply: () => undefined,
    [Symbol.dispose]: () => undefined,
};

function filterDerive(
    state: Pick<
        VerityHarnessArtifactCatalogSnapshot,
        "type" | "source" | "deletedShown" | "scope" | "context"
    >,
): VerityHarnessArtifactFilter {
    const narrowing =
        state.context === undefined || state.scope === "all"
            ? undefined
            : state.scope === "place" && state.context.place
              ? state.context.place.narrowing
              : state.context.chat;
    return {
        includeDeleted: state.deletedShown,
        ...(state.type === undefined ? {} : { type: state.type }),
        ...(narrowing === undefined
            ? state.context === undefined && state.source !== undefined
                ? { source: state.source }
                : {}
            : narrowing.by === "source"
              ? { source: { kind: narrowing.kind, id: narrowing.id } }
              : { agentId: narrowing.agentId }),
    };
}

function queryOf(filter: VerityHarnessArtifactFilter): ArtifactListQuery {
    return {
        limit: PAGE_LIMIT,
        ...(filter.includeDeleted ? { includeDeleted: true } : {}),
        ...(filter.type === undefined ? {} : { type: filter.type }),
        ...(filter.agentId === undefined ? {} : { agentId: filter.agentId }),
        ...(filter.source === undefined
            ? {}
            : {
                  sourceKind: filter.source.kind,
                  ...(filter.source.id === undefined ? {} : { sourceId: filter.source.id }),
              }),
    };
}

function narrowingSame(
    left: VerityHarnessArtifactNarrowing | undefined,
    right: VerityHarnessArtifactNarrowing | undefined,
): boolean {
    if (left === undefined || right === undefined) return left === right;
    if (left.by === "agent") return right.by === "agent" && left.agentId === right.agentId;
    return right.by === "source" && left.kind === right.kind && left.id === right.id;
}

function contextSame(
    left: VerityHarnessArtifactChatContext | undefined,
    right: VerityHarnessArtifactChatContext | undefined,
): boolean {
    if (left === undefined || right === undefined) return left === right;
    return (
        narrowingSame(left.chat, right.chat) &&
        left.place?.kind === right.place?.kind &&
        narrowingSame(left.place?.narrowing, right.place?.narrowing)
    );
}

function notFound(error: unknown): boolean {
    return error instanceof VerityHarnessApiError && error.status === 404;
}

/**
 * One filtered list of a Verity Harness's artifact catalog, kept live.
 *
 * The constructor opens nothing. The first subscriber follows the connection's
 * own event stream for `artifact.*` events and reads the first page; the last
 * one stops both. A read is authoritative and replaces the list; events are
 * delivery hints applied on top of it. Every event that arrives while a read is
 * in flight is replayed onto that read's answer, and applying an event the
 * answer already reflects changes nothing, so nothing made while the list
 * loads is missed. A gap in one artifact's version chain re-reads only that
 * artifact; a gap in the stream reconciles the whole list.
 *
 * A daemon that answers the catalog with 404 has no artifacts at all, and the
 * list says so through `availability` rather than through an error.
 */
export function verityHarnessArtifactCatalogStoreCreate(
    deps: VerityHarnessArtifactCatalogDeps,
    initial: { readonly scope?: VerityHarnessArtifactScope } = {},
): VerityHarnessArtifactCatalogStore {
    const listeners = new Set<() => void>();
    let snapshot: VerityHarnessArtifactCatalogSnapshot = {
        availability: "checking",
        filter: { includeDeleted: false },
        deletedShown: false,
        scope: initial.scope ?? "all",
        loading: true,
        artifacts: [],
        hasMore: false,
        loadingMore: false,
    };
    let following: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    /** Reads of the current filter; aborted together when the filter changes. */
    let reads = new AbortController();
    /** Which `reads` a read belongs to, so an aborted one cannot close the journal. */
    let generation = 0;
    let readsInFlight = 0;
    /** The newest first-page read; an older one finishing later is discarded. */
    let reloadLatest = 0;
    /** Events seen while any read was in flight, replayed onto each answer. */
    let journal: VerityHarnessArtifactEvent[] = [];
    let nextPageCursor: string | null = null;
    let failed = false;
    let disposed = false;

    const publish = (next: Partial<VerityHarnessArtifactCatalogSnapshot>): void => {
        snapshot = { ...snapshot, ...next };
        for (const listener of listeners) listener();
    };

    const readBegin = (): {
        readonly signal: AbortSignal;
        readonly mark: number;
        readonly end: () => void;
    } => {
        readsInFlight += 1;
        const owner = generation;
        let ended = false;
        return {
            signal: reads.signal,
            mark: journal.length,
            end: () => {
                if (ended || owner !== generation) return;
                ended = true;
                readsInFlight -= 1;
                if (readsInFlight === 0) journal = [];
            },
        };
    };
    /** Abandons every read of the current filter, with the journal they were keeping. */
    const readsAbort = (): void => {
        reads.abort();
        reads = new AbortController();
        generation += 1;
        readsInFlight = 0;
        journal = [];
    };

    /** Applies events to a list, re-reading any artifact whose chain they broke. */
    const eventsApply = (
        artifacts: readonly VerityHarnessArtifact[],
        events: readonly VerityHarnessArtifactEvent[],
        complete: boolean,
    ): readonly VerityHarnessArtifact[] => {
        let next = artifacts;
        for (const event of events) {
            const applied = verityHarnessArtifactCatalogApply(next, event, snapshot.filter, complete);
            next = applied.artifacts;
            if (applied.gap) artifactReread(applied.gap);
        }
        return next;
    };

    const artifactReread = (artifactId: VerityHarnessArtifactId): void => {
        const signal = reads.signal;
        void deps.client.getArtifact(artifactId, { signal }).then(
            (response) => {
                if (signal.aborted) return;
                const artifact = verityHarnessArtifactProject(response.artifact);
                const artifacts = verityHarnessArtifactCatalogReplace(
                    snapshot.artifacts,
                    artifact,
                    snapshot.filter,
                );
                if (artifacts !== snapshot.artifacts) publish({ artifacts });
            },
            (error: unknown) => {
                if (signal.aborted || !notFound(error)) return;
                const artifacts = snapshot.artifacts.filter((entry) => entry.id !== artifactId);
                if (artifacts.length !== snapshot.artifacts.length) publish({ artifacts });
            },
        );
    };

    /** Reads the first page of the current filter again, replacing the list. */
    const reload = (): void => {
        if (following === undefined) return;
        const filter = snapshot.filter;
        const { signal, mark, end } = readBegin();
        reloadLatest += 1;
        const token = reloadLatest;
        void verityHarnessSyncRead(
            signal,
            async () => {
                try {
                    return await deps.client.listArtifacts(queryOf(filter), { signal });
                } catch (error) {
                    if (notFound(error)) return undefined;
                    throw error;
                }
            },
            (error) => {
                if (signal.aborted) return;
                failed = true;
                publish({ error: verityHarnessUserError(error), loading: false });
            },
        )
            .then((response) => {
                if (signal.aborted || token !== reloadLatest) return;
                failed = false;
                if (response === undefined) {
                    nextPageCursor = null;
                    publish({
                        availability: "unsupported",
                        loading: false,
                        artifacts: [],
                        hasMore: false,
                        loadingMore: false,
                        error: undefined,
                    });
                    return;
                }
                nextPageCursor = response.nextPageCursor;
                const complete = nextPageCursor === null;
                const read = response.artifacts.map(verityHarnessArtifactProject);
                const artifacts = eventsApply(read, journal.slice(mark), complete);
                deps.authorsSeen?.(verityHarnessArtifactAuthors(artifacts));
                publish({
                    availability: "available",
                    loading: false,
                    artifacts,
                    hasMore: !complete,
                    loadingMore: false,
                    error: undefined,
                });
            })
            .catch(() => undefined)
            .finally(end);
    };

    /** Starts over for a changed filter: the old list says nothing about the new one. */
    const filterChange = (
        next: Pick<
            VerityHarnessArtifactCatalogSnapshot,
            "type" | "source" | "deletedShown" | "scope" | "context"
        >,
    ): void => {
        const filter = filterDerive(next);
        const changed = !verityHarnessArtifactFilterSame(filter, snapshot.filter);
        const { type: _type, source: _source, context: _context, ...rest } = snapshot;
        snapshot = {
            ...rest,
            ...(next.type === undefined ? {} : { type: next.type }),
            ...(next.source === undefined ? {} : { source: next.source }),
            ...(next.context === undefined ? {} : { context: next.context }),
            deletedShown: next.deletedShown,
            scope: next.scope,
            filter,
        };
        if (changed) {
            readsAbort();
            nextPageCursor = null;
            snapshot = {
                ...snapshot,
                loading: true,
                artifacts: [],
                hasMore: false,
                loadingMore: false,
            };
            const { error: _error, ...clean } = snapshot;
            snapshot = clean;
        }
        for (const listener of listeners) listener();
        if (changed) reload();
    };

    const choices = (): Pick<
        VerityHarnessArtifactCatalogSnapshot,
        "type" | "source" | "deletedShown" | "scope" | "context"
    > => ({
        ...(snapshot.type === undefined ? {} : { type: snapshot.type }),
        ...(snapshot.source === undefined ? {} : { source: snapshot.source }),
        ...(snapshot.context === undefined ? {} : { context: snapshot.context }),
        deletedShown: snapshot.deletedShown,
        scope: snapshot.scope,
    });

    const start = (): void => {
        if (disposed || following || listeners.size === 0) return;
        const active = new AbortController();
        following = active;
        void (async () => {
            for await (const input of deps.sync.follow({
                signal: active.signal,
                events: [...VERITY_HARNESS_ARTIFACT_EVENT_TYPES],
            })) {
                if (input.kind === "error") {
                    failed = true;
                    continue;
                }
                if (
                    input.kind === "bootstrap" ||
                    input.kind === "reconcile" ||
                    (input.kind === "update" && input.update.kind === "connected" && failed)
                ) {
                    reload();
                    continue;
                }
                if (input.kind !== "update" || input.update.kind !== "event") continue;
                const event = verityHarnessArtifactEventProject(input.update.event);
                if (event === undefined) continue;
                if (readsInFlight > 0) journal.push(event);
                if (snapshot.loading || snapshot.availability !== "available") continue;
                const artifacts = eventsApply(snapshot.artifacts, [event], !snapshot.hasMore);
                if (artifacts === snapshot.artifacts) continue;
                if (event.type === "created")
                    deps.authorsSeen?.(verityHarnessArtifactAuthors([event.artifact]));
                publish({ artifacts });
            }
        })()
            .catch(() => {
                failed = true;
            })
            .finally(() => {
                if (following === active) following = undefined;
                if (!active.signal.aborted && !disposed && listeners.size > 0)
                    retry = setTimeout(start, 1_000);
            });
    };

    const stop = (): void => {
        following?.abort();
        following = undefined;
        readsAbort();
        if (retry) clearTimeout(retry);
        retry = undefined;
    };

    return {
        get: () => snapshot,
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            start();
            let released = false;
            return () => {
                if (released) return;
                released = true;
                listeners.delete(listener);
                if (listeners.size === 0) stop();
            };
        },
        filterTypeUpdate(type) {
            if (disposed || type === snapshot.type) return;
            const { type: _type, ...rest } = choices();
            filterChange(type === undefined ? rest : { ...rest, type });
        },
        filterSourceUpdate(source) {
            if (disposed) return;
            if (source?.kind === snapshot.source?.kind && source?.id === snapshot.source?.id)
                return;
            const { source: _source, ...rest } = choices();
            filterChange(source === undefined ? rest : { ...rest, source });
        },
        deletedShownUpdate(shown) {
            if (disposed || shown === snapshot.deletedShown) return;
            filterChange({ ...choices(), deletedShown: shown });
        },
        scopeUpdate(scope) {
            if (disposed || scope === snapshot.scope) return;
            filterChange({ ...choices(), scope });
        },
        pageNextLoad() {
            if (
                disposed ||
                following === undefined ||
                !snapshot.hasMore ||
                snapshot.loadingMore ||
                nextPageCursor === null
            )
                return;
            const filter = snapshot.filter;
            const pageCursor = nextPageCursor;
            const { signal, mark, end } = readBegin();
            publish({ loadingMore: true });
            void deps.client
                .listArtifacts({ ...queryOf(filter), pageCursor }, { signal })
                .then(
                    (response) => {
                        if (signal.aborted) return;
                        nextPageCursor = response.nextPageCursor;
                        const complete = nextPageCursor === null;
                        const known = new Set(snapshot.artifacts.map((artifact) => artifact.id));
                        const page = response.artifacts
                            .map(verityHarnessArtifactProject)
                            .filter((artifact) => !known.has(artifact.id));
                        const artifacts = eventsApply(
                            [...snapshot.artifacts, ...page],
                            journal.slice(mark),
                            complete,
                        );
                        deps.authorsSeen?.(verityHarnessArtifactAuthors(page));
                        publish({ artifacts, hasMore: !complete, loadingMore: false });
                    },
                    (error: unknown) => {
                        if (signal.aborted) return;
                        publish({ loadingMore: false, error: verityHarnessUserError(error) });
                    },
                )
                .finally(end);
        },
        contextApply(context) {
            if (disposed || contextSame(context, snapshot.context)) return;
            const { context: _context, ...rest } = choices();
            filterChange(context === undefined ? rest : { ...rest, context });
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            stop();
            listeners.clear();
        },
    };
}
