import { type Static, type TSchema, Type } from "@sinclair/typebox";

import type {
    CreateVerityComputeInput,
    ExecVerityComputeInput,
    VerityComputeEventSubscription,
    VerityComputeExecResult,
    VerityComputeInstance,
    VerityComputePreparationEvent,
    VerityComputeProvider,
    VerityComputeProviderHandlers,
    VerityComputeRegistration,
    ReadVerityComputeInput,
    RegisterVerityComputeProviderInput,
    StopVerityComputeInput,
    WriteVerityComputeInput,
} from "./computeTypes.js";
import {
    verityComputeProviderContributionSchema,
    verityComputeProviderManifestSchema,
} from "./computeTypes.js";

const exact = { additionalProperties: false } as const;
const nonEmptyText = Type.String({ minLength: 1 });
const clientChosenIdSchema = Type.String({
    maxLength: 24,
    minLength: 24,
    pattern: "^[a-z0-9]{24}$",
});

// Must stay in sync with MAX_INSTALLED_PLUGINS in Verity Harness's plugin discovery.
export const VERITY_HARNESS_PLUGIN_MAX_LIST_ITEMS = 64;
export const VERITY_HARNESS_PLUGIN_MAX_ICON_BYTES = 4 * 1024 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_ICON_DIMENSION = 2_048;
export const VERITY_HARNESS_PLUGIN_MAX_INTERCEPT_DOMAINS = 16;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_BODY_BYTES = 256 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_EVENT_BYTES = 512 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_BYTES = 64 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_COUNT = 128;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_VALUE_LENGTH = 8_192;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_METHOD_LENGTH = 64;
export const VERITY_HARNESS_PLUGIN_MAX_NETWORK_URL_LENGTH = 8_192;

export const verityProjectSchema = Type.Object(
    {
        archivedAt: Type.Optional(Type.Number()),
        id: nonEmptyText,
        name: nonEmptyText,
        path: nonEmptyText,
    },
    exact,
);
export type VerityProject = Static<typeof verityProjectSchema>;

export const verityWorkspaceStatusSchema = Type.Union([
    Type.Literal("initializing"),
    Type.Literal("ready"),
    Type.Literal("failed"),
    Type.Literal("archiving"),
    Type.Literal("archived"),
]);
export type VerityWorkspaceStatus = Static<typeof verityWorkspaceStatusSchema>;

export const verityWorkspaceSchema = Type.Object(
    {
        archivedAt: Type.Optional(Type.Number()),
        baseRef: Type.Optional(Type.String()),
        error: Type.Optional(Type.String()),
        id: nonEmptyText,
        name: nonEmptyText,
        path: nonEmptyText,
        projectId: nonEmptyText,
        status: verityWorkspaceStatusSchema,
        version: Type.Integer({ minimum: 0 }),
    },
    exact,
);
export type VerityWorkspace = Static<typeof verityWorkspaceSchema>;

export const verityWorkspaceEventSchema = Type.Union([
    Type.Object(
        {
            type: Type.Literal("workspace_created"),
            workspace: verityWorkspaceSchema,
        },
        exact,
    ),
    Type.Object(
        {
            type: Type.Literal("workspace_updated"),
            workspace: verityWorkspaceSchema,
        },
        exact,
    ),
]);
export type VerityWorkspaceEvent = Static<typeof verityWorkspaceEventSchema>;

export interface VerityWorkspaceSubscription {
    readonly failure: string | undefined;
    readonly status: VerityPluginStreamStatus;
    close(): Promise<void>;
}

export const veritySessionSchema = Type.Object(
    {
        agentId: nonEmptyText,
        archived: Type.Boolean(),
        cwd: nonEmptyText,
        id: nonEmptyText,
        projectId: nonEmptyText,
        status: nonEmptyText,
        title: Type.Optional(Type.String()),
        workspaceId: Type.Optional(nonEmptyText),
    },
    exact,
);
export type VeritySession = Static<typeof veritySessionSchema>;

export const createWorkspaceInputSchema = Type.Object(
    {
        baseRef: Type.Optional(Type.String()),
        /** Stable client identity used to reconcile retries with the original reservation. */
        id: Type.Optional(clientChosenIdSchema),
        name: nonEmptyText,
        projectId: nonEmptyText,
    },
    exact,
);
export type CreateWorkspaceInput = Static<typeof createWorkspaceInputSchema>;

export const createWorkspaceBodySchema = Type.Omit(createWorkspaceInputSchema, ["projectId"]);

export const renameWorkspaceInputSchema = Type.Object(
    {
        name: nonEmptyText,
        projectId: nonEmptyText,
        version: Type.Integer({ minimum: 0 }),
        workspaceId: nonEmptyText,
    },
    exact,
);
export type RenameWorkspaceInput = Static<typeof renameWorkspaceInputSchema>;

export const renameWorkspaceBodySchema = Type.Pick(renameWorkspaceInputSchema, ["name", "version"]);

export const archiveWorkspaceInputSchema = Type.Object(
    {
        projectId: nonEmptyText,
        version: Type.Integer({ minimum: 0 }),
        workspaceId: nonEmptyText,
    },
    exact,
);
export type ArchiveWorkspaceInput = Static<typeof archiveWorkspaceInputSchema>;

export const archiveWorkspaceBodySchema = Type.Pick(archiveWorkspaceInputSchema, ["version"]);

export const listWorkspacesInputSchema = Type.Object(
    { projectId: Type.Optional(nonEmptyText) },
    exact,
);
export type ListWorkspacesInput = Static<typeof listWorkspacesInputSchema>;

export const VERITY_HARNESS_PLUGIN_DEFAULT_COMMAND_TIMEOUT_MS = 30_000;
export const VERITY_HARNESS_PLUGIN_MAX_COMMAND_TIMEOUT_MS = 5 * 60_000;
export const VERITY_HARNESS_PLUGIN_MAX_COMMAND_OUTPUT_BYTES = 1024 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES = 1024 * 1024;

const workspaceIdSchema = nonEmptyText;
const workspaceRelativePathSchema = Type.String({ maxLength: 4_096, minLength: 1 });
const fileBytesBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});
const commandOutputBytesBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_PLUGIN_MAX_COMMAND_OUTPUT_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});

export const executeWorkspaceCommandInputSchema = Type.Object(
    {
        command: Type.String({ maxLength: 64 * 1024, minLength: 1 }),
        timeoutMs: Type.Optional(
            Type.Integer({
                default: VERITY_HARNESS_PLUGIN_DEFAULT_COMMAND_TIMEOUT_MS,
                maximum: VERITY_HARNESS_PLUGIN_MAX_COMMAND_TIMEOUT_MS,
                minimum: 1,
            }),
        ),
        workspaceId: workspaceIdSchema,
    },
    exact,
);
export type ExecuteWorkspaceCommandInput = Static<typeof executeWorkspaceCommandInputSchema>;

export const executeWorkspaceCommandBodySchema = Type.Omit(executeWorkspaceCommandInputSchema, [
    "workspaceId",
]);

export const executeWorkspaceCommandResultSchema = Type.Object(
    {
        exitCode: Type.Union([Type.Integer(), Type.Null()]),
        stderr: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_COMMAND_OUTPUT_BYTES }),
        stderrTruncated: Type.Boolean(),
        stdout: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_COMMAND_OUTPUT_BYTES }),
        stdoutTruncated: Type.Boolean(),
        timedOut: Type.Boolean(),
    },
    exact,
);
export type ExecuteWorkspaceCommandResult = Static<typeof executeWorkspaceCommandResultSchema>;

export const executeWorkspaceCommandResponseSchema = Type.Object(
    {
        exitCode: Type.Union([Type.Integer(), Type.Null()]),
        stderrBase64: commandOutputBytesBase64Schema,
        stderrTruncated: Type.Boolean(),
        stdoutBase64: commandOutputBytesBase64Schema,
        stdoutTruncated: Type.Boolean(),
        timedOut: Type.Boolean(),
    },
    exact,
);
export type ExecuteWorkspaceCommandResponse = Static<typeof executeWorkspaceCommandResponseSchema>;

export const readWorkspaceFileInputSchema = Type.Object(
    {
        path: workspaceRelativePathSchema,
        workspaceId: workspaceIdSchema,
    },
    exact,
);
export type ReadWorkspaceFileInput = Static<typeof readWorkspaceFileInputSchema>;

export const readWorkspaceFileBodySchema = Type.Omit(readWorkspaceFileInputSchema, ["workspaceId"]);

export const readWorkspaceFileResultSchema = Type.Object(
    {
        bytes: Type.Integer({ maximum: VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES, minimum: 0 }),
        content: Type.String(),
    },
    exact,
);
export type ReadWorkspaceFileResult = Static<typeof readWorkspaceFileResultSchema>;

export const readWorkspaceFileResponseSchema = Type.Object(
    {
        bytes: Type.Integer({ maximum: VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES, minimum: 0 }),
        contentBase64: fileBytesBase64Schema,
    },
    exact,
);
export type ReadWorkspaceFileResponse = Static<typeof readWorkspaceFileResponseSchema>;

export const writeWorkspaceFileInputSchema = Type.Object(
    {
        content: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES }),
        path: workspaceRelativePathSchema,
        workspaceId: workspaceIdSchema,
    },
    exact,
);
export type WriteWorkspaceFileInput = Static<typeof writeWorkspaceFileInputSchema>;

export const writeWorkspaceFileBodySchema = Type.Object(
    {
        contentBase64: fileBytesBase64Schema,
        path: workspaceRelativePathSchema,
    },
    exact,
);

export const writeWorkspaceFileResultSchema = Type.Object(
    {
        bytesWritten: Type.Integer({ maximum: VERITY_HARNESS_PLUGIN_MAX_FILE_BYTES, minimum: 0 }),
    },
    exact,
);
export type WriteWorkspaceFileResult = Static<typeof writeWorkspaceFileResultSchema>;

export const createSessionInputSchema = Type.Object(
    {
        appendSystemPrompt: Type.Optional(Type.String()),
        cwd: nonEmptyText,
        effort: Type.Optional(Type.String()),
        modelId: Type.Optional(Type.String()),
        providerId: Type.Optional(Type.String()),
        workspaceId: Type.Optional(Type.String()),
    },
    exact,
);
export type CreateSessionInput = Static<typeof createSessionInputSchema>;

export const sendAgentMessageInputSchema = Type.Object(
    {
        agentId: nonEmptyText,
        message: nonEmptyText,
    },
    exact,
);
export type SendAgentMessageInput = Static<typeof sendAgentMessageInputSchema>;

export const sendAgentMessageBodySchema = Type.Pick(sendAgentMessageInputSchema, ["message"]);

export const agentMessageDeliverySchema = Type.Object(
    {
        delivered: Type.Literal(true),
        runId: nonEmptyText,
        sessionId: nonEmptyText,
    },
    exact,
);
export type AgentMessageDelivery = Static<typeof agentMessageDeliverySchema>;

export const veritySlotNameSchema = Type.Union([
    Type.Literal("status-line"),
    Type.Literal("above-composer"),
    Type.Literal("title"),
    Type.Literal("sidebar"),
]);
export type VeritySlotName = Static<typeof veritySlotNameSchema>;

export const veritySlotScopeSchema = Type.Union([
    Type.Literal("everywhere"),
    Type.Literal("project"),
    Type.Literal("workspace"),
    Type.Literal("session"),
]);
export type VeritySlotScope = Static<typeof veritySlotScopeSchema>;

export const veritySlotActionSchema = Type.Union([
    Type.Object({ message: Type.String(), type: Type.Literal("send-current-chat") }, exact),
    Type.Object(
        {
            path: Type.Optional(Type.String()),
            query: Type.Optional(Type.Record(Type.String(), Type.String())),
            type: Type.Literal("open-applet"),
            applet: Type.String(),
        },
        exact,
    ),
    Type.Object(
        {
            message: Type.String(),
            sessionId: Type.String(),
            type: Type.Literal("send-chat"),
        },
        exact,
    ),
    Type.Object(
        {
            message: Type.String(),
            sessionId: Type.String(),
            type: Type.Literal("draft-chat"),
        },
        exact,
    ),
    Type.Object(
        {
            effort: Type.Optional(Type.String()),
            model: Type.Optional(Type.String()),
            projectId: Type.Optional(Type.String()),
            prompt: Type.Optional(Type.String()),
            provider: Type.Optional(Type.String()),
            readOnly: Type.Optional(Type.Boolean()),
            serviceTier: Type.Optional(Type.Literal("fast")),
            title: Type.Optional(Type.String()),
            type: Type.Literal("new-chat"),
            workspaceId: Type.Optional(Type.String()),
        },
        exact,
    ),
]);
export type VeritySlotAction = Static<typeof veritySlotActionSchema>;

export const veritySlotContentSchema = Type.Union([
    Type.Object({ markdown: Type.String(), type: Type.Literal("text") }, exact),
    Type.Object(
        {
            action: veritySlotActionSchema,
            label: Type.String(),
            type: Type.Literal("button"),
        },
        exact,
    ),
]);
export type VeritySlotContent = Static<typeof veritySlotContentSchema>;

export const veritySlotEntryAuthorSchema = Type.Union([
    Type.Object({ sessionId: Type.String(), type: Type.Literal("agent") }, exact),
    Type.Object(
        {
            folder: Type.String(),
            name: Type.String(),
            type: Type.Literal("plugin"),
        },
        exact,
    ),
]);
export type VeritySlotEntryAuthor = Static<typeof veritySlotEntryAuthorSchema>;

export const veritySlotEntrySchema = Type.Object(
    {
        author: veritySlotEntryAuthorSchema,
        content: veritySlotContentSchema,
        createdAt: Type.Number(),
        description: Type.String(),
        id: Type.String(),
        projectId: Type.Optional(Type.String()),
        purpose: Type.String(),
        scope: veritySlotScopeSchema,
        sessionId: Type.Optional(Type.String()),
        slot: veritySlotNameSchema,
        updatedAt: Type.Number(),
        workspaceId: Type.Optional(Type.String()),
    },
    exact,
);
export type VeritySlotEntry = Static<typeof veritySlotEntrySchema>;

export const veritySlotEntryIdSchema = Type.String({ minLength: 1 });

export const createVeritySlotEntryInputSchema = Type.Object(
    {
        content: veritySlotContentSchema,
        description: Type.String(),
        projectId: Type.Optional(Type.String()),
        purpose: Type.String(),
        scope: veritySlotScopeSchema,
        sessionId: Type.Optional(Type.String()),
        slot: veritySlotNameSchema,
        workspaceId: Type.Optional(Type.String()),
    },
    exact,
);
export type CreateVeritySlotEntryInput = Static<typeof createVeritySlotEntryInputSchema>;

export const listVeritySlotEntriesInputSchema = Type.Object(
    {
        projectId: Type.Optional(Type.String()),
        sessionId: Type.Optional(Type.String()),
        slot: Type.Optional(veritySlotNameSchema),
        workspaceId: Type.Optional(Type.String()),
    },
    exact,
);
export type ListVeritySlotEntriesInput = Static<typeof listVeritySlotEntriesInputSchema>;

export const updateVeritySlotEntryInputSchema = Type.Object(
    {
        content: Type.Optional(veritySlotContentSchema),
        description: Type.Optional(Type.String()),
        purpose: Type.Optional(Type.String()),
        slot: Type.Optional(veritySlotNameSchema),
    },
    exact,
);
export type UpdateVeritySlotEntryInput = Static<typeof updateVeritySlotEntryInputSchema>;

export const veritySlotEntryResponseSchema = Type.Object({ entry: veritySlotEntrySchema }, exact);
export const listVeritySlotEntriesResponseSchema = Type.Object(
    { entries: Type.Array(veritySlotEntrySchema) },
    exact,
);

export const VERITY_HARNESS_PLUGIN_MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const verityPublishedMediaNameSchema = Type.String({
    maxLength: 255,
    minLength: 3,
    pattern: "^[^/\\\\]+\\.[A-Za-z0-9]{1,10}$",
});
const verityPublishedMediaPathSchema = Type.String({
    maxLength: 4_096,
    minLength: 3,
    pattern: "^.+\\.[A-Za-z0-9]{1,10}$",
});
const verityPublishedMediaBytesBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_PLUGIN_MAX_MEDIA_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});

export const publishVerityMediaInputSchema = Type.Union([
    Type.Object(
        {
            bytes: Type.Uint8Array({ maxByteLength: VERITY_HARNESS_PLUGIN_MAX_MEDIA_BYTES }),
            name: verityPublishedMediaNameSchema,
        },
        exact,
    ),
    Type.Object(
        {
            name: Type.Optional(verityPublishedMediaNameSchema),
            path: verityPublishedMediaPathSchema,
        },
        exact,
    ),
]);
export type PublishVerityMediaInput = Static<typeof publishVerityMediaInputSchema>;

export const publishVerityMediaBodySchema = Type.Union([
    Type.Object(
        {
            contentBase64: verityPublishedMediaBytesBase64Schema,
            name: verityPublishedMediaNameSchema,
        },
        exact,
    ),
    Type.Object(
        {
            name: Type.Optional(verityPublishedMediaNameSchema),
            path: verityPublishedMediaPathSchema,
        },
        exact,
    ),
]);

export const publishedVerityMediaSchema = Type.Object(
    {
        bytes: Type.Integer({ maximum: VERITY_HARNESS_PLUGIN_MAX_MEDIA_BYTES, minimum: 0 }),
        location: Type.String({ pattern: "^generated/[A-Za-z0-9][A-Za-z0-9._-]*$" }),
        name: verityPublishedMediaNameSchema,
    },
    exact,
);
export type PublishedVerityMedia = Static<typeof publishedVerityMediaSchema>;

export const listProjectsResponseSchema = Type.Object(
    { projects: Type.Array(verityProjectSchema) },
    exact,
);
export const listWorkspacesResponseSchema = Type.Object(
    { workspaces: Type.Array(verityWorkspaceSchema) },
    exact,
);
export const workspaceResponseSchema = Type.Object({ workspace: verityWorkspaceSchema }, exact);
export const listSessionsResponseSchema = Type.Object(
    { sessions: Type.Array(veritySessionSchema) },
    exact,
);
export const sessionResponseSchema = Type.Object({ session: veritySessionSchema }, exact);

export const verityMcpTextContentSchema = Type.Object(
    { text: Type.String(), type: Type.Literal("text") },
    exact,
);
export const verityMcpImageContentSchema = Type.Object(
    {
        data: Type.String(),
        mimeType: Type.String({ pattern: "^image/" }),
        type: Type.Literal("image"),
    },
    exact,
);
export const verityMcpContentSchema = Type.Union([
    verityMcpTextContentSchema,
    verityMcpImageContentSchema,
]);
export type VerityMcpContent = Static<typeof verityMcpContentSchema>;

export const verityMcpToolResultSchema = Type.Object(
    {
        content: Type.Array(verityMcpContentSchema, { maxItems: 128 }),
        isError: Type.Optional(Type.Boolean()),
        structuredContent: Type.Optional(Type.Unknown()),
    },
    exact,
);
export type VerityMcpToolResult = Static<typeof verityMcpToolResultSchema>;

/**
 * The JSON Schema subset accepted at the plugin socket boundary.
 *
 * `defineMcpTool` additionally checks the complete in-process value with TypeBox's schema guard
 * before this serializable form crosses the socket.
 */
export const verityMcpInputSchemaSchema = Type.Object(
    {
        additionalProperties: Type.Optional(Type.Union([Type.Boolean(), Type.Unknown()])),
        properties: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
        required: Type.Optional(Type.Array(Type.String(), { uniqueItems: true })),
        type: Type.Literal("object"),
    },
    { additionalProperties: true },
);
export type VerityMcpInputSchema = Static<typeof verityMcpInputSchemaSchema>;

export const verityMcpToolRegistrationSchema = Type.Object(
    {
        _meta: Type.Optional(
            Type.Object(
                {
                    ui: Type.Object(
                        {
                            visibility: Type.Array(
                                Type.Union([Type.Literal("model"), Type.Literal("app")]),
                                { maxItems: 2, minItems: 1, uniqueItems: true },
                            ),
                        },
                        exact,
                    ),
                },
                exact,
            ),
        ),
        description: Type.String({ minLength: 1 }),
        inputSchema: verityMcpInputSchemaSchema,
        name: nonEmptyText,
    },
    exact,
);
export type VerityMcpToolRegistration = Static<typeof verityMcpToolRegistrationSchema>;

export const verityMcpServerRegistrationSchema = Type.Object(
    {
        name: nonEmptyText,
        tools: Type.Array(verityMcpToolRegistrationSchema, { maxItems: 64, minItems: 1 }),
        version: Type.Optional(nonEmptyText),
    },
    exact,
);
export type VerityMcpServerRegistration = Static<typeof verityMcpServerRegistrationSchema>;

export const registerVerityMcpServerResponseSchema = Type.Object(
    { registrationId: nonEmptyText },
    exact,
);
export type RegisterVerityMcpServerResponse = Static<typeof registerVerityMcpServerResponseSchema>;

export const verityMcpCallEventSchema = Type.Object(
    {
        arguments: Type.Unknown(),
        callId: nonEmptyText,
        tool: nonEmptyText,
        type: Type.Literal("call"),
    },
    exact,
);
export const verityMcpCancelEventSchema = Type.Object(
    { callId: nonEmptyText, type: Type.Literal("cancel") },
    exact,
);
export const verityMcpEventSchema = Type.Union([
    verityMcpCallEventSchema,
    verityMcpCancelEventSchema,
]);
export type VerityMcpEvent = Static<typeof verityMcpEventSchema>;

export const verityMcpCallCompletionSchema = Type.Union([
    Type.Object({ result: verityMcpToolResultSchema }, exact),
    Type.Object({ error: nonEmptyText }, exact),
]);
export type VerityMcpCallCompletion = Static<typeof verityMcpCallCompletionSchema>;

export interface VerityMcpToolContext {
    /** Aborted when Verity Harness cancels the model call, times it out, or retires this plugin generation. */
    readonly signal: AbortSignal;
}

export interface VerityMcpTool<TInputSchema extends TSchema = TSchema> {
    readonly description: string;
    readonly inputSchema: TInputSchema;
    readonly name: string;
    /**
     * Official MCP Apps visibility. Omit it to make the tool available to both models and apps.
     */
    readonly visibility?: readonly ("app" | "model")[];
    execute(
        input: Static<TInputSchema>,
        context: VerityMcpToolContext,
    ): VerityMcpToolResult | Promise<VerityMcpToolResult>;
}

export interface StartVerityMcpServerOptions {
    name: string;
    tools: readonly VerityMcpTool[];
    version?: string;
}

export interface VerityMcpServer {
    /** The connection failure that closed this server, when one occurred. */
    readonly failure: string | undefined;
    readonly name: string;
    /** This server's registration for the current plugin process generation. */
    readonly registrationId: string;
    readonly status: VerityMcpServerStatus;
    close(): Promise<void>;
}
export type VerityMcpServerStatus = "closed" | "connected";

export const VERITY_HARNESS_PLUGIN_MAX_APPS = 8;
export const VERITY_HARNESS_PLUGIN_MAX_APP_RESOURCES = 64;
export const VERITY_HARNESS_PLUGIN_MAX_RESOURCE_BYTES = 256 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_APP_BYTES = 1024 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_SYSTEM_PROMPT_BYTES = 256 * 1024;
export const VERITY_HARNESS_PLUGIN_TRACING_QUEUE_SIZE = 128;
export const VERITY_HARNESS_PLUGIN_MAX_STORAGE_KEYS = 1_024;
export const VERITY_HARNESS_PLUGIN_MAX_STORAGE_VALUE_BYTES = 64 * 1024;
export const VERITY_HARNESS_PLUGIN_MAX_STORAGE_BYTES = 5 * 1024 * 1024;

export const verityPluginAppIdSchema = Type.String({
    maxLength: 64,
    minLength: 1,
    pattern: "^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$",
});
export const verityPluginResourcePathSchema = Type.String({
    maxLength: 160,
    minLength: 1,
    pattern: "^(?!/)(?!.*//)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*\\\\)[A-Za-z0-9][A-Za-z0-9._/-]*$",
});
export const verityPluginResourceUriSchema = Type.String({
    pattern: "^ui://[^/?#]+/[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?/[A-Za-z0-9][A-Za-z0-9._/-]*$",
});
export const verityPluginResourceMediaTypeSchema = Type.Union([
    Type.Literal("application/json"),
    Type.Literal("font/woff2"),
    Type.Literal("image/jpeg"),
    Type.Literal("image/png"),
    Type.Literal("image/svg+xml"),
    Type.Literal("image/webp"),
    Type.Literal("text/css"),
    Type.Literal("text/html"),
    Type.Literal("text/javascript"),
]);
export type VerityPluginResourceMediaType = Static<typeof verityPluginResourceMediaTypeSchema>;

export const verityPluginAppSidebarSchema = Type.Object(
    {
        icon: Type.Optional(verityPluginResourcePathSchema),
        label: Type.String({ maxLength: 64, minLength: 1 }),
        order: Type.Integer({ maximum: 1_000, minimum: -1_000 }),
    },
    exact,
);
export type VerityPluginAppSidebar = Static<typeof verityPluginAppSidebarSchema>;

export const verityPluginAppManifestSchema = Type.Object(
    {
        id: verityPluginAppIdSchema,
        page: verityPluginResourcePathSchema,
        root: verityPluginResourcePathSchema,
        sidebar: verityPluginAppSidebarSchema,
        title: Type.String({ maxLength: 128, minLength: 1 }),
    },
    exact,
);
export type VerityPluginAppManifest = Static<typeof verityPluginAppManifestSchema>;

export const verityPluginVersionSchema = Type.String({
    default: "0.0.0",
    pattern:
        "^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-((?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$",
});
export type VerityPluginVersion = Static<typeof verityPluginVersionSchema>;

export const verityPluginSystemPromptContributionSchema = Type.Union([
    Type.Object(
        {
            text: Type.String({
                maxLength: VERITY_HARNESS_PLUGIN_MAX_SYSTEM_PROMPT_BYTES,
                minLength: 1,
            }),
        },
        exact,
    ),
    Type.Object(
        {
            path: Type.String({ maxLength: 4_096, minLength: 1 }),
        },
        exact,
    ),
]);
export type VerityPluginSystemPromptContribution = Static<
    typeof verityPluginSystemPromptContributionSchema
>;

export const verityPluginDockerSchema = Type.Union([
    Type.Literal(true),
    Type.Object(
        {
            image: Type.String({
                maxLength: 512,
                minLength: 1,
                pattern: "^\\S+$",
            }),
        },
        exact,
    ),
]);
export type VerityPluginDocker = Static<typeof verityPluginDockerSchema>;

export const verityPluginCategorySchema = Type.Union([
    Type.Literal("automation"),
    Type.Literal("collaboration"),
    Type.Literal("data"),
    Type.Literal("developer-tools"),
    Type.Literal("media"),
    Type.Literal("productivity"),
    Type.Literal("utilities"),
    Type.Literal("other"),
]);
export type VerityPluginCategory = Static<typeof verityPluginCategorySchema>;

export const verityPluginManifestSchema = Type.Object(
    {
        apps: Type.Optional(
            Type.Array(verityPluginAppManifestSchema, {
                maxItems: VERITY_HARNESS_PLUGIN_MAX_APPS,
                uniqueItems: true,
            }),
        ),
        author: Type.String({
            maxLength: 80,
            minLength: 1,
            pattern:
                "^(?!\\s)(?!.*\\s$)[^\\x00-\\x1F\\x7F-\\x9F\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+$",
        }),
        category: verityPluginCategorySchema,
        compute: Type.Optional(verityComputeProviderManifestSchema),
        description: Type.String({ maxLength: 512, minLength: 1 }),
        docker: Type.Optional(verityPluginDockerSchema),
        icon: Type.String({ maxLength: 4_096, pattern: "^.+\\.[pP][nN][gG]$" }),
        interceptDomains: Type.Optional(
            Type.Array(
                Type.String({
                    maxLength: 253,
                    minLength: 1,
                    pattern:
                        "^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$",
                }),
                {
                    maxItems: VERITY_HARNESS_PLUGIN_MAX_INTERCEPT_DOMAINS,
                    uniqueItems: true,
                },
            ),
        ),
        main: Type.Optional(
            Type.String({
                pattern:
                    "^(?!.*\\.[dD]\\.[cCmM]?[tT][sS]$).+\\.(?:[cCmM]?[jJ][sS]|[cCmM]?[tT][sS])$",
            }),
        ),
        name: Type.String({ maxLength: 128, minLength: 1 }),
        skills: Type.Optional(Type.String({ minLength: 1 })),
        systemPrompt: Type.Optional(verityPluginSystemPromptContributionSchema),
        version: Type.Optional(verityPluginVersionSchema),
    },
    exact,
);
export type VerityPluginManifest = Static<typeof verityPluginManifestSchema>;

const verityNetworkHeaderValueSchema = Type.Union([
    Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_VALUE_LENGTH }),
    Type.Array(Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_VALUE_LENGTH }), {
        maxItems: 32,
    }),
]);
export const verityNetworkHeadersSchema = Type.Record(
    Type.String({ maxLength: 256, minLength: 1 }),
    verityNetworkHeaderValueSchema,
    { maxProperties: VERITY_HARNESS_PLUGIN_MAX_NETWORK_HEADER_COUNT },
);
export type VerityNetworkHeaders = Static<typeof verityNetworkHeadersSchema>;

const verityNetworkBodyBase64Schema = Type.String({
    maxLength: Math.ceil(VERITY_HARNESS_PLUGIN_MAX_NETWORK_BODY_BYTES / 3) * 4,
    pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$",
});

export const verityNetworkRequestSchema = Type.Object(
    {
        body: Type.Uint8Array({ maxByteLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_BODY_BYTES }),
        headers: verityNetworkHeadersSchema,
        hostname: Type.String({ maxLength: 253, minLength: 1 }),
        method: Type.String({
            maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_METHOD_LENGTH,
            minLength: 1,
        }),
        mode: Type.Union([Type.Literal("handle"), Type.Literal("observe")]),
        url: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_URL_LENGTH, minLength: 1 }),
    },
    exact,
);
export type VerityNetworkRequest = Static<typeof verityNetworkRequestSchema>;

export const verityNetworkRequestEventSchema = Type.Object(
    {
        bodyBase64: verityNetworkBodyBase64Schema,
        callId: nonEmptyText,
        headers: verityNetworkHeadersSchema,
        hostname: Type.String({ maxLength: 253, minLength: 1 }),
        method: Type.String({
            maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_METHOD_LENGTH,
            minLength: 1,
        }),
        mode: Type.Union([Type.Literal("handle"), Type.Literal("observe")]),
        type: Type.Literal("request"),
        url: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_URL_LENGTH, minLength: 1 }),
    },
    exact,
);
export type VerityNetworkRequestEvent = Static<typeof verityNetworkRequestEventSchema>;

export const verityNetworkTunnelEventSchema = Type.Object(
    {
        bytesFromClient: Type.Integer({ minimum: 0 }),
        bytesFromServer: Type.Integer({ minimum: 0 }),
        hostname: Type.String({ maxLength: 253, minLength: 1 }),
        port: Type.Integer({ maximum: 65_535, minimum: 1 }),
        type: Type.Literal("tunnel"),
    },
    exact,
);
export type VerityNetworkTunnel = Static<typeof verityNetworkTunnelEventSchema>;

export const verityNetworkEventSchema = Type.Union([
    verityNetworkRequestEventSchema,
    verityNetworkTunnelEventSchema,
]);
export type VerityNetworkEvent = Static<typeof verityNetworkEventSchema>;

export const verityNetworkPassThroughSchema = Type.Object(
    { type: Type.Literal("pass_through") },
    exact,
);
export const verityNetworkModifiedRequestSchema = Type.Object(
    {
        body: Type.Optional(
            Type.Uint8Array({ maxByteLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_BODY_BYTES }),
        ),
        headers: Type.Optional(verityNetworkHeadersSchema),
        method: Type.Optional(
            Type.String({
                maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_METHOD_LENGTH,
                minLength: 1,
            }),
        ),
        type: Type.Literal("request"),
        url: Type.Optional(
            Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_URL_LENGTH, minLength: 1 }),
        ),
    },
    exact,
);
export const verityNetworkSyntheticResponseSchema = Type.Object(
    {
        body: Type.Optional(
            Type.Uint8Array({ maxByteLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_BODY_BYTES }),
        ),
        headers: Type.Optional(verityNetworkHeadersSchema),
        status: Type.Integer({ maximum: 599, minimum: 200 }),
        type: Type.Literal("response"),
    },
    exact,
);
export const verityNetworkRequestResultSchema = Type.Union([
    verityNetworkPassThroughSchema,
    verityNetworkModifiedRequestSchema,
    verityNetworkSyntheticResponseSchema,
]);
export type VerityNetworkRequestResult = Static<typeof verityNetworkRequestResultSchema>;

export const verityNetworkRequestCompletionSchema = Type.Union([
    verityNetworkPassThroughSchema,
    Type.Object({ error: nonEmptyText, type: Type.Literal("error") }, exact),
    Type.Object(
        {
            bodyBase64: Type.Optional(verityNetworkBodyBase64Schema),
            headers: Type.Optional(verityNetworkHeadersSchema),
            method: Type.Optional(
                Type.String({
                    maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_METHOD_LENGTH,
                    minLength: 1,
                }),
            ),
            type: Type.Literal("request"),
            url: Type.Optional(
                Type.String({
                    maxLength: VERITY_HARNESS_PLUGIN_MAX_NETWORK_URL_LENGTH,
                    minLength: 1,
                }),
            ),
        },
        exact,
    ),
    Type.Object(
        {
            bodyBase64: Type.Optional(verityNetworkBodyBase64Schema),
            headers: Type.Optional(verityNetworkHeadersSchema),
            status: Type.Integer({ maximum: 599, minimum: 200 }),
            type: Type.Literal("response"),
        },
        exact,
    ),
]);
export type VerityNetworkRequestCompletion = Static<typeof verityNetworkRequestCompletionSchema>;

export const registerVerityNetworkListenerResponseSchema = Type.Object(
    { registrationId: nonEmptyText },
    exact,
);

export interface VerityNetworkSubscription {
    close(): Promise<void>;
}

export type VerityNetworkRequestHandler = (
    request: VerityNetworkRequest,
) => VerityNetworkRequestResult | Promise<VerityNetworkRequestResult>;

export type VerityNetworkTunnelHandler = (tunnel: VerityNetworkTunnel) => void | Promise<void>;

export const verityPluginStateSchema = Type.Union([
    Type.Literal("failed"),
    Type.Literal("running"),
    Type.Literal("stopped"),
]);
export type VerityPluginState = Static<typeof verityPluginStateSchema>;

export const verityPluginStatusSchema = Type.String({
    maxLength: 512,
    minLength: 1,
    pattern: "\\S",
});
export type VerityPluginStatus = Static<typeof verityPluginStatusSchema>;

export const verityPluginSchema = Type.Object(
    {
        compute: Type.Optional(verityComputeProviderContributionSchema),
        folder: Type.String({ maxLength: 255, minLength: 1 }),
        isSelf: Type.Boolean(),
        name: nonEmptyText,
        state: verityPluginStateSchema,
        status: Type.Optional(verityPluginStatusSchema),
        version: verityPluginVersionSchema,
    },
    exact,
);
export type VerityPlugin = Static<typeof verityPluginSchema>;

export const veritySystemPromptHookInputSchema = Type.Object(
    {
        systemPrompt: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_SYSTEM_PROMPT_BYTES }),
        userPrompt: Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_SYSTEM_PROMPT_BYTES }),
    },
    exact,
);
export type VeritySystemPromptHookInput = Static<typeof veritySystemPromptHookInputSchema>;

export const veritySystemPromptHookResultSchema = Type.Object(
    {
        systemPrompt: Type.Optional(
            Type.String({ maxLength: VERITY_HARNESS_PLUGIN_MAX_SYSTEM_PROMPT_BYTES }),
        ),
    },
    exact,
);
export type VeritySystemPromptHookResult = Static<typeof veritySystemPromptHookResultSchema>;

export const veritySystemPromptHookEventSchema = Type.Object(
    {
        callId: nonEmptyText,
        input: veritySystemPromptHookInputSchema,
        type: Type.Literal("system_prompt"),
    },
    exact,
);
export type VeritySystemPromptHookEvent = Static<typeof veritySystemPromptHookEventSchema>;

export const veritySystemPromptHookCompletionSchema = Type.Object(
    {
        result: veritySystemPromptHookResultSchema,
    },
    exact,
);
export type VeritySystemPromptHookCompletion = Static<
    typeof veritySystemPromptHookCompletionSchema
>;

export const verityTracingUsageSchema = Type.Object(
    {
        cacheRead: Type.Number({ minimum: 0 }),
        cacheWrite: Type.Number({ minimum: 0 }),
        input: Type.Number({ minimum: 0 }),
        output: Type.Number({ minimum: 0 }),
        reasoning: Type.Optional(Type.Number({ minimum: 0 })),
        totalTokens: Type.Number({ minimum: 0 }),
    },
    exact,
);
export type VerityTracingUsage = Static<typeof verityTracingUsageSchema>;

const verityTracingBase = {
    sessionId: nonEmptyText,
    timestamp: Type.Number(),
};
export const verityTracingEventSchema = Type.Union([
    Type.Object(
        {
            ...verityTracingBase,
            model: nonEmptyText,
            provider: nonEmptyText,
            type: Type.Literal("turn_started"),
        },
        exact,
    ),
    Type.Object(
        {
            ...verityTracingBase,
            iteration: Type.Integer({ minimum: 1 }),
            model: nonEmptyText,
            provider: nonEmptyText,
            type: Type.Literal("inference_request_started"),
        },
        exact,
    ),
    Type.Object(
        {
            ...verityTracingBase,
            durationMs: Type.Number({ minimum: 0 }),
            iteration: Type.Integer({ minimum: 1 }),
            model: nonEmptyText,
            provider: nonEmptyText,
            success: Type.Boolean(),
            type: Type.Literal("inference_request_finished"),
            usage: Type.Optional(verityTracingUsageSchema),
        },
        exact,
    ),
    Type.Object(
        {
            ...verityTracingBase,
            name: nonEmptyText,
            toolCallId: nonEmptyText,
            type: Type.Literal("tool_call_started"),
        },
        exact,
    ),
    Type.Object(
        {
            ...verityTracingBase,
            durationMs: Type.Number({ minimum: 0 }),
            name: nonEmptyText,
            success: Type.Boolean(),
            toolCallId: nonEmptyText,
            type: Type.Literal("tool_call_finished"),
        },
        exact,
    ),
    Type.Object(
        {
            ...verityTracingBase,
            durationMs: Type.Number({ minimum: 0 }),
            model: nonEmptyText,
            provider: nonEmptyText,
            stopReason: Type.String(),
            success: Type.Boolean(),
            type: Type.Literal("turn_finished"),
        },
        exact,
    ),
]);
export type VerityTracingEvent = Static<typeof verityTracingEventSchema>;

export const registerVerityPluginStreamResponseSchema = Type.Object(
    { registrationId: nonEmptyText },
    exact,
);

export const verityPluginStreamStatusSchema = Type.Union([
    Type.Literal("closed"),
    Type.Literal("connected"),
    Type.Literal("reconnecting"),
]);
export type VerityPluginStreamStatus = Static<typeof verityPluginStreamStatusSchema>;

export interface VeritySystemPromptHook {
    readonly failure: string | undefined;
    readonly registrationId: string;
    readonly status: VerityPluginStreamStatus;
    close(): Promise<void>;
}

export interface VerityTracingSubscription {
    readonly failure: string | undefined;
    readonly registrationId: string;
    readonly status: VerityPluginStreamStatus;
    close(): Promise<void>;
}

export const listPluginsResponseSchema = Type.Object(
    {
        plugins: Type.Array(verityPluginSchema, { maxItems: VERITY_HARNESS_PLUGIN_MAX_LIST_ITEMS }),
    },
    exact,
);

export const verityPluginAppResourceSummarySchema = Type.Object(
    {
        mimeType: Type.String(),
        path: verityPluginResourcePathSchema,
        size: Type.Integer({ maximum: VERITY_HARNESS_PLUGIN_MAX_RESOURCE_BYTES, minimum: 0 }),
        uri: verityPluginResourceUriSchema,
    },
    exact,
);
export type VerityPluginAppResourceSummary = Static<typeof verityPluginAppResourceSummarySchema>;

export const verityPluginAppToolSummarySchema = Type.Object(
    {
        _meta: Type.Object(
            {
                ui: Type.Object(
                    {
                        resourceUri: Type.String({ pattern: "^ui://" }),
                        visibility: Type.Array(
                            Type.Union([Type.Literal("model"), Type.Literal("app")]),
                            { maxItems: 2, minItems: 1, uniqueItems: true },
                        ),
                    },
                    exact,
                ),
            },
            exact,
        ),
        description: nonEmptyText,
        name: nonEmptyText,
        server: nonEmptyText,
    },
    exact,
);
export type VerityPluginAppToolSummary = Static<typeof verityPluginAppToolSummarySchema>;

/**
 * One host-visible application.
 *
 * `id` is stable across restarts and replacements. `generation` is deliberately not: every plugin
 * process receives a new opaque value so an old renderer cannot address replacement code.
 */
export const verityPluginAppContributionSchema = Type.Object(
    {
        appId: verityPluginAppIdSchema,
        generation: nonEmptyText,
        id: nonEmptyText,
        page: verityPluginResourcePathSchema,
        pluginFolder: nonEmptyText,
        resourceUri: verityPluginResourceUriSchema,
        resources: Type.Array(verityPluginAppResourceSummarySchema, {
            maxItems: VERITY_HARNESS_PLUGIN_MAX_APP_RESOURCES,
            minItems: 1,
        }),
        sidebar: verityPluginAppSidebarSchema,
        title: Type.String({ maxLength: 128, minLength: 1 }),
        tools: Type.Array(verityPluginAppToolSummarySchema),
    },
    exact,
);
export type VerityPluginAppContribution = Static<typeof verityPluginAppContributionSchema>;

export const verityProviderUsageWindowSchema = Type.Object(
    {
        durationMs: Type.Union([Type.Number(), Type.Null()]),
        resetsAt: Type.Union([Type.Number(), Type.Null()]),
        startsAt: Type.Union([Type.Number(), Type.Null()]),
        usedPercent: Type.Number(),
    },
    exact,
);
export type VerityProviderUsageWindow = Static<typeof verityProviderUsageWindowSchema>;

export const verityProviderUsageCreditsSchema = Type.Object(
    {
        available: Type.Boolean(),
        remainingCents: Type.Union([Type.Number(), Type.Null()]),
        unlimited: Type.Boolean(),
        usedPercent: Type.Union([Type.Number(), Type.Null()]),
    },
    exact,
);
export type VerityProviderUsageCredits = Static<typeof verityProviderUsageCreditsSchema>;

export const verityProviderUsageSchema = Type.Object(
    {
        capturedAt: Type.Number(),
        credits: Type.Union([verityProviderUsageCreditsSchema, Type.Null()]),
        exhausted: Type.Boolean(),
        planName: Type.Union([Type.String(), Type.Null()]),
        providerId: nonEmptyText,
        vendor: Type.Union([Type.Literal("claude"), Type.Literal("codex"), Type.Literal("grok")]),
        windows: Type.Object(
            {
                fiveHour: Type.Union([verityProviderUsageWindowSchema, Type.Null()]),
                monthly: Type.Union([verityProviderUsageWindowSchema, Type.Null()]),
                weekly: Type.Union([verityProviderUsageWindowSchema, Type.Null()]),
                fableWeekly: Type.Optional(
                    Type.Union([verityProviderUsageWindowSchema, Type.Null()]),
                ),
            },
            exact,
        ),
    },
    exact,
);
export type VerityProviderUsage = Static<typeof verityProviderUsageSchema>;

export const verityProviderUsageTokensSchema = Type.Object(
    {
        inferences: Type.Integer({ minimum: 0 }),
        input: Type.Integer({ minimum: 0 }),
        output: Type.Integer({ minimum: 0 }),
        total: Type.Integer({ minimum: 0 }),
        turns: Type.Integer({ minimum: 0 }),
    },
    exact,
);
export type VerityProviderUsageTokens = Static<typeof verityProviderUsageTokensSchema>;

export const verityProviderUsageEntrySchema = Type.Object(
    {
        checkedAt: Type.Union([Type.Number(), Type.Null()]),
        error: Type.Union([Type.String(), Type.Null()]),
        providerId: nonEmptyText,
        tokens: verityProviderUsageTokensSchema,
        usage: Type.Union([verityProviderUsageSchema, Type.Null()]),
    },
    exact,
);
export type VerityProviderUsageEntry = Static<typeof verityProviderUsageEntrySchema>;

export const listVerityProviderUsageResponseSchema = Type.Object(
    {
        providers: Type.Array(verityProviderUsageEntrySchema),
    },
    exact,
);

export const verityPluginTestSeedSchema = Type.Object(
    {
        computeProvider: Type.Optional(verityComputeProviderManifestSchema),
        plugins: Type.Optional(
            Type.Array(verityPluginSchema, { maxItems: VERITY_HARNESS_PLUGIN_MAX_LIST_ITEMS }),
        ),
        providerUsage: Type.Optional(Type.Array(verityProviderUsageEntrySchema)),
        projects: Type.Optional(Type.Array(verityProjectSchema)),
        sessions: Type.Optional(Type.Array(veritySessionSchema)),
        workspaces: Type.Optional(Type.Array(verityWorkspaceSchema)),
    },
    exact,
);
export type VerityPluginTestSeed = Static<typeof verityPluginTestSeedSchema>;

export const verityPluginTestRequestSchema = Type.Object(
    {
        body: Type.Optional(Type.Unknown()),
        method: nonEmptyText,
        path: nonEmptyText,
    },
    exact,
);
export type VerityPluginTestRequest = Static<typeof verityPluginTestRequestSchema>;

export const createVerityPluginClientOptionsSchema = Type.Object(
    {
        socketPath: Type.Optional(Type.String()),
        token: Type.Optional(Type.String()),
    },
    exact,
);
export type CreateVerityPluginClientOptions = Static<typeof createVerityPluginClientOptionsSchema>;

export const verityPluginReadyBodySchema = Type.Object({ status: verityPluginStatusSchema }, exact);
export const updateVerityPluginStatusBodySchema = verityPluginReadyBodySchema;

/**
 * The public API available to a running Verity Harness plugin.
 *
 * Use the exported {@link verity} singleton in normal plugin code. Verity Harness injects and authenticates
 * its transport when the plugin process starts.
 */
export interface VerityPluginClient {
    /**
     * Declares startup complete after every MCP server and other contribution has registered.
     *
     * Verity Harness rejects registrations made after this call.
     */
    ready(status: VerityPluginStatus): Promise<void>;
    /** Send a durable notification to an agent identified by a session's stable Agent ID. */
    readonly agents: {
        sendMessage(input: SendAgentMessageInput): Promise<AgentMessageDelivery>;
    };
    /** Register or consume generation-scoped filesystem-and-command compute providers. */
    readonly compute: {
        create(input: CreateVerityComputeInput): Promise<VerityComputeInstance>;
        readonly events: {
            subscribe(
                handler: (event: VerityComputePreparationEvent) => void | Promise<void>,
            ): Promise<VerityComputeEventSubscription>;
        };
        exec(input: ExecVerityComputeInput): Promise<VerityComputeExecResult>;
        readonly files: {
            read(input: ReadVerityComputeInput): Promise<Uint8Array>;
            write(input: WriteVerityComputeInput): Promise<void>;
        };
        readonly instances: {
            list(): Promise<readonly VerityComputeInstance[]>;
        };
        list(): Promise<readonly VerityComputeProvider[]>;
        register(
            handlers: VerityComputeProviderHandlers,
            options?: RegisterVerityComputeProviderInput,
        ): Promise<VerityComputeRegistration>;
        stop(input: StopVerityComputeInput): Promise<void>;
    };
    /** Register middleware that may replace the composed system prompt before an agent turn. */
    readonly hooks: {
        onSystemPrompt(
            handler: (
                input: VeritySystemPromptHookInput,
            ) => VeritySystemPromptHookResult | Promise<VeritySystemPromptHookResult>,
        ): Promise<VeritySystemPromptHook>;
    };
    /** Inspect projects known to the local Verity Harness daemon. */
    readonly projects: {
        list(): Promise<readonly VerityProject[]>;
    };
    /** Contribute MCP tools to ordinary Verity Harness sessions. */
    readonly mcp: {
        startServer(options: StartVerityMcpServerOptions): Promise<VerityMcpServer>;
    };
    /** Publish a bounded file into Verity Harness's shared generated-media folder. */
    readonly media: {
        publish(input: PublishVerityMediaInput): Promise<PublishedVerityMedia>;
    };
    /**
     * Observe or handle manifest-declared network destinations reached through Verity Harness's managed
     * proxy. The sandbox network allowlist remains authoritative.
     */
    readonly network: {
        onRequest(handler: VerityNetworkRequestHandler): Promise<VerityNetworkSubscription>;
        onTunnel(handler: VerityNetworkTunnelHandler): Promise<VerityNetworkSubscription>;
    };
    /** Inspect plugins registered with the owning Verity Harness daemon. */
    readonly plugins: {
        list(): Promise<readonly VerityPlugin[]>;
    };
    /** Inspect provider-neutral account usage held by the local daemon. */
    readonly providers: {
        usage(): Promise<readonly VerityProviderUsageEntry[]>;
    };
    /** Inspect existing sessions or create a new agent session. */
    readonly sessions: {
        create(input: CreateSessionInput): Promise<VeritySession>;
        list(): Promise<readonly VeritySession[]>;
    };
    /** Add and manage persistent entries in Verity Harness's fixed UI slots. */
    readonly slots: {
        create(input: CreateVeritySlotEntryInput): Promise<VeritySlotEntry>;
        list(input?: ListVeritySlotEntriesInput): Promise<readonly VeritySlotEntry[]>;
        remove(id: string): Promise<VeritySlotEntry>;
        update(id: string, input: UpdateVeritySlotEntryInput): Promise<VeritySlotEntry>;
    };
    /** Observe bounded, non-blocking agent lifecycle events. */
    readonly tracing: {
        subscribe(
            handler: (event: VerityTracingEvent) => void | Promise<void>,
        ): Promise<VerityTracingSubscription>;
    };
    /** Update the plugin-authored human-readable status shown by Verity Harness. */
    readonly status: {
        set(status: VerityPluginStatus): Promise<void>;
    };
    /** Inspect and mutate Verity-managed Git workspaces. */
    readonly workspaces: {
        archive(input: ArchiveWorkspaceInput): Promise<VerityWorkspace>;
        create(input: CreateWorkspaceInput): Promise<VerityWorkspace>;
        exec(input: ExecuteWorkspaceCommandInput): Promise<ExecuteWorkspaceCommandResult>;
        readonly files: {
            read(input: ReadWorkspaceFileInput): Promise<ReadWorkspaceFileResult>;
            write(input: WriteWorkspaceFileInput): Promise<WriteWorkspaceFileResult>;
        };
        list(input?: ListWorkspacesInput): Promise<readonly VerityWorkspace[]>;
        rename(input: RenameWorkspaceInput): Promise<VerityWorkspace>;
        /** Observe workspace reservations and readiness changes through Verity Harness's live event stream. */
        subscribe(
            handler: (event: VerityWorkspaceEvent) => void | Promise<void>,
        ): Promise<VerityWorkspaceSubscription>;
    };
}
