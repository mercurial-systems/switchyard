import { Type, type Static } from "@sinclair/typebox";
import type { FileContentResponse, FileRevisionResponse } from "@verity-harness/client";
import { ProjectFileError } from "../files/index.js";
import type { GitResource } from "../git/index.js";

/** Leaves room for file base64, encryption and the relay's second base64 envelope. */
export const VERITY_HARNESS_READ_MAX_BYTES = 512 * 1024;
export const VERITY_HARNESS_RPC_MAX_JSON_BYTES = 700_000;

export const verityGitStateRequestSchema = Type.Object({}, { additionalProperties: true });
export const verityReadFileRequestSchema = Type.Object(
    { path: Type.String({ minLength: 1, maxLength: 16_384 }) },
    { additionalProperties: true },
);
export const verityReadFileAtRevisionRequestSchema = Type.Object(
    {
        path: Type.String({ minLength: 1, maxLength: 16_384 }),
        revision: Type.String({ pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" }),
    },
    { additionalProperties: true },
);
export type VerityReadFileRequest = Static<typeof verityReadFileRequestSchema>;
export type VerityReadFileAtRevisionRequest = Static<typeof verityReadFileAtRevisionRequestSchema>;
export type VerityReadFailure = {
    success: false;
    code: Exclude<ProjectFileError["code"], "conflict"> | "unsupported";
    error: string;
};
export type VerityGitStateResponse = { success: true; git: GitResource } | VerityReadFailure;
export type VerityReadFileResponse = ({ success: true } & FileContentResponse) | VerityReadFailure;
export type VerityReadFileAtRevisionResponse =
    | ({ success: true } & FileRevisionResponse)
    | VerityReadFailure;

export function verityReadFailure(error: unknown): VerityReadFailure {
    if (error instanceof VerityReadRefused || error instanceof ProjectFileError) {
        return {
            success: false,
            code: error.code === "conflict" ? "unavailable" : error.code,
            error: error.message,
        };
    }
    return {
        success: false,
        code: "unavailable",
        error: "The workspace could not be read. Try again shortly.",
    };
}

/** A safe explanation for the phone, never a raw filesystem or Git error. */
export class VerityReadRefused extends Error {
    constructor(
        readonly code: VerityReadFailure["code"],
        message: string,
    ) {
        super(message);
        this.name = "VerityReadRefused";
    }
}
