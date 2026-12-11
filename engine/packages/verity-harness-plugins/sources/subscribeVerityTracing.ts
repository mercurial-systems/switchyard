import type { VerityMcpTransport } from "./startVerityMcpServer.js";
import { startVerityPluginEventRegistration } from "./startVerityPluginEventRegistration.js";
import {
    verityTracingEventSchema,
    type VerityTracingEvent,
    type VerityTracingSubscription,
} from "./types.js";

export async function subscribeVerityTracing(
    handler: (event: VerityTracingEvent) => void | Promise<void>,
    transport: VerityMcpTransport,
): Promise<VerityTracingSubscription> {
    const registration = await startVerityPluginEventRegistration({
        deletePath: (registrationId) =>
            `/tracing/subscriptions/${encodeURIComponent(registrationId)}`,
        eventPath: (registrationId) =>
            `/tracing/subscriptions/${encodeURIComponent(registrationId)}/events`,
        eventSchema: verityTracingEventSchema,
        label: "tracing",
        onEvent(event) {
            // Serial handling lets a slow subscriber apply socket backpressure, where Verity Harness's
            // bounded drop-oldest queue owns overload instead of accumulating plugin promises.
            return Promise.resolve()
                .then(() => handler(event))
                .catch((error: unknown) => {
                    warn(`The Verity Harness tracing subscriber failed. ${errorToMessage(error)}`);
                });
        },
        registerPath: "/tracing/subscriptions",
        transport,
    });
    return {
        get failure() {
            return registration.failure;
        },
        get registrationId() {
            return registration.registrationId;
        },
        get status() {
            return registration.status;
        },
        close: () => registration.close(),
    };
}

function errorToMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function warn(message: string): void {
    try {
        console.warn(message);
    } catch {
        // Plugin logging is diagnostic and cannot fail tracing.
    }
}
