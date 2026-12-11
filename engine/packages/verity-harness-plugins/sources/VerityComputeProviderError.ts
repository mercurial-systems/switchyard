import { type Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

import { verityComputeErrorCodeSchema } from "./computeTypes.js";

const verityComputeProviderErrorCodeSchema = Type.Exclude(
    verityComputeErrorCodeSchema,
    Type.Literal("preparing_compute"),
);

const verityComputeProviderErrorInputSchema = Type.Object(
    {
        code: verityComputeProviderErrorCodeSchema,
        message: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
);
type VerityComputeProviderErrorInput = Static<typeof verityComputeProviderErrorInputSchema>;

/**
 * A typed failure reported by a compute provider handler.
 *
 * Verity Harness preserves the code, derives retryability itself, and attributes only provider-side codes to
 * provider health.
 */
export class VerityComputeProviderError extends Error {
    readonly code: VerityComputeProviderErrorInput["code"];

    constructor(
        code: VerityComputeProviderErrorInput["code"],
        message: VerityComputeProviderErrorInput["message"],
    ) {
        const input = Value.Decode(verityComputeProviderErrorInputSchema, { code, message });
        super(input.message);
        this.name = "VerityComputeProviderError";
        this.code = input.code;
    }
}
