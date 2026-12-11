import {
    verityHarnessHistoryCreate,
    verityHarnessRouterCreate,
    type VerityHarnessRouter,
} from "workbench-app";
import {
    commandPaletteStoreCreate,
    verityHarnessNavigationOrderStoreCreate,
    verityHarnessSidebarCollapseStoreCreate,
    verityHarnessSidebarSearchStoreCreate,
    verityHarnessSettingsStoreOwnedCreate,
    type CommandPaletteStore,
    type VerityHarnessNavigationOrderStore,
    type VerityHarnessSidebarCollapseStore,
    type VerityHarnessSidebarSearchStore,
    type VerityHarnessSidebarVisibilityStore,
    type VerityHarnessSettingsStore,
    type VerityHarnessModelPreferencePersistence,
    type VerityHarnessModelPreferenceDocument,
} from "workbench-state";
import type {
    VerityHarnessDirectoryStore,
    VerityHarnessDirectorySnapshot,
} from "./verityHarnessDirectoryStore";

export interface DesktopConnectionUi {
    readonly router: VerityHarnessRouter;
    readonly commandPalette: CommandPaletteStore;
    readonly navigationOrder: VerityHarnessNavigationOrderStore;
    readonly sidebarCollapse: VerityHarnessSidebarCollapseStore;
    readonly sidebarSearch: VerityHarnessSidebarSearchStore;
    readonly sidebarVisibility: VerityHarnessSidebarVisibilityStore;
    readonly settings: VerityHarnessSettingsStore;
    readonly directory: VerityHarnessDirectoryStore;
    dispose(): void;
}

/** A stable renderer composition lifetime, with an ordinary router and isolated stores. */
export function desktopConnectionUiCreate(input: {
    readonly id: string;
    readonly directory: VerityHarnessDirectoryStore;
    readonly preferences: VerityHarnessModelPreferencePersistence;
    /** The window's own fold of its left side, shared by every connection. */
    readonly sidebarVisibility: VerityHarnessSidebarVisibilityStore;
    readonly main?: Omit<DesktopConnectionUi, "directory" | "dispose" | "sidebarVisibility"> & {
        readonly modelPreferencesChanged: (document: VerityHarnessModelPreferenceDocument) => void;
    };
}): DesktopConnectionUi {
    const { id } = input;
    const key = `verity.connection-history.v1:${id}`;
    const history =
        input.main?.router.history ??
        verityHarnessHistoryCreate({
            browser: false,
            persistence: {
                read() {
                    try {
                        const value = localStorage.getItem(key);
                        return value ? (JSON.parse(value) as unknown) : undefined;
                    } catch {
                        return undefined;
                    }
                },
                write(document) {
                    try {
                        localStorage.setItem(key, JSON.stringify(document));
                    } catch {
                        /* In-memory navigation still works. */
                    }
                },
            },
        });
    const router = input.main?.router ?? verityHarnessRouterCreate(history);
    let entry = input.directory.get().verityHarnesss.find((item) => item.id === id);
    let snapshot: VerityHarnessDirectorySnapshot = {
        activeVerityHarnessId: id,
        verityHarnesss: entry ? [entry] : [],
    };
    const listeners = new Set<() => void>();
    const unsubscribe = input.directory.subscribe(() => {
        const next = input.directory.get().verityHarnesss.find((item) => item.id === id);
        if (next === entry) return;
        const materialized = next?.session !== entry?.session;
        entry = next;
        snapshot = { activeVerityHarnessId: id, verityHarnesss: next ? [next] : [] };
        for (const listener of listeners) listener();
        if (materialized) void router.invalidate();
    });
    const stored = input.preferences.read();
    const ownedSettings = input.main
        ? {
              store: input.main.settings,
              modelPreferencesChanged: input.main.modelPreferencesChanged,
          }
        : verityHarnessSettingsStoreOwnedCreate({
              ...(stored?.defaultSelection
                  ? {
                        defaultProviderId: stored.defaultSelection.providerId,
                        defaultModelId: stored.defaultSelection.modelId,
                    }
                  : {}),
              ...(stored?.defaultEffort ? { defaultEffort: stored.defaultEffort } : {}),
              ...(stored?.defaultPermissionMode
                  ? { defaultPermissionMode: stored.defaultPermissionMode }
                  : {}),
          });
    const { store: settings, modelPreferencesChanged } = ownedSettings;
    let reconciling = false;
    const reconcilePreferences = (): void => {
        reconciling = true;
        try {
            modelPreferencesChanged(input.preferences.read() ?? { preferences: {} });
        } finally {
            reconciling = false;
        }
    };
    reconcilePreferences();
    const unsubscribePreferences = input.preferences.subscribe?.(reconcilePreferences);
    const unsubscribeSettings = settings.subscribe(() => {
        if (reconciling) return;
        const value = settings.get();
        const current = input.preferences.read();
        const modelChanged =
            value.defaultProviderId !== current?.defaultSelection?.providerId ||
            value.defaultModelId !== current?.defaultSelection?.modelId;
        const effortChanged = value.defaultEffort !== current?.defaultEffort;
        const identity =
            value.defaultProviderId && value.defaultModelId
                ? { providerId: value.defaultProviderId, modelId: value.defaultModelId }
                : undefined;
        let preferences = current?.preferences ?? {};
        if (identity && (modelChanged || effortChanged)) {
            preferences = {
                ...preferences,
                [identity.providerId]: {
                    ...preferences[identity.providerId],
                    [identity.modelId]: {
                        ...preferences[identity.providerId]?.[identity.modelId],
                        effort: value.defaultEffort,
                    },
                },
            };
        }
        input.preferences.write({
            ...current,
            preferences,
            defaultEffort: value.defaultEffort,
            defaultPermissionMode: value.defaultPermissionMode,
            defaultSelection: modelChanged || effortChanged ? identity : current?.defaultSelection,
            ...(modelChanged && identity ? { lastPickedModel: identity } : {}),
        });
    });
    return {
        router,
        settings,
        commandPalette: input.main?.commandPalette ?? commandPaletteStoreCreate(),
        navigationOrder: input.main?.navigationOrder ?? verityHarnessNavigationOrderStoreCreate(),
        sidebarCollapse: input.main?.sidebarCollapse ?? verityHarnessSidebarCollapseStoreCreate(),
        sidebarSearch: input.main?.sidebarSearch ?? verityHarnessSidebarSearchStoreCreate(),
        sidebarVisibility: input.sidebarVisibility,
        directory: {
            get: () => snapshot,
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
            // Routing within an inactive connection must not select it globally.
            verityHarnessActivate: () => undefined,
            verityHarnessReorder: input.directory.verityHarnessReorder,
        },
        dispose() {
            unsubscribe();
            unsubscribeSettings?.();
            unsubscribePreferences?.();
            listeners.clear();
            if (!input.main) history.destroy();
        },
    };
}
