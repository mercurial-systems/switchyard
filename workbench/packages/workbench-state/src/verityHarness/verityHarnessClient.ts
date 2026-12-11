import type {
    TerminalColorScheme,
    TerminalDriverCreate,
} from "../modules/terminal/terminalState.js";
import type { VerityHarnessClient } from "@verity-harness/client";
import { verityHarnessProjectAddError } from "./verityHarnessProjectRegistration.js";
import {
    verityHarnessFileLinkWorkspaceResolve,
    type VerityHarnessFileLinkTarget,
} from "./verityHarnessFileLink.js";
import {
    verityHarnessAgentIdentitySourceCreate,
    type VerityHarnessAgentIdentitySource,
} from "./verityHarnessAgentIdentities.js";
import type { MutationRejectedDelta } from "../verityHarnessConnection/index.js";
import type { VerityHarnessConnection } from "../verityHarnessConnection/index.js";
import {
    verityHarnessTerminalOpen,
    type VerityHarnessTerminalHandle,
} from "./verityHarnessTerminalStore.js";
import {
    verityHarnessChatStoreCreate,
    type VerityHarnessChatDeps,
    type VerityHarnessChatOutput,
    type VerityHarnessChatStore,
    type VerityHarnessChatTranscriptConnect,
} from "./verityHarnessChatStore.js";
import {
    verityHarnessSessionListStoreCreate,
    type VerityHarnessSessionCatalogSource,
    type VerityHarnessSessionListOutput,
    type VerityHarnessSessionListStore,
} from "./verityHarnessSessionListStore.js";
import type { VerityHarnessHostServices } from "./verityHarnessHostServices.js";
import {
    verityHarnessChangedFileProject,
    verityHarnessModelCatalogProject,
    verityHarnessTextDecodeBase64,
    verityHarnessTextEncodeBase64,
} from "./verityHarnessProject.js";
import type {
    VerityHarnessChangedFileDocument,
    VerityHarnessFileSearchResult,
    VerityHarnessGitChangedFile,
    VerityHarnessGroupId,
    VerityHarnessOpenInTarget,
    VerityHarnessOpenInTargets,
    VerityHarnessWorkspaceFileBytes,
    VerityHarnessWorkspaceFileDocument,
    VerityHarnessWorkspaceFileTreePage,
    VerityHarnessModelCatalog,
    VerityHarnessProjectId,
    VerityHarnessSessionId,
} from "./verityHarnessTypes.js";
import { verityHarnessModelStoreCreate, type VerityHarnessModelStore } from "./verityHarnessModelStore.js";
import type { VerityHarnessModelPreferencePersistence } from "./verityHarnessModelStore.js";
import {
    verityHarnessTaskSettingsStoreCreate,
    type VerityHarnessTaskSettingsStore,
} from "./verityHarnessTaskSettingsStore.js";
import {
    verityHarnessSurfaceSettingsStoreCreate,
    type VerityHarnessSurfaceSettingsStore,
} from "./verityHarnessSurfaceSettingsStore.js";
import {
    verityHarnessWorkspaceMemoryStoreCreate,
    type VerityHarnessWorkspaceMemoryPersistence,
    type VerityHarnessWorkspaceMemoryStore,
} from "./verityHarnessWorkspaceMemory.js";
import {
    verityHarnessInboxStoreCreate,
    type VerityHarnessInboxSource,
    type VerityHarnessInboxStore,
} from "./verityHarnessInboxStore.js";
import {
    verityHarnessInstructionsStoreCreate,
    type VerityHarnessInstructionsStore,
} from "./verityHarnessInstructionsStore.js";
import {
    verityHarnessSecurityPolicyStoreCreate,
    type VerityHarnessSecurityPolicyStore,
} from "./verityHarnessSecurityPolicyStore.js";
import {
    verityHarnessSecretsStoreCreate,
    type VerityHarnessSecretsStore,
} from "./verityHarnessSecretsStore.js";
import {
    verityHarnessProviderUsageStoreCreate,
    type VerityHarnessProviderUsageSource,
    type VerityHarnessProviderUsageStore,
} from "./verityHarnessProviderUsageStore.js";
import {
    verityHarnessProfileStoreCreate,
    type VerityHarnessProfileActions,
    type VerityHarnessProfileSource,
    type VerityHarnessProfileStore,
} from "./verityHarnessProfileStore.js";
import type { VerityHarnessProfilePhotoCodec } from "./verityHarnessProfilePhoto.js";
import {
    verityHarnessProvidersStoreCreate,
    type VerityHarnessProvidersStore,
} from "./verityHarnessProvidersStore.js";
import {
    verityHarnessVoiceSettingsStoreCreate,
    type VerityHarnessVoiceSettingsStore,
} from "./verityHarnessVoiceSettingsStore.js";
import {
    verityHarnessIntegrationStoreCreate,
    type VerityHarnessIntegrationStore,
} from "./verityHarnessIntegrationStore.js";
import {
    verityHarnessMobileConnectorStoreCreate,
    type VerityHarnessMobileConnectorStore,
} from "./verityHarnessMobileConnectorStore.js";
import {
    verityHarnessCloudStoreCreate,
    type VerityHarnessCloudHost,
    type VerityHarnessCloudStore,
} from "./verityHarnessCloudStore.js";
import { verityHarnessTeamsStoreCreate, type VerityHarnessTeamsStore } from "./verityHarnessTeamsStore.js";
import { verityHarnessArtifactsCreate, type VerityHarnessArtifacts } from "../artifacts/artifacts.js";
import { verityHarnessSurfaceChatGroupsCreate } from "../surfaces/surfaceChatGroups.js";
import { verityHarnessSurfacesCreate, type VerityHarnessSurfaces } from "../surfaces/surfaces.js";
import { verityHarnessSpacesStoreCreate, type VerityHarnessSpacesStore } from "../spaces/spacesStore.js";
import {
    verityHarnessDeviceBridgesStoreCreate,
    type VerityHarnessDeviceBridgesStore,
} from "./verityHarnessDeviceBridgesStore.js";
import {
    verityHarnessDeviceBridgeSupportStoreCreate,
    type VerityHarnessDeviceBridgeSupportStore,
} from "./verityHarnessDeviceBridgeSupportStore.js";
import {
    verityHarnessToolMediaDocumentStoreCreate,
    type VerityHarnessToolMediaDocumentStore,
} from "./verityHarnessToolMediaDocumentStore.js";

/** A disposable view lease on one retained session chat store. */
export interface VerityHarnessChatHandle {
    readonly store: VerityHarnessChatStore;
    [Symbol.dispose](): void;
}

/** One daemon hint that says which workspace files must be read again. */
export interface VerityHarnessWorkspaceFilesChanged {
    readonly groupId: VerityHarnessGroupId;
    /** Relative paths, or `null` when every materialized path may have changed. */
    readonly paths: readonly string[] | null;
}

export interface VerityHarnessWorkspaceClient {
    /** One model/capability/default/last-used authority for this daemon connection. */
    readonly models: VerityHarnessModelStore;
    /**
     * What this Verity Harness remembers between runs: each group's tabs and which sessions
     * have unseen finished work. Shared by the list and the workspace so both
     * read and write the one document the host persists.
     */
    readonly memory: VerityHarnessWorkspaceMemoryStore;
    /** Loads the model catalog once, then answers with the current one `models` follows. */
    catalogRead(): Promise<VerityHarnessModelCatalog>;
    /** The single session-list store; materialized on first access. */
    sessionList(): VerityHarnessSessionListStore;
    /**
     * The single inbox store for this Verity Harness: every question its agents are waiting
     * on. Materialized on first access and shared, because the sidebar's pending
     * count and the open inbox are the same queue seen twice. Unavailable when the
     * host supplied no question feed, so a surface can say so instead of showing
     * an inbox that is empty for the wrong reason.
     */
    inbox(): VerityHarnessInboxStore | undefined;
    /**
     * The single provider-usage store for this Verity Harness: how much of each account's
     * plan its agents have spent. Materialized on first access and shared, so a
     * second surface reading the same accounts costs no extra daemon reads.
     * Unavailable when the host supplied no usage feed, so a surface can say the
     * machine does not report usage rather than showing an account list that is
     * empty for the wrong reason.
     */
    providerUsage(): VerityHarnessProviderUsageStore | undefined;
    /** The installation-wide Verity Harness Mobile connection, materialized on first access. */
    verityIntegration(): VerityHarnessIntegrationStore;
    /** Phones paired directly with this Verity Harness, and the pairing that adds one. */
    mobileConnector(): VerityHarnessMobileConnectorStore;
    /** The installation-wide WorkOS account, materialized on first access. */
    cloud(): VerityHarnessCloudStore;
    /** WorkOS organizations shown as teams, on agents that support the organization API. */
    teams(): VerityHarnessTeamsStore;
    /** The one host-owned identity work is authored as. */
    profile(): VerityHarnessProfileStore | undefined;
    /**
     * Which model providers this Verity Harness will use, as the Providers settings
     * category reads and changes them. Materialized on first access and shared;
     * every configuration the daemon confirms through it also replaces the
     * catalog `models` holds, so a provider switched off stops being offered.
     */
    providers(): VerityHarnessProvidersStore;
    /**
     * The voice controller and prompt this machine's calls start with, as the
     * Voice settings read and change them. Materialized on first access and
     * shared, so every settings window edits the same prompt draft.
     */
    voiceSettings(): VerityHarnessVoiceSettingsStore;
    /** The authenticated person's task autojoin preference, materialized on first access. */
    taskSettings(): VerityHarnessTaskSettingsStore;
    /** The authenticated person's Surface autojoin preference, materialized on first access. */
    surfaceSettings(): VerityHarnessSurfaceSettingsStore;
    /**
     * This Verity Harness's own machine-wide instructions, as one editable document.
     * Materialized on first access and shared, so the settings window and
     * anything else showing them are looking at the same draft.
     */
    instructions(): VerityHarnessInstructionsStore;
    /** This Verity Harness's machine-wide permission-review policy, as one editable document. */
    securityPolicy(): VerityHarnessSecurityPolicyStore;
    /** Global write-only environment bundles, materialized while Settings reads them. */
    secrets(): VerityHarnessSecretsStore;
    /**
     * This Verity Harness's published artifacts: the catalog, the list beside a
     * chat, and the viewer. Materialized on first access; a daemon too old to
     * have artifacts says so through each surface's availability.
     */
    artifacts(): VerityHarnessArtifacts;
    /**
     * This Verity Harness's Surfaces: the catalog, the reader's sidebar of it, and
     * each todo list. Materialized on first access; a daemon too old to have
     * Surfaces says so through the catalog's availability.
     */
    surfaces(): VerityHarnessSurfaces;
    /**
     * The reader's spaces sidebar: Verity Harness, the manager's flat sections, and
     * the batches it applied. Materialized on first access; a daemon from
     * before spaces says so through its availability.
     */
    spaces(): VerityHarnessSpacesStore;
    /**
     * The document a presented-file preview shows, read into memory for the
     * host's viewer. Materialized on first access and shared, since one
     * preview shows one document at a time.
     */
    toolMediaDocument(): VerityHarnessToolMediaDocumentStore;
    /**
     * One workspace's local bridges: USB devices, Bluetooth adapters, and ports
     * of this computer, reaching that workspace's machine. Materialized per
     * workspace on first access and kept, starting nothing until it is read.
     * Absent where the host has nothing to bridge, as for the Verity Harness that
     * runs on this computer.
     */
    deviceBridges(groupId: VerityHarnessGroupId): VerityHarnessDeviceBridgesStore | undefined;
    /**
     * Whether this Verity Harness serves local bridges, for the control that offers
     * them. Absent exactly where `deviceBridges` is.
     */
    deviceBridgeSupport(): VerityHarnessDeviceBridgeSupportStore | undefined;
    /** Reads one bounded page of one checkout directory. */
    workspaceFileTreeRead(
        groupId: VerityHarnessGroupId,
        path: string,
        cursor?: string,
    ): Promise<VerityHarnessWorkspaceFileTreePage>;
    /**
     * Searches one checkout for `@`-mention candidates. A pure query: the result
     * is transient composer typeahead and never enters a durable snapshot.
     */
    filesSearch(
        groupId: VerityHarnessGroupId,
        query: string,
        limit?: number,
    ): Promise<readonly VerityHarnessFileSearchResult[]>;
    /**
     * Reads one existing text file from a project/worktree checkout. A file
     * belongs to the checkout rather than to any conversation open over it, so
     * it is addressed by the group.
     */
    workspaceFileRead(
        groupId: VerityHarnessGroupId,
        path: string,
        signal?: AbortSignal,
    ): Promise<VerityHarnessWorkspaceFileDocument>;
    /** Follows file-change hints only while a workspace surface is materialized. */
    workspaceFilesSubscribe(
        listener: (change: VerityHarnessWorkspaceFilesChanged) => void,
    ): () => void;
    /**
     * Reads one workspace file as bytes, for showing it rather than editing it.
     * Makes no claim that the file is text, so an image or a video arrives whole.
     */
    workspaceFileBytesRead(
        groupId: VerityHarnessGroupId,
        path: string,
        signal?: AbortSignal,
    ): Promise<VerityHarnessWorkspaceFileBytes>;
    /**
     * The workspace a `verity-file:` link reads from, after the host has said
     * the agent or workspace it names is there and ready to be read. Rejects
     * with a `UserError` naming the reason when it is not.
     */
    fileLinkWorkspaceResolve(target: VerityHarnessFileLinkTarget): Promise<VerityHarnessGroupId>;
    /**
     * Where one HTML document of a checkout is served as a page, for a viewer
     * that renders the document rather than its source.
     */
    htmlPreviewOpen(groupId: VerityHarnessGroupId, path: string): Promise<string>;
    /**
     * Writes one existing text file back to its checkout, answering with the
     * identity the file now has. An accepted write is first-hand knowledge of
     * what the file says, so the surface that wrote it does not have to read it
     * back to find out.
     */
    workspaceFileWrite(
        groupId: VerityHarnessGroupId,
        path: string,
        content: string,
        expectedHash: string | null,
    ): Promise<{ readonly hash: string }>;
    /** Where a file the reader chose lives on this machine, when it lives anywhere. */
    attachmentSourcePath(file: File): string | undefined;
    /**
     * Whether an agent working in this group could open that path where it lies,
     * which is true exactly when its work happens on the reader's own machine.
     */
    attachmentSourceReachable(groupId: VerityHarnessGroupId, sourcePath: string): Promise<boolean>;
    /**
     * Copies an attached file into a project or worktree checkout by value,
     * answering with the path it landed on relative to that checkout.
     */
    attachmentWrite(
        groupId: VerityHarnessGroupId,
        name: string,
        content: string,
    ): Promise<{ readonly path: string }>;
    /**
     * Registers one folder on this Verity Harness's machine as a project and resolves with
     * the identity Verity Harness gave it. Nothing is started in it: a project is a folder
     * Verity Harness knows about, and a conversation in it is a separate decision.
     *
     * Verity Harness is authoritative for what may become a project and answers by
     * canonical path, so registering a folder it already holds returns the
     * project it already has rather than a second copy of it. A refusal arrives
     * as a displayable `UserError`.
     */
    projectAdd(path: string): Promise<VerityHarnessProjectId>;
    /** Applications this host can open a project or worktree directory in. */
    openInTargetsRead(): Promise<VerityHarnessOpenInTargets>;
    /**
     * Opens one project or worktree root in one of those applications, and makes
     * it the one this machine opened most recently.
     */
    openIn(groupId: VerityHarnessGroupId, target: VerityHarnessOpenInTarget): Promise<void>;
    /** Reads one changed text file from a project/worktree checkout. */
    changedFileRead(
        groupId: VerityHarnessGroupId,
        path: string,
        change: VerityHarnessGitChangedFile,
        signal?: AbortSignal,
    ): Promise<VerityHarnessChangedFileDocument>;
    /**
     * Acquires a retained chat store for one session. Concurrent and later
     * acquisitions share its messages and model state. Releasing the last lease
     * pauses this store's projection; the Verity Harness-wide SSE cache continues following
     * the session and catches the store up when it is acquired again. A bounded
     * recent-chat cache disposes released stores when the live-store limit is exceeded.
     */
    chat(sessionId: VerityHarnessSessionId): Promise<VerityHarnessChatHandle>;
    /** Loads a session ahead of a likely `chat` acquisition, so that one opens at once. Only a hint. */
    chatPrefetch(sessionId: VerityHarnessSessionId): void;
    /** Stops background synchronization for an archived chat; its store remains subject to the bounded cache. */
    chatArchive(sessionId: VerityHarnessSessionId): void;
    /** Lets a restored chat resume background synchronization when it is acquired again. */
    chatRestore(sessionId: VerityHarnessSessionId): void;
    /**
     * Opens one interactive terminal in a session's working directory. Unlike a
     * chat store these are not shared or reference-counted: two terminals in the
     * same session are two separate shells, which is the whole point of being able
     * to open more than one. Disposing the handle stops the remote terminal.
     */
    terminalOpen(sessionId: VerityHarnessSessionId): VerityHarnessTerminalHandle;
    [Symbol.dispose](): void;
}

export interface VerityHarnessWorkspaceClientDeps {
    /** The local desktop pairs Verity Harness Mobile through the guided setup. */
    readonly guidedMobileSetup?: boolean;
    /**
     * The connection's mobile connector, when its owner shares it with
     * onboarding. The owner disposes it; without one, the client makes its own.
     */
    readonly mobileConnector?: VerityHarnessMobileConnectorStore;
    readonly readLegacyCli?: () => Promise<
        import("./verityTerminalCli.js").VerityTerminalCliInspection
    >;
    readonly resetLegacyCli?: (
        request: import("./verityTerminalCli.js").VerityTerminalCliResetRequest,
    ) => Promise<import("./verityTerminalCli.js").VerityTerminalCliResetOutcome>;
    readonly client: VerityHarnessClient;
    readonly cloudHost: VerityHarnessCloudHost;
    readonly connection: VerityHarnessConnection;
    readonly hostServices: VerityHarnessHostServices;
    /** Stream-owned read authority for the project/workspace/session catalog. */
    readonly catalogSource: VerityHarnessSessionCatalogSource;
    /**
     * Stream-owned feed of the questions this Verity Harness's agents are waiting on.
     * Omitted leaves the inbox unavailable rather than empty.
     */
    readonly inboxSource?: VerityHarnessInboxSource;
    /**
     * Whether this host renders a document artifact of this media type inline,
     * such as a PDF where the window has a PDF viewer. Omitted offers every
     * document as its file.
     */
    readonly artifactDocumentInline?: (mimeType: string) => boolean;
    /**
     * Live feed of each provider account's plan usage. Omitted leaves usage
     * unavailable rather than empty.
     */
    readonly providerUsageSource?: VerityHarnessProviderUsageSource;
    /** Host-only profile read and mutation. Omitted on a node connection. */
    readonly profileSource?: VerityHarnessProfileSource;
    readonly profileActions?: VerityHarnessProfileActions;
    /** Opens and crops a picked profile photo; supplied with the profile by a host that has one. */
    readonly profilePhotoCodec?: VerityHarnessProfilePhotoCodec;
    /** Opens the core transcript stream for one materialized chat. */
    readonly transcriptConnect: VerityHarnessChatTranscriptConnect;
    /** Loads one session's transcript ahead of a likely open; see `chatPrefetch`. */
    readonly transcriptPrefetch?: (sessionId: VerityHarnessSessionId) => void;
    /** Maximum number of leased chat stores that may keep a live transcript subscription. */
    readonly maxLiveChatSubscriptions?: number;
    /** Terminal failures emitted by the shared Verity Harness mutation authority. */
    readonly connectMutationSubscribe: (
        listener: (rejection: MutationRejectedDelta) => void,
    ) => () => void;
    readonly sessionListOutput?: (event: VerityHarnessSessionListOutput) => void;
    readonly chatOutput?: (sessionId: VerityHarnessSessionId, event: VerityHarnessChatOutput) => void;
    readonly modelPreferencePersistence?: VerityHarnessModelPreferencePersistence;
    /** Where this Verity Harness's tab and read memory is kept; omitted keeps it in memory. */
    readonly workspaceMemoryPersistence?: VerityHarnessWorkspaceMemoryPersistence;
    /**
     * Builds the driver behind a terminal: the app-layer machinery that owns the
     * terminal protocol client and the VT emulator. Omitting it leaves terminals
     * unavailable — they report that instead of failing silently — which is what an
     * app with no emulator to offer should do.
     */
    readonly terminalDriverCreate?: TerminalDriverCreate;
    /**
     * The appearance a terminal opened right now should run in, read once per
     * terminal. It is a function rather than a value because the window's theme
     * changes over the life of this client, and each terminal keeps whichever
     * appearance was current when it started.
     */
    readonly terminalColorScheme: () => TerminalColorScheme;
}

interface ChatBinding {
    count: number;
    readonly storePromise: Promise<VerityHarnessChatStore>;
    store?: VerityHarnessChatStore;
    activeUnsubscribe?: () => void;
    archived: boolean;
    lastUsedOrder: number;
    /** Ignores the archived snapshot retained until an unarchive is confirmed. */
    restoring: boolean;
}

async function workspaceFileTreeRead(
    client: Pick<VerityHarnessClient, "getFileTree">,
    groupId: VerityHarnessGroupId,
    path: string,
    cursor?: string,
): Promise<VerityHarnessWorkspaceFileTreePage> {
    const page = await client.getFileTree(groupId, {
        ...(path === "" ? {} : { path }),
        ...(cursor === undefined ? {} : { cursor }),
        limit: 500,
    });
    const entries = page.entries.flatMap((entry) => {
        // `.git` is never a browsable project entry. Older daemons exposed it
        // and then refused expansion; newer ones omit it at the source.
        if (entry.name === ".git" || entry.type === "other") return [];
        return [
            {
                kind: entry.type === "directory" ? ("directory" as const) : ("file" as const),
                name: entry.name,
                path: entry.path,
            },
        ];
    });
    return {
        entries,
        ...(page.nextCursor === null ? {} : { nextCursor: page.nextCursor }),
    };
}

async function changedFileRead(
    client: Pick<VerityHarnessClient, "readFile" | "readFileRevision">,
    groupId: VerityHarnessGroupId,
    path: string,
    change: VerityHarnessGitChangedFile,
    signal?: AbortSignal,
): Promise<VerityHarnessChangedFileDocument> {
    const oldPath = change.previousPath ?? path;
    const oldContent =
        change.status === "added" ||
        change.status === "untracked" ||
        change.baseRevision === undefined
            ? ""
            : verityHarnessTextDecodeBase64(
                  (
                      await client.readFileRevision(
                          groupId,
                          { path: oldPath, revision: change.baseRevision },
                          { signal },
                      )
                  ).content,
              );
    const current =
        change.status === "deleted" ? undefined : await client.readFile(groupId, path, { signal });
    return verityHarnessChangedFileProject({
        path,
        ...(oldPath === path ? {} : { oldPath }),
        oldContent,
        newContent: current === undefined ? "" : verityHarnessTextDecodeBase64(current.content),
        ...(current === undefined ? {} : { hash: current.hash }),
    });
}

/**
 * Composition root for a direct Verity Harness client: it owns the stateless `/v0`
 * client, the live connection, model store, session list, and retained chats.
 * Chat projections run only while leased; their state remains in memory, while
 * the one connection-wide SSE cache follows materialized sessions between views.
 */
export function verityHarnessWorkspaceClientCreate(
    deps: VerityHarnessWorkspaceClientDeps,
): VerityHarnessWorkspaceClient {
    const configuredMaxLiveChatSubscriptions = deps.maxLiveChatSubscriptions;
    const maxLiveChatSubscriptions =
        configuredMaxLiveChatSubscriptions === undefined ||
        !Number.isFinite(configuredMaxLiveChatSubscriptions)
            ? 8
            : Math.max(1, Math.floor(configuredMaxLiveChatSubscriptions));
    const models = verityHarnessModelStoreCreate({
        catalogRead: async () =>
            verityHarnessModelCatalogProject((await deps.client.getConfig()).config),
        catalogCurrent: () => {
            const config = deps.connection.config();
            return config === undefined ? undefined : verityHarnessModelCatalogProject(config);
        },
        sync: deps.connection.sync,
        ...(deps.modelPreferencePersistence
            ? { preferencePersistence: deps.modelPreferencePersistence }
            : {}),
    });
    const memory = verityHarnessWorkspaceMemoryStoreCreate(deps.workspaceMemoryPersistence);
    let sessionListStore: VerityHarnessSessionListStore | undefined;
    /** Surface chat workspaces, which the Surfaces learn and the conversation list accepts. */
    const surfaceChatGroups = verityHarnessSurfaceChatGroupsCreate();
    let agentIdentities: VerityHarnessAgentIdentitySource | undefined;
    let inboxStore: VerityHarnessInboxStore | undefined;
    let providerUsageStore: VerityHarnessProviderUsageStore | undefined;
    let verityIntegrationStore: VerityHarnessIntegrationStore | undefined;
    let ownMobileConnectorStore: VerityHarnessMobileConnectorStore | undefined;
    const mobileConnectorStore = (): VerityHarnessMobileConnectorStore =>
        deps.mobileConnector ??
        (ownMobileConnectorStore ??= verityHarnessMobileConnectorStoreCreate({
            client: deps.client,
            sync: deps.connection.sync,
        }));
    let cloudStore: VerityHarnessCloudStore | undefined;
    let teamsStore: VerityHarnessTeamsStore | undefined;
    let profileStore: VerityHarnessProfileStore | undefined;
    let providersStore: VerityHarnessProvidersStore | undefined;
    let voiceSettingsStore: VerityHarnessVoiceSettingsStore | undefined;
    let taskSettingsStore: VerityHarnessTaskSettingsStore | undefined;
    let surfaceSettingsStore: VerityHarnessSurfaceSettingsStore | undefined;
    let instructionsStore: VerityHarnessInstructionsStore | undefined;
    let securityPolicyStore: VerityHarnessSecurityPolicyStore | undefined;
    let secretsStore: VerityHarnessSecretsStore | undefined;
    let artifacts: VerityHarnessArtifacts | undefined;
    let surfaces: VerityHarnessSurfaces | undefined;
    let spaces: VerityHarnessSpacesStore | undefined;
    let toolMediaDocument: VerityHarnessToolMediaDocumentStore | undefined;
    const deviceBridgeStores = new Map<VerityHarnessGroupId, VerityHarnessDeviceBridgesStore>();
    let deviceBridgeSupport: VerityHarnessDeviceBridgeSupportStore | undefined;
    const chats = new Map<VerityHarnessSessionId, ChatBinding>();
    let disposed = false;
    let chatUseOrder = 0;

    /**
     * The owner-only catalog input every materialized conversation follows:
     * this connection's catalog, as the model store holds it now and whenever
     * it changes.
     */
    const catalogFollow = (listener: (catalog: VerityHarnessModelCatalog) => void): (() => void) => {
        let last: VerityHarnessModelCatalog | undefined;
        const deliver = (): void => {
            const snapshot = models.get();
            if (snapshot.type !== "ready" || snapshot.catalog === last) return;
            last = snapshot.catalog;
            listener(snapshot.catalog);
        };
        const unsubscribe = models.subscribe(deliver);
        deliver();
        return unsubscribe;
    };

    /**
     * A released chat has no transcript listener, but its ChatStore used to
     * remain in this map forever (including its mutation listener and projected
     * entries). Keep a small recent set and dispose the oldest released stores;
     * the connection-wide session cache remains responsible for complete
     * inactive messages.
     */
    const evictReleasedChats = (protectedSessionId?: VerityHarnessSessionId): void => {
        while (chats.size > maxLiveChatSubscriptions) {
            const candidate = [...chats.entries()]
                .filter(
                    ([sessionId, binding]) =>
                        sessionId !== protectedSessionId &&
                        binding.count === 0 &&
                        binding.store !== undefined &&
                        !binding.store.hasPendingMutations(),
                )
                .sort((left, right) => left[1].lastUsedOrder - right[1].lastUsedOrder)[0];
            if (candidate === undefined) return;
            const [sessionId, binding] = candidate;
            binding.activeUnsubscribe?.();
            binding.activeUnsubscribe = undefined;
            binding.store?.[Symbol.dispose]();
            chats.delete(sessionId);
        }
    };

    const admitChat = (sessionId: VerityHarnessSessionId): void => {
        evictReleasedChats(sessionId);
        const binding = chats.get(sessionId);
        if (binding !== undefined && binding.count > 0) return;
        const live = [...chats.values()].filter((candidate) => candidate.count > 0).length;
        if (live >= maxLiveChatSubscriptions) {
            throw new Error(
                `The maximum of ${String(maxLiveChatSubscriptions)} live chat subscriptions is already in use.`,
            );
        }
    };

    const chatDeactivate = (binding: ChatBinding): void => {
        binding.activeUnsubscribe?.();
        binding.activeUnsubscribe = undefined;
    };

    const chatActivate = (binding: ChatBinding): void => {
        const store = binding.store;
        if (
            store === undefined ||
            binding.archived ||
            binding.count === 0 ||
            binding.activeUnsubscribe !== undefined
        ) {
            return;
        }
        const archivedRead = (): void => {
            const archived = store.get().archived;
            // Restoring starts against the last archived snapshot. Keep this
            // watcher alive until the connection publishes the host's false;
            // only a later true is another archive.
            if (binding.restoring) {
                if (archived) return;
                binding.restoring = false;
            }
            binding.archived = archived;
            if (archived) chatDeactivate(binding);
        };
        const unsubscribe = store.subscribe(archivedRead);
        binding.activeUnsubscribe = unsubscribe;
        archivedRead();
    };

    const workspace: VerityHarnessWorkspaceClient = {
        models,
        memory,
        catalogRead: () => models.load().then((snapshot) => snapshot.catalog),
        changedFileRead: (groupId, path, change, signal) =>
            changedFileRead(deps.client, groupId, path, change, signal),
        workspaceFileTreeRead: (groupId, path, cursor) =>
            workspaceFileTreeRead(deps.client, groupId, path, cursor),
        filesSearch: async (groupId, query, limit) =>
            (
                await deps.client.searchFiles(groupId, {
                    query,
                    ...(limit === undefined ? {} : { limit }),
                })
            ).files.map((file) => ({ fileName: file.fileName, path: file.path })),
        workspaceFileRead: async (groupId, path, signal) => {
            const file = await deps.client.readFile(groupId, path, { signal });
            return { path, content: verityHarnessTextDecodeBase64(file.content), hash: file.hash };
        },
        workspaceFilesSubscribe(listener) {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            const connection = deps.connection.connectGroups({
                onChange: () => undefined,
                onDelta: (delta) => {
                    if (delta.type !== "files_changed") return;
                    listener({
                        groupId: delta.workspaceId as VerityHarnessGroupId,
                        paths: delta.paths,
                    });
                },
            });
            return () => connection.close();
        },
        workspaceFileBytesRead: (groupId, path, signal) =>
            deps.hostServices.workspaceFileBytesRead(groupId, path, signal),
        fileLinkWorkspaceResolve: (target) =>
            verityHarnessFileLinkWorkspaceResolve(deps.client, target),
        htmlPreviewOpen: (groupId, path) => deps.hostServices.htmlPreviewOpen(groupId, path),
        workspaceFileWrite: async (groupId, path, content, expectedHash) => {
            const written = await deps.client.writeFile(groupId, {
                path,
                content: verityHarnessTextEncodeBase64(content),
                expectedHash,
            });
            return { hash: written.hash };
        },
        attachmentSourcePath: (file) => deps.hostServices.attachmentSourcePath(file),
        attachmentSourceReachable: (groupId, sourcePath) =>
            deps.hostServices.attachmentSourceReachable(groupId, sourcePath),
        attachmentWrite: (groupId, name, content) =>
            deps.hostServices.attachmentWrite(groupId, name, content),
        async projectAdd(path) {
            // Registration is the daemon's own decision, so it goes directly
            // through the connection actions: the daemon validates the folder,
            // names the project, and is idempotent by canonical path. A
            // connection without project actions cannot ask, and says so rather
            // than pretending the folder was added.
            try {
                const project = await deps.connection.projects.add(path);
                return project.id as VerityHarnessProjectId;
            } catch (error) {
                throw verityHarnessProjectAddError(error, path);
            }
        },
        openInTargetsRead: () => deps.hostServices.openInTargetsRead(),
        openIn: (groupId, target) => deps.hostServices.openIn(groupId, target),
        sessionList() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            if (!sessionListStore) {
                sessionListStore = verityHarnessSessionListStoreCreate({
                    client: deps.client,
                    catalogSource: deps.catalogSource,
                    connectActions: deps.connection,
                    connectMutationSubscribe: deps.connectMutationSubscribe,
                    output: deps.sessionListOutput,
                    surfaceChatGroups: surfaceChatGroups.groups,
                });
            }
            return sessionListStore;
        },
        artifacts() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            artifacts ??= verityHarnessArtifactsCreate({
                client: deps.client,
                sync: deps.connection.sync,
                ...(deps.artifactDocumentInline
                    ? { documentInline: deps.artifactDocumentInline }
                    : {}),
                ...(deps.hostServices.artifactSiteOpen
                    ? {
                          siteOpen: deps.hostServices.artifactSiteOpen.bind(deps.hostServices),
                      }
                    : {}),
            });
            return artifacts;
        },
        surfaces() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            surfaces ??= verityHarnessSurfacesCreate({
                client: deps.client,
                sync: deps.connection.sync,
                chatFound: surfaceChatGroups.add,
            });
            return surfaces;
        },
        spaces() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            spaces ??= verityHarnessSpacesStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
            });
            return spaces;
        },
        toolMediaDocument() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            toolMediaDocument ??= verityHarnessToolMediaDocumentStoreCreate({
                client: deps.client,
                ...(deps.artifactDocumentInline
                    ? { documentInline: deps.artifactDocumentInline }
                    : {}),
            });
            return toolMediaDocument;
        },
        deviceBridges(groupId) {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            const host = deps.hostServices.deviceBridges;
            if (!host) return undefined;
            let store = deviceBridgeStores.get(groupId);
            if (!store) {
                store = verityHarnessDeviceBridgesStoreCreate({
                    client: deps.client,
                    sync: deps.connection.sync,
                    host,
                    workspaceId: groupId,
                });
                deviceBridgeStores.set(groupId, store);
            }
            return store;
        },
        deviceBridgeSupport() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            if (!deps.hostServices.deviceBridges) return undefined;
            deviceBridgeSupport ??= verityHarnessDeviceBridgeSupportStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
            });
            return deviceBridgeSupport;
        },
        inbox() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            const source = deps.inboxSource;
            if (!source) return undefined;
            inboxStore ??= verityHarnessInboxStoreCreate({
                source,
                output: (event) => {
                    const store = inboxStore;
                    if (!store) return;
                    deps.connection.answerUserInput(event.sessionId, event.requestId, {
                        answers: event.answers,
                    });
                    store.inboxInput({ type: "itemAnswerSucceeded", itemId: event.itemId });
                },
            });
            return inboxStore;
        },
        providerUsage() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            const source = deps.providerUsageSource;
            if (!source) return undefined;
            providerUsageStore ??= verityHarnessProviderUsageStoreCreate({ source });
            return providerUsageStore;
        },
        verityIntegration() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            verityIntegrationStore ??= verityHarnessIntegrationStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
                mobileConnector: mobileConnectorStore(),
                guidedMobileSetup: deps.guidedMobileSetup,
                readLegacyCli: deps.readLegacyCli,
                resetLegacyCli: deps.resetLegacyCli,
            });
            return verityIntegrationStore;
        },
        mobileConnector() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            return mobileConnectorStore();
        },
        cloud() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            cloudStore ??= verityHarnessCloudStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
                host: deps.cloudHost,
            });
            return cloudStore;
        },
        teams() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            teamsStore ??= verityHarnessTeamsStoreCreate({ client: deps.client });
            return teamsStore;
        },
        profile() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            if (!deps.profileSource || !deps.profileActions || !deps.profilePhotoCodec)
                return undefined;
            profileStore ??= verityHarnessProfileStoreCreate({
                source: deps.profileSource,
                actions: deps.profileActions,
                photoCodec: deps.profilePhotoCodec,
            });
            return profileStore;
        },
        providers() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            providersStore ??= verityHarnessProvidersStoreCreate({
                client: deps.client,
                catalogChanged: (catalog) => models.catalogChanged(catalog),
            });
            return providersStore;
        },
        taskSettings() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            taskSettingsStore ??= verityHarnessTaskSettingsStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
            });
            return taskSettingsStore;
        },
        surfaceSettings() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            surfaceSettingsStore ??= verityHarnessSurfaceSettingsStoreCreate({
                client: deps.client,
                sync: deps.connection.sync,
            });
            return surfaceSettingsStore;
        },
        voiceSettings() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            voiceSettingsStore ??= verityHarnessVoiceSettingsStoreCreate({ client: deps.client });
            return voiceSettingsStore;
        },
        instructions() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            instructionsStore ??= verityHarnessInstructionsStoreCreate({ client: deps.client });
            return instructionsStore;
        },
        securityPolicy() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            securityPolicyStore ??= verityHarnessSecurityPolicyStoreCreate({ client: deps.client });
            return securityPolicyStore;
        },
        secrets() {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            secretsStore ??= verityHarnessSecretsStoreCreate({ client: deps.client });
            return secretsStore;
        },
        async chat(sessionId) {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            let binding = chats.get(sessionId);
            admitChat(sessionId);
            if (!binding) {
                const storePromise = models.load().then((loaded) => {
                    // The catalog may have moved on since this load answered.
                    const latest = models.get();
                    const chatDeps: VerityHarnessChatDeps = {
                        catalog: latest.type === "ready" ? latest.catalog : loaded.catalog,
                        catalogFollow,
                        transcriptConnect: deps.transcriptConnect,
                        connectActions: deps.connection,
                        connectMutationSubscribe: deps.connectMutationSubscribe,
                        selectionUsed: (selection) => models.selectionUsed(selection),
                        modelSelect: (current, input) => models.modelSelect(current, input),
                        effortRemembered: (providerId, modelId) =>
                            models.effortRemembered(providerId, modelId),
                        // Health is heard while the connection is admitted, before
                        // any transcript it carries, so every projection can read it.
                        daemonProtocol: () => deps.connection.sync.health()?.version.protocol,
                        // A conversation is opened through the workspace that
                        // already lists everything, so the list is there to
                        // name whoever writes into it.
                        agentIdentities: (agentIdentities ??= verityHarnessAgentIdentitySourceCreate({
                            client: deps.client,
                            list: workspace.sessionList(),
                        })),
                        output: deps.chatOutput
                            ? (event) => deps.chatOutput?.(sessionId, event)
                            : undefined,
                    };
                    const store = verityHarnessChatStoreCreate(sessionId, chatDeps);
                    const current = chats.get(sessionId);
                    if (current) {
                        current.store = store;
                        chatActivate(current);
                    }
                    return store;
                });
                binding = {
                    count: 0,
                    storePromise,
                    archived: false,
                    lastUsedOrder: 0,
                    restoring: false,
                };
                chats.set(sessionId, binding);
            }
            binding.count += 1;
            binding.lastUsedOrder = ++chatUseOrder;
            chatActivate(binding);
            let store: VerityHarnessChatStore;
            try {
                store = await binding.storePromise;
            } catch (error) {
                const current = chats.get(sessionId);
                if (current === binding) chats.delete(sessionId);
                throw error;
            }
            evictReleasedChats(sessionId);
            let released = false;
            return {
                store,
                [Symbol.dispose]() {
                    if (released) return;
                    released = true;
                    const current = chats.get(sessionId);
                    if (!current) return;
                    current.count -= 1;
                    if (current.count <= 0) {
                        current.count = 0;
                        chatDeactivate(current);
                        evictReleasedChats(sessionId);
                    }
                },
            };
        },
        chatPrefetch(sessionId) {
            if (disposed || chats.get(sessionId)?.count) return;
            deps.transcriptPrefetch?.(sessionId);
        },
        chatArchive(sessionId) {
            const binding = chats.get(sessionId);
            if (!binding) return;
            binding.archived = true;
            binding.restoring = false;
            chatDeactivate(binding);
        },
        chatRestore(sessionId) {
            const binding = chats.get(sessionId);
            if (!binding) return;
            binding.archived = false;
            binding.restoring = true;
            chatActivate(binding);
        },
        terminalOpen(sessionId) {
            if (disposed) throw new Error("The Verity Harness client is disposed.");
            return verityHarnessTerminalOpen(
                {
                    client: deps.client,
                    hostServices: deps.hostServices,
                    colorScheme: deps.terminalColorScheme(),
                    ...(deps.terminalDriverCreate
                        ? { driverCreate: deps.terminalDriverCreate }
                        : {}),
                },
                sessionId,
            );
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            models[Symbol.dispose]();
            sessionListStore?.[Symbol.dispose]();
            sessionListStore = undefined;
            inboxStore?.[Symbol.dispose]();
            inboxStore = undefined;
            providerUsageStore?.[Symbol.dispose]();
            providerUsageStore = undefined;
            verityIntegrationStore?.[Symbol.dispose]();
            ownMobileConnectorStore?.[Symbol.dispose]();
            ownMobileConnectorStore = undefined;
            cloudStore?.[Symbol.dispose]();
            teamsStore?.[Symbol.dispose]();
            verityIntegrationStore = undefined;
            cloudStore = undefined;
            teamsStore = undefined;
            profileStore?.[Symbol.dispose]();
            profileStore = undefined;
            providersStore?.[Symbol.dispose]();
            providersStore = undefined;
            voiceSettingsStore?.[Symbol.dispose]();
            voiceSettingsStore = undefined;
            taskSettingsStore?.[Symbol.dispose]();
            taskSettingsStore = undefined;
            surfaceSettingsStore?.[Symbol.dispose]();
            surfaceSettingsStore = undefined;
            instructionsStore?.[Symbol.dispose]();
            instructionsStore = undefined;
            securityPolicyStore?.[Symbol.dispose]();
            securityPolicyStore = undefined;
            secretsStore?.[Symbol.dispose]();
            secretsStore = undefined;
            artifacts?.[Symbol.dispose]();
            toolMediaDocument?.[Symbol.dispose]();
            for (const store of deviceBridgeStores.values()) store[Symbol.dispose]();
            deviceBridgeStores.clear();
            deviceBridgeSupport?.[Symbol.dispose]();
            deviceBridgeSupport = undefined;
            artifacts = undefined;
            surfaces?.[Symbol.dispose]();
            spaces?.[Symbol.dispose]();
            surfaces = undefined;
            deps.catalogSource[Symbol.dispose]();
            for (const binding of chats.values()) {
                chatDeactivate(binding);
                binding.store?.[Symbol.dispose]();
            }
            chats.clear();
        },
    };
    return workspace;
}
