/** Installation-wide third-party integration state. */

import { type Static, Type } from "@sinclair/typebox";

import { Nullable, resourceVersionSchema, timestampSchema } from "./common.js";

/** The public payload a client renders as a QR code while Verity Harness pairing is active. */
export const verityIntegrationAuthorizationSchema = Type.Object({
    data: Type.String(),
    expiresAt: timestampSchema,
    kind: Type.Literal("qr"),
});
export type VerityIntegrationAuthorization = Static<typeof verityIntegrationAuthorizationSchema>;

/** A stable machine code and its human-readable presentation. */
export const verityIntegrationErrorSchema = Type.Object({
    code: Type.String(),
    message: Type.String(),
});
export type VerityIntegrationError = Static<typeof verityIntegrationErrorSchema>;

const snapshotFields = {
    updatedAt: timestampSchema,
    version: resourceVersionSchema,
};

/** The complete current Verity Harness integration snapshot, narrowed by `status`. */
export const verityIntegrationSchema = Type.Union([
    Type.Object({
        ...snapshotFields,
        authorization: Type.Null(),
        configured: Type.Boolean(),
        error: Type.Null(),
        status: Type.Literal("disabled"),
    }),
    Type.Object({
        ...snapshotFields,
        authorization: Type.Null(),
        configured: Type.Boolean(),
        error: Nullable(verityIntegrationErrorSchema),
        status: Type.Literal("disconnected"),
    }),
    Type.Object({
        ...snapshotFields,
        authorization: verityIntegrationAuthorizationSchema,
        configured: Type.Literal(false),
        error: Type.Null(),
        status: Type.Literal("pairing"),
    }),
    Type.Object({
        ...snapshotFields,
        authorization: Type.Null(),
        configured: Type.Literal(true),
        error: Type.Null(),
        status: Type.Literal("connecting"),
    }),
    Type.Object({
        ...snapshotFields,
        authorization: Type.Null(),
        configured: Type.Literal(true),
        error: Type.Null(),
        status: Type.Literal("connected"),
    }),
    Type.Object({
        ...snapshotFields,
        authorization: Type.Null(),
        configured: Type.Boolean(),
        error: verityIntegrationErrorSchema,
        status: Type.Literal("failed"),
    }),
]);
export type VerityIntegration = Static<typeof verityIntegrationSchema>;

/** The current snapshot returned by every Verity Harness integration operation. */
export const verityIntegrationResponseSchema = Type.Object({
    integration: verityIntegrationSchema,
});
export type VerityIntegrationResponse = Static<typeof verityIntegrationResponseSchema>;
