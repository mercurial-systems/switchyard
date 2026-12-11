import {
    VerityHarnessApiError,
    parseVerityFileLink,
    type VerityHarnessClient,
} from "@verity-harness/client";
import { UserError } from "../types.js";
import { verityHarnessActionFailed, verityHarnessUserError } from "./verityHarnessSupport.js";
import type { VerityHarnessGroupId, VerityHarnessSessionId } from "./verityHarnessTypes.js";
import type { VerityHarnessFileLineRange } from "./verityHarnessWorkspaceStore.js";

/**
 * Whose folder a `verity-file:` link names: an agent's, which is the workspace
 * that agent works in, or a workspace's directly. Either may be a project, a
 * worktree, or a bot's, task's, or subtask's own folder, and need not be one
 * this Verity Harness's catalog lists.
 */
export type VerityHarnessFileLinkTarget =
    | { readonly type: "agent"; readonly agentId: VerityHarnessSessionId }
    | { readonly type: "workspace"; readonly workspaceId: VerityHarnessGroupId };

/**
 * A file in another conversation's folder, as a link an agent wrote names it.
 *
 * A written `Store.ts:120` means the reader's own checkout; a report relayed
 * from a subtask means the subtask's. This is how the second kind says so: the
 * link carries the folder, so it opens the same file wherever it is read.
 */
export interface VerityHarnessFileLink {
    readonly target: VerityHarnessFileLinkTarget;
    /** Relative to that workspace's root, decoded. */
    readonly path: string;
    /** The lines the link named, when it named some. */
    readonly selection?: VerityHarnessFileLineRange;
}

/**
 * The file a link points at, or nothing when the URL is not a well-formed
 * `verity-file:` link. The grammar is the daemon client's own, shared by every
 * Verity Harness surface; this only restates its answer in the desktop's types.
 */
export function verityHarnessFileLinkParse(url: string): VerityHarnessFileLink | undefined {
    const link = parseVerityFileLink(url);
    if (link === undefined) return undefined;
    const target: VerityHarnessFileLinkTarget =
        link.target.type === "agent"
            ? { type: "agent", agentId: link.target.agentId as VerityHarnessSessionId }
            : { type: "workspace", workspaceId: link.target.workspaceId as VerityHarnessGroupId };
    return {
        target,
        path: link.path,
        ...(link.lines === undefined
            ? {}
            : { selection: { startLine: link.lines.start, endLine: link.lines.end } }),
    };
}

/** Why a linked file is shown but cannot be typed into or saved. */
export const VERITY_HARNESS_FILE_LINK_READ_ONLY_REFUSAL =
    "This file belongs to another workspace, so it opens read-only.";

const FILE_LINK_OFFLINE = "Verity Harness is offline, so the file could not be read.";

/**
 * A failed request restated as the reader's reason. `missing` is what a `404`
 * means for the thing that was asked about; being unreachable is the same
 * sentence whichever request found it out.
 */
function fileLinkFailure(error: unknown, missing: string): UserError {
    const result = verityHarnessActionFailed(error);
    if (!result.ok && result.failure === "offline") return new UserError(FILE_LINK_OFFLINE);
    if (error instanceof VerityHarnessApiError) {
        if (error.status === 404) return new UserError(missing, error.code ?? undefined, error);
        if (error.code === "not_initialized")
            return new UserError("That workspace is still being prepared.", error.code, error);
    }
    return verityHarnessUserError(error);
}

/**
 * The workspace a link's file is read from, once the host has said it is there
 * to be read: the agent it names exists and is not archived, and its workspace
 * exists, is active, and has finished being prepared.
 *
 * Each check is the host's own record rather than an inference from the
 * catalog, because the target is often a folder the catalog does not list at
 * all — a subtask's, or a bot's. Rejects with a `UserError` that says which
 * check failed.
 */
export async function verityHarnessFileLinkWorkspaceResolve(
    client: VerityHarnessClient,
    target: VerityHarnessFileLinkTarget,
): Promise<VerityHarnessGroupId> {
    let workspaceId: string;
    if (target.type === "agent") {
        let agent;
        try {
            agent = (await client.getAgent(target.agentId)).agent;
        } catch (error) {
            throw fileLinkFailure(error, "That agent does not exist on this Verity Harness.");
        }
        if (agent.archivedAt !== null) throw new UserError("That agent has been archived.");
        workspaceId = agent.workspaceId;
    } else {
        workspaceId = target.workspaceId;
    }
    let workspace;
    try {
        workspace = (await client.getWorkspace(workspaceId)).workspace;
    } catch (error) {
        throw fileLinkFailure(error, "That workspace does not exist on this Verity Harness.");
    }
    if (workspace.status !== "active") throw new UserError("That workspace has been archived.");
    if (workspace.initialization.status === "initializing")
        throw new UserError("That workspace is still being prepared.");
    if (workspace.initialization.status === "failed")
        throw new UserError("That workspace could not be created, so it has no files to show.");
    return workspaceId as VerityHarnessGroupId;
}

/**
 * Why a linked file could not be read once its workspace was found ready. A
 * `404` there can only be the file, so it says so.
 */
export function verityHarnessFileLinkReadFailure(error: unknown): UserError {
    return fileLinkFailure(error, "That workspace has no such file.");
}
