import { homedir, hostname, platform } from "node:os";

import {
    describeVerityProviders,
    type VerityProviderDescriptor,
} from "./describeVerityProvider.js";
import {
    VERITY_HARNESS_PERMISSION_MODES,
    type VerityPermissionModeKind,
} from "./verityPermissionModes.js";
import { VERITY_HARNESS_SPAWN_RETRY_MS } from "./handleVeritySpawnSession.js";
import type { VerityConnectionConfiguration } from "./VerityCredentials.js";
import type { VerityModel } from "./VeritySession.js";
import { publishVerityModel, type VerityPublishedModel } from "./createVeritySessionMetadata.js";

/**
 * What the phone knows about this computer before it opens any session on it.
 *
 * Deliberately not a catalog of the projects and workspaces on this computer. Machine metadata is
 * one document, republished whole on every change, and a person setting up work moves several
 * catalogs at once — so carrying them here meant re-sending everything about this machine each
 * time a workspace was created or renamed. The phone reads the places to work from the sessions
 * themselves instead, which it already receives one at a time.
 */
export interface VerityMachineMetadata {
    /**
     * `bots` says a session may be started as a new bot, named and given a face from the phone.
     * A phone reading an older daemon finds it absent and offers no such thing.
     */
    capabilities: { bots: true; tasks: true; newSession: boolean; resume: false; worktrees: false };
    client: { id: "verity"; name: "Verity Harness"; version: string };
    defaults: { effort: string; modelId: string; permissionMode: "auto"; providerId: string };
    displayName: string;
    /**
     * The version of the daemon speaking for this machine, which here is Verity Harness's own.
     *
     * The phone requires this of every machine, and rejects the whole metadata document without
     * it — leaving a machine with no models, no name and no way to start anything. The name says
     * CLI because Verity Harness CLI was the only daemon when it was chosen.
     */
    verityCliVersion: string;
    verityHomeDir: string;
    homeDir: string;
    host: string;
    machineKind: "verity";
    models: readonly VerityPublishedModel[];
    operatingModes: readonly {
        code: string;
        description: string;
        kind: VerityPermissionModeKind;
        value: string;
    }[];
    platform: string;
    providers: readonly VerityProviderDescriptor[];
    verityMetadataVersion: 1;
    verityOnly: true;
    /**
     * The machine Verity Harness CLI registered for this same computer.
     *
     * Verity Harness gives each daemon its own machine, so one computer with both arrives as two. This
     * names the other half of the pair, so the phone can offer the computer once and choose the
     * daemon underneath by itself. Absent when this daemon is the only one here.
     */
    siblingMachineId?: string;
    sessionCreation: {
        idempotencyKey: "clientRequestId";
        pendingRetryAfterMs: number;
        resultKinds: readonly string[];
    };
}

/**
 * Describes this computer to Verity Harness.
 *
 * This is what a person sees before any session exists: which machine this is,
 * what it can run, and that it can be asked to start something new. Without it
 * the phone has a daemon it cannot do anything with.
 */
export function createVerityMachineMetadata(options: {
    configuration: VerityConnectionConfiguration;
    models: readonly VerityModel[];
    siblingMachineId?: string;
    version: string;
}): VerityMachineMetadata {
    const defaultModel = options.models[0];
    if (defaultModel === undefined)
        throw new Error("This Verity Harness has no model to offer Verity Harness.");
    const host = hostname();
    return {
        capabilities: {
            bots: true,
            tasks: true,
            newSession: true,
            resume: false,
            worktrees: false,
        },
        client: { id: "verity", name: "Verity Harness", version: options.version },
        defaults: {
            effort: defaultModel.defaultEffort,
            modelId: defaultModel.id,
            permissionMode: "auto",
            providerId: defaultModel.providerId,
        },
        displayName: `${host} — Verity Harness`,
        verityCliVersion: options.version,
        verityHomeDir: options.configuration.verityHome,
        homeDir: homedir(),
        host,
        machineKind: "verity",
        models: options.models.map(publishVerityModel),
        operatingModes: VERITY_HARNESS_PERMISSION_MODES.map((mode) => ({ ...mode })),
        platform: platform(),
        providers: describeVerityProviders(options.models),
        verityMetadataVersion: 1,
        verityOnly: true,
        ...(options.siblingMachineId === undefined
            ? {}
            : { siblingMachineId: options.siblingMachineId }),
        sessionCreation: {
            idempotencyKey: "clientRequestId",
            pendingRetryAfterMs: VERITY_HARNESS_SPAWN_RETRY_MS,
            resultKinds: ["success", "pending", "requestToApproveDirectoryCreation", "error"],
        },
    };
}
