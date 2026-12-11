import { type Static, Type } from "@sinclair/typebox";

export const VERITY_HARNESS_COMPUTE_PROGRESS_MESSAGE_MAX_LENGTH = 4_096;

const exact = { additionalProperties: false } as const;
const nonEmptyText = Type.String({
    maxLength: VERITY_HARNESS_COMPUTE_PROGRESS_MESSAGE_MAX_LENGTH,
    minLength: 1,
});
const instanceIdSchema = Type.String({ maxLength: 128, minLength: 1 });

export const VERITY_HARNESS_COMPUTE_DEFAULT_COMMAND_TIMEOUT_MS = 30_000;
export const VERITY_HARNESS_COMPUTE_DEFAULT_PROVISIONING_TIMEOUT_MS = 5 * 60_000;
export const VERITY_HARNESS_COMPUTE_MAX_PROVISIONING_TIMEOUT_MS = 30 * 60_000;
export const VERITY_HARNESS_COMPUTE_PROVISIONING_ACK_TIMEOUT_MS = 30_000;
export const VERITY_HARNESS_COMPUTE_MAX_COMMAND_TIMEOUT_MS = 5 * 60_000;
export const VERITY_HARNESS_COMPUTE_MAX_COMMAND_OUTPUT_BYTES = 1024 * 1024;
export const VERITY_HARNESS_COMPUTE_MAX_FILE_BYTES = 1024 * 1024;

export const verityComputeInstanceStateSchema = Type.Union([
    Type.Literal("unprovisioned"),
    Type.Literal("provisioning"),
    Type.Literal("ready"),
    Type.Literal("unavailable"),
    Type.Literal("failed"),
    Type.Literal("stopped"),
]);
export type VerityComputeInstanceState = Static<typeof verityComputeInstanceStateSchema>;

export const verityComputeProviderNameSchema = Type.String({
    maxLength: 64,
    minLength: 1,
    pattern: "^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$",
});
export type VerityComputeProviderName = Static<typeof verityComputeProviderNameSchema>;

export const verityComputeProviderManifestSchema = Type.Object(
    { name: verityComputeProviderNameSchema },
    exact,
);
export type VerityComputeProviderManifest = Static<typeof verityComputeProviderManifestSchema>;

export const verityComputeProviderHealthSchema = Type.Union([
    Type.Literal("healthy"),
    Type.Literal("degraded"),
    Type.Literal("failed"),
]);
export type VerityComputeProviderHealth = Static<typeof verityComputeProviderHealthSchema>;

export const verityComputeProviderContributionSchema = Type.Object(
    {
        health: verityComputeProviderHealthSchema,
        name: verityComputeProviderNameSchema,
        provisioningTimeoutMs: Type.Integer({
            maximum: VERITY_HARNESS_COMPUTE_MAX_PROVISIONING_TIMEOUT_MS,
            minimum: 1,
        }),
    },
    exact,
);
export type VerityComputeProviderContribution = Static<
    typeof verityComputeProviderContributionSchema
>;

export const verityComputeProviderSchema = Type.Object(
    {
        health: verityComputeProviderHealthSchema,
        name: verityComputeProviderNameSchema,
        pluginFolder: Type.String({ maxLength: 255, minLength: 1 }),
        pluginName: nonEmptyText,
        provisioningTimeoutMs: Type.Integer({
            maximum: VERITY_HARNESS_COMPUTE_MAX_PROVISIONING_TIMEOUT_MS,
            minimum: 1,
        }),
    },
    exact,
);
export type VerityComputeProvider = Static<typeof verityComputeProviderSchema>;

export const verityComputeWorkspaceSourceSchema = Type.Union([
    Type.Object(
        {
            path: Type.String({ maxLength: 4_096, minLength: 1 }),
            type: Type.Literal("local_directory"),
        },
        exact,
    ),
]);
export type VerityComputeWorkspaceSource = Static<typeof verityComputeWorkspaceSourceSchema>;

export const verityComputeRelativePathSchema = Type.String({
    maxLength: 4_096,
    minLength: 1,
    pattern: "^(?!/)(?!.*(?:^|/)\\.\\.?(?:/|$))(?!.*\\\\).+$",
});

export const createVerityComputeInputSchema = Type.Object(
    {
        provider: verityComputeProviderNameSchema,
        workspaceSource: verityComputeWorkspaceSourceSchema,
    },
    exact,
);
export type CreateVerityComputeInput = Static<typeof createVerityComputeInputSchema>;
export const startVerityComputeHandlerInputSchema = Type.Object(
    { workspaceSource: verityComputeWorkspaceSourceSchema },
    exact,
);
export type StartVerityComputeHandlerInput = Static<typeof startVerityComputeHandlerInputSchema>;

const verityComputeInstanceBaseSchema = Type.Object(
    {
        createdAt: Type.Integer({ minimum: 0 }),
        instanceId: instanceIdSchema,
        provider: verityComputeProviderNameSchema,
    },
    exact,
);
export const verityComputeInstanceSchema = Type.Union([
    Type.Composite(
        [
            verityComputeInstanceBaseSchema,
            Type.Object(
                {
                    reason: Type.Optional(nonEmptyText),
                    state: Type.Literal("unprovisioned"),
                },
                exact,
            ),
        ],
        exact,
    ),
    Type.Composite(
        [
            verityComputeInstanceBaseSchema,
            Type.Object(
                {
                    state: Type.Union([Type.Literal("provisioning"), Type.Literal("ready")]),
                },
                exact,
            ),
        ],
        exact,
    ),
    Type.Composite(
        [
            verityComputeInstanceBaseSchema,
            Type.Object(
                {
                    reason: nonEmptyText,
                    state: Type.Literal("unavailable"),
                },
                exact,
            ),
        ],
        exact,
    ),
    Type.Composite(
        [
            verityComputeInstanceBaseSchema,
            Type.Object(
                {
                    diedAt: Type.Integer({ minimum: 0 }),
                    reason: nonEmptyText,
                    state: Type.Union([Type.Literal("failed"), Type.Literal("stopped")]),
                },
                exact,
            ),
        ],
        exact,
    ),
]);
export type VerityComputeInstance = Static<typeof verityComputeInstanceSchema>;

export const readVerityComputeInputSchema = Type.Object(
    {
        instanceId: instanceIdSchema,
        path: verityComputeRelativePathSchema,
    },
    exact,
);
export type ReadVerityComputeInput = Static<typeof readVerityComputeInputSchema>;

export const writeVerityComputeInputSchema = Type.Object(
    {
        bytes: Type.Uint8Array({ maxByteLength: VERITY_HARNESS_COMPUTE_MAX_FILE_BYTES }),
        instanceId: instanceIdSchema,
        path: verityComputeRelativePathSchema,
    },
    exact,
);
export type WriteVerityComputeInput = Static<typeof writeVerityComputeInputSchema>;

export const execVerityComputeInputSchema = Type.Object(
    {
        command: Type.String({ maxLength: 64 * 1024, minLength: 1 }),
        instanceId: instanceIdSchema,
        timeoutMs: Type.Optional(
            Type.Integer({
                default: VERITY_HARNESS_COMPUTE_DEFAULT_COMMAND_TIMEOUT_MS,
                maximum: VERITY_HARNESS_COMPUTE_MAX_COMMAND_TIMEOUT_MS,
                minimum: 1,
            }),
        ),
    },
    exact,
);
export type ExecVerityComputeInput = Static<typeof execVerityComputeInputSchema>;
export const execVerityComputeHandlerInputSchema = Type.Required(execVerityComputeInputSchema);
export type ExecVerityComputeHandlerInput = Static<typeof execVerityComputeHandlerInputSchema>;

export const stopVerityComputeInputSchema = Type.Object({ instanceId: instanceIdSchema }, exact);
export type StopVerityComputeInput = Static<typeof stopVerityComputeInputSchema>;

export const verityComputeExecResultSchema = Type.Object(
    {
        exitCode: Type.Union([Type.Integer(), Type.Null()]),
        stderr: Type.String({ maxLength: VERITY_HARNESS_COMPUTE_MAX_COMMAND_OUTPUT_BYTES }),
        stderrTruncated: Type.Boolean(),
        stdout: Type.String({ maxLength: VERITY_HARNESS_COMPUTE_MAX_COMMAND_OUTPUT_BYTES }),
        stdoutTruncated: Type.Boolean(),
        timedOut: Type.Boolean(),
    },
    exact,
);
export type VerityComputeExecResult = Static<typeof verityComputeExecResultSchema>;

const fileBytesBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_COMPUTE_MAX_FILE_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});
const outputBytesBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_COMPUTE_MAX_COMMAND_OUTPUT_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});

export const listVerityComputeProvidersResponseSchema = Type.Object(
    { providers: Type.Array(verityComputeProviderSchema, { maxItems: 64 }) },
    exact,
);
export const listVerityComputeInstancesResponseSchema = Type.Object(
    { instances: Type.Array(verityComputeInstanceSchema, { maxItems: 512 }) },
    exact,
);
export const createVerityComputeBodySchema = createVerityComputeInputSchema;
export const createVerityComputeResponseSchema = verityComputeInstanceSchema;
export const readVerityComputeBodySchema = Type.Pick(readVerityComputeInputSchema, ["path"]);
export const readVerityComputeResponseSchema = Type.Object(
    {
        bytes: Type.Integer({ maximum: VERITY_HARNESS_COMPUTE_MAX_FILE_BYTES, minimum: 0 }),
        contentBase64: fileBytesBase64Schema,
    },
    exact,
);
export const writeVerityComputeBodySchema = Type.Object(
    { contentBase64: fileBytesBase64Schema, path: verityComputeRelativePathSchema },
    exact,
);
export const execVerityComputeBodySchema = Type.Omit(execVerityComputeInputSchema, ["instanceId"]);
export const execVerityComputeResponseSchema = Type.Object(
    {
        exitCode: Type.Union([Type.Integer(), Type.Null()]),
        stderrBase64: outputBytesBase64Schema,
        stderrTruncated: Type.Boolean(),
        stdoutBase64: outputBytesBase64Schema,
        stdoutTruncated: Type.Boolean(),
        timedOut: Type.Boolean(),
    },
    exact,
);
export const emptyVerityComputeResponseSchema = Type.Object({}, exact);

const computeCallBase = {
    callId: nonEmptyText,
    type: Type.Literal("call"),
};
export const verityComputeCallEventSchema = Type.Union([
    Type.Object(
        {
            ...computeCallBase,
            operation: Type.Literal("start"),
            workspaceSource: verityComputeWorkspaceSourceSchema,
        },
        exact,
    ),
    Type.Object(
        {
            ...computeCallBase,
            instanceId: instanceIdSchema,
            operation: Type.Literal("read"),
            path: verityComputeRelativePathSchema,
        },
        exact,
    ),
    Type.Object(
        {
            ...computeCallBase,
            contentBase64: fileBytesBase64Schema,
            instanceId: instanceIdSchema,
            operation: Type.Literal("write"),
            path: verityComputeRelativePathSchema,
        },
        exact,
    ),
    Type.Object(
        {
            ...computeCallBase,
            command: Type.String({ maxLength: 64 * 1024, minLength: 1 }),
            instanceId: instanceIdSchema,
            operation: Type.Literal("exec"),
            timeoutMs: Type.Integer({
                maximum: VERITY_HARNESS_COMPUTE_MAX_COMMAND_TIMEOUT_MS,
                minimum: 1,
            }),
        },
        exact,
    ),
    Type.Object(
        {
            ...computeCallBase,
            instanceId: instanceIdSchema,
            operation: Type.Literal("stop"),
        },
        exact,
    ),
]);
export type VerityComputeCallEvent = Static<typeof verityComputeCallEventSchema>;

export const verityComputeCancelEventSchema = Type.Object(
    { callId: nonEmptyText, type: Type.Literal("cancel") },
    exact,
);
export const verityComputeEventSchema = Type.Union([
    verityComputeCallEventSchema,
    verityComputeCancelEventSchema,
]);
export type VerityComputeEvent = Static<typeof verityComputeEventSchema>;

export const verityComputeErrorCodeSchema = Type.Union([
    Type.Literal("capacity_exhausted"),
    Type.Literal("deadline_exceeded"),
    Type.Literal("invalid_request"),
    Type.Literal("invalid_response"),
    Type.Literal("instance_failed"),
    Type.Literal("instance_not_found"),
    Type.Literal("preparing_compute"),
    Type.Literal("provider_lost"),
    Type.Literal("provider_not_found"),
    Type.Literal("provider_unhealthy"),
]);
export type VerityComputeErrorCode = Static<typeof verityComputeErrorCodeSchema>;

const nonRetryableComputeErrorCodeSchema = Type.Union([
    Type.Literal("invalid_request"),
    Type.Literal("invalid_response"),
    Type.Literal("instance_failed"),
    Type.Literal("instance_not_found"),
    Type.Literal("provider_lost"),
    Type.Literal("provider_not_found"),
    Type.Literal("provider_unhealthy"),
]);
const computeErrorState = {
    state: Type.Optional(verityComputeInstanceStateSchema),
};
const computePreparationDetails = {
    elapsedMs: Type.Optional(Type.Integer({ minimum: 0 })),
    lastProgressAt: Type.Optional(Type.Integer({ minimum: 0 })),
    percent: Type.Optional(Type.Number({ maximum: 100, minimum: 0 })),
    phase: Type.Optional(Type.String({ maxLength: 128, minLength: 1 })),
    startedAt: Type.Optional(Type.Integer({ minimum: 0 })),
};
export const verityComputeErrorSchema = Type.Union([
    Type.Object(
        {
            ...computeErrorState,
            code: Type.Literal("capacity_exhausted"),
            message: nonEmptyText,
            retryable: Type.Literal(true),
        },
        exact,
    ),
    Type.Object(
        {
            ...computeErrorState,
            code: Type.Literal("deadline_exceeded"),
            message: nonEmptyText,
            retryable: Type.Literal(true),
        },
        exact,
    ),
    Type.Object(
        {
            ...computePreparationDetails,
            code: Type.Literal("preparing_compute"),
            message: nonEmptyText,
            retryable: Type.Literal(true),
            state: Type.Union([
                Type.Literal("unprovisioned"),
                Type.Literal("provisioning"),
                Type.Literal("unavailable"),
            ]),
        },
        exact,
    ),
    Type.Object(
        {
            ...computeErrorState,
            code: nonRetryableComputeErrorCodeSchema,
            message: nonEmptyText,
            retryable: Type.Literal(false),
        },
        exact,
    ),
]);
export type VerityComputeError = Static<typeof verityComputeErrorSchema>;

export const verityComputeCallCompletionSchema = Type.Union([
    Type.Object({ error: verityComputeErrorSchema }, exact),
    Type.Object(
        {
            operation: Type.Literal("start"),
            result: Type.Object({ instanceId: instanceIdSchema }, exact),
        },
        exact,
    ),
    Type.Object(
        {
            operation: Type.Literal("read"),
            result: Type.Object(
                {
                    bytes: Type.Integer({
                        maximum: VERITY_HARNESS_COMPUTE_MAX_FILE_BYTES,
                        minimum: 0,
                    }),
                    contentBase64: fileBytesBase64Schema,
                },
                exact,
            ),
        },
        exact,
    ),
    Type.Object({ operation: Type.Literal("write"), result: Type.Object({}, exact) }, exact),
    Type.Object(
        {
            operation: Type.Literal("exec"),
            result: execVerityComputeResponseSchema,
        },
        exact,
    ),
    Type.Object({ operation: Type.Literal("stop"), result: Type.Object({}, exact) }, exact),
]);
export type VerityComputeCallCompletion = Static<typeof verityComputeCallCompletionSchema>;

export const verityComputeProvisioningPhaseSchema = Type.String({
    maxLength: 128,
    minLength: 1,
    pattern: "^(?!(?:preparing_compute|verifying_compute|ready|failed|stopped)$).+",
});
export type VerityComputeProvisioningPhase = Static<typeof verityComputeProvisioningPhaseSchema>;

export const verityComputeProvisioningProgressSchema = Type.Object(
    {
        message: Type.String({
            maxLength: VERITY_HARNESS_COMPUTE_PROGRESS_MESSAGE_MAX_LENGTH,
            minLength: 1,
        }),
        phase: verityComputeProvisioningPhaseSchema,
        percent: Type.Optional(Type.Number({ maximum: 100, minimum: 0 })),
    },
    exact,
);
export type VerityComputeProvisioningProgress = Static<
    typeof verityComputeProvisioningProgressSchema
>;

export const verityComputePreparationPhaseSchema = Type.String({
    maxLength: 128,
    minLength: 1,
});
export type VerityComputePreparationPhase = Static<typeof verityComputePreparationPhaseSchema>;

export const verityComputePreparationEventSchema = Type.Object(
    {
        createdAt: Type.Integer({ minimum: 0 }),
        elapsedMs: Type.Optional(Type.Integer({ minimum: 0 })),
        error: Type.Optional(verityComputeErrorSchema),
        instanceId: instanceIdSchema,
        lastProgressAt: Type.Optional(Type.Integer({ minimum: 0 })),
        message: Type.String({
            maxLength: VERITY_HARNESS_COMPUTE_PROGRESS_MESSAGE_MAX_LENGTH,
            minLength: 1,
        }),
        percent: Type.Optional(Type.Number({ maximum: 100, minimum: 0 })),
        phase: verityComputePreparationPhaseSchema,
        provider: verityComputeProviderNameSchema,
        startedAt: Type.Optional(Type.Integer({ minimum: 0 })),
        state: Type.Union([
            Type.Literal("provisioning"),
            Type.Literal("ready"),
            Type.Literal("unprovisioned"),
            Type.Literal("unavailable"),
            Type.Literal("failed"),
            Type.Literal("stopped"),
        ]),
        type: Type.Literal("compute_preparation"),
    },
    exact,
);
export type VerityComputePreparationEvent = Static<typeof verityComputePreparationEventSchema>;

export const registerVerityComputeProviderInputSchema = Type.Object(
    {
        provisioningTimeoutMs: Type.Optional(Type.Integer({ minimum: 1 })),
    },
    exact,
);
export type RegisterVerityComputeProviderInput = Static<
    typeof registerVerityComputeProviderInputSchema
>;

export const registerVerityComputeProviderResponseSchema = Type.Object(
    { registrationId: nonEmptyText },
    exact,
);

export interface VerityComputeHandlerContext {
    /** Aborted when the caller deadline expires or the provider generation is retired. */
    readonly signal: AbortSignal;
}

export interface VerityComputeStartHandlerContext extends VerityComputeHandlerContext {
    /** Aborted when the overall provisioning budget expires or the provider generation retires. */
    readonly signal: AbortSignal;
    /** Publishes human-readable materialization progress through Verity Harness's compute event stream. */
    reportProgress(progress: VerityComputeProvisioningProgress): Promise<void>;
}

export interface VerityComputeProviderHandlers {
    exec(
        input: ExecVerityComputeHandlerInput,
        context: VerityComputeHandlerContext,
    ): VerityComputeExecResult | Promise<VerityComputeExecResult>;
    read(
        input: ReadVerityComputeInput,
        context: VerityComputeHandlerContext,
    ): Uint8Array | Promise<Uint8Array>;
    start(
        input: StartVerityComputeHandlerInput,
        context: VerityComputeStartHandlerContext,
    ): string | Promise<string>;
    stop(input: StopVerityComputeInput, context: VerityComputeHandlerContext): void | Promise<void>;
    write(
        input: WriteVerityComputeInput,
        context: VerityComputeHandlerContext,
    ): void | Promise<void>;
}

export interface VerityComputeRegistration {
    readonly failure: string | undefined;
    readonly registrationId: string;
    readonly status: "closed" | "connected";
    close(): Promise<void>;
}

export interface VerityComputeEventSubscription {
    readonly failure: string | undefined;
    readonly status: "closed" | "connected";
    close(): Promise<void>;
}
