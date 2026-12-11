import {
    verityHarnessAutoJoinSettingsCreate,
    type VerityHarnessAutoJoinSettingsSnapshot,
} from "./verityHarnessAutoJoinSettings.js";
import type { VerityHarnessUserSettingsSource } from "./verityHarnessUserSettings.js";

export { VERITY_HARNESS_SURFACE_AUTO_JOIN_PROTOCOL_VERSION } from "./verityHarnessAutoJoinSettings.js";

export type VerityHarnessSurfaceSettingsSnapshot = VerityHarnessAutoJoinSettingsSnapshot;

/** One authenticated person's Surface membership preference on one Verity Harness. */
export interface VerityHarnessSurfaceSettingsStore {
    get(): VerityHarnessSurfaceSettingsSnapshot;
    subscribe(listener: () => void): () => void;
    surfaceAutoJoinUpdate(enabled: boolean): void;
    [Symbol.dispose](): void;
}

export function verityHarnessSurfaceSettingsStoreCreate(
    source: VerityHarnessUserSettingsSource,
): VerityHarnessSurfaceSettingsStore {
    const store = verityHarnessAutoJoinSettingsCreate(source, "surfaces.autoJoin");
    return {
        get: store.get,
        subscribe: store.subscribe,
        surfaceAutoJoinUpdate: store.autoJoinUpdate,
        [Symbol.dispose]: store[Symbol.dispose],
    };
}
