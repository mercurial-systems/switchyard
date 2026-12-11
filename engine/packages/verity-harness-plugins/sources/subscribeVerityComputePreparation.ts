import {
    verityComputePreparationEventSchema,
    type VerityComputeEventSubscription,
    type VerityComputePreparationEvent,
} from "./computeTypes.js";
import { openVerityPluginEventStream } from "./openVerityPluginEventStream.js";
import type { VerityMcpTransport } from "./startVerityMcpServer.js";

export async function subscribeVerityComputePreparation(
    handler: (event: VerityComputePreparationEvent) => void | Promise<void>,
    transport: VerityMcpTransport,
): Promise<VerityComputeEventSubscription> {
    let closing = false;
    let failure: string | undefined;
    let status: VerityComputeEventSubscription["status"] = "connected";
    const stream = await openVerityPluginEventStream({
        eventSchema: verityComputePreparationEventSchema,
        label: "compute preparation",
        onEvent: (event) =>
            Promise.resolve()
                .then(() => handler(event))
                .catch((error: unknown) => {
                    warn(
                        `The Verity Harness compute event subscriber failed. ${errorToMessage(error)}`,
                    );
                }),
        path: "/compute/events",
        socketPath: transport.socketPath,
        token: transport.token,
    });
    void stream.closed.then((error) => {
        status = "closed";
        if (closing) return;
        failure = error.message;
        warn(`The Verity Harness compute preparation stream closed. ${error.message}`);
    });
    return {
        get failure() {
            return failure;
        },
        get status() {
            return status;
        },
        async close() {
            if (closing) return;
            closing = true;
            status = "closed";
            stream.close();
            await stream.closed;
        },
    };
}

function errorToMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function warn(message: string): void {
    try {
        console.warn(message);
    } catch {
        // Plugin logging is diagnostic and cannot fail compute event delivery.
    }
}
