import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const absolutePathSchema = Type.String({
    minLength: 2,
    maxLength: 4096,
    pattern: "^/[^\\u0000]*$",
});

const toolNamesSchema = Type.Array(
    Type.String({ minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_.-]+$" }),
    { maxItems: 64, uniqueItems: true },
);

/**
 * Which switchyard agent a session works as, and where that Switchyard keeps its record. The Switchyard sets
 * it once, when it creates the agent (`POST /v0/agents` `switchyard`); it is stored with the agent's
 * configuration, inherited by its sub-agents, and never changed by the model.
 */
export const switchyardBindingSchema = Type.Object(
    {
        /** The roster id the Switchyard CLI runs as (`SWITCHYARD_AGENT_ID`). Never `founder` or `system`. */
        agentId: Type.String({
            minLength: 1,
            maxLength: 128,
            pattern: "^(?!founder$|system$)[a-z0-9][a-z0-9._-]*$",
        }),
        /** The Switchyard folder (`SWITCHYARD_HOME`); its CLI is `<home>/bin/switchyard`. */
        home: absolutePathSchema,
        /** The record's folder (`SWITCHYARD_STATE_DIR`), by default `<home>/state`. */
        stateDir: Type.Optional(absolutePathSchema),
        /** The agent's identity and standing instructions, added to its system prompt. */
        instructions: Type.Optional(
            Type.String({ minLength: 1, maxLength: 64_000, pattern: "^[^\\u0000]+$" }),
        ),
        /**
         * The engine tools the session is offered in each mode, by name; `switchyard` always is.
         * Without it a bound session gets only `switchyard` and `request_user_input`.
         */
        tools: Type.Optional(
            Type.Object(
                { readOnly: toolNamesSchema, workspaceWrite: toolNamesSchema },
                { additionalProperties: false },
            ),
        ),
        /**
         * Folders the session may write besides its own, in `workspace_write` only (a department's
         * workspace). Protected paths win: a root inside or around one is dropped.
         */
        writableRoots: Type.Optional(
            Type.Array(absolutePathSchema, { maxItems: 8, uniqueItems: true }),
        ),
        /**
         * The network a session may reach, in `workspace_write` only (the autonomous profile). The
         * switchyard sets it from `settings.autonomyNetwork`; without it a bound session has no egress,
         * as before. `allowedHosts` are reached through the supervisor's host-pinned HTTP/SOCKS
         * proxy (git/npm/vercel over HTTPS); `directTcpPorts` are raw TCP ports for a bare client
         * (ssh to the deploy hosts) the proxy cannot carry.
         */
        network: Type.Optional(
            Type.Object(
                {
                    egress: Type.Boolean(),
                    allowedHosts: Type.Optional(
                        Type.Array(Type.String({ minLength: 1, maxLength: 255 }), {
                            maxItems: 128,
                            uniqueItems: true,
                        }),
                    ),
                    directTcpPorts: Type.Optional(
                        Type.Array(Type.Integer({ minimum: 1, maximum: 65535 }), { maxItems: 32 }),
                    ),
                    localBinding: Type.Optional(Type.Boolean()),
                },
                { additionalProperties: false },
            ),
        ),
        /**
         * Paths the session may read that the compute would otherwise deny as sensitive (its usable
         * credentials: ~/.ssh and the git/npm/vercel logins). The key-material read fence (the machine
         * config's protected read paths and patterns) always wins and is never granted here.
         */
        allowedReadPaths: Type.Optional(
            Type.Array(absolutePathSchema, { maxItems: 32, uniqueItems: true }),
        ),
    },
    { additionalProperties: false },
);
export type SwitchyardBinding = Static<typeof switchyardBindingSchema>;

/** The binding in an agent's `switchyard` module configuration, when it holds a valid one. */
export function readSwitchyardBinding(value: unknown): SwitchyardBinding | undefined {
    return Value.Check(switchyardBindingSchema, value) ? value : undefined;
}

/** The engine tools a bound session is offered in `mode`: its binding's list, `switchyard` always. */
export function switchyardToolNames(binding: SwitchyardBinding, mode: string): ReadonlySet<string> {
    const listed =
        binding.tools === undefined
            ? ["request_user_input"]
            : mode === "read_only"
              ? binding.tools.readOnly
              : binding.tools.workspaceWrite;
    return new Set(["switchyard", ...listed]);
}
