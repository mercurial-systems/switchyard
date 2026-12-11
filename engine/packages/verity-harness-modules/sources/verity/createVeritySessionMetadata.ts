import { homedir, hostname, platform, release } from "node:os";

import type { MessageMode } from "@verity-harness/client";
import type { VerityComposerDraft } from "./VerityComposerDraft.js";

import {
    describeVerityProvider,
    describeVerityProviders,
    type VerityProviderDescriptor,
} from "./describeVerityProvider.js";
import {
    VERITY_HARNESS_PERMISSION_MODES,
    type VerityPermissionModeKind,
} from "./verityPermissionModes.js";
import { VERITY_HARNESS_SESSION_RPC_METHODS } from "./handleVeritySessionRpc.js";
import type { VerityConnectionConfiguration } from "./VerityCredentials.js";
import type { VerityModel, VeritySessionSnapshot } from "./VeritySession.js";

/** How large an attachment Verity Harness may send. */
export const MAX_VERITY_HARNESS_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** One model as Verity Harness publishes it. */
export interface VerityPublishedModel {
    code: string;
    contextWindow?: number;
    defaultThinkingLevel: string;
    id: string;
    name: string;
    provider: VerityProviderDescriptor;
    providerId: string;
    providerKind: string;
    providerName: string;
    serviceTiers: readonly string[];
    thinkingLevels: readonly string[];
    value: string;
}

/** Everything the phone needs to draw a session before a single message arrives. */
export interface VeritySessionMetadata {
    capabilities: {
        abort: boolean;
        attachments: { enabled: boolean; maxBytes: number; mediaTypes: readonly string[] };
        files: { browse: boolean; read: boolean; search: boolean; write: boolean };
        /**
         * This daemon answers every accepted phone message with a `user-message-accepted`
         * receipt, so the phone may hold a sent message at the bottom until one arrives.
         */
        messageReceipts: boolean;
        modelSelection: boolean;
        permissionModeSelection: boolean;
        reasoningSelection: boolean;
        resume: boolean;
        rpcMethods: readonly string[];
        shell: boolean;
        steering: boolean;
    };
    client: { id: "verity"; name: "Verity Harness"; version: string };
    /** 0 for a top-level session, 1 for a subtask, 2 below that; absent when unknown. */
    depth?: number;
    /** The same composer fields Verity Harness stores locally; clears retain their timestamp. */
    draft: VerityComposerDraft | null;
    draftUpdatedAt: number | null;
    /** Written by Verity Harness after accepting a message, never by a picker change. */
    lastMode: MessageMode | null;
    /**
     * @deprecated Read-only mirrors of the effective selection for phone builds that predate
     * `draft` and `lastMode`. Never read back. Remove once the phone reads the composer fields.
     */
    currentModelCode: string;
    /** @deprecated See `currentModelCode`. */
    currentModelProviderId: string;
    /** @deprecated See `currentModelCode`. */
    currentOperatingModeCode: string;
    /** @deprecated See `currentModelCode`. */
    currentThoughtLevelCode?: string;
    /** @deprecated See `currentModelCode`. */
    permissionMode: string;
    /**
     * @deprecated Selected-provider descriptor for phone builds that read
     * `metadata.provider.kind` for the session-list icon. See `currentModelCode`.
     */
    provider: VerityProviderDescriptor;
    flavor: string;
    verityHomeDir: string;
    homeDir: string;
    host: string;
    hostPid: number;
    /** Verity Harness's branch/worktree line delta against its Git comparison base. */
    git?: {
        changedFiles: number;
        countsExact: boolean;
        deletions: number;
        insertions: number;
    };
    /**
     * The newest visible human text, final model response, or user-facing question, in epoch
     * milliseconds.
     */
    lastMeaningfulMessageAt?: number;
    machineId?: string;
    models: readonly VerityPublishedModel[];
    name?: string;
    operatingModes: readonly {
        code: string;
        description: string;
        kind: VerityPermissionModeKind;
        value: string;
    }[];
    os: string;
    path: string;
    /**
     * What the phone groups this session under.
     *
     * Every workspace of one project carries the same `project.id`, so their sessions gather in a
     * single card, and `workspace` names the checkout within it.
     */
    project?: { id: string; kind: "home" | "regular"; name: string };
    bot?: VeritySessionSnapshot["bot"];
    task?: VeritySessionSnapshot["task"];
    providers: readonly VerityProviderDescriptor[];
    verityMetadataVersion: 1;
    session: {
        modelLocked: false;
        /** @deprecated Required by older phone schemas; see `currentModelCode`. */
        permissionMode: string;
        /** @deprecated See `currentModelCode`. */
        serviceTier?: string;
        status: string;
    };
    startedBy: "daemon";
    startedFromDaemon: true;
    summary?: { text: string; updatedAt: number };
    tools: readonly string[];
    /** The branch this checkout is on, which legacy sessions report too. */
    gitBranch?: string;
    /**
     * The workspace this session runs in, absent in the project's own checkout.
     *
     * Named by its current title rather than its branch, so renaming a workspace renames it
     * everywhere the phone shows it.
     */
    workspace?: { id: string; kind: "worktree"; name: string };
}

/**
 * Describes one Verity Harness session in Verity Harness's own terms.
 *
 * This is what makes the phone useful before anything is said: which model is
 * running, what else it could run, what the session may touch, and what Verity Harness can
 * be asked to do for it. It is republished whenever any of that changes.
 */
export function createVeritySessionMetadata(options: {
    configuration: VerityConnectionConfiguration;
    models: readonly VerityModel[];
    session: VeritySessionSnapshot;
    summaryUpdatedAt: number;
    version: string;
}): VeritySessionMetadata {
    const { configuration, models, session } = options;
    const selected = models.find(
        (model) => model.id === session.modelId && model.providerId === session.providerId,
    );
    const providers =
        models.length === 0
            ? [
                  describeVerityProvider(
                      session.providerId,
                      session.providerType,
                      session.providerName,
                  ),
              ]
            : describeVerityProviders(models);
    const efforts = selected?.effortLevels ?? [];
    const title = session.task?.name ?? session.bot?.name ?? session.title;
    return {
        capabilities: {
            abort: true,
            attachments: {
                enabled: true,
                maxBytes: MAX_VERITY_HARNESS_ATTACHMENT_BYTES,
                mediaTypes: ["image/*"],
            },
            files: {
                browse: false,
                read: true,
                search: false,
                write: false,
            },
            messageReceipts: true,
            modelSelection: true,
            permissionModeSelection: true,
            reasoningSelection: efforts.length > 0,
            resume: false,
            rpcMethods: VERITY_HARNESS_SESSION_RPC_METHODS.filter(
                (method) => method !== "leaveTask" || session.task !== undefined,
            ),
            shell: false,
            steering: true,
        },
        client: { id: "verity", name: "Verity Harness", version: options.version },
        ...(session.depth === undefined ? {} : { depth: session.depth }),
        draft: session.draft.value === null ? null : { ...session.draft.value },
        draftUpdatedAt: session.draft.updatedAt,
        lastMode: session.lastMode === null ? null : { ...session.lastMode },
        // Deprecated mirrors for phone builds that predate the composer fields.
        currentModelCode: session.modelId,
        currentModelProviderId: session.providerId,
        currentOperatingModeCode: session.permissionMode,
        ...(session.effort === undefined ? {} : { currentThoughtLevelCode: session.effort }),
        permissionMode: session.permissionMode,
        provider: describeVerityProvider(
            session.providerId,
            session.providerType,
            session.providerName,
        ),
        flavor: session.providerId,
        verityHomeDir: configuration.verityHome,
        homeDir: homedir(),
        host: hostname(),
        hostPid: process.pid,
        ...(session.git === undefined ? {} : { git: { ...session.git } }),
        ...(session.lastMeaningfulMessageAt === undefined
            ? {}
            : { lastMeaningfulMessageAt: session.lastMeaningfulMessageAt }),
        ...(configuration.machineId === undefined ? {} : { machineId: configuration.machineId }),
        models: models.map(publishVerityModel),
        ...(title === undefined ? {} : { name: title }),
        operatingModes: VERITY_HARNESS_PERMISSION_MODES.map((mode) => ({ ...mode })),
        os: `${platform()} ${release()}`,
        path: session.cwd,
        // Falls back to the session's own identity only when this daemon keeps no project for it.
        // A per-session id groups nothing, which is the right answer for a session that belongs
        // to nothing, and the wrong one for every session that does.
        ...(session.bot === undefined && session.task === undefined
            ? {
                  project:
                      session.project === undefined
                          ? {
                                id: `verity:${session.sessionId}`,
                                kind: "regular",
                                name: session.projectName,
                            }
                          : {
                                id: session.project.id,
                                kind: session.project.kind,
                                name: session.project.name,
                            },
              }
            : {}),
        ...(session.bot === undefined ? {} : { bot: { ...session.bot } }),
        ...(session.task === undefined ? {} : { task: { ...session.task } }),
        providers,
        verityMetadataVersion: 1,
        session: {
            modelLocked: false,
            permissionMode: session.permissionMode,
            ...(session.serviceTier === undefined ? {} : { serviceTier: session.serviceTier }),
            status: session.status,
        },
        startedBy: "daemon",
        startedFromDaemon: true,
        ...(title === undefined
            ? {}
            : { summary: { text: title, updatedAt: options.summaryUpdatedAt } }),
        tools: [...session.tools],
        ...(session.gitBranch === undefined ? {} : { gitBranch: session.gitBranch }),
        ...(session.workspace === undefined ||
        session.bot !== undefined ||
        session.task !== undefined
            ? {}
            : {
                  workspace: {
                      id: session.workspace.id,
                      kind: "worktree" as const,
                      name: session.workspace.name,
                  },
              }),
    };
}

/** One model as both machine and session metadata publish it. */
export function publishVerityModel(model: VerityModel): VerityPublishedModel {
    const provider = describeVerityProvider(
        model.providerId,
        model.providerType,
        model.providerName,
    );
    return {
        code: model.id,
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
        defaultThinkingLevel: model.defaultEffort,
        id: model.id,
        name: model.name,
        provider,
        providerId: model.providerId,
        providerKind: provider.kind,
        providerName: provider.name,
        serviceTiers: [...model.serviceTiers],
        thinkingLevels: [...model.effortLevels],
        value: model.name,
    };
}
