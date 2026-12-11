import { VerityHarnessApiError, type VerityIntegration } from "@verity-harness/client";
import { describe, expect, it, vi } from "vitest";
import type {
    VerityHarnessSync,
    VerityHarnessSyncInput,
} from "../verityHarnessConnection/verityHarnessSync.js";
import {
    verityHarnessIntegrationRemovalIncomplete,
    verityHarnessIntegrationStoreCreate,
    type VerityHarnessIntegrationStoreDeps,
} from "./verityHarnessIntegrationStore.js";

const REMOVAL_REFUSED =
    "Verity Harness couldn't remove this computer from Verity Harness Mobile. Check your internet connection and try again. This computer stays linked until it is removed.";

const connected: VerityIntegration = {
    authorization: null,
    configured: true,
    error: null,
    status: "connected",
    updatedAt: 1,
    version: "0001",
};
const removalFailed: VerityIntegration = {
    authorization: null,
    configured: true,
    error: { code: "verity_unavailable", message: REMOVAL_REFUSED },
    status: "failed",
    updatedAt: 2,
    version: "0002",
};
const unlinked: VerityIntegration = {
    authorization: null,
    configured: false,
    error: null,
    status: "disconnected",
    updatedAt: 3,
    version: "0003",
};
const reconnecting: VerityIntegration = {
    authorization: null,
    configured: true,
    error: null,
    status: "connecting",
    updatedAt: 3,
    version: "0003",
};

/** The connection's stream, fed one input at a time by the test. */
function syncScript() {
    const queue: VerityHarnessSyncInput[] = [];
    let wake: (() => void) | undefined;
    const sync: VerityHarnessSync = {
        async *follow({ signal }) {
            while (!signal.aborted) {
                const next = queue.shift();
                if (next) {
                    yield next;
                    continue;
                }
                await new Promise<void>((resume) => {
                    wake = resume;
                    signal.addEventListener("abort", () => resume(), { once: true });
                });
            }
        },
        health: () => undefined,
    };
    const push = (input: VerityHarnessSyncInput): void => {
        queue.push(input);
        wake?.();
    };
    return {
        sync,
        bootstrap(integration: VerityIntegration): void {
            push({
                kind: "bootstrap",
                bootstrap: { verityIntegration: integration } as never,
            });
        },
        event(integration: VerityIntegration): void {
            push({
                kind: "update",
                update: {
                    kind: "event",
                    event: { type: "verity.integration.updated", payload: { integration } },
                } as never,
            });
        },
    };
}

function removalRefusal(): VerityHarnessApiError {
    return new VerityHarnessApiError(503, REMOVAL_REFUSED, "verity_unavailable", {
        error: REMOVAL_REFUSED,
        code: "verity_unavailable",
        integration: removalFailed,
    });
}

function harness() {
    const stream = syncScript();
    const client = {
        cancelVerityIntegration: vi.fn(),
        disconnectVerityIntegration: vi.fn(),
        getVerityIntegration: vi.fn(),
        getProfile: vi.fn(),
        startVerityIntegration: vi.fn(),
    };
    const store = verityHarnessIntegrationStoreCreate({
        sync: stream.sync,
        client: client as unknown as VerityHarnessIntegrationStoreDeps["client"],
    });
    const statuses: string[] = [];
    const unsubscribe = store.subscribe(() => {
        const status = store.get().status;
        if (statuses.at(-1) !== status) statuses.push(status);
    });
    return { client, store, stream, statuses, unsubscribe };
}

async function settle(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

/** Opens the Disconnect confirmation on a connected computer and confirms it once. */
async function removalRefused(test: ReturnType<typeof harness>): Promise<void> {
    test.stream.bootstrap(connected);
    await settle();
    test.store.verityIntegrationDisconnectRequest();
    test.client.disconnectVerityIntegration.mockRejectedValueOnce(removalRefusal());
    test.store.mobileManagementConfirm();
    await settle();
}

describe("Disconnect removes this computer from Verity Harness", () => {
    it("adopts the refused removal from the 503 body, then a retry unlinks", async () => {
        const test = harness();
        await removalRefused(test);

        // No stream event arrived; the error body alone says what is left.
        const refused = test.store.get();
        expect(refused).toMatchObject({
            configured: true,
            disconnecting: false,
            message: REMOVAL_REFUSED,
            messageCode: "verity_unavailable",
            status: "failed",
        });
        expect(refused.disconnectError?.message).toBe(REMOVAL_REFUSED);
        expect(refused.management).toEqual({
            kind: "disconnect",
            pending: false,
            error: REMOVAL_REFUSED,
        });
        expect(verityHarnessIntegrationRemovalIncomplete(refused)).toBe(true);

        test.client.disconnectVerityIntegration.mockResolvedValueOnce({ integration: unlinked });
        test.store.mobileManagementConfirm();
        await settle();

        const removed = test.store.get();
        expect(removed.configured).toBe(false);
        expect(removed.disconnectError).toBeUndefined();
        expect(removed.management).toBeUndefined();
        expect(verityHarnessIntegrationRemovalIncomplete(removed)).toBe(false);
        test.unsubscribe();
    });

    it("adopts the refusal once when the stream reports it before the response", async () => {
        const test = harness();
        test.stream.bootstrap(connected);
        await settle();
        let refuse!: (error: unknown) => void;
        test.client.disconnectVerityIntegration.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                refuse = reject;
            }),
        );
        test.store.verityIntegrationDisconnect();
        test.stream.event(removalFailed);
        await settle();
        expect(test.store.get().status).toBe("failed");
        expect(test.store.get().disconnecting).toBe(true);

        refuse(removalRefusal());
        await settle();

        expect(test.statuses).toEqual(["connected", "failed"]);
        expect(verityHarnessIntegrationRemovalIncomplete(test.store.get())).toBe(true);
        test.unsubscribe();
    });

    it("keeps the computer linked and reconnects it on request", async () => {
        const test = harness();
        await removalRefused(test);
        test.store.mobileManagementCancel();
        test.client.startVerityIntegration.mockResolvedValueOnce({ integration: reconnecting });

        test.store.verityIntegrationReconnect();
        expect(test.store.get().pairingStarting).toBe(true);
        expect(test.store.get().disconnectError).toBeUndefined();
        await settle();

        expect(test.client.startVerityIntegration).toHaveBeenCalledTimes(1);
        expect(test.store.get()).toMatchObject({
            configured: true,
            pairingStarting: false,
            status: "connecting",
        });
        expect(verityHarnessIntegrationRemovalIncomplete(test.store.get())).toBe(false);

        // Nothing to reconnect once it is connecting, nor for an unlinked computer.
        test.store.verityIntegrationReconnect();
        test.stream.event(unlinked);
        await settle();
        test.store.verityIntegrationReconnect();
        expect(test.client.startVerityIntegration).toHaveBeenCalledTimes(1);
        test.unsubscribe();
    });

    it("does not reconnect while a removal or a pairing start is in flight", async () => {
        const test = harness();
        await removalRefused(test);
        test.client.disconnectVerityIntegration.mockReturnValueOnce(new Promise(() => undefined));
        test.store.verityIntegrationDisconnect();
        test.store.verityIntegrationReconnect();
        expect(test.client.startVerityIntegration).not.toHaveBeenCalled();

        const second = harness();
        await removalRefused(second);
        second.client.startVerityIntegration.mockReturnValue(new Promise(() => undefined));
        second.store.verityIntegrationReconnect();
        second.store.verityIntegrationReconnect();
        expect(second.client.startVerityIntegration).toHaveBeenCalledTimes(1);
        test.unsubscribe();
        second.unsubscribe();
    });

    it("closes everything without a banner when the phone deletes the computer", async () => {
        const test = harness();
        test.stream.bootstrap(connected);
        await settle();
        test.store.verityIntegrationDisconnectRequest();
        expect(test.store.get().management?.kind).toBe("disconnect");

        test.stream.event(unlinked);
        await settle();

        const snapshot = test.store.get();
        expect(snapshot).toMatchObject({ configured: false, status: "disconnected" });
        expect(snapshot.management).toBeUndefined();
        expect(snapshot.disconnectError).toBeUndefined();
        expect(snapshot.message).toBeUndefined();
        expect(verityHarnessIntegrationRemovalIncomplete(snapshot)).toBe(false);
        test.unsubscribe();
    });

    it("pairs again after a completed removal", async () => {
        const test = harness();
        await removalRefused(test);
        test.client.disconnectVerityIntegration.mockResolvedValueOnce({ integration: unlinked });
        test.store.mobileManagementConfirm();
        await settle();
        test.client.startVerityIntegration.mockReturnValueOnce(new Promise(() => undefined));

        test.store.verityIntegrationPair();

        expect(test.client.startVerityIntegration).toHaveBeenCalledTimes(1);
        expect(test.store.get().pairingStarting).toBe(true);
        test.unsubscribe();
    });

    it("ignores a 503 body that is not an integration snapshot", async () => {
        const test = harness();
        test.stream.bootstrap(connected);
        await settle();
        test.client.disconnectVerityIntegration.mockRejectedValueOnce(
            new VerityHarnessApiError(503, "Unavailable.", "verity_unavailable", {
                integration: { status: "failed" },
            }),
        );
        test.store.verityIntegrationDisconnect();
        await settle();

        expect(test.store.get().status).toBe("connected");
        expect(test.store.get().disconnectError?.message).toBe("Unavailable.");
        expect(verityHarnessIntegrationRemovalIncomplete(test.store.get())).toBe(false);
        test.unsubscribe();
    });
});
