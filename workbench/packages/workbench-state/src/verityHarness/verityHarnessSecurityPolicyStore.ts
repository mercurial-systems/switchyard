import type { VerityHarnessClient } from "@verity-harness/client";
import {
    verityHarnessGlobalDocumentStoreCreate,
    type VerityHarnessGlobalDocumentSnapshot,
    type VerityHarnessGlobalDocumentStore,
} from "./verityHarnessInstructionsStore.js";

/** How much security policy text one Verity Harness will keep in its global `SECURITY.md`. */
export const VERITY_HARNESS_SECURITY_POLICY_MAX_BYTES = 32 * 1024;

export type VerityHarnessSecurityPolicySnapshot = VerityHarnessGlobalDocumentSnapshot;
export type VerityHarnessSecurityPolicyStore = VerityHarnessGlobalDocumentStore;

export interface VerityHarnessSecurityPolicyStoreDeps {
    readonly client: Pick<VerityHarnessClient, "getSecurityPolicy" | "putSecurityPolicy">;
}

/** Creates the editor store for the policy used when this Verity Harness reviews permission requests. */
export function verityHarnessSecurityPolicyStoreCreate(
    deps: VerityHarnessSecurityPolicyStoreDeps,
): VerityHarnessSecurityPolicyStore {
    return verityHarnessGlobalDocumentStoreCreate({
        read: async (signal) => (await deps.client.getSecurityPolicy({ signal })).policy,
        write: async (value) => (await deps.client.putSecurityPolicy(value)).policy,
    });
}
