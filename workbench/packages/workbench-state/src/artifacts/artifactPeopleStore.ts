import type { VerityHarnessClient } from "@verity-harness/client";
import type { VerityHarnessArtifact, VerityHarnessArtifactAuthor } from "./artifactTypes.js";

/** The daemon's bound on one user lookup. */
const BATCH_LIMIT = 100;

/**
 * The names of the people artifacts credit, by user id. One per connection,
 * shared by every artifact surface, so a person named by both the catalog and
 * an open viewer is read once. A standalone installation credits no user ids
 * at all, and this stays empty there.
 */
export interface VerityHarnessArtifactPeopleStore {
    get(): ReadonlyMap<string, string>;
    subscribe(listener: () => void): () => void;
}

export interface VerityHarnessArtifactPeople {
    readonly store: VerityHarnessArtifactPeopleStore;
    /** Reads the names of the people these artifacts credit that are not known yet. */
    request(authors: readonly (VerityHarnessArtifactAuthor | null)[]): void;
    [Symbol.dispose](): void;
}

/** Every author an artifact credits: its creation, its latest change, and its deletion. */
export function verityHarnessArtifactAuthors(
    artifacts: readonly VerityHarnessArtifact[],
): readonly (VerityHarnessArtifactAuthor | null)[] {
    return artifacts.flatMap((artifact) => [
        artifact.createdBy,
        artifact.updatedBy,
        artifact.deletedBy,
    ]);
}

export function verityHarnessArtifactPeopleCreate(
    client: Pick<VerityHarnessClient, "getUsers">,
): VerityHarnessArtifactPeople {
    const listeners = new Set<() => void>();
    const controller = new AbortController();
    /** Ids asked for, answered or not, so a name nobody can read is asked for once. */
    const asked = new Set<string>();
    let names: ReadonlyMap<string, string> = new Map();
    return {
        store: {
            get: () => names,
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        },
        request(authors) {
            if (controller.signal.aborted) return;
            const ids: string[] = [];
            for (const author of authors) {
                if (author?.kind !== "user" || author.userId === null) continue;
                if (asked.has(author.userId)) continue;
                asked.add(author.userId);
                ids.push(author.userId);
            }
            for (let start = 0; start < ids.length; start += BATCH_LIMIT) {
                const batch = ids.slice(start, start + BATCH_LIMIT);
                void client.getUsers(batch, { signal: controller.signal }).then(
                    (response) => {
                        if (controller.signal.aborted || response.users.length === 0) return;
                        const next = new Map(names);
                        for (const user of response.users) next.set(user.id, user.name);
                        names = next;
                        for (const listener of listeners) listener();
                    },
                    () => {
                        // A name that cannot be read leaves the author credited as
                        // "a person"; asking again on every list would not help.
                    },
                );
            }
        },
        [Symbol.dispose]() {
            controller.abort();
            listeners.clear();
        },
    };
}
