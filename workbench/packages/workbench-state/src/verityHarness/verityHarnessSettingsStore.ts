import {
    VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
    type VerityHarnessPermissionMode,
    type VerityHarnessThinkingLevel,
} from "./verityHarnessTypes.js";
import type { VerityHarnessModelPreferenceDocument } from "./verityHarnessModelStore.js";

declare const verityHarnessModelKeyBrand: unique symbol;

/**
 * One model inside one provider, as `${providerId}:${modelId}`. The catalog
 * reuses a model id across providers, so neither half identifies a row on its
 * own and a plain string would silently address the wrong provider's copy.
 */
export type VerityHarnessModelKey = string & { readonly [verityHarnessModelKeyBrand]: true };

export function verityHarnessModelKey(providerId: string, modelId: string): VerityHarnessModelKey {
    return `${providerId}:${modelId}` as VerityHarnessModelKey;
}

/**
 * Where a clicked web link opens: the browser tab in the panel beside the
 * conversation, or the machine's own browser.
 */
export type VerityHarnessLinkOpenPlacement = "panel" | "browser";

export interface VerityHarnessSettingsSnapshot {
    /** Unset until the reader picks a model; the catalog's own default stands in. */
    readonly defaultProviderId?: string;
    readonly defaultModelId?: string;
    readonly defaultEffort: VerityHarnessThinkingLevel;
    /** Access granted to a new session before its composer overrides the choice. */
    readonly defaultPermissionMode: VerityHarnessPermissionMode;
    /** Where a plain click on a web link goes. A link's own menu can still choose either. */
    readonly linkOpenPlacement: VerityHarnessLinkOpenPlacement;
    /** Explicit machine-local opt-in to preview Desktop and Verity Harness releases. */
    readonly previewUpdatesEnabled: boolean;
    /** Models switched off for this workspace. Absent from the set means enabled. */
    readonly disabledModels: ReadonlySet<VerityHarnessModelKey>;
}

/**
 * The local workspace's own preferences: which model a new session starts on and
 * which of the catalog's models the pickers are allowed to offer. It is the
 * reader's selection, not the daemon's. The concrete store stays memory-only;
 * its desktop host may seed it from local configuration and persist notifications
 * without turning those choices into server-confirmed state.
 */
export interface VerityHarnessSettingsStore {
    get(): VerityHarnessSettingsSnapshot;
    subscribe(listener: () => void): () => void;
    /** Chooses the model a new session starts on, together with its provider. */
    defaultModelUpdate(providerId: string, modelId: string): void;
    defaultEffortUpdate(effort: VerityHarnessThinkingLevel): void;
    defaultPermissionModeUpdate(mode: VerityHarnessPermissionMode): void;
    linkOpenPlacementUpdate(placement: VerityHarnessLinkOpenPlacement): void;
    previewUpdatesUpdate(enabled: boolean): void;
    /** Offers or withholds one model in the session pickers. */
    modelEnabledUpdate(key: VerityHarnessModelKey, enabled: boolean): void;
}

const EMPTY_DISABLED: ReadonlySet<VerityHarnessModelKey> = new Set<VerityHarnessModelKey>();

export interface VerityHarnessSettingsInitial {
    readonly defaultProviderId?: string;
    readonly defaultModelId?: string;
    readonly defaultEffort?: VerityHarnessThinkingLevel;
    readonly defaultPermissionMode?: VerityHarnessPermissionMode;
    readonly linkOpenPlacement?: VerityHarnessLinkOpenPlacement;
    readonly previewUpdatesEnabled?: boolean;
}

/** Creates the workspace-lifetime preference store; it opens no transport or timers. */
export function verityHarnessSettingsStoreCreate(
    initial: VerityHarnessSettingsInitial = {},
): VerityHarnessSettingsStore {
    return verityHarnessSettingsStoreOwnedCreate(initial).store;
}

/** The owner alone can deliver authoritative model preferences without expressing local intent. */
export function verityHarnessSettingsStoreOwnedCreate(initial: VerityHarnessSettingsInitial = {}) {
    const listeners = new Set<() => void>();
    let snapshot: VerityHarnessSettingsSnapshot = {
        ...initial,
        defaultEffort: initial.defaultEffort ?? VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
        defaultPermissionMode: initial.defaultPermissionMode ?? "read_only",
        linkOpenPlacement: initial.linkOpenPlacement ?? "panel",
        previewUpdatesEnabled: initial.previewUpdatesEnabled ?? false,
        disabledModels: EMPTY_DISABLED,
    };

    const publish = (next: VerityHarnessSettingsSnapshot): void => {
        snapshot = next;
        for (const listener of listeners) listener();
    };

    const store: VerityHarnessSettingsStore = {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        defaultModelUpdate(providerId, modelId) {
            if (snapshot.defaultProviderId === providerId && snapshot.defaultModelId === modelId)
                return;
            publish({ ...snapshot, defaultProviderId: providerId, defaultModelId: modelId });
        },
        defaultEffortUpdate(effort) {
            if (snapshot.defaultEffort === effort) return;
            publish({ ...snapshot, defaultEffort: effort });
        },
        defaultPermissionModeUpdate(mode) {
            if (snapshot.defaultPermissionMode === mode) return;
            publish({ ...snapshot, defaultPermissionMode: mode });
        },
        linkOpenPlacementUpdate(placement) {
            if (snapshot.linkOpenPlacement === placement) return;
            publish({ ...snapshot, linkOpenPlacement: placement });
        },
        modelEnabledUpdate(key, enabled) {
            if (snapshot.disabledModels.has(key) === !enabled) return;
            const disabledModels = new Set(snapshot.disabledModels);
            if (enabled) disabledModels.delete(key);
            else disabledModels.add(key);
            publish({ ...snapshot, disabledModels });
        },
        previewUpdatesUpdate(enabled) {
            if (snapshot.previewUpdatesEnabled === enabled) return;
            publish({ ...snapshot, previewUpdatesEnabled: enabled });
        },
    };
    return {
        store,
        modelPreferencesChanged(document: VerityHarnessModelPreferenceDocument): void {
            const defaultProviderId = document.defaultSelection?.providerId;
            const defaultModelId = document.defaultSelection?.modelId;
            const defaultEffort = document.defaultEffort ?? VERITY_HARNESS_DEFAULT_THINKING_LEVEL;
            const defaultPermissionMode = document.defaultPermissionMode ?? "read_only";
            if (
                snapshot.defaultProviderId === defaultProviderId &&
                snapshot.defaultModelId === defaultModelId &&
                snapshot.defaultEffort === defaultEffort &&
                snapshot.defaultPermissionMode === defaultPermissionMode
            )
                return;
            publish({
                ...snapshot,
                defaultProviderId,
                defaultModelId,
                defaultEffort,
                defaultPermissionMode,
            });
        },
    };
}
