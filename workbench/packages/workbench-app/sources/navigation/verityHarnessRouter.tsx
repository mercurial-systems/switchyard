import {
    createRootRouteWithContext,
    createRoute,
    createRouter,
    Outlet,
    redirect,
    useNavigate,
    useParams,
    useRouteContext,
    useRouter,
} from "@tanstack/react-router";
import { verityHarnessHistoryCreate, type VerityHarnessRouterHistory } from "./verityHarnessHistory";
import { verityHarnessRoutePathParse } from "./verityHarnessRoute";
import { useSyncExternalStore } from "react";
import type {
    AppearanceStore,
    CommandPaletteStore,
    ExperimentsStore,
    ProjectsVisibilityStore,
    VerityHarnessGroupId,
    StatusBarStore,
    VerityHarnessFileTabKind,
    VerityHarnessNavigationOrderStore,
    VerityHarnessSidebarCollapseStore,
    VerityHarnessSidebarSearchStore,
    VerityHarnessSidebarVisibilityStore,
    VerityHarnessAttentionStore,
    VerityHarnessSessionId,
    VerityHarnessSessionLocation,
    VerityHarnessSettingsStore,
    TitleShimmerStore,
    VerityHarnessWindowStore,
    VerityHarnessWorkspaceStore,
} from "workbench-state";
import { SplashScreen, type HtmlPreviewRenderer, type MediaWindowOpener } from "workbench-ui";
import { AppVerityHarnessView, type AppVerityHarnessDirectoryStore } from "../AppVerityHarnessView";
import {
    AppVerityHarnessSettingsView,
    VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY,
    verityHarnessSettingsCategoryExists,
} from "../views/AppVerityHarnessSettingsView";

/**
 * Everything the local route tree needs that the URL does not address: the
 * directory of Verity Harnesss this window can work in — each carrying its own connection,
 * workspace, host, clock, and model catalog — the window's own preferences, and
 * the appearance selection. It is the local counterpart of `AppRouterContext`
 * and is supplied to `RouterProvider` once the directory exists, so the router
 * can be constructed before any Verity Harness connects.
 */
export interface VerityHarnessRouterContext {
    /** Renders one HTML workspace file as a page, in a host that has an engine. */
    readonly htmlPreview?: HtmlPreviewRenderer;
    /** The host's isolated guest for an HTML artifact served as a site. */
    readonly artifactPage?: HtmlPreviewRenderer;
    /**
     * Shows one workspace picture or recording in a window outside this one.
     * Present only in a shell that has separate windows to open, which is
     * packaged Electron.
     */
    readonly mediaWindow?: MediaWindowOpener;
    /**
     * Opens one web address in the machine's own browser rather than in an
     * embedded tab. Present only in a shell that can ask its host to, which is
     * packaged Electron; a browser tab opens links its own way.
     */
    readonly externalLinkOpen?: (url: string) => void;
    readonly verityHarnesss: AppVerityHarnessDirectoryStore;
    readonly appearance: AppearanceStore;
    /** The window's own local preferences: default model, effort, and permissions. */
    readonly settings: VerityHarnessSettingsStore;
    /**
     * Where this window remembers the order the reader arranged the sidebar's
     * pinned rows in. Absent in a host that keeps no such record, which leaves
     * the rows in the order the window offers them.
     */
    readonly navigationOrder?: VerityHarnessNavigationOrderStore;
    /**
     * Where this window remembers which sidebar rows the reader folded shut.
     * Absent in a host that keeps no such record, which leaves every row open.
     */
    readonly sidebarCollapse?: VerityHarnessSidebarCollapseStore;
    /**
     * What the sidebar's search field holds. Absent in a host that keeps none,
     * which leaves the sidebar without a search field.
     */
    readonly sidebarSearch?: VerityHarnessSidebarSearchStore;
    /**
     * Which bots the reader muted or hid, and when each connection chimes:
     * each connection's own user settings for the reader, in one window store
     * shared by every connection. Absent in a host that keeps no such record,
     * which offers none of those controls.
     */
    readonly attention?: VerityHarnessAttentionStore;
    /** Whether this window's left side is folded away; shared by every connection. */
    readonly sidebarVisibility?: VerityHarnessSidebarVisibilityStore;
    /**
     * Whether this window offers the features that are not finished yet. Absent
     * in a host that remembers no such choice, which withholds them.
     */
    readonly experiments?: ExperimentsStore;
    /**
     * Whether the sidebar leaves the Projects sections out, for every
     * connection. Absent in a host that remembers no such choice, which shows them.
     */
    readonly projectsVisibility?: ProjectsVisibilityStore;
    /** Which optional controls the sidebar's status bar shows. */
    readonly statusBar?: StatusBarStore;
    /** Window-local preference for animated activity titles. */
    readonly titleShimmer?: TitleShimmerStore;
    /**
     * What the window's command palette is showing and asking. Absent in a host
     * that offers no palette, which leaves Command-K unbound.
     */
    readonly commandPalette?: CommandPaletteStore;
    /**
     * Which shell hosts this router. The Electron window has no native title bar,
     * so the workspace draws the traffic-light inset and drag lanes itself; the
     * browser development mode renders ordinary web chrome.
     */
    readonly platform?: "desktop" | "web";
    /**
     * The window's own chrome state. Full screen takes the native controls away,
     * so the inset the workspace reserves for them has to follow the window
     * rather than the platform.
     */
    readonly windowState?: VerityHarnessWindowStore;
    /** Who the host says is signed in; named in the sidebar footer. */
    readonly viewerName?: string;
}

const rootRoute = createRootRouteWithContext<VerityHarnessRouterContext>()({
    component: VerityHarnessRoot,
});

function VerityHarnessRoot() {
    const context = useRouteContext({ strict: false }) as VerityHarnessRouterContext;
    if (!context.verityHarnesss) return null;
    return <VerityHarnessRootContent context={context} />;
}

function VerityHarnessRootContent({ context }: { readonly context: VerityHarnessRouterContext }) {
    const directory = useSyncExternalStore(
        context.verityHarnesss.subscribe,
        context.verityHarnesss.get,
        context.verityHarnesss.get,
    );
    const entry = directory.verityHarnesss[0];
    // Sessions survive reconnects. Only the first connection gets a splash;
    // an already materialized workspace must keep its mounted UI and drafts.
    return entry?.session ? (
        <Outlet />
    ) : (
        <SplashScreen note={entry?.message ?? `Connecting to ${entry?.label ?? "the Harness"}…`} />
    );
}

/**
 * The Verity Harness a bare address lands on: the first one in the window, which is the
 * machine this window runs on. The default is read rather than written down so
 * this file never names one Verity Harness as special.
 */
function verityHarnessDefaultId(context: VerityHarnessRouterContext | undefined): string {
    return context?.verityHarnesss?.get().verityHarnesss[0]?.id ?? "local";
}

/**
 * Redirects to one machine's list. The router helper's generic path type does not
 * retain this locally assembled tree, so `verityHarnessRouterCreate` checks the path here.
 */
function verityHarnessListRedirect(verityHarnessId: string): never {
    throw redirect({ params: { verityHarnessId }, replace: true, to: "/chats/$verityHarnessId" });
}

/** The addressed Verity Harness's workspace store, absent while that Verity Harness is not connected. */
function verityHarnessWorkspace(
    context: VerityHarnessRouterContext,
    verityHarnessId: string,
): VerityHarnessWorkspaceStore | undefined {
    context.verityHarnesss.verityHarnessActivate(verityHarnessId);
    return context.verityHarnesss
        .get()
        .verityHarnesss.find((verityHarness) => verityHarness.id === verityHarnessId)?.session?.workspace;
}

const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    beforeLoad: ({ context }) => verityHarnessListRedirect(verityHarnessDefaultId(context)),
});

const chatsRootRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/chats",
    beforeLoad: ({ context }) => verityHarnessListRedirect(verityHarnessDefaultId(context)),
});

/**
 * The workspace layout is pathless so the shell, session list, and open
 * transcript keep one instance while the addressed machine and conversation
 * change underneath them.
 */
const workspaceRoute = createRoute({
    component: VerityHarnessWorkspaceLayout,
    getParentRoute: () => rootRoute,
    id: "_workspace",
});

/**
 * Addressing one Verity Harness without a conversation releases whichever one was open in
 * it. Materialization is a store concern applied on navigation; the URL alone
 * says which Verity Harness and which conversation that is.
 */
const chatsIndexRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    loader: ({ context, params }) => {
        verityHarnessWorkspace(context, params.verityHarnessId)?.conversationClose();
    },
    path: "/chats/$verityHarnessId",
});

/**
 * Addressing a project or worktree without one of its sessions: the group's tabs
 * are on screen but no session is open, so any previous one is released.
 */
const groupRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    loader: ({ context, params }) => {
        verityHarnessWorkspace(context, params.verityHarnessId)?.groupOpen(
            params.groupId as VerityHarnessGroupId,
        );
    },
    path: "/chats/$verityHarnessId/$groupId",
});

/** Addressing one session materializes it, releasing the previous one. */
const chatRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    loader: ({ context, params }) => {
        const groupId = params.groupId as VerityHarnessGroupId;
        verityHarnessWorkspace(context, params.verityHarnessId)?.conversationOpen(
            params.chatId as VerityHarnessSessionId,
            groupId,
        );
    },
    path: "/chats/$verityHarnessId/$groupId/$chatId",
});

/** A file presentation carried explicitly by its durable address. */
function verityHarnessFileTabKindParse(value: string): VerityHarnessFileTabKind | undefined {
    return value === "file" || value === "diff" || value === "media" || value === "document"
        ? value
        : undefined;
}

/** A file opened over an empty workspace, with no session behind it. */
const groupFileRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    loader: ({ context, params }) => {
        const groupId = params.groupId as VerityHarnessGroupId;
        const workspace = verityHarnessWorkspace(context, params.verityHarnessId);
        const fileKind = verityHarnessFileTabKindParse(params.fileKind);
        if (!fileKind)
            throw redirect({
                params: { groupId, verityHarnessId: params.verityHarnessId },
                replace: true,
                to: "/chats/$verityHarnessId/$groupId",
            });
        workspace?.groupOpen(groupId);
        workspace?.filePreview(groupId, params.filePath, fileKind);
    },
    path: "/chats/$verityHarnessId/$groupId/file/$fileKind/$filePath",
});

/** A file opened over one addressed session in its workspace. */
const chatFileRoute = createRoute({
    getParentRoute: () => workspaceRoute,
    loader: ({ context, params }) => {
        const groupId = params.groupId as VerityHarnessGroupId;
        const workspace = verityHarnessWorkspace(context, params.verityHarnessId);
        const fileKind = verityHarnessFileTabKindParse(params.fileKind);
        if (!fileKind)
            throw redirect({
                params: {
                    chatId: params.chatId,
                    groupId,
                    verityHarnessId: params.verityHarnessId,
                },
                replace: true,
                to: "/chats/$verityHarnessId/$groupId/$chatId",
            });
        workspace?.conversationOpen(params.chatId as VerityHarnessSessionId, groupId);
        workspace?.filePreview(groupId, params.filePath, fileKind);
    },
    path: "/chats/$verityHarnessId/$groupId/$chatId/file/$fileKind/$filePath",
});

/**
 * One machine's inbox of agent questions. The Verity Harness is in the address because the
 * queue is that machine's — its agents are the ones waiting — so the window's
 * back and forward move between machines' inboxes rather than between two views
 * of one ambiguous list.
 */
const inboxRoute = createRoute({
    component: VerityHarnessInboxRoute,
    getParentRoute: () => rootRoute,
    path: "/inbox/$verityHarnessId",
});

const settingsIndexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    beforeLoad: () => {
        throw redirect({
            params: { section: VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY },
            replace: true,
            to: "/settings/$section",
        });
    },
});

/**
 * One settings category, addressed the same way a conversation is: the URL names
 * which category is open, so the window's back/forward and its permanent category
 * column agree without a second selection living in a store.
 */
const settingsSectionRoute = createRoute({
    component: VerityHarnessSettingsRoute,
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    beforeLoad: ({ params }) => {
        if (!verityHarnessSettingsCategoryExists(params.section))
            throw redirect({
                params: { section: VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY },
                replace: true,
                to: "/settings/$section",
            });
    },
});

const routeTree = rootRoute.addChildren([
    indexRoute,
    chatsRootRoute,
    workspaceRoute.addChildren([
        chatsIndexRoute,
        groupRoute,
        chatRoute,
        groupFileRoute,
        chatFileRoute,
    ]),
    inboxRoute,
    settingsIndexRoute,
    settingsSectionRoute,
]);

/**
 * The inbox address renders the same window a conversation does: the shell and
 * its sidebar stay, and only the content area changes, so working through
 * questions is not leaving the workspace.
 */
function VerityHarnessInboxRoute() {
    return <VerityHarnessWorkspaceLayout inbox />;
}

function VerityHarnessWorkspaceLayout(
    props: {
        inbox?: boolean;
    } = {},
) {
    // Read loosely because this component renders under several routes, which
    // makes every context member optional; the provider supplies all of them
    // together, so it is read back as the whole context it was given.
    const context = useRouteContext({ strict: false }) as unknown as VerityHarnessRouterContext;
    const navigate = useNavigate();
    const router = useRouter();
    // `strict: false` because a Verity Harness's list carries only `verityHarnessId`, and a group
    // carries no `chatId`.
    const params = useParams({ strict: false });
    // The router is constructed before RouterProvider supplies the real context,
    // so the very first render of a deep-linked URL can arrive with an empty
    // context; the provider's context lands on the next synchronous pass.
    if (!context.verityHarnesss) return null;
    return (
        <AppVerityHarnessView
            appearance={context.appearance}
            htmlPreview={context.htmlPreview}
            {...(context.artifactPage ? { artifactPage: context.artifactPage } : {})}
            mediaWindow={context.mediaWindow}
            {...(context.externalLinkOpen ? { onExternalLinkOpen: context.externalLinkOpen } : {})}
            chatId={params.chatId}
            groupId={params.groupId}
            {...(context.experiments ? { experiments: context.experiments } : {})}
            {...(context.projectsVisibility
                ? { projectsVisibility: context.projectsVisibility }
                : {})}
            {...(context.statusBar ? { statusBar: context.statusBar } : {})}
            {...(context.titleShimmer ? { titleShimmer: context.titleShimmer } : {})}
            {...(context.commandPalette ? { commandPalette: context.commandPalette } : {})}
            {...(context.navigationOrder ? { navigationOrder: context.navigationOrder } : {})}
            {...(context.sidebarCollapse ? { sidebarCollapse: context.sidebarCollapse } : {})}
            {...(context.sidebarSearch ? { sidebarSearch: context.sidebarSearch } : {})}
            {...(context.attention ? { attention: context.attention } : {})}
            {...(context.sidebarVisibility ? { sidebarVisibility: context.sidebarVisibility } : {})}
            settings={context.settings}
            {...(context.viewerName ? { viewerName: context.viewerName } : {})}
            inboxOpen={props.inbox}
            onInboxOpen={() =>
                void navigate({
                    params: { verityHarnessId: params.verityHarnessId ?? verityHarnessDefaultId(context) },
                    to: "/inbox/$verityHarnessId",
                })
            }
            platform={context.platform}
            verityHarnessId={params.verityHarnessId ?? verityHarnessDefaultId(context)}
            verityHarnesss={context.verityHarnesss}
            windowState={context.windowState}
            onChatSelect={(verityHarnessId, groupId, chatId, replace) =>
                void navigate(
                    groupId === undefined
                        ? { params: { verityHarnessId }, replace, to: "/chats/$verityHarnessId" }
                        : chatId
                          ? {
                                params: { chatId, groupId, verityHarnessId },
                                replace,
                                to: "/chats/$verityHarnessId/$groupId/$chatId",
                            }
                          : {
                                params: { groupId, verityHarnessId },
                                replace,
                                to: "/chats/$verityHarnessId/$groupId",
                            },
                )
            }
            onChatClose={(verityHarnessId, groupId, chatId, fallbackChatId) => {
                const changed = router.history.sessionForget(
                    verityHarnessId,
                    groupId,
                    chatId,
                    fallbackChatId,
                );
                if (changed && router.history.subscribers.size === 0)
                    void router.load({ action: { type: "REPLACE" } });
                return changed;
            }}
            onFileClose={(verityHarnessId, groupId, path) => {
                // The route helper owns history repair; the surface owns the
                // tab bytes and closes those immediately after this callback.
                verityHarnessRouterFileForget(router, verityHarnessId, groupId, path);
            }}
            onFileSelect={(verityHarnessId, groupId, chatId, path, fileKind, replace) => {
                if (chatId) {
                    void navigate({
                        params: { chatId, fileKind, filePath: path, groupId, verityHarnessId },
                        replace,
                        to: "/chats/$verityHarnessId/$groupId/$chatId/file/$fileKind/$filePath",
                    });
                    return;
                }
                void navigate({
                    params: { fileKind, filePath: path, groupId, verityHarnessId },
                    replace,
                    to: "/chats/$verityHarnessId/$groupId/file/$fileKind/$filePath",
                });
            }}
            onSettingsOpen={() =>
                void navigate({
                    params: { section: VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY },
                    to: "/settings/$section",
                })
            }
            // Settings has one destination per category, and the palette offers
            // them by name. The address stays this file's business: the view is
            // handed the one destination it asked for and never the router.
            onSettingsSectionOpen={(section) =>
                void navigate({
                    params: {
                        section: verityHarnessSettingsCategoryExists(section)
                            ? section
                            : VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY,
                    },
                    to: "/settings/$section",
                })
            }
        />
    );
}

/**
 * Local route glue. Leaving settings addresses the conversation list rather than
 * popping history, so the way out is the same wherever the window was opened
 * from — including a cold start straight onto a settings URL.
 */
function VerityHarnessSettingsRoute() {
    const context = useRouteContext({ strict: false }) as unknown as VerityHarnessRouterContext;
    const navigate = useNavigate();
    const params = useParams({ strict: false });
    return (
        <AppVerityHarnessSettingsView
            appearance={context.appearance}
            {...(context.experiments ? { experiments: context.experiments } : {})}
            {...(context.projectsVisibility
                ? { projectsVisibility: context.projectsVisibility }
                : {})}
            {...(context.statusBar ? { statusBar: context.statusBar } : {})}
            {...(context.attention ? { attention: context.attention } : {})}
            onCategorySelect={(section) =>
                void navigate({ params: { section }, to: "/settings/$section" })
            }
            onClose={() => void navigate({ to: "/chats" })}
            verityHarnesss={context.verityHarnesss}
            platform={context.platform}
            section={params.section ?? VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY}
            settings={context.settings}
            {...(context.titleShimmer ? { titleShimmer: context.titleShimmer } : {})}
            {...(context.sidebarVisibility ? { sidebarVisibility: context.sidebarVisibility } : {})}
            windowState={context.windowState}
        />
    );
}

/**
 * Creates the router that owns the local window's location lifetime. Local
 * sessions are grouped by the daemon's projects, so their address is the group —
 * the project, or the worktree inside it, by the durable id the daemon assigned
 * it, which keeps a filesystem layout out of the URL and survives a rename — and
 * then the session inside it. The machine comes first, because the same project
 * name may exist on several of them: `/chats/$verityHarnessId/$groupId/$chatId`. It stays
 * one stable address, so the UI never keeps a second competing selection in a
 * store.
 */
export function verityHarnessRouterCreate(history: VerityHarnessRouterHistory = defaultHistory()) {
    return createRouter({
        context: undefined as unknown as VerityHarnessRouterContext,
        defaultPreload: false,
        history,
        routeTree,
        // The application owns scrolling inside its own scrollports; letting the
        // router restore or reset window scroll would fight them. `false`, not a
        // function answering false: any function turns on the router's tracking
        // of every element that scrolls anywhere in the document, which only that
        // router's own navigation clears. Each connection has its own router, so
        // one not on screen kept every scrolled transcript alive after it closed.
        // What `false` leaves is a reset of the window, which never scrolls.
        scrollRestoration: false,
        scrollToTopSelectors: [],
    });
}

/**
 * Addresses one local session: the single place that turns a session's location
 * into a local URL. The desktop shell never hand-builds one.
 */
export function verityHarnessRouterConversationOpen(
    router: VerityHarnessRouter,
    verityHarnessId: string,
    location: VerityHarnessSessionLocation,
): void {
    void router.navigate({
        params: { chatId: location.sessionId, groupId: location.groupId, verityHarnessId },
        to: "/chats/$verityHarnessId/$groupId/$chatId",
    });
}

/** Uses the router's explicit route identity, never a pathname convention. */
export function verityHarnessRouterWorkspaceVisible(router: VerityHarnessRouter): boolean {
    return router.state.matches.some((match) => match.routeId === workspaceRoute.id);
}

/**
 * Addresses a group that holds no conversation yet, such as a worktree the
 * reader has just added. The conversation started in it re-addresses the same
 * group through `verityHarnessRouterConversationOpen` once it exists.
 */
export function verityHarnessRouterGroupOpen(
    router: VerityHarnessRouter,
    verityHarnessId: string,
    groupId: string,
): void {
    void router.navigate({
        params: { groupId, verityHarnessId },
        to: "/chats/$verityHarnessId/$groupId",
    });
}

/**
 * Removes a closed file tab from this window's navigation stack. A current file
 * lands on the nearest surviving destination; a file that was the window's only
 * destination uncovers its addressed session or workspace.
 */
export function verityHarnessRouterFileForget(
    router: VerityHarnessRouter,
    verityHarnessId: string,
    groupId: string,
    path: string,
): void {
    const changed = router.history.fileForget(verityHarnessId, groupId, path);
    if (changed && router.history.subscribers.size === 0)
        void router.load({ action: { type: "REPLACE" } });
}

/**
 * Takes bot subtasks the host stopped listing out of this window's navigation.
 * Each removed conversation's remembered addresses go, so Back never reopens a
 * task that was archived. A reader who stood in one is then put on `open`, the
 * nearest conversation above it that is still listed, in place of where they
 * were rather than as a new step.
 */
export function verityHarnessRouterSubtasksForget(
    router: VerityHarnessRouter,
    verityHarnessId: string,
    removed: readonly VerityHarnessSessionLocation[],
    open: VerityHarnessSessionLocation | undefined,
): void {
    // Read before the stack is repaired: the repair itself moves a reader off
    // a removed conversation, and only one who stood there is moved on again.
    const shown = verityHarnessRoutePathParse(router.history.location.pathname);
    const stoodInRemoved =
        (shown?.kind === "chat" || shown?.kind === "file") &&
        shown.verityHarnessId === verityHarnessId &&
        removed.some((location) => location.sessionId === shown.chatId);
    let changed = false;
    for (const location of removed)
        changed =
            router.history.sessionForget(verityHarnessId, location.groupId, location.sessionId) ||
            changed;
    if (open !== undefined && stoodInRemoved) {
        void router.navigate({
            params: { chatId: open.sessionId, groupId: open.groupId, verityHarnessId },
            replace: true,
            to: "/chats/$verityHarnessId/$groupId/$chatId",
        });
        return;
    }
    if (changed && router.history.subscribers.size === 0)
        void router.load({ action: { type: "REPLACE" } });
}

/**
 * Takes a group that stopped existing out of this window's navigation — archived
 * here, or from another window or machine.
 *
 * Every remembered address naming it goes, not just the one on screen: one
 * archive kills the workspace and each conversation opened inside it. The stack
 * is an array rather than the browser's, so they are removed outright.
 *
 * It moves nobody who was not standing on what went. A Verity Harness reports the removal
 * whether or not this window shows it, so a reader on another project, the Verity Harness's
 * list, or settings keeps their place while dead addresses drop from behind.
 */
export function verityHarnessRouterGroupForget(
    router: VerityHarnessRouter,
    verityHarnessId: string,
    groupId: string,
): void {
    const changed = router.history.groupForget(verityHarnessId, groupId);
    // A rendered window is subscribed to its own history and reloads from the
    // notification above. One that is not — a window still starting up — has to
    // be told, the same way the router tells itself when it commits a location
    // with nothing listening.
    if (changed && router.history.subscribers.size === 0)
        void router.load({ action: { type: "REPLACE" } });
}

/**
 * Creates deterministic local-router history for application and navigation
 * tests. The starting point is given as a URL because that is what those tests
 * are about — which place a URL addresses — and it is parsed here exactly as one
 * arriving from the document would be.
 */
export function verityHarnessMemoryHistoryCreate(
    initialUrl = "/chats/local",
): VerityHarnessRouterHistory {
    const route = verityHarnessRoutePathParse(initialUrl);
    return verityHarnessHistoryCreate({ initialEntries: route ? [route] : [] });
}

/**
 * The stack every window navigates. It is this application's own array rather
 * than the browser's, so an address that stops existing can be removed from it;
 * the document URL only mirrors where the reader is. A window given somewhere to
 * keep it reopens where it was left.
 */
function defaultHistory(): VerityHarnessRouterHistory {
    return verityHarnessHistoryCreate();
}

export type VerityHarnessRouter = ReturnType<typeof verityHarnessRouterCreate>;

/**
 * Registers this window's route tree as the one every router helper is typed
 * against. There is exactly one router in this application, so `navigate`,
 * `redirect`, and `useParams` can name its addresses directly and a path or
 * parameter that does not exist stops being a compile error waiting to happen.
 */
declare module "@tanstack/react-router" {
    interface Register {
        router: VerityHarnessRouter;
    }
}
