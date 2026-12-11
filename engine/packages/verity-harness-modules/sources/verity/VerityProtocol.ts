import { Type, type Static } from "@sinclair/typebox";
import { toolCallRequestBlockSchema } from "@verity-harness/client";
import type { TeamUser } from "../team/index.js";

/** Rich user input travels atomically with the text fallback older phones understand. */
export const verityInputContentSchema = Type.Array(
    Type.Union([
        Type.Object(
            { type: Type.Literal("text"), text: Type.String() },
            { additionalProperties: false },
        ),
        Type.Object(
            { type: Type.Literal("image"), mimeType: Type.String(), data: Type.String() },
            { additionalProperties: false },
        ),
        toolCallRequestBlockSchema,
    ]),
    // Send allows 64 rich blocks plus its required leading text block.
    { maxItems: 65, contains: toolCallRequestBlockSchema, minContains: 0, maxContains: 1 },
);
export type VerityInputContent = Static<typeof verityInputContentSchema>;

/**
 * The shapes Verity Harness speaks on the wire.
 *
 * Outbound envelopes are plain interfaces: Verity Harness builds them, so there is nothing
 * to validate. Anything arriving from the server or the phone carries a schema,
 * because it arrives as JSON that Verity Harness did not write.
 */

/** Token counts as Verity Harness names them. */
export interface VerityUsage {
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    context_window?: number;
    input_tokens: number;
    output_tokens: number;
    service_tier?: string;
}

/** One thing that happened, as the phone renders it. */
export type VeritySessionEvent =
    | { t: "file"; ref: string; name: string; size: number; mimeType?: string }
    // A failure travels as a `service` line. The phone's vocabulary has no failure of its own and
    // silently drops any event it cannot name, so plain words about what went wrong reach a person
    // and a truer-looking event does not.
    | { t: "service"; text: string }
    | { t: "text"; text: string; thinking?: boolean; content?: VerityInputContent }
    | { t: "tool-call-end"; call: string; result?: string; isError?: boolean }
    | {
          t: "tool-call-start";
          args: Record<string, unknown>;
          call: string;
          description: string;
          name: string;
          title: string;
      }
    | {
          t: "turn-end";
          status: "cancelled" | "completed" | "failed";
          elapsedMs: number;
          reason?: "abort" | "completed" | "error" | "steering";
          turnElapsedMs: number;
      }
    | { t: "turn-start" }
    // A content-free receipt for a message the phone itself sent: `ref` is the server message ID
    // the phone already holds, and the receipt's own position in the stream is where acceptance
    // landed, so a client can align its copy with the run order instead of arrival order.
    | { t: "user-message-accepted"; id: string; ref: string; runId: string }
    | { t: "user-message-rejected"; ref: string; reason: string };

/**
 * Who wrote a user-role envelope. Travels inside the encrypted session payload like everything
 * else here, so the relay never learns who is in the room. `owner` says whether the author is the
 * team user whose Verity Harness account this session is published through — the person reading it on the
 * phone — which lets a client tell its own messages from a teammate's without reconciling user-id
 * spaces. Absent when the daemon does not know the author, which a client renders as its own.
 */
export interface VerityAuthor {
    id: string;
    name: string;
    owner: boolean;
}

/** The author a team user appears as, seen from the connection `owner` publishes through. */
export function verityAuthorOf(user: TeamUser, owner: TeamUser | undefined): VerityAuthor {
    return {
        id: user.id,
        name: user.lastName === null ? user.firstName : `${user.firstName} ${user.lastName}`,
        owner: owner !== undefined && owner.id === user.id,
    };
}

/** One rendered moment, with the identity and the turn it belongs to. */
export interface VeritySessionEnvelope {
    author?: VerityAuthor;
    ev: VeritySessionEvent;
    id: string;
    role: "agent" | "user";
    time: number;
    turn?: string;
    usage?: VerityUsage;
}

/** An envelope wrapped for delivery, before encryption. */
export interface VeritySessionProtocolMessage {
    content: VeritySessionEnvelope;
    localId: string;
    meta: { sentFrom: "verity" };
    role: "session";
}

/** A message read back from Verity Harness's own stream. */
export const verityRemoteMessageSchema = Type.Object(
    {
        content: Type.Object(
            { c: Type.String(), t: Type.Literal("encrypted") },
            { additionalProperties: true },
        ),
        createdAt: Type.Number(),
        id: Type.String({ minLength: 1 }),
        localId: Type.Union([Type.String(), Type.Null()]),
        seq: Type.Integer({ minimum: 0 }),
        updatedAt: Type.Number(),
    },
    { additionalProperties: true },
);
export type VerityRemoteMessage = Static<typeof verityRemoteMessageSchema>;

/** What the phone chose alongside the text it sent. */
export const verityRemoteSelectionSchema = Type.Object(
    {
        effort: Type.Optional(Type.String({ maxLength: 64 })),
        modelId: Type.Optional(Type.String({ maxLength: 512 })),
        permissionMode: Type.Optional(Type.String({ maxLength: 64 })),
        providerId: Type.Optional(Type.String({ maxLength: 128 })),
        serviceTier: Type.Optional(
            Type.Union([Type.Null(), Type.String({ minLength: 1, maxLength: 64 })]),
        ),
    },
    { additionalProperties: false },
);
export type VerityRemoteSelection = Static<typeof verityRemoteSelectionSchema>;

/**
 * What one decrypted remote message turned out to be.
 *
 * `echo` is Verity Harness's own message coming back; it carries nothing new and must not
 * be replayed into the conversation.
 */
export type VerityRemoteInput =
    | { kind: "echo" }
    | { kind: "attachment"; mimeType?: string; name: string; ref: string; size: number }
    | {
          kind: "text";
          selection: VerityRemoteSelection;
          text: string;
          content?: VerityInputContent;
      };

/** Marks a message Verity Harness itself produced, so its echo can be recognized. */
export const VERITY_HARNESS_SENT_FROM_VERITY_HARNESS = "verity";

/** Namespaces the identity of a message that came from Verity Harness. */
export function verityRemoteMessageId(remoteId: string): string {
    return `verity:${remoteId}`;
}

/** Recovers the Verity Harness server's own message ID from a namespaced remote identity. */
export function verityServerMessageId(namespacedId: string): string {
    return namespacedId.startsWith("verity:") ? namespacedId.slice("verity:".length) : namespacedId;
}
