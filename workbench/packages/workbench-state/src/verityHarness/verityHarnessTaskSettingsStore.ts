import {
    verityHarnessAutoJoinSettingsCreate,
    type VerityHarnessAutoJoinSettingsSnapshot,
} from "./verityHarnessAutoJoinSettings.js";
import type { VerityHarnessUserSettingsSource } from "./verityHarnessUserSettings.js";

export type VerityHarnessTaskSettingsSnapshot = VerityHarnessAutoJoinSettingsSnapshot;

/** One authenticated person's task membership preference on one Verity Harness. */
export interface VerityHarnessTaskSettingsStore {
    get(): VerityHarnessTaskSettingsSnapshot;
    subscribe(listener: () => void): () => void;
    taskAutoJoinUpdate(enabled: boolean): void;
    [Symbol.dispose](): void;
}

export function verityHarnessTaskSettingsStoreCreate(
    source: VerityHarnessUserSettingsSource,
): VerityHarnessTaskSettingsStore {
    const store = verityHarnessAutoJoinSettingsCreate(source, "tasks.autoJoin");
    return {
        get: store.get,
        subscribe: store.subscribe,
        taskAutoJoinUpdate: store.autoJoinUpdate,
        [Symbol.dispose]: store[Symbol.dispose],
    };
}
