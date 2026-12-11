import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import type {
    VerityHarnessClockStore,
    VerityHarnessConnectionStore,
    VerityHarnessHost,
    VerityHarnessModelStore,
    VerityHarnessPanelSnapshot,
    VerityHarnessPanelStore,
    VerityHarnessPanelTabId,
    VerityHarnessWorkspaceStore,
} from "workbench-state";
import {
    appearanceStoreCreate,
    verityHarnessGroupAccessRefused,
    VERITY_HARNESS_RETAINED_CONVERSATIONS_NONE,
    verityHarnessHostNoop,
    VERITY_HARNESS_GROUP_UNLISTED_REFUSAL,
} from "workbench-state";
import {
    workspaceCloseTargetFind,
    AppVerityHarnessView,
    type AppVerityHarnessDirectorySnapshot,
    type AppVerityHarnessDirectoryStore,
} from "../../sources/AppVerityHarnessView";

/* The local workspace renders the shared cloud components with local product
 * state. These tests pin the parts of that contract the app layer owns: which
 * shared component it composes and which props it supplies. The stores are
 * inert stubs because this boundary is a pure projection — no store here starts
 * transport, timers, or authentication work. */

/* `useSyncExternalStore` requires a cached snapshot, so every stub `get()`
 * returns one stable object rather than a fresh literal per call. */
const CONNECTED = { connection: "connected", daemon: "ready", attempt: 0 } as const;

function connection(): VerityHarnessConnectionStore {
    return {
        get: () => CONNECTED,
        subscribe: () => () => undefined,
        retry: () => undefined,
        [Symbol.dispose]: () => undefined,
    } as unknown as VerityHarnessConnectionStore;
}

function clock(): VerityHarnessClockStore {
    return {
        get: () => 1_764_000_000_000,
        subscribe: () => () => undefined,
        [Symbol.dispose]: () => undefined,
    } as unknown as VerityHarnessClockStore;
}

/* The right panel starts hidden, so these projections render the workspace
 * without it and never reach a terminal. */
const PANEL_CLOSED = { open: false, tabs: [] } as const;

function panel(): VerityHarnessPanelStore {
    return {
        get: () => PANEL_CLOSED,
        subscribe: () => () => undefined,
        panelToggle: () => undefined,
        terminalAdd: () => undefined,
        tabSelect: () => undefined,
        tabClose: () => undefined,
        terminal: () => undefined,
        conversationApply: () => undefined,
        [Symbol.dispose]: () => undefined,
    } as unknown as VerityHarnessPanelStore;
}

function workspace(): VerityHarnessWorkspaceStore {
    const snapshot = {
        list: {
            bots: [],
            tasks: [],
            projects: {
                type: "ready" as const,
                value: [
                    {
                        id: "prj_one",
                        path: "/Users/verity/verity",
                        displayPath: "~/verity",
                        name: "verity",
                        kind: "regular" as const,
                        lifecycle: { phase: "ready" as const },
                        worktrees: [],
                        activity: "idle" as const,
                        updatedAt: 1_763_999_000_000,
                        conversations: [
                            {
                                id: "ses_one",
                                title: "Fix token rotation race",
                                subtitle: "~/verity",
                                updatedAt: 1_763_999_000_000,
                                activity: "idle" as const,
                            },
                        ],
                    },
                ],
            },
        },
        conversation: { type: "unloaded" as const },
        /* The stub addresses nothing, and that is exactly the case the store
         * publishes the unlisted refusal for: an id the catalog does not
         * describe is never permission to write into it. Every snapshot carries
         * an access, so this one does too. */
        address: {},
        groupAccess: verityHarnessGroupAccessRefused(VERITY_HARNESS_GROUP_UNLISTED_REFUSAL),
        fileTabs: [],
        tabOrder: [],
        openInTargets: [],
        fileViewMode: "unified" as const,
        fileScope: "changed" as const,
        fileLayout: "flat" as const,
        fileTreeExpanded: new Set<string>(),
        fileTreeCollapsed: new Set<string>(),
        fileSearch: { query: "", searching: false },
        workspaceFilesLoading: false,
        fileComments: { comments: [] },
        reviews: new Map(),
    };
    return {
        get: () => snapshot,
        deviceBridgeSupport: () => undefined,
        conversationsRetained: VERITY_HARNESS_RETAINED_CONVERSATIONS_NONE,
        panel: panel(),
        subscribe: () => () => undefined,
        conversationOpen: () => undefined,
        conversationClose: () => undefined,
        conversationListRetry: () => undefined,
        conversationRetry: () => undefined,
        [Symbol.dispose]: () => undefined,
    } as unknown as VerityHarnessWorkspaceStore;
}

/* The catalog is only read by the settings window, so this projection needs
 * nothing more than a store that never resolves. */
function modelStore(): VerityHarnessModelStore {
    return {
        get: () => MODELS_LOADING,
        subscribe: () => () => undefined,
        load: () => Promise.resolve(),
        [Symbol.dispose]: () => undefined,
    } as unknown as VerityHarnessModelStore;
}

const MODELS_LOADING = { type: "loading" } as const;

/** One connected host Verity Harness holding the project above. */
function directory(
    host: VerityHarnessHost,
    projects: AppVerityHarnessDirectorySnapshot["verityHarnesss"][number]["projects"],
) {
    const snapshot: AppVerityHarnessDirectorySnapshot = {
        verityHarnesss: [
            {
                bots: [],
                id: "local",
                label: "This Mac",
                projects,
                projectsStatus: "ready",
                session: {
                    clock: clock(),
                    connection: connection(),
                    host,
                    models: modelStore(),
                    workspace: workspace(),
                },
                status: "connected",
            },
        ],
    };
    const store: AppVerityHarnessDirectoryStore = {
        get: () => snapshot,
        subscribe: () => () => undefined,
        verityHarnessActivate: () => undefined,
    };
    return store;
}

function view(
    options: {
        chatId?: string;
        groupId?: string;
        host?: VerityHarnessHost;
        onChatSelect?: (verityHarnessId: string, groupId: string | undefined, chatId?: string) => void;
    } = {},
) {
    const projects = (
        workspace().get() as unknown as {
            list: {
                projects: {
                    value: AppVerityHarnessDirectorySnapshot["verityHarnesss"][number]["projects"];
                };
            };
        }
    ).list.projects.value;
    return render(
        <AppVerityHarnessView
            appearance={appearanceStoreCreate({ mode: "light" })}
            chatId={options.chatId}
            groupId={options.groupId}
            onChatSelect={options.onChatSelect ?? (() => undefined)}
            onFileClose={() => undefined}
            onFileSelect={() => undefined}
            onSettingsOpen={() => undefined}
            verityHarnessId="local"
            verityHarnesss={directory(options.host ?? verityHarnessHostNoop, projects)}
        />,
    );
}

it("leaves the sidebar head to the window band, with no local-only title", () => {
    const { container } = view();

    // The integrated band holds the sidebar toggle and search in this lane, so
    // the product mark stands down and no local title takes its place.
    expect(container.querySelector('[data-workbench-ui="sidebar-brand-logo"]')).toBeNull();
    expect(container.querySelector('[data-workbench-ui="sidebar-title"]')).toBeNull();

    // The plain title row and its chevron affordance are gone.
    expect(container.textContent).not.toContain("Local");
    expect(container.querySelector(".verity-sidebar__title-chevron")).toBeNull();
});

it("highlights the addressed project and asks to navigate into it when it is picked", () => {
    const selected: (string | undefined)[][] = [];
    const { container } = view({
        groupId: "prj_one",
        onChatSelect: (verityHarnessId, groupId, chatId) =>
            selected.push([verityHarnessId, groupId, chatId]),
    });

    const row = container.querySelector('[data-item-id="local/prj_one"]');
    expect(row?.getAttribute("aria-current")).toBe("page");

    // Picking a row is a navigation request into the project's most recent
    // session; this surface never selects a conversation in the store itself.
    row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(selected).toEqual([["local", "prj_one", "ses_one"]]);
});

it("lists one row per project and its sessions as tabs", () => {
    const { container } = view({ groupId: "prj_one" });

    // The sidebar list contains projects only; creating a session is an app-level
    // action rather than another project-shaped row.
    const rows = [...container.querySelectorAll('[data-workbench-ui="sidebar-item"]')];
    // Only the folders the Switchyard registered are listed: no artifacts, bots, tasks or Surfaces.
    expect(rows.map((row) => row.getAttribute("data-item-id"))).toEqual(["local/prj_one"]);
    // The row is the project's name alone; its path would crowd the name out,
    // and the heading over the open project states it in full.
    expect(rows[0]?.textContent).toContain("verity");
    expect(rows[0]?.textContent).not.toContain("~/verity");

    // The sessions inside the addressed project are its tabs.
    const tabs = [...container.querySelectorAll('[data-workbench-ui="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute("data-tab-id"))).toEqual(["ses_one"]);
    expect(tabs[0]?.textContent).toContain("Fix token rotation race");
});

/* Command-W follows the keyboard: a tab of the right pane while focus is in
 * the pane, the main content's tab everywhere else. */
it("routes Command-W to the focused pane", () => {
    const terminal = "tab_1" as VerityHarnessPanelTabId;
    const pane = {
        open: true,
        filesViewOpen: true,
        activeViewId: terminal,
        tabs: [{ id: terminal, kind: "terminal", label: "Terminal 1", placement: "panel" }],
    } as unknown as VerityHarnessPanelSnapshot;

    expect(workspaceCloseTargetFind("panel", pane, false)).toEqual({
        type: "view",
        viewId: terminal,
    });
    expect(workspaceCloseTargetFind("workspace", pane, false)).toEqual({ type: "main" });
    expect(workspaceCloseTargetFind("panel", { ...pane, activeViewId: "files" }, false)).toEqual({
        type: "view",
        viewId: "files",
    });
    expect(
        workspaceCloseTargetFind("panel", { ...pane, activeViewId: "artifacts" }, false),
    ).toEqual({ type: "pane" });
    // A closed pane, or one whose checkout is gone, leaves Command-W to the main content.
    expect(workspaceCloseTargetFind("panel", { ...pane, open: false }, false)).toEqual({
        type: "main",
    });
    expect(workspaceCloseTargetFind("panel", pane, true)).toEqual({ type: "main" });
});
