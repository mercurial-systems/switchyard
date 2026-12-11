import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { isAgentPermissionMode, type AgentPermissionMode } from "@verity-harness/base";
import { botNameSchema, taskNameSchema } from "@verity-harness/client";
import type { Context } from "@steve.kite/stdlib";

import { createVeritySpawnSessionId } from "./createVeritySpawnSessionId.js";
import type { VerityModel, VeritySpawnRequest, VeritySpawnTarget } from "./VeritySession.js";

/** How long the phone should wait before asking again about a session it is still owed. */
export const VERITY_HARNESS_SPAWN_RETRY_MS = 2_000;

/**
 * What starting a session from a phone asks of the module it belongs to.
 *
 * The directory has already been checked and created here, and the model, reasoning level and
 * permission mode have already been settled against what this daemon actually offers. What is left
 * is opening the session, which is the daemon's own business; failing at that is a real failure,
 * so it throws.
 */
export interface VeritySpawnOperations {
    /** The daemon's configured permission default for a request that names none. */
    defaultSpawnPermissionMode: () => AgentPermissionMode;
    /** A terminal answer already served during this daemon lifetime. */
    readSpawnResult: (
        clientRequestId: string,
        ctx: Context,
    ) => VeritySpawnResult | undefined | Promise<VeritySpawnResult | undefined>;
    /** Remembers one terminal answer. Pending work is deliberately never stored. */
    rememberSpawnResult: (clientRequestId: string, result: VeritySpawnResult) => void;
    spawnSession: (ctx: Context, request: VeritySpawnRequest) => Promise<VeritySpawnStartResult>;
}

export type VeritySpawnStartResult =
    | { readonly type: "ready"; readonly agentId: string }
    | { readonly type: "pending" };

/** How starting a session from the phone turned out. */
export type VeritySpawnResult =
    | { readonly type: "success"; readonly sessionId: string }
    | {
          readonly type: "pending";
          readonly clientRequestId: string;
          readonly retryAfterMs: number;
      }
    | { readonly type: "requestToApproveDirectoryCreation"; readonly directory: string }
    | { readonly type: "error"; readonly errorMessage: string };

const directorySpawnRequestSchema = Type.Object(
    {
        agent: Type.Literal("verity"),
        approvedNewDirectoryCreation: Type.Optional(Type.Boolean()),
        clientRequestId: Type.String({ maxLength: 256, minLength: 1 }),
        directory: Type.String({ maxLength: 32_768, minLength: 1 }),
        effort: Type.Optional(Type.String({ maxLength: 256 })),
        modelId: Type.Optional(Type.String({ maxLength: 256 })),
        permissionMode: Type.Optional(Type.String({ maxLength: 256 })),
        providerId: Type.Optional(Type.String({ maxLength: 256 })),
        type: Type.Literal("spawn-in-directory"),
    },
    { additionalProperties: true },
);

const verityHarnessConfigurationSchema = Type.Object(
    {
        type: Type.Literal("verity-harness"),
        effort: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
        modelId: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
        permissionMode: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
        providerId: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
    },
    { additionalProperties: false },
);

const verityHarnessSpawnTargetSchema = Type.Union([
    Type.Object(
        { kind: Type.Literal("project"), id: Type.String({ maxLength: 256, minLength: 1 }) },
        { additionalProperties: false },
    ),
    Type.Object(
        { kind: Type.Literal("workspace"), id: Type.String({ maxLength: 256, minLength: 1 }) },
        { additionalProperties: false },
    ),
    Type.Object(
        {
            kind: Type.Literal("newWorkspace"),
            projectId: Type.String({ maxLength: 256, minLength: 1 }),
        },
        { additionalProperties: false },
    ),
    Type.Object(
        {
            kind: Type.Literal("projectFolder"),
            projectPath: Type.String({ maxLength: 32_768, minLength: 1 }),
        },
        { additionalProperties: false },
    ),
    // A bot is always given its name here. The phone has the person type one before anything is
    // made, so the daemon never has to invent one and the folder is named from the start.
    Type.Object(
        { kind: Type.Literal("bot"), name: botNameSchema },
        { additionalProperties: false },
    ),
    Type.Object(
        { kind: Type.Literal("task"), name: Type.Optional(taskNameSchema) },
        { additionalProperties: false },
    ),
]);

const verityHarnessSpawnRequestSchema = Type.Object(
    {
        type: Type.Literal("verity-harness-spawn"),
        agentConfiguration: Type.Optional(verityHarnessConfigurationSchema),
        clientRequestId: Type.String({ maxLength: 256, minLength: 1 }),
        target: verityHarnessSpawnTargetSchema,
    },
    { additionalProperties: false },
);

const verityHarnessSpawnIdentitySchema = Type.Object(
    {
        type: Type.Literal("verity-harness-spawn"),
        clientRequestId: Type.String({ maxLength: 256, minLength: 1 }),
    },
    { additionalProperties: true },
);

/**
 * Starts a session because somebody asked for one from their phone.
 *
 * Creating a directory on somebody's computer is not something to do quietly,
 * so a directory that does not exist is reported back and only created once the
 * person has said yes. Everything else that can be wrong — a model this daemon
 * does not have, a reasoning level that model does not offer — is answered as a
 * plain refusal rather than a silent substitution, because a session running on
 * something other than what was asked for is worse than no session.
 */
export async function handleVeritySpawnSession(options: {
    ctx: Context;
    operations: VeritySpawnOperations;
    machineId: string;
    models: readonly VerityModel[];
    params: unknown;
    remoteSessionId: (agentId: string) => Promise<string | undefined>;
    signal?: AbortSignal;
}): Promise<VeritySpawnResult> {
    if (Value.Check(verityHarnessSpawnIdentitySchema, options.params)) {
        const cached = await options.operations.readSpawnResult(
            options.params.clientRequestId,
            options.ctx,
        );
        if (cached !== undefined) return cached;
        if (!Value.Check(verityHarnessSpawnRequestSchema, options.params)) {
            return rememberTerminal(options.operations, options.params.clientRequestId, {
                errorMessage:
                    "Verity Harness asked for a session Verity Harness does not know how to start.",
                type: "error",
            });
        }
        return await handleVerityHarnessSpawn(options, options.params);
    }

    try {
        if (!Value.Check(directorySpawnRequestSchema, options.params)) {
            throw new Error(
                "Verity Harness asked for a session Verity Harness does not know how to start.",
            );
        }
        const request = options.params;
        options.signal?.throwIfAborted();
        const directory = resolveDirectory(request.directory);
        const found = await inspectDirectory(directory);
        options.signal?.throwIfAborted();
        if (found === "not-directory") throw new Error("That path is not a directory.");
        if (found === "missing" && request.approvedNewDirectoryCreation !== true) {
            return { directory, type: "requestToApproveDirectoryCreation" };
        }
        if (found === "missing") await mkdir(directory, { recursive: true });
        options.signal?.throwIfAborted();

        const model = chooseModel(options.models, request.modelId, request.providerId);
        const effort = request.effort ?? model.defaultEffort;
        if (!model.effortLevels.includes(effort)) {
            throw new Error("That reasoning level is not available for this model.");
        }
        const permissionMode = request.permissionMode ?? "auto";
        if (!isAgentPermissionMode(permissionMode)) {
            throw new Error("That permission mode is not one Verity Harness has.");
        }
        const sessionId = createVeritySpawnSessionId(options.machineId, request.clientRequestId);
        options.signal?.throwIfAborted();
        const started = await options.operations.spawnSession(options.ctx, {
            cwd: directory,
            effort,
            modelId: model.id,
            permissionMode: permissionMode as AgentPermissionMode,
            providerId: model.providerId,
            sessionId,
        });
        if (started.type === "pending") {
            return {
                clientRequestId: request.clientRequestId,
                retryAfterMs: VERITY_HARNESS_SPAWN_RETRY_MS,
                type: "pending",
            };
        }
        // Verity Harness cannot open a session it has not been told about yet, so a session
        // whose remote identity is still being created is reported as owed.
        const remoteSessionId = await options.remoteSessionId(started.agentId);
        if (remoteSessionId === undefined) {
            return {
                clientRequestId: request.clientRequestId,
                retryAfterMs: VERITY_HARNESS_SPAWN_RETRY_MS,
                type: "pending",
            };
        }
        return { sessionId: remoteSessionId, type: "success" };
    } catch (error) {
        return {
            errorMessage:
                error instanceof Error
                    ? error.message
                    : "Verity Harness could not start that session.",
            type: "error",
        };
    }
}

async function handleVerityHarnessSpawn(
    options: {
        ctx: Context;
        operations: VeritySpawnOperations;
        machineId: string;
        models: readonly VerityModel[];
        remoteSessionId: (agentId: string) => Promise<string | undefined>;
        signal?: AbortSignal;
    },
    request: typeof verityHarnessSpawnRequestSchema.static,
): Promise<VeritySpawnResult> {
    try {
        options.signal?.throwIfAborted();
        const configuration = request.agentConfiguration;
        const model = chooseModel(
            options.models,
            configuration?.modelId,
            configuration?.providerId,
        );
        const effort = configuration?.effort ?? model.defaultEffort;
        if (!model.effortLevels.includes(effort)) {
            throw new Error("That reasoning level is not available for this model.");
        }
        const permissionMode =
            configuration?.permissionMode ?? options.operations.defaultSpawnPermissionMode();
        if (!isAgentPermissionMode(permissionMode)) {
            throw new Error("That permission mode is not one Verity Harness has.");
        }
        const sessionId = createVeritySpawnSessionId(options.machineId, request.clientRequestId);
        const workspaceId = createVeritySpawnSessionId(
            options.machineId,
            `${request.clientRequestId}:workspace`,
        );
        const target: VeritySpawnTarget =
            request.target.kind === "projectFolder"
                ? { ...request.target, projectPath: resolveDirectory(request.target.projectPath) }
                : request.target.kind === "bot" || request.target.kind === "task"
                  ? {
                        ...request.target,
                        id: createVeritySpawnSessionId(
                            options.machineId,
                            `${request.clientRequestId}:${request.target.kind}`,
                        ),
                    }
                  : request.target;
        options.signal?.throwIfAborted();
        const started = await options.operations.spawnSession(options.ctx, {
            effort,
            modelId: model.id,
            permissionMode,
            providerId: model.providerId,
            sessionId,
            target,
            workspaceId,
        });
        if (started.type === "pending") {
            return {
                clientRequestId: request.clientRequestId,
                retryAfterMs: VERITY_HARNESS_SPAWN_RETRY_MS,
                type: "pending",
            };
        }
        const remoteSessionId = await options.remoteSessionId(started.agentId);
        if (remoteSessionId === undefined) {
            return {
                clientRequestId: request.clientRequestId,
                retryAfterMs: VERITY_HARNESS_SPAWN_RETRY_MS,
                type: "pending",
            };
        }
        return rememberTerminal(options.operations, request.clientRequestId, {
            sessionId: remoteSessionId,
            type: "success",
        });
    } catch (error) {
        return rememberTerminal(options.operations, request.clientRequestId, {
            errorMessage:
                error instanceof Error
                    ? error.message
                    : "Verity Harness could not start that session.",
            type: "error",
        });
    }
}

function rememberTerminal(
    operations: VeritySpawnOperations,
    clientRequestId: string,
    result: VeritySpawnResult,
): VeritySpawnResult {
    operations.rememberSpawnResult(clientRequestId, result);
    return result;
}

function chooseModel(
    models: readonly VerityModel[],
    modelId: string | undefined,
    providerId: string | undefined,
): VerityModel {
    const wanted = models.find(
        (model) =>
            (modelId === undefined || model.id === modelId) &&
            (providerId === undefined || model.providerId === providerId),
    );
    if (wanted === undefined)
        throw new Error("That model is not available in this Verity Harness.");
    return wanted;
}

function resolveDirectory(value: string): string {
    const expanded =
        value === "~"
            ? homedir()
            : /^~[\\/]/.test(value)
              ? resolve(homedir(), value.slice(2))
              : value;
    if (!isAbsolute(expanded)) throw new Error("A session directory must be an absolute path.");
    return resolve(expanded);
}

async function inspectDirectory(path: string): Promise<"directory" | "missing" | "not-directory"> {
    try {
        return (await stat(path)).isDirectory() ? "directory" : "not-directory";
    } catch (error) {
        if (error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT") {
            return "missing";
        }
        throw error;
    }
}
