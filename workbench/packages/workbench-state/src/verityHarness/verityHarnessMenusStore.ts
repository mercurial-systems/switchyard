import { createStore } from "zustand/vanilla";
import {
    deepEqual,
    referencesPreserve,
    verityHarnessPermissionLabel,
    verityHarnessThinkingLabel,
} from "./verityHarnessSupport.js";
import type {
    VerityHarnessCurrentAccount,
    VerityHarnessEffortOption,
    VerityHarnessMenusSnapshot,
    VerityHarnessModel,
    VerityHarnessModelCatalog,
    VerityHarnessModelProvider,
    VerityHarnessModelEffortRemembered,
    VerityHarnessModelOption,
    VerityHarnessPermissionMode,
    VerityHarnessPermissionModeOption,
    VerityHarnessSelection,
    VerityHarnessServiceTierOption,
    VerityHarnessThinkingLevel,
} from "./verityHarnessTypes.js";

// ponytail: the engine's ceiling refuses auto and full_access with 403, so only the two modes it
// accepts are offered.
const PERMISSION_MODES: readonly VerityHarnessPermissionMode[] = ["read_only", "workspace_write"];

/**
 * Pure derivation of picker options from the model catalog and the current
 * session selection. Kept side-effect free so both the standalone menus store
 * and the chat store can compute the same option lists from their own inputs.
 * `remembered` reports the effort last chosen per model, when the caller keeps one.
 */
export function verityHarnessMenusDerive(
    catalog: VerityHarnessModelCatalog,
    selection: VerityHarnessSelection,
    remembered?: VerityHarnessModelEffortRemembered,
): VerityHarnessMenusSnapshot {
    const modelOptions: VerityHarnessModelOption[] = [];
    const selectedProvider = catalog.providers.find(
        (provider) => provider.id === selection.providerId,
    );
    const optionOf = (
        provider: Pick<VerityHarnessModelProvider, "id" | "name" | "type">,
        model: VerityHarnessModel,
        disabled: boolean,
    ): VerityHarnessModelOption => {
        const rememberedEffort = remembered?.(provider.id, model.id);
        return {
            providerId: provider.id,
            ...(provider.name === undefined ? {} : { providerName: provider.name }),
            modelId: model.id,
            name: model.name,
            disabled,
            current: provider.id === selection.providerId && model.id === selection.modelId,
            efforts: model.thinkingLevels.map((level) => ({
                level,
                label: verityHarnessThinkingLabel(level),
            })),
            defaultEffort: model.defaultThinkingLevel,
            providerType: provider.type,
            ...(rememberedEffort !== undefined && model.thinkingLevels.includes(rememberedEffort)
                ? { rememberedEffort }
                : {}),
        };
    };
    let currentOption: VerityHarnessModelOption | undefined;
    for (const provider of catalog.providers) {
        for (const model of provider.models) {
            const option = optionOf(provider, model, provider.disabledReason !== undefined);
            if (option.current) currentOption = option;
            // A hidden account is not offered, though the selection on it stays.
            if (!provider.hidden) modelOptions.push(option);
        }
    }
    const currentAccount: VerityHarnessCurrentAccount =
        selectedProvider === undefined
            ? "missing"
            : !selectedProvider.enabled
              ? "disabled"
              : selectedProvider.hidden
                ? "hidden"
                : "available";
    // An account removed from the configuration takes its models' rows with it;
    // the shared definition still names the model the conversation was on.
    if (currentOption === undefined && selectedProvider === undefined) {
        const model = catalog.models.find((candidate) => candidate.id === selection.modelId);
        if (model !== undefined)
            currentOption = optionOf(
                { id: selection.providerId, type: selection.providerId },
                model,
                true,
            );
    }

    const currentModel = selectedProvider?.models.find((model) => model.id === selection.modelId);
    const effortOptions: VerityHarnessEffortOption[] = (currentModel?.thinkingLevels ?? []).map(
        (level: VerityHarnessThinkingLevel): VerityHarnessEffortOption => ({
            level,
            label: verityHarnessThinkingLabel(level),
            current: level === selection.effort,
            isDefault: level === currentModel?.defaultThinkingLevel,
        }),
    );

    const permissionModeOptions: VerityHarnessPermissionModeOption[] = PERMISSION_MODES.map(
        (mode) => ({
            mode,
            label: verityHarnessPermissionLabel(mode),
            current: mode === selection.permissionMode,
        }),
    );

    const serviceTierOptions: VerityHarnessServiceTierOption[] = (
        selectedProvider?.disabledReason === undefined
            ? (currentModel?.serviceTierOptions ?? [])
            : []
    ).map((option) => ({
        tier: option.id,
        label: option.label,
        current: (selection.serviceTier ?? null) === option.id,
    }));

    return {
        modelOptions,
        effortOptions,
        permissionModeOptions,
        serviceTierOptions,
        currentProviderId: selection.providerId,
        currentModelId: selection.modelId,
        currentAccount,
        ...(currentOption === undefined ? {} : { currentOption }),
        currentEffort: selection.effort,
        currentPermissionMode: selection.permissionMode,
        currentServiceTier: selection.serviceTier,
    };
}

/** Keeps every unchanged picker collection and row stable across a fresh derivation. */
export function verityHarnessMenusReferencesPreserve(
    previous: VerityHarnessMenusSnapshot,
    next: VerityHarnessMenusSnapshot,
): VerityHarnessMenusSnapshot {
    const modelOptions = referencesPreserve(previous.modelOptions, next.modelOptions);
    const effortOptions = referencesPreserve(previous.effortOptions, next.effortOptions);
    const permissionModeOptions = referencesPreserve(
        previous.permissionModeOptions,
        next.permissionModeOptions,
    );
    const serviceTierOptions = referencesPreserve(
        previous.serviceTierOptions,
        next.serviceTierOptions,
    );
    // The current row is usually one of the listed ones; it keeps that identity.
    const currentOption =
        next.currentOption === undefined
            ? undefined
            : (modelOptions.find((option) => deepEqual(option, next.currentOption)) ??
              (previous.currentOption !== undefined &&
              deepEqual(previous.currentOption, next.currentOption)
                  ? previous.currentOption
                  : next.currentOption));
    if (
        modelOptions === previous.modelOptions &&
        effortOptions === previous.effortOptions &&
        permissionModeOptions === previous.permissionModeOptions &&
        serviceTierOptions === previous.serviceTierOptions &&
        currentOption === previous.currentOption &&
        next.currentAccount === previous.currentAccount &&
        next.currentProviderId === previous.currentProviderId &&
        next.currentModelId === previous.currentModelId &&
        next.currentEffort === previous.currentEffort &&
        next.currentPermissionMode === previous.currentPermissionMode &&
        next.currentServiceTier === previous.currentServiceTier
    )
        return previous;
    return {
        ...next,
        modelOptions,
        effortOptions,
        permissionModeOptions,
        serviceTierOptions,
        ...(currentOption === undefined ? {} : { currentOption }),
    };
}

function currentOptionsUpdate<T extends { readonly current: boolean }>(
    options: readonly T[],
    current: (option: T) => boolean,
): readonly T[] {
    let changed = false;
    const next = options.map((option) => {
        const selected = current(option);
        if (option.current === selected) return option;
        changed = true;
        return { ...option, current: selected };
    });
    return changed ? next : options;
}

/** Reprojects one selection while touching only the option family whose current row changed. */
export function verityHarnessMenusSelectionProject(
    catalog: VerityHarnessModelCatalog,
    previous: VerityHarnessMenusSnapshot,
    selection: VerityHarnessSelection,
    remembered?: VerityHarnessModelEffortRemembered,
): VerityHarnessMenusSnapshot {
    if (
        previous.currentProviderId === selection.providerId &&
        previous.currentModelId === selection.modelId &&
        previous.currentEffort === selection.effort &&
        previous.currentPermissionMode === selection.permissionMode &&
        previous.currentServiceTier === selection.serviceTier
    )
        return previous;

    if (
        previous.currentProviderId !== selection.providerId ||
        previous.currentModelId !== selection.modelId
    )
        return verityHarnessMenusReferencesPreserve(
            previous,
            verityHarnessMenusDerive(catalog, selection, remembered),
        );

    return {
        ...previous,
        effortOptions:
            previous.currentEffort === selection.effort
                ? previous.effortOptions
                : currentOptionsUpdate(
                      previous.effortOptions,
                      (option) => option.level === selection.effort,
                  ),
        permissionModeOptions:
            previous.currentPermissionMode === selection.permissionMode
                ? previous.permissionModeOptions
                : currentOptionsUpdate(
                      previous.permissionModeOptions,
                      (option) => option.mode === selection.permissionMode,
                  ),
        serviceTierOptions:
            previous.currentServiceTier === selection.serviceTier
                ? previous.serviceTierOptions
                : currentOptionsUpdate(
                      previous.serviceTierOptions,
                      (option) => option.tier === (selection.serviceTier ?? null),
                  ),
        currentEffort: selection.effort,
        currentPermissionMode: selection.permissionMode,
        currentServiceTier: selection.serviceTier,
    };
}

export interface VerityHarnessMenusStore {
    get(): VerityHarnessMenusSnapshot;
    subscribe(listener: () => void): () => void;
    /** Private authoritative input: feed a fresh selection (e.g. from the chat snapshot). */
    menusSelectionUpdate(selection: VerityHarnessSelection): void;
}

export interface VerityHarnessMenusStoreOptions {
    readonly catalog: VerityHarnessModelCatalog;
    readonly selection: VerityHarnessSelection;
    readonly effortRemembered?: VerityHarnessModelEffortRemembered;
}

/**
 * A standalone picker-options store for a session's model/effort/permission/tier
 * choices. It is a pure derivation of catalog + selection: the owner feeds the
 * current selection through `menusSelectionUpdate`, so nothing is mirrored or
 * fetched here.
 */
export function verityHarnessMenusStoreCreate(
    options: VerityHarnessMenusStoreOptions,
): VerityHarnessMenusStore {
    const catalog = options.catalog;
    const store = createStore<VerityHarnessMenusSnapshot>()(() =>
        verityHarnessMenusDerive(catalog, options.selection, options.effortRemembered),
    );
    return {
        get: () => store.getState(),
        subscribe: (listener) => store.subscribe(listener),
        menusSelectionUpdate(selection) {
            const previous = store.getState();
            store.setState(
                verityHarnessMenusSelectionProject(
                    catalog,
                    previous,
                    selection,
                    options.effortRemembered,
                ),
                true,
            );
        },
    };
}
