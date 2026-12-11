import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { Context } from "@steve.kite/stdlib";

import { connectVeritySocket } from "./connectVeritySocket.js";
import {
    createVerityMachineMetadata,
    type VerityMachineMetadata,
} from "./createVerityMachineMetadata.js";
import { readVerityCliMachineId } from "./credentials/readVerityCliMachineId.js";
import {
    decryptVerityPayload,
    encryptVerityPayload,
    wrapVerityDataKey,
} from "./crypto/verityEncryption.js";
import {
    handleVeritySpawnSession,
    type VeritySpawnOperations,
    type VeritySpawnResult,
} from "./handleVeritySpawnSession.js";
import type {
    VerityConnectionConfiguration,
    VerityEncryptionVariant,
} from "./VerityCredentials.js";
import type { VerityModel } from "./VeritySession.js";
import type { VeritySocket } from "./VeritySessionClient.js";
import { VeritySessionSockets, type VeritySessionTransport } from "./VeritySessionSockets.js";

const HTTP_TIMEOUT_MS = 15_000;
const RETRY_INTERVAL_MS = 5_000;
const KEEP_ALIVE_INTERVAL_MS = 20_000;

/** How long a spawned session is given to be published before the phone is told to wait. */
const SPAWN_PUBLISH_TIMEOUT_MS = 10_000;

export interface VerityMachineClientOptions {
    /**
     * The person just paired this computer, so a machine their account deleted is registered again.
     * Otherwise Verity Harness is asked to refuse it, and the deletion is reported as `machine_deleted`.
     */
    readonly afterPairing?: boolean;
    readonly configuration: VerityConnectionConfiguration;
    /** The lifetime this client's own work runs on; it outlives whoever created it. */
    readonly context: Context;
    readonly fetch?: typeof fetch;
    readonly operations: VeritySpawnOperations;
    readonly models: () => readonly VerityModel[];
    readonly onConnectionChanged?: (event: VerityMachineConnectionEvent) => void;
    /** Verity Harness changed how this machine's sessions travel; see {@link VeritySessionSockets}. */
    readonly onSessionTransportChanged?: (transport: VeritySessionTransport) => Promise<void>;
    /** The session Verity Harness should open, once Verity Harness has published it. */
    readonly remoteSessionId: (agentId: string) => Promise<string | undefined>;
    /** Only a test supplies this; left out, the client opens its own connection to Verity Harness. */
    readonly socketFactory?: (url: string, options: Record<string, unknown>) => VeritySocket;
    readonly version: string;
}

export type VerityMachineConnectionEvent =
    | { readonly status: "connected" }
    | { readonly status: "connecting" }
    | {
          readonly message: string;
          readonly reason: VerityMachineDisconnectReason;
          readonly status: "disconnected";
      };

/**
 * Why the machine is not reachable. `machine_id_taken` means another Verity Harness account already owns
 * this machine identity, which happens after re-pairing to a different account: repeating the
 * same identity can never succeed, so the owner must mint a new one. `machine_deleted` means the
 * account deleted this computer, from the phone or anywhere else, so the owner unlinks it.
 */
export type VerityMachineDisconnectReason =
    | "credentials_rejected"
    | "verity_unavailable"
    | "machine_deleted"
    | "machine_id_taken";

/** How a registration ended: accepted, refused or unavailable for a reason, or never finished. */
export type VerityMachineRegistrationOutcome =
    | "closed"
    | "registered"
    | VerityMachineDisconnectReason;

const REGISTRATION_FAILURE_MESSAGES: Record<VerityMachineDisconnectReason, string> = {
    credentials_rejected: "Verity Harness rejected the saved credentials.",
    verity_unavailable: "The Verity Harness machine connection is unavailable.",
    machine_deleted: "This computer was removed from Verity Harness.",
    machine_id_taken:
        "This computer's Verity Harness identity belongs to another Verity Harness account.",
};

class VerityMachineRegistrationError extends Error {
    readonly reason: VerityMachineDisconnectReason;

    constructor(reason: VerityMachineDisconnectReason) {
        super(REGISTRATION_FAILURE_MESSAGES[reason]);
        this.name = "VerityMachineRegistrationError";
        this.reason = reason;
    }
}

const machineSchema = Type.Object(
    {
        machine: Type.Object(
            {
                daemonStateVersion: Type.Number(),
                metadata: Type.Optional(Type.String()),
                metadataVersion: Type.Number(),
            },
            { additionalProperties: true },
        ),
    },
    { additionalProperties: true },
);

const acknowledgementSchema = Type.Object(
    {
        metadata: Type.Optional(Type.String()),
        result: Type.Optional(Type.String()),
        version: Type.Optional(Type.Number()),
    },
    { additionalProperties: true },
);

const rpcRequestSchema = Type.Object(
    { method: Type.String(), params: Type.String() },
    { additionalProperties: true },
);

const recordSchema = Type.Record(Type.String(), Type.Unknown());

const deleteMachineUpdateSchema = Type.Object(
    {
        body: Type.Object(
            { machineId: Type.String(), t: Type.Literal("delete-machine") },
            { additionalProperties: true },
        ),
    },
    { additionalProperties: true },
);

/**
 * This computer, as it appears in Verity Harness.
 *
 * A machine is what a person picks before there is any session to pick: it says
 * this Verity Harness is here, what it can run, and that it will start something new when
 * asked. It keeps itself registered and reachable for as long as the daemon runs.
 */
export class VerityMachineClient {
    readonly #options: VerityMachineClientOptions;
    readonly #closeController = new AbortController();
    readonly #machineId: string;
    /** Every published session travels over this machine's connection. */
    readonly sessions: VeritySessionSockets;
    #closed = false;
    #keepAliveTimer: NodeJS.Timeout | undefined;
    #metadataBase: Record<string, unknown> = {};
    #metadataVersion = 0;
    #retryTimer: NodeJS.Timeout | undefined;
    #siblingMachineId: string | undefined;
    #socket: VeritySocket | undefined;
    #connectionKey = "";
    /**
     * Which socket the client is currently living with.
     *
     * A socket cannot be unsubscribed from, so a torn-down one keeps its
     * listeners and its in-flight acknowledgements. Every handler and callback
     * carries the generation it was created under and does nothing once that
     * generation has passed.
     */
    #generation = 0;
    /** A registration request is in flight, so a second `start` would duplicate it. */
    #registering = false;
    /** Verity Harness accepted this machine once, so it never recreates it after a deletion. */
    #registered = false;
    #settleFirstRegistration!: (outcome: VerityMachineRegistrationOutcome) => void;
    readonly #firstRegistration = new Promise<VerityMachineRegistrationOutcome>((resolve) => {
        this.#settleFirstRegistration = resolve;
    });

    constructor(options: VerityMachineClientOptions) {
        const machineId = options.configuration.machineId;
        if (machineId === undefined) {
            throw new Error("Verity Harness has no Verity Harness machine identity to register.");
        }
        this.#machineId = machineId;
        this.#options = options;
        this.sessions = new VeritySessionSockets({
            configuration: options.configuration,
            context: options.context,
            ...(options.onSessionTransportChanged === undefined
                ? {}
                : { onTransportChanged: options.onSessionTransportChanged }),
            ...(options.socketFactory === undefined
                ? {}
                : { socketFactory: options.socketFactory }),
            version: options.version,
        });
    }

    /** Registers this computer with Verity Harness and keeps it reachable. */
    start(): void {
        if (
            this.#closed ||
            this.#registering ||
            this.#socket !== undefined ||
            this.#retryTimer !== undefined
        ) {
            return;
        }
        this.#registering = true;
        this.#announce({ status: "connecting" });
        void this.#registerAndConnect().then(
            () => {
                this.#registering = false;
                this.#settleFirstRegistration("registered");
            },
            (error: unknown) => {
                this.#registering = false;
                const reason =
                    error instanceof VerityMachineRegistrationError
                        ? error.reason
                        : "verity_unavailable";
                this.#settleFirstRegistration(reason);
                this.#announce({
                    message: REGISTRATION_FAILURE_MESSAGES[reason],
                    reason,
                    status: "disconnected",
                });
                if (reason !== "verity_unavailable") {
                    // A rejected credential, a taken identity or a deleted computer never improves
                    // by repeating the request; the owner acts on whichever Verity Harness reported.
                    this.#options.context.log.debug(
                        "Verity Harness machine registration was refused.",
                        { reason },
                        error,
                    );
                } else {
                    this.#options.context.log.debug(
                        "Verity Harness machine registration will retry.",
                        {},
                        error,
                    );
                    this.#scheduleRetry();
                }
            },
        );
    }

    /**
     * Settles with how the first registration went, or `closed` if the client closed first.
     *
     * A computer publishes its sessions only once Verity Harness has answered for the computer itself, so
     * one the account deleted never puts its sessions back on the phone before it learns that.
     */
    async firstRegistration(): Promise<VerityMachineRegistrationOutcome> {
        return await this.#firstRegistration;
    }

    /** Stops appearing in Verity Harness and releases everything held for it. */
    close(): void {
        if (this.#closed) return;
        this.#closed = true;
        this.#settleFirstRegistration("closed");
        this.#closeController.abort();
        if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
        this.#retryTimer = undefined;
        this.#teardownSocket();
        this.sessions.close();
    }

    /** Refreshes a CLI linked after the desktop QR, without restarting any Agent work. */
    async refreshSibling(): Promise<void> {
        const sibling = await this.#readSibling();
        if (this.#closed) return;
        this.#siblingMachineId = sibling;
        const socket = this.#socket;
        if (socket?.connected && this.#metadataBase.siblingMachineId !== sibling) {
            await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(
                    () =>
                        reject(
                            new Error(
                                "Verity Harness could not confirm the CLI machine link. Try again.",
                            ),
                        ),
                    HTTP_TIMEOUT_MS,
                );
                this.#syncMetadata(socket, this.#generation, this.#metadataVersion, 0, (error) => {
                    clearTimeout(timeout);
                    if (error) reject(error);
                    else resolve();
                });
            });
        }
        // An absent CLI is normal for Agent-only setups. An existing but unverified CLI
        // must not make an explicit desktop refresh look like successful dual linking.
        const cliHome = this.#options.configuration.cliHome;
        if (
            sibling === undefined &&
            cliHome !== undefined &&
            (await readVerityCliMachineId(cliHome)) !== undefined
        ) {
            throw new Error(
                "Verity Harness CLI must use the same V2 account and server as Verity Harness. Existing sign-ins were kept.",
            );
        }
    }

    #readSibling(): Promise<string | undefined> {
        const configuration = this.#options.configuration;
        return configuration.cliHome === undefined
            ? Promise.resolve(undefined)
            : readVerityCliMachineId(configuration.cliHome, configuration);
    }

    async #registerAndConnect(): Promise<void> {
        // Verity Harness CLI may have been installed since this daemon last registered, so who this
        // machine is paired with is read again every time the pairing is published.
        this.#siblingMachineId = await this.#readSibling();
        const metadata = this.#metadata();
        const encryption = this.#options.configuration.credentials.encryption;
        const dataEncryptionKey =
            encryption.type === "dataKey"
                ? Buffer.from(
                      wrapVerityDataKey(encryption.machineKey, encryption.publicKey),
                  ).toString("base64")
                : undefined;
        const response = await (this.#options.fetch ?? fetch)(
            `${this.#options.configuration.serverUrl}/v1/machines`,
            {
                body: JSON.stringify({
                    daemonState: this.#encode(this.#daemonState()),
                    ...(dataEncryptionKey === undefined ? {} : { dataEncryptionKey }),
                    // Coming back after the account deleted this computer would undo the deletion.
                    failIfDeleted: this.#registered || this.#options.afterPairing !== true,
                    id: this.#machineId,
                    metadata: this.#encode(metadata),
                }),
                headers: {
                    Authorization: `Bearer ${this.#options.configuration.credentials.token}`,
                    "Content-Type": "application/json",
                    "X-Verity-Client": `verity-daemon/${this.#options.version}`,
                },
                method: "POST",
                signal: AbortSignal.any([
                    AbortSignal.timeout(HTTP_TIMEOUT_MS),
                    this.#closeController.signal,
                ]),
            },
        );
        if (!response.ok) {
            throw new VerityMachineRegistrationError(await registrationFailureReason(response));
        }
        const body: unknown = await response.json();
        if (!Value.Check(machineSchema, body)) {
            throw new Error("Verity Harness returned a machine Verity Harness could not read.");
        }
        if (this.#closed) return;
        this.#registered = true;
        const remote = this.#decode(body.machine.metadata);
        if (Value.Check(recordSchema, remote)) this.#metadataBase = remote;
        this.#connect(body.machine.metadataVersion, body.machine.daemonStateVersion);
    }

    #connect(metadataVersion: number, daemonStateVersion: number): void {
        this.#metadataVersion = metadataVersion;
        const generation = ++this.#generation;
        const socket = (this.#options.socketFactory ?? connectVeritySocket)(
            this.#options.configuration.serverUrl,
            {
                auth: {
                    clientType: "machine-scoped",
                    verityClient: `verity-daemon/${this.#options.version}`,
                    machineId: this.#machineId,
                    token: this.#options.configuration.credentials.token,
                },
                autoConnect: false,
                path: "/v1/updates",
                reconnection: true,
                transports: ["websocket"],
                withCredentials: true,
            },
        );
        socket.on("connect", () => {
            if (!this.#isCurrent(generation)) return;
            this.#announce({ status: "connected" });
            socket.emit("rpc-register", { method: `${this.#machineId}:spawn-verity-session` });
            this.#syncMetadata(socket, generation, metadataVersion, 0);
            this.#syncDaemonState(socket, generation, daemonStateVersion, 0);
            this.#sendAlive(socket);
            this.sessions.connected(socket);
        });
        socket.on("update", (update: unknown) => {
            if (!this.#isCurrent(generation)) return;
            if (this.sessions.route(update)) return;
            if (
                Value.Check(deleteMachineUpdateSchema, update) &&
                update.body.machineId === this.#machineId
            ) {
                // The account deleted this computer while it was connected. Nothing more is
                // published for it; the owner unlinks, as it would after a deletion offline.
                this.#teardownSocket();
                this.#announce({
                    message: REGISTRATION_FAILURE_MESSAGES.machine_deleted,
                    reason: "machine_deleted",
                    status: "disconnected",
                });
            }
        });
        socket.on("rpc-request", (request: unknown, callback: (response: string) => void) => {
            if (!this.#isCurrent(generation)) return;
            if (this.sessions.rpc(request, callback)) return;
            void this.#handleRpcRequest(request, callback);
        });
        socket.on("disconnect", () => {
            if (!this.#isCurrent(generation)) return;
            this.sessions.disconnected();
            // Socket.IO reconnects a dropped connection itself, and the machine
            // registration it was built on is still good, so this only reports.
            this.#announce({
                message: "The connection to Verity Harness was lost.",
                reason: "verity_unavailable",
                status: "disconnected",
            });
        });
        socket.on("connect_error", () => {
            if (!this.#isCurrent(generation)) return;
            this.#announce({
                message: "The Verity Harness machine connection is unavailable.",
                reason: "verity_unavailable",
                status: "disconnected",
            });
            // A connection that never opened may have been refused by the
            // registration behind it, so the socket is abandoned and the whole
            // registration is made again rather than reconnected blindly.
            this.#teardownSocket();
            this.#scheduleRetry();
        });
        this.#socket = socket;
        this.#keepAliveTimer = setInterval(() => this.#sendAlive(socket), KEEP_ALIVE_INTERVAL_MS);
        this.#keepAliveTimer.unref();
        socket.connect();
    }

    /** Abandons the current socket, so nothing it says afterwards is acted on. */
    #teardownSocket(): void {
        if (this.#keepAliveTimer !== undefined) clearInterval(this.#keepAliveTimer);
        this.#keepAliveTimer = undefined;
        this.#generation += 1;
        const socket = this.#socket;
        this.#socket = undefined;
        if (socket !== undefined) this.sessions.disconnected();
        socket?.disconnect();
    }

    /** Whether the socket a handler belongs to is still the one in use. */
    #isCurrent(generation: number): boolean {
        return !this.#closed && generation === this.#generation;
    }

    async #handleRpcRequest(request: unknown, callback: (response: string) => void): Promise<void> {
        let answer: VeritySpawnResult;
        if (
            !Value.Check(rpcRequestSchema, request) ||
            request.method !== `${this.#machineId}:spawn-verity-session`
        ) {
            answer = {
                errorMessage: "Verity Harness sent a request Verity Harness does not serve.",
                type: "error",
            };
        } else {
            answer = await handleVeritySpawnSession({
                ctx: this.#options.context,
                operations: this.#options.operations,
                machineId: this.#machineId,
                models: this.#options.models(),
                params: this.#decode(request.params),
                remoteSessionId: (agentId) => this.#awaitRemoteSession(agentId),
                signal: this.#closeController.signal,
            });
        }
        callback(this.#encode(answer));
    }

    /**
     * Waits briefly for a freshly started session to reach Verity Harness.
     *
     * Publishing takes a round trip of its own, and the phone is holding a
     * request open, so this waits only as long as is reasonable and then tells
     * the phone to ask again rather than leaving it hanging.
     */
    async #awaitRemoteSession(agentId: string): Promise<string | undefined> {
        const deadline = Date.now() + SPAWN_PUBLISH_TIMEOUT_MS;
        while (Date.now() < deadline && !this.#closed) {
            const remoteSessionId = await this.#options.remoteSessionId(agentId);
            if (remoteSessionId !== undefined) return remoteSessionId;
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, 250);
                timer.unref();
            });
        }
        return undefined;
    }

    #metadata(): VerityMachineMetadata {
        return createVerityMachineMetadata({
            configuration: this.#options.configuration,
            models: this.#options.models(),
            ...(this.#siblingMachineId === undefined
                ? {}
                : { siblingMachineId: this.#siblingMachineId }),
            version: this.#options.version,
        });
    }

    #syncMetadata(
        socket: VeritySocket,
        generation: number,
        version: number,
        attempt: number,
        settled?: (error?: Error) => void,
    ): void {
        if (!this.#isCurrent(generation) || attempt >= 3) {
            settled?.(
                new Error("Verity Harness could not update the CLI machine link. Try again."),
            );
            return;
        }
        const { siblingMachineId: _previousSibling, ...base } = this.#metadataBase;
        const metadata = {
            ...base,
            ...this.#metadata(),
            // The name is the person's to choose, so Verity Harness never writes over it.
            ...(typeof this.#metadataBase.displayName === "string"
                ? { displayName: this.#metadataBase.displayName }
                : {}),
        };
        socket.emit(
            "machine-update-metadata",
            {
                expectedVersion: version,
                machineId: this.#machineId,
                metadata: this.#encode(metadata),
            },
            (answer: unknown) => {
                if (!this.#isCurrent(generation)) return;
                if (!Value.Check(acknowledgementSchema, answer)) return;
                if (answer.result === "success") {
                    this.#metadataBase = metadata;
                    this.#metadataVersion = answer.version ?? version + 1;
                    settled?.();
                    return;
                }
                if (answer.result === "version-mismatch" && answer.version !== undefined) {
                    const latest = this.#decode(answer.metadata);
                    if (Value.Check(recordSchema, latest)) this.#metadataBase = latest;
                    this.#syncMetadata(socket, generation, answer.version, attempt + 1, settled);
                } else {
                    settled?.(
                        new Error("Verity Harness did not accept the CLI machine link. Try again."),
                    );
                }
            },
        );
    }

    #syncDaemonState(
        socket: VeritySocket,
        generation: number,
        version: number,
        attempt: number,
    ): void {
        if (!this.#isCurrent(generation) || attempt >= 3) return;
        socket.emit(
            "machine-update-state",
            {
                daemonState: this.#encode(this.#daemonState()),
                expectedVersion: version,
                machineId: this.#machineId,
            },
            (answer: unknown) => {
                if (!this.#isCurrent(generation)) return;
                if (
                    Value.Check(acknowledgementSchema, answer) &&
                    answer.result === "version-mismatch" &&
                    answer.version !== undefined
                ) {
                    this.#syncDaemonState(socket, generation, answer.version, attempt + 1);
                }
            },
        );
    }

    #sendAlive(socket: VeritySocket): void {
        socket.emit("machine-alive", { machineId: this.#machineId, time: Date.now() });
    }

    #daemonState(): Record<string, unknown> {
        return { pid: process.pid, startedAt: Date.now(), status: "running" };
    }

    #scheduleRetry(): void {
        if (this.#closed || this.#retryTimer !== undefined) return;
        this.#retryTimer = setTimeout(() => {
            this.#retryTimer = undefined;
            this.start();
        }, RETRY_INTERVAL_MS);
        this.#retryTimer.unref();
    }

    #announce(event: VerityMachineConnectionEvent): void {
        if (this.#closed) return;
        const key =
            event.status === "disconnected"
                ? `${event.status}:${event.reason}:${event.message}`
                : event.status;
        if (this.#connectionKey === key) return;
        this.#connectionKey = key;
        this.#options.onConnectionChanged?.(event);
    }

    #encode(value: unknown): string {
        return Buffer.from(encryptVerityPayload(this.#key(), this.#variant(), value)).toString(
            "base64",
        );
    }

    #decode(value: string | undefined): unknown {
        if (value === undefined) return undefined;
        return decryptVerityPayload(
            this.#key(),
            this.#variant(),
            new Uint8Array(Buffer.from(value, "base64")),
        );
    }

    #key(): Uint8Array {
        const encryption = this.#options.configuration.credentials.encryption;
        return encryption.type === "dataKey" ? encryption.machineKey : encryption.secret;
    }

    #variant(): VerityEncryptionVariant {
        return this.#options.configuration.credentials.encryption.type;
    }
}

/** Reads why Verity Harness refused a machine registration; only an explicit code names the identity. */
async function registrationFailureReason(
    response: Response,
): Promise<VerityMachineDisconnectReason> {
    if (response.status === 401 || response.status === 403) return "credentials_rejected";
    if (response.status !== 409 && response.status !== 410) return "verity_unavailable";
    const body: unknown = await response.json().catch(() => undefined);
    const code = Value.Check(registrationRefusalSchema, body) ? body.code : undefined;
    if (response.status === 409 && code === "machine_id_taken") return "machine_id_taken";
    if (response.status === 410 && code === "machine_deleted") return "machine_deleted";
    return "verity_unavailable";
}

const registrationRefusalSchema = Type.Object(
    { code: Type.String() },
    { additionalProperties: true },
);
