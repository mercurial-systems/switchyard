import { openVerityPluginEventStream } from "./openVerityPluginEventStream.js";
import type { VerityMcpTransport } from "./startVerityMcpServer.js";
import {
    verityWorkspaceEventSchema,
    type VerityWorkspaceEvent,
    type VerityWorkspaceSubscription,
} from "./types.js";

export async function subscribeVerityWorkspaces(
    handler: (event: VerityWorkspaceEvent) => void | Promise<void>,
    transport: VerityMcpTransport,
): Promise<VerityWorkspaceSubscription> {
    let closing = false;
    let failure: string | undefined;
    let status: VerityWorkspaceSubscription["status"] = "connected";
    const stream = await openVerityPluginEventStream({
        eventSchema: verityWorkspaceEventSchema,
        label: "workspace",
        onEvent: (event) =>
            Promise.resolve()
                .then(() => handler(event))
                .catch((error: unknown) => {
                    warn(
                        `The Verity Harness workspace subscriber failed. ${errorToMessage(error)}`,
                    );
                }),
        path: "/workspaces/events",
        socketPath: transport.socketPath,
        token: transport.token,
    });
    void stream.closed.then((error) => {
        status = "closed";
        if (closing) return;
        failure = error.message;
        warn(`The Verity Harness workspace stream closed. ${error.message}`);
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
        // Plugin logging is diagnostic and cannot fail workspace event delivery.
    }
}
