import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import {
    verityHarnessHistoryCreate,
    verityHarnessRouterConversationOpen,
    verityHarnessRouterCreate,
    verityHarnessRouterGroupForget,
    verityHarnessRouterGroupOpen,
    verityHarnessRouterSubtasksForget,
} from "workbench-app";
import {
    VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
    appearanceStoreCreate,
    commandPaletteStoreCreate,
    experimentsStoreCreate,
    projectsVisibilityStoreCreate,
    statusBarStoreCreate,
    titleShimmerStoreCreate,
    verityHarnessAttentionStoreOwnedCreate,
    verityHarnessNavigationOrderStoreCreate,
    verityHarnessSettingsStoreOwnedCreate,
    verityHarnessSidebarCollapseStoreCreate,
    verityHarnessSidebarSearchStoreCreate,
    verityHarnessSidebarVisibilityStoreCreate,
    type VerityHarnessCloudHost,
    type VerityHarnessSessionId,
} from "workbench-state";
import { Button, CodeHighlightWorkers, ThemeScope } from "workbench-ui";
import { embedBridgeCreate, embedConfigRead } from "../embed/embedBridge";
import { embedLinkParse, type EmbedLink } from "../embed/deepLink";
import { verityHarnessHost } from "../embed/host";
import "../embed/embed.css";
import "../embed/switchyard-skin.css";
import { completionChimePlay, completionChimeWanted } from "./completionChime";
import { desktopConnectionUiCreate } from "./desktopConnectionUi";
import { desktopAttentionPersistence } from "./desktopAttention";
import { desktopExperimentsPersistence } from "./desktopExperiments";
import { desktopHistoryPersistence } from "./desktopHistory";
import { desktopModelPreferencesCreate } from "./desktopModelPreferences";
import { desktopNavigationOrderPersistence } from "./desktopNavigationOrder";
import { desktopPreferencesCreate } from "./desktopPreferences";
import { desktopProjectsVisibilityPersistence } from "./desktopProjectsVisibility";
import { desktopSidebarCollapsePersistence } from "./desktopSidebarCollapse";
import { desktopStatusBarPersistence } from "./desktopStatusBar";
import { desktopRuntimeStoreCreate } from "./runtimeStore";
import {
    LOCAL_VERITY_HARNESS_ID,
    verityHarnessDirectoryStoreCreate,
    type VerityHarnessDirectorySnapshot,
} from "./verityHarnessDirectoryStore";
import { windowStateStoreCreate } from "./windowStateStore";

/**
 * The Harness renderer, hosted by Switchyard. One engine (the page's own origin), one
 * connection, no window chrome: the Switchyard owns the window, the engine process and its token.
 */
const host = verityHarnessHost();
const bridge = embedBridgeCreate();
const config = embedConfigRead(VERITY_HARNESS_DEFAULT_THINKING_LEVEL);
const preferences = desktopPreferencesCreate(bridge, config);

// ponytail: the Switchyard is dark only, so the appearance is pinned rather than offered.
const appearance = appearanceStoreCreate({
    mode: "dark",
    scrollbarVisibility: preferences.initialScrollbarVisibility,
});
appearance.subscribe(() => {
    const snapshot = appearance.get();
    preferences.appearanceChanged("dark", snapshot.scrollbarVisibility);
});
const { store: settings, modelPreferencesChanged } = verityHarnessSettingsStoreOwnedCreate(
    preferences.initialSettings,
);
settings.subscribe(() => preferences.settingsChanged(settings.get()));
const modelPreferences = desktopModelPreferencesCreate(
    LOCAL_VERITY_HARNESS_ID,
    preferences.preferencePersistence,
);
const { store: attention, connectionFollow: attentionFollow } =
    verityHarnessAttentionStoreOwnedCreate({ persistence: desktopAttentionPersistence() });
const navigationOrder = verityHarnessNavigationOrderStoreCreate(desktopNavigationOrderPersistence());
const sidebarCollapse = verityHarnessSidebarCollapseStoreCreate(desktopSidebarCollapsePersistence());
const sidebarVisibility = verityHarnessSidebarVisibilityStoreCreate();
const sidebarSearch = verityHarnessSidebarSearchStoreCreate();
const experiments = experimentsStoreCreate(desktopExperimentsPersistence());
const projectsVisibility = projectsVisibilityStoreCreate(desktopProjectsVisibilityPersistence());
const statusBar = statusBarStoreCreate(desktopStatusBarPersistence());
const titleShimmer = titleShimmerStoreCreate(preferences.titleShimmerPersistence);
const commandPalette = commandPaletteStoreCreate();
const windowState = windowStateStoreCreate(bridge);
const router = verityHarnessRouterCreate(
    verityHarnessHistoryCreate({ browser: false, persistence: desktopHistoryPersistence() }),
);

// Cloud sign-in is not part of the Harness; every door to it is shut.
const cloudHostNone: VerityHarnessCloudHost = {
    cloudAuthCallbackSubscribe: () => () => undefined,
    cloudAuthCallbackTake: async () => undefined,
    cloudAuthConfigurationGet: async () => {
        throw new Error("Cloud accounts are not part of the Harness.");
    },
    cloudAuthOpen: async () => {
        throw new Error("Cloud accounts are not part of the Harness.");
    },
};

function sessionTitle(snapshot: VerityHarnessDirectorySnapshot, sessionId: string) {
    return snapshot.verityHarnesss
        .flatMap((entry) => entry.projects)
        .flatMap((project) => [
            ...project.conversations,
            ...project.worktrees.flatMap((worktree) => worktree.conversations),
        ])
        .find((conversation) => conversation.id === sessionId)?.title;
}

const directory = verityHarnessDirectoryStoreCreate(bridge, desktopRuntimeStoreCreate(bridge), {
    cloudHostFor: () => cloudHostNone,
    attentionFollow(id, source) {
        const attentionStop = attentionFollow(id, source);
        const modelStop = modelPreferences.connectionFollow(source);
        return () => {
            attentionStop();
            modelStop();
        };
    },
    conversationOpen: (id, location) => verityHarnessRouterConversationOpen(router, id, location),
    groupOpen: (id, groupId) => verityHarnessRouterGroupOpen(router, id, groupId),
    groupForget: (id, groupId) => verityHarnessRouterGroupForget(router, id, groupId),
    subtasksForget: (id, removed, open) => verityHarnessRouterSubtasksForget(router, id, removed, open),
    modelPreferencePersistence: () => modelPreferences.preferences,
    terminalColorScheme: () => "dark",
    sessionFinished: (id, sessionId) => {
        const snapshot = directory.get();
        const title = sessionTitle(snapshot, sessionId);
        host.notify({ kind: "finished", sessionId, ...(title ? { title } : {}) });
        if (
            completionChimeWanted({
                attention: attention.get(),
                projectsVisibility: projectsVisibility.get(),
                directory: snapshot,
                verityHarnessId: id,
                sessionId,
                windowFocused: document.hasFocus(),
            })
        )
            completionChimePlay();
    },
});
// The window's settings follow the model memory the engine keeps, as the desktop shell's did.
const ui = desktopConnectionUiCreate({
    id: LOCAL_VERITY_HARNESS_ID,
    directory,
    preferences: modelPreferences.preferences,
    sidebarVisibility,
    main: {
        router,
        settings,
        modelPreferencesChanged,
        commandPalette,
        navigationOrder,
        sidebarCollapse,
        sidebarSearch,
    },
});

// A session that starts waiting on a person (a question or an approval) is told to the Switchyard
// once each time it starts waiting.
const activityOf = new Map<string, string>();
directory.subscribe(() => {
    for (const conversation of directory
        .get()
        .verityHarnesss.flatMap((entry) => entry.projects)
        .flatMap((project) => [
            ...project.conversations,
            ...project.worktrees.flatMap((worktree) => worktree.conversations),
        ])) {
        const before = activityOf.get(conversation.id);
        activityOf.set(conversation.id, conversation.activity);
        if (conversation.activity === "awaitingInput" && before !== "awaitingInput")
            host.notify({ kind: "question", sessionId: conversation.id, title: conversation.title });
    }
});

// Re-read the address whenever a new session store materializes, as the desktop shell did.
let materialized = "";
directory.subscribe(() => {
    const current = directory
        .get()
        .verityHarnesss.map((entry) => `${entry.id}:${entry.session ? "up" : "down"}`)
        .join(",");
    if (current === materialized) return;
    materialized = current;
    void router.invalidate();
    linkApply();
});

// --- Deep links: the host loads `#/sessions`, `#/session/<id>` or `#/settings`. ---
let link: EmbedLink = embedLinkParse(window.location.hash);
let linkApplied: EmbedLink | undefined;
const linkListeners = new Set<() => void>();

function linkApply(): void {
    if (linkApplied === link) return;
    if (link.kind === "settings") {
        void router.navigate({ to: "/settings" });
        linkApplied = link;
        return;
    }
    if (link.kind === "sessions") {
        sidebarVisibility.sidebarHiddenUpdate(false);
        void router.navigate({ to: "/chats" });
        linkApplied = link;
        return;
    }
    const workspace = directory.get().verityHarnesss[0]?.session?.workspace;
    if (!workspace) return; // applied once the engine has answered
    const target = link;
    linkApplied = target;
    sidebarVisibility.sidebarHiddenUpdate(true);
    void workspace
        .sessionLocationRead(target.sessionId as VerityHarnessSessionId)
        .then((location) => {
            if (link !== target) return;
            if (location)
                verityHarnessRouterConversationOpen(router, LOCAL_VERITY_HARNESS_ID, location);
        })
        .catch(() => undefined);
}

window.addEventListener("hashchange", () => {
    link = embedLinkParse(window.location.hash);
    for (const listener of linkListeners) listener();
    linkApply();
});

function useLink(): EmbedLink {
    return useSyncExternalStore(
        (listener) => {
            linkListeners.add(listener);
            return () => linkListeners.delete(listener);
        },
        () => link,
    );
}

/** One session, shown inside the Switchyard Agent profile: a way back and a way to the agent. */
function FocusBar(props: { sessionId: string }) {
    const snapshot = useSyncExternalStore(directory.subscribe, directory.get);
    const title = sessionTitle(snapshot, props.sessionId) ?? props.sessionId;
    return (
        <div className="workbench-embed-focus" data-workbench-ui="embed-focus">
            <Button
                icon="chevron-left"
                onClick={() => {
                    window.location.hash = "#/sessions";
                }}
                size="small"
                variant="ghost"
            >
                All sessions
            </Button>
            <span className="workbench-embed-focus__title" title={title}>
                {title}
            </span>
            <Button
                onClick={() => host.openAgent(props.sessionId)}
                size="small"
                variant="secondary"
            >
                Agent profile
            </Button>
        </div>
    );
}

function Embed() {
    const current = useLink();
    return (
        <ThemeScope mode="dark" scrollbarVisibility={appearance.get().scrollbarVisibility}>
            <div className="workbench-embed">
                {current.kind === "session" ? <FocusBar sessionId={current.sessionId} /> : null}
                <div className="workbench-embed__body">
                    <CodeHighlightWorkers>
                        <RouterProvider
                            context={{
                                appearance,
                                attention,
                                commandPalette,
                                experiments,
                                // Links leave through the host's window-open handler.
                                externalLinkOpen: (url: string) =>
                                    void window.open(url, "_blank", "noopener,noreferrer"),
                                navigationOrder,
                                platform: "web",
                                projectsVisibility,
                                settings,
                                sidebarCollapse,
                                sidebarVisibility,
                                statusBar,
                                titleShimmer,
                                verityHarnesss: ui.directory,
                                viewerName: host.currentUser.name,
                                windowState,
                            }}
                            router={router}
                        />
                    </CodeHighlightWorkers>
                </div>
            </div>
        </ThemeScope>
    );
}

// The Switchyard skin's fonts load before the first paint, so the message list measures its rows in the
// type they will be drawn in (a later font swap would leave rows sized for the fallback face).
const skinFonts = Promise.all(
    ['400 14px "Switchyard Aeonik"', '500 14px "Switchyard Aeonik"', '400 13px "Switchyard Mono"'].map((f) => document.fonts.load(f)),
);
void Promise.race([skinFonts, new Promise((done) => setTimeout(done, 1500))]).finally(() => {
    createRoot(document.getElementById("root")!).render(<Embed />);
});
linkApply();
