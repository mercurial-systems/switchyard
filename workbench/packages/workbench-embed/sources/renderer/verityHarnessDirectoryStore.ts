import {
    VerityHarnessClient,
    verityHarnessConnectionsStoreCreate,
    verityHarnessNodeStoreCreate,
    type VerityHarnessConnectionItem,
    type VerityHarnessConnectionsPersistence,
    type VerityHarnessConnectionsStore,
    type VerityHarnessNodeIdentity,
    type VerityHarnessNodeStore,
} from "workbench-state";
import type {
    VerityHarnessActivity,
    VerityHarnessAttentionSource,
    VerityHarnessBot,
    VerityHarnessBotCreating,
    VerityHarnessConnectionSnapshot,
    VerityHarnessHost,
    VerityHarnessModelPreferencePersistence,
    VerityHarnessCloudHost,
    VerityHarnessProjectAddSnapshot,
    VerityHarnessProjectGroup,
    VerityHarnessSessionListSnapshot,
    VerityHarnessSessionLocation,
    TerminalColorScheme,
} from "workbench-state";
import type { WorkbenchBridge } from "../shared/desktopContract";
import {
    verityHarnessConnectionOpen,
    type VerityHarnessConnectionHandle,
    type VerityHarnessProtocolMismatch,
    type VerityHarnessSession,
} from "./verityHarnessConnection";
import type { DesktopRuntimeStore } from "./runtimeStore";

export const LOCAL_VERITY_HARNESS_ID = "local";
const CONNECTIONS_KEY = "verity.verity-harness.connections.v1";

/**
 * The remote connections the local daemon last listed, kept in this window's storage so the
 * next start opens them while the daemon is still being asked.
 */
const connectionsPersistence: VerityHarnessConnectionsPersistence = {
    read() {
        try {
            const value: unknown = JSON.parse(localStorage.getItem(CONNECTIONS_KEY) ?? "null");
            if (!Array.isArray(value)) return undefined;
            return value.flatMap((item: unknown): VerityHarnessConnectionItem[] => {
                if (typeof item !== "object" || item === null) return [];
                const { id, name, remoteId } = item as Record<string, unknown>;
                return typeof id === "string" &&
                    typeof name === "string" &&
                    typeof remoteId === "string"
                    ? [{ id, name, remoteId }]
                    : [];
            });
        } catch {
            return undefined;
        }
    },
    write(items) {
        try {
            localStorage.setItem(
                CONNECTIONS_KEY,
                JSON.stringify(items.map(({ id, name, remoteId }) => ({ id, name, remoteId }))),
            );
        } catch {
            // Storage-denied windows wait for the daemon's list on every start.
        }
    },
};
const PROJECT_ADD_IDLE: VerityHarnessProjectAddSnapshot = { pending: false };
const NO_SUBTASK_FAILURES: VerityHarnessSessionListSnapshot["subtaskFailures"] = new Map();
const NO_TASKS: VerityHarnessSessionListSnapshot["tasks"] = [];
const NO_TASK_FAILURES: VerityHarnessSessionListSnapshot["taskFailures"] = new Map();

export interface VerityHarnessDirectoryEntry {
    readonly id: string;
    readonly remoteId?: string;
    /** The WorkOS organization this team connection authenticates to, from the roster. */
    readonly organizationId?: string;
    readonly label: string;
    /** What this Verity Harness's own daemon says it is called and looks like, once known. */
    readonly node?: VerityHarnessNodeIdentity;
    readonly status: "connecting" | "connected" | "disconnected" | "error";
    readonly protocolMismatch?: VerityHarnessProtocolMismatch;
    readonly message?: string;
    readonly version?: string;
    readonly projects: readonly VerityHarnessProjectGroup[];
    /** This Verity Harness's bots, shown under their own heading above its projects. */
    readonly bots: readonly VerityHarnessBot[];
    /** Bots asked for and not yet listed, standing under the same heading as rows being made. */
    readonly botsCreating: readonly VerityHarnessBotCreating[];
    readonly projectsStatus: "loading" | "ready" | "error";
    readonly projectAdd: VerityHarnessProjectAddSnapshot;
    /** Bot subtasks whose archive or move the host refused, with the reason to show. */
    readonly subtaskFailures: VerityHarnessSessionListSnapshot["subtaskFailures"];
    /** This Verity Harness's tasks the reader has joined, in the reader's own order. */
    readonly tasks: VerityHarnessSessionListSnapshot["tasks"];
    /** Task acts the host refused, with the reason to show. */
    readonly taskFailures: VerityHarnessSessionListSnapshot["taskFailures"];
    readonly session?: VerityHarnessSession;
    readonly setup?: VerityHarnessConnectionHandle["setup"];
}

export interface VerityHarnessDirectorySnapshot {
    readonly activeVerityHarnessId?: string;
    readonly verityHarnesss: readonly VerityHarnessDirectoryEntry[];
    readonly error?: string;
    readonly reordering?: boolean;
    readonly reorderError?: string;
}

export interface VerityHarnessDirectoryStore {
    get(): VerityHarnessDirectorySnapshot;
    subscribe(listener: () => void): () => void;
    verityHarnessActivate(id: string): void;
    verityHarnessReorder(id: string, afterId: string | null): void;
}

export interface VerityHarnessDirectoryDeps {
    readonly readLegacyCli?: () => Promise<
        import("workbench-state").VerityTerminalCliInspection
    >;
    readonly resetLegacyCli?: (
        request: import("workbench-state").VerityTerminalCliResetRequest,
    ) => Promise<import("workbench-state").VerityTerminalCliResetOutcome>;
    readonly cloudHostFor: (id: string) => VerityHarnessCloudHost;
    readonly conversationOpen: (verityHarnessId: string, location: VerityHarnessSessionLocation) => void;
    readonly groupOpen: (verityHarnessId: string, groupId: string) => void;
    /**
     * Takes a group that stopped existing out of the window's navigation. Both
     * identities travel: the window addresses one Verity Harness at a time, and a
     * background one reporting a removal must not move the reader.
     */
    readonly groupForget: (verityHarnessId: string, groupId: string) => void;
    /**
     * Takes bot subtasks the host stopped listing out of the window's
     * navigation, moving a reader who stood in one to `open`.
     */
    readonly subtasksForget: (
        verityHarnessId: string,
        removed: readonly VerityHarnessSessionLocation[],
        open: VerityHarnessSessionLocation | undefined,
    ) => void;
    /** A reader-initiated act one Verity Harness's workspace finished. */
    readonly activity?: (verityHarnessId: string, activity: VerityHarnessActivity) => void;
    /** A top-level session on one Verity Harness finished a turn. */
    readonly sessionFinished?: (verityHarnessId: string, sessionId: string) => void;
    /** Desktop-wide model memory for this window's Verity Harness connection. */
    readonly modelPreferencePersistence: (id: string) => VerityHarnessModelPreferencePersistence;
    /**
     * Whether the local daemon is mid-restart. Remote connections are proxied
     * through it, and a restarting daemon comes back reporting an empty
     * connection registry for a beat before it repopulates. That empty read is
     * not a real removal, so while it is true the last-known remotes are kept
     * mounted — they show their own disconnected state — rather than being pruned
     * and taking the connection rail and every remote workspace down with them.
     * Absent on a host with no managed daemon, which never restarts one.
     */
    readonly localRestarting?: () => boolean;
    /**
     * The window's current appearance, read whenever a terminal is opened. A
     * terminal runs in the appearance it was started in for the rest of its life,
     * so this is read once per shell rather than followed.
     */
    readonly terminalColorScheme: () => TerminalColorScheme;
    /**
     * Keeps one Verity Harness's mute, hide, and completion-sound choices in that
     * daemon's user settings for as long as its connection is open, through
     * that connection's own client and feed. Returns the way to stop.
     */
    readonly attentionFollow?: (
        verityHarnessId: string,
        source: VerityHarnessAttentionSource,
    ) => () => void;
}

interface LocalVerityHarness {
    connection?: VerityHarnessConnectionHandle;
    attentionUnfollow?: () => void;
    connectionUnsubscribe?: () => void;
    workspaceUnsubscribe?: () => void;
    node?: VerityHarnessNodeStore;
    nodeUnsubscribe?: () => void;
    protocolMismatch?: VerityHarnessProtocolMismatch;
    url?: string;
    entry: VerityHarnessDirectoryEntry;
}

function projectsRead(
    session: VerityHarnessSession,
): Pick<
    VerityHarnessDirectoryEntry,
    | "bots"
    | "botsCreating"
    | "projects"
    | "projectsStatus"
    | "projectAdd"
    | "subtaskFailures"
    | "tasks"
    | "taskFailures"
> {
    const workspace = session.workspace.get();
    const projects = workspace.list.projects;
    return {
        bots: workspace.list.bots,
        botsCreating: workspace.list.botsCreating,
        projects: projects.type === "ready" ? projects.value : [],
        projectsStatus:
            projects.type === "ready" ? "ready" : projects.type === "error" ? "error" : "loading",
        projectAdd: workspace.projectAdd,
        subtaskFailures: workspace.list.subtaskFailures,
        tasks: workspace.list.tasks,
        taskFailures: workspace.list.taskFailures,
    };
}

function projectsMatch(
    entry: VerityHarnessDirectoryEntry,
    next: Pick<
        VerityHarnessDirectoryEntry,
        | "bots"
        | "botsCreating"
        | "projects"
        | "projectsStatus"
        | "projectAdd"
        | "subtaskFailures"
        | "tasks"
        | "taskFailures"
    >,
): boolean {
    return (
        entry.bots === next.bots &&
        entry.botsCreating === next.botsCreating &&
        entry.projects === next.projects &&
        entry.projectsStatus === next.projectsStatus &&
        entry.projectAdd === next.projectAdd &&
        entry.subtaskFailures === next.subtaskFailures &&
        entry.tasks === next.tasks &&
        entry.taskFailures === next.taskFailures
    );
}

function connectionRead(
    verityHarness: LocalVerityHarness,
    connection: VerityHarnessConnectionSnapshot,
): Pick<VerityHarnessDirectoryEntry, "message" | "status" | "version"> {
    if (connection.connection === "connecting")
        return {
            status: "connecting",
            message: "Connecting to this Verity Harness.",
            version: connection.version ?? verityHarness.entry.version,
        };
    if (connection.connection === "disconnected")
        return {
            status: "disconnected",
            message: connection.message ?? "This Verity Harness is disconnected.",
            version: connection.version ?? verityHarness.entry.version,
        };
    if (connection.daemon === "starting")
        return {
            status: "connecting",
            message: "This Verity Harness is starting.",
            version: connection.version ?? verityHarness.entry.version,
        };
    if (connection.daemon === "error")
        return {
            status: "error",
            message: connection.message ?? "This Verity Harness reported an error.",
            version: connection.version ?? verityHarness.entry.version,
        };
    return {
        status: connection.daemon === "ready" ? "connected" : "connecting",
        message:
            connection.daemon === "ready"
                ? verityHarness.protocolMismatch?.message
                : "Waiting for this Verity Harness to become ready.",
        version: connection.version ?? verityHarness.entry.version,
    };
}

/**
 * Composes one ordinary connection per host-published entry. The state package
 * owns membership and selection; this adapter supplies desktop capabilities.
 */
export function verityHarnessDirectoryStoreCreate(
    bridge: WorkbenchBridge,
    runtime: DesktopRuntimeStore,
    deps: VerityHarnessDirectoryDeps,
): VerityHarnessDirectoryStore {
    const listeners = new Set<() => void>();
    const verityHarness: LocalVerityHarness = {
        entry: {
            id: LOCAL_VERITY_HARNESS_ID,
            label: "Harness",
            bots: [],
            botsCreating: [],
            projects: [],
            projectsStatus: "loading",
            projectAdd: PROJECT_ADD_IDLE,
            subtaskFailures: NO_SUBTASK_FAILURES,
            tasks: NO_TASKS,
            taskFailures: NO_TASK_FAILURES,
            status: "connecting",
        },
    };
    let snapshot: VerityHarnessDirectorySnapshot = { verityHarnesss: [] };
    let runtimeUnsubscribe: (() => void) | undefined;
    const remotes = new Map<string, LocalVerityHarness>();
    let roster: VerityHarnessConnectionsStore | undefined;
    let rosterUnsubscribe: (() => void) | undefined;

    const host: VerityHarnessHost = {
        applicationMenuOpen: () => undefined,
        directoryPick: () => bridge.directoryPick(),
    };

    const publish = (): void => {
        const membership = roster?.get();
        const orderedRemotes =
            membership?.items.flatMap((item) => {
                const remote = remotes.get(item.id);
                return remote ? [remote.entry] : [];
            }) ?? [];
        // Retain remotes held through a local restart, in their last visible order.
        const orderedIds = new Set(orderedRemotes.map((entry) => entry.id));
        for (const entry of snapshot.verityHarnesss) {
            const remote = remotes.get(entry.id);
            if (remote && !orderedIds.has(entry.id)) {
                orderedRemotes.push(remote.entry);
                orderedIds.add(entry.id);
            }
        }
        for (const remote of remotes.values())
            if (!orderedIds.has(remote.entry.id)) orderedRemotes.push(remote.entry);
        snapshot = {
            activeVerityHarnessId: roster?.get().selectedId ?? LOCAL_VERITY_HARNESS_ID,
            verityHarnesss: [verityHarness.entry, ...orderedRemotes],
            reordering: membership?.reordering,
            reorderError: membership?.reorderError,
            ...(roster?.get().error ? { error: roster.get().error } : {}),
        };
        for (const listener of listeners) listener();
    };

    const connectionClose = (verityHarness: LocalVerityHarness): void => {
        verityHarness.connectionUnsubscribe?.();
        verityHarness.connectionUnsubscribe = undefined;
        verityHarness.workspaceUnsubscribe?.();
        verityHarness.workspaceUnsubscribe = undefined;
        verityHarness.nodeUnsubscribe?.();
        verityHarness.nodeUnsubscribe = undefined;
        verityHarness.attentionUnfollow?.();
        verityHarness.attentionUnfollow = undefined;
        verityHarness.node?.[Symbol.dispose]();
        verityHarness.node = undefined;
        verityHarness.connection?.dispose();
        verityHarness.connection = undefined;
        verityHarness.url = undefined;
        // The last known name and picture stay: a machine that dropped off is
        // still the same machine, and its tile must not go blank.
        verityHarness.entry = {
            ...verityHarness.entry,
            bots: [],
            botsCreating: [],
            projects: [],
            projectsStatus: "loading",
            projectAdd: PROJECT_ADD_IDLE,
            subtaskFailures: NO_SUBTASK_FAILURES,
            tasks: NO_TASKS,
            taskFailures: NO_TASK_FAILURES,
            session: undefined,
            setup: undefined,
        };
    };

    const connectionOpen = (
        verityHarness: LocalVerityHarness,
        client: VerityHarnessClient,
        hostServicesUrl: string,
    ): void => {
        const verityHarnessHttpUrl = client.endpoint.replace(/\/$/u, "");
        connectionClose(verityHarness);
        verityHarness.url = verityHarnessHttpUrl;
        verityHarness.connection = verityHarnessConnectionOpen({
            cloudHost: deps.cloudHostFor(verityHarness.entry.id),
            guidedMobileSetup: verityHarness.entry.id === LOCAL_VERITY_HARNESS_ID,
            // The local daemon is the one this app installed and runs solo;
            // only a remote Verity Harness can be a team that needs a profile.
            memberProfileRequired: verityHarness.entry.id !== LOCAL_VERITY_HARNESS_ID,
            readLegacyCli:
                verityHarness.entry.id === LOCAL_VERITY_HARNESS_ID ? deps.readLegacyCli : undefined,
            resetLegacyCli:
                verityHarness.entry.id === LOCAL_VERITY_HARNESS_ID ? deps.resetLegacyCli : undefined,
            host: verityHarness.entry.remoteId
                ? {
                      projectSource: "repository",
                      applicationMenuOpen: host.applicationMenuOpen,
                      directoryPick: async () => undefined,
                  }
                : host,
            verityHarnessId: verityHarness.entry.id,
            client,
            hostServicesUrl,
            // A Verity Harness on another machine is what this computer's devices
            // and ports can reach; the local one already has them.
            deviceBridges: verityHarness.entry.remoteId !== undefined,
            verityHarnessHttpUrl,
            modelPreferencePersistence: deps.modelPreferencePersistence(verityHarness.entry.id),
            terminalColorScheme: deps.terminalColorScheme,
            deps: {
                conversationOpen: (location) =>
                    deps.conversationOpen(verityHarness.entry.id, location),
                groupOpen: (groupId) => deps.groupOpen(verityHarness.entry.id, groupId),
                groupForget: (groupId) => deps.groupForget(verityHarness.entry.id, groupId),
                subtasksForget: (removed, open) =>
                    deps.subtasksForget(verityHarness.entry.id, removed, open),
                activity: (activity) => deps.activity?.(verityHarness.entry.id, activity),
                sessionFinished: (sessionId) =>
                    deps.sessionFinished?.(verityHarness.entry.id, sessionId),
                compatibility: (mismatch) => {
                    if (verityHarness.protocolMismatch?.message === mismatch?.message) return;
                    verityHarness.protocolMismatch = mismatch;
                    const {
                        protocolMismatch: _protocolMismatch,
                        message: _message,
                        ...entry
                    } = verityHarness.entry;
                    verityHarness.entry = mismatch
                        ? {
                              ...entry,
                              protocolMismatch: mismatch,
                              message: mismatch.message,
                          }
                        : entry;
                    publish();
                },
                unavailable: (error) => {
                    if (verityHarness.connection?.get() || verityHarness.entry.session) return;
                    const message = error instanceof Error ? error.message : String(error);
                    if (verityHarness.entry.status === "error" && verityHarness.entry.message === message)
                        return;
                    verityHarness.entry = { ...verityHarness.entry, status: "error", message };
                    publish();
                },
                changed: () => {
                    const session = verityHarness.connection?.get();
                    verityHarness.entry = {
                        ...verityHarness.entry,
                        setup: verityHarness.connection?.setup,
                    };
                    // A daemon that has not finished starting is a machine on
                    // its way up, so it holds the connecting state it was
                    // already in rather than becoming a failure the window has
                    // to report and the reader has to dismiss.
                    if (verityHarness.connection?.starting() === true) {
                        verityHarness.entry = {
                            ...verityHarness.entry,
                            status: "connecting",
                            message: "Verity Harness is starting.",
                            projectsStatus: "loading",
                        };
                        publish();
                        return;
                    }
                    const failure = verityHarness.connection?.failure();
                    if (failure) {
                        verityHarness.entry = {
                            ...verityHarness.entry,
                            status: "error",
                            message: failure,
                            projectsStatus: "error",
                        };
                        publish();
                        return;
                    }
                    if (!session) {
                        verityHarness.entry = {
                            ...verityHarness.entry,
                            status: "connecting",
                            message: "Connecting to this Verity Harness.",
                            projectsStatus: "loading",
                        };
                        publish();
                        return;
                    }
                    const sessionChanged = verityHarness.entry.session !== session;
                    if (sessionChanged) {
                        verityHarness.connectionUnsubscribe?.();
                        verityHarness.workspaceUnsubscribe?.();
                        verityHarness.workspaceUnsubscribe = session.workspace.subscribe(() => {
                            if (verityHarness.entry.session !== session) return;
                            // The workspace also announces every open-transcript
                            // delta. None of that belongs to this directory
                            // projection; republishing it would synchronously
                            // render the entire app shell once per token.
                            const projects = projectsRead(session);
                            if (projectsMatch(verityHarness.entry, projects)) return;
                            verityHarness.entry = { ...verityHarness.entry, ...projects };
                            publish();
                        });
                        verityHarness.connectionUnsubscribe = session.connection.subscribe(() => {
                            if (verityHarness.entry.session !== session) return;
                            verityHarness.entry = {
                                ...verityHarness.entry,
                                ...connectionRead(verityHarness, session.connection.get()),
                            };
                            publish();
                        });
                    }
                    verityHarness.entry = {
                        ...verityHarness.entry,
                        ...projectsRead(session),
                        ...connectionRead(verityHarness, session.connection.get()),
                        session,
                    };
                    publish();
                },
            },
        });
        // Setup stores open nothing until they are watched, so they are
        // offered at once rather than after the daemon first answers: first-run
        // mobile pairing must not wait on anything the workspace needs.
        verityHarness.entry = { ...verityHarness.entry, setup: verityHarness.connection.setup };
        // The installation's own name and picture ride the same sync feed as
        // the rest of this connection, so the rail tile follows a rename or a
        // new picture as soon as the daemon announces it.
        const node = verityHarnessNodeStoreCreate(client, verityHarness.connection.sync);
        verityHarness.node = node;
        verityHarness.nodeUnsubscribe = node.subscribe(() => {
            if (verityHarness.node !== node) return;
            const { node: identity } = node.get();
            if (identity === verityHarness.entry.node) return;
            const { node: _node, ...entry } = verityHarness.entry;
            verityHarness.entry = identity === undefined ? entry : { ...entry, node: identity };
            publish();
        });
        // The person's choices about this Verity Harness are its own user
        // settings: a remote's are read and written through its own route, with
        // its own authority, and belong to whoever that daemon authenticates.
        verityHarness.attentionUnfollow = deps.attentionFollow?.(verityHarness.entry.id, {
            client,
            sync: verityHarness.connection.sync,
        });
    };

    const localReconcile = (): void => {
        const value = runtime.get();
        const target =
            value && value.phase === "ready" && value.activeTarget.mode === "local"
                ? value.activeTarget
                : undefined;
        if (!target) {
            const unavailable =
                value?.phase === "starting"
                    ? { status: "connecting" as const, message: value.message }
                    : value?.phase === "error"
                      ? { status: "error" as const, message: value.message }
                      : {
                            status: verityHarness.entry.session
                                ? ("disconnected" as const)
                                : ("connecting" as const),
                            message: verityHarness.entry.session
                                ? "The local Verity Harness is disconnected."
                                : "Connecting to the local Verity Harness.",
                        };
            verityHarness.entry = { ...verityHarness.entry, ...unavailable };
            publish();
            return;
        }
        const starting = verityHarness.connection?.starting() === true;
        const failure = starting ? undefined : verityHarness.connection?.failure();
        verityHarness.entry = {
            ...verityHarness.entry,
            ...(failure
                ? { status: "error" as const, message: failure }
                : starting
                  ? { status: "connecting" as const, message: "Verity Harness is starting." }
                  : verityHarness.entry.session
                    ? connectionRead(verityHarness, verityHarness.entry.session.connection.get())
                    : {
                          status: "connecting" as const,
                          message: "Connecting to this Verity Harness.",
                      }),
            // The version the daemon itself last reported over this window's
            // connection wins: a daemon restarted behind the same endpoint is
            // read again there, while the host's figure is from when it
            // connected. The host's stands in only until the daemon has said.
            version: verityHarness.entry.session?.connection.get().version ?? target.verityHarnessVersion,
        };
        const base = target.verityHarnessHttpUrl.replace(/\/$/u, "");
        if (verityHarness.url !== base) {
            rosterUnsubscribe?.();
            roster?.[Symbol.dispose]();
            const client = new VerityHarnessClient({
                endpoint: base,
                token: "verity-local-capability",
            });
            connectionOpen(verityHarness, client, base);
            roster = verityHarnessConnectionsStoreCreate(
                client,
                verityHarness.connection!.sync,
                connectionsPersistence,
            );
            const rosterReconcile = (): void => {
                const membership = roster!.get();
                // A local restart takes the daemon down and brings it back with an
                // empty registry for a beat. Pruning against that would collapse
                // the rail and unmount every remote workspace, so known remotes
                // are held through it and reconciled once the daemon reports its
                // real membership again.
                const localRestarting = deps.localRestarting?.() === true;
                for (const [id, remote] of remotes) {
                    if (membership.items.some((item) => item.id === id)) continue;
                    if (localRestarting) continue;
                    connectionClose(remote);
                    remotes.delete(id);
                }
                for (const item of membership.items) {
                    if (!item.remoteId) continue;
                    let remote = remotes.get(item.id);
                    if (!remote) {
                        remote = {
                            entry: {
                                id: item.id,
                                remoteId: item.remoteId,
                                ...(item.organizationId === undefined
                                    ? {}
                                    : { organizationId: item.organizationId }),
                                label: item.name,
                                bots: [],
                                botsCreating: [],
                                projects: [],
                                projectsStatus: "loading",
                                projectAdd: PROJECT_ADD_IDLE,
                                subtaskFailures: NO_SUBTASK_FAILURES,
                                tasks: NO_TASKS,
                                taskFailures: NO_TASK_FAILURES,
                                status: "connecting",
                            },
                        };
                        remotes.set(item.id, remote);
                        connectionOpen(
                            remote,
                            client.connection(item.remoteId),
                            `${base}/connections/${item.remoteId}`,
                        );
                    } else if (
                        remote.entry.label !== item.name ||
                        remote.entry.organizationId !== item.organizationId
                    ) {
                        const { organizationId: _previous, ...entry } = remote.entry;
                        remote.entry = {
                            ...entry,
                            label: item.name,
                            ...(item.organizationId === undefined
                                ? {}
                                : { organizationId: item.organizationId }),
                        };
                    }
                }
                publish();
            };
            rosterUnsubscribe = roster.subscribe(rosterReconcile);
            // The membership last confirmed is opened now, before the daemon is asked again.
            rosterReconcile();
        }
        publish();
    };

    return {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            if (listeners.size === 1) {
                runtimeUnsubscribe = runtime.subscribe(localReconcile);
                localReconcile();
            }
            return () => {
                listeners.delete(listener);
                if (listeners.size > 0) return;
                runtimeUnsubscribe?.();
                runtimeUnsubscribe = undefined;
                rosterUnsubscribe?.();
                rosterUnsubscribe = undefined;
                roster?.[Symbol.dispose]();
                roster = undefined;
                for (const remote of remotes.values()) connectionClose(remote);
                remotes.clear();
                connectionClose(verityHarness);
                snapshot = { verityHarnesss: [] };
            };
        },
        verityHarnessActivate(id) {
            roster?.connectionSelect(id);
        },
        verityHarnessReorder(id, afterId) {
            roster?.connectionReorder(id, afterId);
        },
    };
}
