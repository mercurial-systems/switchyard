import { Type, type Static } from "@sinclair/typebox";

export const HARNESS_COORDINATOR_SYSTEM_KEY = "harness_coordinator";

/** Internal identities for built-in bots. Add future system bots to this union. */
export const botSystemKeySchema = Type.Union([Type.Literal(HARNESS_COORDINATOR_SYSTEM_KEY)]);

export type BotSystemKey = Static<typeof botSystemKeySchema>;
