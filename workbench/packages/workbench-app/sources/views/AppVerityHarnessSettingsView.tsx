import { useSyncExternalStore } from "react";
import type {
    AppearanceStore,
    VerityHarnessAttentionStore,
    VerityHarnessCompletionSound,
    ExperimentsStore,
    ProjectsVisibilityStore,
    VerityHarnessModelCatalog,
    VerityHarnessModelKey,
    VerityHarnessPermissionMode,
    VerityHarnessProviderEntry,
    VerityHarnessSettingsSnapshot,
    VerityHarnessSettingsStore,
    VerityHarnessThinkingLevel,
    VerityHarnessSidebarVisibilityStore,
    VerityHarnessWindowStore,
    TitleShimmerStore,
} from "workbench-state";
import {
    verityHarnessModelKey,
    verityHarnessPermissionLabel,
    verityHarnessServiceName,
    verityHarnessThinkingLabel,
    experimentsStoreNoop,
    projectsVisibilityStoreNoop,
    verityHarnessAvailabilityProject,
    verityHarnessProviderUsageStoreNoop,
    type VerityHarnessProviderUsageStore,
    verityHarnessProvidersStoreNoop,
    verityHarnessWindowStoreNoop,
    verityHarnessAttentionConnection,
    verityHarnessAttentionStoreNoop,
    titleShimmerStoreNoop,
} from "workbench-state";
import {
    VerityHarnessGeneralSettings,
    VerityHarnessProviderSettings,
    VerityHarnessSettingsShell,
    VerityHarnessUsageSettings,
    providerAccountName,
    type VerityHarnessProviderRow,
    type VerityHarnessSettingsCategory,
    type SelectOption,
} from "workbench-ui";
import { VerityHarnessVersionProvider } from "../VerityHarnessVersionProvider";
import {
    hostVerityHarness,
    type AppVerityHarnessDirectoryStore,
    type AppVerityHarnessEntry,
} from "../AppVerityHarnessView";

/** The categories the local settings window offers, in the order they are listed. */
export const VERITY_HARNESS_SETTINGS_CATEGORIES: readonly VerityHarnessSettingsCategory[] = [
    { icon: "settings", id: "general", label: "General" },
    { icon: "globe", id: "providers", label: "Providers" },
    // Usage sits after Providers because it is the same accounts read the other
    // way round: which of them exist, then what each has spent.
    { icon: "zap", id: "usage", label: "Usage" },
];

export const VERITY_HARNESS_SETTINGS_DEFAULT_CATEGORY = "general";

/** True when `section` addresses a category this window actually has. */
export function verityHarnessSettingsCategoryExists(section: string): boolean {
    return VERITY_HARNESS_SETTINGS_CATEGORIES.some((category) => category.id === section);
}

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
    general: "How this window looks and what a new session starts with",
    providers: "The Claude Code and Codex logins the Harness can use on this Mac",
    usage: "How much of each plan this Mac has spent",
};

// ponytail: the Switchyard ceiling. The engine refuses auto and full_access with 403, so the
// picker offers only the two modes it accepts.
const PERMISSION_MODES: readonly VerityHarnessPermissionMode[] = ["read_only", "workspace_write"];

export interface AppVerityHarnessSettingsViewProps {
    appearance: AppearanceStore;
    /**
     * Whether this window offers the features that are not finished yet. Absent
     * in a host that remembers no such choice, which withholds them.
     */
    experiments?: ExperimentsStore;
    /**
     * Whether this window hides every connection's Projects section. Absent in a
     * host that remembers no such choice, which offers no control for it.
     */
    projectsVisibility?: ProjectsVisibilityStore;
    /** When each connection chimes. Absent where the host plays no sound. */
    attention?: VerityHarnessAttentionStore;
    /** The window's sidebar, whose width the category column matches. */
    sidebarVisibility?: VerityHarnessSidebarVisibilityStore;
    verityHarnesss: AppVerityHarnessDirectoryStore;
    onClose(): void;
    onCategorySelect(id: string): void;
    platform?: "desktop" | "web";
    section: string;
    settings: VerityHarnessSettingsStore;
    /** Window-local preference for animated activity titles. */
    titleShimmer?: TitleShimmerStore;
    windowState?: VerityHarnessWindowStore;
}

/**
 * Local route glue for the settings window. It subscribes once each to the
 * appearance, model-catalog, and preference stores and projects the catalog into
 * the props the shared `workbench-ui` settings surfaces take; every layout and
 * visual decision lives there.
 */
export function AppVerityHarnessSettingsView(props: AppVerityHarnessSettingsViewProps) {
    // Dev Tools prints every store snapshot verbatim, so the stores an ordinary
    // category would materialize only while it is open are materialized there
    // too. Reading raw state means reading the live thing, not a stale copy.
    const appearance = useSyncExternalStore(
        props.appearance.subscribe,
        props.appearance.get,
        props.appearance.get,
    );
    const experimentsStore = props.experiments ?? experimentsStoreNoop;
    const experiments = useSyncExternalStore(
        experimentsStore.subscribe,
        experimentsStore.get,
        experimentsStore.get,
    );
    const projectsVisibilityStore = props.projectsVisibility ?? projectsVisibilityStoreNoop;
    const projectsVisibility = useSyncExternalStore(
        projectsVisibilityStore.subscribe,
        projectsVisibilityStore.get,
        projectsVisibilityStore.get,
    );
    const section = props.section;
    const categories = VERITY_HARNESS_SETTINGS_CATEGORIES;
    const titleShimmerStore = props.titleShimmer ?? titleShimmerStoreNoop;
    const titleShimmer = useSyncExternalStore(
        titleShimmerStore.subscribe,
        titleShimmerStore.get,
        titleShimmerStore.get,
    );
    const attentionStore = props.attention ?? verityHarnessAttentionStoreNoop;
    const attention = useSyncExternalStore(
        attentionStore.subscribe,
        attentionStore.get,
        attentionStore.get,
    );
    const directory = useSyncExternalStore(
        props.verityHarnesss.subscribe,
        props.verityHarnesss.get,
        props.verityHarnesss.get,
    );
    const host = hostVerityHarness(directory);
    const hostAvailability = host?.session
        ? verityHarnessAvailabilityProject(host.session.connection.get(), true, {
              status: host.status,
              ...(host.message === undefined ? {} : { message: host.message }),
          })
        : undefined;
    const unavailable =
        hostAvailability?.online === false
            ? (hostAvailability.refusal ?? hostAvailability.message)
            : host?.session
              ? undefined
              : "The local Verity Harness is unavailable.";
    const verityHarnessOnline = (): boolean => {
        const current = hostVerityHarness(props.verityHarnesss.get());
        return current?.session
            ? verityHarnessAvailabilityProject(current.session.connection.get(), true, {
                  status: current.status,
                  ...(current.message === undefined ? {} : { message: current.message }),
              }).online
            : false;
    };
    // The catalog shown is this machine's: providers are configured in the Verity Harness
    // the window runs on, and the defaults chosen here are the window's own.
    const modelStore = host?.session?.models;
    const models = useSyncExternalStore(
        modelStore?.subscribe ?? noSubscribe,
        modelStore?.get ?? modelsUnloaded,
        modelStore?.get ?? modelsUnloaded,
    );
    const settings = useSyncExternalStore(
        props.settings.subscribe,
        props.settings.get,
        props.settings.get,
    );
    // The Providers category is the only thing that reads this, and subscribing
    // is what starts the work: the daemon's configuration is read, and re-read
    // every few seconds, only while that category is the one on screen.
    const providersStore =
        (section === "providers" ? host?.session?.providers : undefined) ??
        verityHarnessProvidersStoreNoop;
    const providers = useSyncExternalStore(
        providersStore.subscribe,
        providersStore.get,
        providersStore.get,
    );
    // The Usage category is the only thing that reads these, and subscribing is
    // what starts the work: the daemon is asked what its accounts have spent,
    // and the clock ticks the time left until each reset, only while that
    // category is the one on screen.
    const usageOpen = section === "usage";
    const usageStore =
        (usageOpen ? host?.session?.providerUsage : undefined) ??
        verityHarnessProviderUsageStoreNoop;
    const usage = useSyncExternalStore(
        usageOpen ? usageOpenSubscribe(usageStore) : usageStore.subscribe,
        usageStore.get,
        usageStore.get,
    );
    // The clock is not part of raw state: nothing there counts down, and a
    // ticking second would republish every snapshot on the page for nothing.
    const clockStore = usageOpen ? host?.session?.clock : undefined;
    const currentTime = useSyncExternalStore(
        clockStore?.subscribe ?? noSubscribe,
        clockStore?.get ?? clockStopped,
        clockStore?.get ?? clockStopped,
    );
    const windowStateStore = props.windowState ?? verityHarnessWindowStoreNoop;
    const windowState = useSyncExternalStore(
        windowStateStore.subscribe,
        windowStateStore.get,
        windowStateStore.get,
    );
    const catalog = models.type === "ready" ? models.catalog : undefined;
    const selection = defaultSelection(catalog, settings);
    const model = catalog?.providers
        .flatMap((provider) => provider.models.map((entry) => ({ provider, model: entry })))
        .find(
            (entry) =>
                entry.provider.id === selection.providerId && entry.model.id === selection.modelId,
        );
    const effort =
        model?.model && !model.model.thinkingLevels.includes(settings.defaultEffort)
            ? model.model.defaultThinkingLevel
            : settings.defaultEffort;
    const content = (
        <VerityHarnessSettingsShell
            activeCategoryId={section}
            categories={categories}
            description={CATEGORY_DESCRIPTIONS[section]}
            onCategorySelect={props.onCategorySelect}
            onClose={props.onClose}
            title={categories.find((category) => category.id === section)?.label ?? "Settings"}
            windowControls={props.platform === "desktop"}
            windowFullScreen={windowState.fullScreen}
            connectionRail={windowState.connectionRail}
            sidebarWidth={props.sidebarVisibility?.get().width}
        >
            {section === "providers" ? (
                <VerityHarnessProviderSettings
                    loading={providers.loading}
                    onModelEnabledChange={(id, enabled) =>
                        verityHarnessOnline()
                            ? props.settings.modelEnabledUpdate(id as VerityHarnessModelKey, enabled)
                            : undefined
                    }
                    onProviderEnabledChange={(id, enabled) => {
                        if (verityHarnessOnline()) providersStore.providerEnabledUpdate(id, enabled);
                    }}
                    providers={providerRows(providers.providers, settings, selection)}
                    {...(providers.error ? { error: providers.error.message } : {})}
                    {...(providers.saveError ? { saveError: providers.saveError.message } : {})}
                    {...(unavailable === undefined ? {} : { unavailable })}
                />
            ) : section === "usage" ? (
                <VerityHarnessUsageSettings
                    loading={usage.loading}
                    providers={usage.providers.map((entry) => {
                        const provider = catalog?.providers.find(
                            (candidate) => candidate.id === entry.providerId,
                        );
                        return {
                            ...entry,
                            name: providerAccountName(entry.providerId, provider?.name),
                            ...(provider === undefined
                                ? {}
                                : { typeName: verityHarnessServiceName(provider.type) }),
                        };
                    })}
                    readingTime={usageReadingTime}
                    {...(clockStore ? { currentTime } : {})}
                    {...(usage.error ? { error: usage.error } : {})}
                />
            ) : (
                <VerityHarnessGeneralSettings
                    defaultModelKey={
                        selection.modelId
                            ? verityHarnessModelKey(selection.providerId, selection.modelId)
                            : undefined
                    }
                    effort={effort}
                    effortOptions={(model?.model.thinkingLevels ?? []).map((level) => ({
                        label: verityHarnessThinkingLabel(level),
                        value: level,
                    }))}
                    error={models.type === "error" ? models.error.message : undefined}
                    loading={models.type !== "ready" && models.type !== "error"}
                    modelOptions={modelOptions(catalog, settings, selection)}
                    {...(props.attention && host
                        ? {
                              completionSound: verityHarnessAttentionConnection(attention, host.id)
                                  .completionSound,
                              onCompletionSoundChange: (sound: VerityHarnessCompletionSound) =>
                                  attentionStore.completionSoundUpdate(host.id, sound),
                          }
                        : {})}
                    onScrollbarVisibilityChange={(visibility) =>
                        props.appearance.scrollbarVisibilitySelect(visibility)
                    }
                    onTitleShimmerChange={(enabled) =>
                        titleShimmerStore.titleShimmerUpdate(enabled)
                    }
                    {...(props.projectsVisibility
                        ? {
                              projectsHidden: projectsVisibility.projectsHidden,
                              onProjectsHiddenChange: (hidden: boolean) =>
                                  projectsVisibilityStore.projectsHiddenUpdate(hidden),
                          }
                        : {})}
                    onDefaultModelChange={(key) => {
                        const [providerId, ...rest] = key.split(":");
                        const modelId = rest.join(":");
                        const selected = catalog?.providers
                            .find((provider) => provider.id === providerId)
                            ?.models.find((candidate) => candidate.id === modelId);
                        if (!providerId || !selected) return;
                        if (!verityHarnessOnline()) return;
                        props.settings.defaultModelUpdate(providerId, modelId);
                        props.settings.defaultEffortUpdate(selected.defaultThinkingLevel);
                    }}
                    onEffortChange={(effort) => {
                        if (verityHarnessOnline())
                            props.settings.defaultEffortUpdate(effort as VerityHarnessThinkingLevel);
                    }}
                    onPermissionModeChange={(mode) => {
                        if (verityHarnessOnline())
                            props.settings.defaultPermissionModeUpdate(
                                mode as VerityHarnessPermissionMode,
                            );
                    }}
                    permissionMode={settings.defaultPermissionMode}
                    permissionModeOptions={PERMISSION_MODES.map((mode) => ({
                        label: verityHarnessPermissionLabel(mode),
                        value: mode,
                    }))}
                    scrollbarVisibility={appearance.scrollbarVisibility}
                    titleShimmerEnabled={titleShimmer.titleShimmerEnabled}
                    {...(unavailable === undefined ? {} : { unavailable })}
                />
            )}
        </VerityHarnessSettingsShell>
    );
    return (
        <VerityHarnessVersionProvider lastKnownVersion={host?.version}>
            {content}
        </VerityHarnessVersionProvider>
    );
}

const noSubscribe = () => () => undefined;
const UNLOADED = { type: "loading" } as const;
const modelsUnloaded = () => UNLOADED;
/** Stands in while no Verity Harness on this machine is connected to read the time from. */
const clockStopped = () => 0;
const usageOpenSubscribes = new WeakMap<
    VerityHarnessProviderUsageStore,
    (listener: () => void) => () => void
>();

/**
 * Subscribes the Usage category to the store and asks the daemon to read again
 * every account it last read a while ago, once each time the category opens.
 * Identity contract: one function per store, so React keeps the subscription
 * (and sends no second request) for as long as the category stays open.
 */
function usageOpenSubscribe(
    store: VerityHarnessProviderUsageStore,
): (listener: () => void) => () => void {
    let subscribe = usageOpenSubscribes.get(store);
    if (subscribe === undefined) {
        subscribe = (listener) => {
            const release = store.subscribe(listener);
            store.usageRefresh();
            return release;
        };
        usageOpenSubscribes.set(store, subscribe);
    }
    return subscribe;
}

/**
 * When a usage reading was taken, as an absolute local time. A reading is only
 * as good as its age — a plan can be spent in the minutes since — so the account
 * says when it was taken rather than implying it is live.
 */
function usageReadingTime(capturedAt: number): string {
    return new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(capturedAt));
}

function defaultSelection(
    catalog: VerityHarnessModelCatalog | undefined,
    settings: VerityHarnessSettingsSnapshot,
): { providerId: string; modelId: string } {
    return {
        modelId: settings.defaultModelId ?? catalog?.defaultModelId ?? "",
        providerId: settings.defaultProviderId ?? catalog?.defaultProviderId ?? "",
    };
}

/**
 * Every model a usable provider offers, labelled "Provider · Model" for one flat
 * picker. A hidden account is not offered, as in the composer's picker, except
 * the model already configured as the default, which stays shown as selected.
 */
function modelOptions(
    catalog: VerityHarnessModelCatalog | undefined,
    settings: VerityHarnessSettingsSnapshot,
    selection: { readonly providerId: string; readonly modelId: string },
): readonly SelectOption[] {
    return (catalog?.providers ?? []).flatMap((provider) =>
        provider.models
            .filter(
                (model) =>
                    !settings.disabledModels.has(verityHarnessModelKey(provider.id, model.id)) &&
                    (!provider.hidden ||
                        (provider.id === selection.providerId && model.id === selection.modelId)),
            )
            .map((model) => ({
                disabled: provider.disabledReason !== undefined,
                label: `${verityHarnessServiceName(provider.type)} · ${providerAccountName(provider.id, provider.name)} · ${model.name}`,
                value: verityHarnessModelKey(provider.id, model.id),
            })),
    );
}

function providerRows(
    providers: readonly VerityHarnessProviderEntry[],
    settings: VerityHarnessSettingsSnapshot,
    selection: { providerId: string; modelId: string },
): readonly VerityHarnessProviderRow[] {
    return providers.map((provider) => ({
        enabled: provider.enabled,
        id: provider.id,
        models: provider.models.map((model) => ({
            contextWindow: model.contextWindow,
            efforts: model.thinkingLevels.map(verityHarnessThinkingLabel),
            enabled: !settings.disabledModels.has(verityHarnessModelKey(provider.id, model.id)),
            id: verityHarnessModelKey(provider.id, model.id),
            isDefault: provider.id === selection.providerId && model.id === selection.modelId,
            modelId: model.id,
            name: model.name,
        })),
        name: providerAccountName(provider.id, provider.name),
        typeName: verityHarnessServiceName(provider.type),
        saving: provider.saving,
        serviceTiers: [
            ...new Set(
                provider.models.flatMap((model) =>
                    model.serviceTierOptions
                        .filter((option) => option.id !== null)
                        .map((option) => option.label),
                ),
            ),
        ],
        status: provider.disabledReason ?? "ready",
    }));
}

/** Safe secret metadata with its timestamp localized for the settings list. */
