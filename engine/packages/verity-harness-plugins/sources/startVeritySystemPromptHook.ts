import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

import {
    veritySystemPromptHookCompletionSchema,
    veritySystemPromptHookEventSchema,
    veritySystemPromptHookResultSchema,
    type VeritySystemPromptHook,
    type VeritySystemPromptHookInput,
    type VeritySystemPromptHookResult,
} from "./types.js";
import type { VerityMcpTransport } from "./startVerityMcpServer.js";
import { startVerityPluginEventRegistration } from "./startVerityPluginEventRegistration.js";

const emptyResponseSchema = Type.Object({}, { additionalProperties: false });

export async function startVeritySystemPromptHook(
    handler: (
        input: VeritySystemPromptHookInput,
    ) => VeritySystemPromptHookResult | Promise<VeritySystemPromptHookResult>,
    transport: VerityMcpTransport,
): Promise<VeritySystemPromptHook> {
    const registration = await startVerityPluginEventRegistration({
        deletePath: (registrationId) =>
            `/hooks/system-prompt/${encodeURIComponent(registrationId)}`,
        eventPath: (registrationId) =>
            `/hooks/system-prompt/${encodeURIComponent(registrationId)}/events`,
        eventSchema: veritySystemPromptHookEventSchema,
        label: "system-prompt hook",
        onEvent(event, registrationId) {
            return Promise.resolve()
                .then(() => handler(event.input))
                .then((result) => Value.Decode(veritySystemPromptHookResultSchema, result))
                .then((result) =>
                    transport.request(
                        "POST",
                        `/hooks/system-prompt/${encodeURIComponent(registrationId)}/calls/${encodeURIComponent(event.callId)}`,
                        emptyResponseSchema,
                        Value.Decode(veritySystemPromptHookCompletionSchema, { result }),
                    ),
                )
                .then(() => undefined)
                .catch((error: unknown) => {
                    warn(`The Verity Harness system-prompt hook failed. ${errorToMessage(error)}`);
                });
        },
        registerPath: "/hooks/system-prompt",
        recover: false,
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
        // Plugin logging is diagnostic and cannot fail a hook.
    }
}
