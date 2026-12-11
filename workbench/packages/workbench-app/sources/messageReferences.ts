import {
    verityHarnessBotSubtasks,
    verityReferencePlaceholder,
    type ConversationSummary,
    type VerityHarnessArtifactId,
    type VerityHarnessArtifactTitlesSnapshot,
    type VerityHarnessArtifactTitlesStore,
    type VerityHarnessGroupId,
    type VerityHarnessSessionListSnapshot,
    type VerityReference,
} from "workbench-state";
import type { MessageReferences, MessageReferenceView } from "workbench-ui";

const TITLES_EMPTY: VerityHarnessArtifactTitlesSnapshot = new Map();

/** A titles store with nothing behind it, for a Verity Harness that keeps no artifacts. */
export const artifactTitlesStoreNoop: VerityHarnessArtifactTitlesStore = {
    get: () => TITLES_EMPTY,
    subscribe: () => () => undefined,
    request: () => undefined,
    [Symbol.dispose]: () => undefined,
};

/** What an artifact reads as until its title has been read. */
export const ARTIFACT_READING: MessageReferenceView = {
    type: "link",
    label: "artifact",
    busy: false,
    reading: true,
};

/** One agent, workspace, or project a reference can name, as the list shows it. */
interface ReferenceEntity {
    readonly label: string;
    readonly busy: boolean;
    /** The group the entity is opened through. */
    readonly groupId: VerityHarnessGroupId;
    /** The conversation it opens on; absent opens the group where it was left. */
    readonly agentId?: string;
}

/** Every agent, workspace, and project the reader's list holds, by the id a tag names. */
export interface MessageReferenceEntities {
    readonly agents: ReadonlyMap<string, ReferenceEntity>;
    readonly workspaces: ReadonlyMap<string, ReferenceEntity>;
    readonly projects: ReadonlyMap<string, ReferenceEntity>;
}

const ENTITIES_EMPTY: MessageReferenceEntities = {
    agents: new Map(),
    workspaces: new Map(),
    projects: new Map(),
};

/**
 * Doing work right now. A scheduled wait or an open question is the agent
 * deliberately not working, so neither shimmers the reference.
 */
function agentBusy(conversation: ConversationSummary): boolean {
    return conversation.activity === "running";
}

const entitiesCache = new WeakMap<VerityHarnessSessionListSnapshot, MessageReferenceEntities>();

/**
 * The agents, workspaces, and projects a reference can open, read out of the
 * session list the sidebar already draws. What the list does not hold —
 * archived, not visible to this reader, or a delegated subagent — is not
 * something the window can open, and its reference stays inert. Cached per
 * list snapshot, so an unchanged list keeps one index and one identity.
 */
export function messageReferenceEntities(
    list: VerityHarnessSessionListSnapshot | undefined,
): MessageReferenceEntities {
    if (list === undefined) return ENTITIES_EMPTY;
    const cached = entitiesCache.get(list);
    if (cached) return cached;
    const agents = new Map<string, ReferenceEntity>();
    const workspaces = new Map<string, ReferenceEntity>();
    const projects = new Map<string, ReferenceEntity>();
    const agentAdd = (
        conversation: ConversationSummary,
        groupId: VerityHarnessGroupId,
        label = conversation.title,
    ) =>
        agents.set(conversation.id, {
            label,
            busy: agentBusy(conversation),
            groupId,
            agentId: conversation.id,
        });
    for (const project of list.projects.type === "ready" ? list.projects.value : []) {
        projects.set(project.id, {
            label: project.name,
            busy: project.lifecycle.phase === "creating",
            groupId: project.id,
        });
        for (const conversation of project.conversations) agentAdd(conversation, project.id);
        for (const worktree of project.worktrees) {
            workspaces.set(worktree.id, {
                label: worktree.name,
                busy: worktree.lifecycle.phase === "creating",
                groupId: worktree.id,
            });
            for (const conversation of worktree.conversations) agentAdd(conversation, worktree.id);
        }
    }
    // A bot's or task's own agent is called by the bot's or task's name, and
    // so is the workspace it is opened through.
    for (const owner of [...list.bots, ...list.tasks]) {
        agentAdd(owner.conversation, owner.workspaceId, owner.name);
        workspaces.set(owner.workspaceId, {
            label: owner.name,
            busy: false,
            groupId: owner.workspaceId,
            agentId: owner.conversation.id,
        });
    }
    for (const subtask of verityHarnessBotSubtasks([...list.bots, ...list.tasks])) {
        agentAdd(subtask.conversation, subtask.workspaceId);
        if (!workspaces.has(subtask.workspaceId))
            workspaces.set(subtask.workspaceId, {
                label: subtask.conversation.title,
                busy: false,
                groupId: subtask.workspaceId,
                agentId: subtask.conversation.id,
            });
    }
    const entities = { agents, workspaces, projects };
    entitiesCache.set(list, entities);
    return entities;
}

function inert(reference: VerityReference): MessageReferenceView {
    return { type: "text", label: verityReferencePlaceholder(reference) };
}

function artifactView(
    reference: VerityReference,
    titles: VerityHarnessArtifactTitlesSnapshot,
    store: VerityHarnessArtifactTitlesStore,
): MessageReferenceView {
    const artifactId = reference.id as VerityHarnessArtifactId;
    const artifact = titles.get(artifactId);
    if (artifact === undefined) {
        // Recording what is wanted publishes nothing in this call; the read
        // answers later through the subscription.
        store.request([artifactId]);
        return ARTIFACT_READING;
    }
    if (artifact.type === "missing") return inert(reference);
    // Always the current title: a pinned version only decides what opens.
    const title = artifact.title.trim();
    // A deleted artifact serves nothing, so it is named and not offered.
    if (artifact.status === "deleted")
        return { type: "text", label: title || verityReferencePlaceholder(reference) };
    // Artifacts have no busy state.
    return { type: "link", label: title || "Untitled artifact", busy: false };
}

function entityOf(
    reference: VerityReference,
    entities: MessageReferenceEntities,
): ReferenceEntity | undefined {
    switch (reference.kind) {
        case "agent":
            return entities.agents.get(reference.id);
        case "workspace":
            return entities.workspaces.get(reference.id);
        case "project":
            return entities.projects.get(reference.id);
        default:
            // Services stay inert until the window has somewhere to open one.
            return undefined;
    }
}

/**
 * The live side of the Verity Harness references a transcript shows: what each one
 * reads as in the current store snapshots, and where opening it goes.
 *
 * Built from immutable snapshots, so a new snapshot is a new value and the
 * transcript re-renders and re-sizes the rows that name what changed.
 */
export function messageReferencesCreate(input: {
    readonly titles: VerityHarnessArtifactTitlesSnapshot;
    readonly titlesStore: VerityHarnessArtifactTitlesStore;
    readonly entities: MessageReferenceEntities;
    /** Opens one artifact: its latest version, or the one a reference pinned. */
    readonly onArtifactOpen?: (artifactId: VerityHarnessArtifactId, version?: number) => void;
    /** Opens a group on one of its conversations, or where it was left. */
    readonly onGroupOpen?: (groupId: VerityHarnessGroupId, agentId?: string) => void;
}): MessageReferences {
    return {
        view(reference) {
            if (reference.kind === "artifact")
                return input.onArtifactOpen === undefined
                    ? inert(reference)
                    : artifactView(reference, input.titles, input.titlesStore);
            const entity = entityOf(reference, input.entities);
            if (entity === undefined || input.onGroupOpen === undefined) return inert(reference);
            return {
                type: "link",
                label: entity.label.trim() || `Untitled ${reference.kind}`,
                busy: entity.busy,
            };
        },
        open(reference) {
            if (reference.kind === "artifact") {
                input.onArtifactOpen?.(reference.id as VerityHarnessArtifactId, reference.version);
                return;
            }
            const entity = entityOf(reference, input.entities);
            if (entity !== undefined) input.onGroupOpen?.(entity.groupId, entity.agentId);
        },
    };
}
