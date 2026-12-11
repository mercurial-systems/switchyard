import type { AgentPermissionMode } from "@verity-harness/base";
import type { VerityInputContent } from "./VerityProtocol.js";
import type { BotRecord } from "../bots/index.js";
import type { TaskRecord } from "../tasks/index.js";
import type { AgentDraftSnapshot, MessageMode } from "@verity-harness/client";

/**
 * The vocabulary Verity Harness describes a session in.
 *
 * These are the shapes the module's own pieces hand each other: what a session looks like once it
 * is ready to publish, what arrived from the phone, and what a phone asked to start. The
 * conversation itself lives in the daemon's catalogs; this is only how it is spoken about here.
 */

/** One model, as the phone lists it. */
export interface VerityModel {
    readonly contextWindow?: number;
    readonly defaultEffort: string;
    readonly effortLevels: readonly string[];
    readonly id: string;
    readonly name: string;
    readonly providerId: string;
    readonly providerName?: string;
    /** The provider type `/v0/config` reports for `providerId`; null when it is unknown. */
    readonly providerType: string | null;
    readonly serviceTiers: readonly string[];
}

/** Verity Harness's current branch/worktree delta against its comparison base. */
export interface VerityGitSummary {
    readonly changedFiles: number;
    readonly countsExact: boolean;
    readonly deletions: number;
    readonly insertions: number;
}

/** One session, in the terms Verity Harness publishes it. */
export interface VeritySessionSnapshot {
    readonly task?: Pick<TaskRecord, "id" | "name" | "folderName"> & {
        readonly orderKey: string;
        readonly canArchive: boolean;
        readonly owner: { readonly userId: string; readonly name: string } | null;
    };
    /** Local bot catalog revision, used only to schedule image sync; never session metadata. */
    readonly avatarVersion?: number;
    readonly bot?: Pick<BotRecord, "id" | "name" | "username" | "workspaceId" | "orderKey"> & {
        /**
         * Which built-in bot this is, such as `harness_coordinator`, or null for one a person made.
         * Always present, so the phone can tell a person's bot from metadata that predates it.
         */
        readonly systemKey: NonNullable<BotRecord["systemKey"]> | null;
    };
    readonly agentId: string;
    readonly archived: boolean;
    readonly cwd: string;
    /** 0 for a top-level session, 1 for a subtask, 2 below that; absent when unknown. */
    readonly depth?: number;
    /** Verity Harness's authoritative, per-session composer state. */
    readonly draft: AgentDraftSnapshot;
    readonly lastMode: MessageMode | null;
    readonly effort?: string;
    /** The project/worktree line delta Verity Harness already computes for its native Git surface. */
    readonly git?: VerityGitSummary;
    readonly modelId: string;
    /** The newest visible human text, final model response, or question, in epoch milliseconds. */
    readonly lastMeaningfulMessageAt?: number;
    /** The branch the working directory is on, when it is a checkout of something. */
    readonly gitBranch?: string;
    readonly permissionMode: AgentPermissionMode;
    /**
     * The project this session belongs to, which is what the phone groups sessions by.
     *
     * Every workspace of one project reports the same project, so their sessions gather in a
     * single card. Absent when the session runs somewhere this daemon does not keep.
     */
    readonly project?: {
        readonly id: string;
        readonly kind: "home" | "regular";
        readonly name: string;
    };
    readonly projectName: string;
    readonly providerId: string;
    readonly providerName?: string;
    /** The provider type `/v0/config` reports for `providerId`; null when it is unknown. */
    readonly providerType: string | null;
    readonly serviceTier?: string;
    readonly sessionId: string;
    /** What the session is doing, in the words the daemon uses. */
    readonly status: string;
    /** What this chat is called, once anything has named it. */
    readonly title?: string;
    readonly tools: readonly string[];
    /** True while the agent owes work, which is what the phone shows as thinking. */
    readonly working: boolean;
    /**
     * The workspace this session runs in, absent in the project's own checkout.
     *
     * The name is the workspace's current title rather than its branch, so renaming a workspace
     * renames it everywhere the phone shows it.
     */
    readonly workspace?: { readonly id: string; readonly name: string };
}

/**
 * A message from the phone this daemon will never be able to take.
 *
 * Retrying cannot help, so the message is answered rather than left unacknowledged: the person is
 * told why in the conversation, and the inbox behind it keeps moving. The `message` is written to
 * be read on the phone.
 */
export class VerityMessageRefused extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "VerityMessageRefused";
    }
}

/** One image a person attached on the phone. */
export interface VerityInboundImage {
    readonly data: string;
    readonly mimeType: string;
}

/** What arrived from the phone, ready for the conversation. */
export interface VerityInboundMessage {
    readonly content?: VerityInputContent;
    readonly images: readonly VerityInboundImage[];
    /** Namespaced identity of the remote message, so its echo can be recognized. */
    readonly remoteMessageId: string;
    readonly selection: {
        readonly effort?: string;
        readonly modelId?: string;
        readonly permissionMode?: AgentPermissionMode;
        readonly providerId?: string;
        readonly serviceTier?: string | null;
    };
    readonly text: string;
}

/** One place the phone may ask Verity Harness to start a session. */
export type VeritySpawnTarget =
    | { readonly kind: "project"; readonly id: string }
    | { readonly kind: "workspace"; readonly id: string }
    | { readonly kind: "newWorkspace"; readonly projectId: string }
    | { readonly kind: "projectFolder"; readonly projectPath: string }
    /**
     * A bot to make, whose one continuous conversation becomes the session. The id is derived
     * from the request, like the session id, so a retried request finds the bot it already made.
     */
    | { readonly kind: "bot"; readonly id: string; readonly name: string }
    | { readonly kind: "task"; readonly id: string; readonly name?: string };

interface VeritySpawnSelection {
    readonly effort: string;
    readonly modelId: string;
    readonly permissionMode: AgentPermissionMode;
    readonly providerId: string;
    /** The session id Verity Harness reserved for this request, the same one on every retry. */
    readonly sessionId: string;
}

/** A legacy directory spawn, kept wire-compatible with the Verity Harness client that already uses it. */
export interface VerityDirectorySpawnRequest extends VeritySpawnSelection {
    readonly cwd: string;
}

/** A Verity Harness catalog spawn, once its wire request and model choice have been checked. */
export interface VerityTargetSpawnRequest extends VeritySpawnSelection {
    readonly target: VeritySpawnTarget;
    /** The deterministic workspace identity used by `newWorkspace`, `bot`, and `task`. */
    readonly workspaceId: string;
}

export type VeritySpawnRequest = VerityDirectorySpawnRequest | VerityTargetSpawnRequest;
