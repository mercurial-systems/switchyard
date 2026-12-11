import type { VerityHarnessClient, VerityIntegration } from "@verity-harness/client";
import {
    verityHarnessMobileConnectorStoreNoop,
    type VerityHarnessMobileConnectorStore,
} from "../verityHarness/verityHarnessMobileConnectorStore.js";
import { verityHarnessUserError } from "../verityHarness/verityHarnessSupport.js";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { verityHarnessSyncRead } from "../verityHarnessConnection/verityHarnessSyncRead.js";
import { workbenchMobileOnboardingStoreCreate } from "./workbenchMobileOnboardingStore.js";

export type VerityMobileLinkPhase =
    | { readonly kind: "checking" }
    | { readonly kind: "pairing"; readonly data: string; readonly expiresAt: number }
    | { readonly kind: "failed"; readonly message: string };

export type WorkbenchMobileStep =
    /** Platform pick and store code; confirming it is the consent that starts setup. */
    | { readonly kind: "intro"; readonly platform: "ios" | "android" }
    | { readonly kind: "link"; readonly phase: VerityMobileLinkPhase }
    | { readonly kind: "connected"; readonly online: boolean; readonly message?: string };

export type VerityMobileOnboardingSnapshot =
    | { readonly status: "desktop"; readonly step: WorkbenchMobileStep }
    | { readonly status: "checking" }
    | {
          readonly message?: string;
          readonly pending: boolean;
          readonly status: "offer";
      }
    | {
          /** Opaque data supplied by Verity Harness, rendered only as a QR code. */
          readonly data: string;
          readonly expiresAt: number;
          readonly status: "pairing";
      }
    | { readonly status: "configured" }
    | { readonly status: "disabled" }
    | { readonly status: "skipped" }
    | {
          readonly message: string;
          readonly pending: boolean;
          readonly status: "failed";
      };

export type VerityMobileOnboardingOutput = { readonly type: "verityMobileSkipped" };

export interface VerityMobileOnboardingStore {
    /**
     * The same Verity Harness's direct connector. Its pairing is open while this
     * flow shows its pairing code, so both methods are offered together.
     */
    readonly direct: VerityHarnessMobileConnectorStore;
    get(): VerityMobileOnboardingSnapshot;
    subscribe(listener: () => void): () => void;
    verityMobileConnect(): void;
    verityMobileSkip(): void;
    verityMobilePlatformSelect(platform: "ios" | "android"): void;
    [Symbol.dispose](): void;
}

export interface VerityMobileOnboardingStoreOptions {
    readonly sync: VerityHarnessSync;
    readonly client: Pick<
        VerityHarnessClient,
        "cancelVerityIntegration" | "getVerityIntegration" | "startVerityIntegration"
    >;
    readonly initialSkipped?: boolean;
    /** The direct connector offered beside the relay code; absent offers the relay alone. */
    readonly mobileConnector?: VerityHarnessMobileConnectorStore;
    /**
     * The guided flow: store code and platform pick, then the pairing code, on
     * one setup surface. The local desktop uses it; remote Verity Harnesss keep
     * their offer-then-pair flow.
     */
    readonly guided?: boolean;
    readonly onOutput?: (output: VerityMobileOnboardingOutput) => void;
}

const CHECKING: VerityMobileOnboardingSnapshot = { status: "checking" };
const CONFIGURED: VerityMobileOnboardingSnapshot = { status: "configured" };
const DISABLED: VerityMobileOnboardingSnapshot = { status: "disabled" };
const SKIPPED: VerityMobileOnboardingSnapshot = { status: "skipped" };

/** The relay's error code when a pairing code ran out unused. */
export const VERITY_HARNESS_MOBILE_CODE_EXPIRED = "authorization_expired";

/** Whether the direct connector has just paired a phone, which finishes phone setup too. */
export function verityMobileDirectPaired(direct: VerityHarnessMobileConnectorStore): boolean {
    const read = direct.get().connector;
    return read.kind === "ready" && read.connector.pairing?.status === "completed";
}

function resolved(snapshot: VerityMobileOnboardingSnapshot): boolean {
    return (
        snapshot.status === "configured" ||
        snapshot.status === "disabled" ||
        snapshot.status === "skipped"
    );
}

/**
 * The optional Verity Harness Mobile step, backed by one authoritative daemon snapshot
 * and its realtime replacements.
 *
 * The constructor opens nothing. The first subscriber takes a race-free
 * shared bootstrap or a narrow integration read and follows the connection's
 * shared journal; the last subscriber aborts its read immediately. Configured, disabled, and skipped
 * are terminal for onboarding, so they stop transport even while the screen
 * that follows remains mounted.
 */
export function verityMobileOnboardingStoreCreate(
    options: VerityMobileOnboardingStoreOptions,
): VerityMobileOnboardingStore {
    if (options.guided) return workbenchMobileOnboardingStoreCreate(options);
    const listeners = new Set<() => void>();
    const direct = options.mobileConnector ?? verityHarnessMobileConnectorStoreNoop;
    let directOpen = false;
    let snapshot: VerityMobileOnboardingSnapshot = options.initialSkipped ? SKIPPED : CHECKING;
    let version: string | undefined;
    let networkAbort: AbortController | undefined;
    let mutation = 0;
    let disposed = false;

    /** The direct code is offered exactly while the relay's pairing view is on screen. */
    const directSync = (): void => {
        const wanted =
            !disposed &&
            listeners.size > 0 &&
            (snapshot.status === "pairing" || snapshot.status === "failed");
        if (wanted === directOpen) return;
        directOpen = wanted;
        if (wanted) direct.pairingOpen();
        else direct.pairingClose();
    };
    const publish = (next: VerityMobileOnboardingSnapshot): void => {
        if (disposed) return;
        snapshot = next;
        directSync();
        for (const listener of listeners) listener();
    };
    const networkStop = (): void => {
        networkAbort?.abort();
        networkAbort = undefined;
    };
    const integrationAdopt = (integration: VerityIntegration): void => {
        if (disposed || snapshot.status === "skipped") return;
        if (version !== undefined) {
            const order = version.localeCompare(integration.version);
            if (order > 0 || (order === 0 && snapshot.status !== "failed")) return;
        }
        version = integration.version;
        if (integration.configured) {
            publish(CONFIGURED);
            networkStop();
            return;
        }
        switch (integration.status) {
            case "disabled":
                publish(DISABLED);
                networkStop();
                return;
            case "disconnected":
                publish({
                    ...(integration.error ? { message: integration.error.message } : {}),
                    pending: false,
                    status: "offer",
                });
                return;
            case "pairing":
                publish({
                    data: integration.authorization.data,
                    expiresAt: integration.authorization.expiresAt,
                    status: "pairing",
                });
                return;
            case "failed": {
                const expired =
                    snapshot.status === "pairing" &&
                    integration.error.code === VERITY_HARNESS_MOBILE_CODE_EXPIRED;
                publish({ message: integration.error.message, pending: false, status: "failed" });
                // A code that ran out unused while on screen is replaced, not reported.
                if (expired && listeners.size > 0 && !verityMobileDirectPaired(direct))
                    store.verityMobileConnect();
                return;
            }
        }
    };
    const follow = async (abort: AbortController): Promise<void> => {
        const integrationRead = () =>
            verityHarnessSyncRead(
                abort.signal,
                () => options.client.getVerityIntegration({ signal: abort.signal }),
                (error) =>
                    publish({
                        message: `Verity Harness could not read Verity Harness Mobile setup. ${verityHarnessUserError(error).message}`,
                        pending: false,
                        status: "failed",
                    }),
            );
        for await (const input of options.sync.follow({
            signal: abort.signal,
            events: ["verity.integration.updated"],
        })) {
            try {
                if (input.kind === "error") throw input.error;
                if (
                    input.kind === "bootstrap" ||
                    input.kind === "reconcile" ||
                    (input.kind === "update" &&
                        input.update.kind === "connected" &&
                        snapshot.status === "failed")
                ) {
                    const integration =
                        input.kind === "bootstrap"
                            ? input.bootstrap.verityIntegration
                            : (await integrationRead()).integration;
                    if (abort.signal.aborted) return;
                    if (input.kind === "bootstrap") version = undefined;
                    if (!integration) {
                        publish({
                            message: "This Verity Harness does not support Verity Harness Mobile pairing.",
                            pending: false,
                            status: "failed",
                        });
                        continue;
                    }
                    integrationAdopt(integration);
                    if (abort.signal.aborted || resolved(snapshot)) return;
                    continue;
                }
                const update = input.update;
                if (update.kind === "event" && update.event.type === "verity.integration.updated") {
                    integrationAdopt(update.event.payload.integration);
                    if (abort.signal.aborted || resolved(snapshot)) return;
                }
            } catch (error) {
                if (!abort.signal.aborted)
                    publish({
                        message: `Verity Harness could not read Verity Harness Mobile setup. ${verityHarnessUserError(error).message}`,
                        pending: false,
                        status: "failed",
                    });
            }
        }
    };
    const networkEnsure = (): void => {
        if (disposed || listeners.size === 0 || networkAbort || resolved(snapshot)) return;
        const abort = new AbortController();
        networkAbort = abort;
        void follow(abort)
            .catch((error: unknown) => {
                if (abort.signal.aborted) return;
                publish({
                    message: `Verity Harness could not read Verity Harness Mobile setup. ${verityHarnessUserError(error).message}`,
                    pending: false,
                    status: "failed",
                });
            })
            .finally(() => {
                if (networkAbort === abort) networkAbort = undefined;
            });
    };

    const store: VerityMobileOnboardingStore = {
        direct,
        get: () => snapshot,
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            if (listeners.size === 1) {
                networkEnsure();
                directSync();
            }
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) {
                    directSync();
                    networkStop();
                    mutation += 1;
                    if (
                        (snapshot.status === "offer" || snapshot.status === "failed") &&
                        snapshot.pending
                    )
                        snapshot = {
                            status: "failed",
                            pending: false,
                            message: "Setup paused. Try again to finish connecting Verity Harness Mobile.",
                        };
                }
            };
        },
        verityMobileConnect() {
            // A phone paired directly: phone setup is done whatever the relay says.
            if (!disposed && directOpen && verityMobileDirectPaired(direct)) {
                mutation += 1;
                const cancelPairing = snapshot.status === "pairing";
                publish(CONFIGURED);
                networkStop();
                if (cancelPairing)
                    void options.client.cancelVerityIntegration().catch(() => undefined);
                return;
            }
            if (
                disposed ||
                (snapshot.status !== "offer" && snapshot.status !== "failed") ||
                snapshot.pending
            )
                return;
            const request = ++mutation;
            publish({ ...snapshot, pending: true });
            void options.client.startVerityIntegration().then(
                (response) => {
                    if (request !== mutation || snapshot.status === "skipped") {
                        if (
                            !disposed &&
                            snapshot.status === "skipped" &&
                            !response.integration.configured &&
                            response.integration.status === "pairing"
                        )
                            void options.client.cancelVerityIntegration().catch(() => undefined);
                        return;
                    }
                    integrationAdopt(response.integration);
                    networkEnsure();
                },
                (error: unknown) => {
                    if (request !== mutation || resolved(snapshot)) return;
                    publish({
                        message: `Verity Harness Mobile could not start pairing. ${verityHarnessUserError(error).message}`,
                        pending: false,
                        status: "failed",
                    });
                },
            );
        },
        verityMobileSkip() {
            if (disposed || resolved(snapshot)) return;
            const cancelPairing = snapshot.status === "pairing";
            mutation += 1;
            publish(SKIPPED);
            networkStop();
            options.onOutput?.({ type: "verityMobileSkipped" });
            if (cancelPairing) void options.client.cancelVerityIntegration().catch(() => undefined);
        },
        verityMobilePlatformSelect() {},
        [Symbol.dispose]() {
            if (directOpen) direct.pairingClose();
            directOpen = false;
            disposed = true;
            mutation += 1;
            networkStop();
            listeners.clear();
        },
    };
    return store;
}
