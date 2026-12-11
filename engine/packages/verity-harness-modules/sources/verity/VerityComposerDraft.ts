import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { AgentDraftSnapshot, MessageMode } from "@verity-harness/client";
import { agentPermissionModeSchema, type AgentConfig } from "@verity-harness/base";

/** The exact per-session composer state Verity Harness persists for every client. */
export const verityComposerDraftValueSchema = Type.Object(
    {
        effort: Type.String({ minLength: 1, maxLength: 64 }),
        modelId: Type.String({ minLength: 1, maxLength: 512 }),
        permissionMode: agentPermissionModeSchema,
        providerId: Type.String({ minLength: 1, maxLength: 128 }),
        serviceTier: Type.Union([Type.Null(), Type.String({ minLength: 1, maxLength: 64 })]),
        text: Type.String({ maxLength: 1_000_000 }),
    },
    // The desktop draft API accepts additional fields; mirroring must not turn
    // one of those valid drafts into a timestamped clear.
    { additionalProperties: true },
);

export type VerityComposerDraft = Static<typeof verityComposerDraftValueSchema>;
export const verityComposerModeSchema = Type.Omit(verityComposerDraftValueSchema, ["text"]);

/** A timestamped draft keeps edits and clears ordered across desktop and Verity Harness. */
export const verityComposerDraftSnapshotSchema = Type.Object(
    {
        updatedAt: Type.Union([
            Type.Null(),
            Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
        ]),
        value: Type.Union([Type.Null(), verityComposerDraftValueSchema]),
    },
    { additionalProperties: false },
);

/** Reads the same draft snapshot exposed by Verity Harness's public draft route. */
export function verityComposerDraftFromConfig(config: AgentConfig): AgentDraftSnapshot {
    const value = config.metadata?.["draft"] ?? null;
    const updatedAt = config.metadata?.["draftUpdatedAt"];
    return {
        value: Value.Check(verityComposerDraftValueSchema, value) ? value : null,
        updatedAt: Value.Check(verityComposerDraftSnapshotSchema.properties.updatedAt, updatedAt)
            ? updatedAt
            : null,
    };
}

export function verityLastModeFromConfig(config: AgentConfig): MessageMode | null {
    const value = config.metadata?.["lastMode"];
    return Value.Check(verityComposerModeSchema, value) ? value : null;
}
