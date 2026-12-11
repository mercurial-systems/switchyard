import type { VerityHarnessClient } from "@verity-harness/client";
import type { VerityHarnessSurfacePerson } from "./surfaceTypes.js";

/** The daemon's bound on one user lookup. */
const USERS_BATCH_LIMIT = 100;

/** A name and photo as the daemon describes them, with the photo's address on `endpoint`. */
export function verityHarnessSurfacePersonOf(
    endpoint: string,
    name: string | null,
    photo: { readonly thumbhash: string } | null,
    path: string,
): VerityHarnessSurfacePerson {
    return {
        name,
        photo:
            photo === null
                ? null
                : { url: `${endpoint.replace(/\/$/u, "")}${path}`, thumbhash: photo.thumbhash },
    };
}

/** Reads people by user ID, each once, in batches the daemon takes. */
export interface VerityHarnessSurfacePeopleReader {
    /**
     * Reads everyone named who was not asked for before; `null` names nobody.
     * `again` is read even when it was, for a person whose profile changed.
     */
    request(userIds: Iterable<string | null>, again?: string): void;
}

export function verityHarnessSurfacePeopleReaderCreate(deps: {
    readonly client: Pick<VerityHarnessClient, "endpoint" | "getUsers">;
    /** Ends every read; aborted reads report nothing. */
    readonly signal: AbortSignal;
    /** Given the people each read found, by user ID. */
    readonly read: (people: ReadonlyMap<string, VerityHarnessSurfacePerson>) => void;
}): VerityHarnessSurfacePeopleReader {
    const asked = new Set<string>();
    return {
        request(userIds, again) {
            const ids: string[] = [];
            if (again !== undefined) {
                asked.add(again);
                ids.push(again);
            }
            for (const userId of userIds) {
                if (userId === null || asked.has(userId)) continue;
                asked.add(userId);
                ids.push(userId);
            }
            for (let start = 0; start < ids.length; start += USERS_BATCH_LIMIT) {
                const batch = ids.slice(start, start + USERS_BATCH_LIMIT);
                void deps.client.getUsers(batch, { signal: deps.signal }).then(
                    (response) => {
                        if (deps.signal.aborted || response.users.length === 0) return;
                        const people = new Map<string, VerityHarnessSurfacePerson>();
                        for (const user of response.users)
                            people.set(
                                user.id,
                                verityHarnessSurfacePersonOf(
                                    deps.client.endpoint,
                                    user.name,
                                    user.photo,
                                    `/v0/users/${encodeURIComponent(user.id)}/photo`,
                                ),
                            );
                        deps.read(people);
                    },
                    () => {
                        // A person who cannot be read stays unnamed; asking
                        // again on every update would not help.
                    },
                );
            }
        },
    };
}
