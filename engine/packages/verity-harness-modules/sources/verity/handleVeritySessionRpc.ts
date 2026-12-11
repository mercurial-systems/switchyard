import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
    verityGitStateRequestSchema,
    verityReadFileRequestSchema,
    verityReadFileAtRevisionRequestSchema,
    type VerityReadFailure,
    type VerityGitStateResponse,
    type VerityReadFileRequest,
    type VerityReadFileAtRevisionRequest,
    type VerityReadFileResponse,
    type VerityReadFileAtRevisionResponse,
} from "./VerityWorkspaceRead.js";

/** What Verity Harness may ask this session to do. */
export const VERITY_HARNESS_SESSION_RPC_METHODS = [
    "abort",
    "communication",
    "killSession",
    "leaveTask",
    "gitState",
    "readFile",
    "readFileAtRevision",
    "setAvatar",
] as const;

const communicationSchema = Type.Object(
    {
        answers: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
        id: Type.String({ minLength: 1 }),
        status: Type.Optional(Type.String()),
    },
    { additionalProperties: true },
);

const leaveTaskSchema = Type.Object({}, { additionalProperties: false });

/**
 * A picture the phone has already put in this session's attachment store, named the way an
 * attachment travelling with a message is named, so the same download reads both.
 */
export const veritySetAvatarRequestSchema = Type.Object(
    {
        mimeType: Type.Union([
            Type.Literal("image/jpeg"),
            Type.Literal("image/png"),
            Type.Literal("image/webp"),
        ]),
        ref: Type.String({ minLength: 1, maxLength: 4_096 }),
        size: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
    },
    { additionalProperties: true },
);

export type VeritySetAvatarRequest = typeof veritySetAvatarRequestSchema.static;

/**
 * Carries out one thing the phone asked of this session.
 *
 * Everything here is something a person did with their thumb: stop this, answer
 * that, end the session. The answer goes back encrypted, so a failure is
 * reported as a message rather than thrown away.
 */
export async function handleVeritySessionRpc(options: {
    abort: () => Promise<void>;
    answerQuestion: (requestId: string, answers: Record<string, unknown>) => Promise<void>;
    archive: () => Promise<void>;
    leaveTask?: () => Promise<void>;
    cancelQuestion: (requestId: string) => Promise<void>;
    gitState: () => Promise<VerityGitStateResponse>;
    readFile: (request: VerityReadFileRequest) => Promise<VerityReadFileResponse>;
    readFileAtRevision: (
        request: VerityReadFileAtRevisionRequest,
    ) => Promise<VerityReadFileAtRevisionResponse>;
    /** Puts an uploaded picture on this session's bot; throws when it cannot. */
    setAvatar: (request: VeritySetAvatarRequest) => Promise<void>;
    method: string;
    params: unknown;
}): Promise<unknown> {
    if (options.method === "setAvatar") {
        const request = options.params;
        if (!Value.Check(veritySetAvatarRequestSchema, request)) {
            return { error: "Verity Harness sent a picture Verity Harness could not read." };
        }
        await options.setAvatar({
            mimeType: request.mimeType,
            ref: request.ref,
            size: request.size,
        });
        return { success: true };
    }
    if (options.method === "gitState") {
        if (!Value.Check(verityGitStateRequestSchema, options.params)) return invalidRead();
        return await options.gitState();
    }
    if (options.method === "readFile") {
        const request = options.params;
        if (!Value.Check(verityReadFileRequestSchema, request)) return invalidRead();
        return await options.readFile({ path: request.path });
    }
    if (options.method === "readFileAtRevision") {
        const request = options.params;
        if (!Value.Check(verityReadFileAtRevisionRequestSchema, request)) return invalidRead();
        return await options.readFileAtRevision({ path: request.path, revision: request.revision });
    }
    if (options.method === "abort") {
        await options.abort();
        return { success: true };
    }
    if (options.method === "killSession") {
        await options.archive();
        return { success: true };
    }
    if (options.method === "leaveTask") {
        if (!Value.Check(leaveTaskSchema, options.params)) {
            return { error: "The leave task request is invalid." };
        }
        if (options.leaveTask === undefined) return { error: "This session is not a task." };
        await options.leaveTask();
        return { success: true };
    }
    if (options.method === "communication") {
        if (!Value.Check(communicationSchema, options.params)) {
            return { error: "Verity Harness sent an answer Verity Harness could not read." };
        }
        // A dismissal, including one from a phone that could not draw the form,
        // takes the question away rather than answering it with nothing.
        if (options.params.status !== "answered") {
            await options.cancelQuestion(options.params.id);
            return { success: true };
        }
        if (options.params.answers === undefined) {
            return { error: "Verity Harness answered a question without any answers." };
        }
        await options.answerQuestion(options.params.id, options.params.answers);
        return { success: true };
    }
    return { error: "Method not found" };
}

function invalidRead(): VerityReadFailure {
    return { success: false, code: "invalid", error: "The workspace read request is invalid." };
}
