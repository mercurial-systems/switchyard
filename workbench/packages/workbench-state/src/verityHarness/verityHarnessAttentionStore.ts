import type { UserSettingValue } from "@verity-harness/client";
import type { UserError } from "../types.js";
import type { VerityHarnessBotId } from "./verityHarnessTypes.js";
import {
    verityHarnessUserSettingsCreate,
    type VerityHarnessUserSettingsSource,
} from "./verityHarnessUserSettings.js";

export type VerityHarnessCompletionSound = "always" | "focused" | "never";
/** Hidden bots are also excluded from counts and completion sounds. */
export type VerityHarnessBotAttention = "normal" | "muted" | "hidden";
export interface VerityHarnessAttentionConnection {
    readonly completionSound: VerityHarnessCompletionSound;
    readonly mutedBots: ReadonlySet<VerityHarnessBotId>;
    readonly hiddenBots: ReadonlySet<VerityHarnessBotId>;
    readonly saveError?: UserError;
}
export interface VerityHarnessAttentionSnapshot {
    readonly connections: ReadonlyMap<string, VerityHarnessAttentionConnection>;
}
export interface VerityHarnessAttentionSettingDocument {
    readonly key: string;
    readonly value: UserSettingValue;
    readonly updatedAt: number;
    readonly version: string;
}
export interface VerityHarnessAttentionWriteDocument {
    readonly key: string;
    readonly value: UserSettingValue;
    readonly updatedAt: number;
    readonly mutationId: string;
}
export interface VerityHarnessAttentionConnectionDocument {
    readonly completionSound: VerityHarnessCompletionSound;
    readonly mutedBots: readonly string[];
    readonly hiddenBots: readonly string[];
    readonly userSettings?: "supported" | "unsupported";
    readonly owner?: string | null;
    readonly settings?: readonly VerityHarnessAttentionSettingDocument[];
    readonly writes?: readonly VerityHarnessAttentionWriteDocument[];
}
export interface VerityHarnessAttentionDocument {
    readonly connections: Readonly<Record<string, VerityHarnessAttentionConnectionDocument>>;
}
export interface VerityHarnessAttentionPersistence {
    read(): VerityHarnessAttentionDocument | undefined;
    write(document: VerityHarnessAttentionDocument): void;
}
export interface VerityHarnessAttentionStore {
    get(): VerityHarnessAttentionSnapshot;
    subscribe(listener: () => void): () => void;
    completionSoundUpdate(connectionId: string, sound: VerityHarnessCompletionSound): void;
    botMutedUpdate(connectionId: string, botId: VerityHarnessBotId, muted: boolean): void;
    botHiddenUpdate(connectionId: string, botId: VerityHarnessBotId, hidden: boolean): void;
}
export type VerityHarnessAttentionSource = VerityHarnessUserSettingsSource;
export interface VerityHarnessAttentionStoreOptions {
    readonly persistence?: VerityHarnessAttentionPersistence;
    readonly now?: () => number;
}
const COMPLETION_SOUND_KEY = "workbench.completionSound";
const BOT_KEY_PREFIX = "workbench.bot.";
const NO_BOTS: ReadonlySet<VerityHarnessBotId> = new Set();
const CONNECTION_DEFAULT: VerityHarnessAttentionConnection = {
    completionSound: "always",
    mutedBots: NO_BOTS,
    hiddenBots: NO_BOTS,
};
const EMPTY_SNAPSHOT: VerityHarnessAttentionSnapshot = { connections: new Map() };

export function verityHarnessAttentionConnection(
    snapshot: VerityHarnessAttentionSnapshot,
    connectionId: string,
): VerityHarnessAttentionConnection {
    return snapshot.connections.get(connectionId) ?? CONNECTION_DEFAULT;
}
export function verityHarnessBotAttention(
    snapshot: VerityHarnessAttentionSnapshot,
    connectionId: string,
    botId: VerityHarnessBotId,
): VerityHarnessBotAttention {
    const connection = snapshot.connections.get(connectionId);
    if (connection?.hiddenBots.has(botId)) return "hidden";
    return connection?.mutedBots.has(botId) ? "muted" : "normal";
}
type Choices = Omit<VerityHarnessAttentionConnection, "saveError">;
function attentionKey(key: string): boolean {
    return (
        key === COMPLETION_SOUND_KEY ||
        (key.startsWith(BOT_KEY_PREFIX) && key.length > BOT_KEY_PREFIX.length)
    );
}
function botKey(botId: VerityHarnessBotId): string {
    return `${BOT_KEY_PREFIX}${botId}`;
}
function completionSoundParse(value: unknown): VerityHarnessCompletionSound {
    return value === "focused" || value === "never" ? value : "always";
}
function completionSoundValue(sound: VerityHarnessCompletionSound): UserSettingValue {
    return sound === "always" ? null : sound;
}
function botValue(muted: boolean, hidden: boolean): UserSettingValue {
    return muted || hidden ? { muted, hidden } : null;
}
function botIdsParse(value: unknown): ReadonlySet<VerityHarnessBotId> {
    if (!Array.isArray(value)) return NO_BOTS;
    const ids = new Set<VerityHarnessBotId>();
    for (const id of value)
        if (typeof id === "string" && id.length > 0) ids.add(id as VerityHarnessBotId);
    return ids.size === 0 ? NO_BOTS : ids;
}
function setsEqual<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
    if (left.size !== right.size) return false;
    for (const value of left) if (!right.has(value)) return false;
    return true;
}
function choicesEqual(left: Choices, right: Choices): boolean {
    return (
        left.completionSound === right.completionSound &&
        setsEqual(left.mutedBots, right.mutedBots) &&
        setsEqual(left.hiddenBots, right.hiddenBots)
    );
}
function choicesParse(value: unknown): Choices {
    const stored =
        typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
    return {
        completionSound: completionSoundParse(stored["completionSound"]),
        mutedBots: botIdsParse(stored["mutedBots"]),
        hiddenBots: botIdsParse(stored["hiddenBots"]),
    };
}
function choicesOfValues(values: ReadonlyMap<string, UserSettingValue>): Choices {
    const mutedBots = new Set<VerityHarnessBotId>(),
        hiddenBots = new Set<VerityHarnessBotId>();
    for (const [key, value] of values) {
        if (
            !key.startsWith(BOT_KEY_PREFIX) ||
            typeof value !== "object" ||
            value === null ||
            Array.isArray(value)
        )
            continue;
        const botId = key.slice(BOT_KEY_PREFIX.length) as VerityHarnessBotId;
        if (value["muted"] === true) mutedBots.add(botId);
        if (value["hidden"] === true) hiddenBots.add(botId);
    }
    return {
        completionSound: completionSoundParse(values.get(COMPLETION_SOUND_KEY)),
        mutedBots,
        hiddenBots,
    };
}

/** Each daemon owns the person's choices. The device record preserves the existing cache format and old-daemon fallback. */
export function verityHarnessAttentionStoreOwnedCreate(options: VerityHarnessAttentionStoreOptions = {}) {
    const driver = verityHarnessUserSettingsCreate<Choices>({
        empty: CONNECTION_DEFAULT,
        equal: choicesEqual,
        keyAccept: attentionKey,
        decode: choicesOfValues,
        encode(choices) {
            const values = new Map<string, UserSettingValue>([
                [COMPLETION_SOUND_KEY, completionSoundValue(choices.completionSound)],
            ]);
            for (const botId of new Set([...choices.mutedBots, ...choices.hiddenBots]))
                values.set(
                    botKey(botId),
                    botValue(choices.mutedBots.has(botId), choices.hiddenBots.has(botId)),
                );
            return values;
        },
        deviceParse: choicesParse,
        deviceSerialize: (choices) => ({
            completionSound: choices.completionSound,
            mutedBots: [...choices.mutedBots],
            hiddenBots: [...choices.hiddenBots],
        }),
        now: options.now,
        persistence: options.persistence
            ? {
                  read() {
                      const document = options.persistence?.read();
                      if (!document) return undefined;
                      return {
                          connections: Object.fromEntries(
                              Object.entries(document.connections).map(([id, entry]) => [
                                  id,
                                  { ...entry, device: entry },
                              ]),
                          ),
                      };
                  },
                  write(document) {
                      options.persistence?.write({
                          connections: Object.fromEntries(
                              Object.entries(document.connections).map(([id, entry]) => {
                                  const { device, ...record } = entry;
                                  const choices = choicesParse(device);
                                  return [
                                      id,
                                      {
                                          ...record,
                                          completionSound: choices.completionSound,
                                          mutedBots: [...choices.mutedBots],
                                          hiddenBots: [...choices.hiddenBots],
                                      },
                                  ];
                              }),
                          ),
                      });
                  },
              }
            : undefined,
    });
    let previous: ReturnType<typeof driver.get> | undefined;
    let snapshot: VerityHarnessAttentionSnapshot = EMPTY_SNAPSHOT;
    const get = (): VerityHarnessAttentionSnapshot => {
        const current = driver.get();
        if (current !== previous) {
            previous = current;
            const connections = new Map<string, VerityHarnessAttentionConnection>();
            for (const [id, entry] of current.connections) {
                const prior = snapshot.connections.get(id);
                connections.set(
                    id,
                    prior &&
                        prior.saveError === entry.saveError &&
                        choicesEqual(prior, entry.choices)
                        ? prior
                        : entry.saveError
                          ? { ...entry.choices, saveError: entry.saveError }
                          : entry.choices,
                );
            }
            snapshot = { connections };
        }
        return snapshot;
    };
    const store: VerityHarnessAttentionStore = {
        get,
        subscribe: driver.subscribe,
        completionSoundUpdate(connectionId, completionSound) {
            driver.choicesUpdate(connectionId, {
                ...driver.choicesRead(connectionId),
                completionSound,
            });
        },
        botMutedUpdate(connectionId, botId, muted) {
            const current = driver.choicesRead(connectionId);
            driver.choicesUpdate(connectionId, {
                ...current,
                mutedBots: botIdsWith(current.mutedBots, botId, muted),
            });
        },
        botHiddenUpdate(connectionId, botId, hidden) {
            const current = driver.choicesRead(connectionId);
            driver.choicesUpdate(connectionId, {
                ...current,
                hiddenBots: botIdsWith(current.hiddenBots, botId, hidden),
            });
        },
    };
    return { store, connectionFollow: driver.connectionFollow };
}
function botIdsWith(
    ids: ReadonlySet<VerityHarnessBotId>,
    botId: VerityHarnessBotId,
    included: boolean,
): ReadonlySet<VerityHarnessBotId> {
    if (ids.has(botId) === included) return ids;
    const next = new Set(ids);
    if (included) next.add(botId);
    else next.delete(botId);
    return next.size === 0 ? NO_BOTS : next;
}
export function verityHarnessAttentionStoreCreate(
    options?: VerityHarnessAttentionStoreOptions,
): VerityHarnessAttentionStore {
    return verityHarnessAttentionStoreOwnedCreate(options).store;
}
export const verityHarnessAttentionStoreNoop: VerityHarnessAttentionStore = {
    get: () => EMPTY_SNAPSHOT,
    subscribe: () => () => undefined,
    completionSoundUpdate: () => undefined,
    botMutedUpdate: () => undefined,
    botHiddenUpdate: () => undefined,
};
