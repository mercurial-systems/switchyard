import type {
    Artifact,
    ArtifactAuthor,
    ArtifactFile,
    ArtifactSource,
    ArtifactVersion,
} from "@verity-harness/client";
import type {
    VerityHarnessArtifact,
    VerityHarnessArtifactAuthor,
    VerityHarnessArtifactFile,
    VerityHarnessArtifactId,
    VerityHarnessArtifactSource,
    VerityHarnessArtifactType,
    VerityHarnessArtifactVersion,
} from "./artifactTypes.js";

/*
 * The client's schemas close the type, source, and author unions, but the
 * daemon documents all three as growing with the product: a newer daemon can
 * send a kind this build never heard of. These projections therefore read the
 * discriminant as the string it is on the wire and keep anything unrecognised
 * as an explicit `unknown`, rather than trusting a closed TypeScript union the
 * bytes never promised.
 */

/** The artifact type as this build can show it. */
export function verityHarnessArtifactTypeProject(type: string): VerityHarnessArtifactType {
    switch (type) {
        case "markdown":
        case "html":
        case "image":
        case "image_series":
        case "video":
        case "document":
        case "sidebar":
            return type;
        default:
            return "unknown";
    }
}

export function verityHarnessArtifactFileProject(file: ArtifactFile): VerityHarnessArtifactFile {
    return { path: file.path, mimeType: file.mimeType, size: file.size, sha256: file.sha256 };
}

export function verityHarnessArtifactSourceProject(
    source: ArtifactSource | null,
): VerityHarnessArtifactSource | null {
    if (source === null) return null;
    const wire = source as { readonly kind: string; readonly agentId?: string | null };
    switch (wire.kind) {
        case "bot": {
            const bot = source as Extract<ArtifactSource, { kind: "bot" }>;
            return { kind: "bot", botId: bot.botId, agentId: bot.agentId };
        }
        case "task": {
            const task = source as Extract<ArtifactSource, { kind: "task" }>;
            return { kind: "task", taskId: task.taskId, agentId: task.agentId };
        }
        case "project": {
            const project = source as Extract<ArtifactSource, { kind: "project" }>;
            return { kind: "project", projectId: project.projectId, agentId: project.agentId };
        }
        case "workspace": {
            const workspace = source as Extract<ArtifactSource, { kind: "workspace" }>;
            return {
                kind: "workspace",
                workspaceId: workspace.workspaceId,
                projectId: workspace.projectId,
                agentId: workspace.agentId,
            };
        }
        case "agent": {
            const agent = source as Extract<ArtifactSource, { kind: "agent" }>;
            return { kind: "agent", agentId: agent.agentId };
        }
        default:
            return {
                kind: "unknown",
                agentId: typeof wire.agentId === "string" ? wire.agentId : null,
            };
    }
}

export function verityHarnessArtifactAuthorProject(author: ArtifactAuthor): VerityHarnessArtifactAuthor {
    const kind = (author as { readonly kind: string }).kind;
    if (kind === "agent") {
        const agent = author as Extract<ArtifactAuthor, { kind: "agent" }>;
        return { kind: "agent", agentId: agent.agentId, botId: agent.botId };
    }
    if (kind === "user") {
        const user = author as Extract<ArtifactAuthor, { kind: "user" }>;
        return { kind: "user", userId: user.userId };
    }
    return { kind: "unknown" };
}

export function verityHarnessArtifactProject(artifact: Artifact): VerityHarnessArtifact {
    return {
        id: artifact.id as VerityHarnessArtifactId,
        type: verityHarnessArtifactTypeProject(artifact.type),
        title: artifact.title,
        status: artifact.status === "deleted" ? "deleted" : "active",
        latestVersion: artifact.latestVersion,
        entry: verityHarnessArtifactFileProject(artifact.entry),
        fileCount: artifact.fileCount,
        size: artifact.size,
        source: verityHarnessArtifactSourceProject(artifact.source),
        createdBy: verityHarnessArtifactAuthorProject(artifact.createdBy),
        createdAt: artifact.createdAt,
        updatedBy: verityHarnessArtifactAuthorProject(artifact.updatedBy),
        updatedSource: verityHarnessArtifactSourceProject(artifact.updatedSource),
        updatedAt: artifact.updatedAt,
        deletedBy:
            artifact.deletedBy === null
                ? null
                : verityHarnessArtifactAuthorProject(artifact.deletedBy),
        deletedSource: verityHarnessArtifactSourceProject(artifact.deletedSource),
        deletedAt: artifact.deletedAt,
        version: artifact.version,
    };
}

/** `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa`: the only colours a version may name. */
const ARTIFACT_BACKGROUND = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;

/**
 * The colour a version asks to be shown on, when it is one a slot may paint.
 * It comes from whoever published the version, so anything that is not a plain
 * hex colour — `null`, a missing field, or anything else — is no colour.
 */
export function verityHarnessArtifactBackground(value: unknown): string | undefined {
    return typeof value === "string" && ARTIFACT_BACKGROUND.test(value) ? value : undefined;
}

export function verityHarnessArtifactVersionProject(
    version: ArtifactVersion,
): VerityHarnessArtifactVersion {
    // The pinned client predates `background`; it hands the daemon's JSON over
    // unparsed, so the field is read from the object as the daemon sent it.
    const background = verityHarnessArtifactBackground(
        "background" in version ? version.background : undefined,
    );
    return {
        artifactId: version.artifactId as VerityHarnessArtifactId,
        number: version.number,
        title: version.title,
        entry: verityHarnessArtifactFileProject(version.entry),
        files: version.files.map(verityHarnessArtifactFileProject),
        createdBy: verityHarnessArtifactAuthorProject(version.createdBy),
        source: verityHarnessArtifactSourceProject(version.source),
        createdAt: version.createdAt,
        ...(background === undefined ? {} : { background }),
    };
}
