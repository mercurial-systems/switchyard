import { castAuthor, useCastAuthor } from "./castAuthors";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { VerityHarnessSystemMonitorStore } from "workbench-state";
import {
    conversationFileChanges,
    conversationFileDiff,
    conversationNotesFold,
    gptLiveStoreNoop,
    verityHarnessBotSubtasks,
    verityHarnessClockStoreCreate,
    verityHarnessSidebarTree,
    verityHarnessTabsOrdered,
    verityHarnessTodoHeading,
    type ConversationFileDiff,
    type ConversationNote,
    type GptLiveVoiceFocus,
    type VerityHarnessSidebarProject,
} from "workbench-state";
import { conversationInlinePagesCreate, inlineArtifactsStoreNoop } from "./conversationInlinePages";
import {
    ARTIFACT_READING,
    artifactTitlesStoreNoop,
    messageReferenceEntities,
    messageReferencesCreate,
    type MessageReferenceEntities,
} from "./messageReferences";
import type {
    AppearanceStore,
    CommandPaletteStore,
    VerityHarnessArtifactCatalogStore,
    VerityHarnessArtifactChatContext,
    VerityHarnessArtifactId,
    VerityHarnessArtifactPlaces,
    VerityHarnessArtifacts,
    VerityHarnessArtifactTitlesSnapshot,
    VerityHarnessArtifactTitlesStore,
    VerityHarnessArtifactViewerStore,
    ConversationEntry,
    ComposerSnapshot,
    ExperimentsStore,
    GptLiveStore,
    ConversationToolCall,
    VerityHarnessClockStore,
    VerityHarnessToolMediaDocumentStore,
    VerityHarnessCloudStore,
    VerityHarnessTeamsStore,
    VerityHarnessFileLineRange,
    VerityHarnessFileTabKind,
    VerityHarnessFileTabSnapshot,
    VerityHarnessConnectionStore,
    VerityHarnessDebugLogStore,
    VerityHarnessConversationSnapshot,
    VerityHarnessDeviceBridgesStore,
    VerityHarnessDeviceBridgeSupportStore,
    VerityHarnessFileLayout,
    VerityHarnessWorkspaceFiles,
    VerityHarnessCommentDraft,
    VerityHarnessCommentId,
    VerityHarnessFileComment,
    VerityHarnessFileScope,
    VerityHarnessFileSearch,
    VerityHarnessFileViewMode,
    VerityHarnessReview,
    VerityHarnessHost,
    VerityHarnessIntegrationStore,
    VerityHarnessGroupId,
    VerityHarnessMenusSnapshot,
    VerityHarnessModelStore,
    VerityHarnessModelSelection,
    VerityHarnessNavigationOrderStore,
    VerityHarnessSidebarCollapseStore,
    VerityHarnessSidebarSearchStore,
    VerityHarnessSidebarVisibilityStore,
    VerityHarnessAttentionSnapshot,
    VerityHarnessAttentionStore,
    VerityHarnessBotAttention,
    VerityHarnessPanelArtifactView,
    VerityHarnessPanelSnapshot,
    VerityHarnessProjectAddSnapshot,
    VerityHarnessPanelStore,
    VerityHarnessPanelTabId,
    VerityHarnessPanelTabSnapshot,
    VerityHarnessBrowserNetworkId,
    VerityHarnessPanelChatStore,
    VerityHarnessPermissionMode,
    VerityHarnessProfileStore,
    VerityHarnessInboxItem,
    VerityHarnessInboxSnapshot,
    VerityHarnessInboxStore,
    VerityHarnessInstructionsStore,
    VerityHarnessSecurityPolicyStore,
    VerityHarnessSecretsStore,
    VerityHarnessAvailabilitySnapshot,
    VerityHarnessProviderUsageStore,
    VerityHarnessProvidersStore,
    VerityHarnessSessionLocation,
    VerityHarnessVoiceSettingsStore,
    VerityHarnessBot,
    VerityHarnessBotCreating,
    VerityHarnessBotSubtask,
    VerityHarnessSubtaskRoot,
    VerityHarnessTask,
    VerityHarnessTaskId,
    VerityHarnessBotId,
    VerityHarnessSpace,
    VerityHarnessSpaceSectionId,
    ProjectsVisibilityStore,
    VerityHarnessGroupLifecycle,
    VerityHarnessChangeTier,
    VerityHarnessChangeTierId,
    VerityHarnessChangeTiersSnapshot,
    VerityHarnessChangeTiersStore,
    VerityHarnessProjectGroup,
    VerityHarnessWorktreeGroup,
    VerityHarnessProjectId,
    VerityHarnessServiceTier,
    VerityHarnessSessionCreateInput,
    VerityHarnessSessionId,
    VerityHarnessSessionSummary,
    ScrollbarVisibility,
    ThemeMode,
    SubagentSummary,
    VerityHarnessTerminalStore,
    VerityHarnessThinkingLevel,
    TitleShimmerStore,
    VerityHarnessWindowStore,
    VerityHarnessWorkspaceSnapshot,
    VerityHarnessWorkspaceStore,
    VerityHarnessWorkingWait,
    VerityHarnessWorktreeId,
    VerityHarnessLinkOpenPlacement,
    VerityHarnessSettingsStore,
    KeepAwakeMode,
    KeepAwakeStore,
    StatusBarStore,
} from "workbench-state";
import {
    VERITY_HARNESS_FILE_LINK_READ_ONLY_REFUSAL,
    VERITY_HARNESS_PANEL_FILE_VIEW_ID,
    agentAuthor,
    verityHarnessChangeTiersAssign,
    verityHarnessArtifactAuthorLabel,
    verityHarnessArtifactCatalogStoreNoop,
    type VerityHarnessArtifactCatalogSnapshot,
    verityHarnessArtifactChatContext,
    verityHarnessSurfaceCatalogStoreNoop,
    verityHarnessSurfaceSupportStoreNone,
    calendarTimeZones,
    verityHarnessSurfaceReferenceFind,
    verityHarnessSurfaceChatSupported,
    type VerityHarnessSurfaceReference,
    verityHarnessArtifactNames,
    verityHarnessArtifactSourceLabel,
    commandPaletteStoreNoop,
    experimentsStoreNoop,
    projectsVisibilityStoreNoop,
    verityHarnessVersionAtLeast,
    VERITY_HARNESS_TASKS_VERSION,
    VERITY_HARNESS_TASK_CREATE_VERSION,
    verityHarnessInboxStoreNoop,
    verityHarnessNavigationOrderApply,
    verityHarnessAvailabilityProject,
    verityHarnessNavigationOrderStoreNoop,
    verityHarnessSidebarCollapseStoreNoop,
    verityHarnessSidebarSearchStoreNoop,
    verityHarnessSidebarVisibilityStoreNoop,
    verityHarnessAttentionStoreNoop,
    verityHarnessBotAttention,
    verityHarnessHumanMessageAuthor,
    verityHarnessSessionGroupIdOf,
    verityHarnessOwnerAuthor,
    verityHarnessWindowStoreNoop,
    verityHarnessSettingsStoreCreate,
    keepAwakeStoreCreate,
    statusBarStoreNoop,
    titleShimmerStoreNoop,
    type VerityHarnessConversationSource,
    type VerityHarnessSurface,
    type VerityHarnessSurfaceCatalogSnapshot,
    type VerityHarnessSurfaceCatalogStore,
    type VerityHarnessSurfaceCreateKind,
    type VerityHarnessSurfaceSupportSnapshot,
    type VerityHarnessSurfaceId,
    type VerityHarnessSurfaces,
    type VerityHarnessSpacesStore,
    type VerityHarnessTodoListStore,
    type VerityHarnessSurfaceMessagesStore,
    type VerityHarnessSurfaceDocumentStore,
    type VerityHarnessCalendarStore,
} from "workbench-state";
import {
    type AgentWaitStatus,
    AppShell,
    APP_SHELL_PANEL_DEFAULT_WIDTH,
    type AppShellFocusedPane,
    Banner,
    HtmlPreviewFrame,
    type HtmlPreviewRenderer,
    type MediaWindowOpener,
    Button,
    CommandPalette,
    CommandPaletteResults,
    type CommandPaletteResultsRow,
    type CommandPaletteResultsSection,
    commandPaletteResultsRows,
    ContextMeter,
    ChangedFileDiff,
    FileChangeDiff,
    CodeEditor,
    ComposerFooterBar,
    ComposerModelControl,
    type ComposerModelUsageWatch,
    type ConversationSwitchTarget,
    ConversationView,
    DeferredPane,
    EmptyState,
    FileBrowser,
    FileEditor,
    FilePreview,
    FormRow,
    type FilePreviewKind,
    filePreviewKind,
    Lightbox,
    MarkdownDocument,
    Modal,
    ModalOverlay,
    ReviewStream,
    VerityHarnessActivityControl,
    VerityHarnessActivityPanel,
    fileTreeBuild,
    fileTreeExpanded,
    fileTreeFlatten,
    fileTreeRanked,
    filePathMatches,
    fileNameCompare,
    type FileLinkOpenHandler,
    type FileOpenHandler,
    type LinkOpenHandler,
    type LinkOpenPlacement,
    type FileTreeExpansion,
    type FileTreeBuildEntry,
    VerityHarnessCreateTaskPage,
    VerityHarnessProjectCloneDialog,
    VerityHarnessTaskBrowseDialog,
    VerityHarnessProjectSettingsDialog,
    VerityHarnessSessionControls,
    type VerityHarnessUserInputAnswerMap,
    VerityHarnessUsagePanel,
    QuickActionsCard,
    type QuickActionsCardItem,
    SegmentedControl,
    Sidebar,
    SidebarFooter,
    Switch,
    VerityHarnessInboxPage,
    TabbedPane,
    TextField,
    ToolCallPreview,
    TransferZone,
    RetainedViews,
    type TabTransferTarget,
    WindowDragRegion,
    verityHarnessComposerModelControlProps,
    verityHarnessComposerModelUsageWatch,
    sidebarReorderMove,
    type IconName,
    type MenuItem,
    type FileTreeNode,
    type KeyboardShortcut,
    type SidebarItem,
    type SidebarNumberShortcutTarget,
    type SidebarReorder,
    type SidebarSection,
    type TabItem,
    WindowShortcuts,
    WorkspaceLifecycleLane,
    WorkspaceLifecycleNotice,
    WorkFloaty,
    type WorkFloatyRow,
    WorkTabControls,
    type WorkspaceLifecyclePhase,
} from "workbench-ui";
import { APP_SHORTCUTS } from "./appShortcuts";
import { VerityHarnessVersionProvider } from "./VerityHarnessVersionProvider";
import {
    COMMAND_PALETTE_PREVIEW_LIMIT,
    commandPaletteIndexMove,
    commandPaletteResults,
    commandPaletteRowAt,
    commandPaletteSuggestionRows,
    type CommandPaletteCommand,
    type CommandPaletteContext,
    type CommandPaletteRow,
    type CommandPaletteSettingRow,
    type CommandPaletteTab,
} from "./commandPaletteResults";
import { openExternalLink } from "./externalLink";
import { fileDownload } from "./fileDownload";
import { imageCopy } from "./imageCopy";
import { reactFrameInputUpdate, reactFrameSubscribe } from "./reactFrameSubscribe";
import { useDisposableLease } from "./useDisposableLease";
import {
    fileSizeFormat,
    VerityHarnessToolMediaPreview,
    type VerityHarnessPreviewMedia,
} from "./views/VerityHarnessToolMediaPreview";
/**
 * What the composer says while the Verity Harness is draining or restarting. The
 * draft stays editable underneath and nothing is sent until it is back.
 */
const AGENT_RESTARTING_NOTICE = [
    "Agent is restarting and can't accept new messages.",
    "You can keep editing your draft.",
] as const;

/** One Verity Harness this window can address, with its own catalog and surface stores. */
export interface AppVerityHarnessEntry {
    readonly id: string;
    /** Host-published connection identity; absent only for the host itself. */
    readonly remoteId?: string;
    readonly label: string;
    readonly status: "connecting" | "connected" | "disconnected" | "error";
    readonly message?: string;
    readonly version?: string;
    readonly projects: readonly VerityHarnessProjectGroup[];
    /**
     * This Verity Harness's bots. They are listed under a heading of their own
     * above its projects and are not projects: a bot offers no
     * new-conversation control and no settings, because it is one permanent
     * conversation with nothing to configure.
     */
    readonly bots: readonly VerityHarnessBot[];
    /**
     * Bots this window has asked this Verity Harness for that it has not listed
     * yet. Each stands under the Bots heading as a row being made, the way a
     * worktree does while its checkout is prepared, so asking for a bot shows
     * at once rather than when the host answers. Absent on a host that does
     * not report them, which reads as none.
     */
    readonly botsCreating?: readonly VerityHarnessBotCreating[];
    readonly projectsStatus: "loading" | "ready" | "error";
    /**
     * Where adding a folder to this Verity Harness as a project stands. Absent on a host
     * that does not report it, which reads as nothing being added — the same way
     * a host with no live stores supplies no `session`.
     */
    readonly projectAdd?: VerityHarnessProjectAddSnapshot;
    /**
     * Bot subtasks whose archive or move the host refused, by the task's
     * conversation. The reason is stated under the Bots heading for as long as
     * the task is still listed. Absent reads as none.
     */
    readonly subtaskFailures?: ReadonlyMap<
        string,
        { readonly action: "archive" | "reorder"; readonly error: { readonly message: string } }
    >;
    /**
     * The tasks the reader has joined on this Verity Harness, in the reader's own
     * order. They are listed under a heading of their own below the bots, and a
     * task's row is a bot's row worn by its owner's face. Absent reads as none.
     */
    readonly tasks?: readonly VerityHarnessTask[];
    /**
     * Task acts the host refused — a join, leave, move, archive, or rename —
     * by task. The reason is stated under the Tasks heading. Absent reads as none.
     */
    readonly taskFailures?: ReadonlyMap<
        string,
        {
            readonly action: "join" | "leave" | "reorder" | "archive" | "unarchive" | "rename";
            readonly error: { readonly message: string };
        }
    >;
    /** The live stores for this Verity Harness, present once its connection is up. */
    readonly session?: AppVerityHarnessSession;
    /** Authenticated setup is available before protected product stores load. */
    readonly setup?: AppVerityHarnessSetup;
}

export interface AppVerityHarnessSetup {
    readonly welcome: import("workbench-state").WelcomeStore;
    readonly onboarding: import("workbench-state").VerityHarnessOnboardingStore;
    readonly profile: VerityHarnessProfileStore;
    /** Counts pairing codes down during setup, before the session's stores load. */
    readonly clock: VerityHarnessClockStore;
    readonly retry: () => void;
}

export interface AppVerityHarnessSession {
    readonly welcome?: import("workbench-state").WelcomeStore;
    readonly onboarding?: import("workbench-state").VerityHarnessOnboardingStore;
    readonly clock: VerityHarnessClockStore;
    readonly connection: VerityHarnessConnectionStore;
    /** This Verity Harness installation's WorkOS account. */
    readonly cloud?: () => VerityHarnessCloudStore;
    /** WorkOS organizations, available on agents with the Teams API. */
    readonly teams?: () => VerityHarnessTeamsStore;
    /** This Verity Harness's retained connection, reconciliation, and SSE diagnostics. */
    readonly debugLog?: VerityHarnessDebugLogStore;
    readonly host: VerityHarnessHost;
    /** This Verity Harness's own model catalog, read by the settings window's pickers. */
    readonly models: VerityHarnessModelStore;
    /** This Verity Harness installation's live Verity Harness Mobile integration. */
    readonly verityIntegration?: () => VerityHarnessIntegrationStore;
    /** Phones paired directly with this Verity Harness, and the pairing that adds one. */
    readonly mobileConnector?: () => import("workbench-state").VerityHarnessMobileConnectorStore;
    readonly workspace: VerityHarnessWorkspaceStore;
    /**
     * Every question this Verity Harness's agents are waiting on. Absent when the machine
     * offers no question feed, which is why the inbox row is absent too rather
     * than opening onto an empty queue that means nothing.
     */
    readonly inbox?: VerityHarnessInboxStore;
    /**
     * How much of each provider account's plan this machine has spent, read by
     * the Usage settings category. Absent when the machine reports no usage,
     * which leaves that category saying so rather than listing accounts that
     * mean nothing.
     */
    readonly providerUsage?: VerityHarnessProviderUsageStore;
    /** The identity this Verity Harness authors work as, as its profile settings edit it. */
    readonly profile?: () => VerityHarnessProfileStore | undefined;
    /**
     * Which model providers this machine will use, as the Providers settings
     * category reads and switches them. Absent on a host that cannot change the
     * machine's configuration, which leaves that category saying so.
     */
    readonly providers?: VerityHarnessProvidersStore;
    /** The voice controller and prompt this machine's calls start with, as Voice settings edit them. */
    readonly voiceSettings?: VerityHarnessVoiceSettingsStore;
    /** This connection's authenticated person's task membership preference. */
    readonly taskSettings?: () => import("workbench-state").VerityHarnessTaskSettingsStore;
    /** This connection's authenticated person's Surface membership preference. */
    readonly surfaceSettings?: () => import("workbench-state").VerityHarnessSurfaceSettingsStore;
    /** This Verity Harness's machine-wide instructions, as the settings window edits them. */
    readonly instructions?: VerityHarnessInstructionsStore;
    /** This Verity Harness's machine-wide permission-review policy. */
    readonly securityPolicy?: VerityHarnessSecurityPolicyStore;
    /** This Verity Harness's global write-only environment bundles. */
    readonly secrets?: () => VerityHarnessSecretsStore;
    /**
     * What this Verity Harness's agents and people have published. A Verity Harness
     * that keeps none reports so through its catalog, and every surface that
     * would show artifacts stays away.
     */
    readonly artifacts?: VerityHarnessArtifacts;
    /**
     * This Verity Harness's shared Surfaces, such as todo lists. A Verity Harness
     * without them says so through its catalog, and the sidebar offers none.
     */
    readonly surfaces?: VerityHarnessSurfaces;
    /** The spaces sidebar, on a Verity Harness new enough to keep one. */
    readonly spaces?: VerityHarnessSpacesStore;
}

export interface AppVerityHarnessDirectorySnapshot {
    /**
     * The Verity Harness this window is addressing, as `verityHarnessActivate` last recorded it. It
     * is the synchronous authority on which machine is on screen, for the
     * decisions that cannot be taken at render time — whether an agent's
     * contribution may still be performed when someone presses it. A host that
     * records no addressed Verity Harness supplies nothing here, and such a press is inert
     * rather than aimed at a guess.
     */
    readonly activeVerityHarnessId?: string;
    readonly verityHarnesss: readonly AppVerityHarnessEntry[];
}

/** The Verity Harnesss this window can address. */
export interface AppVerityHarnessDirectoryStore {
    get(): AppVerityHarnessDirectorySnapshot;
    subscribe(listener: () => void): () => void;
    /**
     * Records which Verity Harness the window is addressing. The URL decides it; the store
     * is told so that window-level events with no Verity Harness of their own — a URL handed
     * to the app to open — land in the workspace on screen.
     */
    verityHarnessActivate(id: string): void;
}

/**
 * What a development window calls itself: the worktree or branch it was built
 * from, and the checkout worth copying out of it. A packaged Verity Harness supplies
 * none — the product has one identity and does not have to announce it.
 */
export interface AppBuildIdentity {
    readonly branch: string;
    readonly label: string;
    readonly path: string;
}

export interface AppVerityHarnessViewProps {
    /** The host Verity Harness this window is an interface onto, and what it currently holds. */
    verityHarnesss: AppVerityHarnessDirectoryStore;
    /** Which Verity Harness the URL addresses; its projects and sessions fill the window. */
    verityHarnessId: string;
    /** Theme selection behind the status bar's theme menu. */
    appearance: AppearanceStore;
    /** Which optional controls the status bar shows; the defaults when absent. */
    statusBar?: StatusBarStore;
    /**
     * The window's own preferences, read here for where a clicked link goes
     * and for the palette's settings rows. A host that keeps none supplies
     * none, and the product defaults stand.
     */
    settings?: VerityHarnessSettingsStore;
    /**
     * Where this surface is running. In the Electron shell the window has no
     * native title bar, so the shell owns the traffic-light inset and the drag
     * lanes and the sidebar heading gives its space up to them; the browser
     * development mode keeps the ordinary branded heading.
     */
    platform?: "desktop" | "web";
    /**
     * The window's own chrome. Entering macOS full screen takes the traffic
     * lights away, so the lane reserved for them closes with them and the sidebar
     * toggle returns to the window's left edge. The browser shell supplies no
     * such store and stays windowed.
     */
    windowState?: VerityHarnessWindowStore;
    /**
     * Where this window remembers the order the reader arranged its pinned rows
     * in. A host that keeps no such record supplies none, and the rows stay in
     * the order the window offers them rather than being arrangeable into an
     * order the next launch would forget.
     */
    navigationOrder?: VerityHarnessNavigationOrderStore;
    /**
     * Where this window remembers which projects and folders the reader folded
     * shut. A host that keeps no such record supplies none, and every row stays
     * open rather than offering a fold the next launch would forget.
     */
    sidebarCollapse?: VerityHarnessSidebarCollapseStore;
    /**
     * What the sidebar's search field holds. While it holds anything the
     * sidebar lists what matches in place of its usual contents; a host that
     * keeps no search supplies none and the sidebar offers no field.
     */
    sidebarSearch?: VerityHarnessSidebarSearchStore;
    /**
     * Which bots the reader muted or hid, per connection. A host that keeps no
     * such record supplies none, and the bot rows offer neither.
     */
    attention?: VerityHarnessAttentionStore;
    /**
     * Whether this window's left side — the sidebar and the connection rail
     * beside it — is folded away. It belongs to the window, so every
     * connection reads and writes the same fold. A host that supplies none
     * leaves the fold to this view alone.
     */
    sidebarVisibility?: VerityHarnessSidebarVisibilityStore;
    /**
     * Whether this window offers the features that are not finished yet. A host
     * that remembers no such choice supplies none, and they stay withheld.
     */
    experiments?: ExperimentsStore;
    /**
     * Whether the sidebar leaves every Projects section out. A host that
     * remembers no such choice supplies none, and the projects stay listed.
     */
    projectsVisibility?: ProjectsVisibilityStore;
    /**
     * Whether running session, project, and workspace titles shimmer. A host
     * without this preference uses the current product default.
     */
    titleShimmer?: TitleShimmerStore;
    /**
     * What the command palette is showing and asking. A host that supplies none
     * has no palette, and Command-K does nothing rather than opening a surface
     * whose query nothing is keeping.
     */
    commandPalette?: CommandPaletteStore;
    /**
     * Renders one HTML workspace file as a page. Supplied only by a host with an
     * engine to run it in; without one an HTML file opens as its source.
     */
    htmlPreview?: HtmlPreviewRenderer;
    /**
     * Shows an HTML artifact served as a site of its own. Supplied only by a host
     * with an isolated guest for it; without one an HTML artifact is a static
     * preview.
     */
    artifactPage?: HtmlPreviewRenderer;
    /**
     * Shows one workspace picture or recording in a window of the host's own.
     * Supplied only by a host that has such a window; without one the file stays
     * in place.
     */
    mediaWindow?: MediaWindowOpener;
    /**
     * Opens one web address in the machine's own browser rather than in an
     * embedded tab. Supplied only by a host that can ask its shell to; without
     * one the address opens the way any link from this window does.
     */
    onExternalLinkOpen?(url: string): void;
    /**
     * The addressed group — a project or one of its worktrees — and conversation,
     * read from the route by the caller. This surface never decides what is
     * shown; it renders the addressed group's sessions and asks for a different
     * address through `onChatSelect`.
     */
    groupId?: string;
    chatId?: string;
    /**
     * Addresses a Verity Harness, a group in it, and optionally one of that group's
     * sessions; no group means that Verity Harness's list.
     */
    onChatSelect(
        verityHarnessId: string,
        groupId: string | undefined,
        chatId?: string,
        replace?: boolean,
    ): void;
    /** Removes an archived session's dead destinations from Back/Forward history. */
    onChatClose?(
        verityHarnessId: string,
        groupId: string,
        chatId: string,
        fallbackChatId?: string,
    ): boolean;
    /** Removes every history visit to a file tab that the reader closed. */
    onFileClose(verityHarnessId: string, groupId: string, path: string): void;
    /**
     * Addresses a file tab over the session currently visible in its workspace.
     * An absent chat is the empty-workspace form of the same destination.
     */
    onFileSelect(
        verityHarnessId: string,
        groupId: string,
        chatId: string | undefined,
        path: string,
        kind: VerityHarnessFileTabKind,
        replace?: boolean,
    ): void;
    /** Opens the local settings destination from the pinned sidebar footer. */
    onSettingsOpen(): void;
    /**
     * Opens one settings category by id, as the palette's settings rows name
     * them. Absent in a host whose settings surface has no sections of its own.
     */
    onSettingsSectionOpen?(section: string): void;
    /** Whether the URL addresses the addressed Verity Harness's inbox of agent questions. */
    inboxOpen?: boolean;
    /** Addresses that inbox. */
    onInboxOpen?(): void;
    /** Who the host says is signed in, shown in the sidebar footer. */
    viewerName?: string;
}

/**
 * What the tab strip needs about the addressed group, flattened so a project and
 * a worktree open the same way. `create` is what a new session in it takes: the
 * project's root, or the worktree's checkout and its id.
 */
interface OpenGroup {
    readonly id: VerityHarnessGroupId;
    /** Bots and subtasks expose one pinned chat, regardless of their shared checkout. */
    readonly singleConversationId?: string;
    readonly name: string;
    /**
     * The catch-all project for sessions started outside any repository. It is
     * addressed as a place rather than as a path, so the surface names it by its
     * house glyph and never spells its `~` out.
     */
    readonly home: boolean;
    readonly conversations: VerityHarnessProjectGroup["conversations"];
    readonly changes: NonNullable<VerityHarnessProjectGroup["changes"]>;
    readonly changesStatus?: VerityHarnessProjectGroup["changesStatus"];
    readonly create?: VerityHarnessSessionCreateInput;
    /**
     * Where the open group's checkout is in its own life, for a worktree. A
     * project has none: it is a directory Verity Harness adopted rather than one it made,
     * so there is no moment at which it is being prepared.
     */
    readonly lifecycle?: VerityHarnessGroupLifecycle;
    /** The checkout's path, so a notice about it can name the directory. */
    readonly path: string;
}

/** What the window reads when the host supplies no settings store: the product defaults, unchanging. */
const settingsStoreNone = verityHarnessSettingsStoreCreate();
/**
 * What the footer reads when the host supplies no keep-awake store: a choice of
 * `off` that never changes. The constructor opens nothing, so one shared
 * instance costs nothing and keeps the hook order the same either way.
 */
const keepAwakeStoreNone = keepAwakeStoreCreate({ mode: "off" });

/** A task's face, as its row wears it: the owner's, or a glyph on a standalone machine. */
function taskFace(task: VerityHarnessTask): Pick<SidebarItem, "icon" | "imageUrl" | "initials"> {
    const owner = task.owner;
    if (owner === null) return { icon: "tasks" };
    const initials =
        owner.name === undefined || ownerInitials(owner.name) === ""
            ? undefined
            : ownerInitials(owner.name);
    return {
        ...(owner.avatar ? { imageUrl: owner.avatar.url } : {}),
        ...(initials !== undefined
            ? { initials }
            : owner.avatar === undefined
              ? { icon: "tasks" }
              : {}),
    };
}

/** Up to two initials from a person's name, for an owner with no photo. */
function ownerInitials(name: string): string {
    return name
        .trim()
        .split(/\s+/u)
        .filter((word) => word.length > 0)
        .slice(0, 2)
        .map((word) => word.slice(0, 1).toUpperCase())
        .join("");
}

/**
 * A joined task as its row: a bot's row in every respect but the face, which
 * in a team is the owner's rather than the task's own — a task has none. The
 * owner's photo comes first, then their initials, and a task whose owner
 * nobody could identify wears the same generated mark a bot without a picture
 * does, hashed from the task's id so it survives every rename.
 *
 * On a standalone machine every task is the reader's own, so a face would say
 * nothing: the row wears the plain tasks glyph in the same tile, the way the
 * home project wears its house, and its name stays on the bots' column.
 *
 * The trailing control leaves the task. Leaving is the reader's own act on
 * their own list and loses nothing — the task carries on for everyone else and
 * can be joined again — so it is the row's default; archiving, which ends the
 * task for everybody, waits in the row's menu for the people allowed to.
 */
function taskSidebarItem(task: VerityHarnessTask, titleShimmerEnabled: boolean): SidebarItem {
    return {
        id: task.workspaceId,
        kind: "project",
        label: task.name,
        labelShimmer: titleShimmerEnabled,
        ...taskFace(task),
        action: {
            icon: "close" as const,
            label: `Leave ${task.name}`,
            reveal: "hover" as const,
        },
        ...sidebarActivity(task.conversation.activity),
        ...(task.conversation.unread ? { unread: true } : {}),
    };
}

/** Every conversation in a subtask tree. */
function verityHarnessBotSubtaskConversationIds(subtasks: readonly VerityHarnessBotSubtask[]): string[] {
    return subtasks.flatMap((subtask) => [
        subtask.conversation.id,
        ...verityHarnessBotSubtaskConversationIds(subtask.subtasks),
    ]);
}

function botSubtaskSidebarItems(
    tasks: readonly VerityHarnessBotSubtask[],
    projects: readonly VerityHarnessProjectGroup[],
    titleShimmerEnabled: boolean,
    depth = 1,
): SidebarItem[] {
    return tasks.flatMap((task) => {
        const project = projects.find((candidate) =>
            candidate.worktrees.some((worktree) => worktree.id === task.workspaceId),
        );
        // A task working in a worktree of its own is that worktree's row: the
        // Projects section leaves the worktree out, so its delta and its phase
        // are said here. A task sharing its bot's folder has no checkout of its
        // own and so no delta to report.
        const worktree = project?.worktrees.find((entry) => entry.id === task.workspaceId);
        return [
            {
                id: task.conversation.id,
                kind: "workspace" as const,
                depth,
                label: task.conversation.title,
                labelShimmer: titleShimmerEnabled,
                ...(project
                    ? {
                          contextAvatars: [
                              {
                                  id: project.id,
                                  label: `Project: ${project.name}`,
                                  initials: project.name.slice(0, 1).toUpperCase(),
                                  ...(project.kind === "home" ? { icon: "home" as const } : {}),
                                  ...(project.avatar ? { imageUrl: project.avatar.url } : {}),
                              },
                          ],
                      }
                    : {}),
                ...(worktree ? sidebarLifecycle(worktree.lifecycle) : {}),
                ...sidebarActivity(task.conversation.activity),
                ...(task.conversation.unread ? { unread: true } : {}),
                ...((worktree?.addedLines ?? 0) > 0 || (worktree?.deletedLines ?? 0) > 0
                    ? {
                          changeStats: {
                              added: worktree?.addedLines ?? 0,
                              deleted: worktree?.deletedLines ?? 0,
                          },
                      }
                    : {}),
            },
            ...botSubtaskSidebarItems(task.subtasks, projects, titleShimmerEnabled, depth + 1),
        ];
    });
}

function sidebarItems(
    { project, worktrees }: VerityHarnessSidebarProject,
    titleShimmerEnabled: boolean,
    newWorkspaceShortcut: boolean,
): SidebarItem[] {
    const projectHasLineChanges = (project.addedLines ?? 0) > 0 || (project.deletedLines ?? 0) > 0;
    // The shared sidebar tree already leaves out a worktree a bot's or task's
    // subtask works in: it is listed once, as that subtask under its root. The
    // project's own delta is its root checkout's and stays.
    return [
        {
            id: project.id,
            kind: "project",
            label: project.name,
            labelShimmer: titleShimmerEnabled,
            initials: project.name.slice(0, 1).toUpperCase(),
            ...(project.kind === "home" ? { icon: "home" as const } : {}),
            ...(project.avatar ? { imageUrl: project.avatar.url } : {}),
            ...sidebarLifecycle(project.lifecycle),
            // A row only carries a status while one of its sessions is live.
            // Waiting is the low-priority modifier: any session doing real work
            // makes the row spin, and only an all-waiting row wears the clock.
            ...sidebarActivity(project.activity),
            ...(project.conversations.some((conversation) => conversation.unread)
                ? { unread: true }
                : {}),
            ...(projectHasLineChanges
                ? {
                      changeStats: {
                          added: project.addedLines ?? 0,
                          deleted: project.deletedLines ?? 0,
                      },
                  }
                : {}),
        },
        ...worktrees.map((worktree) => ({
            id: worktree.id,
            kind: "workspace" as const,
            depth: 1,
            label: worktree.name,
            labelShimmer: titleShimmerEnabled,
            // A worktree whose checkout is still being made, could not be made,
            // or is no longer there says so on the row: the reader is looking at
            // a place they may be about to send work into.
            ...sidebarLifecycle(worktree.lifecycle),
            ...sidebarActivity(worktree.activity),
            ...(worktree.conversations.some((conversation) => conversation.unread)
                ? { unread: true }
                : {}),
            ...((worktree.addedLines ?? 0) > 0 || (worktree.deletedLines ?? 0) > 0
                ? {
                      changeStats: {
                          added: worktree.addedLines ?? 0,
                          deleted: worktree.deletedLines ?? 0,
                      },
                  }
                : {}),
        })),
    ];
}

/**
 * The status a row wears for what its sessions are doing. An open question
 * outranks everything and a scheduled wait is the low-priority modifier, both
 * already decided by the activity rollup; each maps to its own static mark so
 * neither claims, with a spinner, that work is happening.
 */
function sidebarActivity(
    activity: "running" | "awaitingInput" | "waiting" | "idle",
): Pick<SidebarItem, "status"> {
    if (activity === "awaitingInput") return { status: "awaitingInput" };
    if (activity === "running") return { status: "working" };
    if (activity === "waiting") return { status: "waiting" };
    return {};
}

/**
 * The row treatment one worktree phase asks for, as `SidebarItem` names them.
 *
 * A ready worktree contributes nothing: it is an ordinary row, and the row is
 * then free to report the work happening inside it. The other three replace that
 * report, because a place that does not exist yet has nothing running in it and
 * a place that has gone is not somewhere to send work.
 */
function sidebarLifecycle(
    lifecycle: VerityHarnessGroupLifecycle,
): Pick<SidebarItem, "lifecycle" | "lifecycleLabel"> {
    if (lifecycle.phase === "creating")
        return { lifecycle: "creating", lifecycleLabel: "creating" };
    if (lifecycle.phase === "failed") return { lifecycle: "failed", lifecycleLabel: "failed" };
    if (lifecycle.phase === "missing")
        return { lifecycle: "unavailable", lifecycleLabel: "missing" };
    return {};
}

/**
 * The phase a screen showing this worktree has to interrupt the reader with.
 *
 * A ready worktree and a project both answer `undefined`: the place is simply
 * there, and a notice saying so would sit permanently over every screen in the
 * application. The notice's own type leaves `ready` out for the same reason.
 */
function workspaceLifecyclePhase(
    lifecycle: VerityHarnessGroupLifecycle | undefined,
): WorkspaceLifecyclePhase | undefined {
    if (lifecycle === undefined || lifecycle.phase === "ready") return undefined;
    return lifecycle.phase;
}

/** The row action ids the sidebar's context menu dispatches back to this surface. */
const ROW_MENU_ARCHIVE = "archive";
/** Edits the existing sidebar label without changing the row's layout. */
const ROW_MENU_RENAME = "rename";
const ROW_MENU_SETTINGS = "settings";
/** Takes a task off the reader's own list; it carries on for everyone else. */
const ROW_MENU_LEAVE = "leave";
/** Mutes or unmutes a bot: its unread stops counting anywhere but its own row. */
const ROW_MENU_MUTE = "mute";
/** Takes a bot out of the sidebar; the Bots heading lists it to bring it back. */
const ROW_MENU_HIDE = "hide";
/** The Bots heading's menu of hidden bots: one row per bot, and one for all of them. */
const BOTS_MENU_SHOW_PREFIX = "show:";
const BOTS_MENU_SHOW_ALL = "show-all";
const ROW_MENU_SURFACE_ADD = "surface-add";
const ROW_MENU_SURFACE_REMOVE = "surface-remove";

/**
 * What a bot row offers about its own news. Both acts are this window's own
 * record rather than anything asked of the machine, so they are offered
 * whether or not the machine is answering.
 */
function botAttentionMenuItems(attention: VerityHarnessBotAttention): MenuItem[] {
    return [
        {
            kind: "item",
            id: ROW_MENU_MUTE,
            label: attention === "muted" ? "Unmute bot" : "Mute bot",
            icon: "bell",
        },
        { kind: "item", id: ROW_MENU_HIDE, label: "Hide from sidebar", icon: "eye-off" },
    ];
}

/**
 * The context menu one sidebar row offers. Archiving is a menu action rather
 * than a visible control because it takes the row and its running work out of
 * the window. A bot keeps its dedicated folder for a later restore; archiving a
 * project closes its conversations and removes every one of its worktree
 * checkouts. The home project is left out — it is the machine's default place
 * rather than a repository the reader adopted, so hiding it would only bring it
 * straight back the next time a session starts there.
 */
function rowMenuItems(
    projects: readonly VerityHarnessProjectGroup[],
    bots: readonly VerityHarnessBot[],
    tasks: readonly VerityHarnessTask[],
    item: SidebarItem,
    /** Whether the Verity Harness renames tasks; one from before that cannot. */
    taskRenamable: boolean,
    /**
     * What a bot's news does, for the bot row being asked about. Absent where
     * the window keeps no such record, and the row offers neither act.
     */
    botAttention: ((bot: VerityHarnessBot) => VerityHarnessBotAttention) | undefined,
): MenuItem[] {
    // A subtask's title is the daemon's to write, so archiving is all its row
    // offers. The task stops and leaves its bot; its history and its worktree
    // stay, and the worktree is listed under its project again.
    if (verityHarnessBotSubtasks([...bots, ...tasks]).some((task) => task.conversation.id === item.id))
        return [
            {
                kind: "item",
                id: ROW_MENU_ARCHIVE,
                label: "Archive subtask",
                icon: "archive",
                danger: true,
            },
        ];
    // Leaving is a task's ordinary way off the list and is always offered.
    // Archiving ends it for every member, so it is offered only to the people
    // the host says may do that — its owner and the team's owner.
    const task = tasks.find((entry) => entry.workspaceId === item.id);
    if (task)
        return [
            ...(taskRenamable
                ? ([
                      { kind: "item", id: ROW_MENU_RENAME, label: "Rename task", icon: "edit" },
                  ] as const)
                : []),
            { kind: "item", id: ROW_MENU_LEAVE, label: "Leave task", icon: "close" },
            ...(task.canArchive
                ? ([
                      { kind: "separator" },
                      {
                          kind: "item",
                          id: ROW_MENU_ARCHIVE,
                          label: "Archive task",
                          icon: "archive",
                          danger: true,
                      },
                  ] as const)
                : []),
        ];
    const bot = bots.find((candidate) => candidate.workspaceId === item.id);
    if (bot)
        return [
            { kind: "item", id: ROW_MENU_RENAME, label: "Rename bot", icon: "edit" },
            { kind: "separator" },
            ...(botAttention
                ? [...botAttentionMenuItems(botAttention(bot)), { kind: "separator" } as const]
                : []),
            {
                kind: "item",
                id: ROW_MENU_ARCHIVE,
                label: "Archive bot",
                icon: "archive",
                danger: true,
            },
        ];
    const owner = rowOwnerFind(projects, item.id);
    if (!owner) return [];
    if (owner.worktreeId)
        return [
            { kind: "item", id: ROW_MENU_RENAME, label: "Rename workspace", icon: "edit" },
            { kind: "separator" },
            {
                kind: "item",
                id: ROW_MENU_ARCHIVE,
                label: "Archive workspace",
                icon: "archive",
                danger: true,
            },
        ];
    // The home project's name is the machine's, not the reader's to set, so it
    // offers neither renaming nor archiving.
    if (owner.project.kind === "home") return [];
    return [
        { kind: "item", id: ROW_MENU_RENAME, label: "Rename project", icon: "edit" },
        { kind: "item", id: ROW_MENU_SETTINGS, label: "Project settings…", icon: "settings" },
        { kind: "separator" },
        {
            kind: "item",
            id: ROW_MENU_ARCHIVE,
            label: "Archive project",
            icon: "archive",
            danger: true,
        },
    ];
}

/**
 * The two regions a tab can be moved between, named once so the strip that
 * offers the move and the region that accepts it cannot drift apart.
 */
const TRANSFER_ZONE_MAIN = "verity-harness-main";
const TRANSFER_ZONE_PANEL = "verity-harness-panel";

/** Where a tab in the panel's strip can go: the main content, to its leading side. */
const PANEL_TRANSFER_TARGETS: readonly TabTransferTarget[] = [
    { zone: TRANSFER_ZONE_MAIN, label: "the main content", side: "leading" },
];

/** Where a tab in the main strip can go: the panel, to its trailing side. */
const MAIN_TRANSFER_TARGETS: readonly TabTransferTarget[] = [
    { zone: TRANSFER_ZONE_PANEL, label: "the side panel", side: "trailing" },
];

/** The live tool tabs currently drawn on one side of the workspace. */
function toolTabsPlaced(
    panel: VerityHarnessPanelSnapshot,
    placement: "panel" | "main",
): readonly VerityHarnessPanelTabSnapshot[] {
    return panel.tabs.filter((tab) => tab.placement === placement);
}

/**
 * What Command-W closes: the right pane's tab while the keyboard is in the
 * pane, or the pane itself when nothing in it is closable; otherwise the main
 * content's tab, exactly as before the pane had tabs of its own.
 */
export function workspaceCloseTargetFind(
    focusedPane: AppShellFocusedPane,
    panel: VerityHarnessPanelSnapshot,
    checkoutClosed: boolean,
): { type: "view"; viewId: string } | { type: "pane" } | { type: "main" } {
    if (focusedPane !== "panel" || !panel.open || checkoutClosed) return { type: "main" };
    const viewId =
        panelCloseTargetFind(panel) ??
        (panel.activeViewId === "files" && panel.filesViewOpen ? "files" : undefined);
    return viewId === undefined ? { type: "pane" } : { type: "view", viewId };
}

function panelCloseTargetFind(panel: VerityHarnessPanelSnapshot): string | undefined {
    if (!panel.open || panel.activeViewId === "files" || panel.activeViewId === "artifacts")
        return undefined;
    if (panel.activeViewId === "activity") return "activity";
    if (panel.activeViewId === "usage") return "usage";
    if (panel.activeViewId === "devices") return "devices";
    if (panel.activeViewId === "preview") return panel.previewEntryId ? "preview" : undefined;
    if (panel.activeViewId === "change") return panel.changeViewPath ? "change" : undefined;
    if (panel.activeViewId === "file") return panel.fileViewOpen ? "file" : undefined;
    if (panel.activeViewId === "artifact") return panel.artifactView ? "artifact" : undefined;
    const tab = panel.tabs.find(
        (entry) => entry.id === panel.activeViewId && entry.placement === "panel",
    );
    return tab?.id;
}

/**
 * One tab per tool, iconed by what it holds. An artifact is named by its live
 * title, which the strip drawing it reads.
 */
function toolTabItems(
    tabs: readonly VerityHarnessPanelTabSnapshot[],
    artifactLabel?: (artifactId: VerityHarnessArtifactId) => string,
): TabItem[] {
    return tabs.map((tab) => ({
        closable: true,
        id: tab.id,
        label: tab.kind === "artifact" ? (artifactLabel?.(tab.artifactId) ?? tab.label) : tab.label,
        icon:
            tab.kind === "terminal"
                ? ("terminal" as const)
                : tab.kind === "artifact"
                  ? ("package" as const)
                  : tab.kind === "chat"
                    ? ("agents" as const)
                    : ("globe" as const),
    }));
}

/**
 * What a tab holding an artifact is called: the same live title a reference
 * to it reads as, and "Artifact" until that title has been read.
 */
function artifactTabLabelOf(
    titles: VerityHarnessArtifactTitlesSnapshot,
    titlesStore: VerityHarnessArtifactTitlesStore,
    artifactId: VerityHarnessArtifactId,
): string {
    const view = messageReferencesCreate({
        titles,
        titlesStore,
        entities: messageReferenceEntities(undefined),
        onArtifactOpen: () => undefined,
    }).view({ kind: "artifact", id: artifactId });
    return view.type === "link" && view !== ARTIFACT_READING ? view.label : "Artifact";
}

/**
 * The version a viewer has on screen for one artifact, to carry it across the
 * window: what the reader picked in it, or absent while it follows the latest.
 * A viewer not yet holding that artifact has shown no other version, so the
 * one the tab was opened on stands.
 */
function artifactVersionOnScreen(
    store: VerityHarnessArtifactViewerStore,
    artifactId: VerityHarnessArtifactId,
    opened: number | undefined,
): number | undefined {
    const viewer = store.get();
    return viewer.artifactId === artifactId ? viewer.versionSelected : opened;
}

/**
 * The sidebar row an address lands on. A subtask is its own row, addressed by
 * its conversation. A worktree a subtask works in is not listed under its
 * project at all, so any other address inside it — the workspace alone, a file,
 * another conversation there — lands on that subtask's row too. A bot's own
 * folder is the bot's row, whichever of its folder-sharing tasks it holds.
 */
function activeRowId(
    bots: readonly VerityHarnessBot[],
    rootTasks: readonly VerityHarnessTask[],
    groupId: string,
    chatId: string | undefined,
): string {
    const tasks = verityHarnessBotSubtasks([...bots, ...rootTasks]);
    const addressed = tasks.find((task) => task.conversation.id === chatId);
    if (addressed) return addressed.conversation.id;
    if (bots.some((bot) => bot.workspaceId === groupId)) return groupId;
    if (rootTasks.some((task) => task.workspaceId === groupId)) return groupId;
    return tasks.find((task) => task.workspaceId === groupId)?.conversation.id ?? groupId;
}

/** The project a sidebar row belongs to, and whether the row is one of its worktrees. */
function rowOwnerFind(
    projects: readonly VerityHarnessProjectGroup[],
    id: string,
):
    | { readonly project: VerityHarnessProjectGroup; readonly worktreeId?: VerityHarnessWorktreeId }
    | undefined {
    for (const project of projects) {
        if (project.id === id) return { project };
        for (const worktree of project.worktrees)
            if (worktree.id === id) return { project, worktreeId: worktree.id };
    }
    return undefined;
}

/** A group with no conversation has no transcript; the constant keeps the prop stable. */
const NO_ENTRIES: readonly ConversationEntry[] = [];

/** A window with no machine yet holds no projects; the constant keeps the prop stable. */
const NO_PROJECTS: readonly VerityHarnessProjectGroup[] = [];

/** A machine that lists no joined tasks; the constant keeps the prop stable. */
const NO_TASKS: readonly VerityHarnessTask[] = [];

/** Resolves the selected preview against the current immutable conversation snapshot. */
function previewToolFind(
    conversation: VerityHarnessWorkspaceSnapshot["conversation"],
    entryId: string | undefined,
): ConversationToolCall | undefined {
    if (entryId === undefined || conversation.type !== "ready") return undefined;
    const entry = conversation.value.entries.find(
        (candidate) => candidate.kind === "agentActivity" && candidate.id === entryId,
    );
    return entry?.kind === "agentActivity" && entry.activity.kind === "tool"
        ? entry.activity.tool
        : undefined;
}

/** The presented file the Preview tab names, when it names one that is still there. */
function previewMediaFind(
    conversation: VerityHarnessWorkspaceSnapshot["conversation"],
    tool: ConversationToolCall | undefined,
    index: number | undefined,
): VerityHarnessPreviewMedia | undefined {
    if (conversation.type !== "ready" || tool === undefined || index === undefined)
        return undefined;
    const item = tool.presentation?.type === "media" ? tool.presentation.items[index] : undefined;
    return item === undefined
        ? undefined
        : {
              agentId: conversation.value.conversationId,
              toolCallId: tool.toolCallId,
              index,
              item,
          };
}

/** One tab per session in the open group, marked while the agent is working. */
function sessionTabs(
    group: OpenGroup,
    titleShimmerEnabled: boolean,
    hideAvatar = false,
): TabItem[] {
    return group.conversations.map((summary) => ({
        id: summary.id,
        label: summary.title,
        labelShimmer: titleShimmerEnabled,
        ...(hideAvatar ? {} : { icon: "chat" as const }),
        // Both are stated even when false: a session tab holds its leading lane
        // open, so work starting or finishing makes the mark appear and go
        // without sliding the title sideways under the reader.
        busy: summary.activity === "running",
        waiting: summary.activity === "waiting",
        awaitingInput: summary.activity === "awaitingInput",
        unread: summary.unread === true,
    }));
}

/**
 * Keeps a bot's one conversation first in the strip and refuses to close it.
 *
 * A bot *is* that conversation: it was created with the bot, it is the only one
 * there will ever be, and there is no control anywhere that could bring it back.
 * So it does not take its chances in the reader's tab order the way an ordinary
 * session does — it holds the leading position whatever else is opened beside
 * it, and the files and tools a reader opens from it arrange themselves after.
 *
 * Every other group passes through untouched: `sessionId` is absent unless the
 * open group is a bot's.
 */
function botTabPin(items: readonly TabItem[], sessionId: string | undefined): TabItem[] {
    if (sessionId === undefined) return items as TabItem[];
    const pinned = items.find((item) => item.id === sessionId);
    if (pinned === undefined) return items as TabItem[];
    return [{ ...pinned, closable: false }, ...items.filter((item) => item.id !== sessionId)];
}

/** The group's tabs in the order the workspace records; shared with voice's AppState. */
const tabsOrdered = verityHarnessTabsOrdered;

/** The tab action ids the strip's context menu dispatches back to this surface. */
const TAB_MENU_CLOSE = "close";
const TAB_MENU_CLOSE_OTHERS = "close-others";
const TAB_MENU_CLOSE_LEFT = "close-left";
const TAB_MENU_CLOSE_RIGHT = "close-right";
const TAB_MENU_CLOSE_ALL = "close-all";
const fileDocumentIdentities = new WeakMap<object, number>();
let fileDocumentIdentityNext = 0;

/**
 * The context menu one tab offers: the usual sweeps — this tab, the others,
 * everything to one side, the whole strip. Closing a session tab archives the
 * session, so a session tab's menu says "archive", while a file tab, whose
 * closing throws nothing away, says "close". A sweep still applies each tab's
 * own close semantics whatever the word on the item that started it. A sweep
 * with nothing to act on stays visible but disabled, so the menu keeps one
 * shape wherever it opens.
 */
function tabStripMenu(verb: "Archive" | "Close", left: number, right: number): MenuItem[] {
    return [
        { kind: "item", id: TAB_MENU_CLOSE, label: `${verb} tab` },
        { kind: "separator" },
        {
            kind: "item",
            id: TAB_MENU_CLOSE_OTHERS,
            label: `${verb} other tabs`,
            disabled: left + right === 0,
        },
        {
            kind: "item",
            id: TAB_MENU_CLOSE_LEFT,
            label: `${verb} tabs to the left`,
            disabled: left === 0,
        },
        {
            kind: "item",
            id: TAB_MENU_CLOSE_RIGHT,
            label: `${verb} tabs to the right`,
            disabled: right === 0,
        },
        { kind: "separator" },
        { kind: "item", id: TAB_MENU_CLOSE_ALL, label: `${verb} all tabs` },
    ];
}

function fileTabDirty(tab: VerityHarnessFileTabSnapshot): boolean {
    if (tab.draft === undefined || tab.document.type !== "ready") return false;
    const document = tab.document.value;
    const saved =
        "newContent" in document
            ? document.newContent
            : "content" in document
              ? document.content
              : undefined;
    return saved !== undefined && tab.draft !== saved;
}

/** The same familiar file-type glyph whether a file is open or in tab history. */
function fileTabIcon(
    path: string,
    kind: VerityHarnessFileTabKind,
): "doc" | "globe" | "image" | "play" {
    const preview = kind === "media" ? filePreviewKind(path) : undefined;
    return kind === "document"
        ? "globe"
        : preview === "image"
          ? "image"
          : preview === "video" || preview === "audio"
            ? "play"
            : "doc";
}

/**
 * Exact identity of the ready document a file tab is currently drawing.
 *
 * A Git revision can advance before its replacement read settles while the old
 * ready document deliberately stays visible. Keying the editor from the loaded
 * object keeps that old parsed state attached to the old content until the new
 * document actually arrives. Weak keys add no lifetime beyond the tab/cache.
 */
function fileDocumentKey(tabId: string, document: object): string {
    let identity = fileDocumentIdentities.get(document);
    if (identity === undefined) {
        fileDocumentIdentityNext += 1;
        identity = fileDocumentIdentityNext;
        fileDocumentIdentities.set(document, identity);
    }
    return `${tabId}\u0000${String(identity)}`;
}

function fileTabItem(tab: VerityHarnessFileTabSnapshot): TabItem {
    // A tab of a picture says picture. Wearing the document glyph over every
    // open file made the strip a row of identical marks with only the name to
    // tell them apart.
    return {
        id: tab.id,
        label: tab.path.split("/").at(-1) ?? tab.path,
        dirty: fileTabDirty(tab),
        icon: fileTabIcon(tab.path, tab.kind),
        preview: tab.preview,
    };
}

/**
 * How opening one file should show it.
 *
 * A picture, a video, or an archive has no text view worth offering, and asking
 * for one only produced "Binary files cannot be opened in the editor." over the
 * thing the reader just clicked. Ordinary source asks for a file; the workspace
 * state upgrades that intent to a diff only when its live Git snapshot says the
 * path is changed.
 */
function fileTabKind(path: string): VerityHarnessFileTabKind {
    const kind = filePreviewKind(path);
    if (kind === "image" || kind === "video" || kind === "audio" || kind === "pdf") return "media";
    if (kind === "binary") return "media";
    // An HTML file is text that is also a page. It opens as the page, with its
    // source a toggle away, even out of the changed list: someone opening a
    // document wants to see the document.
    if (kind === "html") return "document";
    return "file";
}

function fileHighlightLanguageKey(path: string): string {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    // Pierre resolves language from the complete basename. Keeping the
    // complete name avoids treating `component.d.ts` and `component.ts` as
    // interchangeable cache entries just because their final extension agrees.
    return name;
}

/** Compact identity shared by saved source previews with the same bytes/language. */
function fileHighlightCacheKey(path: string, hash: string): string {
    return `h:${hash}:${fileHighlightLanguageKey(path)}`;
}

function markdownHighlightCacheKey(path: string, hash: string): string {
    return `m:${hash}:${fileHighlightLanguageKey(path)}`;
}

/**
 * One path as the checkout addresses it. A transcript names files the way the
 * agent saw them, which is usually an absolute path on the machine running the
 * session; the host reads paths inside the checkout, so its root is stripped
 * when the path is under it and the path is otherwise passed through unchanged.
 * A leading `./` is the same file written the way a shell prompt writes it, and
 * the host addresses that file without it.
 */
function workspacePathRelative(path: string, root: string | undefined): string {
    const normalized = path.replaceAll("\\", "/").replace(/^(?:\.\/)+/u, "");
    if (root === undefined) return normalized;
    const base = root.replaceAll("\\", "/").replace(/\/+$/u, "");
    const contained = /^[a-z]:\//iu.test(base)
        ? normalized.toLowerCase().startsWith(`${base.toLowerCase()}/`)
        : normalized.startsWith(`${base}/`);
    return base.length > 0 && contained ? normalized.slice(base.length + 1) : normalized;
}

/**
 * A link inside a rendered document, resolved against the document holding it.
 * `../DESIGN.md` in `docs/guide.md` is `DESIGN.md`, which is the file the reader
 * asked for; an absolute path names itself.
 */
function documentLinkResolve(from: string, href: string): string {
    if (href.startsWith("/") || /^[a-z]:\//iu.test(href)) return href;
    const segments = from.split("/").slice(0, -1);
    for (const segment of href.split("/")) {
        if (segment === "" || segment === ".") continue;
        if (segment === "..") segments.pop();
        else segments.push(segment);
    }
    return segments.join("/");
}

/**
 * Resolves an addressed group id against the list, matching projects, worktrees
 * and bots alike.
 *
 * A bot resolves to its own dedicated workspace holding its one conversation.
 * It is a group in every way this surface cares about — it is addressed, it has
 * a directory, it renders a chat — and it is only the sidebar that keeps bots
 * apart from projects, so the whole screen below reads one shape rather than
 * asking at every turn which kind of thing is open.
 */
function openGroupFind(
    projects: readonly VerityHarnessProjectGroup[],
    bots: readonly VerityHarnessBot[],
    rootTasks: readonly VerityHarnessTask[],
    groupId: string | undefined,
    conversationId?: string,
): OpenGroup | undefined {
    if (groupId === undefined) return undefined;
    const tasks = verityHarnessBotSubtasks([...bots, ...rootTasks]).filter(
        (task) => task.workspaceId === groupId,
    );
    const bot = bots.find((candidate) => candidate.workspaceId === groupId);
    const rootTask = rootTasks.find((candidate) => candidate.workspaceId === groupId);
    const task =
        tasks.find((entry) => entry.conversation.id === conversationId) ??
        (conversationId === undefined && bot === undefined && rootTask === undefined
            ? tasks[0]
            : undefined);
    if (task) {
        const worktree = projects
            .flatMap((project) => project.worktrees)
            .find((entry) => entry.id === groupId);
        return {
            id: task.workspaceId,
            singleConversationId: task.conversation.id,
            name: task.conversation.title,
            home: false,
            conversations: [task.conversation],
            changes: worktree?.changes ?? [],
            ...(worktree?.changesStatus === undefined
                ? {}
                : { changesStatus: worktree.changesStatus }),
            ...(worktree === undefined ? {} : { lifecycle: worktree.lifecycle }),
            create: { cwd: task.path, worktreeId: task.workspaceId },
            path: task.path,
        };
    }
    // A task opens the way a bot does: its one conversation, pinned, with its
    // folder's files, terminals, and git in the panel beside it.
    if (rootTask)
        return {
            id: rootTask.workspaceId,
            singleConversationId: rootTask.conversation.id,
            name: rootTask.name,
            home: false,
            conversations: [rootTask.conversation],
            changes: [],
            create: { cwd: rootTask.path, worktreeId: rootTask.workspaceId },
            path: rootTask.displayPath,
        };
    if (bot)
        return {
            id: bot.workspaceId,
            singleConversationId: bot.conversation.id,
            name: bot.name,
            home: false,
            conversations: [bot.conversation],
            changes: [],
            // The bot's folder, so files and attachments land in it. Starting a
            // second conversation here is refused separately: a bot has exactly
            // one, and `sessionCreateAvailable` is what withholds that control.
            create: { cwd: bot.path, worktreeId: bot.workspaceId },
            path: bot.displayPath,
        };
    for (const project of projects) {
        if (project.id === groupId)
            return {
                id: project.id,
                name: project.name,
                home: project.kind === "home",
                conversations: project.conversations,
                changes: project.changes ?? [],
                ...(project.changesStatus === undefined
                    ? {}
                    : { changesStatus: project.changesStatus }),
                create: { cwd: project.path },
                lifecycle: project.lifecycle,
                path: project.displayPath,
            };
        for (const worktree of project.worktrees)
            if (worktree.id === groupId)
                return {
                    id: worktree.id,
                    name: worktree.name,
                    home: false,
                    conversations: worktree.conversations,
                    changes: worktree.changes ?? [],
                    ...(worktree.changesStatus === undefined
                        ? {}
                        : { changesStatus: worktree.changesStatus }),
                    create: { cwd: worktree.path, worktreeId: worktree.id },
                    lifecycle: worktree.lifecycle,
                    path: worktree.displayPath,
                };
    }
    return undefined;
}

/**
 * The composer prompt names where the message lands. A window holds several
 * projects and worktrees at once, and their names read as anything from `verity`
 * to `Fix login redirect`, so the group is quoted rather than glued into a
 * sentence that only reads well for one kind of title.
 */
function composerPlaceholder(groupName: string | undefined): string {
    return groupName === undefined ? "Message Switchyard…" : `Message Switchyard in “${groupName}”…`;
}

/**
 * The composer prompt for a chat the reader may only read. It names the agent
 * holding the conversation, because that is the fact the reader needs: this work
 * belongs to something already running and is not waiting on a message. A chat
 * whose title has not been written yet says the same thing without a name rather
 * than falling back to jargon about what kind of chat it is.
 */
function conversationLockedPlaceholder(title: string | undefined): string {
    return title === undefined || title === "" ? "Running…" : `${title} is running this chat…`;
}

/** A sidebar row's id: which Verity Harness it belongs to, then the group inside it. */
function verityHarnessItemId(verityHarnessId: string, id: string): string {
    return `${verityHarnessId}/${id}`;
}

/**
 * One Verity Harness contributes two headed lists, and a section id says which of
 * them a heading control or a drag came from.
 *
 * They are separate sections rather than one list with the bots at the top,
 * because a section is exactly what the sidebar arranges rows within: rows in
 * one section are peers a drag rearranges among each other, and a bot and a
 * project are not peers — a bot dropped past the last one has no meaning
 * against a project, and the drop had to be bent into "first among the bots" to
 * mean anything at all. Given a section of their own, bots are dragged among
 * bots and projects among projects, and neither list has to know about the
 * other.
 */
const VERITY_HARNESS_SECTION_PREFIX = "verity-harness:";
const VERITY_HARNESS_BOTS_SECTION_PREFIX = "verity-harness-bots:";
const VERITY_HARNESS_TASKS_SECTION_PREFIX = "verity-harness-tasks:";
const VERITY_HARNESS_SURFACES_SECTION_PREFIX = "verity-harness-surfaces:";

function verityHarnessSectionId(verityHarnessId: string): string {
    return `${VERITY_HARNESS_SECTION_PREFIX}${verityHarnessId}`;
}

function verityHarnessBotsSectionId(verityHarnessId: string): string {
    return `${VERITY_HARNESS_BOTS_SECTION_PREFIX}${verityHarnessId}`;
}

function verityHarnessTasksSectionId(verityHarnessId: string): string {
    return `${VERITY_HARNESS_TASKS_SECTION_PREFIX}${verityHarnessId}`;
}

function verityHarnessSurfacesSectionId(verityHarnessId: string): string {
    return `${VERITY_HARNESS_SURFACES_SECTION_PREFIX}${verityHarnessId}`;
}

/** Which of a Verity Harness's lists a section id names, and whose it is. */
function verityHarnessSectionParse(sectionId: string):
    | {
          readonly verityHarnessId: string;
          readonly kind: "bots" | "tasks" | "surfaces" | "projects";
      }
    | undefined {
    if (sectionId.startsWith(VERITY_HARNESS_SURFACES_SECTION_PREFIX))
        return {
            verityHarnessId: sectionId.slice(VERITY_HARNESS_SURFACES_SECTION_PREFIX.length),
            kind: "surfaces",
        };
    if (sectionId.startsWith(VERITY_HARNESS_TASKS_SECTION_PREFIX))
        return {
            verityHarnessId: sectionId.slice(VERITY_HARNESS_TASKS_SECTION_PREFIX.length),
            kind: "tasks",
        };
    if (sectionId.startsWith(VERITY_HARNESS_BOTS_SECTION_PREFIX))
        return {
            verityHarnessId: sectionId.slice(VERITY_HARNESS_BOTS_SECTION_PREFIX.length),
            kind: "bots",
        };
    if (sectionId.startsWith(VERITY_HARNESS_SECTION_PREFIX))
        return {
            verityHarnessId: sectionId.slice(VERITY_HARNESS_SECTION_PREFIX.length),
            kind: "projects",
        };
    return undefined;
}

function verityHarnessItemParse(value: string): {
    readonly verityHarnessId: string;
    readonly id: string;
} {
    const boundary = value.indexOf("/");
    return boundary < 0
        ? { id: "", verityHarnessId: value }
        : { id: value.slice(boundary + 1), verityHarnessId: value.slice(0, boundary) };
}

/**
 * The window's Verity Harnesss, each with its own projects, as one sidebar. Every row is
 * addressed by its Verity Harness and then by the group inside it, so a project on another
 * machine is selected, renamed, archived, and reordered through exactly the same
 * controls as one on this machine — against that machine's own workspace store.
 *
 * A machine that is not connected keeps the projects and work last confirmed
 * from it. Those rows remain navigation targets while their Verity Harness-backed actions
 * are disabled; reachability changes the section's state, not its membership.
 */
/**
 * The pinned rows in the order this window keeps them. A row the reader has
 * never moved — a newly reachable machine, for example — stays where the window
 * offered it, so an arrangement is a decision about the rows it was made about
 * and nothing else.
 */
function pinnedArrange(rows: readonly SidebarItem[], order: readonly string[]): SidebarItem[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    return verityHarnessNavigationOrderApply(
        rows.map((row) => row.id),
        order,
    ).flatMap((id) => {
        const row = byId.get(id);
        return row ? [row] : [];
    });
}

function verityHarnessSidebarItemAvailability(
    item: SidebarItem,
    verityHarness: AppVerityHarnessEntry,
): Pick<SidebarItem, "action" | "secondaryAction"> {
    const disconnected = verityHarness.status !== "connected";
    return {
        ...(item.action && disconnected
            ? { action: { ...item.action, disabled: true } }
            : item.action
              ? { action: item.action }
              : {}),
        ...(item.secondaryAction && disconnected
            ? { secondaryAction: { ...item.secondaryAction, disabled: true } }
            : item.secondaryAction
              ? { secondaryAction: item.secondaryAction }
              : {}),
    };
}

/**
 * The sections with the reader's folding applied, marked on the rows that carry
 * something nested under them.
 *
 * Said once over the finished sections rather than inside each builder above:
 * every one of them states rows with a depth, the row ids are only their final
 * ones by the time they reach here, and folding is one fact about the sidebar
 * rather than something a project, a folder and a contact list should each have
 * to remember. A row nothing is nested under is left alone, so it never claims a
 * fold that would do nothing.
 */
function sectionsCollapsed(
    sections: readonly SidebarSection[],
    collapsed: ReadonlySet<string>,
): SidebarSection[] {
    if (collapsed.size === 0) return sections as SidebarSection[];
    return sections.map((section) => ({
        ...section,
        items: section.items.map((item, index) =>
            collapsed.has(item.id) && (section.items[index + 1]?.depth ?? 0) > (item.depth ?? 0)
                ? { ...item, collapsed: true }
                : item,
        ),
    }));
}

function verityHarnessSections(
    directory: AppVerityHarnessDirectorySnapshot,
    titleShimmerEnabled: boolean,
    projectsHidden: boolean,
    _attention: VerityHarnessAttentionSnapshot,
    shortcutProject?: { readonly projectId: VerityHarnessProjectId; readonly verityHarnessId: string },
    folded?: ReadonlySet<string>,
): SidebarSection[] {
    // ponytail: v1 lists only the folders the Switchyard registered and their sessions; bots,
    // tasks and Surfaces are left out.
    return projectsHidden
        ? []
        : directory.verityHarnesss.map((verityHarness) =>
              verityHarnessProjectsSection(verityHarness, titleShimmerEnabled, shortcutProject, folded),
          );
}

/**
 * Whether this Verity Harness has tasks at all. The task routes first shipped in
 * `VERITY_HARNESS_TASKS_VERSION`; a machine that reported an older version, or
 * none yet, shows the Tasks section only if it already listed tasks.
 */
function verityHarnessTasksSupported(verityHarness: AppVerityHarnessEntry): boolean {
    return (
        (verityHarness.tasks?.length ?? 0) > 0 ||
        verityHarnessVersionAtLeast(verityHarness.version, VERITY_HARNESS_TASKS_VERSION)
    );
}

/** Whether this Verity Harness makes and renames tasks: `VERITY_HARNESS_TASK_CREATE_VERSION` onwards. */
function verityHarnessTaskCreateSupported(verityHarness: AppVerityHarnessEntry): boolean {
    return verityHarnessVersionAtLeast(verityHarness.version, VERITY_HARNESS_TASK_CREATE_VERSION);
}

/**
 * A Surface's row is addressed inside its Verity Harness like every other row,
 * and marked so it can never be read as a workspace's.
 */
const SURFACE_ROW_PREFIX = "surface:";

function surfaceRowId(surfaceId: string): string {
    return `${SURFACE_ROW_PREFIX}${surfaceId}`;
}

/** The Surface a row id names, or nothing for any other row. */
function surfaceRowParse(rowId: string): VerityHarnessSurfaceId | undefined {
    return rowId.startsWith(SURFACE_ROW_PREFIX)
        ? (rowId.slice(SURFACE_ROW_PREFIX.length) as VerityHarnessSurfaceId)
        : undefined;
}

/**
 * A chat's row is addressed inside its Verity Harness by the chat alone; the
 * workspace it is filed under is read back from the list that holds it.
 */
const CHAT_ROW_PREFIX = "chat:";

function chatRowId(chatId: string): string {
    return `${CHAT_ROW_PREFIX}${chatId}`;
}

function chatRowParse(rowId: string): string | undefined {
    return rowId.startsWith(CHAT_ROW_PREFIX) ? rowId.slice(CHAT_ROW_PREFIX.length) : undefined;
}

/**
 * Where selecting one of a Verity Harness's sidebar rows goes: the group it addresses and the
 * conversation that opens there, if any. Nothing for a chat filed nowhere any more or a bot still
 * being made.
 */
function rowDestination(
    verityHarness: AppVerityHarnessEntry,
    rowId: string,
): { readonly groupId: string; readonly chatId: string | undefined } | undefined {
    const chatId = chatRowParse(rowId);
    if (chatId !== undefined) {
        const groupId = chatGroupFind(verityHarness.projects, chatId);
        return groupId === undefined ? undefined : { groupId, chatId };
    }
    const subtask = verityHarnessBotSubtasks([...verityHarness.bots, ...(verityHarness.tasks ?? [])]).find(
        (task) => task.conversation.id === rowId,
    );
    if (subtask) return { groupId: subtask.workspaceId, chatId: subtask.conversation.id };
    const task = verityHarness.tasks?.find((entry) => entry.workspaceId === rowId);
    if (task) return { groupId: task.workspaceId, chatId: task.conversation.id };
    const bot = verityHarness.bots.find((entry) => entry.workspaceId === rowId);
    if (bot) return { groupId: bot.workspaceId, chatId: bot.conversation.id };
    // A bot still being made has no conversation to go to yet. The
    // window follows it on its own the moment the host answers.
    if (verityHarness.botsCreating?.some((entry) => entry.workspaceId === rowId)) return undefined;
    return {
        groupId: rowId,
        // A workspace that has not recorded where this project was
        // left falls back to its most recent conversation, which is
        // also what a workspace without the memory at all does.
        chatId:
            verityHarness.session?.workspace.get().groupResume?.get(rowId as VerityHarnessGroupId) ??
            openGroupFind(verityHarness.projects, verityHarness.bots, verityHarness.tasks ?? [], rowId)
                ?.conversations[0]?.id,
    };
}

/** The project or worktree a chat is filed under, by its id. */
function chatGroupFind(
    projects: readonly VerityHarnessProjectGroup[],
    chatId: string,
): string | undefined {
    for (const project of projects) {
        if (project.conversations.some((chat) => chat.id === chatId)) return project.id;
        for (const worktree of project.worktrees)
            if (worktree.conversations.some((chat) => chat.id === chatId)) return worktree.id;
    }
    return undefined;
}

/** The most chats a search lists; the newest matching ones are kept. */
const SEARCH_CHAT_LIMIT = 30;

const SEARCH_SECTION_PREFIX = "verity-harness-search:";

/**
 * What the sidebar lists while its search field holds anything, in place of
 * everything it usually lists: every Surface whose name matches, joined or
 * not, then the bots, tasks, projects, worktrees, and chats that do, each
 * under a heading naming what it is. A match is the text appearing anywhere
 * in a row's name, ignoring case. Rows keep the order the sidebar gives them,
 * except Surfaces the reader has not joined, which follow theirs by name, and
 * chats, which are newest first.
 *
 * Nothing found is arranged by hand: a narrowed list does not hold the rows a
 * move would be stated against. Opening a row is opening it from the sidebar.
 */
function verityHarnessSearchSections(
    query: string,
    directory: AppVerityHarnessDirectorySnapshot,
    titleShimmerEnabled: boolean,
    projectsHidden: boolean,
): SidebarSection[] {
    const needle = query.trim().toLocaleLowerCase();
    const matches = (text: string): boolean => text.toLocaleLowerCase().includes(needle);
    const found = (item: SidebarItem): SidebarItem => ({
        ...item,
        depth: 0,
        reorderable: false,
    });
    const sections = directory.verityHarnesss.flatMap((verityHarness): SidebarSection[] => {
        const rowOf = (item: SidebarItem): SidebarItem =>
            found({
                ...item,
                id: verityHarnessItemId(verityHarness.id, item.id),
                ...verityHarnessSidebarItemAvailability(item, verityHarness),
            });
        const projects = projectsHidden
            ? []
            : verityHarnessSidebarTree(verityHarness).projects.flatMap((entry) =>
                  sidebarItems(entry, titleShimmerEnabled, false)
                      .filter((item) => matches(item.label))
                      // A worktree found on its own says which project it is in.
                      .map((item) =>
                          rowOf(item.depth === 1 ? { ...item, meta: entry.project.name } : item),
                      ),
              );
        const chats = verityHarness.projects
            .flatMap((project) => [
                ...project.conversations.map((chat) => ({ chat, where: project.name })),
                ...project.worktrees.flatMap((worktree) =>
                    worktree.conversations.map((chat) => ({ chat, where: worktree.name })),
                ),
            ])
            .filter(({ chat }) => matches(chat.title))
            .sort((left, right) => right.chat.updatedAt - left.chat.updatedAt)
            .slice(0, SEARCH_CHAT_LIMIT)
            .map(
                ({ chat, where }): SidebarItem =>
                    found({
                        id: verityHarnessItemId(verityHarness.id, chatRowId(chat.id)),
                        kind: "channel",
                        icon: "chat",
                        label: chat.title,
                        labelShimmer: titleShimmerEnabled,
                        meta: where,
                        ...sidebarActivity(chat.activity),
                        ...(chat.unread ? { unread: true } : {}),
                    }),
            );
        const section = (kind: string, label: string, items: SidebarItem[]): SidebarSection[] =>
            items.length === 0
                ? []
                : [{ id: `${SEARCH_SECTION_PREFIX}${kind}:${verityHarness.id}`, label, items }];
        return [
            ...section("projects", "Folders", projects),
            ...section("chats", "Chats", chats),
        ];
    });
    return sections.length > 0
        ? sections
        : [
              {
                  id: `${SEARCH_SECTION_PREFIX}none`,
                  items: [],
                  empty: {
                      description: `Nothing matches “${query.trim()}”.`,
                      icon: "search",
                  },
              },
          ];
}

/**
 * The Tasks heading's word on a task act the host refused. A refused leave or
 * move puts the row back where the host has it, and a refused archive leaves
 * it listed, so the reason stands under the heading it is listed in. A
 * refused join names a task that is not listed here at all, and is said in
 * the browse dialog that asked for it instead.
 */
function taskFailureError(verityHarness: AppVerityHarnessEntry): Pick<SidebarSection, "error"> {
    const failures = verityHarness.taskFailures;
    if (failures === undefined || failures.size === 0) return {};
    for (const task of verityHarness.tasks ?? []) {
        const failure = failures.get(task.id);
        if (failure && failure.action !== "join")
            return {
                error: `Could not ${taskFailureVerb(failure.action)} “${task.name}”. ${failure.error.message}`,
            };
    }
    return {};
}

function taskFailureVerb(
    action: "join" | "leave" | "reorder" | "archive" | "unarchive" | "rename",
): string {
    if (action === "reorder") return "move";
    return action;
}

/**
 * The Bots heading's word on a subtask archive or move the host refused. The task is
 * still in its bot's tree, so the reason stands under the heading it is listed
 * in until the reader asks again; a refusal for a task no longer listed has
 * nothing left to explain.
 */
function subtaskFailureError(
    verityHarness: AppVerityHarnessEntry,
    roots: readonly VerityHarnessSubtaskRoot[],
): Pick<SidebarSection, "error"> {
    const failures = verityHarness.subtaskFailures;
    if (failures === undefined || failures.size === 0) return {};
    for (const task of verityHarnessBotSubtasks(roots)) {
        const failure = failures.get(task.conversation.id);
        if (failure)
            return {
                error: `Could not ${failure.action === "archive" ? "archive" : "move"} “${task.conversation.title}”. ${failure.error.message}`,
            };
    }
    return {};
}

function verityHarnessProjectsSection(
    verityHarness: AppVerityHarnessEntry,
    titleShimmerEnabled: boolean,
    shortcutProject?: { readonly projectId: VerityHarnessProjectId; readonly verityHarnessId: string },
    /**
     * The window's folding record, when it keeps one. The whole Projects list
     * folds under its own heading the way a project folds its worktrees, kept
     * in the same record by the section's id; a window that remembers no
     * folding offers no control to fold.
     */
    folded?: ReadonlySet<string>,
): SidebarSection {
    const id = verityHarnessSectionId(verityHarness.id);
    const hidden = folded?.has(id) === true;
    return {
        id,
        // Which machine this is belongs to the connection rail and the window,
        // not to a heading over the list: the heading names the kind of thing
        // beneath it, the way "Bots" does above.
        label: "Folders",
        items: hidden
            ? []
            : verityHarnessSidebarTree(verityHarness)
                  .projects.flatMap((entry) =>
                      sidebarItems(
                          entry,
                          titleShimmerEnabled,
                          shortcutProject?.verityHarnessId === verityHarness.id &&
                              shortcutProject.projectId === entry.project.id,
                      ),
                  )
                  .map((item) => ({
                      ...item,
                      id: verityHarnessItemId(verityHarness.id, item.id),
                      ...verityHarnessSidebarItemAvailability(item, verityHarness),
                  })),
        // The heading stays, so the list can always be shown again from it.
        ...(folded === undefined
            ? {}
            : {
                  secondaryAction: {
                      icon: hidden ? ("eye" as const) : ("eye-off" as const),
                      label: hidden ? "Show projects" : "Hide projects",
                      reveal: "hover" as const,
                  },
              }),
        // What a Verity Harness said when it failed belongs under its own heading.
        ...(verityHarness.status === "error" && verityHarness.message !== undefined
            ? { error: verityHarness.message }
            : {}),
        ...(verityHarness.projects.length === 0 && !hidden
            ? {
                  empty:
                      verityHarness.status === "connected"
                          ? {
                                description: "Sessions the Switchyard starts appear here.",
                                icon: "files" as const,
                                title: "No sessions yet",
                            }
                          : {
                                description: verityHarnessEmptyDescription(verityHarness),
                                icon: "link" as const,
                                title: verityHarnessStatusLabel(verityHarness),
                                actionLabel: "Open settings",
                            },
              }
            : {}),
    };
}

/**
 * Command-number destinations prioritize the project somebody is working in:
 * its main checkout is always first, followed by its visible workspaces. Any
 * remaining digits focus other projects in the sidebar's ordinary top-to-bottom
 * Verity Harness/project order. Sidebar intersects this order with the rows it actually
 * draws, so a folded workspace consumes no number.
 */
function projectShortcutTargets(
    directory: AppVerityHarnessDirectorySnapshot,
    activeVerityHarnessId: string | undefined,
    activeProjectId: VerityHarnessProjectId | undefined,
): readonly SidebarNumberShortcutTarget[] {
    const activeVerityHarness = directory.verityHarnesss.find(
        (verityHarness) => verityHarness.id === activeVerityHarnessId,
    );
    const activeProject = activeVerityHarness?.projects.find(
        (project) => project.id === activeProjectId,
    );
    const target = (
        verityHarness: AppVerityHarnessEntry,
        id: VerityHarnessProjectId | VerityHarnessWorktreeId,
    ): SidebarNumberShortcutTarget => ({
        itemId: verityHarnessItemId(verityHarness.id, id),
        sectionId: verityHarnessSectionId(verityHarness.id),
    });
    return [
        ...(activeVerityHarness && activeProject
            ? [
                  target(activeVerityHarness, activeProject.id),
                  ...activeProject.worktrees.map((worktree) =>
                      target(activeVerityHarness, worktree.id),
                  ),
              ]
            : []),
        ...directory.verityHarnesss.flatMap((verityHarness) =>
            verityHarness.projects.flatMap((project) =>
                verityHarness.id === activeVerityHarness?.id && project.id === activeProject?.id
                    ? []
                    : [target(verityHarness, project.id)],
            ),
        ),
    ];
}

/** One directory entry's unified inner-health and outer-route availability. */
function verityHarnessEntryAvailability(
    verityHarness: AppVerityHarnessEntry,
): VerityHarnessAvailabilitySnapshot | undefined {
    if (!verityHarness.session) return undefined;
    return verityHarnessAvailabilityProject(verityHarness.session.connection.get(), true, {
        status: verityHarness.status,
        ...(verityHarness.message === undefined ? {} : { message: verityHarness.message }),
    });
}

/** The primary Verity Harness backing window-wide settings and chrome. */
export function hostVerityHarness(
    directory: AppVerityHarnessDirectorySnapshot,
): AppVerityHarnessEntry | undefined {
    return directory.verityHarnesss[0];
}

/**
 * What a section says when it is standing empty because its machine has not
 * answered.
 *
 * It does not say there is nothing there. Whatever that machine holds is
 * unknown while the connection is down, and telling the reader their work is
 * gone would be a worse mistake than telling them nothing. So this says only
 * where the connection stands; the failure itself is already stated under the
 * heading, and is not repeated here.
 */
function verityHarnessEmptyDescription(verityHarness: AppVerityHarnessEntry): string {
    if (verityHarness.status === "connecting") return "Connecting to this machine…";
    if (verityHarness.status === "error") return "Its projects will appear once it answers again.";
    return "Connect this machine to see its projects.";
}

function verityHarnessStatusLabel(verityHarness: AppVerityHarnessEntry): string {
    if (verityHarness.status === "connected") return "Connected";
    if (verityHarness.status === "connecting") return "Connecting…";
    return verityHarness.status === "error" ? "Not reachable" : "Disconnected";
}

/**
 * The pinned row that opens the addressed Verity Harness's inbox. It belongs with the
 * pinned rows rather than under a project because the questions it collects come
 * from every session on that machine at once, and the person answering them is
 * working through a queue rather than visiting a repository.
 */
const INBOX_ITEM = "inbox";

/**
 * The row that opens the addressed Verity Harness's artifacts. It gathers from
 * every chat on the machine at once, so it heads the sidebar's first group
 * rather than being filed under any one of them, and it never moves.
 */
const ARTIFACTS_ITEM = "artifacts";

/** A subscription to nothing, for a hook whose store is absent. */
const SUBSCRIBE_NONE = (): (() => void) => () => undefined;

/** How many todos a list holds open, headings aside, once it has been read. */
function todoListActiveCount(store: VerityHarnessTodoListStore | undefined): number | undefined {
    const list = store?.get();
    return list?.status === "ready"
        ? list.active.filter((todo) => verityHarnessTodoHeading(todo.text) === undefined).length
        : undefined;
}

/**
 * The workspace window. It owns no product state: it subscribes to the directory
 * of Verity Harnesss, renders their projects as one sidebar, and hands the addressed Verity Harness's
 * own stores to the surface below. A Verity Harness that is still connecting, or one the
 * reader has disconnected from, keeps the sidebar and states itself in the
 * content area instead of taking the window away.
 */
export function AppVerityHarnessView(props: AppVerityHarnessViewProps) {
    const directory = useSyncExternalStore(
        props.verityHarnesss.subscribe,
        props.verityHarnesss.get,
        props.verityHarnesss.get,
    );
    const appearance = useSyncExternalStore(
        props.appearance.subscribe,
        props.appearance.get,
        props.appearance.get,
    );
    // Read through a store that never changes when the host supplies none, so
    // the hook order does not depend on whether one was supplied.
    const settingsStore = props.settings ?? settingsStoreNone;
    const settings = useSyncExternalStore(
        settingsStore.subscribe,
        settingsStore.get,
        settingsStore.get,
    );
    const statusBarStore = props.statusBar ?? statusBarStoreNoop;
    const statusBar = useSyncExternalStore(
        statusBarStore.subscribe,
        statusBarStore.get,
        statusBarStore.get,
    );
    const titleShimmerStore = props.titleShimmer ?? titleShimmerStoreNoop;
    const titleShimmerEnabled = useSyncExternalStore(
        titleShimmerStore.subscribe,
        titleShimmerStore.get,
        titleShimmerStore.get,
    ).titleShimmerEnabled;
    // The order the reader arranged the pinned rows in belongs to the window
    // rather than to any one Verity Harness, so a machine going away rearranges nothing.
    const experimentsStore = props.experiments ?? experimentsStoreNoop;
    // The inbox and folders are still being built, so they are offered only to
    // a reader who has asked for unfinished work in settings. The switch is
    // read here so their routes, sidebar rows, and dialogs cannot disagree
    // about whether the surfaces exist.
    const experimental = useSyncExternalStore(
        experimentsStore.subscribe,
        experimentsStore.get,
        experimentsStore.get,
    );
    // Whether the reader asked in settings for the Projects sections to be
    // left out. It is the window's own choice, so it applies to every
    // connection at once and changes the sidebar the moment it is made.
    const projectsVisibilityStore = props.projectsVisibility ?? projectsVisibilityStoreNoop;
    const projectsHidden = useSyncExternalStore(
        projectsVisibilityStore.subscribe,
        projectsVisibilityStore.get,
        projectsVisibilityStore.get,
    ).projectsHidden;
    const navigationOrderStore = props.navigationOrder ?? verityHarnessNavigationOrderStoreNoop;
    const navigationOrder = useSyncExternalStore(
        navigationOrderStore.subscribe,
        navigationOrderStore.get,
        navigationOrderStore.get,
    );
    // Which projects and folders the reader folded shut. Like the order above it
    // this belongs to the window: a machine going away must not unfold the tree
    // somebody arranged, and coming back must not fold it again.
    const sidebarCollapseStore = props.sidebarCollapse ?? verityHarnessSidebarCollapseStoreNoop;
    const sidebarCollapse = useSyncExternalStore(
        sidebarCollapseStore.subscribe,
        sidebarCollapseStore.get,
        sidebarCollapseStore.get,
    );
    // What the sidebar's search field holds; anything in it replaces the
    // sidebar's contents with what matches.
    const sidebarSearchStore = props.sidebarSearch ?? verityHarnessSidebarSearchStoreNoop;
    const sidebarSearch = useSyncExternalStore(
        sidebarSearchStore.subscribe,
        sidebarSearchStore.get,
        sidebarSearchStore.get,
    );
    const searching = sidebarSearch.query.trim().length > 0;
    // Which bots the reader muted or hid. Each machine keeps the reader's own
    // choices, and the window keeps its last copy of them, so a machine
    // dropping off neither unmutes nor reveals one.
    const attentionStore = props.attention ?? verityHarnessAttentionStoreNoop;
    const attention = useSyncExternalStore(
        attentionStore.subscribe,
        attentionStore.get,
        attentionStore.get,
    );
    const sidebarVisibilityStore = props.sidebarVisibility ?? verityHarnessSidebarVisibilityStoreNoop;
    const sidebarVisibility = useSyncExternalStore(
        sidebarVisibilityStore.subscribe,
        sidebarVisibilityStore.get,
        sidebarVisibilityStore.get,
    );
    // The palette is opened from anywhere in the window, so the key that opens
    // it is bound here rather than inside a workspace. Only whether it is open
    // is read here: what it holds is the palette's own business, and reading
    // the query at this level would re-render the whole window per keystroke.
    const commandPaletteStore = props.commandPalette ?? commandPaletteStoreNoop;
    const commandPaletteOpen = useSyncExternalStore(
        commandPaletteStore.subscribe,
        () => commandPaletteStore.get().open,
        () => commandPaletteStore.get().open,
    );
    const windowStateStore = props.windowState ?? verityHarnessWindowStoreNoop;
    const windowState = useSyncExternalStore(
        windowStateStore.subscribe,
        windowStateStore.get,
        windowStateStore.get,
    );
    const active =
        directory.verityHarnesss.find((verityHarness) => verityHarness.id === props.verityHarnessId) ??
        directory.verityHarnesss[0] ??
        undefined;
    const viewerId = verityHarnessOwnerAuthor.id;
    const activeAvailability = active ? verityHarnessEntryAvailability(active) : undefined;
    const addressedProject =
        active && props.groupId ? rowOwnerFind(active.projects, props.groupId)?.project : undefined;
    const shortcutProject = activeAvailability?.online ? addressedProject : undefined;
    // ponytail: the Switchyard chooses folders, so v1 never offers a new workspace (worktree).
    const activeVerityHarnessOnline = (): boolean => {
        const current = props.verityHarnesss.get();
        const verityHarness =
            current.verityHarnesss.find((entry) => entry.id === props.verityHarnessId) ??
            current.verityHarnesss[0] ??
            undefined;
        return verityHarness ? (verityHarnessEntryAvailability(verityHarness)?.online ?? false) : false;
    };
    const verityHarnessOf = (verityHarnessId: string) =>
        directory.verityHarnesss.find((verityHarness) => verityHarness.id === verityHarnessId);
    // The pinned row carries a live count, so the window subscribes to the
    // addressed Verity Harness's inbox whether or not the inbox itself is open: the point of
    // the count is to be seen while the reader is doing something else.
    const inboxStore = active?.session?.inbox ?? verityHarnessInboxStoreNoop;
    const inbox = useSyncExternalStore(inboxStore.subscribe, inboxStore.get, inboxStore.get);
    const inboxPending = inbox.pending.length;
    // Whether the addressed Verity Harness keeps artifacts at all. The catalog is
    // read whether or not it is on screen, because the panel beside every chat
    // exists only once the machine has answered that it does; one too old to
    // know about them answers 404 and is offered no panel. The sidebar's row
    // stays either way, and its page says when there is nothing to show.
    // ponytail: artifacts and Surfaces are left out of v1; their catalogs stay empty.
    const artifactCatalog: VerityHarnessArtifactCatalogStore = verityHarnessArtifactCatalogStoreNoop;
    const artifactsAvailable = useSyncExternalStore(
        artifactCatalog.subscribe,
        () => artifactCatalog.get().availability === "available",
        () => artifactCatalog.get().availability === "available",
    );
    // The addressed Verity Harness's Surfaces: the sidebar's own list of them and
    // the dialogs that browse and make them read this one catalog, whatever is
    // on screen. One too old to keep Surfaces answers 404 and is offered none.
    const surfaceCatalogStore: VerityHarnessSurfaceCatalogStore = verityHarnessSurfaceCatalogStoreNoop;
    const surfaceCatalog = useSyncExternalStore(
        surfaceCatalogStore.subscribe,
        surfaceCatalogStore.get,
        surfaceCatalogStore.get,
    );
    const surfaceSupportStore = verityHarnessSurfaceSupportStoreNone;
    const surfaceSupport = useSyncExternalStore(
        surfaceSupportStore.subscribe,
        surfaceSupportStore.get,
        surfaceSupportStore.get,
    );
    const activeTodoCounts = surfaceCatalog.activeTodoCounts;
    const desktop = props.platform === "desktop";
    const updateHost = hostVerityHarness(directory);
    // Tiers are one list for the window, remembered by the host: every
    // machine's Changes is split by the same tiers Settings shows.
    const changeTiersStore = updateHost?.session?.workspace.changeTiers;
    // The pinned rows as the window offers them. What the reader has made of
    // that order is applied below, so this list only ever states which rows this
    // window has and what each one is.
    // The inbox belongs to the addressed machine, so it appears only while that
    // machine is reachable: a queue of questions is meaningless from a Verity Harness that
    // cannot say what it is waiting on.
    const pinnedOffered: SidebarItem[] =
        experimental.inbox && active?.session?.inbox
            ? [
                  {
                      badge: inboxPending,
                      icon: "bell",
                      id: INBOX_ITEM,
                      kind: "action",
                      label: "Inbox",
                  },
              ]
            : [];
    const pinned = pinnedArrange(pinnedOffered, navigationOrder.order);
    // Search heads the open sidebar, and opens the same palette as ⌘K.
    const sidebarSearchRow = props.commandPalette
        ? {
              label: "Search",
              shortcut: APP_SHORTCUTS.paletteOpen,
              onOpen: () => commandPaletteStore.paletteOpen(),
          }
        : undefined;
    const sidebarFooter = (
        <SidebarFooter
            {...(props.viewerName
                ? {
                      name: props.viewerName,
                      initials: props.viewerName.slice(0, 1).toUpperCase(),
                  }
                : {})}
            onSettingsOpen={props.onSettingsOpen}
        />
    );
    const sidebar = (
        <Sidebar
            // A search replaces everything below the field, pinned rows too.
            actions={searching ? [] : pinned}
            {...(sidebarSearchRow ? { searchRow: sidebarSearchRow } : {})}
            {...(props.sidebarSearch
                ? {
                      search: {
                          onValueChange: sidebarSearchStore.queryUpdate,
                          placeholder: "Search",
                          value: sidebarSearch.query,
                      },
                  }
                : {})}
            numberShortcuts="navigate"
            numberShortcutTargets={projectShortcutTargets(
                directory,
                active?.id,
                addressedProject?.id,
            )}
            activeItemId={
                experimental.inbox && props.inboxOpen
                    ? INBOX_ITEM
                    : props.groupId
                          ? verityHarnessItemId(
                                props.verityHarnessId,
                                activeRowId(
                                    active?.bots ?? [],
                                    active?.tasks ?? [],
                                    props.groupId,
                                    props.chatId,
                                ),
                            )
                          : ""
            }
            // The integrated band holds the toggle and search in this lane, so
            // the product mark stands down.
            brand={false}
            footer={sidebarFooter}
            headerAccessory={
                // Reachability is the footer's line, not this heading's. What
                // stays here is what only this list can
                // say: that the Verity Harness is up and still did not hand over its
                // sessions.
                active?.status === "connected" && active.projectsStatus === "error" ? (
                    <Banner
                        action={{
                            label: "Retry",
                            onClick: () => active.session?.workspace.conversationListRetry(),
                        }}
                        tone="danger"
                        title="Sessions unavailable"
                    >
                        {`${active.label} did not return its projects.`}
                    </Banner>
                ) : active?.status === "connected" && active.projectsStatus === "loading" ? (
                    // Also only while the Verity Harness is up. Losing it resets the list to
                    // loading, and "Loading sessions…" under a footer saying the
                    // machine is unreachable is a promise nothing is keeping.
                    <Banner tone="neutral">Loading sessions…</Banner>
                ) : undefined
            }
            itemMenuItems={(item) => {
                const row = verityHarnessItemParse(item.id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (!verityHarness) return [];
                // A chat a search found is only opened from here.
                if (chatRowParse(row.id) !== undefined) return [];
                if (verityHarness.status !== "connected") {
                    // Muting and hiding are this window's own record, so a
                    // bot keeps offering them while its machine is away.
                    const bot = verityHarness.bots.find((entry) => entry.workspaceId === row.id);
                    return bot && props.attention
                        ? botAttentionMenuItems(
                              verityHarnessBotAttention(attention, verityHarness.id, bot.id),
                          )
                        : [];
                }
                return rowMenuItems(
                        verityHarness.projects,
                        verityHarness.bots,
                        verityHarness.tasks ?? [],
                        { ...item, id: row.id },
                        verityHarnessTaskCreateSupported(verityHarness),
                        props.attention
                            ? (bot) => verityHarnessBotAttention(attention, verityHarness.id, bot.id)
                            : undefined,
                    );
            }}
            // Each heading makes its own kind of thing on the Verity Harness it
            // names: a bot is named on a surface of its own, a project is chosen
            // from this machine's folders.
            onSectionAction={(sectionId, source) => {
                const section = verityHarnessSectionParse(sectionId);
                if (!section) return;
                // Folding the list is this window's own record, whatever the
                // machine behind it is doing. The Tasks heading's second
                // control browses instead, below.
                if (source === "secondary" && section.kind !== "tasks") {
                    sidebarCollapseStore.rowCollapseToggle(sectionId);
                    return;
                }
                if (verityHarnessOf(section.verityHarnessId)?.status !== "connected")
                    props.onSettingsOpen();
            }}
            itemRename={{
                actionId: ROW_MENU_RENAME,
                onSubmit: (item, name) => {
                    const row = verityHarnessItemParse(item.id);
                    const verityHarness = verityHarnessOf(row.verityHarnessId);
                    const workspace = verityHarness?.session?.workspace;
                    if (verityHarness?.status !== "connected" || !workspace) return;
                    const task = verityHarness.tasks?.find((entry) => entry.workspaceId === row.id);
                    if (task) {
                        void workspace.taskRename(task.id, name).catch(() => undefined);
                        return;
                    }
                    const bot = verityHarness.bots.find((entry) => entry.workspaceId === row.id);
                    if (bot) {
                        void workspace.botRename(bot.id, name).catch(() => undefined);
                        return;
                    }
                    const owner = rowOwnerFind(verityHarness.projects, row.id);
                    if (!owner) return;
                    void (
                        owner.worktreeId
                            ? workspace.worktreeRename(owner.project.id, owner.worktreeId, name)
                            : workspace.projectRename(owner.project.id, name)
                    ).catch(() => undefined);
                },
            }}
            onItemMenuSelect={(item, actionId) => {
                const row = verityHarnessItemParse(item.id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (!verityHarness) return;
                const attentionBot = verityHarness.bots.find(
                    (candidate) => candidate.workspaceId === row.id,
                );
                if (attentionBot && actionId === ROW_MENU_MUTE) {
                    attentionStore.botMutedUpdate(
                        verityHarness.id,
                        attentionBot.id,
                        verityHarnessBotAttention(attention, verityHarness.id, attentionBot.id) !==
                            "muted",
                    );
                    return;
                }
                // The open conversation stays open: a hidden bot only leaves
                // the list, so hiding the one being read moves nobody.
                if (attentionBot && actionId === ROW_MENU_HIDE) {
                    attentionStore.botHiddenUpdate(verityHarness.id, attentionBot.id, true);
                    return;
                }
                if (verityHarness.status !== "connected") return;
                const workspace = verityHarness.session?.workspace;
                if (!workspace) return;
                const subtask = verityHarnessBotSubtasks([
                    ...verityHarness.bots,
                    ...(verityHarness.tasks ?? []),
                ]).find((task) => task.conversation.id === row.id);
                if (subtask) {
                    // No navigation, for the reason the archive below gives.
                    if (actionId === ROW_MENU_ARCHIVE)
                        void workspace
                            .subtaskArchive(subtask.conversation.id as VerityHarnessSessionId)
                            .catch(() => undefined);
                    return;
                }
                const task = verityHarness.tasks?.find((entry) => entry.workspaceId === row.id);
                if (task) {
                    // No navigation either way: the task leaves the list when
                    // the host's own catalog stops listing it, and the
                    // workspace follows that, so a refusal strands nobody.
                    if (actionId === ROW_MENU_LEAVE)
                        void workspace.taskLeave(task.id).catch(() => undefined);
                    if (actionId === ROW_MENU_ARCHIVE && task.canArchive)
                        void workspace.taskArchive(task.id).catch(() => undefined);
                    return;
                }
                const bot = verityHarness.bots.find((candidate) => candidate.workspaceId === row.id);
                if (bot) {
                    if (actionId === ROW_MENU_ARCHIVE)
                        void workspace.botArchive(bot.id).catch(() => undefined);
                    return;
                }
                const owner = rowOwnerFind(verityHarness.projects, row.id);
                if (!owner) return;
                if (actionId === ROW_MENU_SETTINGS) {
                    workspace.renameOpen(owner.project.id, undefined);
                    return;
                }
                if (actionId !== ROW_MENU_ARCHIVE) return;
                // Deliberately no navigation here. An archive that the host
                // refuses would have ejected the reader from a project that is
                // still there, and an archive performed from another window or
                // another machine would not have moved them at all. Leaving the
                // addressed group is one thing, driven by the host's own catalog
                // no longer holding it, and the workspace reports that.
                void (
                    owner.worktreeId
                        ? workspace.worktreeArchive(owner.project.id, owner.worktreeId)
                        : workspace.projectArchive(owner.project.id)
                ).catch(() => undefined);
            }}
            // The Bots heading's menu of hidden bots puts one, or all, back.
            onSectionMenuSelect={(sectionId, _source, actionId) => {
                const section = verityHarnessSectionParse(sectionId);
                if (section?.kind !== "bots") return;
                const verityHarness = verityHarnessOf(section.verityHarnessId);
                if (!verityHarness) return;
                for (const bot of verityHarness.bots)
                    if (
                        actionId === BOTS_MENU_SHOW_ALL ||
                        actionId === `${BOTS_MENU_SHOW_PREFIX}${bot.id}`
                    )
                        attentionStore.botHiddenUpdate(verityHarness.id, bot.id, false);
            }}
            // Addressing a group opens the tab it was left on, so a list row
            // lands back where the reader was rather than on an empty screen.
            // Once every remembered tab is gone, its first session is what the
            // group still has to show.
            onItemSelect={(id) => {
                if (id === INBOX_ITEM) {
                    props.onInboxOpen?.();
                    return;
                }
                const row = verityHarnessItemParse(id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (!verityHarness) return;
                const destination = rowDestination(verityHarness, row.id);
                workspaceChangesShowOnOpen(
                    verityHarness.session?.workspace,
                    verityHarness.projects
                        .flatMap((project) => [project, ...project.worktrees])
                        .find((group) => group.id === row.id),
                );
                if (destination)
                    props.onChatSelect(verityHarness.id, destination.groupId, destination.chatId);
            }}
            // Pointing at a row loads the conversation it would open, so that
            // selecting it shows the conversation at once.
            onItemIntent={(id) => {
                const row = verityHarnessItemParse(id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (verityHarness?.status !== "connected" || surfaceRowParse(row.id) !== undefined)
                    return;
                const chatId = rowDestination(verityHarness, row.id)?.chatId;
                if (chatId !== undefined)
                    verityHarness.session?.workspace.conversationPrefetch(
                        chatId as VerityHarnessSessionId,
                    );
            }}
            onItemAction={(id) => {
                const row = verityHarnessItemParse(id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (!verityHarness) return;
                if (verityHarness.status !== "connected") return;
                // The control on a joined Surface leaves it, as a task's does;
                // on one a search found, it joins it.
                const surfaceId = surfaceRowParse(row.id);
                if (surfaceId !== undefined) {
                    const catalog = verityHarness.session?.surfaces?.catalog();
                    if (catalog?.get().joined.some((surface) => surface.id === surfaceId))
                        catalog.surfaceLeave(surfaceId);
                    else catalog?.surfaceJoin(surfaceId);
                    return;
                }
                const workspace = verityHarness.session?.workspace;
                // The control on a task leaves it — the reader's own list
                // loses the row, and the task carries on for everyone else.
                const task = verityHarness.tasks?.find((entry) => entry.workspaceId === row.id);
                if (task && workspace) {
                    void workspace.taskLeave(task.id).catch(() => undefined);
                    return;
                }
                const owner = rowOwnerFind(verityHarness.projects, row.id);
                if (!owner || !workspace) return;
                // The plus on a project adds a worktree; the control on a
                // worktree archives it.
                void (
                    owner.worktreeId
                        ? workspace.worktreeArchive(owner.project.id, owner.worktreeId)
                        : workspace.worktreeCreate(owner.project.id)
                ).catch(() => undefined);
            }}
            // The cog on a project row. Only project rows carry one, and the
            // settings surface is the same one the row's menu opens.
            onItemSecondaryAction={(id) => {
                const row = verityHarnessItemParse(id);
                const verityHarness = verityHarnessOf(row.verityHarnessId);
                if (!verityHarness) return;
                if (verityHarness.status !== "connected") return;
                const workspace = verityHarness.session?.workspace;
                const owner = rowOwnerFind(verityHarness.projects, row.id);
                if (!owner || owner.worktreeId || !workspace) return;
                workspace.renameOpen(owner.project.id, undefined);
            }}
            {...(props.navigationOrder
                ? {
                      onActionReorder: (move: SidebarReorder) => {
                          props.navigationOrder?.itemReorder(
                              move.id,
                              move.afterId,
                              pinned.map((row) => row.id),
                          );
                      },
                  }
                : {})}
            onItemReorder={(sectionId, move) => {
                const section = verityHarnessSectionParse(sectionId);
                if (!section) return;
                const verityHarness = verityHarnessOf(section.verityHarnessId);
                if (verityHarness?.status !== "connected") return;
                // Surfaces are arranged among themselves, in the reader's own
                // order; nobody else's sidebar changes.
                if (section.kind === "surfaces") {
                    const moved = surfaceRowParse(verityHarnessItemParse(move.id).id);
                    const after =
                        move.afterId === null
                            ? null
                            : surfaceRowParse(verityHarnessItemParse(move.afterId).id);
                    if (moved === undefined || after === undefined) return;
                    verityHarness.session?.surfaces?.catalog().surfaceReorder(moved, after);
                    return;
                }
                const workspace = verityHarness.session?.workspace;
                if (!workspace) return;
                const moved = verityHarnessItemParse(move.id).id;
                const after = move.afterId === null ? null : verityHarnessItemParse(move.afterId).id;
                // A task's row is addressed by its workspace, the way a bot's
                // is, and the move lands in the reader's own order — nobody
                // else's list changes.
                if (section.kind === "tasks") {
                    if (move.parentId) {
                        void workspace
                            .subtaskReorder(
                                moved as VerityHarnessSessionId,
                                after as VerityHarnessSessionId | null,
                            )
                            .catch(() => undefined);
                        return;
                    }
                    const taskOf = (workspaceId: string | null) =>
                        workspaceId === null
                            ? undefined
                            : verityHarness.tasks?.find((task) => task.workspaceId === workspaceId);
                    const movedTask = taskOf(moved);
                    if (!movedTask) return;
                    void workspace
                        .taskReorder(movedTask.id, taskOf(after)?.id ?? null)
                        .catch(() => undefined);
                    return;
                }
                // A bot's row is addressed by its workspace, so the move the
                // sidebar reports names workspaces and the bots behind them are
                // what is actually arranged.
                if (section.kind === "bots") {
                    // A nested drag only ever rearranges one parent's children,
                    // so it is a subtask moved among its siblings. Its row is
                    // addressed by its conversation, which is the task.
                    if (move.parentId) {
                        void workspace
                            .subtaskReorder(
                                moved as VerityHarnessSessionId,
                                after as VerityHarnessSessionId | null,
                            )
                            .catch(() => undefined);
                        return;
                    }
                    const botOf = (workspaceId: string | null) =>
                        workspaceId === null
                            ? undefined
                            : verityHarness.bots.find((bot) => bot.workspaceId === workspaceId);
                    const movedBot = botOf(moved);
                    if (!movedBot) return;
                    void workspace
                        .botReorder(movedBot.id, botOf(after)?.id ?? null)
                        .catch(() => undefined);
                    return;
                }
                // A drag inside a project rearranges its worktrees; a drag
                // at the top level rearranges the projects themselves.
                void (
                    move.parentId
                        ? workspace.worktreeReorder(
                              verityHarnessItemParse(move.parentId).id as VerityHarnessProjectId,
                              moved as VerityHarnessWorktreeId,
                              after as VerityHarnessWorktreeId | null,
                          )
                        : workspace.projectReorder(
                              moved as VerityHarnessProjectId,
                              after as VerityHarnessProjectId | null,
                          )
                ).catch(() => undefined);
            }}
            // A row is folded shut by this window's own record, so a project
            // whose checkouts are hidden stays hidden as its Verity Harness comes and goes.
            {...(props.sidebarCollapse
                ? {
                      onItemCollapseToggle: (id: string) => {
                          sidebarCollapseStore.rowCollapseToggle(id);
                      },
                  }
                : {})}
            sections={
                searching
                    ? verityHarnessSearchSections(
                          sidebarSearch.query,
                          directory,
                          titleShimmerEnabled,
                          projectsHidden,
                      )
                    : verityHarnessSections(
                          directory,
                          titleShimmerEnabled,
                          projectsHidden,
                          attention,
                          undefined,
                          props.sidebarCollapse ? sidebarCollapse.collapsed : undefined,
                      )
            }
        />
    );

    // What the palette and the held-Command card are both about. The update is
    // offered only once it is downloaded and there is something to apply it
    // with, which is the same test the sidebar's own update control makes.
    const paletteSubject: VerityHarnessPaletteSubject = {
        bots: active?.bots ?? [],
        tasks: active?.tasks ?? NO_TASKS,
        chatId: props.chatId,
        groupId: props.groupId,
        verityHarnessId: active?.id ?? props.verityHarnessId,
        online: activeAvailability?.online === true,
        projects: active?.projects ?? NO_PROJECTS,
        updateReady: undefined,
        workspace: active?.session?.workspace,
        workspaceCreateProjectId: undefined,
        taskCreateAvailable: false,
    };
    // The same suggestions the empty palette offers, on the gesture the reader
    // already has for discovering chords. The shell mounts it only while
    // Command is held, so this card's own reading of the workspace lasts
    // exactly as long as the hold. A window with no palette shows no card: its
    // footer promises ⌘K, and a promise nothing answers is worse than silence.
    const paletteHints = !props.commandPalette ? undefined : active?.session?.workspace ? (
        <VerityHarnessQuickActionsSurface {...paletteSubject} workspace={active.session.workspace} />
    ) : (
        <VerityHarnessQuickActions {...paletteSubject} facts={PALETTE_WORKSPACE_ABSENT} />
    );
    const paletteActions: VerityHarnessPaletteActions = {
        appearance: props.appearance,
        experiments: experimentsStore,
        verityHarnessOnline: activeVerityHarnessOnline,
        onChatSelect: props.onChatSelect,
        onFileSelect: props.onFileSelect,
        onSettingsOpen: props.onSettingsOpen,
        onSettingsSectionOpen: props.onSettingsSectionOpen,
        store: commandPaletteStore,
        settings: settingsStore,
        titleShimmer: titleShimmerStore,
    };

    // Which screen the window is showing. It is a value rather than a set of
    // early returns because the window's own dialogs are mounted beside it: a
    // surface that answers on one route and not another is not a window-level
    // surface at all.
    const routeContent = (): ReactNode => {
        // The inbox belongs to the addressed machine, so it is shown only while that
        // machine has stores to answer through.
        if (experimental.inbox && props.inboxOpen && active?.session?.inbox)
            return (
                <>
                    {desktop ? <WindowDragRegion /> : null}
                    <VerityHarnessInboxSurface
                        onOpenSession={(verityHarnessId, groupId, chatId) =>
                            props.onChatSelect(verityHarnessId, groupId, chatId)
                        }
                        projects={active.projects}
                        verityHarnessId={active.id}
                        verityHarnessOnline={activeVerityHarnessOnline}
                        snapshot={inbox}
                        store={active.session.inbox}
                        {...(activeAvailability?.refusal === undefined
                            ? {}
                            : { unavailable: activeAvailability.refusal })}
                    />
                </>
            );

        if (active?.session)
            return (
                <VerityHarnessWorkspaceSurface
                    availability={
                        activeAvailability ??
                        verityHarnessAvailabilityProject(active.session.connection.get(), true, {
                            status: active.status,
                            ...(active.message === undefined ? {} : { message: active.message }),
                        })
                    }
                    appearance={props.appearance}
                    htmlPreview={props.htmlPreview}
                    mediaWindow={props.mediaWindow}
                    chatId={props.chatId}
                    clock={active.session.clock}
                    groupId={props.groupId}
                    key={active.id}
                    onChatSelect={(groupId, chatId, replace) =>
                        props.onChatSelect(active.id, groupId, chatId, replace)
                    }
                    onChatClose={(groupId, chatId, fallbackChatId) =>
                        props.onChatClose?.(active.id, groupId, chatId, fallbackChatId) ?? false
                    }
                    onFileClose={(groupId, path) => props.onFileClose(active.id, groupId, path)}
                    onFileSelect={(groupId, chatId, path, kind, replace) =>
                        props.onFileSelect(active.id, groupId, chatId, path, kind, replace)
                    }
                    onExternalLinkOpen={props.onExternalLinkOpen ?? openExternalLink}
                    linkOpenDefault={settings.linkOpenPlacement}
                    platform={props.platform}
                    projects={active.projects}
                    verityHarnessOnline={activeVerityHarnessOnline}
                    providerUsage={active.session.providerUsage}
                    titleShimmerEnabled={titleShimmerEnabled}
                    viewerId={viewerId}
                    workspace={active.session.workspace}
                    {...(changeTiersStore === undefined ? {} : { changeTiers: changeTiersStore })}
                />
            );
        // The host Verity Harness has no live stores yet — it is still connecting, or it could
        // not be reached. The sidebar stays so the window keeps its shape while
        // that resolves; anything the reader can do about it is a settings act,
        // which is where the control points.
        return (
            <>
                {desktop ? <WindowDragRegion /> : null}
                <EmptyState
                    action={{
                        label: "Open settings",
                        icon: "settings",
                        onClick: props.onSettingsOpen,
                    }}
                    description={
                        active
                            ? (active.message ??
                              (active.status === "connecting"
                                  ? `Connecting to ${active.label}…`
                                  : `${active.label} is disconnected.`))
                            : "Waiting for this machine's Verity Harness."
                    }
                    icon={active?.status === "error" ? "shield" : "link"}
                    size="panel"
                    title={active ? active.label : "No machine"}
                />
            </>
        );
    };

    return (
        <VerityHarnessVersionProvider lastKnownVersion={active?.version}>
            {/* Window chrome has one lifetime. Verity Harness workspaces keep their own
                keyed lifetimes inside its content region, so changing machines
                resets machine-owned UI without rebuilding this sidebar's DOM,
                focus, width, collapsed state, or scroll position. */}
            <AppShell
                sidebarCollapsible
                {...(props.sidebarVisibility
                    ? {
                          sidebarCollapsed: sidebarVisibility.hidden,
                          onSidebarCollapsedChange: sidebarVisibilityStore.sidebarHiddenUpdate,
                          sidebarDefaultWidth: sidebarVisibility.width,
                          onSidebarWidthChange: sidebarVisibilityStore.sidebarWidthUpdate,
                      }
                    : {})}
                shortcutHints="interactive"
                shortcutHintsSurface={paletteHints}
                windowControls={desktop}
                windowFullScreen={windowState.fullScreen}
                connectionRail={windowState.connectionRail}
                sidebar={sidebar}
                // One band holds the sidebar toggle, search, and the tabs; the
                // surface header is gone.
                navigationChrome="integrated"
                sidebarCollapsedLayout="overlay"
                {...(props.commandPalette
                    ? {
                          sidebarSearchAction: {
                              label: "Search",
                              onClick: () => commandPaletteStore.paletteOpen(),
                          },
                      }
                    : {})}
            >
                {routeContent()}
            </AppShell>
            {/* Command-K belongs to the window rather than to a workspace: it is
                offered on every route, including the ones no machine is behind.
                It only opens. The dispatcher stands down while any dialog is
                showing, so the palette's own key closes it from inside the card
                and the two never fight over one chord.

                A host that keeps no palette binds nothing: swallowing the chord
                to do nothing with it is worse than leaving it to whatever else
                the reader has bound Command-K to. */}
            {props.commandPalette ? (
                <WindowShortcuts
                    actions={[
                        {
                            run: () => commandPaletteStore.paletteOpen(),
                            shortcut: APP_SHORTCUTS.paletteOpen,
                        },
                    ]}
                />
            ) : null}
            {/* The window's own dialogs, mounted once beside whatever screen is
                showing rather than inside one of them. Naming a row belongs to
                the sidebar, and Create belongs to the window: both are reached
                from chrome that is on every route, so a cog or a Create that
                answered on the workspace and did nothing on the inbox would not
                be a control. Being outside the screen is also what lets a task
                being written survive the route notifications underneath it. */}
            {active?.session?.workspace ? (
                <VerityHarnessWindowDialogs
                    projects={active.projects}
                    verityHarnessOnline={activeVerityHarnessOnline}
                    onTaskOpen={(task) => {
                        active.session?.workspace.taskBrowseClose();
                        props.onChatSelect(active.id, task.workspaceId, task.conversation.id);
                    }}
                    workspace={active.session.workspace}
                    {...(activeAvailability?.refusal === undefined
                        ? {}
                        : { unavailable: activeAvailability.refusal })}
                />
            ) : null}
            {/* The palette is mounted only while it is open, so nothing in the
                window pays for a surface nobody has asked for, and its own
                subscriptions — the workspace above all — start with it. */}
            {commandPaletteOpen ? (
                active?.session?.workspace ? (
                    <VerityHarnessCommandPaletteSurface
                        {...paletteSubject}
                        workspace={active.session.workspace}
                        {...paletteActions}
                    />
                ) : (
                    <VerityHarnessCommandPalette
                        {...paletteSubject}
                        {...paletteActions}
                        facts={PALETTE_WORKSPACE_ABSENT}
                    />
                )
            ) : null}
        </VerityHarnessVersionProvider>
    );
}

/**
 * What the palette and its held-Command preview are both about: the machine on
 * screen, where in it the reader is standing, and what this window could do
 * from there. Both surfaces answer the same question, so neither is given its
 * own idea of the subject.
 */
interface VerityHarnessPaletteSubject {
    verityHarnessId: string;
    projects: readonly VerityHarnessProjectGroup[];
    bots: readonly VerityHarnessBot[];
    tasks: readonly VerityHarnessTask[];
    groupId?: string;
    chatId?: string;
    /** Whether the machine can be asked to do anything at this moment. */
    online: boolean;
    /** The project a new workspace would be made in, when there is one. */
    workspaceCreateProjectId?: VerityHarnessProjectId;
    /** Whether a new task can be made on this machine right now. */
    taskCreateAvailable: boolean;
    updateReady?: { readonly action: "refresh" | "restart"; readonly version?: string };
    workspace?: VerityHarnessWorkspaceStore;
}

/** The window acts the palette can commit to. */
interface VerityHarnessPaletteActions {
    appearance: AppearanceStore;
    experiments: ExperimentsStore;
    settings: VerityHarnessSettingsStore;
    titleShimmer: TitleShimmerStore;
    store: CommandPaletteStore;
    verityHarnessOnline: () => boolean;
    onChatSelect(verityHarnessId: string, groupId: string | undefined, chatId?: string): void;
    onFileSelect(
        verityHarnessId: string,
        groupId: string,
        chatId: string | undefined,
        path: string,
        kind: VerityHarnessFileTabKind,
    ): void;
    onSettingsOpen(): void;
    onSettingsSectionOpen?(section: string): void;
    onUpdateApply?(): void;
    onTaskCreateOpen?(verityHarnessId: string): void;
}

/**
 * The part of the offer only the open workspace can answer: which sessions it
 * has closed, what its strip currently holds, whether it can take another chat,
 * and which session each of its groups would resume.
 */
interface VerityHarnessPaletteFacts {
    readonly archivedSessions: readonly VerityHarnessSessionSummary[];
    readonly tabs: readonly CommandPaletteTab[];
    readonly sessionCreateAvailable: boolean;
    readonly groupResume?: ReadonlyMap<VerityHarnessGroupId, VerityHarnessSessionId>;
}

/**
 * What a window with no workspace behind it can say. It offers no chats it
 * would not be able to open and no creation it could not perform, which leaves
 * the palette its workspaces, its settings, and the way into them.
 */
const PALETTE_WORKSPACE_ABSENT: VerityHarnessPaletteFacts = {
    archivedSessions: [],
    sessionCreateAvailable: false,
    tabs: [],
};

/** The open workspace's strip, sessions and files together in the reader's order. */
function paletteTabs(
    workspace: VerityHarnessWorkspaceSnapshot,
    openGroup: OpenGroup | undefined,
): CommandPaletteTab[] {
    if (!openGroup) return [];
    return tabsOrdered<CommandPaletteTab>(
        [
            ...openGroup.conversations.map((summary) => ({
                kind: "session" as const,
                id: summary.id,
                title: summary.title,
            })),
            ...workspace.fileTabs
                .filter((tab) => tab.groupId === openGroup.id && tab.placement === "main")
                .map((tab) => ({
                    kind: "file" as const,
                    id: tab.id,
                    path: tab.path,
                    fileKind: tab.kind,
                    icon: fileTabIcon(tab.path, tab.kind),
                })),
        ],
        workspace.tabOrder,
    );
}

/**
 * The workspace's answer, read once for whichever palette surface is showing.
 *
 * Whether another chat may be started here is the workspace's own rule, taken
 * from the same three facts the workspace surface's own control reads, so the
 * palette never offers a New chat that screen would have greyed out.
 */
function paletteFacts(
    workspace: VerityHarnessWorkspaceSnapshot,
    groupId: string | undefined,
    online: boolean,
): VerityHarnessPaletteFacts {
    const rows = workspace.list.projects.type === "ready" ? workspace.list.projects.value : [];
    const openGroup = openGroupFind(
        rows,
        workspace.list.bots,
        workspace.list.tasks,
        groupId,
        workspace.address.conversationId,
    );
    return {
        archivedSessions: workspace.list.archivedSessions,
        groupResume: workspace.groupResume,
        sessionCreateAvailable:
            online &&
            !workspace.conversationDelegated &&
            openGroup?.singleConversationId === undefined &&
            openGroup?.create !== undefined &&
            workspace.groupAccess.conversationRefusal === undefined &&
            workspaceLifecyclePhase(openGroup.lifecycle) !== "creating",
        tabs: paletteTabs(workspace, openGroup),
    };
}

/**
 * The palette over an open workspace. It exists to hold that one subscription:
 * the workspace repaints as fast as a transcript does, and reading it here
 * keeps those frames inside the palette instead of re-rendering the window
 * around it. Frame-coalesced for the same reason the window's dialogs are.
 */
function VerityHarnessCommandPaletteSurface(
    props: VerityHarnessPaletteSubject &
        VerityHarnessPaletteActions & { workspace: VerityHarnessWorkspaceStore },
) {
    const workspace = useSyncExternalStore(
        reactFrameSubscribe(props.workspace),
        props.workspace.get,
        props.workspace.get,
    );
    return (
        <VerityHarnessCommandPalette
            {...props}
            facts={paletteFacts(workspace, props.groupId, props.online)}
        />
    );
}

/** The same reading, for the held-Command card. */
function VerityHarnessQuickActionsSurface(
    props: VerityHarnessPaletteSubject & { workspace: VerityHarnessWorkspaceStore },
) {
    const workspace = useSyncExternalStore(
        reactFrameSubscribe(props.workspace),
        props.workspace.get,
        props.workspace.get,
    );
    return (
        <VerityHarnessQuickActions
            {...props}
            facts={paletteFacts(workspace, props.groupId, props.online)}
        />
    );
}

/** Everything the results are computed from, assembled once for either surface. */
function paletteContext(
    subject: VerityHarnessPaletteSubject,
    facts: VerityHarnessPaletteFacts,
): CommandPaletteContext {
    return {
        archivedSessions: facts.archivedSessions,
        groupId: subject.groupId,
        verityHarnessId: subject.verityHarnessId,
        projects: subject.projects,
        sessionCreateAvailable: facts.sessionCreateAvailable,
        tabs: facts.tabs,
        updateReady: subject.updateReady,
        workspaceCreateAvailable:
            subject.online &&
            subject.workspace !== undefined &&
            subject.workspaceCreateProjectId !== undefined,
        taskCreateAvailable: subject.taskCreateAvailable,
    };
}

/**
 * What holding Command puts in the middle of the window: the rows the empty
 * palette would offer, each wearing the chord that runs it.
 *
 * It is the same list, from the same transform, so the card is a preview of the
 * palette rather than a second opinion about what matters. Rows the card cannot
 * draw — a workspace's picture, a live settings control — are left out rather
 * than approximated; suggestions produce none today.
 */
function VerityHarnessQuickActions(
    props: VerityHarnessPaletteSubject & { facts: VerityHarnessPaletteFacts },
) {
    const items = commandPaletteSuggestionRows(paletteContext(props, props.facts))
        .slice(0, COMMAND_PALETTE_PREVIEW_LIMIT)
        .flatMap((row): QuickActionsCardItem[] =>
            row.kind !== "command" || row.glyph.kind === "avatar"
                ? []
                : [
                      {
                          id: row.id,
                          title: row.title,
                          ...(row.glyph.kind === "emphasis"
                              ? { emphasis: row.glyph.emphasis }
                              : { icon: row.glyph.name }),
                          ...(row.shortcut ? { shortcut: row.shortcut } : {}),
                      },
                  ],
        );
    return <QuickActionsCard items={items} />;
}

/**
 * The window's command palette: one query over everything this machine holds,
 * and the settings it can change without going anywhere.
 *
 * The card owns its own focus, its Escape, and its ⌘K; the list owns nothing
 * but drawing. What is left here is the middle: which rows are offered, which
 * one Enter would run, and what running it does. The highlight is an index in
 * the state store rather than local state, and the rows are recomputed from
 * live snapshots on every render, so a session that finishes or a setting
 * changed from its own row moves under the reader without being asked to.
 */
/** How long a chat stays highlighted in the palette before it is loaded ahead of Enter. */
const PALETTE_INTENT_DWELL_MS = 60;

function VerityHarnessCommandPalette(
    props: VerityHarnessPaletteSubject & VerityHarnessPaletteActions & { facts: VerityHarnessPaletteFacts },
) {
    const palette = useSyncExternalStore(props.store.subscribe, props.store.get, props.store.get);
    const appearance = useSyncExternalStore(
        props.appearance.subscribe,
        props.appearance.get,
        props.appearance.get,
    );
    const titleShimmer = useSyncExternalStore(
        props.titleShimmer.subscribe,
        props.titleShimmer.get,
        props.titleShimmer.get,
    );
    const settings = useSyncExternalStore(
        props.settings.subscribe,
        props.settings.get,
        props.settings.get,
    );
    const results = commandPaletteResults({
        ...paletteContext(props, props.facts),
        query: palette.query,
        scrollbarVisibility: appearance.scrollbarVisibility,
        themeMode: appearance.mode,
        linkOpenPlacement: settings.linkOpenPlacement,
        titleShimmerEnabled: titleShimmer.titleShimmerEnabled,
    });
    const sections = results.sections.map(
        (section): CommandPaletteResultsSection => ({
            caption: section.label,
            id: section.id,
            rows: section.rows.map((row) => paletteResultsRow(row, props)),
        }),
    );
    // The list's own flat order, so the index the reader arrows through and the
    // order they are looking at cannot come apart.
    const length = commandPaletteResultsRows(sections).length;
    // A chat that stays highlighted for a moment is loaded ahead of Enter, as one whose sidebar
    // row the pointer rests on is, so committing it shows the conversation at once.
    const highlighted = useRef<CommandPaletteRow | undefined>(undefined);
    // eslint-disable-next-line react-hooks/refs -- the dwell timer reads the row highlighted when it fires: the latest render's, not the one that started it
    highlighted.current = commandPaletteRowAt(results, palette.activeIndex);
    const intentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const highlightIntent = () => {
        clearTimeout(intentTimer.current);
        // The palette never lets focus leave its input, so the card holding focus is this one. A
        // palette closed, or closed and opened again, before the timer fires is a different card.
        const card = document.activeElement?.closest('[data-workbench-ui="command-palette"]');
        intentTimer.current = setTimeout(() => {
            const row = highlighted.current;
            if (card?.isConnected !== true || row?.kind === "setting") return;
            const command = row?.command;
            if (command?.kind !== "chatOpen" || command.archived) return;
            if (command.verityHarnessId !== props.verityHarnessId) return;
            props.workspace?.conversationPrefetch(command.chatId as VerityHarnessSessionId);
        }, PALETTE_INTENT_DWELL_MS);
    };

    /** Runs one row. A settings row answers in place; anything else is a departure. */
    const rowCommit = (index: number) => {
        const row = commandPaletteRowAt(results, index);
        if (!row) return;
        if (row.kind === "setting") {
            paletteSettingCommit(row, props);
            return;
        }
        // The palette closes before the act rather than after it: navigation
        // moves the window under it, and a surface that goes away as a result
        // of what it did looks like it failed to.
        props.store.paletteClose();
        paletteCommandRun(row.command, props);
    };

    return (
        <ModalOverlay onDismiss={() => props.store.paletteClose()} placement="center">
            <CommandPalette
                onClose={() => props.store.paletteClose()}
                onQueryChange={(value) => {
                    props.store.queryUpdate(value);
                    highlightIntent();
                }}
                onSelectionCommit={() => rowCommit(palette.activeIndex)}
                onSelectionMove={(direction) => {
                    props.store.activeIndexUpdate(
                        commandPaletteIndexMove(palette.activeIndex, direction, length),
                    );
                    highlightIntent();
                }}
                placeholder="Search chats, workspaces, and settings…"
                query={palette.query}
            >
                <CommandPaletteResults
                    activeIndex={palette.activeIndex}
                    emptyDescription="Try a different search."
                    emptyLabel="No results"
                    label="Command palette results"
                    onActiveIndexChange={(index) => {
                        props.store.activeIndexUpdate(index);
                        highlightIntent();
                    }}
                    onSelect={(_id, index) => rowCommit(index)}
                    sections={sections}
                />
            </CommandPalette>
        </ModalOverlay>
    );
}

/** One computed row as the list draws it: a command, or a settings row itself. */
function paletteResultsRow(
    row: CommandPaletteRow,
    actions: VerityHarnessPaletteActions,
): CommandPaletteResultsRow {
    if (row.kind === "setting")
        return {
            control: paletteSettingControl(row, actions),
            description: row.description,
            id: row.id,
            kind: "control",
            // The control is opaque to the list, so what it is called has to be
            // given: the same words the hosted FormRow shows.
            label: row.label,
        };
    return {
        id: row.id,
        kind: "command",
        title: row.title,
        ...(row.meta === undefined ? {} : { meta: row.meta }),
        // The lane the computed row already decided: a glyph, the thing's own
        // picture, or the product's mark for what kind of news this row is.
        ...(row.glyph.kind === "icon"
            ? { icon: row.glyph.name }
            : row.glyph.kind === "emphasis"
              ? { emphasis: row.glyph.emphasis }
              : {
                    avatar: {
                        initials: row.glyph.initials,
                        ...(row.glyph.imageUrl === undefined
                            ? {}
                            : { imageUrl: row.glyph.imageUrl }),
                    },
                }),
        ...(row.shortcut ? { shortcut: row.shortcut } : {}),
    };
}

/**
 * A settings row, as the settings page itself renders it — the same `FormRow`,
 * the same control, the same words, wired to the same store action. The row in
 * the palette is that row, so changing it here is changing it there.
 */
function paletteSettingControl(
    row: CommandPaletteSettingRow,
    actions: VerityHarnessPaletteActions,
): ReactNode {
    switch (row.setting) {
        case "themeMode":
            return (
                <FormRow
                    control={
                        <SegmentedControl
                            aria-label={row.label}
                            onChange={(value) =>
                                actions.appearance.appearanceSelect(value as ThemeMode)
                            }
                            segments={[...row.control.segments]}
                            size="small"
                            value={row.control.value}
                        />
                    }
                    description={row.description}
                    label={row.label}
                />
            );
        case "scrollbarVisibility":
            return (
                <FormRow
                    control={
                        <SegmentedControl
                            aria-label={row.label}
                            onChange={(value) =>
                                actions.appearance.scrollbarVisibilitySelect(
                                    value as ScrollbarVisibility,
                                )
                            }
                            segments={[...row.control.segments]}
                            size="small"
                            value={row.control.value}
                        />
                    }
                    description={row.description}
                    label={row.label}
                />
            );
        case "titleShimmer":
            return (
                <FormRow
                    control={
                        <Switch
                            aria-label={row.label}
                            checked={row.control.checked}
                            id={row.controlId}
                            onChange={(checked) => actions.titleShimmer.titleShimmerUpdate(checked)}
                            size="small"
                        />
                    }
                    description={row.description}
                    htmlFor={row.controlId}
                    label={row.label}
                />
            );
        case "linkOpenPlacement":
            return (
                <FormRow
                    control={
                        <SegmentedControl
                            aria-label={row.label}
                            onChange={(value) =>
                                actions.settings.linkOpenPlacementUpdate(
                                    value as VerityHarnessLinkOpenPlacement,
                                )
                            }
                            segments={[...row.control.segments]}
                            size="small"
                            value={row.control.value}
                        />
                    }
                    description={row.description}
                    label={row.label}
                />
            );
    }
}

/**
 * Enter on a settings row. It moves the setting to the value the row already
 * carries and leaves the palette exactly where it was: the reader is looking at
 * the thing they changed, and taking the window away would be the one answer
 * they did not ask for.
 */
function paletteSettingCommit(row: CommandPaletteSettingRow, actions: VerityHarnessPaletteActions) {
    switch (row.setting) {
        case "themeMode":
            actions.appearance.appearanceSelect(row.control.next);
            return;
        case "scrollbarVisibility":
            actions.appearance.scrollbarVisibilitySelect(row.control.next);
            return;
        case "titleShimmer":
            actions.titleShimmer.titleShimmerUpdate(row.control.next);
            return;
        case "linkOpenPlacement":
            actions.settings.linkOpenPlacementUpdate(row.control.next);
            return;
    }
}

/** What committing a row does, once the palette has stood down. */
function paletteCommandRun(
    command: CommandPaletteCommand,
    props: VerityHarnessPaletteSubject & VerityHarnessPaletteActions & { facts: VerityHarnessPaletteFacts },
) {
    switch (command.kind) {
        case "chatOpen": {
            if (!command.archived) {
                props.onChatSelect(command.verityHarnessId, command.groupId, command.chatId);
                return;
            }
            // A closed session is asked of the host by id: it stopped listing
            // the agent when it was archived, so it is restored before it is
            // addressed — the same order the workspace's recents menu uses.
            const workspace = props.workspace;
            if (!workspace || !props.verityHarnessOnline()) return;
            void workspace
                .conversationRestore(command.chatId as VerityHarnessSessionId)
                .then(() =>
                    props.onChatSelect(command.verityHarnessId, command.groupId, command.chatId),
                )
                .catch(() => undefined);
            return;
        }
        case "workspaceOpen": {
            // A workspace opens where the reader left it, exactly as its
            // sidebar row does; one never visited falls back to its first chat.
            const resume =
                props.facts.groupResume?.get(command.groupId as VerityHarnessGroupId) ??
                openGroupFind(props.projects, props.bots, props.tasks, command.groupId)
                    ?.conversations[0]?.id;
            props.onChatSelect(command.verityHarnessId, command.groupId, resume);
            return;
        }
        case "fileOpen":
            props.onFileSelect(
                command.verityHarnessId,
                command.groupId,
                props.chatId,
                command.path,
                command.fileKind,
            );
            return;
        case "sessionCreate": {
            const workspace = props.workspace;
            const group = openGroupFind(
                props.projects,
                props.bots,
                props.tasks,
                props.groupId,
                props.chatId,
            );
            if (
                !workspace ||
                !group?.create ||
                group.singleConversationId !== undefined ||
                !props.verityHarnessOnline()
            )
                return;
            void workspace
                .conversationCreate(group.id, group.create, "command_palette")
                .catch(() => undefined);
            return;
        }
        case "workspaceCreate": {
            const workspace = props.workspace;
            const projectId = props.workspaceCreateProjectId;
            if (!workspace || projectId === undefined || !props.verityHarnessOnline()) return;
            void workspace.worktreeCreate(projectId).catch(() => undefined);
            return;
        }
        case "taskCreate":
            if (props.taskCreateAvailable) props.onTaskCreateOpen?.(props.verityHarnessId);
            return;
        case "settingsOpen":
            props.onSettingsOpen();
            return;
        case "settingsSectionOpen":
            if (props.onSettingsSectionOpen) props.onSettingsSectionOpen(command.section);
            else props.onSettingsOpen();
            return;
        case "updateApply":
            props.onUpdateApply?.();
            return;
    }
}

/**
 * One Verity Harness's inbox inside the window's shell. It subscribes to nothing: the
 * window already reads this store for the sidebar count, so the queue and the
 * badge are one subscription and can never disagree about how many questions
 * are waiting.
 *
 * Naming an item's location and opening the session that asked are addressing
 * acts, which is why they live here rather than in the page: the page renders
 * questions, the window decides where they came from and where they lead.
 */
function VerityHarnessInboxSurface(props: {
    onOpenSession(verityHarnessId: string, groupId: string, chatId: string): void;
    projects: readonly VerityHarnessProjectGroup[];
    verityHarnessId: string;
    verityHarnessOnline: () => boolean;
    snapshot: VerityHarnessInboxSnapshot;
    store: VerityHarnessInboxStore;
    unavailable?: string;
}) {
    const locate = (item: VerityHarnessInboxItem) => {
        const scope = item.scope;
        if (!scope) return undefined;
        const project = props.projects.find((candidate) => candidate.id === scope.projectId);
        if (!project) return undefined;
        if (scope.kind === "project") return project.name;
        const worktree = project.worktrees.find((candidate) => candidate.id === scope.worktreeId);
        return worktree ? `${project.name} · ${worktree.name}` : project.name;
    };
    return (
        <VerityHarnessInboxPage
            answered={props.snapshot.answered}
            {...(props.snapshot.error ? { error: props.snapshot.error } : {})}
            itemLocation={locate}
            itemTime={(item) =>
                inboxItemTime(item.status === "answered" ? item.resolvedAt : item.createdAt)
            }
            loading={props.snapshot.loading}
            messages={props.snapshot.messages}
            onAnswer={(itemId, answers) => {
                if (props.verityHarnessOnline()) props.store.itemAnswer(itemId, answers);
            }}
            onMessageChange={(itemId, text) => props.store.itemMessageUpdate(itemId, text)}
            onMessageSubmit={(itemId) => {
                if (props.verityHarnessOnline()) props.store.itemMessageSubmit(itemId);
            }}
            onSelectionChange={(itemId, answers) =>
                props.store.itemSelectionUpdate(itemId, answers)
            }
            selections={props.snapshot.selections}
            onOpenSession={(item) => {
                if (!item.scope) return;
                props.onOpenSession(
                    props.verityHarnessId,
                    verityHarnessSessionGroupIdOf(item.scope),
                    item.sessionId,
                );
            }}
            pending={props.snapshot.pending}
            submissions={props.snapshot.submissions}
            {...(props.unavailable === undefined ? {} : { unavailable: props.unavailable })}
        />
    );
}

/** When a question was asked or settled, as an absolute local time. */
function inboxItemTime(value: number | undefined): string | undefined {
    if (value === undefined) return undefined;
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(value),
    );
}

function artifactChatContextKey(context: VerityHarnessArtifactChatContext | undefined): string {
    if (context === undefined) return "none";
    const narrowing = (value: VerityHarnessArtifactChatContext["chat"]): string =>
        value.by === "agent" ? `agent:${value.agentId}` : `${value.kind}:${value.id}`;
    return context.place
        ? `${narrowing(context.chat)}|${context.place.kind}:${narrowing(context.place.narrowing)}`
        : narrowing(context.chat);
}

interface VerityHarnessWorkspaceSurfaceProps {
    /** The machine's artifacts, present only once it has said it keeps them. */
    artifacts?: VerityHarnessArtifacts;
    /** Shows an HTML artifact opened beside the conversation as a site of its own. */
    artifactPage?: HtmlPreviewRenderer;
    /** Opens one artifact in the viewer. */
    onArtifactOpen?: (artifactId: string) => void;
    /** Account usage for the model picker's account submenu; read only while that submenu is open. */
    providerUsage?: VerityHarnessProviderUsageStore;
    /** The conversation a voice call points at in this Verity Harness, marked on its tab. */
    voiceFocusSessionId?: string;
    /** Unified outer route and daemon health for this already materialized Verity Harness. */
    availability: VerityHarnessAvailabilitySnapshot;
    /** Re-reads unified availability when a retained network handler fires. */
    verityHarnessOnline: () => boolean;
    /** Joined conversation-list + active-conversation product store. */
    workspace: VerityHarnessWorkspaceStore;
    /**
     * The tiers every Changes listing is split by. The host's, whichever
     * machine this workspace is on: tiers are one list for the whole window,
     * and Settings edits the host's.
     */
    changeTiers?: VerityHarnessChangeTiersStore;
    /**
     * The Verity Harness's projects, for the surfaces that address a project the window is
     * not currently open on — the settings dialog reached from any row.
     */
    projects: readonly VerityHarnessProjectGroup[];
    /** Ticking clock feeding relative timestamps in the conversation list. */
    clock: VerityHarnessClockStore;
    appearance: AppearanceStore;
    platform?: "desktop" | "web";
    htmlPreview?: HtmlPreviewRenderer;
    mediaWindow?: MediaWindowOpener;
    /** Whether active session titles shimmer in the tab strip. */
    titleShimmerEnabled: boolean;
    /** Identity of the human reading and writing this Verity Harness. */
    viewerId: string;
    groupId?: string;
    chatId?: string;
    /** Ready online project that Shift-Cmd-N and its sidebar cap both address. */
    workspaceCreateProjectId?: VerityHarnessProjectId;
    onChatSelect(groupId: string | undefined, chatId?: string, replace?: boolean): void;
    onChatClose(groupId: string, chatId: string, fallbackChatId?: string): boolean;
    onFileClose(groupId: string, path: string): void;
    onFileSelect(
        groupId: string,
        chatId: string | undefined,
        path: string,
        kind: VerityHarnessFileTabKind,
        replace?: boolean,
    ): void;
    /** Opens one web address in the machine's own browser rather than in an embedded tab. */
    onExternalLinkOpen(url: string): void;
    /** Which of the two places a plain click on a link goes, marked in its menu. */
    linkOpenDefault: LinkOpenPlacement;
    /** What the spaces sidebar adds to the chats it opens. */
    spaces?: VerityHarnessWorkspaceSpaces;
}

/** What the spaces sidebar adds to a workspace it shows. */
interface VerityHarnessWorkspaceSpaces {
    /** The identity a chat's tab wears: its space's name and icon, or its stem cell. */
    chatMark(sessionId: string): Pick<TabItem, "imageMark" | "stemCell" | "label"> | undefined;
    /** Which space a chat's hand-folded floaty is remembered for. */
    floatyKey(sessionId: string): string | undefined;
    /** What an empty conversation says instead of the default, such as new work's stem cell. */
    chatEmpty(sessionId: string): ReactNode | undefined;
    /** Bookkeeping a conversation reads as one-line summaries, such as Verity Harness's sidebar batches. */
    chatNotes(sessionId: string): ReadonlyMap<string, ConversationNote> | undefined;
}

/**
 * One Verity Harness's workspace. It subscribes once each to that Verity Harness's connection,
 * workspace, panel, clock, and appearance stores (no local React state) and
 * composes the shared `workbench-ui` components, including `ConversationView`
 * for the selected conversation and the desktop affordances (the model and
 * effort pickers beneath the composer, the settings
 * dialog holding the view toggles and access pickers, and the usage and activity
 * panels) passed into that surface.
 *
 * The right panel is the workspace's tool column: terminals now, other kinds of
 * tab later. It is a second subscription rather than part of the workspace
 * snapshot because a live terminal repaints far faster than the conversation does
 * and must not drag this whole surface through a render to do it.
 *
 * Until this Verity Harness's daemon connection is live it shows the connection status with
 * a retry. Which conversation is shown comes from the route through `chatId`, and
 * choosing another one is a navigation request; materialization and every draft
 * keystroke live in the workspace store outside React, so this component stays a
 * pure projection.
 */
/**
 * The model picker's account-usage feed for one session. The picker treats a
 * new watch as a new lease on the daemon's usage reads, so it keeps one identity
 * for as long as the store does.
 */
function useComposerModelUsageWatch(
    store: VerityHarnessProviderUsageStore | undefined,
): ComposerModelUsageWatch | undefined {
    return useMemo(() => (store ? verityHarnessComposerModelUsageWatch(store) : undefined), [store]);
}

/** Wide enough that the work-activity overlay leaves the conversation readable. */
const ROOMY = "(min-width: 1500px)";
function roomySubscribe(on: () => void): () => void {
    const m = window.matchMedia(ROOMY);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
}
function roomyNow(): boolean {
    return window.matchMedia(ROOMY).matches;
}

function VerityHarnessWorkspaceSurface(props: VerityHarnessWorkspaceSurfaceProps) {
    const modelUsageWatch = useComposerModelUsageWatch(props.providerUsage);
    const workspaceFocusedPane = useRef<AppShellFocusedPane>("workspace");
    // AppShell's panel callback ref treats this callback's identity as the
    // panel lifetime, so ordinary store renders must keep it stable.
    const workspaceFocusedPaneChange = useCallback((pane: AppShellFocusedPane): void => {
        workspaceFocusedPane.current = pane;
    }, []);
    const workspace = useSyncExternalStore(
        reactFrameSubscribe(props.workspace),
        props.workspace.get,
        props.workspace.get,
    );
    const panel = useSyncExternalStore(
        props.workspace.panel.subscribe,
        props.workspace.panel.get,
        props.workspace.panel.get,
    );
    const now = useSyncExternalStore(props.clock.subscribe, props.clock.get, props.clock.get);
    const appearance = useSyncExternalStore(
        props.appearance.subscribe,
        props.appearance.get,
        props.appearance.get,
    );
    // A materialized workspace is a Verity Harness lifetime, not a connection lifetime.
    // Health only changes what this mounted surface may do and what it says
    // about the state already on screen.
    const availability = props.availability;
    const connectionRefusal = availability.refusal;
    const verityHarnessOnline = props.verityHarnessOnline;
    const terminalVerityHarnessAvailability = availability.online
        ? undefined
        : availability.state === "reconnecting"
          ? ("reconnecting" as const)
          : ("unavailable" as const);

    // Inside an open project the directory is already decided, so every "new
    // session" affordance here starts one in it rather than asking again.
    const groupConversationCreate = (
        group: OpenGroup,
        source: VerityHarnessConversationSource = "workspace",
    ) => {
        if (!verityHarnessOnline() || !group.create) return;
        void props.workspace
            .conversationCreate(group.id, group.create, source)
            .catch(() => undefined);
    };

    const projects = workspace.list.projects;
    const rows = projects.type === "ready" ? projects.value : [];
    // What may be done in the addressed checkout, as the state decided it.
    // Connection health stays separate: each control combines the relevant
    // durable refusal with connection state at the boundary where it acts.
    const access = workspace.groupAccess;
    // Why a chat cannot be started here or sent to. A workspace whose checkout
    // Verity Harness is still preparing refuses the second and not the first, so the two
    // reasons are kept apart all the way down to the controls: a composer reads
    // this one, while file and terminal actions read the write refusal above it.
    const openGroupChatRefusal = access.conversationRefusal;
    const openGroup = openGroupFind(
        rows,
        workspace.list.bots,
        workspace.list.tasks,
        props.groupId,
        props.chatId,
    );
    // Where this machine's artifacts can have been made, as the list names it.
    const artifactPlaces: VerityHarnessArtifactPlaces = {
        bots: workspace.list.bots,
        projects: rows,
        tasks: workspace.list.tasks,
    };
    // A bot and each subtask are separate single-chat destinations, even when
    // they share a workspace. Only the root bot gets bot-specific content.
    const openBot = workspace.list.bots.find(
        (bot) => bot.conversation.id === openGroup?.singleConversationId,
    );
    // Whether another session may be added here. A workspace whose checkout is
    // still being prepared already has the one it was made with and can take no
    // second: Verity Harness does not queue an agent against a checkout that is not there,
    // so the control is disabled until it arrives rather than offering a tab
    // that could not open.
    const sessionCreateAvailable =
        openGroup?.create !== undefined &&
        // A bot has exactly one conversation and can never have a second, so
        // the control that would start one is not offered here at all.
        openGroup.singleConversationId === undefined &&
        connectionRefusal === undefined &&
        openGroupChatRefusal === undefined &&
        workspaceLifecyclePhase(openGroup.lifecycle) !== "creating";
    const workspaceCreateProjectId = props.workspaceCreateProjectId;
    // The worktree phase this screen has to say something about. `ready` and a
    // project both leave it absent: there is nothing to interrupt the reader
    // with when the place they are looking at is simply there.
    const openGroupPhase = workspaceLifecyclePhase(openGroup?.lifecycle);
    // Whether that phase is the whole screen rather than a lane over it. It is,
    // and only is, when nothing has ever run here and nothing ever can: an empty
    // workspace that failed, was refused, or has lost its folder has no composer
    // worth drawing. One that is merely being prepared does — it takes chats
    // already — so the phase goes in the lane above it instead.
    const openGroupNotice =
        openGroup !== undefined &&
        openGroup.conversations.length === 0 &&
        openGroupPhase !== undefined &&
        !access.canConverse;
    // The one phase that takes the body of the first chat rather than a strip
    // above it. A workspace is addressed the instant it is asked for, so this is
    // the screen the reader lands on straight after clicking: the checkout being
    // prepared is the only thing happening here, so it is the only thing shown,
    // with the composer still live underneath it. Every control that would act
    // on a directory that is not there yet is withheld for the same reason —
    // there is nothing behind them to act on until the checkout arrives.
    const openGroupPreparing = openGroupPhase === "creating";
    // Whether there is a checkout here to read at all: not while it is being
    // prepared. Every control that reads the checkout keys off this one fact.
    const checkoutClosed = openGroupPreparing;
    const panelCloseTarget = checkoutClosed ? undefined : panelCloseTargetFind(panel);
    // The address the reader was sent to when a creation was accepted locally
    // and then refused. There is no row at it any more — verity-harness-connect withdrew
    // the one it had predicted — so the address answers for itself here rather
    // than falling through to "no project open".
    const refusedCreate =
        openGroup === undefined && props.groupId !== undefined
            ? workspace.list.worktreeCreateFailures.get(props.groupId as VerityHarnessWorktreeId)
            : undefined;
    const groupFileTabs = openGroup
        ? workspace.fileTabs.filter(
              (tab) => tab.groupId === openGroup.id && tab.placement === "main",
          )
        : [];
    // The checkout's whole change, where the reader has it open. It is one per
    // checkout, so the addressed group names it outright rather than the strip
    // being searched for it.
    const openReview = openGroup ? workspace.reviews.get(openGroup.id) : undefined;
    const activeReview = openReview?.id === workspace.activeMainViewId ? openReview : undefined;
    const activeFile = groupFileTabs.find((tab) => tab.id === workspace.activeMainViewId);
    const displayedFileTab = groupFileTabs.find((tab) => tab.id === workspace.displayedMainViewId);
    const displayedFile =
        displayedFileTab?.displayedDocument === undefined
            ? displayedFileTab
            : {
                  ...displayedFileTab,
                  kind: displayedFileTab.displayedKind ?? displayedFileTab.kind,
                  path: displayedFileTab.displayedPath ?? displayedFileTab.path,
                  document: {
                      type: "ready" as const,
                      value: displayedFileTab.displayedDocument,
                  },
              };
    const pendingFile =
        activeFile &&
        (workspace.displayedMainViewId !== activeFile.id ||
            (activeFile.displayedPresentationId !== activeFile.presentationId &&
                (activeFile.document.type !== "ready" ||
                    activeFile.document.value !== activeFile.displayedDocument)))
            ? activeFile
            : undefined;
    // Terminals, pages, and artifacts the reader moved out of the panel. They
    // belong to the addressed group the way the panel does, so they are listed
    // and drawn here only while that group is the one open.
    const mainTools = openGroup ? toolTabsPlaced(panel, "main") : [];
    // An artifact moved here is named by the same live title as everywhere else.
    const artifactTitlesStore = props.artifacts?.titles() ?? artifactTitlesStoreNoop;
    const artifactTitles = useSyncExternalStore(
        artifactTitlesStore.subscribe,
        artifactTitlesStore.get,
        artifactTitlesStore.get,
    );
    const activeMainTool = mainTools.find((tab) => tab.id === workspace.activeMainViewId);
    const displayedMainTool = mainTools.find((tab) => tab.id === workspace.displayedMainViewId);
    const openInRecent = workspace.openInRecent;
    const conversation = workspace.conversation;
    // A chat that belongs to another session rather than to this group's strip.
    // The state says so outright — the host gives such a session no place in an
    // order — because the alternatives all lie at the moment it matters: a
    // session is addressed the instant it is named, so it is legitimately
    // missing from the rows for a moment after the reader creates it, and
    // reading that absence as delegation locked them out of their own new chat
    // and put someone else's name on it.
    const detachedConversationId =
        workspace.conversationDelegated && props.chatId ? props.chatId : undefined;
    const detachedConversation =
        detachedConversationId && conversation.type === "ready" ? conversation.value : undefined;
    const detachedConversationTab: TabItem | undefined = detachedConversationId
        ? {
              id: detachedConversationId,
              // Child chats identify themselves by their title, not a generated face.
              label: detachedConversation?.title ?? "Untitled",
              labelShimmer: props.titleShimmerEnabled,
              ...(detachedConversation !== undefined &&
              verityHarnessConversationWorking(detachedConversation)
                  ? { busy: true }
                  : {}),
          }
        : undefined;
    // Sessions without a list position are delegated children. They remain
    // readable by id, but their runner owns their input and configuration.
    // A workspace that cannot take a chat cannot take a message into an old
    // conversation either: the session is pointed at a checkout that will never
    // be usable, so what it read before stays readable and its input closes with
    // the reason it closed for. A checkout merely still being prepared is not
    // that: Verity Harness holds the message until the directory arrives, so the input
    // stays open and the reader can keep writing.
    const conversationReadOnly =
        detachedConversationId !== undefined || openGroupChatRefusal !== undefined;
    const conversationReadOnlyReason =
        detachedConversationId !== undefined
            ? conversationLockedPlaceholder(detachedConversation?.title)
            : openGroupChatRefusal;
    // Stopping is not writing. An unusable checkout still has whatever was
    // already running in it, and leaving the reader unable to end that would be
    // work they can see, cannot write to, and cannot stop either.
    const conversationCanAbort =
        availability.online && detachedConversationId === undefined && access.canAbort;
    // Child agents expose one chat, even when they share a checkout. Files and
    // tools can still sit beside that pinned conversation.
    const groupTabs: TabItem[] = [
        ...botTabPin(
            tabsOrdered(
                openGroup
                    ? [
                          ...(detachedConversationTab
                              ? [detachedConversationTab]
                              : sessionTabs(
                                    openGroup,
                                    props.titleShimmerEnabled,
                                    openGroup.singleConversationId !== undefined &&
                                        openBot === undefined,
                                )
                          )
                              .map((tab) =>
                                  availability.online ? tab : { ...tab, closable: false },
                              )
                              .map((tab) =>
                                  tab.id === props.voiceFocusSessionId
                                      ? { ...tab, voiceFocus: true }
                                      : tab,
                              )
                              .map((tab) => {
                                  const mark = props.spaces?.chatMark(tab.id);
                                  return mark ? { ...tab, ...mark } : tab;
                              })
                              // A Switchyard agent's chat wears that agent's mascot (Switchyard /host/cast).
                              .map((tab) => {
                                  const mascot = castAuthor(tab.id).mascot;
                                  return mascot && !tab.imageMark && !tab.stemCell
                                      ? { ...tab, imageMark: { src: mascot.open } }
                                      : tab;
                              }),
                          // The strip holds only chats and files.
                          ...groupFileTabs.map(fileTabItem),
                      ]
                    : [],
                workspace.tabOrder,
            ),
            detachedConversationId ?? openGroup?.singleConversationId,
        ),
    ];
    // The floaty's agents: what this conversation has delegated, by the names
    // they were started under, with what is over one level down.
    const floatyAgents = workFloatyAgents(
        conversation.type === "ready" ? conversation.value.subagents : [],
    );
    // What the work changed: the checkout's own diff where Git keeps one, and
    // the conversation's edits where it does not, such as a task's folder.
    const floatyFromGit = (openGroup?.changes.length ?? 0) > 0;
    const floatyEdits =
        floatyFromGit || conversation.type !== "ready"
            ? []
            : conversationFileChanges(conversation.value.entries);
    const changeDiff =
        panel.changeViewPath === undefined || conversation.type !== "ready"
            ? undefined
            : conversationFileDiff(conversation.value.entries, panel.changeViewPath);
    // The listing Changes shows: the checkout's own where Git keeps one, the
    // conversation's edits where it does not.
    const panelChanges: readonly VerityHarnessPanelChange[] = floatyFromGit
        ? (openGroup?.changes ?? [])
        : floatyEdits.map((change) => ({
              path: change.path,
              addedLines: change.added,
              deletedLines: change.deleted,
          }));
    // The places this chat changed files, its own first.
    const floatyOwnPlace =
        openGroup === undefined
            ? undefined
            : workFloatyOwnPlace(openGroup, rows, panelChanges, floatyFromGit);
    // A workspace the card names opens the way its sidebar row does: where it
    // was left, or on its newest chat, with its changes beside it.
    const workspaceOpen = (groupId: VerityHarnessGroupId) => {
        const group = rows
            .flatMap((project) => [project, ...project.worktrees])
            .find((candidate) => candidate.id === groupId);
        workspaceChangesShowOnOpen(props.workspace, group);
        props.onChatSelect(
            groupId,
            props.workspace.get().groupResume?.get(groupId) ?? group?.conversations[0]?.id,
        );
    };
    const floatyPlaces: readonly WorkFloatyPlace[] = [
        ...(floatyOwnPlace ? [floatyOwnPlace] : []),
        ...(props.chatId === undefined
            ? []
            : workFloatyCreatedPlaces(rows, props.chatId, openGroup?.id)),
    ];
    // What this chat has published. Read while the chat is open, since the
    // floaty opens on its own once there is any.
    const floatyArtifacts = props.onArtifactOpen ? props.artifacts : undefined;
    const floatyArtifactStore = floatyArtifacts?.panel() ?? verityHarnessArtifactCatalogStoreNoop;
    const floatyArtifactContext = verityHarnessArtifactChatContext(
        artifactPlaces,
        props.groupId,
        props.chatId,
    );
    useDisposableLease(
        floatyArtifacts ? artifactChatContextKey(floatyArtifactContext) : undefined,
        () => {
            floatyArtifactStore.contextApply(floatyArtifactContext);
            return { [Symbol.dispose]: () => undefined };
        },
    );
    const floatyCatalog = useSyncExternalStore(
        floatyArtifactStore.subscribe,
        floatyArtifactStore.get,
        floatyArtifactStore.get,
    );
    const floatyOutputs = workFloatyOutputs(floatyCatalog.artifacts, props.chatId);
    // The floaty opens on its own wherever there is work to show, and stays
    // folded where the reader folded it by hand until they open it again.
    // With the spaces sidebar, a fold is remembered for the space, not the chat.
    const floatyChatId =
        conversation.type === "ready" ? conversation.value.conversationId : undefined;
    const floatyKey =
        floatyChatId === undefined
            ? undefined
            : (props.spaces?.floatyKey(floatyChatId) ?? floatyChatId);
    // In a narrow host (the Switchyard's Agent page and Review Room dock) the overlay panel would sit on the
    // conversation, so there it starts closed and opens only when asked; a roomy window keeps it as before.
    const roomy = useSyncExternalStore(roomySubscribe, roomyNow, () => true);
    const [floatyAsked, setFloatyAsked] = useState<string | undefined>(undefined);
    const floatyShown =
        floatyKey !== undefined &&
        !panel.floatyCollapsed.has(floatyKey) &&
        (roomy || floatyAsked === floatyKey) &&
        (floatyPlaces.length > 0 ||
            floatyOutputs.length > 0 ||
            floatyAgents.current.length > 0 ||
            floatyAgents.history.length > 0);
    // The row whose tab the pane beside the chat is showing.
    const floatyActiveTab = panel.open
        ? panel.tabs.find((tab) => tab.id === panel.activeViewId)
        : undefined;
    const floatySelectedId = !panel.open
        ? undefined
        : panel.activeViewId === "files"
          ? floatyPlaces.find((place) => place.workspaceId === undefined)?.row.id
          : panel.activeViewId === "artifact" && panel.artifactView
            ? `${FLOATY_ARTIFACT_PREFIX}${panel.artifactView.artifactId}`
            : floatyActiveTab?.kind === "chat"
              ? floatyActiveTab.agentId
              : undefined;
    // Closing a tab archives the session behind it, while a file tab simply
    // closes. The close control and every context-menu sweep funnel through
    // this one routine, so a sweep behaves exactly like closing each tab by
    // hand. History is repaired before the session leaves the list. It chooses
    // the most recently visited survivor in this workspace; a requested keeper
    // or the nearest surviving session to the left is its fallback.
    const groupTabsClose = (tabIds: readonly string[], keepId?: string) => {
        const current = props.workspace.get();
        const currentRows =
            current.list.projects.type === "ready" ? current.list.projects.value : [];
        const currentGroup = openGroupFind(
            currentRows,
            current.list.bots,
            current.list.tasks,
            current.address.groupId,
            current.address.conversationId,
        );
        if (!currentGroup) return;
        const panelNow = props.workspace.panel.get();
        const online = verityHarnessOnline();
        const sessionIds = new Set(currentGroup.conversations.map((summary) => summary.id));
        const fileIds = new Set(
            current.fileTabs
                .filter((tab) => tab.groupId === currentGroup.id && tab.placement === "main")
                .map((tab) => tab.id),
        );
        const toolIds = new Set<string>(
            panelNow.tabs.filter((tab) => tab.placement === "main").map((tab) => tab.id),
        );
        const closeableIds = tabIds.filter(
            (tabId) =>
                fileIds.has(tabId) ||
                toolIds.has(tabId) ||
                (online &&
                    tabId !== currentGroup.singleConversationId &&
                    sessionIds.has(tabId as VerityHarnessSessionId)),
        );
        const targets = new Set(closeableIds);
        const rest = currentGroup.conversations.filter((summary) => !targets.has(summary.id));
        const selectedSessionIndex = current.address.conversationId
            ? currentGroup.conversations.findIndex(
                  (summary) => summary.id === current.address.conversationId,
              )
            : -1;
        const leftFallbackSessionId =
            selectedSessionIndex < 1
                ? undefined
                : currentGroup.conversations
                      .slice(0, selectedSessionIndex)
                      .reverse()
                      .find((summary) => !targets.has(summary.id))?.id;
        const fallbackSessionId =
            keepId !== undefined && rest.some((summary) => summary.id === keepId)
                ? keepId
                : (leftFallbackSessionId ?? rest[0]?.id);
        let selectedHistoryRepaired = false;
        for (const tabId of closeableIds) {
            if (fileIds.has(tabId)) {
                const file = current.fileTabs.find((tab) => tab.id === tabId);
                if (file) props.onFileClose(file.groupId, file.path);
                props.workspace.fileClose(tabId);
                continue;
            }
            // A terminal or a page closes where it is drawn: it was moved here,
            // not copied, so this is the only tab it has and closing it ends
            // the shell or the page rather than sending it back.
            if (toolIds.has(tabId)) {
                props.workspace.panel.tabClose(tabId as VerityHarnessPanelTabId);
                continue;
            }
            const repaired = props.onChatClose(currentGroup.id, tabId, fallbackSessionId);
            if (tabId === current.address.conversationId) selectedHistoryRepaired = repaired;
            void props.workspace
                .conversationArchive(tabId as VerityHarnessSessionId)
                .catch(() => undefined);
        }
        // A router-backed window repairs and lands through its navigation stack,
        // which preserves the most recently visited survivor. Standalone
        // Blueprint composition has no history owner, so it receives the same
        // left-tab/workspace fallback directly.
        if (
            current.address.conversationId &&
            targets.has(current.address.conversationId) &&
            !selectedHistoryRepaired
        )
            props.onChatSelect(currentGroup.id, fallbackSessionId, true);
    };
    const groupTabClose = (tabId: string) => {
        // The review is one tab of one checkout, and the state knows it by that
        // checkout rather than by a strip id, so it closes by name.
        if (openReview?.id === tabId && openGroup) {
            props.workspace.reviewClose(openGroup.id);
            return;
        }
        // A detached subagent's tab is an address, not a member of the list:
        // closing it only steps back to the sessions that are listed.
        if (tabId === detachedConversationId) {
            props.onChatSelect(openGroup?.id, openGroup?.conversations[0]?.id, true);
            return;
        }
        groupTabsClose([tabId]);
    };
    const panelViewClose = (viewId: string) => {
        if (viewId === "files") props.workspace.panel.filesClose();
        else if (viewId === "activity") props.workspace.activityPanelClose();
        else if (viewId === "usage") props.workspace.usagePanelClose();
        else if (viewId === "devices") props.workspace.panel.devicesClose();
        else if (viewId === "preview") props.workspace.panel.previewClose();
        else if (viewId === "change") props.workspace.panel.changeViewClose();
        else if (viewId === "file") props.workspace.filePanelClose();
        else if (viewId === "artifact") props.workspace.panel.artifactViewClose();
        else props.workspace.panel.tabClose(viewId as VerityHarnessPanelTabId);
    };
    const activeTabClose = () => {
        const target = workspaceCloseTargetFind(
            workspaceFocusedPane.current,
            props.workspace.panel.get(),
            checkoutClosed,
        );
        if (target.type !== "main") {
            if (target.type === "view") panelViewClose(target.viewId);
            else props.workspace.panel.panelToggle();
            // The last tab closed takes the pane with it, and the keyboard
            // returns to the selected main tab.
            if (!props.workspace.panel.get().open) {
                const shell = [
                    ...document.querySelectorAll<HTMLElement>(
                        '[data-workbench-ui="app-shell"][data-embedded]',
                    ),
                ].find((element) => element.getClientRects().length > 0);
                const mainTab = shell?.querySelector<HTMLElement>(
                    '[data-workbench-ui="app-shell-workspace"] [data-workbench-ui="tab"][aria-selected="true"]',
                );
                mainTab?.focus();
                workspaceFocusedPane.current = "workspace";
            }
            return;
        }
        const current = props.workspace.get();
        const tabId = current.activeMainViewId ?? current.address.conversationId;
        if (tabId) groupTabClose(tabId);
        else if (openGroup) props.workspace.groupArchiveOpen(openGroup.id);
    };
    // The strip in the order it is drawn, without the detached subagent: it is
    // addressed rather than listed, so a sweep over "the tabs beside this one"
    // never reaches it.
    const sweepableTabs = groupTabs.filter((entry) => entry.id !== detachedConversationId);
    const previewTool = previewToolFind(conversation, panel.previewEntryId);
    const previewMedia = previewMediaFind(conversation, previewTool, panel.previewMediaIndex);
    const desktop = props.platform === "desktop";

    // Whether the chat this workspace was made with is what is on screen. That
    // chat carries the checkout's phase itself, so the lane above the tab strip
    // does not: a file or a terminal open here is not that chat, and those keep
    // the lane. It is suppressed even when the chat says nothing at all — a new
    // workspace is an ordinary empty chat, and the sidebar row is already
    // showing that its checkout is being prepared.
    const preparingChatOnScreen =
        openGroupPreparing &&
        openGroup !== undefined &&
        activeMainTool === undefined &&
        activeFile === undefined;
    const mainFileBody = (file: VerityHarnessFileTabSnapshot): ReactNode => (
        <VerityHarnessFileBody
            appearance={appearance.appearance}
            file={file}
            tabNamed
            {...(props.htmlPreview ? { htmlPreview: props.htmlPreview } : {})}
            key={`${file.id}:${file.kind}`}
            {...(props.mediaWindow ? { mediaWindow: props.mediaWindow } : {})}
            mode={workspace.fileViewMode}
            comments={workspace.fileComments.comments.filter(
                (comment) => comment.anchor.path === file.path,
            )}
            {...(workspace.fileComments.draft?.anchor.path === file.path
                ? { commentDraft: workspace.fileComments.draft }
                : {})}
            verityHarnessOnline={verityHarnessOnline}
            onMainFileOpen={(path, kind, selection) => {
                // The address names the file; the region is the ask that came
                // with it, and the tab keeps it because a file's own address is
                // re-applied as a preview and leaves a region alone.
                if (selection !== undefined)
                    props.workspace.fileOpen(file.groupId, path, kind, selection);
                props.onFileSelect(file.groupId, props.chatId, path, kind);
            }}
            wrap={workspace.fileViewWrap}
            {...(file.linked
                ? { writeRefusal: VERITY_HARNESS_FILE_LINK_READ_ONLY_REFUSAL }
                : access.writeRefusal === undefined
                  ? {}
                  : { writeRefusal: access.writeRefusal })}
            {...(connectionRefusal === undefined ? {} : { saveRefusal: connectionRefusal })}
            workspace={props.workspace}
        />
    );
    /**
     * The checkout's whole change, in one scroll — or one file of it, when the
     * change is too large for that and is read a file at a time instead.
     *
     * Only files whose two sides have been read are handed over, and the change
     * is not drawn at all until every one of them has: what is on screen does
     * not grow under the reader. Notes are the same notes the single-file diff
     * leaves — they carry their path already, so nothing here re-addresses
     * them.
     */
    const mainReviewBody = (review: VerityHarnessReview): ReactNode => {
        // A change too large for one scroll is read a file at a time, so only
        // that file is drawn. The ones read either side of it are read so that
        // stepping is a step rather than a round trip, not so they are shown.
        const drawn =
            review.presentation === "one-file"
                ? review.files.filter((file) => file.path === review.activePath)
                : review.files;
        const files = drawn.flatMap((file) =>
            file.document.type === "ready"
                ? [
                      {
                          path: file.path,
                          ...(file.oldPath === undefined ? {} : { oldPath: file.oldPath }),
                          oldContent: file.document.value.oldContent,
                          newContent: file.document.value.newContent,
                          // The same two identities one file's diff gives its
                          // sides. Without them the renderer has nothing to file
                          // a tokenized result under, so every file here would
                          // be highlighted from scratch each time the stream is
                          // opened or rebuilt — and a review is many files at
                          // once, which is exactly where that is felt.
                          ...(file.document.value.oldHash === undefined
                              ? {}
                              : {
                                    oldCacheKey: `d:old:${review.groupId}:${file.document.value.oldHash}:${fileHighlightLanguageKey(file.document.value.oldPath)}`,
                                }),
                          ...(file.document.value.hash === undefined
                              ? {}
                              : {
                                    newCacheKey: `d:new:${review.groupId}:${file.document.value.hash}:${fileHighlightLanguageKey(file.path)}`,
                                }),
                      },
                  ]
                : [],
        );
        // Nothing is drawn until the whole change has been read once. A stream
        // built up file by file as the reads land is a floor that moves while
        // the reader is standing on it: the scroll slides, and the steps travel
        // to addresses that were somewhere else a moment ago. One wait, then
        // the change. After that the stream stays on screen — a file the agent
        // has since written arrives in its own place when its read lands.
        if ((review.loading && !review.drawn) || files.length === 0)
            return (
                <EmptyState
                    animation={review.loading ? "snail" : undefined}
                    description={
                        review.loading
                            ? "Reading every changed file."
                            : "Nothing in this checkout has changed."
                    }
                    icon="file-diff"
                    size="panel"
                    title={review.loading ? "Opening the change…" : "No changes"}
                />
            );
        return (
            <ReviewStream
                appearance={appearance.appearance}
                {...(workspace.fileComments.draft === undefined
                    ? {}
                    : {
                          commentDraft: {
                              path: workspace.fileComments.draft.anchor.path,
                              lineNumber: workspace.fileComments.draft.anchor.lineNumber,
                              side: workspace.fileComments.draft.anchor.side,
                              text: workspace.fileComments.draft.text,
                          },
                      })}
                comments={workspace.fileComments.comments.map((comment) => ({
                    id: comment.id,
                    path: comment.anchor.path,
                    lineNumber: comment.anchor.lineNumber,
                    side: comment.anchor.side,
                    text: comment.text,
                    stale: comment.stale,
                }))}
                files={files}
                onCommentDraftCancel={() => props.workspace.commentDraftCancel()}
                {...(review.presentation === "one-file"
                    ? {
                          singleFile: {
                              index:
                                  review.files.findIndex(
                                      (file) => file.path === review.activePath,
                                  ) + 1,
                              onNext: () => props.workspace.reviewFileNext(review.groupId),
                              onPrevious: () => props.workspace.reviewFilePrevious(review.groupId),
                          },
                      }
                    : {})}
                // A file the checkout would not give up is named rather than
                // left out, or the review is quietly short of part of itself.
                failures={review.files
                    .filter((file) => file.document.type === "error")
                    .map((file) => file.path)}
                onFailuresRetry={() => props.workspace.reviewRetry(review.groupId)}
                total={review.files.length}
                collapsed={review.collapsed}
                viewed={review.viewed}
                onFileCollapsedToggle={(path) =>
                    props.workspace.reviewFileCollapsedToggle(review.groupId, path)
                }
                onFileViewedToggle={(path) =>
                    props.workspace.reviewFileViewedToggle(review.groupId, path)
                }
                onFilesCollapsedSet={(collapsed) =>
                    props.workspace.reviewFilesCollapsedSet(review.groupId, collapsed)
                }
                // One preference for how a diff is drawn, wherever it is drawn:
                // choosing Split here is choosing it for a single file's diff
                // too. The file face belongs to a file, not to a review, so a
                // review opened while it was chosen reads as Unified.
                view={workspace.fileViewMode === "split" ? "split" : "unified"}
                onViewChange={(view) => props.workspace.fileViewModeUpdate(view)}
                // Opening one file of a change gives it its own tab, the same
                // one the listing opens — a file is a file wherever it is
                // reached from.
                onFileOpen={(path) => {
                    if (!verityHarnessOnline()) return;
                    const kind = fileTabKind(path);
                    props.workspace.fileOpen(review.groupId, path, kind);
                    props.onFileSelect(review.groupId, props.chatId, path, kind);
                }}
                {...(access.writeRefusal === undefined
                    ? {
                          onCommentDraftOpen: (path, lineNumber, side) => {
                              props.workspace.commentDraftOpen({ path, lineNumber, side });
                          },
                      }
                    : {})}
                onCommentDraftSubmit={() => props.workspace.commentDraftSubmit()}
                onCommentDraftUpdate={(text) => props.workspace.commentDraftUpdate(text)}
                onCommentRemove={(commentId) =>
                    props.workspace.commentRemove(commentId as VerityHarnessCommentId)
                }
                onWrapChange={(wrap) => props.workspace.fileViewWrapUpdate(wrap)}
                wrap={workspace.fileViewWrap}
            />
        );
    };
    // A session the address names is drawn among the views kept for the ones
    // left before it; the group's own composer and the empty state are not.
    const openConversationView =
        openGroup !== undefined &&
        props.chatId !== undefined &&
        !(openGroup.conversations.length === 0 && workspace.groupComposer);
    const mainConversationBody =
        openGroup === undefined ? undefined : openGroup.conversations.length === 0 &&
          workspace.groupComposer ? (
            // Files or tools are open here, but no session exists yet. The body
            // under the strip is the same composer that starts the first one.
            <VerityHarnessGroupComposer
                composer={workspace.groupComposer}
                modelUsageWatch={modelUsageWatch}
                {...(workspace.groupSessionDraft
                    ? { draftMenus: workspace.groupSessionDraft.menus }
                    : {})}
                focusOnType
                groupId={openGroup.id}
                groupName={openGroup.name}
                verityHarnessOnline={verityHarnessOnline}
                {...(connectionRefusal === undefined ? {} : { unavailable: connectionRefusal })}
                {...(availability.admitting === false ? { restarting: true } : {})}
                workspace={props.workspace}
            />
        ) : (
            <VerityHarnessConversationBody
                modelUsageWatch={modelUsageWatch}
                {...(props.artifacts ? { artifacts: props.artifacts } : {})}
                inlineEngines={{
                    ...(props.artifactPage ? { artifactPage: props.artifactPage } : {}),
                }}
                referenceEntities={messageReferenceEntities(workspace.list)}
                onReferenceGroupOpen={(groupId, agentId) => {
                    // A workspace or project a reference names opens where the
                    // reader left it, the way its sidebar row does; an agent
                    // opens on its own conversation.
                    props.onChatSelect(
                        groupId,
                        agentId ??
                            workspace.groupResume.get(groupId) ??
                            openGroupFind(rows, workspace.list.bots, workspace.list.tasks, groupId)
                                ?.conversations[0]?.id,
                    );
                }}
                activitySelected={panel.open && panel.activeViewId === "activity"}
                conversation={conversation}
                {...(workspace.fileOpenFailure === undefined
                    ? {}
                    : {
                          notice: (
                              <Banner
                                  data-testid="file-reference-failure"
                                  onDismiss={() => props.workspace.fileOpenFailureDismiss()}
                                  title={`Could not open ${workspace.fileOpenFailure.path}`}
                                  tone="warning"
                              >
                                  {workspace.fileOpenFailure.message}
                              </Banner>
                          ),
                      })}
                {...(props.spaces && props.chatId
                    ? { notes: props.spaces.chatNotes(props.chatId) }
                    : {})}
                emptyContent={
                    props.spaces && props.chatId && props.spaces.chatEmpty(props.chatId) ? (
                        props.spaces.chatEmpty(props.chatId)
                    ) : openBot?.systemKey === "harness_coordinator" &&
                      conversation.type === "ready" &&
                      openBot.conversation.id === conversation.value.conversationId ? (
                        <EmptyState
                            description="This bot has elevated permissions to configure Verity Harness around your needs. Tell it how you want Verity Harness to work for you."
                            emphasis="prominent"
                            icon="shield"
                            size="panel"
                            title="Your Harness Coordinator"
                        />
                    ) : undefined
                }
                focusOnType
                groupId={openGroup.id}
                groupName={openGroup.name}
                now={now}
                {...(connectionRefusal === undefined &&
                openGroupChatRefusal === undefined &&
                openGroup.create !== undefined
                    ? { onCreate: () => groupConversationCreate(openGroup) }
                    : {})}
                onChatSelect={props.onChatSelect}
                onFileOpen={(path, selection) => {
                    if (!verityHarnessOnline() || !openGroup.create) return;
                    const target = workspacePathRelative(path, openGroup.create.cwd);
                    // A reference is a claim about the checkout, and the
                    // checkout is asked before a tab is opened on the claim.
                    props.workspace.fileReferenceOpen(
                        openGroup.id,
                        target,
                        fileTabKind(target),
                        selection,
                    );
                }}
                // A link into another agent's or workspace's folder opens a
                // read-only preview beside this conversation. It is not gated
                // on the connection here: an unreachable Verity Harness is one of
                // the reasons the notice gives, rather than a silent no-op.
                onFileLinkOpen={(link) =>
                    props.workspace.fileLinkOpen(link, fileTabKind(link.path))
                }
                // ponytail: no in-app browser in v1; every web link goes to the host.
                onLinkOpen={(url) => props.onExternalLinkOpen(url)}
                linkOpenDefault={props.linkOpenDefault}
                canAbort={conversationCanAbort}
                readOnly={conversationReadOnly}
                verityHarnessOnline={verityHarnessOnline}
                {...(connectionRefusal === undefined ? {} : { unavailable: connectionRefusal })}
                {...(availability.admitting === false ? { restarting: true } : {})}
                {...(conversationReadOnlyReason === undefined
                    ? {}
                    : { readOnlyReason: conversationReadOnlyReason })}
                {...(connectionRefusal === undefined && openGroupChatRefusal === undefined
                    ? {}
                    : { writeRefusal: connectionRefusal ?? openGroupChatRefusal })}
                viewerId={props.viewerId}
                workspace={props.workspace}
            />
        );

    // Devices reach a workspace on another machine, so only a connection the
    // host can bridge offers them, and only for the workspace that is open.
    const deviceBridgeSupport = props.workspace.deviceBridgeSupport();
    const deviceBridges =
        deviceBridgeSupport && openGroup ? props.workspace.deviceBridges(openGroup.id) : undefined;

    return (
        <AppShell
            embedded
            panelResizable
            // A chat narrower than this yields to the pane. The activity card
            // overlays the chat and never changes the width it needs.
            workspaceReadableWidth={420}
            {...(checkoutClosed
                ? {}
                : {
                      panelToggleAction: {
                          open: panel.open,
                          onClick: () => props.workspace.panel.panelToggle(),
                      },
                  })}
            panelAnimated
            // The width this checkout was last left at, or the shell's own
            // default where nobody has sized it. Passed on every render rather
            // than seeded once, so moving to another project shows that
            // project's width instead of carrying this one's across.
            panelWidth={workspace.panelWidth ?? APP_SHELL_PANEL_DEFAULT_WIDTH}
            onFocusedPaneChange={workspaceFocusedPaneChange}
            onPanelWidthChange={(width) => {
                if (openGroup) props.workspace.panelWidthUpdate(openGroup.id, width);
            }}
            panel={
                // The panel reads and writes the checkout: a file tree, a diff,
                // a terminal. None of them has anything to open until the
                // checkout is there, so while it is being prepared the panel is
                // not drawn at all rather than drawn empty. It comes back on its
                // own — the reader's choice to have it open is untouched here.
                panel.open && !checkoutClosed ? (
                    <VerityHarnessPanelBody
                        {...(panelCloseTarget ? { closeShortcut: APP_SHORTCUTS.tabClose } : {})}
                        {...(props.artifacts && props.onArtifactOpen
                            ? {
                                  artifacts: {
                                      artifacts: props.artifacts,
                                      context: verityHarnessArtifactChatContext(
                                          artifactPlaces,
                                          props.groupId,
                                          props.chatId,
                                      ),
                                      onOpen: props.onArtifactOpen,
                                      places: artifactPlaces,
                                      ...(props.artifactPage ? { page: props.artifactPage } : {}),
                                  },
                              }
                            : {})}
                        activity={conversation.type === "ready" ? conversation.value : undefined}
                        htmlPreview={props.htmlPreview}
                        mediaWindow={props.mediaWindow}
                        changes={panelChanges}
                        {...(openGroup?.changesStatus === undefined || !floatyFromGit
                            ? {}
                            : { changesStatus: openGroup.changesStatus })}
                        {...(props.changeTiers === undefined
                            ? {}
                            : { changeTiers: props.changeTiers })}
                        expanded={workspace.fileTreeExpanded}
                        collapsed={workspace.fileTreeCollapsed}
                        layout={workspace.fileLayout}
                        onFileSelect={(path) => {
                            // A file the conversation edited outside a checkout
                            // opens as everything those edits did to it.
                            if (!floatyFromGit && workspace.fileScope === "changed")
                                props.workspace.panel.changeViewOpen(path);
                            else if (openGroup && verityHarnessOnline())
                                props.onFileSelect(
                                    openGroup.id,
                                    props.chatId,
                                    path,
                                    fileTabKind(path),
                                );
                        }}
                        onFileOpen={(path) => {
                            if (!floatyFromGit && workspace.fileScope === "changed")
                                props.workspace.panel.changeViewOpen(path);
                            else if (openGroup && verityHarnessOnline()) {
                                const kind = fileTabKind(path);
                                // A double click pins the preview; the address
                                // is unchanged when the first click already
                                // selected this file.
                                props.workspace.fileOpen(openGroup.id, path, kind);
                                props.onFileSelect(openGroup.id, props.chatId, path, kind);
                            }
                        }}
                        onFilePreprocess={(path) => {
                            if (openGroup && verityHarnessOnline())
                                props.workspace.filePreprocess(
                                    openGroup.id,
                                    path,
                                    fileTabKind(path),
                                );
                        }}
                        onLayoutChange={(layout) => {
                            if (openGroup) props.workspace.fileLayoutUpdate(openGroup.id, layout);
                        }}
                        now={now}
                        {...(availability.online
                            ? {
                                  onActivityProcessStop: (processId: number) => {
                                      void props.workspace
                                          .backgroundProcessStop(processId)
                                          .catch(() => undefined);
                                  },
                              }
                            : {})}
                        onActivityOpen={() => props.workspace.activityPanelOpen()}
                        onUsageOpen={() => props.workspace.usagePanelOpen()}
                        {...(openGroup
                            ? {
                                  onSubagentSelect: (sessionId: string) => {
                                      props.workspace.activityPanelClose();
                                      props.onChatSelect(
                                          openGroup.id,
                                          sessionId as VerityHarnessSessionId,
                                      );
                                  },
                              }
                            : {})}
                        {...(workspace.panelFile ? { panelFile: workspace.panelFile } : {})}
                        fileBody={mainFileBody}
                        onPanelFileClose={() => props.workspace.filePanelClose()}
                        onViewClose={panelViewClose}
                        onScopeChange={(scope) => {
                            if (
                                openGroup &&
                                (scope === "changed" ||
                                    workspace.workspaceFiles !== undefined ||
                                    verityHarnessOnline())
                            )
                                props.workspace.fileScopeUpdate(openGroup.id, scope);
                        }}
                        onToggle={(path, expanded) =>
                            props.workspace.fileTreeExpandedUpdate(path, expanded)
                        }
                        onDirectoryPrefetch={(path) =>
                            props.workspace.fileTreeDirectoryPrefetch(path)
                        }
                        onLoadMore={(path) => props.workspace.fileTreeLoadMore(path)}
                        onViewTransfer={(viewId) => {
                            if (viewId === "artifact") {
                                const view = panel.artifactView;
                                if (!view || !props.artifacts) return;
                                props.workspace.artifactPlacementUpdate(
                                    viewId,
                                    "main",
                                    artifactVersionOnScreen(
                                        props.artifacts.panelViewer(),
                                        view.artifactId,
                                        view.version,
                                    ),
                                );
                                return;
                            }
                            const file =
                                viewId === VERITY_HARNESS_PANEL_FILE_VIEW_ID
                                    ? workspace.panelFile
                                    : workspace.fileTabs.find((tab) => tab.id === viewId);
                            props.workspace.viewPlacementUpdate(viewId, "main");
                            if (file)
                                props.onFileSelect(
                                    file.groupId,
                                    props.chatId,
                                    file.path,
                                    file.kind,
                                );
                        }}
                        panel={panel}
                        {...(changeDiff === undefined ? {} : { changeDiff })}
                        previewTool={previewTool}
                        {...(previewMedia
                            ? {
                                  previewMedia,
                                  toolMediaDocument: props.workspace.toolMediaDocument(),
                              }
                            : {})}
                        {...(terminalVerityHarnessAvailability === undefined
                            ? {}
                            : {
                                  verityHarnessAvailability: terminalVerityHarnessAvailability,
                                  verityHarnessAvailabilityReason: availability.message,
                              })}
                        onReviewOpen={() => {
                            if (openGroup) props.workspace.reviewOpen(openGroup.id);
                        }}
                        scope={workspace.fileScope}
                        search={workspace.fileSearch}
                        onSearchQueryChange={(query) => props.workspace.fileSearchUpdate(query)}
                        selectedPath={activeFile?.path}
                        store={props.workspace.panel}
                        workspaceFiles={workspace.workspaceFiles}
                        workspaceFilesLoading={workspace.workspaceFilesLoading}
                    />
                ) : undefined
            }
        >
            {openGroup ? (
                <>
                    {/* No banner for an unreachable Verity Harness. The sidebar footer says
                        that once, and repeating it here
                        pushed the transcript down for something the reader was
                        already told — in the one surface where the shift is
                        most expensive. What this conversation still owes is the
                        local part: its composer and actions go read-only, which
                        they do on `availability` without any chrome of their
                        own. */}
                    <WindowShortcuts
                        actions={[
                            // Cmd-W is consistently the workspace's close
                            // command. The live handler simply has nothing to
                            // do when Files or an offline session is the only
                            // current target.
                            { run: activeTabClose, shortcut: APP_SHORTCUTS.tabClose },
                            ...(checkoutClosed
                                ? []
                                : [
                                      {
                                          run: () => props.workspace.panel.panelToggle(),
                                          shortcut: APP_SHORTCUTS.panelToggle,
                                      },
                                      {
                                          run: () => props.workspace.panel.panelToggle(),
                                          shortcut: APP_SHORTCUTS.panelToggleAlternate,
                                      },
                                  ]),
                            // The spaces sidebar gives Command-T to Make Stuff.
                            ...(sessionCreateAvailable && !props.spaces
                                ? [
                                      {
                                          run: () => groupConversationCreate(openGroup, "shortcut"),
                                          shortcut: APP_SHORTCUTS.sessionCreate,
                                      },
                                  ]
                                : []),
                            ...(workspaceCreateProjectId
                                ? [
                                      {
                                          run: () => {
                                              if (verityHarnessOnline())
                                                  void props.workspace
                                                      .worktreeCreate(workspaceCreateProjectId)
                                                      .catch(() => undefined);
                                          },
                                          shortcut: APP_SHORTCUTS.workspaceCreate,
                                      },
                                  ]
                                : []),
                        ]}
                    />
                    {/* A worktree with work already in it keeps its tab strip and
                        its transcripts, so its phase is stated in the lane above
                        them rather than in place of them: the reader can still
                        read what ran there before the checkout went away. The
                        lane is mounted in every phase, including the ready one,
                        so arriving at or leaving a phase never rebuilds the
                        strip and transcripts underneath it.

                        A checkout being prepared is the exception, whenever its
                        own chat is the thing on screen: that phase is stated
                        inside the chat instead, above its messages and where the
                        reader is already looking, so the lane stays empty rather
                        than saying the same thing twice. */}
                    <WorkspaceLifecycleLane
                        {...(openGroup.lifecycle?.phase === "failed" &&
                        openGroup.lifecycle.reason !== undefined
                            ? { detail: openGroup.lifecycle.reason }
                            : {})}
                        name={openGroup.name}
                        {...(openGroup.path ? { path: openGroup.path } : {})}
                        {...(openGroupPhase !== undefined &&
                        !openGroupNotice &&
                        !preparingChatOnScreen
                            ? { phase: openGroupPhase }
                            : {})}
                    />
                    {openGroupNotice ? (
                        // Nothing has run here and the place itself will never
                        // take one: a composer would collect a message for a
                        // checkout that is not coming. What happened to the
                        // workspace is the whole screen instead.
                        //
                        // A checkout Verity Harness is still preparing is deliberately not
                        // this case. Verity Harness has already said where it will be and
                        // holds a session's work until it is there, so an empty
                        // new workspace shows its composer immediately with the
                        // lane above saying what is happening to it.
                        <WorkspaceLifecycleNotice
                            {...(openGroup.lifecycle?.phase === "failed" &&
                            openGroup.lifecycle.reason !== undefined
                                ? { detail: openGroup.lifecycle.reason }
                                : {})}
                            name={openGroup.name}
                            {...(openGroup.path ? { path: openGroup.path } : {})}
                            phase={openGroupPhase}
                        />
                    ) : (
                        <TabbedPane
                            trailing={
                                /* The strip's own controls hold the bar's far
                                   edge instead of sliding along with the tabs. */
                                <WorkTabControls
                                    floatyOpen={floatyShown}
                                    onFloatyOpenChange={(open) => {
                                        setFloatyAsked(open ? floatyKey : undefined);
                                        if (floatyKey !== undefined)
                                            props.workspace.panel.floatyCollapsedUpdate(
                                                floatyKey,
                                                !open,
                                            );
                                    }}
                                />
                            }
                            activeId={workspace.activeMainViewId ?? props.chatId ?? ""}
                            tabSizing="content"
                            closePresentation="overlay"
                            overflowFade
                            size="medium"
                            closeLabel="Close tab"
                            closeShortcut={APP_SHORTCUTS.tabClose}
                            onClose={groupTabClose}
                            onDoubleClick={(tabId) => {
                                const file = groupFileTabs.find((tab) => tab.id === tabId);
                                if (file)
                                    props.workspace.fileOpen(file.groupId, file.path, file.kind);
                            }}
                            onReorder={(tabIds: readonly string[]) => {
                                // A detached subagent has no place in the
                                // order, so it is taken out of both sides of
                                // the comparison rather than dragged into one.
                                const orderable = (ids: readonly string[]) =>
                                    ids.filter((id) => id !== detachedConversationId);
                                const move = sidebarReorderMove(
                                    orderable(groupTabs.map((tab) => tab.id)),
                                    orderable(tabIds),
                                );
                                if (!move) return;
                                props.workspace.tabReorder(move.id, move.afterId);
                            }}
                            onSelect={(tabId) => {
                                if (openReview?.id === tabId) {
                                    props.workspace.reviewOpen(openGroup.id);
                                    return;
                                }
                                const file = groupFileTabs.find((tab) => tab.id === tabId);
                                if (file) {
                                    props.onFileSelect(
                                        file.groupId,
                                        props.chatId,
                                        file.path,
                                        file.kind,
                                    );
                                    return;
                                }
                                if (mainTools.some((tab) => tab.id === tabId)) {
                                    props.workspace.mainViewSelect(tabId);
                                    return;
                                }
                                props.onChatSelect(openGroup.id, tabId);
                            }}
                            // Pointing at a session tab loads its conversation, so that
                            // selecting it shows the conversation at once.
                            onIntent={(tabId) => {
                                if (openReview?.id === tabId) return;
                                if (groupFileTabs.some((tab) => tab.id === tabId)) return;
                                if (mainTools.some((tab) => tab.id === tabId)) return;
                                props.workspace.conversationPrefetch(tabId as VerityHarnessSessionId);
                            }}
                            onTransfer={(tabId) => {
                                const artifact = mainTools.find(
                                    (tab) => tab.id === tabId && tab.kind === "artifact",
                                );
                                if (artifact?.kind === "artifact") {
                                    props.workspace.artifactPlacementUpdate(
                                        tabId,
                                        "panel",
                                        props.artifacts
                                            ? artifactVersionOnScreen(
                                                  props.artifacts.tabViewer(),
                                                  artifact.artifactId,
                                                  artifact.version,
                                              )
                                            : artifact.version,
                                    );
                                    return;
                                }
                                const file = groupFileTabs.find((tab) => tab.id === tabId);
                                const selected = workspace.activeMainViewId === tabId;
                                props.workspace.viewPlacementUpdate(tabId, "panel");
                                // Moving the addressed file beside the session
                                // uncovers that session in the main region, so
                                // its address must stop claiming the file is
                                // still selected there.
                                if (file && selected)
                                    props.onChatSelect(openGroup.id, props.chatId, true);
                            }}
                            // A session is what the address names, so it stays
                            // where the address points; a diff is two revisions
                            // read together and the panel's viewer reads one
                            // file, so it has nowhere over there to land; and a
                            // file with text that has not been written back
                            // keeps its edit rather than its place.
                            transferable={(tab) =>
                                mainTools.some((entry) => entry.id === tab.id) ||
                                groupFileTabs.some(
                                    (entry) =>
                                        entry.id === tab.id &&
                                        entry.kind !== "diff" &&
                                        entry.draft === undefined &&
                                        !entry.saving,
                                )
                            }
                            transferTargets={MAIN_TRANSFER_TARGETS}
                            tabMenuItems={(tab) => {
                                const index = sweepableTabs.findIndex(
                                    (entry) => entry.id === tab.id,
                                );
                                // The detached subagent's tab is not in the sweepable
                                // order, so it offers no menu — its runner owns it.
                                if (index < 0) return [];
                                // A session is archived; a file, a terminal, a
                                // page is closed. The verb has to be the true
                                // one for the tab it is offered on.
                                const verb =
                                    groupFileTabs.some((entry) => entry.id === tab.id) ||
                                    mainTools.some((entry) => entry.id === tab.id)
                                        ? "Close"
                                        : "Archive";
                                return tabStripMenu(verb, index, sweepableTabs.length - index - 1);
                            }}
                            onTabMenuSelect={(tab, actionId) => {
                                const ids = sweepableTabs.map((entry) => entry.id);
                                const index = ids.indexOf(tab.id);
                                if (index < 0) return;
                                if (actionId === TAB_MENU_CLOSE) {
                                    groupTabsClose([tab.id]);
                                } else if (actionId === TAB_MENU_CLOSE_OTHERS) {
                                    groupTabsClose(
                                        ids.filter((id) => id !== tab.id),
                                        tab.id,
                                    );
                                } else if (actionId === TAB_MENU_CLOSE_LEFT) {
                                    groupTabsClose(ids.slice(0, index), tab.id);
                                } else if (actionId === TAB_MENU_CLOSE_RIGHT) {
                                    groupTabsClose(ids.slice(index + 1), tab.id);
                                } else if (actionId === TAB_MENU_CLOSE_ALL) {
                                    groupTabsClose(ids);
                                }
                            }}
                            tabs={groupTabs}
                        >
                            <WorkFloaty
                                agents={floatyAgents.current}
                                artifacts={floatyOutputs.slice(0, FLOATY_ARTIFACTS)}
                                changes={floatyPlaces.map((place) => place.row)}
                                history={[
                                    ...floatyAgents.history,
                                    ...floatyOutputs.slice(FLOATY_ARTIFACTS),
                                ]}
                                historyExpanded={panel.floatyHistoryExpanded}
                                onHistoryExpandedChange={
                                    props.workspace.panel.floatyHistoryExpandedUpdate
                                }
                                // Every row opens beside the chat, which stays
                                // where it was: a place as its changes, an
                                // artifact as itself, an agent as its chat. A
                                // tab already showing it is selected again.
                                onRowOpen={(id) => {
                                    const place = floatyPlaces.find(
                                        (candidate) => candidate.row.id === id,
                                    );
                                    if (place?.workspaceId !== undefined)
                                        workspaceOpen(place.workspaceId);
                                    else if (place) {
                                        if (openGroup)
                                            props.workspace.fileScopeUpdate(
                                                openGroup.id,
                                                "changed",
                                            );
                                        props.workspace.panel.filesSelect();
                                    } else if (id.startsWith(FLOATY_ARTIFACT_PREFIX))
                                        props.workspace.panel.artifactViewOpen(
                                            id.slice(
                                                FLOATY_ARTIFACT_PREFIX.length,
                                            ) as VerityHarnessArtifactId,
                                        );
                                    else {
                                        const agent = [
                                            ...floatyAgents.current,
                                            ...floatyAgents.history,
                                        ].find((candidate) => candidate.id === id);
                                        if (agent)
                                            props.workspace.panel.chatTabOpen(
                                                id as VerityHarnessSessionId,
                                                agent.label,
                                            );
                                    }
                                }}
                                open={floatyShown}
                                placement="overlay"
                                {...(floatySelectedId === undefined
                                    ? {}
                                    : { selectedId: floatySelectedId })}
                            />
                            {/* The whole content area accepts a tab dragged out
                                of the panel, so the reader aims at where the
                                thing will be rather than at a stripe. */}
                            <TransferZone
                                icon="panel-collapse"
                                id={TRANSFER_ZONE_MAIN}
                                label="Open in the main content"
                            >
                                <DeferredPane
                                    current={
                                        displayedMainTool
                                            ? undefined
                                            : activeReview
                                              ? {
                                                    id: activeReview.id,
                                                    content: mainReviewBody(activeReview),
                                                }
                                              : displayedFile
                                                ? {
                                                      id:
                                                          displayedFile.displayedPresentationId ??
                                                          displayedFile.presentationId,
                                                      content: mainFileBody(displayedFile),
                                                  }
                                                : openConversationView
                                                  ? // Drawn among the kept views below.
                                                    undefined
                                                  : {
                                                        id: `conversation:${openGroup.id}:empty`,
                                                        content: mainConversationBody,
                                                    }
                                    }
                                    fallback={
                                        <EmptyState
                                            animation="snail"
                                            description="The selected file is taking a moment."
                                            icon="doc"
                                            size="panel"
                                            title="Opening file…"
                                        />
                                    }
                                    onReveal={props.workspace.mainViewDisplay}
                                    pending={
                                        pendingFile
                                            ? (() => {
                                                  const readyOnCommit =
                                                      connectionRefusal !== undefined ||
                                                      pendingFile.document.type !== "loading";
                                                  return {
                                                      id: pendingFile.presentationId,
                                                      ready: readyOnCommit,
                                                      render: () => mainFileBody(pendingFile),
                                                  };
                                              })()
                                            : undefined
                                    }
                                    // Every page moved to this side stays
                                    // mounted whichever tab is on screen, and so
                                    // do the conversations left most recently.
                                    persistent={
                                        <>
                                            <VerityHarnessConversationViews
                                                open={
                                                    openConversationView &&
                                                    props.chatId !== undefined
                                                        ? {
                                                              // Named by what the body draws,
                                                              // so a view and its content agree
                                                              // while the address catches up.
                                                              id:
                                                                  conversation.type === "ready"
                                                                      ? conversation.value
                                                                            .conversationId
                                                                      : props.chatId,
                                                              content: mainConversationBody,
                                                          }
                                                        : undefined
                                                }
                                                shown={
                                                    !displayedMainTool &&
                                                    activeReview === undefined &&
                                                    displayedFile === undefined
                                                }
                                                workspace={props.workspace}
                                            />
                                            <VerityHarnessToolBodies
                                                activeId={workspace.displayedMainViewId}
                                                store={props.workspace.panel}
                                                tabs={mainTools}
                                            />
                                        </>
                                    }
                                />
                            </TransferZone>
                        </TabbedPane>
                    )}
                </>
            ) : (
                <>
                    {/* With no project open there is no tab strip, so this side of
                        the window would have no lane to drag it by. */}
                    {desktop ? <WindowDragRegion /> : null}
                    {/* No banner for an unreachable Verity Harness here either. The sidebar
                        footer is the window's one account
                        of the machine being out of touch, and this screen has
                        nothing to add to it: what it offers already goes quiet
                        on `availability`, below. */}
                    {refusedCreate ? (
                        // This address was a workspace being made until Verity Harness
                        // refused it. Saying "no project open" here would leave
                        // the reader to work out for themselves that the row they
                        // just watched appear and vanish was never created.
                        <WorkspaceLifecycleNotice
                            detail={refusedCreate.message}
                            // The name every worktree Verity Harness asks for is created
                            // under. Verity Harness never gave this one a record, so the
                            // name the request carried is the only one there is.
                            name="Workspace"
                            phase="refused"
                        />
                    ) : (
                        /* Keep project setup in the main empty pane: the sidebar
                           explains why it is empty without repeating this action. */
                        <EmptyState
                            // An agent standing by: the screen with no session open.
                            animation="robot"
                            description="Pick a session in the sidebar."
                            icon="files"
                            size="panel"
                            title="No session open"
                        />
                    )}
                </>
            )}
        </AppShell>
    );
}

function verityHarnessFileRevalidationBanner(
    error: { readonly message: string } | undefined,
): ReactNode {
    return error ? (
        <Banner tone="warning" title="File may be out of date">
            Showing the last loaded content. {error.message}
        </Banner>
    ) : null;
}

/**
 * What a file tab has to say about itself before its content: that the bytes
 * on screen may be stale, and that the last save did not happen. A refused
 * write is the louder of the two — the edit is still only in this window — so
 * it is stated first.
 */
function verityHarnessFileNotices(file: VerityHarnessFileTabSnapshot): ReactNode {
    if (file.saveError === undefined)
        return verityHarnessFileRevalidationBanner(file.revalidationError);
    return (
        <>
            <Banner tone="danger" title="Could not save this file">
                {file.saveError.message} Your edit is still here and has not been written to the
                workspace.
            </Banner>
            {verityHarnessFileRevalidationBanner(file.revalidationError)}
        </>
    );
}

function VerityHarnessFileBody(props: {
    appearance: "dark" | "light";
    file: VerityHarnessFileTabSnapshot;
    /** The file's tab names it, so its content does not name it again. */
    tabNamed?: boolean;
    htmlPreview?: HtmlPreviewRenderer;
    mediaWindow?: MediaWindowOpener;
    mode: VerityHarnessFileViewMode;
    /** Whether long diff lines wrap to the pane or scroll out of it. */
    wrap: boolean;
    /** Re-reads Verity Harness availability when a retained file handler fires. */
    verityHarnessOnline: () => boolean;
    /** Addresses a linked file opened from a main-content file tab. */
    onMainFileOpen(
        path: string,
        kind: VerityHarnessFileTabKind,
        selection?: VerityHarnessFileLineRange,
    ): void;
    /** Why this file cannot be edited or saved, or absent when it can. */
    writeRefusal?: string;
    /** Why the current local draft cannot be persisted to the Verity Harness. */
    saveRefusal?: string;
    /** Review notes on this file, and the one being written if it is on this file. */
    comments: readonly VerityHarnessFileComment[];
    commentDraft?: VerityHarnessCommentDraft;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const { file, workspace } = props;
    /**
     * Opens a file a document links to, on the side the document is being read
     * on. A file followed in the main content lands beside it in the tab strip;
     * one followed in the panel stays in the panel, because the reader is
     * reading the conversation and the panel is where they are reading.
     */
    const linkedFileOpen: FileOpenHandler = (target, selection): void => {
        if (!props.verityHarnessOnline()) return;
        const kind = fileTabKind(target);
        // A file read through a link into another workspace names its
        // neighbours in that workspace, so they are followed there too.
        if (file.linked)
            workspace.fileLinkOpen(
                {
                    target: { type: "workspace", workspaceId: file.groupId },
                    path: target,
                    ...(selection === undefined ? {} : { selection }),
                },
                kind,
            );
        else if (file.placement === "panel")
            workspace.fileReferenceOpen(file.groupId, target, kind, selection);
        else props.onMainFileOpen(target, kind, selection);
    };
    /** Follows a `verity-file:` link the document carries, into the panel. */
    const fileLinkOpen: FileLinkOpenHandler = (link): void =>
        workspace.fileLinkOpen(link, fileTabKind(link.path));
    // Typing into a document that could never be written back is worse than not
    // offering the editor at all: the reader loses what they typed and learns
    // why only when they try to save it.
    const writable = props.writeRefusal === undefined;
    const saveDisabled = !writable || props.saveRefusal !== undefined;
    if (file.kind === "media")
        return (
            <>
                {verityHarnessFileRevalidationBanner(file.revalidationError)}
                <VerityHarnessFilePreview
                    document={file.document}
                    {...(props.mediaWindow ? { mediaWindow: props.mediaWindow } : {})}
                    key={file.id}
                    path={file.path}
                    revalidating={file.revalidating}
                />
            </>
        );
    if (
        (file.kind === "file" || file.kind === "document") &&
        file.document.type === "ready" &&
        "content" in file.document.value
    ) {
        const content = file.document.value.content;
        const dirty = file.draft !== undefined && file.draft !== content;
        const text = file.draft ?? content;
        const status =
            props.writeRefusal ?? props.saveRefusal ?? (file.saving ? "Saving…" : undefined);
        const markdownCacheKey =
            file.draft === undefined
                ? markdownHighlightCacheKey(file.path, file.document.value.hash)
                : undefined;
        return (
            <FileEditor
                banner={verityHarnessFileNotices(file)}
                documentKey={fileDocumentKey(file.id, file.document.value)}
                dirty={dirty}
                {...(file.kind === "document" && props.htmlPreview
                    ? {
                          rendered: (
                              // The page is served from the file on disk, so the
                              // rendered face shows what was saved; the source
                              // face is where an unsaved edit lives until it is.
                              <HtmlPreviewFrame
                                  {...(file.previewError
                                      ? {
                                            failure: {
                                                kind: "address-unavailable" as const,
                                                path: file.path,
                                                detail: file.previewError,
                                            },
                                        }
                                      : {})}
                                  renderContent={props.htmlPreview}
                                  revision={file.revision}
                                  source={file.previewUrl}
                              />
                          ),
                      }
                    : {})}
                {...(filePreviewKind(file.path) === "markdown"
                    ? {
                          rendered: (
                              <MarkdownDocument
                                  /* Whatever the link names — another document,
                                     a picture — follows the same file-open path
                                     as the sidebar. */
                                  onFileOpen={(href, selection) =>
                                      linkedFileOpen(
                                          documentLinkResolve(file.path, href),
                                          selection,
                                      )
                                  }
                                  onFileLinkOpen={fileLinkOpen}
                                  {...(markdownCacheKey === undefined
                                      ? {}
                                      : { cacheKey: markdownCacheKey })}
                                  text={text}
                              />
                          ),
                      }
                    : {})}
                // The file as saved, not an unsaved edit: downloading names a
                // file, and the file is what is on disk.
                onDownload={() =>
                    void fileDownload(file.path, { type: "text", text: content }).catch(
                        () => undefined,
                    )
                }
                onRevert={() => workspace.fileDraftRevert(file.id)}
                onSave={() => {
                    if (!saveDisabled && props.verityHarnessOnline())
                        void workspace.fileDraftSave(file.id).catch(() => undefined);
                }}
                onValueChange={(value) => workspace.fileDraftUpdate(file.id, value)}
                onWrapChange={(wrap) => workspace.fileViewWrapUpdate(wrap)}
                path={file.path}
                pathShown={props.tabNamed !== true}
                readOnly={file.saving || !writable}
                {...(file.reveal === undefined ? {} : { reveal: file.reveal })}
                saveDisabled={saveDisabled}
                saving={file.saving}
                {...(status === undefined ? {} : { status })}
                value={text}
                wrap={props.wrap}
            />
        );
    }
    if (
        file.kind === "diff" &&
        file.document.type === "ready" &&
        "oldContent" in file.document.value
    ) {
        const change = file.document.value;
        // An untouched tab shows what was read; once edited it shows what was
        // typed, which is the only copy of it there is.
        const current = file.draft ?? change.newContent;
        const oldCacheKey =
            file.draft !== undefined || change.oldHash === undefined
                ? undefined
                : `d:old:${file.groupId}:${change.oldHash}:${fileHighlightLanguageKey(change.oldPath)}`;
        const newCacheKey =
            file.draft === undefined && change.hash !== undefined
                ? `d:new:${file.groupId}:${change.hash}:${fileHighlightLanguageKey(file.path)}`
                : undefined;
        return (
            <>
                {verityHarnessFileNotices(file)}
                <ChangedFileDiff
                    appearance={props.appearance}
                    documentKey={fileDocumentKey(file.id, file.document.value)}
                    key={`${file.id}:${file.kind}`}
                    loading={file.revalidating}
                    mode={props.mode}
                    {...(newCacheKey === undefined ? {} : { newCacheKey })}
                    newContent={current}
                    {...(oldCacheKey === undefined ? {} : { oldCacheKey })}
                    oldContent={change.oldContent}
                    oldPath={change.oldPath}
                    {...(writable
                        ? {
                              onContentChange: (content: string) =>
                                  workspace.fileDraftUpdate(file.id, content),
                              onSave: () => {
                                  if (!saveDisabled && props.verityHarnessOnline())
                                      void workspace.fileDraftSave(file.id).catch(() => undefined);
                              },
                          }
                        : {})}
                    saveDisabled={saveDisabled}
                    {...(writable
                        ? {
                              // Notes are about this file, so only this file's
                              // ones are drawn; the rest belong to their own
                              // tabs and travel together only when sent.
                              comments: props.comments.map((comment) => ({
                                  id: comment.id,
                                  lineNumber: comment.anchor.lineNumber,
                                  side: comment.anchor.side,
                                  text: comment.text,
                                  stale: comment.stale,
                              })),
                              ...(props.commentDraft === undefined
                                  ? {}
                                  : {
                                        commentDraft: {
                                            lineNumber: props.commentDraft.anchor.lineNumber,
                                            side: props.commentDraft.anchor.side,
                                            text: props.commentDraft.text,
                                        },
                                    }),
                              onCommentDraftOpen: (
                                  lineNumber: number,
                                  side: "deletions" | "additions",
                              ) =>
                                  workspace.commentDraftOpen({
                                      path: file.path,
                                      lineNumber,
                                      side,
                                      ...(change.hash === undefined ? {} : { hash: change.hash }),
                                  }),
                              onCommentDraftUpdate: (text: string) =>
                                  workspace.commentDraftUpdate(text),
                              onCommentDraftCancel: () => workspace.commentDraftCancel(),
                              onCommentDraftSubmit: () => workspace.commentDraftSubmit(),
                              onCommentRemove: (commentId: string) =>
                                  workspace.commentRemove(commentId as VerityHarnessCommentId),
                          }
                        : {})}
                    onModeChange={(mode) => workspace.fileViewModeUpdate(mode)}
                    onWrapChange={(wrap) => workspace.fileViewWrapUpdate(wrap)}
                    wrap={props.wrap}
                    // A change that deleted the file left no copy to look at, which
                    // the read reports by having no working-tree identity for it.
                    // Preview is then not offered rather than offered over nothing.
                    {...(change.hash === undefined
                        ? {}
                        : {
                              preview: (
                                  <VerityHarnessChangedFilePreview
                                      file={file}
                                      onFileOpen={linkedFileOpen}
                                      onFileLinkOpen={fileLinkOpen}
                                      openDisabled={props.saveRefusal !== undefined}
                                      text={current}
                                      // The file's characters, where they can be
                                      // written: the same editor the file's own
                                      // tab uses, so reading a change and fixing
                                      // what it says are one place.
                                      {...(writable
                                          ? {
                                                editor: (
                                                    <CodeEditor
                                                        className="verity-changed-file-editor"
                                                        documentKey={fileDocumentKey(
                                                            file.id,
                                                            file.document.value,
                                                        )}
                                                        name={file.path}
                                                        onSave={() => {
                                                            if (
                                                                !saveDisabled &&
                                                                props.verityHarnessOnline()
                                                            )
                                                                void workspace
                                                                    .fileDraftSave(file.id)
                                                                    .catch(() => undefined);
                                                        }}
                                                        onValueChange={(content) =>
                                                            workspace.fileDraftUpdate(
                                                                file.id,
                                                                content,
                                                            )
                                                        }
                                                        readOnly={file.saving}
                                                        value={current}
                                                        wrap={props.wrap}
                                                    />
                                                ),
                                            }
                                          : {})}
                                  />
                              ),
                          })}
                    path={file.path}
                    pathShown={props.tabNamed !== true}
                    saving={file.saving}
                />
            </>
        );
    }
    if (file.document.type === "error")
        return (
            <EmptyState
                {...(props.saveRefusal === undefined
                    ? {
                          action: {
                              label: "Retry",
                              icon: "arrow-right" as const,
                              onClick: () => {
                                  if (props.verityHarnessOnline()) workspace.fileRetry(file.id);
                              },
                          },
                      }
                    : {})}
                description={file.document.error.message}
                icon="doc"
                size="panel"
                title="File unavailable"
            />
        );
    if (props.saveRefusal)
        return (
            <EmptyState
                description={props.saveRefusal}
                icon="link"
                size="panel"
                title="File unavailable while Verity Harness is offline"
            />
        );
    return (
        <EmptyState
            animation="snail"
            description={
                file.kind === "file"
                    ? "Reading the file from its workspace."
                    : "Reading the changed file from its workspace."
            }
            icon="doc"
            size="panel"
            title="Loading file…"
        />
    );
}

/**
 * A changed file as it now stands, in the same preview the product opens any
 * file into.
 *
 * The text is the copy already in hand: the changed-file read takes its
 * working-tree side from the same file read that opening an ordinary file uses,
 * so Preview and Edit are looking at one file rather than at two reads of it —
 * including an edit that has been typed and not yet saved. Nothing is fetched
 * here, so switching to Preview cannot land another file's bytes.
 */
function VerityHarnessChangedFilePreview(props: {
    file: VerityHarnessFileTabSnapshot;
    openDisabled: boolean;
    /** Opens a linked file on the side this one is being read on. */
    onFileOpen: FileOpenHandler;
    /** Opens a `verity-file:` link the document carries, into the panel. */
    onFileLinkOpen: FileLinkOpenHandler;
    text: string;
    /** The file's characters, editable, where this checkout can be written. */
    editor?: ReactNode;
}) {
    const { file } = props;
    // A picture, a recording, or an archive opens as itself rather than as a
    // diff, so a tab of one is not a diff tab and this is reached only by a tab
    // restored from a session that sorted the file differently. Saying the file
    // has no preview beats rendering its bytes as characters.
    const kind = filePreviewKind(file.path);
    const readable = kind === "markdown" || kind === "text";
    const saved =
        file.document.type === "ready" && "newContent" in file.document.value
            ? file.document.value.newContent
            : undefined;
    const cacheKey =
        file.draft === undefined &&
        file.document.type === "ready" &&
        "hash" in file.document.value &&
        file.document.value.hash !== undefined
            ? fileHighlightCacheKey(file.path, file.document.value.hash)
            : undefined;
    return (
        <FilePreview
            content={readable ? { type: "text", text: props.text } : { type: "unavailable" }}
            {...(cacheKey === undefined ? {} : { cacheKey })}
            {...(props.editor === undefined || !readable ? {} : { editor: props.editor })}
            {...(saved === undefined
                ? {}
                : {
                      onDownload: () =>
                          void fileDownload(file.path, { type: "text", text: saved }).catch(
                              () => undefined,
                          ),
                  })}
            // A document followed out of the changed list lands beside it as the
            // file itself, the same way one followed out of a file tab does.
            onFileOpen={(href, selection) => {
                if (props.openDisabled) return;
                props.onFileOpen(documentLinkResolve(file.path, href), selection);
            }}
            onFileLinkOpen={props.onFileLinkOpen}
            path={file.path}
        />
    );
}

/**
 * One workspace file shown rather than edited.
 *
 * The document says where the bytes are rather than carrying them, so the
 * picture element fetches its own source over an ordinary URL. Nothing here
 * holds a browser resource with a lifetime to revoke, and a video's seeks become
 * range requests against the proxy instead of a whole file already in the DOM.
 */
function VerityHarnessFilePreview(props: {
    document: VerityHarnessFileTabSnapshot["document"];
    mediaWindow?: MediaWindowOpener;
    path: string;
    revalidating: boolean;
}) {
    const document = props.document;
    if (document.type === "error")
        return (
            <FilePreview
                content={{ type: "error", message: document.error.message }}
                path={props.path}
            />
        );
    // A background revalidation must not replace usable media with a loading
    // face. The request may still fail into the warning banner owned by the
    // surrounding file surface; only a true first load has no content to show.
    if (document.type !== "ready")
        return <FilePreview content={{ type: "loading" }} path={props.path} />;
    const value = document.value;
    if (!("contentType" in value))
        return <FilePreview content={{ type: "unavailable" }} path={props.path} />;
    // A format with no viewer is stated as such rather than rendered as an
    // <img> that will only ever show a broken-image glyph.
    const kind = filePreviewKind(props.path);
    const showable = value.contentType !== "application/octet-stream" && kind !== "binary";
    const mediaWindow = props.mediaWindow;
    return (
        <FilePreview
            content={showable ? { type: "url", url: value.url } : { type: "unavailable" }}
            {...(mediaWindow && showable && mediaWindowShowable(kind)
                ? {
                      onMediaWindowOpen: () => mediaWindow({ path: props.path, url: value.url }),
                  }
                : {})}
            // A file with no viewer is still a file, and saving it is often the
            // only thing left to do with it.
            onDownload={() =>
                void fileDownload(props.path, { type: "url", url: value.url }).catch(
                    () => undefined,
                )
            }
            path={props.path}
            size={fileSizeFormat(value.size)}
            updating={props.revalidating}
        />
    );
}

/**
 * The composer of a group that holds no conversation yet: a live input rather
 * than a button, so opening a project or worktree and typing is what starts its
 * first session. It is one surface wherever it stands — alone on a group with
 * nothing open in it at all, or as the body under the tab strip when the only
 * tabs are files and tools — because two of them on one screen would be two
 * places to type the same first message.
 */
function VerityHarnessGroupComposer(props: {
    composer: ComposerSnapshot;
    modelUsageWatch?: ComposerModelUsageWatch;
    /**
     * How that first conversation will be configured, and the options behind
     * those choices. Absent until the model catalog has been read, which is
     * what keeps the composer from waiting on it.
     */
    draftMenus?: VerityHarnessMenusSnapshot;
    focusOnType: boolean;
    /** The group being written into. Arriving at another one takes the caret. */
    groupId: string;
    groupName: string;
    /** Reads current transport health when a Verity Harness-backed action is invoked. */
    verityHarnessOnline: () => boolean;
    /** Why this Verity Harness cannot accept network actions while the local draft remains editable. */
    unavailable?: string;
    /**
     * The Verity Harness is restarting and takes no new messages until it is back:
     * the draft stays editable, Send is held, and the composer says why.
     */
    restarting?: boolean;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const workspace = props.workspace;
    const draftMenus = props.draftMenus;
    const modelsNotConfigured =
        draftMenus?.modelOptions.length === 0 && draftMenus.currentAccount !== "hidden";
    return (
        <ConversationView
            agentAuthor={agentAuthor}
            composer={props.composer}
            composerDisabled={modelsNotConfigured}
            composerFocusOnType={props.focusOnType && !modelsNotConfigured}
            // Only the composer that claims stray typing takes the caret, so the
            // dock over an expanded panel cannot pull it out from under the one
            // the reader can see.
            {...(props.focusOnType && !modelsNotConfigured
                ? { composerFocusKey: props.groupId }
                : {})}
            composerPlaceholder={
                modelsNotConfigured
                    ? "Configure models to start messaging…"
                    : composerPlaceholder(props.groupName)
            }
            composerSubmitDisabled={props.unavailable !== undefined || props.restarting === true}
            {...(props.restarting === true ? { composerNotice: AGENT_RESTARTING_NOTICE } : {})}
            entries={NO_ENTRIES}
            // The first message is what creates the session, so its model,
            // effort, and access mode have to be choosable before it is sent
            // rather than corrected afterwards. These are the same pickers an
            // open conversation carries, over the draft instead of a live
            // session.
            composerControls={
                draftMenus ? (
                    <ComposerModelControl
                        {...verityHarnessComposerModelControlProps(draftMenus, {
                            usageWatch: props.modelUsageWatch,
                            onEffortChange: (effort?: VerityHarnessThinkingLevel) =>
                                workspace.sessionEffortUpdate(effort),
                            onModelChange: (selection: VerityHarnessModelSelection) =>
                                workspace.sessionModelUpdate(selection),
                        })}
                    />
                ) : undefined
            }
            composerFooterControl={
                draftMenus ? (
                    <ComposerFooterBar
                        leading={
                            <VerityHarnessSessionControls
                                disabled={modelsNotConfigured}
                                fields={["permission", "tier"]}
                                menuPlacement="above"
                                variant="ghost"
                                menus={draftMenus}
                                onEffortChange={(effort?: VerityHarnessThinkingLevel) =>
                                    workspace.sessionEffortUpdate(effort)
                                }
                                onModelChange={(selection: VerityHarnessModelSelection) =>
                                    workspace.sessionModelUpdate(selection)
                                }
                                onPermissionModeChange={(mode: VerityHarnessPermissionMode) =>
                                    workspace.sessionPermissionModeUpdate(mode)
                                }
                                onServiceTierChange={(tier?: VerityHarnessServiceTier) =>
                                    workspace.sessionServiceTierUpdate(tier)
                                }
                            />
                        }
                    />
                ) : undefined
            }
            onComposerAttachmentRemove={(attachmentId) =>
                workspace.composerAttachmentRemove(attachmentId)
            }
            onComposerAttachmentsSelect={(files) => workspace.composerAttachmentsAdd(files)}
            onComposerFocusChange={(focused) => workspace.composerFocusUpdate(focused)}
            onComposerSend={() => {
                if (!modelsNotConfigured && props.verityHarnessOnline())
                    workspace.composerTextSubmit();
            }}
            onComposerValueChange={(value) =>
                reactFrameInputUpdate(workspace, () => workspace.composerTextUpdate(value))
            }
        />
    );
}

/** The open conversation's materialization states, inside the directory's tabs. */
function VerityHarnessConversationBody(props: {
    activitySelected: boolean;
    /** The machine's artifacts, which the transcript's references name. */
    artifacts?: VerityHarnessArtifacts;
    /**
     * The host's engines for pages tool calls show inline, and the connection
     * a web page's network belongs to. Absent, every such call keeps its card.
     */
    inlineEngines?: {
        readonly artifactPage?: HtmlPreviewRenderer;
    };
    /** The agents, workspaces, and projects the transcript's references can name. */
    referenceEntities: MessageReferenceEntities;
    /** Opens a group a reference names, on one of its conversations or where it was left. */
    onReferenceGroupOpen: (groupId: VerityHarnessGroupId, agentId?: string) => void;
    modelUsageWatch?: ComposerModelUsageWatch;
    conversation: VerityHarnessWorkspaceSnapshot["conversation"];
    emptyContent?: ReactNode;
    /** Messages that are bookkeeping, by message ID, each read as one summary row. */
    notes?: ReadonlyMap<string, ConversationNote> | undefined;
    focusOnType: boolean;
    groupId: string;
    groupName: string;
    now: number;
    /**
     * Something to say about the place this conversation is happening in, held
     * above every message in it. A workspace's own first conversation exists
     * before its checkout does, so this is where the reader watches that
     * checkout being prepared — while the transcript, the empty state, and the
     * composer underneath all behave exactly as they otherwise would.
     */
    notice?: ReactNode;
    /** Starts a session here, when this workspace can host one. */
    onCreate?: () => void;
    onChatSelect: VerityHarnessWorkspaceSurfaceProps["onChatSelect"];
    onFileOpen: FileOpenHandler;
    /** Opens a file a `verity-file:` link names in another workspace, beside this one. */
    onFileLinkOpen: FileLinkOpenHandler;
    /** Opens a web link a message carries where its context menu asked for it. */
    onLinkOpen: LinkOpenHandler;
    /** Which of the two places a plain click on a link goes, marked in its menu. */
    linkOpenDefault: LinkOpenPlacement;
    readOnly: boolean;
    /** Reads current transport health when a Verity Harness-backed action is invoked. */
    verityHarnessOnline: () => boolean;
    /** Why the input is closed, said in the words of whatever closed it. */
    readOnlyReason?: string;
    /** Why this Verity Harness cannot currently accept network actions. */
    unavailable?: string;
    /**
     * The Verity Harness is restarting and takes no new messages until it is back:
     * the draft stays editable, Send is held, and the composer says why.
     */
    restarting?: boolean;
    /**
     * Whether a run already going here may be stopped. Separate from `readOnly`
     * on purpose: a checkout that has gone away closes the input, but the run
     * inside it is a process the host owns and the reader must still be able to
     * end it. Only a subagent's own runner takes Stop away, because that run
     * belongs to the parent that started it.
     */
    canAbort: boolean;
    /** Why this conversation may not be written into, or absent when it may. */
    writeRefusal?: string;
    viewerId: string;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const conversation = props.conversation;
    if (conversation.type === "ready")
        return (
            <VerityHarnessConversationSurface
                activitySelected={props.activitySelected}
                {...(props.artifacts ? { artifacts: props.artifacts } : {})}
                {...(props.inlineEngines ? { inlineEngines: props.inlineEngines } : {})}
                referenceEntities={props.referenceEntities}
                onReferenceGroupOpen={props.onReferenceGroupOpen}
                modelUsageWatch={props.modelUsageWatch}
                conversation={conversation.value}
                emptyContent={props.emptyContent}
                notes={props.notes}
                focusOnType={props.focusOnType}
                groupId={props.groupId}
                groupName={props.groupName}
                {...(props.notice === undefined ? {} : { notice: props.notice })}
                now={props.now}
                {...(props.onCreate === undefined ? {} : { onNewChat: props.onCreate })}
                onChatSelect={props.onChatSelect}
                onFileOpen={props.onFileOpen}
                onFileLinkOpen={props.onFileLinkOpen}
                onLinkOpen={props.onLinkOpen}
                linkOpenDefault={props.linkOpenDefault}
                canAbort={props.canAbort}
                readOnly={props.readOnly}
                verityHarnessOnline={props.verityHarnessOnline}
                {...(props.unavailable === undefined ? {} : { unavailable: props.unavailable })}
                {...(props.restarting === true ? { restarting: true } : {})}
                {...(props.readOnlyReason === undefined
                    ? {}
                    : { readOnlyReason: props.readOnlyReason })}
                {...(props.writeRefusal === undefined ? {} : { writeRefusal: props.writeRefusal })}
                viewerId={props.viewerId}
                workspace={props.workspace}
            />
        );
    if (conversation.type === "loading" && props.unavailable !== undefined)
        return (
            <EmptyState
                description={`${props.unavailable} The session will finish loading automatically after reconnect.`}
                icon="link"
                size="panel"
                title="Session waiting for the Verity Harness"
            />
        );
    if (conversation.type === "loading")
        return (
            <EmptyState
                animation="snail"
                description="Loading the selected local session."
                icon="chat"
                size="panel"
                title="Loading session…"
            />
        );
    if (conversation.type === "error")
        return (
            <EmptyState
                {...(props.unavailable === undefined
                    ? {
                          action: {
                              label: "Retry",
                              icon: "arrow-right" as const,
                              onClick: () => {
                                  if (props.verityHarnessOnline()) props.workspace.conversationRetry();
                              },
                          },
                      }
                    : {})}
                description={conversation.error.message}
                icon="shield"
                size="panel"
                title="Session unavailable"
            />
        );
    return (
        <EmptyState
            {...(props.onCreate === undefined
                ? {}
                : {
                      action: {
                          label: "New session",
                          icon: "plus" as const,
                          onClick: props.onCreate,
                      },
                  })}
            // The main screen of the whole application when no work is open: an
            // agent standing by, waiting to be given something to do.
            animation="robot"
            description="Select a session tab or start a new one to begin."
            icon="chat"
            size="panel"
            title="No session selected"
        />
    );
}

/**
 * The open conversation and the ones the workspace keeps behind it, each in a
 * view of its own that stays mounted out of sight. Going back to a kept
 * conversation shows the view already built for it — its transcript, where it
 * was scrolled to, its open rows — and draws it once from the conversation as
 * it is now, instead of building the whole thing again.
 *
 * Only the open conversation is given content. A kept one stays exactly as it
 * was drawn when it was left and does no work while out of sight, however much
 * it streams; so does the open one while a file or tool covers it.
 */
function VerityHarnessConversationViews(props: {
    /** The conversation the address names, drawn by the surface with everything it knows. */
    open: { readonly id: string; readonly content: ReactNode } | undefined;
    /** Whether the main pane shows the open conversation rather than a file or tool over it. */
    shown: boolean;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const { workspace } = props;
    const kept = useSyncExternalStore(
        reactFrameSubscribe(workspace.conversationsRetained),
        workspace.conversationsRetained.get,
        workspace.conversationsRetained.get,
    );
    // Stable for the workspace's lifetime: each view's frame is keyed on it, and
    // a new identity would re-measure the view on screen on every render.
    const viewHide = useCallback(
        (id: string, elements: number) =>
            workspace.conversationViewSizeUpdate(id as VerityHarnessSessionId, elements),
        [workspace],
    );
    const views = [
        ...(props.open ? [props.open] : []),
        ...kept.conversationIds
            .filter((conversationId) => conversationId !== props.open?.id)
            .map((conversationId) => ({ id: conversationId })),
    ];
    return (
        <RetainedViews
            {...(props.shown && props.open ? { activeId: props.open.id } : {})}
            onViewHide={viewHide}
            views={views}
        />
    );
}

/** How many of a chat's artifacts and agents the floaty lists before its history. */
const FLOATY_ARTIFACTS = 4;
const FLOATY_AGENTS = 3;

/**
 * Readies a workspace about to be opened to show its work: with uncommitted
 * changes, the panel opens on its Changes listing when the workspace arrives.
 * Without any it opens as it always does.
 */
function workspaceChangesShowOnOpen(
    workspace: VerityHarnessWorkspaceStore | undefined,
    group: { readonly id: string; readonly changes?: readonly unknown[] } | undefined,
): void {
    if (!workspace || !group || (group.changes?.length ?? 0) === 0) return;
    workspace.fileScopeUpdate(group.id as VerityHarnessGroupId, "changed");
    workspace.panel.filesSelectOnArrival(group.id as VerityHarnessGroupId);
}

/**
 * One place a chat changed files, as the floaty lists it. `workspaceId` is a
 * workspace of its own, which the row opens in place of this chat; absent, the
 * place is this chat's own, whose changes the panel beside it lists.
 */
interface WorkFloatyPlace {
    readonly row: WorkFloatyRow;
    readonly workspaceId?: VerityHarnessGroupId;
}

/** A project or worktree, by its project's picture and its own name, as its sidebar row reads. */
function workFloatyProjectPlace(
    project: VerityHarnessProjectGroup,
    worktree: VerityHarnessWorktreeGroup | undefined,
    added: number,
    deleted: number,
): WorkFloatyRow {
    return {
        id: `place:${worktree?.id ?? project.id}`,
        label: worktree ? worktree.name : project.name,
        mark: {
            type: "project",
            label: `Project: ${project.name}`,
            initials: project.name.slice(0, 1).toUpperCase(),
            ...(project.avatar ? { imageUrl: project.avatar.url } : {}),
        },
        trailing: { type: "changes", added, deleted },
    };
}

/**
 * Where the open group itself changed files: its checkout, as its project and
 * name, when Git keeps a diff of it, and otherwise the folder the
 * conversation's edits went to.
 */
function workFloatyOwnPlace(
    group: OpenGroup,
    projects: readonly VerityHarnessProjectGroup[],
    changes: readonly VerityHarnessPanelChange[],
    fromGit: boolean,
): WorkFloatyPlace | undefined {
    if (changes.length === 0) return undefined;
    const added = changes.reduce((sum, change) => sum + (change.addedLines ?? 0), 0);
    const deleted = changes.reduce((sum, change) => sum + (change.deletedLines ?? 0), 0);
    const project = fromGit
        ? projects.find(
              (candidate) =>
                  candidate.id === group.id ||
                  candidate.worktrees.some((worktree) => worktree.id === group.id),
          )
        : undefined;
    if (project)
        return {
            row: workFloatyProjectPlace(
                project,
                project.worktrees.find((worktree) => worktree.id === group.id),
                added,
                deleted,
            ),
        };
    const path = group.path.replace(/\/+$/u, "");
    return {
        row: {
            id: `place:${group.id}`,
            label: path.slice(path.lastIndexOf("/") + 1) || group.name,
            mark: { type: "folder" },
            trailing: { type: "changes", added, deleted },
        },
    };
}

/**
 * The checkouts a chat made that hold changes now, each as its project and
 * name. They are the chat's places by the record of who created them.
 */
function workFloatyCreatedPlaces(
    projects: readonly VerityHarnessProjectGroup[],
    chatId: string,
    openGroupId: VerityHarnessGroupId | undefined,
): readonly WorkFloatyPlace[] {
    return projects.flatMap((project) =>
        project.worktrees
            .filter(
                (worktree) =>
                    worktree.creatorAgentId === chatId &&
                    worktree.id !== openGroupId &&
                    ((worktree.addedLines ?? 0) > 0 || (worktree.deletedLines ?? 0) > 0),
            )
            .map((worktree) => ({
                workspaceId: worktree.id,
                row: workFloatyProjectPlace(
                    project,
                    worktree,
                    worktree.addedLines ?? 0,
                    worktree.deletedLines ?? 0,
                ),
            })),
    );
}

/** A floaty row that opens an artifact rather than an agent's chat. */
const FLOATY_ARTIFACT_PREFIX = "artifact:";

/**
 * What one chat has published, newest change first. The list beside a chat
 * may have been widened, so the floaty narrows it back to this conversation.
 */
function workFloatyOutputs(
    artifacts: VerityHarnessArtifactCatalogSnapshot["artifacts"],
    chatId: string | undefined,
): readonly WorkFloatyRow[] {
    return [...artifacts]
        .filter(
            (artifact) =>
                artifact.status === "active" &&
                (chatId === undefined ||
                    artifact.source?.agentId === chatId ||
                    artifact.updatedSource?.agentId === chatId),
        )
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .map(
            (artifact): WorkFloatyRow => ({
                id: `${FLOATY_ARTIFACT_PREFIX}${artifact.id}`,
                label: artifact.title,
                mark: { type: "icon", icon: "package" },
            }),
        );
}

/**
 * One conversation's delegated agents as the floaty lists them: every one
 * still working, then the newest finished ones up to the list's length, and
 * the rest under History.
 */
function workFloatyAgents(subagents: readonly SubagentSummary[]): {
    readonly current: readonly WorkFloatyRow[];
    readonly history: readonly WorkFloatyRow[];
} {
    const row = (subagent: SubagentSummary): WorkFloatyRow => {
        const label = subagent.taskName?.trim() || subagent.description.trim() || "Agent";
        return {
            id: subagent.id,
            label,
            mark: { type: "icon", icon: "agents" },
            ...(verityHarnessSubagentActive(subagent)
                ? { trailing: { type: "working", label: `${label} is working` } }
                : subagent.totalTokens !== undefined && subagent.totalTokens > 0
                  ? { trailing: { type: "tokens", count: subagent.totalTokens } }
                  : {}),
        };
    };
    const newestFirst = [...subagents].sort((left, right) => right.updatedAt - left.updatedAt);
    const working = newestFirst.filter(verityHarnessSubagentActive);
    const finished = newestFirst.filter((subagent) => !verityHarnessSubagentActive(subagent));
    const shown = Math.max(0, FLOATY_AGENTS - working.length);
    return {
        current: [...working, ...finished.slice(0, shown)].map(row),
        history: finished.slice(shown).map(row),
    };
}

/** A delegated agent that is still working, or about to be. */
function verityHarnessSubagentActive(subagent: SubagentSummary): boolean {
    return subagent.status === "queued" || subagent.status === "running";
}

/**
 * Whether this conversation is working at all: its own turn, or the agents it
 * delegated to and has not outlived. A turn can hand work to a child and end
 * before the child does, and the session is still working while that lasts.
 */
function verityHarnessConversationWorking(
    conversation: Pick<VerityHarnessConversationSnapshot, "running" | "subagents">,
): boolean {
    return conversation.running || conversation.subagents.some(verityHarnessSubagentActive);
}

/** Counts live agents and terminals for the compact transcript affordance. */
function verityHarnessActiveActivityCounts(
    conversation: Pick<
        VerityHarnessConversationSnapshot,
        "subagents" | "backgroundProcesses" | "detachedBackgroundProcessIds"
    >,
): {
    readonly agents: number;
    readonly terminals: number;
} {
    const agents = conversation.subagents.filter(verityHarnessSubagentActive);
    return {
        agents: agents.length,
        terminals: conversation.backgroundProcesses.filter((process) =>
            conversation.detachedBackgroundProcessIds.has(process.id),
        ).length,
    };
}

/**
 * How long this conversation's delegated agents have been working, counted from
 * the first one still going. It is the clock the status line shows once the
 * parent turn has ended and the children have not, so it measures the work that
 * is actually still running rather than the turn that started it.
 *
 * A child whose runner never told us when it started leaves the state without a
 * clock, and the status line then shows the state alone.
 */
function verityHarnessDelegatedElapsedMs(
    conversation: Pick<VerityHarnessConversationSnapshot, "subagents">,
    now: number,
): number | undefined {
    let startedAt: number | undefined;
    for (const subagent of conversation.subagents) {
        if (!verityHarnessSubagentActive(subagent)) continue;
        const since = subagent.activeSince ?? subagent.createdAt;
        if (startedAt === undefined || since < startedAt) startedAt = since;
    }
    return startedAt === undefined ? undefined : Math.max(0, now - startedAt);
}

function VerityHarnessConversationSurface(props: {
    activitySelected: boolean;
    /** The machine's artifacts, which the transcript's references name. */
    artifacts?: VerityHarnessArtifacts;
    /**
     * The host's engines for pages tool calls show inline, and the connection
     * a web page's network belongs to. Absent, every such call keeps its card.
     */
    inlineEngines?: {
        readonly artifactPage?: HtmlPreviewRenderer;
    };
    /** The agents, workspaces, and projects the transcript's references can name. */
    referenceEntities: MessageReferenceEntities;
    /** Opens a group a reference names, on one of its conversations or where it was left. */
    onReferenceGroupOpen: (groupId: VerityHarnessGroupId, agentId?: string) => void;
    modelUsageWatch?: ComposerModelUsageWatch;
    conversation: VerityHarnessConversationSnapshot;
    emptyContent?: ReactNode;
    notes?: ReadonlyMap<string, ConversationNote> | undefined;
    focusOnType: boolean;
    groupId: string;
    groupName: string;
    /** What to say above every message here; see `VerityHarnessConversationBody`. */
    notice?: ReactNode;
    now: number;
    /** Starts a fresh session here, offered by a conversation too long to continue. */
    onNewChat?: () => void;
    onChatSelect: VerityHarnessWorkspaceSurfaceProps["onChatSelect"];
    /** Opens a file the transcript names, in the panel beside it, at the lines it named. */
    onFileOpen: FileOpenHandler;
    /** Opens a file a `verity-file:` link names in another workspace, beside this one. */
    onFileLinkOpen: FileLinkOpenHandler;
    /** Opens a web link a message carries where its context menu asked for it. */
    onLinkOpen: LinkOpenHandler;
    /** Which of the two places a plain click on a link goes, marked in its menu. */
    linkOpenDefault: LinkOpenPlacement;
    readOnly: boolean;
    /** Reads current transport health when a Verity Harness-backed action is invoked. */
    verityHarnessOnline: () => boolean;
    /** Why the input is closed, said in the words of whatever closed it. */
    readOnlyReason?: string;
    /** Why this Verity Harness cannot currently accept network actions. */
    unavailable?: string;
    /**
     * The Verity Harness is restarting and takes no new messages until it is back:
     * the draft stays editable, Send is held, and the composer says why.
     */
    restarting?: boolean;
    /**
     * Whether a run already going here may be stopped. Separate from `readOnly`
     * on purpose: a checkout that has gone away closes the input, but the run
     * inside it is a process the host owns and the reader must still be able to
     * end it. Only a subagent's own runner takes Stop away, because that run
     * belongs to the parent that started it.
     */
    canAbort: boolean;
    /** Why this conversation may not be written into, or absent when it may. */
    writeRefusal?: string;
    viewerId: string;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const { conversation, workspace } = props;
    // The Switchyard agent this session belongs to speaks with its own name and mascot (Switchyard /host/cast).
    const sessionAgent = useCastAuthor(conversation.conversationId);
    // The one subscription the transcript's references read through: every
    // reference row fans out from this snapshot rather than subscribing itself.
    const titlesStore = props.artifacts?.titles() ?? artifactTitlesStoreNoop;
    const titles = useSyncExternalStore(titlesStore.subscribe, titlesStore.get, titlesStore.get);
    // The artifacts the transcript shows inline, read through one subscription
    // the way its titles are.
    const inlineStore = props.artifacts?.inline() ?? inlineArtifactsStoreNoop;
    const inlineArtifacts = useSyncExternalStore(
        inlineStore.subscribe,
        inlineStore.get,
        inlineStore.get,
    );
    // A session that is still being read is not a reason to unmount this
    // surface: the composer is already live, the header already carries the
    // title the list knew, and the transcript fills in underneath. Only a
    // session that failed replaces it.
    if (conversation.session.type === "error")
        return (
            <EmptyState
                {...(props.unavailable === undefined
                    ? {
                          action: {
                              label: "Retry",
                              icon: "arrow-right" as const,
                              onClick: () => {
                                  if (props.verityHarnessOnline()) workspace.conversationRetry();
                              },
                          },
                      }
                    : {})}
                description={conversation.session.error.message}
                icon="shield"
                size="panel"
                title="Session unavailable"
            />
        );
    const swallow = (operation: Promise<unknown>) => void operation.catch(() => undefined);
    // Whether a chat this reader may not write into is closed rather than merely
    // held. A chat whose runner owns it is not somewhere to leave a draft: the
    // agent is having this conversation and the reader is reading it, so the
    // composer locks instead of collecting a message with nowhere to go.
    //
    // The Verity Harness being unreachable is deliberately not this: that is a wait, the
    // draft survives it, and the sidebar footer names it. Only an unusable
    // destination locks the box.
    const sendRefusal = props.unavailable;
    /*
     * Whether the reader may choose how this conversation runs. The model,
     * reasoning, access mode, and speed all describe the message about to be
     * sent, so a chat that takes no message offers no choice about one: a
     * subagent's settings belong to the runner that started it, and a checkout
     * that has gone away has nothing to apply them to. The controls stay
     * visible and keep showing what the session actually runs, which is what a
     * reader looking at someone else's chat came to find out.
     */
    const modelsNotConfigured =
        conversation.menus?.modelOptions.length === 0 &&
        conversation.menus.currentAccount !== "hidden";
    const composerDisabled = props.readOnly || modelsNotConfigured;
    const configurable = !composerDisabled && sendRefusal === undefined;
    const activeActivity = verityHarnessActiveActivityCounts(conversation);
    const activityTotal = activeActivity.agents + activeActivity.terminals;
    const openImage = conversation.openImage;
    /* The model pill and a failure card's switch read one set of props, so the
       card offers the accounts, models, and usage the pill does, live. */
    const modelControl = conversation.menus
        ? verityHarnessComposerModelControlProps(conversation.menus, {
              usageWatch: props.modelUsageWatch,
              sessionId: conversation.conversationId as VerityHarnessSessionId,
              disabled: !configurable || conversation.modelLocked,
              onEffortChange: (effort?: VerityHarnessThinkingLevel) => {
                  if (props.verityHarnessOnline()) workspace.sessionEffortUpdate(effort);
              },
              onModelChange: (selection: VerityHarnessModelSelection) => {
                  if (props.verityHarnessOnline()) workspace.sessionModelUpdate(selection);
              },
          })
        : undefined;
    const references = messageReferencesCreate({
        titles,
        titlesStore,
        entities: props.referenceEntities,
        onGroupOpen: (groupId, agentId) => {
            if (props.verityHarnessOnline()) props.onReferenceGroupOpen(groupId, agentId);
        },
        ...(props.artifacts
            ? {
                  // A reference opens beside the conversation, the way a file
                  // the transcript names does, rather than leaving it.
                  onArtifactOpen: (artifactId: VerityHarnessArtifactId, version?: number) =>
                      workspace.panel.artifactViewOpen(artifactId, version),
              }
            : {}),
    });
    const inlineEngines = props.inlineEngines;
    const inlinePages = inlineEngines
        ? conversationInlinePagesCreate({
              artifacts: inlineArtifacts,
              store: inlineStore,
              ...(props.artifacts && inlineEngines.artifactPage
                  ? { artifactPage: inlineEngines.artifactPage }
                  : {}),
              artifactOpen: (artifactId) => workspace.panel.artifactViewOpen(artifactId),
              pageOpen: (url) => openExternalLink(url),
          })
        : undefined;
    return (
        <ConversationView
            references={references}
            {...(inlinePages ? { inlinePages } : {})}
            emptyContent={props.emptyContent}
            agentAuthor={sessionAgent}
            activityControl={
                activityTotal > 0 ? (
                    <VerityHarnessActivityControl
                        agents={activeActivity.agents}
                        backgroundTerminals={activeActivity.terminals}
                        onClick={() => workspace.activityPanelOpen()}
                    />
                ) : undefined
            }
            composer={conversation.composer}
            composerDisabled={composerDisabled}
            composerSubmitDisabled={sendRefusal !== undefined || props.restarting === true}
            // A restarting agent is said in two plain lines above the input,
            // and only while the input is open: a locked chat already says why.
            {...(props.restarting === true && !composerDisabled
                ? { composerNotice: AGENT_RESTARTING_NOTICE }
                : {})}
            composerFocusOnType={!composerDisabled && props.focusOnType}
            // The open conversation is what this composer writes into, so moving
            // to another one — or landing in the one a new workspace was made
            // with — puts the caret in the draft. A locked chat has no draft to
            // put it in, and only the composer claiming stray typing takes it,
            // so the dock over an expanded panel cannot steal it.
            {...(!composerDisabled && props.focusOnType
                ? { composerFocusKey: conversation.conversationId }
                : {})}
            // A locked chat says why in the words of whatever locked it: the
            // agent that owns it, named, or the checkout that will not take a
            // message. Both are more use than the category of chat this is.
            composerPlaceholder={
                props.readOnly
                    ? (props.readOnlyReason ?? composerPlaceholder(props.groupName))
                    : modelsNotConfigured
                      ? "Configure models to start messaging…"
                      : // The tab already names the chat; a Switchyard agent's chat names its agent.
                        sessionAgent.mascot
                        ? `Message ${sessionAgent.displayName}…`
                        : composerPlaceholder(undefined)
            }
            conversationId={conversation.conversationId}
            entries={
                props.notes === undefined
                    ? conversation.entries
                    : conversationNotesFold(conversation.entries, props.notes)
            }
            // ponytail: no coordinator bot in v1, so errors offer no "ask" way out.
            /* A chat that takes no message cannot be continued from its failure
               either, so a read-only one offers only a new chat. */
            failureActions={{
                ...(props.readOnly
                    ? {}
                    : {
                          onRetry: (entryId: string) => {
                              if (props.verityHarnessOnline())
                                  swallow(workspace.failureRetry(entryId));
                          },
                          onSwitch: (entryId: string, target: ConversationSwitchTarget) => {
                              if (props.verityHarnessOnline())
                                  swallow(
                                      workspace.failureSwitch(entryId, {
                                          providerId: target.providerId,
                                          modelId: target.modelId,
                                      }),
                                  );
                          },
                      }),
                ...(props.onNewChat === undefined ? {} : { onNewChat: () => props.onNewChat!() }),
            }}
            /* A daemon before protocol 32 accepts only the targets it stored
               with the failure, which are no longer read, so it offers Retry. */
            {...(modelControl && conversation.failureSwitchSupported
                ? { failureSwitch: modelControl }
                : {})}
            {...(conversation.retrying === undefined ? {} : { retrying: conversation.retrying })}
            loading={!conversation.ready}
            {...(props.notice === undefined ? {} : { notice: props.notice })}
            scrollPosition={conversation.scrollPosition}
            onScrollPositionChange={(position) => {
                workspace.conversationScrollUpdate(
                    conversation.conversationId as VerityHarnessSessionId,
                    position,
                );
            }}
            // Reaching the oldest loaded entry is the whole request for the page
            // before it. The transcript reports it whether the reader scrolled
            // there or a short history put them there on arrival — a long run
            // fills a whole page on its own, and the transcript it opens with
            // can be shorter than the pane it sits in.
            onStartReached={() => {
                if (props.verityHarnessOnline() && !conversation.transcriptComplete)
                    workspace.historyLoadMore();
            }}
            composerControls={
                <>{modelControl ? <ComposerModelControl {...modelControl} /> : null}</>
            }
            composerFooterControl={
                <ComposerFooterBar
                    leading={
                        <>
                            <VerityHarnessSessionControls
                                disabled={!configurable}
                                fields={["permission", "tier"]}
                                menuPlacement="above"
                                variant="ghost"
                                menus={conversation.menus}
                                onEffortChange={(effort?: VerityHarnessThinkingLevel) => {
                                    if (props.verityHarnessOnline())
                                        workspace.sessionEffortUpdate(effort);
                                }}
                                onModelChange={(selection: VerityHarnessModelSelection) => {
                                    if (props.verityHarnessOnline())
                                        workspace.sessionModelUpdate(selection);
                                }}
                                onPermissionModeChange={(mode: VerityHarnessPermissionMode) => {
                                    if (props.verityHarnessOnline())
                                        workspace.sessionPermissionModeUpdate(mode);
                                }}
                                onServiceTierChange={(tier?: VerityHarnessServiceTier) => {
                                    if (props.verityHarnessOnline())
                                        workspace.sessionServiceTierUpdate(tier);
                                }}
                            />
                        </>
                    }
                    /* How much of the window this session has spent, at the far
                       end of the same row as the access mode and the speed: the
                       reader is about to type one more message, and this is
                       where they find out whether it still fits and when to
                       compact. Before the provider's first measurement, the
                       declared window still appears with an empty-state count
                       so the context surface is discoverable. */
                    trailing={
                        conversation.contextGauge ? (
                            <ContextMeter
                                approximate={conversation.contextGauge.approximate}
                                compactTokens={conversation.contextGauge.compactTokens}
                                measured={conversation.contextGauge.measured}
                                totalTokens={conversation.contextGauge.totalTokens}
                                usedTokens={conversation.contextGauge.usedTokens}
                            />
                        ) : undefined
                    }
                />
            }
            onAbort={
                props.canAbort
                    ? () => {
                          if (props.verityHarnessOnline()) swallow(workspace.runAbort());
                      }
                    : undefined
            }
            onCommandInvoke={
                !modelsNotConfigured && props.unavailable === undefined
                    ? (commandId) => {
                          if (props.verityHarnessOnline()) workspace.composerCommandInvoke(commandId);
                      }
                    : undefined
            }
            onComposerAttachmentRemove={(attachmentId) =>
                workspace.composerAttachmentRemove(attachmentId)
            }
            onComposerAttachmentsSelect={(files) => workspace.composerAttachmentsAdd(files)}
            onComposerFocusChange={(focused) => workspace.composerFocusUpdate(focused)}
            onComposerSend={() => {
                if (!modelsNotConfigured && props.verityHarnessOnline())
                    workspace.composerTextSubmit();
            }}
            onComposerValueChange={(value) =>
                reactFrameInputUpdate(workspace, () => workspace.composerTextUpdate(value))
            }
            onFileOpen={(path, selection) => {
                if (props.verityHarnessOnline()) props.onFileOpen(path, selection);
            }}
            onFileLinkOpen={props.onFileLinkOpen}
            onLinkOpen={props.onLinkOpen}
            linkOpenDefault={props.linkOpenDefault}
            onImageOpen={(messageId, attachmentId) => {
                if (props.verityHarnessOnline()) workspace.imageOpen(messageId, attachmentId);
            }}
            onAttachmentOpen={(attachment) => {
                // An attached document is a page, not a file to save. When it
                // lives in a checkout this workspace reads, it opens the way a
                // document in the file list does — rendered, served from its own
                // folder so its stylesheet and scripts resolve, with the source
                // a toggle away. Only a document the workspace cannot reach
                // falls back to the download the host offered.
                if (
                    attachment.attachmentKind === "file" &&
                    filePreviewKind(attachment.source) === "html" &&
                    props.verityHarnessOnline() &&
                    workspace.attachmentFileOpen(attachment.source, "document")
                ) {
                    return;
                }
                if (attachment.openUrl) openExternalLink(attachment.openUrl);
            }}
            onToolSelect={(entryId) => workspace.panel.previewOpen(entryId)}
            onToolMediaOpen={(entryId, tool, index) => {
                // A picture opens full size over the conversation, stepping
                // through every picture it shows; a document or any other file
                // opens in the preview beside it.
                const item =
                    tool.presentation?.type === "media"
                        ? tool.presentation.items[index]
                        : undefined;
                if (item?.kind === "image") workspace.toolImageOpen(entryId, index);
                else if (item !== undefined) workspace.panel.previewOpen(entryId, index);
            }}
            onDelegationSelect={(sessionId) =>
                props.onChatSelect(props.groupId, sessionId as VerityHarnessSessionId)
            }
            {...(props.writeRefusal === undefined && props.unavailable === undefined
                ? {
                      onRequestAnswer: (requestId: string, answers: VerityHarnessUserInputAnswerMap) =>
                          props.verityHarnessOnline()
                              ? swallow(workspace.answerInput({ requestId, answers }))
                              : undefined,
                  }
                : {})}
            expandedTurnIds={conversation.expandedTurnIds}
            onTraceToggle={(turnId) => workspace.turnTraceToggle(turnId)}
            overlay={
                openImage ? (
                    <ModalOverlay onDismiss={() => workspace.imageClose()} placement="fill">
                        <Lightbox
                            adjacentImages={{
                                previous: openImage.previousUrl,
                                next: openImage.nextUrl,
                            }}
                            alt={openImage.alt}
                            imageThumbnail={openImage.thumbnail}
                            imageUrl={openImage.url}
                            onClose={() => workspace.imageClose()}
                            onCopy={() => imageCopy(openImage.url)}
                            onDownload={() =>
                                fileDownload(openImage.name, { type: "url", url: openImage.url })
                            }
                            {...(openImage.total > 1
                                ? {
                                      position: {
                                          index: openImage.index,
                                          total: openImage.total,
                                      },
                                      onNext: () => workspace.imageNext(),
                                      onPrevious: () => workspace.imagePrevious(),
                                  }
                                : {})}
                        />
                    </ModalOverlay>
                ) : undefined
            }
            requestSubmissions={conversation.requestSubmissions}
            requestSelections={conversation.requestSelections}
            onRequestSelectionChange={(requestId, answers) =>
                workspace.requestSelectionUpdate(requestId, answers)
            }
            activityTreatment="focused"
            motion="calm-typed"
            running={conversation.running}
            delegatedAgents={activeActivity.agents}
            delegatedElapsedMs={verityHarnessDelegatedElapsedMs(conversation, props.now)}
            elapsedMs={verityHarnessTurnElapsedMs(conversation, props.now)}
            now={props.now}
            workingPhase={conversation.workingPhase}
            workingLabel={conversation.workingLabel}
            workingWait={verityHarnessWaitStatus(conversation, props.now)}
            viewerId={props.viewerId}
        />
    );
}

/**
 * The scheduled wait the footer counts down, paired with the surface clock it
 * is measured against. The daemon's own label states an absolute deadline that
 * stops being useful the moment it is written; handing the status line both
 * ends and a ticking `now` is what turns it into something that keeps changing
 * while the reader watches it.
 */
function verityHarnessWaitStatus(
    conversation: { readonly running: boolean; readonly workingWait?: VerityHarnessWorkingWait },
    now: number,
): AgentWaitStatus | undefined {
    if (!conversation.running || conversation.workingWait === undefined) return undefined;
    return { ...conversation.workingWait, now };
}

/**
 * Live elapsed for the open turn, counted from when the user sent the request
 * (before the first token). Prefers the store's request-send clock; falls back
 * to the last user message's createdAt when a reconnect leaves that unset.
 */
function verityHarnessTurnElapsedMs(
    conversation: {
        readonly running: boolean;
        readonly runStartedAt?: number;
        readonly turnElapsedMs?: number;
        readonly entries: readonly ConversationEntry[];
    },
    now: number,
): number | undefined {
    if (!conversation.running) return conversation.turnElapsedMs;
    if (conversation.runStartedAt !== undefined)
        return Math.max(0, now - conversation.runStartedAt);
    let earliestSentAt: number | undefined;
    for (let index = conversation.entries.length - 1; index >= 0; index -= 1) {
        const entry = conversation.entries[index];
        if (entry?.kind === "turnStatus" && entry.status !== "steered") break;
        if (entry?.kind !== "message") continue;
        if (!verityHarnessHumanMessageAuthor(entry.message.sender)) continue;
        const sentAt = Date.parse(entry.message.createdAt);
        if (Number.isFinite(sentAt)) earliestSentAt = sentAt;
    }
    return earliestSentAt === undefined ? undefined : Math.max(0, now - earliestSentAt);
}

/**
 * The right panel's header band and its two stacked regions. The upper one is
 * the addressed project/worktree's live changed-file list; the lower one is the
 * terminal section. The divider between them is the user's, so a shell can take
 * most of the column or none of it.
 *
 * Only the tab strip re-renders from this component's subscription; a terminal's
 * own output lands in `VerityHarnessTerminalTab`, which subscribes to that terminal alone,
 * so a busy shell never re-renders its neighbours or the tab bar above it.
 *
 * The band is empty and still earns its place: it puts this column's tabs on the
 * same line as the session tabs beside them instead of a header's height higher,
 * and in the desktop window it gives that edge a lane to drag the window by.
 */
/**
 * The dialogs that belong to the window rather than to a screen: naming a row,
 * and Create. Both are reached from chrome that is on every route — the cog on a
 * sidebar row, the Create row above it — so they are mounted once beside the
 * screen instead of inside one of them, and they answer the same way wherever
 * the reader happens to be. Being outside the screen is also what keeps a task
 * being written alive while the surface behind it changes.
 *
 * One subscription serves both: this is a single window-level adapter onto one
 * materialized store, so the routes that render no workspace surface still see
 * a draft change as it is typed.
 */
function VerityHarnessWindowDialogs(props: {
    projects: readonly VerityHarnessProjectGroup[];
    verityHarnessOnline: () => boolean;
    onTaskOpen: (task: VerityHarnessTask) => void;
    unavailable?: string;
    workspace: VerityHarnessWorkspaceStore;
}) {
    const workspace = useSyncExternalStore(
        reactFrameSubscribe(props.workspace),
        props.workspace.get,
        props.workspace.get,
    );
    return (
        <>
            {verityHarnessNamingDialog(
                workspace.rename,
                workspace.projectArchive,
                workspace.projectSettings,
                props.projects,
                props.workspace,
                props.verityHarnessOnline,
                props.unavailable,
            )}
            {verityHarnessGroupArchiveDialog(
                workspace.groupArchive,
                props.workspace,
                props.verityHarnessOnline,
                props.unavailable,
            )}
        </>
    );
}

/**
 * Cmd-W over an empty main pane stops at a confirmation. The dialog names the
 * exact group the store resolved, and the keystroke itself never archives it.
 */
function verityHarnessGroupArchiveDialog(
    archive: VerityHarnessWorkspaceSnapshot["groupArchive"],
    store: VerityHarnessWorkspaceStore,
    verityHarnessOnline: () => boolean,
    unavailable?: string,
): ReactNode {
    if (!archive) return null;
    const subject = archive.kind === "worktree" ? "workspace" : "project";
    return (
        <ModalOverlay
            {...(archive.submitting ? {} : { onDismiss: () => store.groupArchiveCancel() })}
        >
            <Modal
                footer={
                    <>
                        <Button
                            disabled={archive.submitting}
                            onClick={() => store.groupArchiveCancel()}
                            variant="ghost"
                        >
                            Cancel
                        </Button>
                        <Button
                            disabled={unavailable !== undefined}
                            loading={archive.submitting}
                            onClick={() => {
                                if (verityHarnessOnline())
                                    void store.groupArchiveSubmit().catch(() => undefined);
                            }}
                            variant="danger"
                        >
                            Archive {subject}
                        </Button>
                    </>
                }
                icon="archive"
                {...(archive.submitting ? {} : { onClose: () => store.groupArchiveCancel() })}
                size="small"
                title={`Archive ${archive.name}?`}
                tone="danger"
            >
                {archive.error ? (
                    <Banner tone="danger" title={`Could not archive ${subject}`}>
                        {archive.error}
                    </Banner>
                ) : null}
                <p>
                    {archive.kind === "worktree"
                        ? "This removes the workspace from the sidebar and removes its worktree folder."
                        : "This removes the project and its sessions from the sidebar, archives every workspace under it, and removes those worktree folders. The project's own checkout stays where it is."}
                </p>
            </Modal>
        </ModalOverlay>
    );
}

/**
 * Where a row is named. A project opens its settings dialog rather than a bare
 * field: it has an identity and a checkout worth stating, and its name is the
 * one thing about it the daemon takes a new value for, so the name belongs
 * inside that surface. A worktree has nothing but its name, and gets the field.
 *
 * The project's settings are also where it ends: the archive lives in that same
 * dialog, so the confirmation, what it is waiting on, and why it failed are all
 * one projection of this store rather than a second surface over the first.
 */
function verityHarnessNamingDialog(
    rename: VerityHarnessWorkspaceSnapshot["rename"],
    archive: VerityHarnessWorkspaceSnapshot["projectArchive"],
    compute: VerityHarnessWorkspaceSnapshot["projectSettings"],
    projects: readonly VerityHarnessProjectGroup[],
    store: VerityHarnessWorkspaceStore,
    verityHarnessOnline: () => boolean,
    unavailable?: string,
): ReactNode {
    if (!rename) return null;
    if (rename.kind !== "project")
        return (
            <ModalOverlay onDismiss={() => store.renameCancel()}>
                <Modal
                    footer={
                        <>
                            <Button onClick={() => store.renameCancel()} variant="ghost">
                                Cancel
                            </Button>
                            <Button
                                disabled={rename.submitting || unavailable !== undefined}
                                onClick={() => {
                                    if (verityHarnessOnline())
                                        void store.renameSubmit().catch(() => undefined);
                                }}
                                variant="primary"
                            >
                                Rename
                            </Button>
                        </>
                    }
                    onClose={() => store.renameCancel()}
                    size="small"
                    title={`Rename ${rename.currentName}`}
                >
                    <TextField
                        disabled={rename.submitting}
                        fullWidth
                        label="Name"
                        onSubmit={() => {
                            if (verityHarnessOnline())
                                void store.renameSubmit().catch(() => undefined);
                        }}
                        onValueChange={(value) => store.renameDraftUpdate(value)}
                        value={rename.draft}
                    />
                </Modal>
            </ModalOverlay>
        );
    // The project may have been archived from another window while this was
    // open. The dialog stays up on what the rename itself carries — the reader
    // still has an edit in front of them, and dismissing it is what clears the
    // draft — and simply drops the section it can no longer state.
    const project = projects.find((candidate) => candidate.id === rename.projectId);
    // Only what this dialog's own project is doing: an archive confirmed on
    // another project — or one this dialog was opened over afterwards — is not
    // this reader's question.
    const archiving = archive?.projectId === rename.projectId ? archive : undefined;
    // The archive is shown whenever an intent for it exists, whether or not the
    // row is in the list this render happens to hold: an operation the reader
    // started is not a fact about the catalog, and dropping the block the moment
    // the row went would take the pending state, the button, and the reason a
    // failure gave with it. Only a project with nothing pending has to be listed
    // to be offered one.
    const archiveBlock =
        archiving || project
            ? {
                  archive: {
                      confirming: archiving !== undefined,
                      submitting: archiving?.submitting === true,
                      ...(archiving?.error !== undefined ? { error: archiving.error } : {}),
                  },
              }
            : {};
    // Only this dialog's own project again. The compute block is materialized
    // with the dialog and released with it, so a snapshot naming another project
    // can only be one this render has raced; dropping it is what stops one
    // project's setting — and the handler that would save it — from being shown
    // over another.
    const computeBlock =
        compute?.projectId === rename.projectId
            ? {
                  compute: {
                      status: compute.status,
                      mode: compute.mode,
                      image: compute.image,
                      ...(compute.current === undefined ? {} : { current: compute.current }),
                      submitting: compute.submitting,
                      ...(compute.error === undefined ? {} : { error: compute.error }),
                      ...(compute.readError === undefined ? {} : { readError: compute.readError }),
                  },
                  // What a new workspace starts with comes from the same read as
                  // the compute choice, so it is present exactly when that is.
                  setup: {
                      status: compute.status,
                      setupCommands: compute.setupCommands,
                      ...(compute.initialPrompt === undefined
                          ? {}
                          : { initialPrompt: compute.initialPrompt }),
                      initialPromptDraft: compute.initialPromptDraft,
                      submitting: compute.submitting,
                      ...(compute.error === undefined ? {} : { error: compute.error }),
                      ...(compute.readError === undefined ? {} : { readError: compute.readError }),
                  },
              }
            : {};
    return (
        <VerityHarnessProjectSettingsDialog
            draft={rename.draft}
            {...(project?.avatar ? { imageUrl: project.avatar.url } : {})}
            {...archiveBlock}
            {...computeBlock}
            {...(project
                ? {
                      contents: {
                          sessions:
                              project.conversations.length +
                              project.worktrees.reduce(
                                  (total, worktree) => total + worktree.conversations.length,
                                  0,
                              ),
                          worktrees: project.worktrees.length,
                      },
                      location: { displayPath: project.displayPath, path: project.path },
                  }
                : {})}
            // While an archive is pending, the name is the one the intent
            // captured and the store keeps current against the host: what the
            // reader is being asked to destroy has to be the entity that is
            // about to be destroyed, not whatever this dialog was opened on.
            name={archiving?.name ?? rename.currentName}
            onArchiveCancel={() => store.projectArchiveCancel()}
            onArchiveConfirm={() => {
                if (verityHarnessOnline()) void store.projectArchiveSubmit().catch(() => undefined);
            }}
            onArchiveRequest={() => store.projectArchiveOpen(rename.projectId)}
            onClose={() => store.renameCancel()}
            onComputeImageChange={(value) => store.projectComputeImageUpdate(value)}
            onComputeModeChange={(mode) => store.projectComputeModeUpdate(mode)}
            onComputeSubmit={() => {
                if (verityHarnessOnline()) void store.projectComputeSubmit().catch(() => undefined);
            }}
            onDraftChange={(value) => store.renameDraftUpdate(value)}
            onInitialPromptChange={(value) => store.projectInitialPromptUpdate(value)}
            onInitialPromptSubmit={() => {
                if (verityHarnessOnline())
                    void store.projectInitialPromptSubmit().catch(() => undefined);
            }}
            // The commands live in the project's own verity-harness.toml, so the offer is
            // to open that file where the project is, not to edit them here.
            {...(project
                ? { onSetupFileOpen: () => store.fileOpen(project.id, "verity-harness.toml", "file") }
                : {})}
            onSubmit={() => {
                if (verityHarnessOnline()) void store.renameSubmit().catch(() => undefined);
            }}
            submitting={rename.submitting}
            {...(unavailable === undefined ? {} : { submitDisabledReason: unavailable })}
        />
    );
}

/**
 * One file Changes lists: a checkout's Git change, or a file the conversation's
 * edits touched where the work has no checkout, which Git gave no status.
 */
type VerityHarnessPanelChange = Pick<
    OpenGroup["changes"][number],
    "path" | "addedLines" | "deletedLines"
> & { readonly status?: OpenGroup["changes"][number]["status"] };

/**
 * One changed file as a listing entry. Under "All files" the changed ones keep
 * their status marks, so the work in progress stays findable inside the whole
 * tree rather than becoming indistinguishable from everything around it.
 */
function changeEntry(change: VerityHarnessPanelChange): FileTreeBuildEntry {
    return {
        path: change.path,
        ...(change.status === undefined ? {} : { gitStatus: change.status }),
        ...(change.addedLines === undefined ? {} : { addedLines: change.addedLines }),
        ...(change.deletedLines === undefined ? {} : { deletedLines: change.deletedLines }),
    };
}

/** Projects only the directory pages the workspace store has materialized. */
function workspaceFileTreeNodes(
    files: VerityHarnessWorkspaceFiles | undefined,
    directoryPath: string,
    expansion: FileTreeExpansion,
    changesByPath: ReadonlyMap<string, VerityHarnessPanelChange>,
    depth = 0,
): FileTreeNode[] {
    const directory = files?.directories.get(directoryPath);
    if (directory === undefined) return [];
    const entries = [...directory.entries].sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
        return fileNameCompare(left.name, right.name);
    });
    return entries.map((entry) => {
        const change = changesByPath.get(entry.path);
        const facts = {
            ...(change?.status === undefined ? {} : { gitStatus: change.status }),
            ...(change?.addedLines === undefined ? {} : { addedLines: change.addedLines }),
            ...(change?.deletedLines === undefined ? {} : { deletedLines: change.deletedLines }),
        };
        if (entry.kind === "file")
            return {
                id: entry.path,
                kind: "file" as const,
                name: entry.name,
                ...facts,
            };
        const expanded = fileTreeExpanded(expansion, entry.path, depth);
        const child = files?.directories.get(entry.path);
        return {
            id: entry.path,
            kind: "directory" as const,
            name: entry.name,
            expanded,
            ...(expanded
                ? {
                      children: workspaceFileTreeNodes(
                          files,
                          entry.path,
                          expansion,
                          changesByPath,
                          depth + 1,
                      ),
                      hasMore: child?.loading !== true && child?.nextCursor !== undefined,
                      loading: child === undefined || (child.loading && child.entries.length === 0),
                  }
                : {}),
        };
    });
}

const changeTiersEmpty: VerityHarnessChangeTiersSnapshot = { tiers: [] };
const changeTiersNone = (): VerityHarnessChangeTiersSnapshot => changeTiersEmpty;
const changeTiersNoSubscribe = (): (() => void) => () => undefined;

/**
 * The Changes listing with its tiers: the files no tier claims, laid out as the
 * reader chose, then a section for each tier that claimed any, laid out the same
 * way beneath its heading. `sections` names the tier behind each heading, so a
 * fold is reported against the tier rather than mistaken for a directory.
 */
function changeTierNodes(
    entries: readonly FileTreeBuildEntry[],
    tiers: readonly VerityHarnessChangeTier[],
    layout: VerityHarnessFileLayout,
    expansion: FileTreeExpansion,
): { nodes: FileTreeNode[]; sections: ReadonlyMap<string, VerityHarnessChangeTierId> } {
    const arrange = (files: readonly FileTreeBuildEntry[]): FileTreeNode[] =>
        layout === "tree" ? fileTreeBuild(files, expansion) : fileTreeFlatten(files);
    const assignment = verityHarnessChangeTiersAssign(entries, tiers);
    const sections = new Map<string, VerityHarnessChangeTierId>();
    const tierNodes = assignment.tiers.map(({ tier, files }): FileTreeNode => {
        // NUL appears in no path, so a heading can never share an id with a
        // file or directory listed above it.
        const id = `\u0000tier\u0000${tier.id}`;
        sections.set(id, tier.id);
        return {
            id,
            kind: "section",
            name: tier.name.trim() === "" ? "Untitled tier" : tier.name.trim(),
            count: files.length,
            expanded: !tier.collapsed,
            ...(tier.collapsed ? {} : { children: arrange(files) }),
        };
    });
    return { nodes: [...arrange(assignment.primary), ...tierNodes], sections };
}

function VerityHarnessPanelBody(props: {
    activity?: VerityHarnessConversationSnapshot;
    /**
     * What the open chat has published, offered only where the machine keeps
     * artifacts: the machine's artifact stores, the chat the list narrows to,
     * the places it names, and where an artifact opens.
     */
    artifacts?: {
        readonly artifacts: VerityHarnessArtifacts;
        readonly context: VerityHarnessArtifactChatContext | undefined;
        readonly places: VerityHarnessArtifactPlaces;
        readonly onOpen: (artifactId: string) => void;
        /** Shows an HTML artifact opened here as a site of its own. */
        readonly page?: HtmlPreviewRenderer;
    };
    htmlPreview?: HtmlPreviewRenderer;
    mediaWindow?: MediaWindowOpener;
    /** Turns a new tab into a new artifact, where this Verity Harness keeps them. */
    /**
     * The open workspace's local bridges, where the host can bridge to its
     * machine. Its Verity Harness says whether Devices is offered at all.
     */
    devices?: {
        readonly groupId: VerityHarnessGroupId;
        readonly support: VerityHarnessDeviceBridgeSupportStore;
        readonly bridges: VerityHarnessDeviceBridgesStore;
    };
    changes: readonly VerityHarnessPanelChange[];
    changesStatus?: OpenGroup["changesStatus"];
    /**
     * The tiers Changes lists secondary files under. Read here rather than by
     * the workspace surface, so editing a tier's patterns redraws the listing
     * it regroups and nothing around it. Absent while the host has no
     * workspace to remember them in, when every change is listed together.
     */
    changeTiers?: VerityHarnessChangeTiersStore;
    closeShortcut?: KeyboardShortcut;
    expanded: ReadonlySet<string>;
    collapsed: ReadonlySet<string>;
    layout: VerityHarnessFileLayout;
    /** Reference clock for elapsed subagent activity. */
    now: number;
    /** Selects Activity through the owning workspace. */
    onActivityOpen: () => void;
    /** Selects the session Usage tab through the owning workspace. */
    onUsageOpen: () => void;
    /** Stops one background process from the Activity tab. */
    onActivityProcessStop?: (processId: number) => void;
    /** Opens one delegated child session from the Activity tab. */
    onSubagentSelect?: (sessionId: string) => void;
    onFileOpen: (path: string) => void;
    onFilePreprocess: (path: string) => void;
    onFileSelect: (path: string) => void;
    onLayoutChange: (layout: VerityHarnessFileLayout) => void;
    /** Opens every change in this checkout as one stream. */
    onReviewOpen: () => void;
    /** The file the viewer tab is on, read out of the transcript beside it. */
    panelFile?: VerityHarnessFileTabSnapshot;
    /**
     * Draws one open file. It is the workspace's own file body, so the file
     * beside a conversation is the identical surface to the file in a
     * main-content tab — same header, same Rendered / Source, same editor,
     * same Command-S.
     */
    fileBody: (file: VerityHarnessFileTabSnapshot) => ReactNode;
    onPanelFileClose: () => void;
    onScopeChange: (scope: VerityHarnessFileScope) => void;
    onToggle: (path: string, expanded: boolean) => void;
    onDirectoryPrefetch: (path: string) => void;
    onLoadMore: (path: string) => void;
    /** Moves one view out of this panel and into the main content. */
    onViewTransfer: (viewId: string) => void;
    /** Closes one panel view through the same route used by Cmd-W. */
    onViewClose: (viewId: string) => void;
    panel: VerityHarnessPanelSnapshot;
    /** Everything the conversation did to the file the change tab is showing. */
    changeDiff?: ConversationFileDiff;
    previewTool?: ConversationToolCall;
    /** The presented file the Preview tab shows instead of its call, when it names one. */
    previewMedia?: VerityHarnessPreviewMedia;
    /** Reads a presented document for the preview's viewer. */
    toolMediaDocument?: VerityHarnessToolMediaDocumentStore;
    /** Owning Verity Harness availability applied to every retained terminal tab. */
    verityHarnessAvailability?: "reconnecting" | "unavailable";
    verityHarnessAvailabilityReason?: string;
    scope: VerityHarnessFileScope;
    /** What the reader is looking for in the listing, and what the checkout found. */
    search: VerityHarnessFileSearch;
    onSearchQueryChange: (query: string) => void;
    selectedPath?: string;
    store: VerityHarnessPanelStore;
    workspaceFiles?: VerityHarnessWorkspaceFiles;
    workspaceFilesLoading: boolean;
}) {
    const all = props.scope === "all";
    const query = props.search.query;
    // Changes is whole in memory, so its query is answered right here by
    // dropping the rows that do not match. All Files cannot be: the tree holds
    // only the directories somebody opened, so filtering it would quietly
    // present a fraction of the checkout as the whole answer — the daemon ranks
    // that one and its results arrive through the snapshot.
    const entries: FileTreeBuildEntry[] = useMemo(() => {
        const built = props.changes.map(changeEntry);
        return query === "" ? built : built.filter((entry) => filePathMatches(entry.path, query));
    }, [props.changes, query]);
    const expansion: FileTreeExpansion = useMemo(
        () => ({
            opened: props.expanded,
            closed: props.collapsed,
            // All Files starts closed because every disclosure is a real daemon
            // read. Changes is already complete in memory, and what it holds is
            // the answer to "what did this touch" — so it stands open all the
            // way down and the reader sees every changed file without opening
            // a folder to find it.
            defaultDepth: all ? 0 : Number.POSITIVE_INFINITY,
        }),
        [all, props.expanded, props.collapsed],
    );
    const changesByPath = useMemo(
        () => new Map(props.changes.map((change) => [change.path, change])),
        [props.changes],
    );
    const changeTiersStore = props.changeTiers;
    const { tiers } = useSyncExternalStore(
        changeTiersStore?.subscribe ?? changeTiersNoSubscribe,
        changeTiersStore?.get ?? changeTiersNone,
        changeTiersStore?.get ?? changeTiersNone,
    );
    // The changed files split into the reader's tiers: the ones no tier claims
    // first, then one section per tier that claimed anything. A query narrows
    // the entries before they are split, so a section whose files all fail to
    // match leaves with them.
    const changeListing = useMemo(
        () => changeTierNodes(entries, tiers, props.layout, expansion),
        [entries, tiers, props.layout, expansion],
    );
    const searchResults = props.search.results;
    const nodes: FileTreeNode[] = useMemo(
        () =>
            all
                ? // A query replaces the tree with the checkout's ranked answer
                  // rather than filtering it: what matched may live in
                  // directories nobody has opened, which a tree cannot show
                  // without opening them. Until the first answer arrives the
                  // tree stays, so the panel does not blank out per keystroke.
                  query !== "" && searchResults !== undefined
                    ? fileTreeRanked(
                          searchResults.map((result) => {
                              // A match that is also a changed file keeps saying
                              // so: the status is a fact about the file, not
                              // about which listing found it.
                              const change = changesByPath.get(result.path);
                              return change ? changeEntry(change) : { path: result.path };
                          }),
                      )
                    : workspaceFileTreeNodes(props.workspaceFiles, "", expansion, changesByPath)
                : changeListing.nodes,
        [all, changeListing, changesByPath, expansion, props.workspaceFiles, query, searchResults],
    );
    const loading = all ? props.workspaceFilesLoading : props.changesStatus === "loading";
    const changesUnavailable = props.changesStatus === "unavailable";
    const changesStale = !all && props.changesStatus === "stale";
    const addedLines = props.changes.reduce((sum, change) => sum + (change.addedLines ?? 0), 0);
    const deletedLines = props.changes.reduce((sum, change) => sum + (change.deletedLines ?? 0), 0);
    const count = !all && (changesUnavailable || loading) ? undefined : entries.length;
    // Only the tabs this side is holding: one the reader moved into the main
    // content is drawn there, and the panel neither lists it nor renders it.
    const panelTools = toolTabsPlaced(props.panel, "panel");
    const activeToolTab = panelTools.find((tab) => tab.id === props.panel.activeViewId);
    const panelFile = props.panelFile;
    // The artifact a reference opened here, named by the same live title the
    // reference itself reads as.
    const titlesStore = props.artifacts?.artifacts.titles() ?? artifactTitlesStoreNoop;
    const titles = useSyncExternalStore(titlesStore.subscribe, titlesStore.get, titlesStore.get);
    const artifactView = props.panel.artifactView;
    const artifactTabLabel =
        artifactView === undefined
            ? "Artifact"
            : artifactTabLabelOf(titles, titlesStore, artifactView.artifactId);
    const activityTabShown =
        props.panel.activityViewOpen ||
        (props.activity?.activityAvailable === true && !props.panel.activityViewDismissed);
    const activityBackgroundProcesses = props.activity
        ? props.activity.backgroundProcesses.filter((process) =>
              props.activity?.detachedBackgroundProcessIds.has(process.id),
          )
        : [];
    const allFilesUnavailable =
        props.verityHarnessAvailability !== undefined && props.workspaceFiles === undefined
            ? (props.verityHarnessAvailabilityReason ??
              "Verity Harness must reconnect before loading all files.")
            : undefined;
    const baseTabs: TabItem[] = [
        ...(props.panel.filesViewOpen
            ? [{ closable: true, icon: "files" as const, id: "files", label: "Files" }]
            : []),
        ...(props.artifacts
            ? [{ closable: false, icon: "package" as const, id: "artifacts", label: "Artifacts" }]
            : []),
        ...(activityTabShown
            ? [{ closable: true, icon: "agents" as const, id: "activity", label: "Activity" }]
            : []),
        ...(props.panel.usageViewOpen
            ? [{ closable: true, icon: "clock" as const, id: "usage", label: "Usage" }]
            : []),
        ...(props.panel.devicesViewOpen && props.devices
            ? [{ closable: true, icon: "link" as const, id: "devices", label: "Devices" }]
            : []),
        ...(props.panel.fileViewOpen && panelFile
            ? [
                  {
                      ...fileTabItem(panelFile),
                      closable: true,
                      id: VERITY_HARNESS_PANEL_FILE_VIEW_ID,
                      // The viewer holds whatever the transcript last pointed
                      // at, so it is marked as the replaceable tab it is.
                      preview: true,
                  } satisfies TabItem,
              ]
            : []),
        ...(props.panel.artifactView && props.artifacts
            ? [
                  {
                      closable: true,
                      icon: "package" as const,
                      id: "artifact",
                      label: artifactTabLabel,
                      // Like the file viewer, it holds whatever the transcript
                      // last pointed at, so it is the replaceable tab it is.
                      preview: true,
                  } satisfies TabItem,
              ]
            : []),
        ...(props.panel.previewEntryId
            ? [
                  {
                      closable: true,
                      icon:
                          props.previewTool?.presentation?.type === "fileDiff" || props.previewMedia
                              ? ("doc" as const)
                              : props.previewTool?.presentation?.type === "execCommand" ||
                                  props.previewTool?.presentation?.type ===
                                      "backgroundTerminalInteraction"
                                ? ("terminal" as const)
                                : ("zap" as const),
                      id: "preview",
                      label: "Preview",
                      preview: true,
                  },
              ]
            : []),
        ...(props.panel.changeViewPath
            ? [
                  {
                      closable: true,
                      icon: "doc" as const,
                      id: "change",
                      label: props.panel.changeViewPath.slice(
                          props.panel.changeViewPath.lastIndexOf("/") + 1,
                      ),
                      preview: true,
                  } satisfies TabItem,
              ]
            : []),
        ...toolTabItems(panelTools),
    ];
    // The strip holds what can be opened, not the panel's listings.
    const tabs = baseTabs.filter(
        (tab) =>
            tab.id !== "artifacts" &&
            tab.id !== "activity" &&
            tab.id !== "usage" &&
            tab.id !== "devices",
    );
    return (
        <>
            {/* The whole panel accepts a tab dragged out of the main strip,
                rather than a target inside it: the reader is aiming at this
                side of the window, not at a stripe within it. */}
            <TransferZone
                icon="panel-expand"
                id={TRANSFER_ZONE_PANEL}
                label="Open in the side panel"
            >
                <TabbedPane
                    activeId={props.panel.activeViewId}
                    tabSizing="content"
                    closePresentation="overlay"
                    overflowFade
                    size="medium"
                    closeLabel="Close tab"
                    {...(props.closeShortcut ? { closeShortcut: props.closeShortcut } : {})}
                    onClose={props.onViewClose}
                    onSelect={(tabId) => {
                        if (tabId === "files") props.store.filesSelect();
                        else if (tabId === "artifacts") props.store.artifactsSelect();
                        else if (tabId === "activity") props.onActivityOpen();
                        else if (tabId === "usage") props.onUsageOpen();
                        else if (tabId === "devices") props.store.devicesSelect();
                        else if (tabId === "preview" && props.panel.previewEntryId)
                            props.store.previewOpen(props.panel.previewEntryId);
                        else if (tabId === "change" && props.panel.changeViewPath)
                            props.store.changeViewOpen(props.panel.changeViewPath);
                        else if (tabId === VERITY_HARNESS_PANEL_FILE_VIEW_ID)
                            props.store.fileViewOpen();
                        else if (tabId === "artifact" && props.panel.artifactView)
                            props.store.artifactViewOpen(
                                props.panel.artifactView.artifactId,
                                props.panel.artifactView.version,
                            );
                        else props.store.tabSelect(tabId as VerityHarnessPanelTabId);
                    }}
                    onTransfer={(tabId) => props.onViewTransfer(tabId)}
                    tabs={tabs}
                    // The listing opens content rather than being content, and a
                    // tool-call preview is bound to an entry of the conversation
                    // the main content is showing; neither has a form over there.
                    // A file read through a link into another workspace is a
                    // preview beside this conversation, not one of this
                    // checkout's tabs. An open artifact becomes a main-content
                    // tab of its own.
                    transferable={(tab) =>
                        tab.id !== "files" &&
                        tab.id !== "artifacts" &&
                        tab.id !== "activity" &&
                        tab.id !== "usage" &&
                        tab.id !== "devices" &&
                        tab.id !== "preview" &&
                        tab.id !== "change" &&
                        !(tab.id === VERITY_HARNESS_PANEL_FILE_VIEW_ID && panelFile?.linked) &&
                        // Another chat and another checkout's changes are read
                        // beside this conversation, not opened in its place.
                        !panelTools.some((tool) => tool.id === tab.id && tool.kind === "chat")
                    }
                    transferTargets={PANEL_TRANSFER_TARGETS}
                >
                    <VerityHarnessToolBodies
                        activeId={props.panel.activeViewId}
                        store={props.store}
                        tabs={panelTools}
                    />
                    {props.panel.activeViewId === "files" ? (
                        <FileBrowser
                            // Only Changes has a complete total and line delta;
                            // All Files stays visually focused on its lazy tree.
                            {...(all || changesUnavailable || loading
                                ? {}
                                : { addedLines, deletedLines })}
                            count={count}
                            emptyLabel={
                                query !== ""
                                    ? `Nothing matches “${query}”.`
                                    : all
                                      ? // A root that failed to read is not an
                                        // empty folder; it is retried on the
                                        // next change in the checkout.
                                        props.workspaceFiles?.directories.get("")?.error
                                          ? "Files could not be loaded."
                                          : "No files."
                                      : changesUnavailable
                                        ? "Git changes are temporarily unavailable."
                                        : "No changed files."
                            }
                            onSearchQueryChange={props.onSearchQueryChange}
                            searchQuery={query}
                            searching={props.search.searching}
                            layout={props.layout}
                            loading={loading}
                            nodes={nodes}
                            {...(changesStale
                                ? {
                                      note: "Showing the last successful Git scan. Retrying automatically…",
                                  }
                                : {})}
                            {...(props.verityHarnessAvailability !== undefined && all
                                ? {
                                      fileActionsUnavailable:
                                          props.verityHarnessAvailabilityReason ??
                                          "Verity Harness must reconnect before opening files.",
                                  }
                                : {})}
                            onLayoutChange={(layout: VerityHarnessFileLayout) =>
                                props.onLayoutChange(layout)
                            }
                            onReviewOpen={props.onReviewOpen}
                            onDirectoryPrefetch={props.onDirectoryPrefetch}
                            onFilePrefetch={props.onFilePreprocess}
                            onLoadMore={props.onLoadMore}
                            {...(props.verityHarnessAvailability === undefined
                                ? { onOpen: props.onFileOpen }
                                : {})}
                            onScopeChange={(scope: VerityHarnessFileScope) =>
                                props.onScopeChange(scope)
                            }
                            {...(allFilesUnavailable === undefined
                                ? {}
                                : {
                                      scopeUnavailable: {
                                          all: allFilesUnavailable,
                                      },
                                  })}
                            onSelect={(path: string) => props.onFileSelect(path)}
                            onToggle={(id, expanded) => {
                                // A tier's heading folds the tier, which is
                                // remembered with the tier rather than with the
                                // directories of this checkout.
                                const tierId = all ? undefined : changeListing.sections.get(id);
                                if (tierId !== undefined && changeTiersStore !== undefined)
                                    changeTiersStore.tierCollapsedUpdate(tierId, !expanded);
                                else props.onToggle(id, expanded);
                            }}
                            scope={props.scope}
                            selectedId={props.selectedPath}
                        />
                    ) : props.panel.activeViewId === "activity" ? (
                        props.activity ? (
                            <VerityHarnessActivityPanel
                                backgroundProcesses={activityBackgroundProcesses}
                                goal={props.activity.goal}
                                now={props.now}
                                onBackgroundProcessStop={props.onActivityProcessStop}
                                onSubagentSelect={props.onSubagentSelect}
                                placement="panel"
                                subagents={props.activity.subagents}
                                tasks={props.activity.tasks}
                            />
                        ) : (
                            <EmptyState
                                description="Open a session to see its goal, tasks, subagents, and background terminals."
                                icon="agents"
                                size="panel"
                                title="No session activity"
                            />
                        )
                    ) : props.panel.activeViewId === "usage" ? (
                        props.activity ? (
                            <VerityHarnessUsagePanel
                                error={props.activity.usageError}
                                loading={props.activity.usageLoading}
                                placement="panel"
                                usage={props.activity.usage}
                            />
                        ) : (
                            <EmptyState
                                description="Open a session to see its token, cost, context, and quota usage."
                                icon="clock"
                                size="panel"
                                title="No session usage"
                            />
                        )
                    ) : props.panel.activeViewId === "preview" ? (
                        props.previewMedia && props.toolMediaDocument ? (
                            <VerityHarnessToolMediaPreview
                                documents={props.toolMediaDocument}
                                media={props.previewMedia}
                                onClose={() => props.store.previewClose()}
                            />
                        ) : props.previewTool ? (
                            <ToolCallPreview tool={props.previewTool} />
                        ) : (
                            <EmptyState
                                description="The selected call is no longer in this conversation view."
                                icon="zap"
                                size="panel"
                                title="Preview unavailable"
                            />
                        )
                    ) : props.panel.activeViewId === "change" ? (
                        props.changeDiff ? (
                            <FileChangeDiff file={props.changeDiff} />
                        ) : (
                            <EmptyState
                                description="This conversation no longer shows that file's edits."
                                icon="doc"
                                size="panel"
                                title="No changes"
                            />
                        )
                    ) : props.panel.activeViewId === VERITY_HARNESS_PANEL_FILE_VIEW_ID ? (
                        panelFile ? (
                            props.fileBody(panelFile)
                        ) : (
                            <EmptyState
                                description="The file this conversation pointed at is no longer open."
                                icon="doc"
                                size="panel"
                                title="No file open"
                            />
                        )
                    ) : activeToolTab ? null : ( // Already drawn above, for every kind of tool.
                        <EmptyState
                            description="Select Files, Activity, Usage, a preview, or a live tool tab."
                            icon="files"
                            size="panel"
                            title="Nothing selected"
                        />
                    )}
                </TabbedPane>
            </TransferZone>
        </>
    );
}

/**
 * Whether a file is one the shell's separate window has a viewer for. Pictures
 * and recordings are; a document, a listing, or an archive is not, and offering
 * to open one in a window that could only say so again would be a control that
 * does nothing.
 */
function mediaWindowShowable(kind: FilePreviewKind): boolean {
    return kind === "image" || kind === "video";
}

/**
 * One terminal tab. It reads the terminal's own store, which is the only thing in
 * this surface that changes on every frame of output, and hands it to the shared
 * `TerminalPanel` with no height of its own so it fills the panel column. The tab
 * names it and closes it, so the panel draws no chrome of its own above the grid.
 */
/**
 * The bodies of the live tool tabs on one side of the workspace, written once
 * and rendered by whichever side is currently holding them: moving a tab across
 * the window changes which strip draws it and nothing about what it is.
 *
 * Browser pages are all mounted together and only one is shown, because a page that
 * stopped being looked at is still loaded and unmounting it would throw the
 * session away; a terminal is drawn only while it is on screen, and its process
 * outlives its view because the store, not this component, is what holds it.
 *
 * Moving a terminal across the window therefore costs it nothing: the view is
 * rebuilt on the other side and attaches to the same running shell. A page
 * cannot be given that promise. An iframe reloads whenever it is moved to a
 * different parent — that is the browser's rule, not this component's, and no
 * arrangement of React can move a node without moving it. So a page that
 * changes sides loads again, from the address the store kept for it, which is
 * why the address lives in the store and not in the frame.
 */
/** Another conversation read in a panel tab: its transcript, without a composer. */
function VerityHarnessPanelChatSurface(props: {
    readonly store: VerityHarnessPanelStore;
    readonly tabId: VerityHarnessPanelTabId;
}) {
    const chat = props.store.chat(props.tabId) ?? verityHarnessPanelChatNone;
    const snapshot = useSyncExternalStore(chat.subscribe, chat.get, chat.get);
    if (snapshot.type === "error")
        return (
            <EmptyState
                description={snapshot.message}
                icon="alert"
                size="panel"
                title="This chat could not be opened"
            />
        );
    const chatSnapshot = snapshot.type === "ready" ? snapshot.chat : undefined;
    return (
        <ConversationView
            {...(chatSnapshot ? { conversationId: chatSnapshot.sessionId } : {})}
            entries={chatSnapshot?.entries ?? []}
            {...(chatSnapshot ? { expandedTurnIds: chatSnapshot.expandedTurnIds } : {})}
            loading={chatSnapshot === undefined}
            onComposerSend={() => undefined}
            onComposerValueChange={() => undefined}
            onTraceToggle={chat.turnTraceToggle}
            running={chatSnapshot?.runStatus === "running"}
        />
    );
}

/** What a chat tab reads when its store is already gone: nothing, loading. */
const verityHarnessPanelChatNone: VerityHarnessPanelChatStore = {
    get: () => ({ type: "loading" }),
    subscribe: () => () => undefined,
    turnTraceToggle: () => undefined,
};

function VerityHarnessToolBodies(props: {
    tabs: readonly VerityHarnessPanelTabSnapshot[];
    activeId: string | undefined;
    store: VerityHarnessPanelStore;
}) {
    // ponytail: v1 keeps only chat tabs; browser, terminal and artifact tabs are left out.
    const active = props.tabs.find((tab) => tab.id === props.activeId);
    return active?.kind === "chat" ? (
        <VerityHarnessPanelChatSurface key={active.id} store={props.store} tabId={active.id} />
    ) : null;
}
