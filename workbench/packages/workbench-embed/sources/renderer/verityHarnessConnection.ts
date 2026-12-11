import type { AppVerityHarnessSetup } from "workbench-app";
import {
    connectVerityHarness,
    describeServerCompatibility,
    VerityHarnessClient,
    verityHarnessWorkspaceClientCreate,
    verityHarnessClockStoreCreate,
    verityHarnessDebugLogStoreCreate,
    verityHarnessWorkspaceStoreCreate,
    verityHarnessConversationRetentionFor,
    verityHarnessOnboardingStoreCreate,
    verityHarnessMobileConnectorStoreCreate,
    welcomeStoreCreate,
    type WelcomeStore,
    type VerityHarnessOnboardingStore,
    VerityHarnessApiError,
    type MutationRejectedDelta,
    type VerityHarnessWorkspaceClient,
    type VerityHarnessActivity,
    type VerityHarnessClockStore,
    type VerityHarnessCloudHost,
    type VerityHarnessCloudStore,
    type VerityHarnessTeamsStore,
    type VerityHarnessConnection,
    type VerityHarnessConnectionSnapshot,
    type VerityHarnessConnectionStore,
    type VerityHarnessDebugLogInput,
    type VerityHarnessDebugLogStore,
    type VerityHarnessHost,
    type VerityHarnessIntegrationStore,
    type VerityHarnessMobileConnectorStore,
    type VerityHarnessInstructionsStore,
    type VerityHarnessModelPreferencePersistence,
    type VerityHarnessModelStore,
    type VerityHarnessProfileStore,
    type VerityHarnessProviderUsageStore,
    type VerityHarnessProvidersStore,
    type VerityHarnessVoiceSettingsStore,
    type VerityHarnessSecurityPolicyStore,
    type VerityHarnessSecretsStore,
    type VerityHarnessArtifacts,
    type VerityHarnessSurfaces,
    type VerityHarnessSpacesStore,
    type VerityHarnessSessionLocation,
    type VerityHarnessWorkspaceMemoryDocument,
    type VerityHarnessWorkspaceMemoryPersistence,
    type VerityHarnessWorkspaceStore,
    type ServerCompatibility,
    type TerminalColorScheme,
} from "workbench-state";
import { imageCropOpen } from "workbench-ui";
import { desktopViewPreferencesPersistence } from "./desktopViewPreferences";
import { verityHarnessCatalogSourceCreate } from "./verityHarnessCatalogSource";
import { verityHarnessHostServicesCreate } from "./verityHarnessHostServices";
import { verityHarnessProfileSourceCreate } from "./verityHarnessProfileSource";
import { verityHarnessTranscriptConnectCreate } from "./verityHarnessTranscriptSource";
import { verityHarnessUsageSourceCreate } from "./verityHarnessUsageSource";

export interface VerityHarnessProtocolMismatch {
    readonly message: string;
}

function protocolMismatchOf(
    compatibility: ServerCompatibility,
): VerityHarnessProtocolMismatch | undefined {
    if (compatibility.status === "checking" || compatibility.status === "compatible")
        return undefined;
    return {
        message: describeServerCompatibility(compatibility),
    };
}

const WORKSPACE_MEMORY_PREFIX = "verity.verity-harness.workspace-memory.v1:";
const RETRY_MS = 1_000;
const PRELOADED_SESSIONS = 12;

function workspaceMemoryPersistence(verityHarnessId: string): VerityHarnessWorkspaceMemoryPersistence {
    const key = `${WORKSPACE_MEMORY_PREFIX}${verityHarnessId}`;
    return {
        read() {
            try {
                const value = localStorage.getItem(key);
                return value ? (JSON.parse(value) as VerityHarnessWorkspaceMemoryDocument) : undefined;
            } catch {
                return undefined;
            }
        },
        write(document) {
            try {
                localStorage.setItem(key, JSON.stringify(document));
            } catch {
                // Storage-denied windows retain the in-memory store for this run.
            }
        },
    };
}

export interface VerityHarnessSession {
    readonly welcome: WelcomeStore;
    readonly onboarding: VerityHarnessOnboardingStore;
    readonly connection: VerityHarnessConnectionStore;
    readonly cloud: () => VerityHarnessCloudStore;
    readonly teams: () => VerityHarnessTeamsStore;
    readonly debugLog: VerityHarnessDebugLogStore;
    readonly host: VerityHarnessHost;
    readonly models: VerityHarnessModelStore;
    readonly verityIntegration: () => VerityHarnessIntegrationStore;
    /** Phones paired directly with this Verity Harness, and the pairing that adds one. */
    readonly mobileConnector: () => VerityHarnessMobileConnectorStore;
    readonly profile: () => VerityHarnessProfileStore | undefined;
    readonly providerUsage: VerityHarnessProviderUsageStore | undefined;
    readonly providers: VerityHarnessProvidersStore;
    readonly voiceSettings: VerityHarnessVoiceSettingsStore;
    readonly taskSettings: () => import("workbench-state").VerityHarnessTaskSettingsStore;
    readonly surfaceSettings: () => import("workbench-state").VerityHarnessSurfaceSettingsStore;
    readonly workspace: VerityHarnessWorkspaceStore;
    readonly instructions: VerityHarnessInstructionsStore;
    readonly securityPolicy: VerityHarnessSecurityPolicyStore;
    readonly secrets: () => VerityHarnessSecretsStore;
    /** This Verity Harness's published artifacts, materialized as their surfaces open. */
    readonly artifacts: VerityHarnessArtifacts;
    /** This Verity Harness's shared Surfaces, such as todo lists, materialized as they open. */
    readonly surfaces: VerityHarnessSurfaces;
    /** The redesigned sidebar, read once something subscribes to it. */
    readonly spaces: VerityHarnessSpacesStore;
    readonly clock: VerityHarnessClockStore;
}

export interface VerityHarnessSessionDeps {
    readonly conversationOpen: (location: VerityHarnessSessionLocation) => void;
    readonly groupOpen: (groupId: string) => void;
    /**
     * Takes a group gone from the host's catalog out of this window's
     * navigation. Every remembered place inside it goes too, so no Back returns
     * to a row that no longer exists.
     */
    readonly groupForget: (groupId: string) => void;
    /** Takes bot subtasks the host stopped listing out of this window's navigation. */
    readonly subtasksForget: (
        removed: readonly VerityHarnessSessionLocation[],
        open: VerityHarnessSessionLocation | undefined,
    ) => void;
    /** A reader-initiated act this connection's workspace finished. */
    readonly activity?: (activity: VerityHarnessActivity) => void;
    /**
     * A top-level session on this connection finished a turn. Delegated
     * subagent runs never arrive here; whether the window says anything about
     * it is the owner's to decide.
     */
    readonly sessionFinished?: (sessionId: string) => void;
    /** Announces that this connection's session is ready or has been replaced. */
    readonly changed: () => void;
    readonly unavailable?: (error: unknown) => void;
    readonly compatibility?: (mismatch: VerityHarnessProtocolMismatch | undefined) => void;
}

export interface VerityHarnessConnectionHandle {
    readonly setup: AppVerityHarnessSetup | undefined;
    readonly sync: import("workbench-state").VerityHarnessSync;
    get(): VerityHarnessSession | undefined;
    /**
     * Why this connection has nothing to hand over, when that is a failure. A
     * daemon that is merely still starting is not one: see `starting`.
     */
    failure(): string | undefined;
    /** The daemon is up and has said it is not finished starting yet. */
    starting(): boolean;
    dispose(): void;
}

/**
 * Whether the daemon refused because it has not finished starting.
 *
 * Verity Harness has its own word for this and sends it: `not_initialized` means the
 * daemon is up, listening, and not ready to answer for its contents yet. That is
 * a startup, not a failure, and reading it from the code the daemon sends is the
 * whole of the test — the sentence beside it is for people, and matching on it
 * would make Verity Harness's boot depend on Verity Harness's wording.
 *
 * The chain is walked because the refusal reaches here wrapped: a catalog read
 * fails as a `UserError` carrying whatever actually refused as its cause.
 */
function daemonStarting(error: unknown): boolean {
    for (let current = error; current instanceof Error; current = current.cause) {
        if (current instanceof VerityHarnessApiError && current.code === "not_initialized")
            return true;
    }
    return false;
}

function snapshotsEqual(
    left: VerityHarnessConnectionSnapshot,
    right: VerityHarnessConnectionSnapshot,
): boolean {
    return (
        left.connection === right.connection &&
        left.daemon === right.daemon &&
        left.version === right.version &&
        left.message === right.message &&
        left.attempt === right.attempt &&
        left.admitting === right.admitting
    );
}

/** The product version the daemon last reported in its own health. */
function daemonVersionOf(connection: VerityHarnessConnection): string | undefined {
    const compatibility = connection.compatibility();
    return compatibility.status === "checking" ? undefined : compatibility.serverVersion;
}

/**
 * Projects the connection's managed update-feed lifecycle into the host
 * availability store. It opens no transport of its own: `/health` remains the
 * one startup gate inside `connectVerityHarness`, and the shared client owns
 * reconnect state. The version is the one the connection last read from the
 * daemon itself, which it reads again whenever a replacement starts answering.
 */
function streamConnectionStoreCreate(connection: VerityHarnessConnection): {
    readonly store: VerityHarnessConnectionStore;
    /** The connection read the daemon's health again. */
    readonly versionChanged: () => void;
} {
    const listeners = new Set<() => void>();
    const versioned = (
        next: Omit<VerityHarnessConnectionSnapshot, "version">,
    ): VerityHarnessConnectionSnapshot => {
        const version = daemonVersionOf(connection);
        return version === undefined ? next : { ...next, version };
    };
    let snapshot = versioned({ attempt: 0, connection: "connecting", daemon: "unknown" });
    let sourceState: ReturnType<
        ReturnType<VerityHarnessConnection["connectGroups"]>["state"]
    >["connection"] = "connecting";
    let disposed = false;

    const publish = (state: Omit<VerityHarnessConnectionSnapshot, "version">): void => {
        const next = versioned(state);
        if (snapshotsEqual(snapshot, next)) return;
        snapshot = next;
        for (const listener of listeners) listener();
    };

    const source = connection.connectGroups({
        onChange: (_projects, state) => {
            const previous = sourceState;
            sourceState = state.connection;
            // The daemon's own word that it takes nothing new, from its drain
            // until a replacement admits work, carried through every state.
            const admitting = state.admitting === false ? { admitting: false as const } : {};
            if (state.connection === "live") {
                publish({ attempt: 0, connection: "connected", daemon: "ready", ...admitting });
                return;
            }
            if (state.connection === "connecting") {
                publish({ attempt: 0, connection: "connecting", daemon: "unknown", ...admitting });
                return;
            }
            const attempt =
                state.connection === "reconnecting" && previous !== "reconnecting"
                    ? snapshot.attempt + 1
                    : snapshot.attempt;
            publish({
                attempt,
                connection: "disconnected",
                daemon: "unknown",
                ...admitting,
                // A closed connection is a fact about this Verity Harness worth stating.
                // Reconnecting is not: the window's own header says the machine
                // is unreachable, and naming the transport that is retrying
                // tells a reader nothing they can act on.
                ...(state.connection === "closed"
                    ? { message: "This Verity Harness connection is closed." }
                    : {}),
            });
        },
        onError: (error) => {
            publish({
                attempt: Math.max(1, snapshot.attempt),
                connection: "disconnected",
                daemon: "unknown",
                ...(snapshot.admitting === false ? { admitting: false as const } : {}),
                message: error instanceof Error ? error.message : String(error),
            });
        },
    });

    const store: VerityHarnessConnectionStore = {
        get: () => snapshot,
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        retry: () => connection.retry(),
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            source.close();
            listeners.clear();
        },
    };
    return {
        store,
        versionChanged: () => {
            if (!disposed) publish(snapshot);
        },
    };
}

/**
 * Opens the local daemon's Verity Harness connection and composes its live product
 * state with the small set of services that remain owned by the desktop host.
 */
export function verityHarnessConnectionOpen(input: {
    /** The local desktop pairs Verity Harness Mobile through the guided setup. */
    readonly guidedMobileSetup?: boolean;
    /**
     * Whether product stores wait for the member's profile. A remote Verity Harness
     * Agent may be a team that authorizes nothing else until one exists; the
     * machine's own Verity Harness is solo and never asks for one.
     */
    readonly memberProfileRequired: boolean;
    readonly readLegacyCli?: () => Promise<
        import("workbench-state").VerityTerminalCliInspection
    >;
    readonly resetLegacyCli?: (
        request: import("workbench-state").VerityTerminalCliResetRequest,
    ) => Promise<import("workbench-state").VerityTerminalCliResetOutcome>;
    readonly cloudHost: VerityHarnessCloudHost;
    readonly host: VerityHarnessHost;
    readonly deps: VerityHarnessSessionDeps;
    readonly modelPreferencePersistence: VerityHarnessModelPreferencePersistence;
    readonly verityHarnessId: string;
    /**
     * Where the daemon answers. The proxy forwards the daemon's own `/v0`
     * namespace as it stands, so this one origin serves the protocol client,
     * the catalog, and the desktop-local host routes alike.
     */
    readonly verityHarnessHttpUrl: string;
    readonly client?: VerityHarnessClient;
    readonly hostServicesUrl?: string;
    /** Whether this computer's USB devices and ports can be bridged to this Verity Harness. */
    readonly deviceBridges?: boolean;
    /**
     * The window's appearance right now, read again for every terminal this
     * connection opens. A terminal is started in it and keeps it afterwards.
     */
    readonly terminalColorScheme: () => TerminalColorScheme;
}): VerityHarnessConnectionHandle {
    let disposed = false;
    let session: VerityHarnessSession | undefined;
    let sessionConnection: ReturnType<typeof streamConnectionStoreCreate> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let compatibilityFailure: string | undefined;
    let catalogFailure: string | undefined;
    let catalogStarting = false;
    const { store: debugLog, writer: debugLogWriter } = verityHarnessDebugLogStoreCreate();
    const debugEntry = (entry: VerityHarnessDebugLogInput): void => debugLogWriter.entryAppend(entry);
    debugEntry({
        detail: JSON.stringify({ verityHarnessHttpUrl: input.verityHarnessHttpUrl }, null, 2),
        level: "info",
        message: "Opening local Verity Harness connection",
        source: "connection",
    });
    const directClient =
        input.client ??
        new VerityHarnessClient({
            endpoint: input.verityHarnessHttpUrl,
            token: "verity-local-capability",
        });
    const mutationListeners = new Set<(rejection: MutationRejectedDelta) => void>();
    const agentConnection: VerityHarnessConnection = connectVerityHarness({
        client: directClient,
        endpoint: input.verityHarnessHttpUrl,
        token: "verity-local-capability",
        memberProfileRequired: input.memberProfileRequired,
        // Read ahead the sessions most likely opened next, so a first open, of a remote's
        // session above all, shows its transcript instead of a loading line.
        preloadedSessions: PRELOADED_SESSIONS,
        onDebugEntry: debugEntry,
        onMutationRejected: (rejection) => {
            for (const listener of mutationListeners) listener(rejection);
        },
        onCompatibilityChange: (compatibility) => {
            if (disposed) return;
            const mismatch = protocolMismatchOf(compatibility);
            compatibilityFailure = mismatch?.message;
            // A replacement daemon reports its own version here, and Settings
            // follows the daemon this window is connected to.
            sessionConnection?.versionChanged();
            input.deps.compatibility?.(mismatch);
            input.deps.changed();
        },
        onTopLevelSessionFinished: (sessionId) => {
            if (!disposed) input.deps.sessionFinished?.(sessionId);
        },
    });
    const profile = verityHarnessProfileSourceCreate(directClient, agentConnection.sync, () => {
        if (!session) agentConnection.retry();
    });
    const catalogSource = verityHarnessCatalogSourceCreate(agentConnection, input.verityHarnessHttpUrl);
    // The Switchyard host's own services live under `<origin>/host/*`, apart from the engine's `/v0/*`.
    const hostServices = verityHarnessHostServicesCreate(
        input.hostServicesUrl ?? `${input.verityHarnessHttpUrl.replace(/\/$/u, "")}/host`,
    );
    // ponytail: the Switchyard does first-run setup; the welcome counts as read and there is no
    // phone to pair, so the engine's onboarding state only gates loading the workspace.
    const welcome = welcomeStoreCreate({
        read: () => ({ welcomeAcknowledged: true }),
        write: () => undefined,
    });
    const clock = verityHarnessClockStoreCreate();
    const onboarding = verityHarnessOnboardingStoreCreate(directClient, agentConnection.sync, {
        setupActive: false,
        mobileSkipped: true,
    });
    const client: VerityHarnessWorkspaceClient = verityHarnessWorkspaceClientCreate({
        client: directClient,
        cloudHost: input.cloudHost,
        readLegacyCli: input.readLegacyCli,
        resetLegacyCli: input.resetLegacyCli,
        connection: agentConnection,
        hostServices,
        modelPreferencePersistence: input.modelPreferencePersistence,
        workspaceMemoryPersistence: workspaceMemoryPersistence(input.verityHarnessId),
        catalogSource,
        profileActions: profile.actions,
        profilePhotoCodec: { open: imageCropOpen },
        profileSource: profile.source,
        providerUsageSource: verityHarnessUsageSourceCreate(directClient, agentConnection.sync),
        transcriptConnect: verityHarnessTranscriptConnectCreate(agentConnection),
        transcriptPrefetch: (sessionId) => agentConnection.prefetchSession(sessionId),
        connectMutationSubscribe: (listener) => {
            mutationListeners.add(listener);
            return () => mutationListeners.delete(listener);
        },
        terminalColorScheme: input.terminalColorScheme,
        // Chromium's own viewer shows a PDF inline when this window has one;
        // anything else is offered as a download.
        artifactDocumentInline: (mimeType) =>
            mimeType === "application/pdf" && navigator.pdfViewerEnabled,
    });
    // Keep account authentication subscribed for this connection's lifetime so
    // browser callbacks are handled even when Settings is closed or reloading.
    const cloudStore = client.cloud();
    const profileStore = client.profile();
    const accountKeepWarm: (() => void)[] = [];
    const setup: AppVerityHarnessSetup | undefined = profileStore
        ? {
              welcome,
              onboarding,
              profile: profileStore,
              clock,
              retry: () => agentConnection.retry(),
          }
        : undefined;

    let workspace: VerityHarnessWorkspaceStore | undefined;
    let workspaceKeepWarm: (() => void) | undefined;
    let modelsLoading = false;
    const modelsLoad = (): void => {
        retry = undefined;
        const startup = onboarding.get();
        if (
            disposed ||
            session ||
            modelsLoading ||
            !startup.available ||
            !startup.state ||
            (input.memberProfileRequired &&
                !startup.state.completed &&
                !startup.state.steps.profile.done) ||
            startup.error
        )
            return;
        // This is the first authorized opportunity to load the workspace — for
        // a team member, once their profile exists. Warm its empty state and
        // bot catalog alongside models, while onboarding is still on the steps
        // before first-project setup.
        if (!workspace) {
            workspace = verityHarnessWorkspaceStoreCreate(client, {
                host: input.host,
                viewPreferences: desktopViewPreferencesPersistence(input.verityHarnessId),
                // How many conversations just left this window keeps mounted is a
                // property of the machine it runs on, which only the browser can say.
                conversationRetention: verityHarnessConversationRetentionFor(
                    (navigator as Navigator & { readonly deviceMemory?: number }).deviceMemory,
                ),
                output: (event) => {
                    switch (event.type) {
                        case "conversationOpenRequested":
                            input.deps.conversationOpen(event.location);
                            return;
                        case "groupOpenRequested":
                            input.deps.groupOpen(event.groupId);
                            return;
                        case "addressedGroupRemoved":
                            input.deps.groupForget(event.groupId);
                            return;
                        case "subtasksRemoved":
                            input.deps.subtasksForget(event.removed, event.open);
                            return;
                        case "activityRecorded":
                            input.deps.activity?.(event.activity);
                            return;
                    }
                },
            });
            workspaceKeepWarm = workspace.subscribe(() => undefined);
        }
        const preparedWorkspace = workspace;
        modelsLoading = true;
        debugEntry({
            level: "info",
            message: "Loading model catalog",
            source: "catalog",
        });
        void client.models.load().then(
            (modelSnapshot) => {
                modelsLoading = false;
                if (disposed) return;
                accountKeepWarm.push(cloudStore.subscribe(() => undefined));
                debugEntry({
                    detail: JSON.stringify(
                        {
                            models: modelSnapshot.catalog.providers.reduce(
                                (count, provider) => count + provider.models.length,
                                0,
                            ),
                            providers: modelSnapshot.catalog.providers.length,
                        },
                        null,
                        2,
                    ),
                    level: "info",
                    message: "Model catalog loaded",
                    source: "catalog",
                });
                sessionConnection = streamConnectionStoreCreate(agentConnection);
                session = {
                    welcome,
                    onboarding,
                    cloud: () => cloudStore,
                    teams: () => client.teams(),
                    connection: sessionConnection.store,
                    debugLog,
                    host: input.host,
                    verityIntegration: () => client.verityIntegration(),
                    mobileConnector: () => client.mobileConnector(),
                    models: client.models,
                    profile: () => profileStore,
                    providerUsage: client.providerUsage(),
                    providers: client.providers(),
                    voiceSettings: client.voiceSettings(),
                    taskSettings: () => client.taskSettings(),
                    surfaceSettings: () => client.surfaceSettings(),
                    workspace: preparedWorkspace,
                    instructions: client.instructions(),
                    securityPolicy: client.securityPolicy(),
                    secrets: () => client.secrets(),
                    artifacts: client.artifacts(),
                    surfaces: client.surfaces(),
                    clock,
                    spaces: client.spaces(),
                };
                debugEntry({
                    level: "info",
                    message: "Verity Harness product stores materialized",
                    source: "sync",
                });
                catalogFailure = undefined;
                catalogStarting = false;
                input.deps.changed();
                // The directory now owns the live workspace subscription.
                workspaceKeepWarm?.();
                workspaceKeepWarm = undefined;
            },
            (error: unknown) => {
                modelsLoading = false;
                if (disposed) return;
                // A daemon that is still starting is the ordinary first seconds
                // of a cold machine, not a fault: it is reported as the wait it
                // is, at the level a wait belongs, and the same retry brings the
                // catalog in as soon as the daemon will answer for it.
                const starting = daemonStarting(error);
                debugEntry({
                    detail: error instanceof Error ? (error.stack ?? error.message) : String(error),
                    level: starting ? "info" : "error",
                    message: starting
                        ? `Verity Harness is still starting; asking again in ${RETRY_MS} ms`
                        : `Model catalog failed; retrying in ${RETRY_MS} ms`,
                    source: "catalog",
                });
                catalogStarting = starting;
                catalogFailure = starting
                    ? undefined
                    : error instanceof Error && error.message
                      ? error.message
                      : "Verity Harness could not read this Verity Harness's model catalog.";
                if (!starting) input.deps.unavailable?.(error);
                input.deps.changed();
                retry = setTimeout(modelsLoad, RETRY_MS);
            },
        );
    };
    accountKeepWarm.push(
        onboarding.subscribe(() => {
            if (!retry) modelsLoad();
            if (!session) input.deps.changed();
        }),
        ...(profileStore ? [profileStore.subscribe(() => undefined)] : []),
    );

    return {
        setup,
        get: () => session,
        sync: agentConnection.sync,
        failure: () =>
            compatibilityFailure ??
            (session ? undefined : (catalogFailure ?? onboarding.get().error)),
        starting: () => !session && catalogStarting,
        dispose() {
            if (disposed) return;
            debugEntry({
                level: "info",
                message: "Disposing local Verity Harness connection",
                source: "connection",
            });
            disposed = true;
            if (retry) clearTimeout(retry);
            workspaceKeepWarm?.();
            workspace?.[Symbol.dispose]();
            if (session) {
                session.connection[Symbol.dispose]();
                session = undefined;
                sessionConnection = undefined;
            }
            for (const unsubscribe of accountKeepWarm) unsubscribe();
            onboarding[Symbol.dispose]();
            client[Symbol.dispose]();
            clock[Symbol.dispose]();
            mutationListeners.clear();
            agentConnection.close();
        },
    };
}
