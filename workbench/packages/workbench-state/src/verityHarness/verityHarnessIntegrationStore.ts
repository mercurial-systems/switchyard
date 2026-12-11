import {
    VerityHarnessApiError,
    verityIntegrationSchema,
    type VerityHarnessClient,
    type VerityIntegration,
} from "@verity-harness/client";
import { Value } from "@sinclair/typebox/value";
import { createStore } from "zustand/vanilla";
import type { UserError } from "../types.js";
import {
    verityHarnessMobileConnectorStoreNoop,
    type VerityHarnessMobileConnectorStore,
} from "./verityHarnessMobileConnectorStore.js";
import { verityHarnessUserError } from "./verityHarnessSupport.js";
import { verityHarnessSyncRead } from "../verityHarnessConnection/verityHarnessSyncRead.js";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { workbenchMobileOnboardingStoreCreate } from "../onboarding/workbenchMobileOnboardingStore.js";
import type {
    WorkbenchMobileStep,
    VerityMobileOnboardingStore,
} from "../onboarding/verityMobileOnboardingStore.js";
import type {
    VerityMobileManagementConfirmation,
    VerityTerminalCliInspection,
    VerityTerminalCliResetOutcome,
    VerityTerminalCliResetRequest,
    VerityTerminalCliSnapshot,
} from "./verityTerminalCli.js";

export type VerityHarnessIntegrationStatus =
    | "loading"
    | "disabled"
    | "disconnected"
    | "pairing"
    | "connecting"
    | "connected"
    | "failed"
    | "unavailable";

/** The Verity Harness Mobile connection as the Verity Harness settings category reads it. */
export interface VerityHarnessIntegrationSnapshot {
    /** Undefined until the daemon has reported whether it holds a pairing. */
    readonly configured?: boolean;
    /** True while this window is waiting for the daemon to confirm an unlink. */
    readonly disconnecting: boolean;
    /** True while this window is waiting for the daemon to start pairing. */
    readonly pairingStarting: boolean;
    /** True while this window is waiting for the daemon to cancel pairing. */
    readonly pairingCanceling: boolean;
    /**
     * Settings shows both pairing methods: a relay code is kept on screen,
     * replaced when it expires, and cancelled when the surface closes.
     */
    readonly pairingOpen: boolean;
    /** Why the live integration state could not be read. */
    readonly error?: UserError;
    /** Why the last unlink was refused. Cleared by the next attempt. */
    readonly disconnectError?: UserError;
    /** Why the last pairing action was refused. Cleared by the next attempt. */
    readonly pairingError?: UserError;
    /** The opaque QR authorization supplied only while pairing is active. */
    readonly pairing?: {
        readonly data: string;
        readonly expiresAt: number;
    };
    /** The daemon's own detail for a disconnected or failed integration. */
    readonly message?: string;
    /** The daemon's stable code for `message`, such as `verity_unavailable`. */
    readonly messageCode?: string;
    readonly status: VerityHarnessIntegrationStatus;
    readonly updatedAt?: number;
    readonly terminalCli?: VerityTerminalCliSnapshot;
    readonly terminalSetupSupport?: "standalone" | "personal" | "unknown";
    readonly terminalCliReadError?: string;
    readonly management?: VerityMobileManagementConfirmation;
    /** Projection of the shared first-run flow while local setup is open. */
    readonly setup?: WorkbenchMobileStep;
}

/** The authenticated owner's Verity Harness Mobile integration, read while its surface is open. */
export interface VerityHarnessIntegrationStore {
    get(): VerityHarnessIntegrationSnapshot;
    subscribe(listener: () => void): () => void;
    /** Unlinks the authenticated owner's Verity Harness pairing from Verity Harness Mobile. */
    verityIntegrationDisconnect(): void;
    /** Starts the authenticated owner's Verity Harness pairing with Verity Harness Mobile. */
    verityIntegrationPair(): void;
    /**
     * Keeps a saved pairing and asks the daemon to connect it again. This is
     * how a failed removal is abandoned ("Keep linked") and how any other
     * failed saved pairing is retried; it never replaces the credentials.
     */
    verityIntegrationReconnect(): void;
    /** Cancels the pairing authorization currently shown by this window. */
    verityIntegrationPairingCancel(): void;
    /**
     * Opens pairing with both methods: a relay code and a direct code, each
     * replaced when it expires unused. Remote Agents pair in place this way;
     * the local desktop opens `mobileSetup` instead.
     */
    verityIntegrationPairingOpen(): void;
    /** Closes the pairing surface and cancels whichever code is still pending. */
    verityIntegrationPairingClose(): void;
    verityIntegrationDisconnectRequest(): void;
    terminalCliResetRequest(): void;
    terminalCliRegistrationRemovalUpdate(value: boolean): void;
    mobileManagementCancel(): void;
    mobileManagementConfirm(): void;
    /** Present only for the local Desktop; remote Agents retain Agent-only pairing. */
    readonly mobileSetup?: {
        start(): void;
        continue(): void;
        close(): void;
        platformSelect(platform: "ios" | "android"): void;
    };
    [Symbol.dispose](): void;
}

export interface VerityHarnessIntegrationStoreDeps {
    /** The local desktop pairs through the guided setup; remote Agents pair in place. */
    readonly guidedMobileSetup?: boolean;
    /** The same Verity Harness's direct connector, opened alongside the relay code. */
    readonly mobileConnector?: VerityHarnessMobileConnectorStore;
    readonly readLegacyCli?: () => Promise<VerityTerminalCliInspection>;
    readonly resetLegacyCli?: (
        request: VerityTerminalCliResetRequest,
    ) => Promise<VerityTerminalCliResetOutcome>;
    readonly sync: VerityHarnessSync;
    readonly client: Pick<
        VerityHarnessClient,
        | "cancelVerityIntegration"
        | "disconnectVerityIntegration"
        | "getVerityIntegration"
        | "startVerityIntegration"
        | "getProfile"
    >;
}

/** The relay's error code when a pairing code ran out unused. */
const RELAY_CODE_EXPIRED = "authorization_expired";

const EMPTY: VerityHarnessIntegrationSnapshot = {
    disconnecting: false,
    pairingCanceling: false,
    pairingOpen: false,
    pairingStarting: false,
    status: "loading",
};

/**
 * Creates the settings projection of Verity Harness Mobile's daemon-owned integration.
 *
 * The constructor opens nothing. The first subscriber reads one race-free
 * shared bootstrap or a narrow integration read, then follows the connection's
 * shared stream. Every server response is a complete replacement, so the
 * store never reconstructs connection state from event order.
 */
export function verityHarnessIntegrationStoreCreate(
    deps: VerityHarnessIntegrationStoreDeps,
): VerityHarnessIntegrationStore {
    const store = createStore<VerityHarnessIntegrationSnapshot>()(() => ({
        ...EMPTY,
        ...(deps.readLegacyCli
            ? {
                  terminalSetupSupport: "unknown" as const,
                  terminalCli: { status: "loading" as const },
              }
            : {}),
    }));
    const listeners = new Set<() => void>();
    const direct = deps.mobileConnector ?? verityHarnessMobileConnectorStoreNoop;
    let controller: AbortController | undefined;
    let disposed = false;
    let version: string | undefined;
    let setup: VerityMobileOnboardingStore | undefined;
    /** The open pairing surface still owes a relay code, once the state is known. */
    let relayOwed = false;
    let setupUnsubscribe: (() => void) | undefined;
    let terminalTimer: ReturnType<typeof setTimeout> | undefined;
    let terminalGeneration = 0;
    let terminalReading = false;
    let terminalGuard: string | undefined;
    let confirmationGuard: string | undefined;

    const terminalStop = (): void => {
        terminalGeneration += 1;
        terminalReading = false;
        if (terminalTimer !== undefined) clearTimeout(terminalTimer);
        terminalTimer = undefined;
    };
    const terminalRead = (): void => {
        const read = deps.readLegacyCli;
        if (!read || disposed || listeners.size === 0 || terminalReading) return;
        terminalReading = true;
        const request = terminalGeneration;
        void read()
            .then(
                (result) => {
                    if (disposed || listeners.size === 0 || request !== terminalGeneration) return;
                    terminalGuard = result.identityGuard;
                    const { terminalCliReadError: _cleared, ...current } = store.getState();
                    store.setState({ ...current, terminalCli: result.snapshot }, true);
                },
                (error: unknown) => {
                    if (disposed || listeners.size === 0 || request !== terminalGeneration) return;
                    const message = verityHarnessUserError(error).message;
                    store.setState({
                        terminalCliReadError: message,
                        ...(store.getState().terminalCli?.status === "loading"
                            ? { terminalCli: { status: "unavailable", message } as const }
                            : {}),
                    });
                },
            )
            .finally(() => {
                if (disposed || listeners.size === 0 || request !== terminalGeneration) return;
                terminalReading = false;
                terminalTimer = setTimeout(() => {
                    terminalTimer = undefined;
                    terminalRead();
                }, 3_000);
            });
    };
    const managementClose = (): void => {
        confirmationGuard = undefined;
        const { management: _closed, ...current } = store.getState();
        if (_closed) store.setState(current, true);
    };

    const setupClose = (): void => {
        const closing = setup;
        setup = undefined;
        setupUnsubscribe?.();
        setupUnsubscribe = undefined;
        closing?.[Symbol.dispose]();
        const { setup: _closed, ...current } = store.getState();
        store.setState(current, true);
    };
    const setupStart = (): void => {
        if (disposed || listeners.size === 0 || setup || !deps.guidedMobileSetup) return;
        if (store.getState().disconnecting) return;
        const session = workbenchMobileOnboardingStoreCreate({
            client: deps.client,
            sync: deps.sync,
            guided: true,
            ...(deps.mobileConnector ? { mobileConnector: deps.mobileConnector } : {}),
        });
        setup = session;
        const project = () => {
            if (setup !== session) return;
            const snapshot = session.get();
            if (snapshot.status === "desktop") store.setState({ setup: snapshot.step });
            else setupClose();
        };
        setupUnsubscribe = session.subscribe(project);
        project();
    };

    const relayRefresh = (): void => {
        const current = store.getState();
        if (disposed || !current.pairingOpen || !relayOwed || current.status === "loading") return;
        relayOwed = false;
        if (
            current.configured === false &&
            (current.status === "disconnected" || current.status === "failed")
        )
            integrationStore.verityIntegrationPair();
    };

    const integrationAdopt = (integration: VerityIntegration): void => {
        if (version !== undefined && version.localeCompare(integration.version) >= 0) {
            // A successful bootstrap or stream event also proves transport has
            // recovered when its integration version did not need replacing.
            const { error: _cleared, ...current } = store.getState();
            if (_cleared) store.setState(current, true);
            return;
        }
        version = integration.version;
        const expired =
            store.getState().status === "pairing" &&
            integration.status === "failed" &&
            !integration.configured &&
            integration.error.code === RELAY_CODE_EXPIRED;
        // Unlink is a lifetime boundary for the open phone setup flow.
        if (store.getState().configured === true && !integration.configured) {
            setupClose();
            if (store.getState().management?.kind === "disconnect") managementClose();
        }
        const current = store.getState();
        store.setState(
            {
                ...integrationProject(integration),
                disconnecting: current.disconnecting,
                pairingCanceling: current.pairingCanceling,
                pairingOpen: current.pairingOpen,
                ...(current.setup ? { setup: current.setup } : {}),
                ...(current.terminalCli ? { terminalCli: current.terminalCli } : {}),
                ...(current.terminalSetupSupport
                    ? { terminalSetupSupport: current.terminalSetupSupport }
                    : {}),
                ...(current.terminalCliReadError
                    ? { terminalCliReadError: current.terminalCliReadError }
                    : {}),
                ...(current.management ? { management: current.management } : {}),
                pairingStarting: current.pairingStarting,
                ...(integration.configured && current.disconnectError
                    ? { disconnectError: current.disconnectError }
                    : {}),
                ...(!integration.configured && current.pairingError
                    ? { pairingError: current.pairingError }
                    : {}),
            },
            true,
        );
        // An open pairing surface keeps a code on screen: one that ran out
        // unused is replaced rather than left as a failure.
        if (expired && current.pairingOpen) relayOwed = true;
        relayRefresh();
    };

    const follow = async (active: AbortController): Promise<void> => {
        const integrationRead = () =>
            verityHarnessSyncRead(
                active.signal,
                () => deps.client.getVerityIntegration({ signal: active.signal }),
                (error) => store.setState({ error: verityHarnessUserError(error) }, false),
            );
        for await (const input of deps.sync.follow({
            signal: active.signal,
            events: ["verity.integration.updated"],
        })) {
            try {
                if (input.kind === "error") throw input.error;
                if (input.kind === "bootstrap" || input.kind === "reconcile") {
                    if (deps.readLegacyCli) {
                        try {
                            const profile =
                                input.kind === "bootstrap"
                                    ? input.bootstrap.profile
                                    : (await deps.client.getProfile({ signal: active.signal }))
                                          .profile;
                            if (active.signal.aborted) return;
                            store.setState({
                                terminalSetupSupport:
                                    profile.userId === null
                                        ? "standalone"
                                        : profile.userId === undefined
                                          ? "unknown"
                                          : "personal",
                            });
                        } catch {
                            if (active.signal.aborted) return;
                            store.setState({ terminalSetupSupport: "unknown" });
                        }
                    }
                    const integration =
                        input.kind === "bootstrap"
                            ? input.bootstrap.verityIntegration
                            : (await integrationRead()).integration;
                    if (active.signal.aborted) return;
                    if (input.kind === "bootstrap") version = undefined;
                    if (!integration) {
                        const {
                            setup,
                            terminalCli,
                            terminalCliReadError,
                            terminalSetupSupport,
                            management,
                            pairingOpen,
                        } = store.getState();
                        store.setState(
                            {
                                ...EMPTY,
                                pairingOpen,
                                status: "unavailable",
                                ...(setup ? { setup } : {}),
                                ...(terminalCli ? { terminalCli } : {}),
                                ...(terminalSetupSupport ? { terminalSetupSupport } : {}),
                                ...(terminalCliReadError ? { terminalCliReadError } : {}),
                                ...(management ? { management } : {}),
                            },
                            true,
                        );
                        continue;
                    }
                    integrationAdopt(integration);
                    continue;
                }
                const update = input.update;
                if (update.kind === "connected" && store.getState().error) {
                    const response = await integrationRead();
                    if (!active.signal.aborted) integrationAdopt(response.integration);
                }
                if (update.kind === "event" && update.event.type === "verity.integration.updated")
                    integrationAdopt(update.event.payload.integration);
            } catch (error) {
                if (!active.signal.aborted)
                    store.setState({ error: verityHarnessUserError(error) }, false);
            }
        }
    };

    const followEnsure = (): void => {
        if (disposed || listeners.size === 0 || controller !== undefined) return;
        const active = new AbortController();
        controller = active;
        void follow(active)
            .catch((error: unknown) => {
                if (disposed || active.signal.aborted) return;
                store.setState({ error: verityHarnessUserError(error) }, false);
            })
            .finally(() => {
                if (controller === active) controller = undefined;
            });
    };

    const integrationStore: VerityHarnessIntegrationStore = {
        get: () => store.getState(),
        ...(deps.guidedMobileSetup
            ? {
                  mobileSetup: {
                      start: setupStart,
                      continue: () => setup?.verityMobileConnect(),
                      close: () => setup?.verityMobileSkip(),
                      platformSelect: (platform: "ios" | "android") =>
                          setup?.verityMobilePlatformSelect(platform),
                  },
              }
            : {}),
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            const unsubscribe = store.subscribe(listener);
            if (listeners.size === 1) {
                followEnsure();
                terminalRead();
            }
            let released = false;
            return () => {
                if (released) return;
                released = true;
                unsubscribe();
                listeners.delete(listener);
                if (listeners.size !== 0) return;
                controller?.abort();
                controller = undefined;
                setupClose();
                // No surface is left to show either code.
                integrationStore.verityIntegrationPairingClose();
                terminalStop();
                if (!store.getState().management?.pending) managementClose();
            };
        },
        verityIntegrationDisconnect() {
            const current = store.getState();
            if (disposed || current.configured !== true || current.disconnecting) return;
            const { disconnectError: _cleared, ...rest } = current;
            store.setState(
                {
                    ...rest,
                    disconnecting: true,
                    ...(current.management?.kind === "disconnect"
                        ? {
                              management: { kind: "disconnect", pending: true },
                          }
                        : {}),
                },
                true,
            );
            void deps.client.disconnectVerityIntegration().then(
                (response) => {
                    if (disposed) return;
                    integrationAdopt(response.integration);
                    store.setState({ disconnecting: false }, false);
                },
                (error: unknown) => {
                    if (disposed) return;
                    // A refused removal answers with the integration it left
                    // behind: still linked, and failed. Adopting it here does
                    // not depend on the stream event having arrived first.
                    const integration =
                        error instanceof VerityHarnessApiError
                            ? error.body?.["integration"]
                            : undefined;
                    if (Value.Check(verityIntegrationSchema, integration))
                        integrationAdopt(integration);
                    store.setState(
                        {
                            disconnectError: verityHarnessUserError(error),
                            disconnecting: false,
                            ...(store.getState().management?.kind === "disconnect"
                                ? {
                                      management: {
                                          kind: "disconnect",
                                          pending: false,
                                          error: verityHarnessUserError(error).message,
                                      },
                                  }
                                : {}),
                        },
                        false,
                    );
                },
            );
        },
        verityIntegrationDisconnectRequest() {
            const current = store.getState();
            if (
                disposed ||
                listeners.size === 0 ||
                !current.configured ||
                current.disconnecting ||
                current.management?.pending
            )
                return;
            store.setState({ management: { kind: "disconnect", pending: false } });
        },
        terminalCliResetRequest() {
            const current = store.getState();
            const terminal = current.terminalCli;
            if (
                disposed ||
                listeners.size === 0 ||
                !deps.resetLegacyCli ||
                !terminalGuard ||
                terminal?.status !== "available" ||
                current.management?.pending
            )
                return;
            confirmationGuard = terminalGuard;
            store.setState({
                management: {
                    kind: "terminal-reset",
                    preview: terminal.resetPreview,
                    ...(terminal.accountKeyFingerprint
                        ? { accountKeyFingerprint: terminal.accountKeyFingerprint }
                        : {}),
                    removeRegistration: false,
                    pending: false,
                },
            });
        },
        terminalCliRegistrationRemovalUpdate(value) {
            const current = store.getState().management;
            if (
                disposed ||
                current?.kind !== "terminal-reset" ||
                current.pending ||
                (value && !current.preview.registration)
            )
                return;
            store.setState({ management: { ...current, removeRegistration: value } });
        },
        mobileManagementCancel() {
            if (disposed || store.getState().management?.pending) return;
            managementClose();
        },
        mobileManagementConfirm() {
            const current = store.getState().management;
            if (disposed || !current || current.pending) return;
            if (current.kind === "disconnect") {
                integrationStore.verityIntegrationDisconnect();
                return;
            }
            const reset = deps.resetLegacyCli;
            const guard = confirmationGuard;
            if (!reset || !guard) return;
            terminalStop();
            const { error: _cleared, ...pending } = current;
            store.setState({ management: { ...pending, pending: true } });
            void reset({
                expectedGuard: guard,
                confirmed: true,
                removeRegistration: current.removeRegistration,
            })
                .then(
                    (outcome) => {
                        if (disposed) return;
                        if (outcome.status === "succeeded") managementClose();
                        else
                            store.setState({
                                management: {
                                    ...pending,
                                    pending: false,
                                    error: outcome.message,
                                    effects: {
                                        localAuthCleared: outcome.localAuthCleared,
                                        registrationRemoved: outcome.registrationRemoved,
                                        daemonStopped: outcome.daemonStopped,
                                    },
                                },
                            });
                    },
                    (error: unknown) => {
                        if (!disposed)
                            store.setState({
                                management: {
                                    ...pending,
                                    pending: false,
                                    error: verityHarnessUserError(error).message,
                                },
                            });
                    },
                )
                .finally(() => {
                    if (!disposed) terminalRead();
                });
        },
        verityIntegrationPair() {
            if (deps.guidedMobileSetup) {
                setupStart();
                return;
            }
            const current = store.getState();
            if (
                disposed ||
                current.configured !== false ||
                current.pairingStarting ||
                (current.status !== "disconnected" && current.status !== "failed")
            )
                return;
            const { pairingError: _cleared, ...rest } = current;
            store.setState({ ...rest, pairingStarting: true }, true);
            void deps.client.startVerityIntegration().then(
                (response) => {
                    if (disposed) return;
                    integrationAdopt(response.integration);
                    store.setState({ pairingStarting: false }, false);
                },
                (error: unknown) => {
                    if (disposed) return;
                    store.setState(
                        { pairingError: verityHarnessUserError(error), pairingStarting: false },
                        false,
                    );
                },
            );
        },
        verityIntegrationPairingOpen() {
            const current = store.getState();
            if (disposed || deps.guidedMobileSetup || current.pairingOpen) return;
            store.setState({ pairingOpen: true });
            relayOwed = true;
            direct.pairingOpen();
            relayRefresh();
        },
        verityIntegrationPairingClose() {
            const current = store.getState();
            if (disposed || !current.pairingOpen) return;
            const { pairingError: _cleared, ...rest } = current;
            store.setState({ ...rest, pairingOpen: false }, true);
            relayOwed = false;
            direct.pairingClose();
            if (current.status === "pairing") integrationStore.verityIntegrationPairingCancel();
        },
        verityIntegrationReconnect() {
            const current = store.getState();
            if (
                disposed ||
                current.configured !== true ||
                current.status !== "failed" ||
                current.disconnecting ||
                current.pairingStarting
            )
                return;
            const { disconnectError: _removal, pairingError: _pairing, ...rest } = current;
            store.setState({ ...rest, pairingStarting: true }, true);
            void deps.client.startVerityIntegration().then(
                (response) => {
                    if (disposed) return;
                    integrationAdopt(response.integration);
                    store.setState({ pairingStarting: false }, false);
                },
                (error: unknown) => {
                    if (disposed) return;
                    store.setState(
                        { pairingError: verityHarnessUserError(error), pairingStarting: false },
                        false,
                    );
                },
            );
        },
        verityIntegrationPairingCancel() {
            const current = store.getState();
            if (disposed || current.status !== "pairing" || current.pairingCanceling) return;
            const { pairingError: _cleared, ...rest } = current;
            store.setState({ ...rest, pairingCanceling: true }, true);
            void deps.client.cancelVerityIntegration().then(
                (response) => {
                    if (disposed) return;
                    integrationAdopt(response.integration);
                    store.setState({ pairingCanceling: false }, false);
                },
                (error: unknown) => {
                    if (disposed) return;
                    store.setState(
                        { pairingCanceling: false, pairingError: verityHarnessUserError(error) },
                        false,
                    );
                },
            );
        },
        [Symbol.dispose]() {
            if (disposed) return;
            if (store.getState().pairingOpen) {
                direct.pairingClose();
                if (store.getState().status === "pairing")
                    void deps.client.cancelVerityIntegration().catch(() => undefined);
            }
            disposed = true;
            setupClose();
            controller?.abort();
            controller = undefined;
            terminalStop();
            listeners.clear();
        },
    };
    return integrationStore;
}

function integrationProject(integration: VerityIntegration): VerityHarnessIntegrationSnapshot {
    return {
        configured: integration.configured,
        disconnecting: false,
        pairingCanceling: false,
        pairingOpen: false,
        pairingStarting: false,
        status: integration.status,
        updatedAt: integration.updatedAt,
        ...(integration.status === "pairing"
            ? {
                  pairing: {
                      data: integration.authorization.data,
                      expiresAt: integration.authorization.expiresAt,
                  },
              }
            : {}),
        ...((integration.status === "disconnected" || integration.status === "failed") &&
        integration.error
            ? { message: integration.error.message, messageCode: integration.error.code }
            : {}),
    };
}

/**
 * The first Verity Harness whose Disconnect deletes this computer, and the chats
 * it published, from the Verity Harness account. Older Agents only forget the pairing,
 * and the copy shown for Disconnect must say which of the two will happen.
 */
export const VERITY_HARNESS_COMPUTER_REMOVAL_VERSION = "0.4.84-preview.1";

/**
 * Whether this window asked to remove the computer and Verity Harness could not confirm
 * it: the pairing is still saved and closed until the removal is retried or
 * abandoned. Without this window's own refused request, a failed saved pairing
 * is an ordinary connection failure.
 */
export function verityHarnessIntegrationRemovalIncomplete(
    snapshot: VerityHarnessIntegrationSnapshot,
): boolean {
    return (
        snapshot.configured === true &&
        snapshot.status === "failed" &&
        snapshot.messageCode === "verity_unavailable" &&
        snapshot.disconnectError !== undefined
    );
}

const UNAVAILABLE: VerityHarnessIntegrationSnapshot = {
    disconnecting: false,
    pairingCanceling: false,
    pairingOpen: false,
    pairingStarting: false,
    status: "unavailable",
};

/** A settled stand-in when this window has no Verity Harness integration source. */
export const verityHarnessIntegrationStoreNoop: VerityHarnessIntegrationStore = {
    get: () => UNAVAILABLE,
    subscribe: () => () => undefined,
    verityIntegrationDisconnect: () => undefined,
    verityIntegrationPair: () => undefined,
    verityIntegrationReconnect: () => undefined,
    verityIntegrationPairingCancel: () => undefined,
    verityIntegrationPairingOpen: () => undefined,
    verityIntegrationPairingClose: () => undefined,
    verityIntegrationDisconnectRequest: () => undefined,
    terminalCliResetRequest: () => undefined,
    terminalCliRegistrationRemovalUpdate: () => undefined,
    mobileManagementCancel: () => undefined,
    mobileManagementConfirm: () => undefined,
    [Symbol.dispose]: () => undefined,
};
