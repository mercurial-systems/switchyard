import type { UserSettingValue } from "@verity-harness/client";
import type {
    VerityHarnessModelPreference,
    VerityHarnessModelPreferenceDocument,
    VerityHarnessModelPreferenceIdentity,
    VerityHarnessModelPreferencePersistence,
} from "./verityHarnessModelStore.js";
import { deepEqual } from "./verityHarnessSupport.js";
import {
    VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
    type VerityHarnessThinkingLevel,
    type VerityHarnessPermissionMode,
} from "./verityHarnessTypes.js";
import {
    verityHarnessUserSettingsCreate,
    type VerityHarnessUserSettingsPersistence,
    type VerityHarnessUserSettingsSource,
} from "./verityHarnessUserSettings.js";

// Independent defaults are separate LWW keys. Model IDs stay inside values, so
// arbitrary provider IDs and slash-containing model IDs need no key encoding.
const DEFAULT_MODEL = "workbench.model.default";
const DEFAULT_EFFORT = "workbench.model.effort";
const DEFAULT_ACCESS = "workbench.model.access";
const LAST_PICKED = "workbench.model.lastPicked";
const MEMORY = "workbench.model.memory";
const KEYS = new Set([DEFAULT_MODEL, DEFAULT_EFFORT, DEFAULT_ACCESS, LAST_PICKED, MEMORY]);
const EMPTY: VerityHarnessModelPreferenceDocument = {
    defaultEffort: VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
    defaultPermissionMode: "read_only",
    preferences: {},
};
const CONNECTION = "connection";

function object(value: unknown): Record<string, unknown> | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}
function effortParse(value: unknown): VerityHarnessThinkingLevel | undefined {
    switch (value) {
        case "off":
        case "on":
        case "minimal":
        case "low":
        case "medium":
        case "high":
        case "xhigh":
        case "max":
        case "ultra":
            return value;
        default:
            return undefined;
    }
}
function accessParse(value: unknown): VerityHarnessPermissionMode | undefined {
    switch (value) {
        // A remembered auto or full_access is above the engine's ceiling, so it is dropped.
        case "workspace_write":
        case "read_only":
            return value;
        default:
            return undefined;
    }
}
function identityParse(value: unknown): VerityHarnessModelPreferenceIdentity | undefined {
    const entry = object(value);
    if (
        !entry ||
        typeof entry["providerId"] !== "string" ||
        !entry["providerId"] ||
        typeof entry["modelId"] !== "string" ||
        !entry["modelId"]
    )
        return undefined;
    return {
        providerId: entry["providerId"],
        modelId: entry["modelId"],
    };
}
function documentParse(value: unknown): VerityHarnessModelPreferenceDocument {
    const entry = object(value);
    if (!entry) return EMPTY;
    const defaultSelection = identityParse(entry["defaultSelection"]);
    const lastPickedModel = identityParse(entry["lastPickedModel"]);
    // Legacy defaults embedded an effort in the model. Move that choice into
    // the separate effort field before import, where an existing daemon key wins.
    const defaultEffort =
        effortParse(object(entry["defaultSelection"])?.["effort"]) ??
        effortParse(entry["defaultEffort"]);
    const defaultPermissionMode = accessParse(entry["defaultPermissionMode"]);
    const preferences: Record<string, Record<string, VerityHarnessModelPreference>> = Object.create(
        null,
    );
    for (const [providerId, models] of Object.entries(object(entry["preferences"]) ?? {})) {
        const provider: Record<string, VerityHarnessModelPreference> = Object.create(null);
        for (const [modelId, raw] of Object.entries(object(models) ?? {})) {
            const preference = object(raw);
            if (!preference) continue;
            const effort = effortParse(preference["effort"]);
            const tier = preference["serviceTier"];
            provider[modelId] = {
                ...(effort ? { effort } : preference["effort"] === null ? { effort: null } : {}),
                ...(typeof tier === "string" || tier === null ? { serviceTier: tier } : {}),
            };
        }
        preferences[providerId] = provider;
    }
    return {
        ...(defaultSelection ? { defaultSelection } : {}),
        ...(lastPickedModel ? { lastPickedModel } : {}),
        defaultEffort: defaultEffort ?? VERITY_HARNESS_DEFAULT_THINKING_LEVEL,
        defaultPermissionMode: defaultPermissionMode ?? "read_only",
        preferences,
    };
}

/** Picker memory is capped at 256 entries and 48 KiB, below the daemon's 64 KiB value limit. */
function memoryValue(document: VerityHarnessModelPreferenceDocument): UserSettingValue {
    const entries: {
        providerId: string;
        modelId: string;
        effort?: VerityHarnessThinkingLevel | null;
        serviceTier?: string | null;
    }[] = [];
    let bytes = 2;
    const encoder = new TextEncoder();
    for (const [providerId, models] of Object.entries(document.preferences).reverse()) {
        for (const [modelId, preference] of Object.entries(models ?? {}).reverse()) {
            if (!preference) continue;
            const entry = { providerId, modelId, ...preference };
            const size = encoder.encode(JSON.stringify(entry)).length + 1;
            if (entries.length >= 256 || bytes + size > 48 * 1024) continue;
            entries.push(entry);
            bytes += size;
        }
    }
    return entries.length ? entries.reverse() : null;
}
function encode(
    document: VerityHarnessModelPreferenceDocument,
): ReadonlyMap<string, UserSettingValue> {
    return new Map<string, UserSettingValue>([
        [
            DEFAULT_MODEL,
            document.defaultSelection
                ? {
                      providerId: document.defaultSelection.providerId,
                      modelId: document.defaultSelection.modelId,
                  }
                : null,
        ],
        [
            DEFAULT_EFFORT,
            document.defaultEffort === VERITY_HARNESS_DEFAULT_THINKING_LEVEL
                ? null
                : (document.defaultEffort ?? null),
        ],
        [
            DEFAULT_ACCESS,
            document.defaultPermissionMode === "read_only"
                ? null
                : (document.defaultPermissionMode ?? null),
        ],
        [
            LAST_PICKED,
            document.lastPickedModel
                ? {
                      providerId: document.lastPickedModel.providerId,
                      modelId: document.lastPickedModel.modelId,
                  }
                : null,
        ],
        [MEMORY, memoryValue(document)],
    ]);
}
function decode(values: ReadonlyMap<string, UserSettingValue>): VerityHarnessModelPreferenceDocument {
    const preferences: Record<string, Record<string, VerityHarnessModelPreference>> = Object.create(
        null,
    );
    const memory = values.get(MEMORY);
    if (Array.isArray(memory))
        for (const raw of memory) {
            const identity = identityParse(raw),
                entry = object(raw);
            if (!identity || !entry) continue;
            const provider = preferences[identity.providerId] ?? Object.create(null);
            provider[identity.modelId] = entry;
            preferences[identity.providerId] = provider;
        }
    return documentParse({
        defaultSelection: identityParse(values.get(DEFAULT_MODEL)),
        defaultEffort: values.get(DEFAULT_EFFORT),
        defaultPermissionMode: values.get(DEFAULT_ACCESS),
        lastPickedModel: values.get(LAST_PICKED),
        preferences,
    });
}

/** A connection's typed preference adapter backed by the same driver as attention. Opens no transport. */
export function verityHarnessModelPreferencesOwnedCreate(options: {
    readonly legacy: VerityHarnessModelPreferencePersistence;
    readonly cache?: VerityHarnessUserSettingsPersistence;
    readonly now?: () => number;
}): {
    readonly preferences: VerityHarnessModelPreferencePersistence;
    readonly connectionFollow: (source: VerityHarnessUserSettingsSource) => () => void;
} {
    const driver = verityHarnessUserSettingsCreate<VerityHarnessModelPreferenceDocument>({
        empty: EMPTY,
        equal: deepEqual,
        keyAccept: (key) => KEYS.has(key),
        encode,
        decode,
        deviceParse: documentParse,
        deviceSerialize: (document) => document,
        now: options.now,
        persistence: {
            read: () =>
                options.cache?.read() ?? {
                    connections: { [CONNECTION]: { device: options.legacy.read() ?? EMPTY } },
                },
            write(document) {
                options.cache?.write(document);
                const connection = document.connections[CONNECTION];
                if (connection && connection.userSettings !== "supported")
                    options.legacy.write(documentParse(connection.device));
            },
        },
    });
    return {
        preferences: {
            read: () => driver.choicesRead(CONNECTION),
            write: (document) => driver.choicesUpdate(CONNECTION, documentParse(document)),
            subscribe: driver.subscribe,
        },
        connectionFollow: (source) => driver.connectionFollow(CONNECTION, source),
    };
}
