import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import {
    verityHarnessSurfaceCatalogStoreCreate,
    type VerityHarnessSurfaceCatalogDeps,
    type VerityHarnessSurfaceCatalogStore,
} from "./surfaceCatalogStore.js";
import {
    verityHarnessSurfaceDocumentStoreCreate,
    type VerityHarnessSurfaceDocumentDeps,
    type VerityHarnessSurfaceDocumentStore,
} from "./surfaceDocumentStore.js";
import {
    verityHarnessSurfaceMessagesStoreCreate,
    type VerityHarnessSurfaceMessagesDeps,
    type VerityHarnessSurfaceMessagesStore,
} from "./surfaceMessagesStore.js";
import {
    verityHarnessSurfaceSupportStoreCreate,
    type VerityHarnessSurfaceSupportDeps,
    type VerityHarnessSurfaceSupportStore,
} from "./surfaceSupportStore.js";
import {
    verityHarnessCalendarStoreCreate,
    type VerityHarnessCalendarDeps,
    type VerityHarnessCalendarStore,
} from "./surfaceCalendarStore.js";
import {
    verityHarnessTodoListStoreCreate,
    type VerityHarnessTodoListDeps,
    type VerityHarnessTodoListStore,
} from "./surfaceTodoListStore.js";
import type { VerityHarnessSurfaceId } from "./surfaceTypes.js";
import {
    verityHarnessSystemMonitorStoreCreate,
    type VerityHarnessSystemMonitorStore,
    type VerityHarnessSystemMonitorDeps,
} from "./surfaceSystemMonitorStore.js";

/**
 * One Verity Harness's Surfaces. Each store is materialized on first access and
 * opens nothing until something subscribes to it, so a window that never
 * shows a Surface costs this connection nothing.
 */
export interface VerityHarnessSurfaces {
    /** The whole catalog and the reader's sidebar of it. */
    catalog(): VerityHarnessSurfaceCatalogStore;
    /**
     * One todo list Surface. Each list keeps its own store for the life of the
     * connection, so changes made in one list are still sent after the reader
     * has moved on to another, and a list opened again shows what it held
     * while it is read once more.
     */
    todoList(surfaceId: VerityHarnessSurfaceId): VerityHarnessTodoListStore;
    /**
     * One document Surface, kept for the life of the connection like a todo
     * list, so typing is still sent after the reader has moved on.
     */
    document(surfaceId: VerityHarnessSurfaceId): VerityHarnessSurfaceDocumentStore;
    /**
     * One calendar Surface, kept for the life of the connection like a todo
     * list, so a change is still sent after the reader has moved on, and the
     * month or week last shown is where the calendar opens again.
     */
    calendar(surfaceId: VerityHarnessSurfaceId): VerityHarnessCalendarStore;
    systemMonitor(surfaceId: VerityHarnessSurfaceId): VerityHarnessSystemMonitorStore;
    /**
     * The messages people post in one chat Surface, kept for the life of the
     * connection like a todo list, so a message is still sent after the
     * reader has moved on.
     */
    messages(surfaceId: VerityHarnessSurfaceId): VerityHarnessSurfaceMessagesStore;
    /** Which newer Surface types this Verity Harness serves. */
    support(): VerityHarnessSurfaceSupportStore;
    [Symbol.dispose](): void;
}

export interface VerityHarnessSurfacesDeps {
    readonly client: VerityHarnessSurfaceCatalogDeps["client"] &
        VerityHarnessTodoListDeps["client"] &
        VerityHarnessSurfaceDocumentDeps["client"] &
        VerityHarnessCalendarDeps["client"] &
        VerityHarnessSystemMonitorDeps["client"] &
        VerityHarnessSurfaceMessagesDeps["client"] &
        VerityHarnessSurfaceSupportDeps["client"];
    readonly sync: VerityHarnessSync;
    /** Told of the workspace each Surface chat is held in, once the daemon has said. */
    readonly chatFound?: VerityHarnessSurfaceCatalogDeps["chatFound"];
}

export function verityHarnessSurfacesCreate(deps: VerityHarnessSurfacesDeps): VerityHarnessSurfaces {
    let catalog: VerityHarnessSurfaceCatalogStore | undefined;
    const todoLists = new Map<VerityHarnessSurfaceId, VerityHarnessTodoListStore>();
    const documents = new Map<VerityHarnessSurfaceId, VerityHarnessSurfaceDocumentStore>();
    const calendars = new Map<VerityHarnessSurfaceId, VerityHarnessCalendarStore>();
    const monitors = new Map<VerityHarnessSurfaceId, VerityHarnessSystemMonitorStore>();
    const messages = new Map<VerityHarnessSurfaceId, VerityHarnessSurfaceMessagesStore>();
    let support: VerityHarnessSurfaceSupportStore | undefined;
    /** Lists this connection is making, until the daemon answers, for their todo stores to wait on. */
    const creating = new Map<VerityHarnessSurfaceId, Promise<void>>();
    let disposed = false;
    /*
     * A window can render one last time from a session whose connection has
     * just been disposed. A surface asking then gets a store that is already
     * disposed — it holds nothing and opens nothing — rather than an exception
     * thrown out of a render.
     */
    const inert = <Store extends { [Symbol.dispose](): void }>(store: Store): Store => {
        if (disposed) store[Symbol.dispose]();
        return store;
    };
    return {
        catalog() {
            return (catalog ??= inert(
                verityHarnessSurfaceCatalogStoreCreate({
                    client: deps.client,
                    sync: deps.sync,
                    ...(deps.chatFound ? { chatFound: deps.chatFound } : {}),
                    surfaceCreating(surfaceId, created) {
                        creating.set(surfaceId, created);
                        const done = (): void => {
                            creating.delete(surfaceId);
                        };
                        created.then(done, done);
                    },
                }),
            ));
        },
        todoList(surfaceId) {
            let store = todoLists.get(surfaceId);
            if (store === undefined) {
                const created = creating.get(surfaceId);
                store = inert(
                    verityHarnessTodoListStoreCreate({
                        client: deps.client,
                        sync: deps.sync,
                        surfaceId,
                        ...(created === undefined ? {} : { surfaceCreated: created }),
                    }),
                );
                if (!disposed) todoLists.set(surfaceId, store);
            }
            return store;
        },
        document(surfaceId) {
            let store = documents.get(surfaceId);
            if (store === undefined) {
                const created = creating.get(surfaceId);
                store = inert(
                    verityHarnessSurfaceDocumentStoreCreate({
                        client: deps.client,
                        sync: deps.sync,
                        surfaceId,
                        ...(created === undefined ? {} : { surfaceCreated: created }),
                    }),
                );
                if (!disposed) documents.set(surfaceId, store);
            }
            return store;
        },
        calendar(surfaceId) {
            let store = calendars.get(surfaceId);
            if (store === undefined) {
                const created = creating.get(surfaceId);
                store = inert(
                    verityHarnessCalendarStoreCreate({
                        client: deps.client,
                        sync: deps.sync,
                        surfaceId,
                        ...(created === undefined ? {} : { surfaceCreated: created }),
                    }),
                );
                if (!disposed) calendars.set(surfaceId, store);
            }
            return store;
        },
        systemMonitor(surfaceId) {
            let store = monitors.get(surfaceId);
            if (store === undefined) {
                const created = creating.get(surfaceId);
                store = inert(
                    verityHarnessSystemMonitorStoreCreate({
                        client: deps.client,
                        surfaceId,
                        ...(created === undefined ? {} : { surfaceCreated: created }),
                    }),
                );
                if (!disposed) monitors.set(surfaceId, store);
            }
            return store;
        },
        messages(surfaceId) {
            let store = messages.get(surfaceId);
            if (store === undefined) {
                const created = creating.get(surfaceId);
                store = inert(
                    verityHarnessSurfaceMessagesStoreCreate({
                        client: deps.client,
                        sync: deps.sync,
                        surfaceId,
                        ...(created === undefined ? {} : { surfaceCreated: created }),
                    }),
                );
                if (!disposed) messages.set(surfaceId, store);
            }
            return store;
        },
        support() {
            return (support ??= inert(
                verityHarnessSurfaceSupportStoreCreate({
                    client: deps.client,
                    sync: deps.sync,
                }),
            ));
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            catalog?.[Symbol.dispose]();
            support?.[Symbol.dispose]();
            for (const store of todoLists.values()) store[Symbol.dispose]();
            todoLists.clear();
            for (const store of documents.values()) store[Symbol.dispose]();
            documents.clear();
            for (const store of calendars.values()) store[Symbol.dispose]();
            calendars.clear();
            for (const store of monitors.values()) store[Symbol.dispose]();
            monitors.clear();
            for (const store of messages.values()) store[Symbol.dispose]();
            messages.clear();
        },
    };
}
