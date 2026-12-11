import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { UserError } from "../types.js";
import { verityHarnessMenusDerive } from "./verityHarnessMenusStore.js";
import { verityHarnessModelCatalogProject } from "./verityHarnessProject.js";
import { deepEqual } from "./verityHarnessSupport.js";
import {
    verityHarnessSelectionModelUpdate,
    verityHarnessSessionSelectionDefault,
} from "./verityHarnessSessionDraftStore.js";
import type {
    VerityHarnessMenusSnapshot,
    VerityHarnessModelCatalog,
    VerityHarnessSelection,
} from "./verityHarnessTypes.js";
import type {
    VerityHarnessModelSelection,
    VerityHarnessPermissionMode,
    VerityHarnessServiceTier,
    VerityHarnessThinkingLevel,
} from "./verityHarnessTypes.js";

export interface VerityHarnessModelPreference {
    readonly effort?: VerityHarnessThinkingLevel | null;
    readonly serviceTier?: VerityHarnessServiceTier | null;
}

export interface VerityHarnessModelPreferences {
    readonly [providerId: string]:
        | {
              readonly [modelId: string]: VerityHarnessModelPreference | undefined;
          }
        | undefined;
}

export interface VerityHarnessModelPreferenceIdentity {
    readonly providerId: string;
    readonly modelId: string;
}

export interface VerityHarnessModelPreferenceDefault extends VerityHarnessModelPreferenceIdentity {
    readonly effort?: VerityHarnessThinkingLevel;
}

/** One person's model choices on this Verity Harness, supplied by its preference authority. */
export interface VerityHarnessModelPreferenceDocument {
    readonly defaultSelection?: VerityHarnessModelPreferenceDefault;
    /** Reasoning level configured for new sessions before a model-specific fallback. */
    readonly defaultEffort?: VerityHarnessThinkingLevel;
    /** Access mode configured for a new session, independent of its model. */
    readonly defaultPermissionMode?: VerityHarnessPermissionMode;
    readonly lastPickedModel?: VerityHarnessModelPreferenceIdentity;
    readonly preferences: VerityHarnessModelPreferences;
}

export interface VerityHarnessModelPreferencePersistence {
    read(): VerityHarnessModelPreferenceDocument | undefined;
    write(document: VerityHarnessModelPreferenceDocument): void;
    /** Reports a replacement written through another store sharing this host document. */
    subscribe?(listener: () => void): () => void;
}

export type VerityHarnessModelStoreSnapshot =
    | { readonly type: "loading" }
    | { readonly type: "error"; readonly error: UserError }
    | {
          readonly type: "ready";
          readonly catalog: VerityHarnessModelCatalog;
          readonly defaultSelection: VerityHarnessSelection;
          readonly lastUsedSelection: VerityHarnessSelection;
          readonly menus: VerityHarnessMenusSnapshot;
      };

export type VerityHarnessModelStoreReadySnapshot = Extract<
    VerityHarnessModelStoreSnapshot,
    { type: "ready" }
>;

/**
 * One daemon connection's model authority. It loads the catalog, keeps it
 * current with the daemon's configuration for the rest of the connection —
 * across `config.updated` and a replacement daemon alike — exposes model
 * capabilities/defaults, and retains the complete selection most recently
 * chosen anywhere in that connection.
 */
export interface VerityHarnessModelStore {
    get(): VerityHarnessModelStoreSnapshot;
    subscribe(listener: () => void): () => void;
    /** Loads or joins the one in-flight catalog request. A failed explicit retry starts anew. */
    load(): Promise<VerityHarnessModelStoreReadySnapshot>;
    /**
     * Replaces the catalog with one the daemon has just confirmed elsewhere.
     *
     * Enabling or disabling a provider changes what this machine offers, and the
     * daemon answers that change with its whole configuration. This is that
     * answer arriving, not a selection anyone made, so it replaces the catalog
     * and re-derives the defaults from it without touching what was last used.
     */
    catalogChanged(catalog: VerityHarnessModelCatalog): void;
    /** Records a user-selected model/effort/access/tier as the next-session default. */
    selectionUsed(selection: VerityHarnessSelection): void;
    /** Selects a model with that model's last locally remembered effort and speed. */
    modelSelect(current: VerityHarnessSelection, input: VerityHarnessModelSelection): VerityHarnessSelection;
    /** The effort last chosen for a model on a provider, when this machine remembers one. */
    effortRemembered(providerId: string, modelId: string): VerityHarnessThinkingLevel | undefined;
    [Symbol.dispose](): void;
}

export interface VerityHarnessModelStoreOptions {
    readonly catalogRead: () => Promise<VerityHarnessModelCatalog>;
    /**
     * The catalog of the configuration the connection already holds, when it holds a current
     * one. The first `load()` adopts it instead of reading the configuration again: the
     * bootstrap that started the connection carried it.
     */
    readonly catalogCurrent?: () => VerityHarnessModelCatalog | undefined;
    /**
     * The connection's authoritative input, followed from the first `load()`.
     * A bootstrap — including the one taken after a replacement daemon starts
     * answering — carries the configuration and replaces the catalog outright;
     * `config.updated` carries none, so it reads the catalog again.
     */
    readonly sync?: VerityHarnessSync;
    readonly preferencePersistence?: VerityHarnessModelPreferencePersistence;
}

/**
 * Waits before each re-read of a catalog whose last read failed. Bounded: past
 * the last one, the next reconnect or configuration announcement asks again.
 */
const CATALOG_RETRY_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 16_000];

/**
 * The catalog read's failure as something a surface can show, without losing
 * what actually refused.
 *
 * The cause travels because a refusal carries meaning its sentence does not: a
 * daemon answering "this route is not shared" is a machine deliberately keeping
 * its work to itself, and a caller telling that apart from a broken one reads
 * the original rather than parsing this wording.
 */
function modelError(error: unknown): UserError {
    if (error instanceof UserError) return error;
    return new UserError(
        error instanceof Error ? error.message : "Could not load Verity Harness models.",
        undefined,
        error,
    );
}

/** Creates the daemon-lifetime model store without opening transport work. */
export function verityHarnessModelStoreCreate(
    options: VerityHarnessModelStoreOptions,
): VerityHarnessModelStore {
    const listeners = new Set<() => void>();
    let snapshot: VerityHarnessModelStoreSnapshot = { type: "loading" };
    let loadPromise: Promise<VerityHarnessModelStoreReadySnapshot> | undefined;
    let document: VerityHarnessModelPreferenceDocument = { preferences: {} };
    let preferences = document.preferences;
    let preferenceUnsubscribe: (() => void) | undefined;
    let writingPreferences = false;
    const effortRemembered = (providerId: string, modelId: string) =>
        preferences[providerId]?.[modelId]?.effort ?? undefined;

    const publish = (next: VerityHarnessModelStoreSnapshot): void => {
        snapshot = next;
        for (const listener of listeners) listener();
    };

    const preferencesReconcile = (): void => {
        if (writingPreferences) return;
        document = options.preferencePersistence?.read() ?? { preferences: {} };
        preferences = document.preferences;
        if (snapshot.type !== "ready") return;
        const selections = selectionsFromDocument(snapshot.catalog, document, snapshot);
        publish({
            ...snapshot,
            ...selections,
            menus: verityHarnessMenusDerive(
                snapshot.catalog,
                selections.lastUsedSelection,
                effortRemembered,
            ),
        });
    };

    /**
     * Makes `catalog` the one this store answers with. An identical catalog is
     * not a change: keeping the old reference is what lets every picker and
     * chat that derived from it stand still.
     */
    const catalogAdopt = (catalog: VerityHarnessModelCatalog): VerityHarnessModelStoreReadySnapshot => {
        if (snapshot.type === "ready" && deepEqual(snapshot.catalog, catalog)) return snapshot;
        const selections = selectionsFromDocument(
            catalog,
            document,
            snapshot.type === "ready" ? snapshot : undefined,
        );
        const ready: VerityHarnessModelStoreReadySnapshot = {
            type: "ready",
            catalog,
            ...selections,
            menus: verityHarnessMenusDerive(catalog, selections.lastUsedSelection, effortRemembered),
        };
        publish(ready);
        return ready;
    };

    // Every source of a catalog takes the next number, and only the newest may
    // land: a read that was already in flight when the daemon changed its
    // configuration answers with what it was before.
    let catalogGeneration = 0;
    // A re-read failed. The last confirmed catalog stays on screen while the
    // read is retried on a bounded backoff; past that, the next reconnect or
    // configuration announcement asks again.
    let catalogReadFailed = false;
    let catalogRetry: ReturnType<typeof setTimeout> | undefined;
    let follow: AbortController | undefined;
    let disposed = false;

    const catalogRetryCancel = (): void => {
        if (catalogRetry !== undefined) clearTimeout(catalogRetry);
        catalogRetry = undefined;
    };

    const catalogReload = (signal: AbortSignal, attempt = 0): void => {
        catalogRetryCancel();
        const generation = ++catalogGeneration;
        void options.catalogRead().then(
            (catalog) => {
                if (signal.aborted || generation !== catalogGeneration) return;
                catalogReadFailed = false;
                catalogAdopt(catalog);
            },
            () => {
                if (signal.aborted || generation !== catalogGeneration) return;
                catalogReadFailed = true;
                const delay = CATALOG_RETRY_MS[attempt];
                if (delay === undefined) return;
                catalogRetry = setTimeout(() => {
                    catalogRetry = undefined;
                    if (!signal.aborted) catalogReload(signal, attempt + 1);
                }, delay);
            },
        );
    };

    /**
     * Follows the daemon's configuration for the rest of this store's life.
     * Installed before the first read is sent, so nothing the daemon announces
     * after that read began can be missed.
     */
    const followStart = (): void => {
        const sync = options.sync;
        if (!sync || follow || disposed) return;
        const active = new AbortController();
        follow = active;
        void (async () => {
            let greeted = false;
            for await (const input of sync.follow({
                signal: active.signal,
                events: ["config.updated"],
            })) {
                const greeting = !greeted;
                greeted = true;
                if (input.kind === "error") continue;
                if (input.kind === "bootstrap") {
                    catalogRetryCancel();
                    ++catalogGeneration;
                    catalogReadFailed = false;
                    catalogAdopt(verityHarnessModelCatalogProject(input.bootstrap.config));
                } else if (input.kind === "reconcile") {
                    // The first load was sent, or answered from the connection's
                    // current configuration, after this subscription was
                    // installed, so it already answers for everything before.
                    if (!greeting && !loadPromise) catalogReload(active.signal);
                } else if (
                    (input.update.kind === "connected" && catalogReadFailed) ||
                    (input.update.kind === "event" && input.update.event.type === "config.updated")
                )
                    catalogReload(active.signal);
            }
        })().catch(() => undefined);
    };

    return {
        get: () => snapshot,
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        load() {
            document = options.preferencePersistence?.read() ?? document;
            preferences = document.preferences;
            preferenceUnsubscribe ??=
                options.preferencePersistence?.subscribe?.(preferencesReconcile);
            if (snapshot.type === "ready") return Promise.resolve(snapshot);
            if (loadPromise) return loadPromise;
            if (snapshot.type === "error") publish({ type: "loading" });
            followStart();
            const current = options.catalogCurrent?.();
            if (current !== undefined) {
                ++catalogGeneration;
                return Promise.resolve(catalogAdopt(current));
            }
            const generation = ++catalogGeneration;
            loadPromise = options.catalogRead().then(
                (catalog) => {
                    loadPromise = undefined;
                    // A disposed store publishes nothing; its connection is gone.
                    if (disposed) throw new UserError("This Verity Harness connection is closed.");
                    // A newer catalog already arrived while this read was out.
                    if (generation !== catalogGeneration && snapshot.type === "ready")
                        return snapshot;
                    document = options.preferencePersistence?.read() ?? document;
                    preferences = document.preferences;
                    catalogAdopt(catalog);
                    return snapshot as VerityHarnessModelStoreReadySnapshot;
                },
                (error: unknown) => {
                    loadPromise = undefined;
                    if (disposed) throw modelError(error);
                    if (snapshot.type === "ready") return snapshot;
                    const failure = modelError(error);
                    publish({ type: "error", error: failure });
                    throw failure;
                },
            );
            return loadPromise;
        },
        catalogChanged(catalog) {
            if (disposed) return;
            catalogRetryCancel();
            ++catalogGeneration;
            catalogAdopt(catalog);
        },
        selectionUsed(selection) {
            if (snapshot.type !== "ready") return;
            const provider = { ...preferences[selection.providerId] };
            // Reinsert the selected entry so bounded picker memory retains recent choices.
            delete provider[selection.modelId];
            const remainingProviders = { ...preferences };
            delete remainingProviders[selection.providerId];
            preferences = {
                ...remainingProviders,
                [selection.providerId]: {
                    ...provider,
                    [selection.modelId]: {
                        effort: selection.effort ?? null,
                        serviceTier: selection.serviceTier ?? null,
                    },
                },
            };
            document = {
                ...document,
                lastPickedModel: {
                    providerId: selection.providerId,
                    modelId: selection.modelId,
                },
                preferences,
            };
            writingPreferences = true;
            try {
                options.preferencePersistence?.write(document);
                document = options.preferencePersistence?.read() ?? document;
                preferences = document.preferences;
            } finally {
                writingPreferences = false;
            }
            publish({
                ...snapshot,
                lastUsedSelection: selection,
                menus: verityHarnessMenusDerive(snapshot.catalog, selection, effortRemembered),
            });
        },
        modelSelect(current, input) {
            if (snapshot.type !== "ready")
                return verityHarnessSelectionModelUpdateWithoutPreferences(snapshot, current, input);
            const selected = verityHarnessSelectionModelUpdateWithoutPreferences(
                snapshot,
                current,
                input,
            );
            const preference = preferences[selected.providerId]?.[selected.modelId];
            const provider = snapshot.catalog.providers.find(
                (candidate) => candidate.id === selected.providerId,
            );
            const model = provider?.models.find((candidate) => candidate.id === selected.modelId);
            // An effort named with the model is a choice, not a gap to fill from memory.
            const effort =
                input.effort === undefined &&
                preference?.effort &&
                model?.thinkingLevels.includes(preference.effort)
                    ? preference.effort
                    : selected.effort;
            // A revoked remembered tier resets to the agent's default; only absent memory carries over.
            const serviceTier =
                preference?.serviceTier === undefined
                    ? selected.serviceTier
                    : provider?.disabledReason === undefined &&
                        model?.serviceTierOptions.some(
                            (option) => option.id === preference.serviceTier,
                        )
                      ? (preference.serviceTier ?? undefined)
                      : undefined;
            return {
                providerId: selected.providerId,
                modelId: selected.modelId,
                ...(effort !== undefined ? { effort } : {}),
                permissionMode: selected.permissionMode,
                ...(serviceTier !== undefined ? { serviceTier } : {}),
            };
        },
        effortRemembered,
        [Symbol.dispose]() {
            disposed = true;
            catalogRetryCancel();
            follow?.abort();
            follow = undefined;
            preferenceUnsubscribe?.();
            listeners.clear();
        },
    };
}

function selectionsFromDocument(
    catalog: VerityHarnessModelCatalog,
    document: VerityHarnessModelPreferenceDocument,
    current?: VerityHarnessModelStoreReadySnapshot,
): Pick<VerityHarnessModelStoreReadySnapshot, "defaultSelection" | "lastUsedSelection"> {
    const catalogDefault = verityHarnessSessionSelectionDefault(catalog);
    const catalogDefaultModel = catalog.providers
        .find((provider) => provider.id === catalogDefault.providerId)
        ?.models.find((model) => model.id === catalogDefault.modelId);
    const catalogDefaultEffort =
        document.defaultEffort &&
        catalogDefaultModel?.thinkingLevels.includes(document.defaultEffort)
            ? document.defaultEffort
            : catalogDefault.effort;
    const defaultPermissionMode = document.defaultPermissionMode ?? catalogDefault.permissionMode;
    const catalogSelection = {
        ...catalogDefault,
        ...(catalogDefaultEffort !== undefined ? { effort: catalogDefaultEffort } : {}),
        permissionMode: defaultPermissionMode,
    };
    const defaultSelection =
        preferenceSelection(
            catalog,
            document.defaultSelection,
            document.preferences,
            defaultPermissionMode,
            document.defaultEffort,
        ) ?? catalogSelection;
    const lastUsedSelection =
        preferenceSelection(
            catalog,
            document.lastPickedModel,
            document.preferences,
            document.defaultPermissionMode ??
                current?.lastUsedSelection.permissionMode ??
                defaultSelection.permissionMode,
        ) ?? defaultSelection;
    return { defaultSelection, lastUsedSelection };
}

function preferenceSelection(
    catalog: VerityHarnessModelCatalog,
    identity: VerityHarnessModelPreferenceIdentity | undefined,
    preferences: VerityHarnessModelPreferences,
    permissionMode: VerityHarnessSelection["permissionMode"],
    defaultEffort?: VerityHarnessThinkingLevel,
): VerityHarnessSelection | undefined {
    if (!identity) return undefined;
    const provider = catalog.providers.find((candidate) => candidate.id === identity.providerId);
    const model = provider?.models.find((candidate) => candidate.id === identity.modelId);
    if (!provider || provider.disabledReason !== undefined || provider.hidden || !model)
        return undefined;
    const candidateEffort =
        "effort" in identity ? (identity as VerityHarnessModelPreferenceDefault).effort : undefined;
    const explicitEffort =
        candidateEffort && model.thinkingLevels.includes(candidateEffort)
            ? candidateEffort
            : undefined;
    const preference = preferences[identity.providerId]?.[identity.modelId];
    const rememberedEffort =
        preference?.effort && model.thinkingLevels.includes(preference.effort)
            ? preference.effort
            : undefined;
    const supportedDefaultEffort =
        defaultEffort && model.thinkingLevels.includes(defaultEffort) ? defaultEffort : undefined;
    const serviceTier =
        preference?.serviceTier != null &&
        model.serviceTierOptions.some((option) => option.id === preference.serviceTier)
            ? preference.serviceTier
            : undefined;
    return {
        providerId: identity.providerId,
        modelId: identity.modelId,
        effort:
            explicitEffort ??
            supportedDefaultEffort ??
            rememberedEffort ??
            model.defaultThinkingLevel,
        permissionMode,
        ...(serviceTier !== undefined ? { serviceTier } : {}),
    };
}

function verityHarnessSelectionModelUpdateWithoutPreferences(
    snapshot: VerityHarnessModelStoreSnapshot,
    current: VerityHarnessSelection,
    input: VerityHarnessModelSelection,
): VerityHarnessSelection {
    if (snapshot.type !== "ready") return current;
    return verityHarnessSelectionModelUpdate(snapshot.catalog, current, input);
}
