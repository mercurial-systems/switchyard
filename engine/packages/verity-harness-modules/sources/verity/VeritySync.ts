import { createHash } from "node:crypto";

import { Type, type Static } from "@sinclair/typebox";

import { verityEncryptionVariantSchema } from "./VerityCredentials.js";

const exact = { additionalProperties: false } as const;

/** How many messages may wait for delivery for one session before projection defers. */
export const MAX_VERITY_HARNESS_OUTBOX_MESSAGES = 10_000;

/** How large one encoded message may be. A larger one can never be delivered, so it is refused. */
export const MAX_VERITY_HARNESS_OUTBOX_MESSAGE_CHARACTERS = 4_000_000;

/** How many messages one event may produce. */
export const MAX_VERITY_HARNESS_MESSAGES_PER_EVENT = 512;

export const verityProjectionStatusSchema = Type.Union([
    Type.Literal("active"),
    Type.Literal("stalled"),
]);
export type VerityProjectionStatus = Static<typeof verityProjectionStatusSchema>;

/**
 * Why projection stopped advancing.
 *
 * `capacity` clears itself once the phone catches up. `event_too_large` does
 * not: that message can never be delivered as it stands.
 */
export const verityProjectionStallCauseSchema = Type.Union([
    Type.Literal("capacity"),
    Type.Literal("event_too_large"),
]);
export type VerityProjectionStallCause = Static<typeof verityProjectionStallCauseSchema>;

const verityHarnessIdSchema = Type.String({ maxLength: 128, minLength: 1 });
const veritySessionIdSchema = Type.String({ maxLength: 128, minLength: 1 });
const verityLocalIdSchema = Type.String({ maxLength: 256, minLength: 1 });
const verityTimestampSchema = Type.Integer({ maximum: Number.MAX_SAFE_INTEGER, minimum: 0 });

/** One message waiting to be delivered to Verity Harness, before encryption. */
export const verityOutboxMessageSchema = Type.Object(
    {
        localId: verityLocalIdSchema,
        payload: Type.Unknown(),
    },
    exact,
);
export type VerityOutboxMessage = Static<typeof verityOutboxMessageSchema>;

/** A queued message read back for delivery, in the order it was enqueued. */
export const verityOutboxEntrySchema = Type.Object(
    {
        localId: verityLocalIdSchema,
        payload: Type.Unknown(),
        position: Type.Integer({ maximum: Number.MAX_SAFE_INTEGER, minimum: 1 }),
    },
    exact,
);
export type VerityOutboxEntry = Static<typeof verityOutboxEntrySchema>;

/** What this agent's Verity Harness synchronization knows about itself. */
export const veritySyncSessionSchema = Type.Object(
    {
        agentId: verityHarnessIdSchema,
        createdAt: verityTimestampSchema,
        /**
         * The wrapped data key this daemon sends for the current tag, recorded before the first
         * request so every retry sends the same bytes. Verity Harness stores it verbatim, so the key it
         * returns for this tag is this daemon's exactly when the bytes match. Absent for legacy
         * accounts and for sessions published before keys were recorded.
         */
        dataEncryptionKeyBase64: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
        /** Identifies the account and server these rows belong to; a change resets them. */
        credentialFingerprint: Type.String({ maxLength: 128, minLength: 1 }),
        encryptionKeyBase64: Type.String({ maxLength: 128, minLength: 1 }),
        encryptionVariant: verityEncryptionVariantSchema,
        /** Whether the history that existed before Verity Harness connected has been queued. */
        historyBackfilled: Type.Boolean(),
        /** The newest message sequence received from Verity Harness. */
        lastRemoteSeq: Type.Integer({ maximum: Number.MAX_SAFE_INTEGER, minimum: 0 }),
        /** The newest event projected into the outbox, if any. */
        projectedEventId: Type.Optional(Type.String({ maxLength: 128, minLength: 1 })),
        projectionError: Type.Optional(Type.String({ maxLength: 1_024, minLength: 1 })),
        projectionStallCause: Type.Optional(verityProjectionStallCauseSchema),
        projectionStatus: verityProjectionStatusSchema,
        remoteSessionId: Type.Optional(Type.String({ maxLength: 256, minLength: 1 })),
        sessionId: veritySessionIdSchema,
        /** Makes remote session creation idempotent across restarts. */
        tag: Type.String({ maxLength: 256, minLength: 1 }),
        updatedAt: verityTimestampSchema,
    },
    exact,
);
export type VeritySyncSession = Static<typeof veritySyncSessionSchema>;

/** What the sync service supplies when it attaches an agent to Verity Harness. */
export const veritySyncSessionInputSchema = Type.Object(
    {
        agentId: verityHarnessIdSchema,
        credentialFingerprint: Type.String({ maxLength: 128, minLength: 1 }),
        encryptionKeyBase64: Type.String({ maxLength: 128, minLength: 1 }),
        encryptionVariant: verityEncryptionVariantSchema,
        sessionId: veritySessionIdSchema,
    },
    exact,
);
export type VeritySyncSessionInput = Static<typeof veritySyncSessionInputSchema>;

/** What projecting one event did. */
export const verityProjectionOutcomeSchema = Type.Union([
    Type.Object({ kind: Type.Literal("projected"), deferred: Type.Boolean() }, exact),
    Type.Object({ kind: Type.Literal("already_projected") }, exact),
    Type.Object({ kind: Type.Literal("not_attached") }, exact),
    Type.Object({ kind: Type.Literal("stalled"), cause: verityProjectionStallCauseSchema }, exact),
]);
export type VerityProjectionOutcome = Static<typeof verityProjectionOutcomeSchema>;

/**
 * Builds the tag that makes remote session creation idempotent.
 *
 * Verity Harness answers a creation with an existing tag with the session it already holds, keeping that
 * session's data key and ignoring the one sent. A tag reused with a new key therefore leaves the
 * daemon encrypting with a key the phone does not have, so the tag carries a digest of the key.
 */
export function veritySessionTag(sessionId: string, encryptionKeyBase64: string): string {
    const digest = createHash("sha256")
        .update("verity-session-tag\0")
        .update(encryptionKeyBase64)
        .digest("hex")
        .slice(0, 16);
    return `verity:${sessionId}#${digest}`;
}
