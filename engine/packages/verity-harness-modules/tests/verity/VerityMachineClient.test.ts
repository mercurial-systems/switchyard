import { createRootContext } from "@steve.kite/stdlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    decryptVerityPayload,
    encryptVerityPayload,
    VerityMachineClient,
    type VerityConnectionConfiguration,
    type VerityMachineConnectionEvent,
    type VerityModel,
    type VeritySpawnOperations,
    type VeritySpawnRequest,
    type VeritySpawnResult,
    type VeritySocket,
} from "../../sources/verity/index.js";

const sibling = vi.hoisted(() => ({
    id: undefined as string | undefined,
    unverifiedId: undefined as string | undefined,
}));
vi.mock("../../sources/verity/credentials/readVerityCliMachineId.js", () => ({
    readVerityCliMachineId: async (_home: string, account?: unknown) =>
        account === undefined ? (sibling.unverifiedId ?? sibling.id) : sibling.id,
}));

beforeEach(() => {
    sibling.id = undefined;
    sibling.unverifiedId = undefined;
});

const KEY = Buffer.alloc(32, 7);
const SERVER = "https://api.verity.example";

const CONFIGURATION: VerityConnectionConfiguration = {
    cliHome: "/tmp/verity-cli",
    credentialFingerprint: "credential-fingerprint",
    credentials: {
        encryption: { secret: new Uint8Array(KEY), type: "legacy" },
        token: "verity-token",
    },
    credentialsPath: "/tmp/verity/access.key",
    verityHome: "/tmp/verity",
    imported: false,
    machineId: "machine-1",
    serverUrl: SERVER,
};

const MODELS: readonly VerityModel[] = [
    {
        defaultEffort: "medium",
        effortLevels: ["low", "medium"],
        id: "gpt-5.6-sol",
        name: "GPT-5.6 Sol",
        providerId: "codex",
        providerType: "codex",
        serviceTiers: [],
    },
];

function decode(value: string): Record<string, unknown> {
    return decryptVerityPayload(
        new Uint8Array(KEY),
        "legacy",
        new Uint8Array(Buffer.from(value, "base64")),
    ) as Record<string, unknown>;
}

function encode(value: unknown): string {
    return Buffer.from(encryptVerityPayload(new Uint8Array(KEY), "legacy", value)).toString(
        "base64",
    );
}

class FakeSocket implements VeritySocket {
    readonly #listeners = new Map<string, (...values: any[]) => void>();
    readonly emitted: { event: string; value: unknown }[] = [];
    acknowledgements: unknown[] = [];
    connected = false;
    disconnectCount = 0;

    connect(): void {
        this.connected = true;
        this.#listeners.get("connect")?.();
    }

    disconnect(): void {
        this.connected = false;
        this.disconnectCount += 1;
    }

    emit(event: string, ...values: unknown[]): void {
        this.emitted.push({ event, value: values[0] });
        const callback = values[1];
        if (typeof callback === "function") {
            (callback as (answer: unknown) => void)(
                this.acknowledgements.shift() ?? { result: "success", version: 1 },
            );
        }
    }

    on(event: string, listener: (...values: any[]) => void): void {
        this.#listeners.set(event, listener);
    }

    trigger(event: "connect" | "connect_error" | "disconnect"): void {
        this.connected = event === "connect";
        this.#listeners.get(event)?.();
    }

    /** Plays the Verity Harness server pushing one account update to this machine connection. */
    update(body: Record<string, unknown>): void {
        this.#listeners.get("update")?.({ body, createdAt: 1, id: "update-1", seq: 1 });
    }

    /** Plays the Verity Harness server forwarding one machine RPC from the phone. */
    async rpc(method: string, params: unknown): Promise<Record<string, unknown>> {
        const listener = this.#listeners.get("rpc-request");
        if (listener === undefined) throw new Error("The client registered no RPC listener.");
        return await new Promise((resolve) => {
            listener({ method, params: encode(params) }, (answer: string) => {
                resolve(decode(answer));
            });
        });
    }

    /** Every metadata document this client published, oldest first. */
    published(): Record<string, unknown>[] {
        return this.emitted
            .filter((one) => one.event === "machine-update-metadata")
            .map((one) => decode((one.value as { metadata: string }).metadata));
    }
}

const clients = new Set<VerityMachineClient>();

afterEach(() => {
    for (const client of clients) client.close();
    clients.clear();
});

function client(options: {
    afterPairing?: boolean;
    fetch: typeof fetch;
    onConnectionChanged?: (event: VerityMachineConnectionEvent) => void;
    operations?: VeritySpawnOperations;
    remoteSessionId?: (agentId: string) => Promise<string | undefined>;
    socket: FakeSocket | (() => FakeSocket);
}): VerityMachineClient {
    const { socket } = options;
    const machine = new VerityMachineClient({
        ...(options.afterPairing === undefined ? {} : { afterPairing: options.afterPairing }),
        configuration: CONFIGURATION,
        context: createRootContext().named("verity-machine-test"),
        fetch: options.fetch,
        models: () => MODELS,
        ...(options.onConnectionChanged === undefined
            ? {}
            : { onConnectionChanged: options.onConnectionChanged }),
        operations:
            options.operations ??
            ({
                defaultSpawnPermissionMode: () => "auto",
                readSpawnResult: () => undefined,
                rememberSpawnResult: () => undefined,
                spawnSession: async () => ({ agentId: "agent-1", type: "ready" }),
            } satisfies VeritySpawnOperations),
        remoteSessionId: options.remoteSessionId ?? (async () => undefined),
        socketFactory: () => (typeof socket === "function" ? socket() : socket),
        version: "1.2.3",
    });
    clients.add(machine);
    return machine;
}

const REGISTERED = () =>
    new Response(JSON.stringify({ machine: { daemonStateVersion: 1, metadataVersion: 1 } }), {
        status: 200,
    });

async function connected(
    options: {
        operations?: VeritySpawnOperations;
        remoteSessionId?: (agentId: string) => Promise<string | undefined>;
    } = {},
): Promise<{ socket: FakeSocket }> {
    const socket = new FakeSocket();
    const machine = client({
        fetch: (async () =>
            Response.json({
                machine: { daemonStateVersion: 1, id: "machine-1", metadataVersion: 4 },
            })) as unknown as typeof fetch,
        ...(options.operations === undefined ? {} : { operations: options.operations }),
        ...(options.remoteSessionId === undefined
            ? {}
            : { remoteSessionId: options.remoteSessionId }),
        socket,
    });
    machine.start();
    await vi.waitFor(() => expect(socket.connected).toBe(true));
    return { socket };
}

describe("starting Verity Harness work through the machine RPC", () => {
    it("routes the new discriminator through the existing spawn-verity-session method", async () => {
        const started: VeritySpawnRequest[] = [];
        const served = new Map<string, VeritySpawnResult>();
        const operations: VeritySpawnOperations = {
            defaultSpawnPermissionMode: () => "auto",
            readSpawnResult: (clientRequestId) => served.get(clientRequestId),
            rememberSpawnResult: (clientRequestId, result) => {
                served.set(clientRequestId, result);
            },
            spawnSession: async (_ctx, request) => {
                started.push(request);
                return { agentId: request.sessionId, type: "ready" };
            },
        };
        const { socket } = await connected({
            operations,
            remoteSessionId: async () => "remote-1",
        });

        await expect(
            socket.rpc("machine-1:spawn-verity-session", {
                clientRequestId: "phone-1",
                target: { id: "project-1", kind: "project" },
                type: "verity-harness-spawn",
            }),
        ).resolves.toEqual({ sessionId: "remote-1", type: "success" });
        expect(started).toHaveLength(1);
        expect(started[0]).toMatchObject({ target: { id: "project-1", kind: "project" } });
        expect(
            socket.emitted.some(
                (entry) =>
                    entry.event === "rpc-register" &&
                    (entry.value as { method?: string }).method ===
                        "machine-1:spawn-verity-session",
            ),
        ).toBe(true);
    });
});

describe("keeping Verity Harness's picture of this computer current", () => {
    it("publishes a CLI linked after desktop pairing without replacing the connection", async () => {
        const socket = new FakeSocket();
        const fetch = vi.fn(async () => REGISTERED());
        const machine = client({ fetch, socket });
        machine.start();
        await vi.waitFor(() => expect(socket.connected).toBe(true));
        expect(socket.published().at(-1)?.siblingMachineId).toBeUndefined();

        sibling.id = "new-cli";
        await machine.refreshSibling();
        expect(socket.published().at(-1)?.siblingMachineId).toBe("new-cli");
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(socket.disconnectCount).toBe(0);
        const count = socket.published().length;
        await machine.refreshSibling();
        expect(socket.published()).toHaveLength(count);

        // A removed or changed-account CLI must not leave a stale relationship behind.
        sibling.id = undefined;
        await machine.refreshSibling();
        expect(socket.published().at(-1)?.siblingMachineId).toBeUndefined();
    });

    it("reports a rejected sibling update so desktop can retry", async () => {
        const socket = new FakeSocket();
        const machine = client({ fetch: vi.fn(async () => REGISTERED()), socket });
        machine.start();
        await vi.waitFor(() => expect(socket.connected).toBe(true));
        sibling.id = "new-cli";
        socket.acknowledgements.push({ result: "error" });
        await expect(machine.refreshSibling()).rejects.toThrow("CLI machine link");
        await expect(machine.refreshSibling()).resolves.toBeUndefined();
        expect(socket.published().at(-1)?.siblingMachineId).toBe("new-cli");
    });

    it("removes a stale sibling and refuses completion when the CLI account or server differs", async () => {
        const socket = new FakeSocket();
        sibling.id = "cli";
        const machine = client({ fetch: vi.fn(async () => REGISTERED()), socket });
        machine.start();
        await vi.waitFor(() => expect(socket.connected).toBe(true));
        expect(socket.published().at(-1)?.siblingMachineId).toBe("cli");

        sibling.id = undefined;
        sibling.unverifiedId = "cli";
        await expect(machine.refreshSibling()).rejects.toThrow("account and server");
        expect(socket.published().at(-1)?.siblingMachineId).toBeUndefined();
        expect(socket.disconnectCount).toBe(0);
    });

    it("describes this computer without listing the work on it", async () => {
        // The phone reads where a session may start from the sessions, so this document stays
        // about the machine itself and does not grow with every workspace somebody makes.
        const { socket } = await connected();
        const published = socket.published()[0];
        expect(published?.host).toBeDefined();
        expect(published?.projects).toBeUndefined();
        expect(published?.workspaces).toBeUndefined();
    });
});

/**
 * Registration answers without a real body.
 *
 * A streamed body settles on turns of its own, which a fake-timer test cannot
 * account for; these resolve on plain microtasks so every step below is
 * reached deliberately rather than waited for.
 */
function registeredAnswer(): Response {
    return {
        json: async () => ({ machine: { daemonStateVersion: 1, metadataVersion: 1 } }),
        ok: true,
        status: 200,
    } as unknown as Response;
}

function refusedAnswer(status: number): Response {
    return { json: async () => ({}), ok: false, status } as unknown as Response;
}

/** Runs the timers due within `milliseconds`, then lets everything they woke settle. */
async function settle(milliseconds = 0): Promise<void> {
    await vi.advanceTimersByTimeAsync(milliseconds);
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

const RETRY_INTERVAL_MS = 5_000;
const KEEP_ALIVE_INTERVAL_MS = 20_000;

describe("VerityMachineClient connection state", () => {
    it("announces socket connection, loss, and reconnection without duplicate losses", async () => {
        const socket = new FakeSocket();
        const events: VerityMachineConnectionEvent[] = [];
        const machine = client({
            fetch: async () => REGISTERED(),
            onConnectionChanged: (event) => events.push(event),
            socket,
        });

        machine.start();
        await vi.waitFor(() => expect(events.at(-1)).toEqual({ status: "connected" }));
        socket.trigger("disconnect");
        socket.trigger("disconnect");
        socket.trigger("connect");

        expect(events).toEqual([
            { status: "connecting" },
            { status: "connected" },
            {
                message: "The connection to Verity Harness was lost.",
                reason: "verity_unavailable",
                status: "disconnected",
            },
            { status: "connected" },
        ]);
        machine.close();
    });

    it("reports rejected credentials and does not keep registering them", async () => {
        const socket = new FakeSocket();
        const events: VerityMachineConnectionEvent[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>(
            async () => new Response(null, { status: 401 }),
        );
        const machine = client({
            fetch,
            onConnectionChanged: (event) => events.push(event),
            socket,
        });

        machine.start();
        await vi.waitFor(() =>
            expect(events.at(-1)).toMatchObject({ reason: "credentials_rejected" }),
        );

        expect(fetch).toHaveBeenCalledTimes(1);
        expect(events).toEqual([
            { status: "connecting" },
            {
                message: "Verity Harness rejected the saved credentials.",
                reason: "credentials_rejected",
                status: "disconnected",
            },
        ]);
        machine.close();
    });

    it("reports an identity owned by another account instead of registering it forever", async () => {
        const events: VerityMachineConnectionEvent[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>(
            async () =>
                new Response(
                    JSON.stringify({
                        code: "machine_id_taken",
                        error: "Machine id is registered to another account",
                    }),
                    { status: 409 },
                ),
        );
        const machine = client({
            fetch,
            onConnectionChanged: (event) => events.push(event),
            socket: new FakeSocket(),
        });

        machine.start();
        await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ reason: "machine_id_taken" }));

        expect(fetch).toHaveBeenCalledTimes(1);
        expect(events).toEqual([
            { status: "connecting" },
            {
                message:
                    "This computer's Verity Harness identity belongs to another Verity Harness account.",
                reason: "machine_id_taken",
                status: "disconnected",
            },
        ]);
        machine.close();
    });
});

describe("a computer the account deleted", () => {
    /** Whether each registration asked Verity Harness not to recreate a deleted machine. */
    function refusals(fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>): unknown[] {
        return fetch.mock.calls.map(
            ([, init]) =>
                (JSON.parse(String(init?.body)) as { failIfDeleted?: unknown }).failIfDeleted,
        );
    }

    it("is reported instead of registered again", async () => {
        const events: VerityMachineConnectionEvent[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>(
            async () =>
                new Response(
                    JSON.stringify({ code: "machine_deleted", error: "Machine was deleted" }),
                    { status: 410 },
                ),
        );
        const machine = client({
            fetch,
            onConnectionChanged: (event) => events.push(event),
            socket: new FakeSocket(),
        });

        machine.start();
        await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ reason: "machine_deleted" }));

        expect(refusals(fetch)).toEqual([true]);
        expect(events).toEqual([
            { status: "connecting" },
            {
                message: "This computer was removed from Verity Harness.",
                reason: "machine_deleted",
                status: "disconnected",
            },
        ]);
    });

    it("is registered again once, right after the person pairs it", async () => {
        vi.useFakeTimers();
        try {
            const sockets: FakeSocket[] = [];
            const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(registeredAnswer());
            const machine = client({
                afterPairing: true,
                fetch,
                socket: () => {
                    const socket = new FakeSocket();
                    sockets.push(socket);
                    return socket;
                },
            });

            machine.start();
            await settle();
            sockets[0]?.trigger("connect_error");
            await settle(RETRY_INTERVAL_MS);

            // After Verity Harness has this computer again, a later deletion is never undone.
            expect(refusals(fetch)).toEqual([false, true]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("is reported while connected and stops the connection", async () => {
        const { socket, events } = await connectedWithEvents();
        socket.update({ machineId: "another-machine", t: "delete-machine" });
        socket.update({ id: "session-1", t: "update-session" });
        expect(socket.disconnectCount).toBe(0);
        expect(events.at(-1)).toEqual({ status: "connected" });

        socket.update({ machineId: "machine-1", t: "delete-machine" });

        expect(socket.disconnectCount).toBe(1);
        expect(events.at(-1)).toEqual({
            message: "This computer was removed from Verity Harness.",
            reason: "machine_deleted",
            status: "disconnected",
        });
    });
});

async function connectedWithEvents(): Promise<{
    events: VerityMachineConnectionEvent[];
    socket: FakeSocket;
}> {
    const socket = new FakeSocket();
    const events: VerityMachineConnectionEvent[] = [];
    const machine = client({
        fetch: async () => REGISTERED(),
        onConnectionChanged: (event) => events.push(event),
        socket,
    });
    machine.start();
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ status: "connected" }));
    return { events, socket };
}

describe("VerityMachineClient socket revalidation", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("registers again after a connect error and stops once Verity Harness refuses the credentials", async () => {
        const sockets: FakeSocket[] = [];
        const events: VerityMachineConnectionEvent[] = [];
        const fetch = vi
            .fn<typeof globalThis.fetch>()
            .mockResolvedValueOnce(registeredAnswer())
            .mockResolvedValue(refusedAnswer(401));
        const machine = client({
            fetch,
            onConnectionChanged: (event) => events.push(event),
            socket: () => {
                const socket = new FakeSocket();
                sockets.push(socket);
                return socket;
            },
        });

        machine.start();
        await settle();
        expect(sockets).toHaveLength(1);
        expect(events.at(-1)).toEqual({ status: "connected" });

        sockets[0]?.trigger("connect_error");
        // The socket that never opened is abandoned rather than left reconnecting.
        expect(sockets[0]?.disconnectCount).toBe(1);
        expect(fetch).toHaveBeenCalledTimes(1);

        await settle(RETRY_INTERVAL_MS);
        // The whole registration is made again, and Verity Harness refuses it.
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(sockets).toHaveLength(1);

        await settle(10 * RETRY_INTERVAL_MS);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(events).toEqual([
            { status: "connecting" },
            { status: "connected" },
            {
                message: "The Verity Harness machine connection is unavailable.",
                reason: "verity_unavailable",
                status: "disconnected",
            },
            { status: "connecting" },
            {
                message: "Verity Harness rejected the saved credentials.",
                reason: "credentials_rejected",
                status: "disconnected",
            },
        ]);
        machine.close();
    });

    it("connects again when the repeated registration succeeds", async () => {
        const sockets: FakeSocket[] = [];
        const events: VerityMachineConnectionEvent[] = [];
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(registeredAnswer());
        const machine = client({
            fetch,
            onConnectionChanged: (event) => events.push(event),
            socket: () => {
                const socket = new FakeSocket();
                sockets.push(socket);
                return socket;
            },
        });

        machine.start();
        await settle();
        sockets[0]?.trigger("connect_error");
        await settle(RETRY_INTERVAL_MS);

        expect(fetch).toHaveBeenCalledTimes(2);
        expect(sockets).toHaveLength(2);
        expect(sockets[1]?.connected).toBe(true);
        expect(events.at(-1)).toEqual({ status: "connected" });
        machine.close();
    });

    it("ignores a socket it has already abandoned", async () => {
        const sockets: FakeSocket[] = [];
        const events: VerityMachineConnectionEvent[] = [];
        const machine = client({
            fetch: async () => registeredAnswer(),
            onConnectionChanged: (event) => events.push(event),
            socket: () => {
                const socket = new FakeSocket();
                sockets.push(socket);
                return socket;
            },
        });

        machine.start();
        await settle();
        const abandoned = sockets[0];
        abandoned?.trigger("connect_error");
        const emittedWhenAbandoned = abandoned?.emitted.length ?? 0;
        const eventsWhenAbandoned = events.length;

        // Everything the dead socket still says arrives after it stopped counting.
        abandoned?.trigger("connect");
        abandoned?.trigger("disconnect");
        abandoned?.trigger("connect_error");
        await settle(3 * KEEP_ALIVE_INTERVAL_MS);

        expect(abandoned?.emitted).toHaveLength(emittedWhenAbandoned);
        expect(events).toHaveLength(eventsWhenAbandoned + 2);
        expect(events.slice(eventsWhenAbandoned)).toEqual([
            { status: "connecting" },
            { status: "connected" },
        ]);
        machine.close();
    });
});
