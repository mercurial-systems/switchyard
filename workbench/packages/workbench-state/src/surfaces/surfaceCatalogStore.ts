import {
    VerityHarnessApiError,
    type CreateSurfaceRequest,
    type VerityHarnessClient,
    type Profile,
} from "@verity-harness/client";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import { verityHarnessSyncRead } from "../verityHarnessConnection/verityHarnessSyncRead.js";
import { verityHarnessUserError } from "../verityHarness/verityHarnessSupport.js";
import type { VerityHarnessArtifactId } from "../artifacts/artifactTypes.js";
import type { VerityHarnessSessionLocation } from "../verityHarness/verityHarnessSessionListStore.js";
import type {
    VerityHarnessBotId,
    VerityHarnessGroupId,
    VerityHarnessSessionId,
    VerityHarnessTaskId,
} from "../verityHarness/verityHarnessTypes.js";
import { UserError } from "../types.js";
import { cuid2Create } from "../utils/cuid2Create.js";
import { orderKeyDecimalBetween, stringCompare } from "../utils/orderKeyDecimal.js";
import {
    VERITY_HARNESS_SURFACE_EVENT_TYPES,
    VERITY_HARNESS_TODO_EVENT_TYPES,
    verityHarnessSurfaceEventProject,
    verityHarnessTodoEventProject,
    verityHarnessSurfaceProject,
    verityHarnessVersionNewer,
    type VerityHarnessSurfaceEvent,
} from "./surfaceProject.js";
import { verityHarnessSurfacePeopleReaderCreate, verityHarnessSurfacePersonOf } from "./surfacePeople.js";
import {
    verityHarnessTodoHeading,
    type VerityHarnessSurface,
    type VerityHarnessSurfaceId,
    type VerityHarnessSurfaceMember,
    type VerityHarnessSurfacePerson,
    type VerityHarnessSurfaceReferenceKind,
    type VerityHarnessSurfaceTarget,
    type VerityHarnessSurfaceType,
    type VerityHarnessSurfacesAvailability,
} from "./surfaceTypes.js";

/** The events that can change what a reference Surface resolves to. */
const TARGET_EVENT_TYPES = [
    "artifact.updated",
    "artifact.deleted",
    "bot.updated",
    "task.updated",
] as const;

/** The artifact, bot, or task a reference Surface is made to point at. */
export type VerityHarnessSurfaceReference =
    | { readonly kind: "artifact"; readonly id: VerityHarnessArtifactId }
    | { readonly kind: "bot"; readonly id: VerityHarnessBotId }
    | { readonly kind: "task"; readonly id: VerityHarnessTaskId };

/**
 * The Surface that points at `reference`, among those whose target this
 * reader can see, or `undefined`. The first the catalog lists, so every
 * window agrees.
 */
export function verityHarnessSurfaceReferenceFind(
    surfaces: readonly VerityHarnessSurface[],
    reference: VerityHarnessSurfaceReference,
): VerityHarnessSurface | undefined {
    return surfaces.find(
        (surface) =>
            surface.target?.state === "available" &&
            surface.target.kind === reference.kind &&
            surface.target.id === reference.id,
    );
}

/**
 * What a reference Surface the reader is still making points at, as they
 * picked it: something they can see, under the name they saw. The daemon's
 * resolution replaces it once it answers.
 */
function pendingTarget(
    reference: VerityHarnessSurfaceReference,
    name: string,
): VerityHarnessSurfaceTarget {
    switch (reference.kind) {
        case "artifact":
            return {
                state: "available",
                kind: "artifact",
                id: reference.id,
                name,
                hasImage: false,
                version: "",
            };
        case "bot":
            return {
                state: "available",
                kind: "bot",
                id: reference.id,
                name,
                hasImage: false,
                version: "",
            };
        case "task":
            return { state: "available", kind: "task", id: reference.id, name, version: "" };
    }
}

/** Whether two resolutions of a target say the same thing. */
function targetSame(
    left: VerityHarnessSurfaceTarget | undefined,
    right: VerityHarnessSurfaceTarget | undefined,
): boolean {
    if (left === undefined || right === undefined) return left === right;
    if (left.state === "unavailable" || right.state === "unavailable")
        return left.state === right.state && left.kind === right.kind;
    return (
        left.kind === right.kind &&
        left.id === right.id &&
        left.name === right.name &&
        left.version === right.version
    );
}

/** The daemon's bound on a Surface name. */
const NAME_LIMIT = 256;
/**
 * The control characters the daemon refuses in a name, tab among them. A
 * list it refused would vanish, so a pasted one becomes a space first.
 */
// eslint-disable-next-line no-control-regex
const NAME_FORBIDDEN = /[\u0000-\u001f\u007f]/gu;

/** A membership act on one Surface, as the sidebar reports it back when it fails. */
export type VerityHarnessSurfaceMembershipAction = "join" | "leave" | "reorder";

/** The kinds of Surface the reader can make here. */
export type VerityHarnessSurfaceCreateKind =
    | "todo"
    | "document"
    | "calendar"
    | "system_monitor"
    | "chat";

/**
 * Whether the form that makes a new Surface is open, and for which kind.
 * Making one never waits on the daemon, so the form has nothing else to say.
 */
export type VerityHarnessSurfaceCreateState =
    | { readonly phase: "closed" }
    | { readonly phase: "open"; readonly kind: VerityHarnessSurfaceCreateKind };

/**
 * A Surface's shared chat this window asked to open: still being made or
 * found by the daemon, or why it could not be, until the reader moves on.
 */
export type VerityHarnessSurfaceChatOpening =
    | { readonly phase: "opening" }
    | { readonly phase: "failed"; readonly error: UserError };

/**
 * A Surface this window asked for that the Verity Harness turned down: what it
 * was to be, and why, in words for the reader.
 */
export interface VerityHarnessSurfaceCreateRefusal {
    readonly type: VerityHarnessSurfaceType;
    readonly name: string;
    readonly error: UserError;
}

export interface VerityHarnessSurfaceCatalogSnapshot {
    /** Whether this Verity Harness has Surfaces at all; an older one never will. */
    readonly availability: VerityHarnessSurfacesAvailability;
    /**
     * Every Surface on this Verity Harness, whatever its type, in ID order, with
     * this reader's own lists, joins, and leaves applied as soon as they are
     * asked for.
     */
    readonly surfaces: readonly VerityHarnessSurface[];
    /** The reader's sidebar: the Surfaces they joined, in their own order. */
    readonly joined: readonly VerityHarnessSurface[];
    /**
     * Who the reader is among the members: their user ID, or `null` on a
     * standalone installation, where the one person has none. Absent until the
     * daemon has said, and nothing reads as joined until then.
     */
    readonly viewer?: { readonly userId: string | null };
    /** The standalone person, who is named by the profile rather than by a user ID. */
    readonly profile?: VerityHarnessSurfacePerson;
    /** The team members and creators Surfaces name, by user ID, as they are learned. */
    readonly users: ReadonlyMap<string, VerityHarnessSurfacePerson>;
    /** Surfaces whose join or leave this window asked for and the daemon has not answered. */
    readonly membershipPending: ReadonlySet<VerityHarnessSurfaceId>;
    /**
     * How many todos are still open in each todo list the reader joined, as
     * last read from the daemon. A list missing from it has not been counted
     * yet. Read again whenever one of its todos is added, finished, reopened,
     * or deleted.
     */
    readonly activeTodoCounts: ReadonlyMap<VerityHarnessSurfaceId, number>;
    /** The last membership act the daemon refused, until another one is asked for. */
    readonly failure?: {
        readonly surfaceId: VerityHarnessSurfaceId;
        readonly action: VerityHarnessSurfaceMembershipAction;
        readonly error: UserError;
    };
    readonly create: VerityHarnessSurfaceCreateState;
    /**
     * Surfaces this window asked for and the Verity Harness turned down, by the ID
     * they were asked under, so a page opened on one can say why it is not
     * there instead of going blank.
     */
    readonly createsRefused: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSurfaceCreateRefusal>;
    /** Shared chats asked to open here, by Surface; a chat already found is not in it. */
    readonly chatsOpening: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSurfaceChatOpening>;
    /**
     * Where each Surface chat found here is held, by Surface, as the daemon
     * answered when it was opened. It is the one say on which conversation is
     * a Surface's chat: an address naming another is not it.
     */
    readonly chats: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSessionLocation>;
    /** The last read failed; the retained catalog stays visible and the read is retried. */
    readonly error?: UserError;
}

/** What a new Surface is made from, by kind. */
export type VerityHarnessSurfaceCreateInput =
    | {
          /** A new content Surface; system monitors show their machine immediately. */
          readonly kind: VerityHarnessSurfaceCreateKind;
          readonly name: string;
          /**
           * A PNG, JPEG, or WebP picture, at most 8 MiB; the daemon normalizes
           * it. The Surface shows it once the daemon has it.
           */
          readonly image?: Blob;
      }
    /**
     * An artifact, bot, or task kept among the Surfaces. The name is the
     * Surface's own label, shown only while the target cannot be.
     */
    | {
          readonly kind: "reference";
          readonly name: string;
          readonly reference: VerityHarnessSurfaceReference;
      };

export interface VerityHarnessSurfaceCatalogStore {
    get(): VerityHarnessSurfaceCatalogSnapshot;
    subscribe(listener: () => void): () => void;
    /** Adds a Surface to the end of the reader's sidebar. */
    surfaceJoin(surfaceId: VerityHarnessSurfaceId): void;
    /** Takes a Surface out of the reader's sidebar; its content stays for everyone. */
    surfaceLeave(surfaceId: VerityHarnessSurfaceId): void;
    /** Moves a joined Surface to just after `afterId` in the reader's sidebar, or first. */
    surfaceReorder(surfaceId: VerityHarnessSurfaceId, afterId: VerityHarnessSurfaceId | null): void;
    createOpen(kind: VerityHarnessSurfaceCreateKind): void;
    createClose(): void;
    /**
     * Makes a Surface, joined by the reader at the end of their sidebar, and
     * closes the form. It is in the catalog at once and answers with its ID;
     * the daemon is told in the background, again until it hears. A blank
     * name makes nothing and answers `undefined`.
     */
    surfaceCreate(input: VerityHarnessSurfaceCreateInput): VerityHarnessSurfaceId | undefined;
    /**
     * Puts an artifact, bot, or task among the reader's Surfaces: joins the
     * Surface that already points at it, or makes one named `name`. Nothing
     * happens when the reader already has it.
     */
    referenceAdd(reference: VerityHarnessSurfaceReference, name: string): void;
    /**
     * Opens a Surface's one shared chat, which the daemon makes the first time
     * anybody asks, and answers where it is held. A chat already found here
     * answers at once. Asked again under one mutation ID until the daemon
     * hears; rejects with its refusal, which `chatsOpening` states too.
     */
    chatOpen(surfaceId: VerityHarnessSurfaceId): Promise<VerityHarnessSessionLocation>;
    /** Stops opening a Surface's chat, or forgets why it could not be opened. */
    chatOpenCancel(surfaceId: VerityHarnessSurfaceId): void;
    [Symbol.dispose](): void;
}

export interface VerityHarnessSurfaceCatalogDeps {
    readonly client: Pick<
        VerityHarnessClient,
        | "endpoint"
        | "listSurfaces"
        | "listTodos"
        | "createSurface"
        | "joinSurface"
        | "leaveSurface"
        | "reorderSurface"
        | "getProfile"
        | "getUsers"
        | "ensureSurfaceChat"
    >;
    readonly sync: VerityHarnessSync;
    readonly now?: () => number;
    /**
     * Told where a Surface chat is held, its workspace and its one agent, once
     * the daemon has said, since no listing names that workspace.
     */
    readonly chatFound?: (location: VerityHarnessSessionLocation) => void;
    /**
     * Told of each list this store starts making, with a promise that settles
     * once the daemon has it — rejected if the daemon refused it — so a store
     * reading the new list can wait for it to exist.
     */
    readonly surfaceCreating?: (surfaceId: VerityHarnessSurfaceId, created: Promise<void>) => void;
}

const NO_USERS: ReadonlyMap<string, VerityHarnessSurfacePerson> = new Map();
const NO_PENDING: ReadonlySet<VerityHarnessSurfaceId> = new Set();
const NO_COUNTS: ReadonlyMap<VerityHarnessSurfaceId, number> = new Map();

const NO_CREATES_REFUSED: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSurfaceCreateRefusal> =
    new Map();
const CREATE_CLOSED: VerityHarnessSurfaceCreateState = { phase: "closed" };
const NO_CHATS_OPENING: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSurfaceChatOpening> = new Map();
const CHAT_OPENING: VerityHarnessSurfaceChatOpening = { phase: "opening" };
const NO_CHATS: ReadonlyMap<VerityHarnessSurfaceId, VerityHarnessSessionLocation> = new Map();

const UNSUPPORTED: VerityHarnessSurfaceCatalogSnapshot = {
    availability: "unsupported",
    surfaces: [],
    joined: [],
    users: NO_USERS,
    membershipPending: NO_PENDING,
    activeTodoCounts: NO_COUNTS,
    create: CREATE_CLOSED,
    createsRefused: NO_CREATES_REFUSED,
    chatsOpening: NO_CHATS_OPENING,
    chats: NO_CHATS,
};

/**
 * A catalog with nothing behind it, for a window whose Verity Harness has no
 * Surface stores — one still connecting, or none at all. It reads as a Verity Harness
 * Agent without Surfaces, so nothing offers them.
 */
export const verityHarnessSurfaceCatalogStoreNoop: VerityHarnessSurfaceCatalogStore = {
    get: () => UNSUPPORTED,
    subscribe: () => () => undefined,
    surfaceJoin: () => undefined,
    surfaceLeave: () => undefined,
    surfaceReorder: () => undefined,
    createOpen: () => undefined,
    createClose: () => undefined,
    surfaceCreate: () => undefined,
    referenceAdd: () => undefined,
    chatOpen: () =>
        Promise.reject(
            new UserError("This Verity Harness has no shared documents, todo lists or calendars."),
        ),
    chatOpenCancel: () => undefined,
    [Symbol.dispose]: () => undefined,
};

/** One membership act this reader asked for, held over the catalog until the daemon answers. */
type MembershipIntent =
    | { readonly kind: "join"; readonly orderKey: string; readonly joinedAt: number }
    | { readonly kind: "leave" }
    | { readonly kind: "reorder"; readonly orderKey: string };

/** A list this reader made that the daemon has not confirmed yet. */
interface PendingCreate {
    readonly surfaceId: VerityHarnessSurfaceId;
    /** One idempotency key for every attempt; the ID alone already makes it once. */
    readonly mutationId: string;
    readonly kind: VerityHarnessSurfaceCreateKind | VerityHarnessSurfaceReferenceKind;
    readonly name: string;
    /** What an artifact, bot, or task Surface points at. */
    readonly reference?: VerityHarnessSurfaceReference;
    /** Where it goes in the reader's sidebar until the daemon says. */
    readonly orderKey: string;
    readonly at: number;
    /** Settles once the daemon has it, or rejects once it refuses it. */
    readonly created: Promise<void>;
}

interface MembershipOp {
    readonly surfaceId: VerityHarnessSurfaceId;
    /** One idempotency key for every attempt of this act. */
    readonly mutationId: string;
    intent: MembershipIntent;
    sent: boolean;
}

/** Whether a failure is the daemon's refusal rather than a request that never arrived. */
function refused(error: unknown): error is VerityHarnessApiError {
    return error instanceof VerityHarnessApiError && error.status >= 400 && error.status < 500;
}

/** Why a Surface could not be made, in words for the reader. */
function createRefusal(
    kind: VerityHarnessSurfaceCreateKind | VerityHarnessSurfaceReferenceKind,
    image: boolean,
    error: VerityHarnessApiError,
): UserError {
    // A daemon from before a type turns down a well-formed request for it as
    // invalid; only a picture could make one otherwise invalid.
    if (error.status === 400 && kind !== "todo" && !image)
        return new UserError(
            referenceKindIs(kind)
                ? `This Verity Harness can’t add ${CREATE_NOUNS[kind]} to the sidebar yet.`
                : `This Verity Harness can’t make ${CREATE_NOUNS[kind]} yet.`,
            undefined,
            error,
        );
    return verityHarnessUserError(error);
}

const CREATE_NOUNS = {
    todo: "todo lists",
    document: "documents",
    calendar: "calendars",
    system_monitor: "System Monitors",
    chat: "chats",
    artifact: "artifacts",
    bot: "bots",
    task: "tasks",
} as const satisfies Record<VerityHarnessSurfaceCreateKind | VerityHarnessSurfaceReferenceKind, string>;

/** One Surface of each kind, as the reader calls it. */
const KIND_NOUNS = {
    todo: "todo list",
    document: "document",
    calendar: "calendar",
    system_monitor: "system monitor",
    chat: "chat",
    artifact: "artifact",
    bot: "bot",
    task: "task",
} as const satisfies Record<VerityHarnessSurfaceCreateKind | VerityHarnessSurfaceReferenceKind, string>;

/** Whether a Surface only keeps an artifact, bot, or task in the sidebar. */
function referenceKindIs(
    kind: VerityHarnessSurfaceCreateKind | VerityHarnessSurfaceReferenceKind,
): kind is VerityHarnessSurfaceReferenceKind {
    return kind === "artifact" || kind === "bot" || kind === "task";
}

/** Why a Surface's chat could not be opened, in words for the reader. */
function chatRefusal(
    error: VerityHarnessApiError,
    type: VerityHarnessSurfaceType | undefined,
): UserError {
    // A daemon from before Surface chats has no such route at all.
    if (error.status === 404 || error.status === 405)
        return new UserError("This Verity Harness can’t keep shared chats yet.", undefined, error);
    if (error.status === 409)
        return new UserError(
            type === undefined || type.kind === "unsupported"
                ? "This can’t have a chat."
                : `This ${KIND_NOUNS[type.kind]} can’t have a chat.`,
            undefined,
            error,
        );
    return verityHarnessUserError(error);
}

function unsupported(error: unknown): boolean {
    return error instanceof VerityHarnessApiError && (error.status === 404 || error.status === 501);
}

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const done = (): void => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
        };
        const timer = setTimeout(done, milliseconds);
        signal.addEventListener("abort", done, { once: true });
    });
}

/** A whole picture as base64, the way the daemon takes it. */
async function base64Of(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let start = 0; start < bytes.length; start += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
    return btoa(binary);
}

/** A member's place in a sidebar: its key, then the Surface's ID, in plain string order. */
function sidebarCompare(
    left: { readonly surface: VerityHarnessSurface; readonly member: VerityHarnessSurfaceMember },
    right: { readonly surface: VerityHarnessSurface; readonly member: VerityHarnessSurfaceMember },
): number {
    return (
        stringCompare(left.member.orderKey, right.member.orderKey) ||
        stringCompare(left.surface.id, right.surface.id)
    );
}

/**
 * One Verity Harness's Surface catalog and this reader's sidebar of it, kept live.
 *
 * The constructor opens nothing. The first subscriber follows the connection's
 * event stream for `surface.*` events; desktop bootstrap carries the whole
 * catalog, and any later reconciliation reads it again. A read is
 * authoritative and replaces the catalog, events are delivery hints applied on
 * top of it by their version chain, and a broken chain reads the catalog
 * again, since there is no route that reads one Surface.
 *
 * Making a list applies at once too: it is in the catalog, joined at the end
 * of the reader's sidebar, the moment it is asked for, and the daemon is told
 * in the background under the list's own ID until it hears. Its picture shows
 * once the daemon has it. A membership act on a list still being made waits
 * for it.
 *
 * Joining, leaving, and reordering are this reader's own and apply at once.
 * Each is held over the catalog as an intent until the daemon answers, and
 * they are sent one at a time, so a move anchored on a Surface just joined
 * reaches the daemon after that join. A request that never arrived is retried
 * with the same mutation ID; one the daemon refused is dropped, the catalog is
 * read again, and the refusal is stated.
 *
 * A daemon that answers the catalog with 404 or 501 has no Surfaces at all,
 * and the catalog says so through `availability` rather than through an error.
 */
export function verityHarnessSurfaceCatalogStoreCreate(
    deps: VerityHarnessSurfaceCatalogDeps,
): VerityHarnessSurfaceCatalogStore {
    const now = deps.now ?? Date.now;
    const idCreate = cuid2Create(now);
    const endpoint = deps.client.endpoint;
    const listeners = new Set<() => void>();
    /** The daemon's catalog as last read or confirmed, in ID order. */
    let authoritative: readonly VerityHarnessSurface[] = [];
    let snapshot: VerityHarnessSurfaceCatalogSnapshot = {
        availability: "checking",
        surfaces: [],
        joined: [],
        users: NO_USERS,
        membershipPending: NO_PENDING,
        activeTodoCounts: NO_COUNTS,
        create: CREATE_CLOSED,
        createsRefused: NO_CREATES_REFUSED,
        chatsOpening: NO_CHATS_OPENING,
        chats: NO_CHATS,
    };
    let ops: MembershipOp[] = [];
    /** Chats being opened, each with its own way to stop asking. */
    const chatOpenings = new Map<
        VerityHarnessSurfaceId,
        {
            readonly answer: Promise<VerityHarnessSessionLocation>;
            readonly abort: AbortController;
        }
    >();
    let creates: PendingCreate[] = [];
    let queueRunning = false;
    let following: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    /** Reads of the catalog; aborted together when following stops. */
    let reads = new AbortController();
    /** Count reads in flight, each marked when a hint arrives while it runs. */
    const countReads = new Map<VerityHarnessSurfaceId, { again: boolean }>();
    let readsInFlight = 0;
    let readLatest = 0;
    /** Events seen while a read was in flight, replayed onto its answer. */
    let journal: VerityHarnessSurfaceEvent[] = [];
    let failed = false;
    let disposed = false;
    /** Lives as long as the store: mutations finish whether or not anything is watching. */
    const life = new AbortController();

    const publish = (next: Partial<VerityHarnessSurfaceCatalogSnapshot>): void => {
        snapshot = { ...snapshot, ...next };
        for (const listener of listeners) listener();
    };

    const profileAdopt = (profile: Profile): Partial<VerityHarnessSurfaceCatalogSnapshot> => ({
        viewer: { userId: profile.userId ?? null },
        profile: verityHarnessSurfacePersonOf(
            endpoint,
            profile.name,
            profile.photo,
            "/v0/profile/photo",
        ),
    });

    const people = verityHarnessSurfacePeopleReaderCreate({
        client: deps.client,
        signal: life.signal,
        read(read) {
            if (disposed) return;
            publish({ users: new Map([...snapshot.users, ...read]) });
        },
    });

    /** Reads the names and photos of members and creators not known yet. */
    const usersRequest = (surfaces: readonly VerityHarnessSurface[], again?: string): void => {
        // A creator who left is still named.
        people.request(
            surfaces.flatMap((surface) => [
                surface.creatorUserId,
                ...surface.members.map((member) => member.userId),
            ]),
            again,
        );
    };

    /** The catalog as the reader sees it: the daemon's, with their own pending acts applied. */
    const project = (): Pick<
        VerityHarnessSurfaceCatalogSnapshot,
        "surfaces" | "joined" | "membershipPending"
    > => {
        const viewer = snapshot.viewer;
        const intents = new Map<VerityHarnessSurfaceId, MembershipIntent>();
        for (const op of ops) intents.set(op.surfaceId, op.intent);
        const made = creates.filter(
            (create) => !authoritative.some((surface) => surface.id === create.surfaceId),
        );
        const base =
            made.length === 0
                ? authoritative
                : [
                      ...authoritative,
                      ...made.map(
                          (create): VerityHarnessSurface => ({
                              id: create.surfaceId,
                              type: { kind: create.kind },
                              name: create.name,
                              image: null,
                              // Who made it is the daemon's to say, once it
                              // answers; the reader is never credited here.
                              creatorUserId: null,
                              members:
                                  viewer === undefined
                                      ? []
                                      : [
                                            {
                                                userId: viewer.userId,
                                                orderKey: create.orderKey,
                                                joinedAt: create.at,
                                            },
                                        ],
                              chatAgentId: null,
                              version: "",
                              updatedAt: create.at,
                              ...(create.reference
                                  ? { target: pendingTarget(create.reference, create.name) }
                                  : {}),
                          }),
                      ),
                  ].sort((left, right) => stringCompare(left.id, right.id));
        const surfaces =
            viewer === undefined || intents.size === 0
                ? base
                : base.map((surface) => {
                      const intent = intents.get(surface.id);
                      if (intent === undefined) return surface;
                      const others = surface.members.filter(
                          (member) => member.userId !== viewer.userId,
                      );
                      const own = surface.members.find((member) => member.userId === viewer.userId);
                      if (intent.kind === "leave")
                          return own === undefined ? surface : { ...surface, members: others };
                      const member: VerityHarnessSurfaceMember = {
                          userId: viewer.userId,
                          orderKey: intent.orderKey,
                          joinedAt:
                              own?.joinedAt ?? (intent.kind === "join" ? intent.joinedAt : now()),
                      };
                      return {
                          ...surface,
                          members: [...others, member].sort((left, right) =>
                              stringCompare(left.userId ?? "", right.userId ?? ""),
                          ),
                      };
                  });
        const joined =
            viewer === undefined
                ? []
                : surfaces
                      .flatMap((surface) => {
                          const member = surface.members.find(
                              (entry) => entry.userId === viewer.userId,
                          );
                          return member === undefined ? [] : [{ surface, member }];
                      })
                      .sort(sidebarCompare)
                      .map((entry) => entry.surface);
        const pending = new Set<VerityHarnessSurfaceId>();
        for (const op of ops) if (op.intent.kind !== "reorder") pending.add(op.surfaceId);
        return {
            surfaces,
            joined,
            membershipPending: pending.size === 0 ? NO_PENDING : pending,
        };
    };

    /** The joined todo lists that are counted: every one the daemon already has. */
    const countable = (joined: readonly VerityHarnessSurface[]): Set<VerityHarnessSurfaceId> =>
        new Set(
            joined
                .filter(
                    (surface) =>
                        surface.type.kind === "todo" &&
                        !creates.some((create) => create.surfaceId === surface.id),
                )
                .map((surface) => surface.id),
        );

    /**
     * Reads how many todos are open in one list. A hint arriving while a read
     * runs asks for one more read after it, so the count settles on the
     * daemon's latest answer however many changes arrive at once.
     */
    const countRead = (surfaceId: VerityHarnessSurfaceId): void => {
        if (following === undefined || disposed) return;
        const running = countReads.get(surfaceId);
        if (running !== undefined) {
            running.again = true;
            return;
        }
        const entry = { again: false };
        countReads.set(surfaceId, entry);
        void deps.client
            .listTodos(surfaceId, { scope: "active", signal: reads.signal })
            .then(
                (response) => {
                    if (countReads.get(surfaceId) !== entry) return;
                    if (!countable(snapshot.joined).has(surfaceId)) return;
                    const count = response.todos.filter(
                        (todo) =>
                            todo.status === "active" &&
                            verityHarnessTodoHeading(todo.text) === undefined,
                    ).length;
                    if (snapshot.activeTodoCounts.get(surfaceId) === count) return;
                    publish({
                        activeTodoCounts: new Map(snapshot.activeTodoCounts).set(surfaceId, count),
                    });
                },
                () => {
                    // An uncounted list shows no count; the next hint or
                    // reconciliation reads it again.
                },
            )
            .finally(() => {
                if (countReads.get(surfaceId) !== entry) return;
                countReads.delete(surfaceId);
                if (entry.again) countRead(surfaceId);
            });
    };

    /** Reads every joined todo list's count again, as a reconciliation does. */
    const countsRefresh = (): void => {
        for (const surfaceId of countable(snapshot.joined)) countRead(surfaceId);
    };

    /** A todo event is a hint that its list's count may have moved. */
    const todoHint = (raw: Parameters<typeof verityHarnessTodoEventProject>[0]): boolean => {
        const event = verityHarnessTodoEventProject(raw);
        if (event === undefined) return false;
        const surfaceId = event.type === "created" ? event.todo.surfaceId : event.surfaceId;
        // A move leaves the count where it was; a rename can turn a todo into
        // a heading or back.
        const counts =
            event.type === "created" ||
            event.changes.status !== undefined ||
            event.changes.deletedAt !== undefined ||
            event.changes.text !== undefined;
        if (counts && countable(snapshot.joined).has(surfaceId)) countRead(surfaceId);
        return true;
    };

    const republish = (next: Partial<VerityHarnessSurfaceCatalogSnapshot> = {}): void => {
        snapshot = { ...snapshot, ...next };
        const projected = project();
        // Counts follow the reader's sidebar: a list left drops its count, and
        // one joined or just made is counted.
        const counted = countable(projected.joined);
        let counts = snapshot.activeTodoCounts;
        if ([...counts.keys()].some((surfaceId) => !counted.has(surfaceId)))
            counts = new Map([...counts].filter(([surfaceId]) => counted.has(surfaceId)));
        publish({ ...projected, activeTodoCounts: counts });
        for (const surfaceId of counted) if (!counts.has(surfaceId)) countRead(surfaceId);
    };

    /** Replaces one Surface with a later version of it, or adds it. */
    const surfaceAdopt = (surface: VerityHarnessSurface): boolean => {
        const index = authoritative.findIndex((entry) => entry.id === surface.id);
        if (index === -1) {
            authoritative = [...authoritative, surface].sort((left, right) =>
                stringCompare(left.id, right.id),
            );
            return true;
        }
        const current = authoritative[index]!;
        const next = [...authoritative];
        if (!verityHarnessVersionNewer(surface.version, current.version)) {
            // What a reference points at is resolved apart from the Surface's
            // version, so a fresh resolution stands on the same version.
            if (surface.target === undefined || targetSame(surface.target, current.target))
                return false;
            next[index] = { ...current, target: surface.target };
            authoritative = next;
            return true;
        }
        // An event carries no resolution; the one held stays until a read.
        next[index] =
            surface.target === undefined && current.target !== undefined
                ? { ...surface, target: current.target }
                : surface;
        authoritative = next;
        return true;
    };

    /** Whether a Surface points at something this reader has not had resolved yet. */
    const unresolved = (surface: VerityHarnessSurface): boolean =>
        (surface.type.kind === "artifact" ||
            surface.type.kind === "bot" ||
            surface.type.kind === "task") &&
        surface.target === undefined;

    let targetsTimer: ReturnType<typeof setTimeout> | undefined;
    /**
     * Reads the catalog again soon, so references resolve anew. Changes to
     * tasks and bots arrive in bursts, so the reads they ask for are joined.
     */
    const targetsResolve = (): void => {
        if (targetsTimer !== undefined || disposed) return;
        targetsTimer = setTimeout(() => {
            targetsTimer = undefined;
            reload();
        }, 300);
    };

    /**
     * Whether a change to one artifact, bot, or task can change what a
     * reference here resolves to: one points at it, or one this reader cannot
     * see yet may be it.
     */
    const targetAffected = (kind: VerityHarnessSurfaceReferenceKind, id: string): boolean =>
        authoritative.some(
            (surface) =>
                surface.type.kind === kind &&
                (surface.target === undefined ||
                    surface.target.state === "unavailable" ||
                    surface.target.id === id),
        );

    /** Applies one event; answers whether the catalog must be read again. */
    const eventApply = (event: VerityHarnessSurfaceEvent): { changed: boolean; gap: boolean } => {
        if (event.type === "created") {
            const changed = surfaceAdopt(event.surface);
            if (changed) usersRequest([event.surface]);
            // The event leaves out what a reference points at, which only a
            // read resolves for this reader.
            return { changed, gap: changed && unresolved(event.surface) };
        }
        const index = authoritative.findIndex((entry) => entry.id === event.surfaceId);
        if (index === -1) return { changed: false, gap: true };
        const current = authoritative[index]!;
        if (!verityHarnessVersionNewer(event.version, current.version))
            return { changed: false, gap: false };
        if (current.version !== event.previousVersion) return { changed: false, gap: true };
        const next = [...authoritative];
        const surface = {
            ...current,
            members: event.members,
            ...(event.chatAgentId === undefined ? {} : { chatAgentId: event.chatAgentId }),
            updatedAt: event.updatedAt,
            version: event.version,
        };
        next[index] = surface;
        authoritative = next;
        usersRequest([surface]);
        return { changed: true, gap: false };
    };

    /** The catalog and the reader read again together, replacing what is held. */
    const reload = (): void => {
        if (following === undefined) return;
        readsInFlight += 1;
        readLatest += 1;
        const token = readLatest;
        const signal = reads.signal;
        const mark = journal.length;
        let ended = false;
        const end = (): void => {
            if (ended || signal.aborted) return;
            ended = true;
            readsInFlight -= 1;
            if (readsInFlight === 0) journal = [];
        };
        void verityHarnessSyncRead(
            signal,
            async () => {
                try {
                    const [catalog, profile] = await Promise.all([
                        deps.client.listSurfaces({ signal }),
                        deps.client.getProfile({ signal }),
                    ]);
                    return { catalog, profile: profile.profile };
                } catch (error) {
                    if (unsupported(error)) return undefined;
                    throw error;
                }
            },
            (error) => {
                if (signal.aborted) return;
                failed = true;
                publish({ error: verityHarnessUserError(error) });
            },
        )
            .then((response) => {
                if (signal.aborted || token !== readLatest) return;
                failed = false;
                if (response === undefined) {
                    authoritative = [];
                    const { error: _error, ...rest } = snapshot;
                    snapshot = rest;
                    republish({ availability: "unsupported" });
                    return;
                }
                catalogAdopt(
                    response.catalog.surfaces.map((surface) =>
                        verityHarnessSurfaceProject(endpoint, surface),
                    ),
                    profileAdopt(response.profile),
                    mark,
                );
            })
            .catch(() => undefined)
            .finally(end);
    };

    /** Replaces the catalog with an authoritative one, replaying what arrived meanwhile. */
    const catalogAdopt = (
        surfaces: readonly VerityHarnessSurface[],
        reader: Partial<VerityHarnessSurfaceCatalogSnapshot>,
        mark: number,
    ): void => {
        authoritative = [...surfaces].sort((left, right) => stringCompare(left.id, right.id));
        let gap = false;
        for (const event of journal.slice(mark)) gap = eventApply(event).gap || gap;
        const { error: _error, ...rest } = snapshot;
        snapshot = rest;
        usersRequest(authoritative);
        republish({ ...reader, availability: "available" });
        countsRefresh();
        if (gap) reload();
    };

    const start = (): void => {
        if (disposed || following || listeners.size === 0) return;
        const active = new AbortController();
        following = active;
        void (async () => {
            for await (const input of deps.sync.follow({
                signal: active.signal,
                events: [
                    ...VERITY_HARNESS_SURFACE_EVENT_TYPES,
                    ...VERITY_HARNESS_TODO_EVENT_TYPES,
                    ...TARGET_EVENT_TYPES,
                    "profile.updated",
                ],
            })) {
                if (input.kind === "error") {
                    failed = true;
                    continue;
                }
                if (input.kind === "bootstrap") {
                    const surfaces = input.bootstrap.surfaces;
                    // A daemon from before Surfaces leaves the field out, and
                    // its catalog route answers 404, which the read reports.
                    if (surfaces === undefined) reload();
                    else
                        catalogAdopt(
                            surfaces.map((surface) => verityHarnessSurfaceProject(endpoint, surface)),
                            profileAdopt(input.bootstrap.profile),
                            journal.length,
                        );
                    continue;
                }
                if (
                    input.kind === "reconcile" ||
                    (input.kind === "update" && input.update.kind === "connected" && failed)
                ) {
                    reload();
                    continue;
                }
                if (input.kind !== "update" || input.update.kind !== "event") continue;
                const raw = input.update.event;
                if (raw.type === "profile.updated") {
                    if (raw.payload.profile !== undefined)
                        republish(profileAdopt(raw.payload.profile));
                    else if (raw.payload.userId !== undefined) usersRequest([], raw.payload.userId);
                    continue;
                }
                if (todoHint(raw)) continue;
                if (raw.type === "artifact.updated" || raw.type === "artifact.deleted") {
                    if (targetAffected("artifact", raw.payload.artifactId)) targetsResolve();
                    continue;
                }
                if (raw.type === "bot.updated") {
                    if (targetAffected("bot", raw.payload.botId)) targetsResolve();
                    continue;
                }
                if (raw.type === "task.updated") {
                    if (targetAffected("task", raw.payload.taskId)) targetsResolve();
                    continue;
                }
                const event = verityHarnessSurfaceEventProject(endpoint, raw);
                if (event === undefined) continue;
                if (readsInFlight > 0) journal.push(event);
                if (snapshot.availability !== "available") continue;
                const applied = eventApply(event);
                if (applied.changed) republish();
                if (applied.gap) reload();
            }
        })()
            .catch(() => {
                failed = true;
            })
            .finally(() => {
                if (following === active) following = undefined;
                if (!active.signal.aborted && !disposed && listeners.size > 0)
                    retry = setTimeout(start, 1_000);
            });
    };

    const stop = (): void => {
        following?.abort();
        following = undefined;
        reads.abort();
        reads = new AbortController();
        readsInFlight = 0;
        journal = [];
        countReads.clear();
        if (retry) clearTimeout(retry);
        retry = undefined;
        if (targetsTimer) clearTimeout(targetsTimer);
        targetsTimer = undefined;
    };

    /** Sends the queued acts one at a time, in the order they were asked for. */
    const queueRun = async (): Promise<void> => {
        if (queueRunning) return;
        queueRunning = true;
        try {
            let delay = 1_000;
            while (!disposed && ops.length > 0) {
                const op = ops[0]!;
                // An act on a list still being made goes once the list exists;
                // one that was refused makes the act a refusal of its own.
                const making = creates.find((create) => create.surfaceId === op.surfaceId);
                if (making !== undefined) {
                    await making.created.catch(() => undefined);
                    continue;
                }
                op.sent = true;
                const intent = op.intent;
                let afterId: VerityHarnessSurfaceId | null = null;
                if (intent.kind === "reorder") {
                    const joined = project().joined;
                    const index = joined.findIndex((surface) => surface.id === op.surfaceId);
                    if (index === -1) {
                        ops = ops.filter((entry) => entry !== op);
                        republish();
                        continue;
                    }
                    afterId = joined[index - 1]?.id ?? null;
                }
                try {
                    const options = { mutationId: op.mutationId, signal: life.signal };
                    const response =
                        intent.kind === "join"
                            ? await deps.client.joinSurface(op.surfaceId, options)
                            : intent.kind === "leave"
                              ? await deps.client.leaveSurface(op.surfaceId, options)
                              : await deps.client.reorderSurface(
                                    op.surfaceId,
                                    { afterId, mutationId: op.mutationId },
                                    { signal: life.signal },
                                );
                    if (disposed) return;
                    delay = 1_000;
                    surfaceAdopt(verityHarnessSurfaceProject(endpoint, response.surface));
                    ops = ops.filter((entry) => entry !== op);
                    republish();
                } catch (error) {
                    if (disposed || life.signal.aborted) return;
                    if (refused(error)) {
                        ops = ops.filter((entry) => entry !== op);
                        republish({
                            failure: {
                                surfaceId: op.surfaceId,
                                action: intent.kind,
                                error: verityHarnessUserError(error),
                            },
                        });
                        reload();
                        continue;
                    }
                    // Never arrived, or the daemon failed: the same act, under
                    // the same mutation ID, once it can be heard again.
                    op.sent = false;
                    await waitFor(delay, life.signal);
                    delay = Math.min(delay * 2, 10_000);
                }
            }
        } finally {
            queueRunning = false;
        }
    };

    /** Queues one act, replacing an earlier one on the same Surface that has not gone yet. */
    const enqueue = (surfaceId: VerityHarnessSurfaceId, intent: MembershipIntent): void => {
        const { failure: _failure, ...rest } = snapshot;
        snapshot = rest;
        const waiting = ops.find((op) => op.surfaceId === surfaceId && !op.sent);
        if (waiting) waiting.intent = intent;
        else ops = [...ops, { surfaceId, mutationId: idCreate(), intent, sent: false }];
        republish();
        void queueRun();
    };

    /** The key after the last Surface in the reader's sidebar, as the daemon appends one. */
    const keyAppended = (): string => {
        const viewer = snapshot.viewer;
        const last = snapshot.joined.at(-1);
        const key = last?.members.find((member) => member.userId === viewer?.userId)?.orderKey;
        return orderKeyDecimalBetween(key ?? null, null);
    };

    const memberOf = (
        surface: VerityHarnessSurface | undefined,
    ): VerityHarnessSurfaceMember | undefined =>
        snapshot.viewer === undefined
            ? undefined
            : surface?.members.find((member) => member.userId === snapshot.viewer?.userId);

    const store: VerityHarnessSurfaceCatalogStore = {
        get: () => snapshot,
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            start();
            let released = false;
            return () => {
                if (released) return;
                released = true;
                listeners.delete(listener);
                if (listeners.size === 0) stop();
            };
        },
        surfaceJoin(surfaceId) {
            if (disposed || snapshot.viewer === undefined) return;
            const surface = snapshot.surfaces.find((entry) => entry.id === surfaceId);
            if (surface === undefined || memberOf(surface) !== undefined) return;
            enqueue(surfaceId, { kind: "join", orderKey: keyAppended(), joinedAt: now() });
        },
        surfaceLeave(surfaceId) {
            if (disposed) return;
            const surface = snapshot.surfaces.find((entry) => entry.id === surfaceId);
            if (memberOf(surface) === undefined) return;
            enqueue(surfaceId, { kind: "leave" });
        },
        surfaceReorder(surfaceId, afterId) {
            if (disposed || afterId === surfaceId) return;
            const joined = snapshot.joined;
            const viewer = snapshot.viewer;
            if (!joined.some((surface) => surface.id === surfaceId)) return;
            const remaining = joined.filter((surface) => surface.id !== surfaceId);
            const index = afterId === null ? 0 : remaining.findIndex((s) => s.id === afterId) + 1;
            if (index === 0 && afterId !== null) return;
            const keyOf = (surface: VerityHarnessSurface | undefined): string | null =>
                surface?.members.find((member) => member.userId === viewer?.userId)?.orderKey ??
                null;
            const before = keyOf(remaining[index - 1]);
            const after = keyOf(remaining[index]);
            if (joined.findIndex((surface) => surface.id === surfaceId) === index) return;
            enqueue(surfaceId, {
                kind: "reorder",
                orderKey: orderKeyDecimalBetween(before, after),
            });
        },
        createOpen(kind) {
            if (disposed || snapshot.create.phase === "open") return;
            publish({ create: { phase: "open", kind } });
        },
        createClose() {
            if (disposed || snapshot.create.phase === "closed") return;
            publish({ create: CREATE_CLOSED });
        },
        surfaceCreate(input) {
            const name = input.name.replace(NAME_FORBIDDEN, " ").trim().slice(0, NAME_LIMIT);
            if (disposed || name.length === 0) return undefined;
            const surfaceId = idCreate() as VerityHarnessSurfaceId;
            const mutationId = idCreate();
            let settle!: { resolve: () => void; reject: (error: unknown) => void };
            const created = new Promise<void>((resolve, reject) => {
                settle = { resolve, reject };
            });
            // Nobody may be waiting; a refusal is still an answer, not a crash.
            created.catch(() => undefined);
            creates = [
                ...creates,
                {
                    surfaceId,
                    mutationId,
                    kind: input.kind === "reference" ? input.reference.kind : input.kind,
                    name,
                    ...(input.kind === "reference" ? { reference: input.reference } : {}),
                    orderKey: keyAppended(),
                    at: now(),
                    created,
                },
            ];
            deps.surfaceCreating?.(surfaceId, created);
            republish({ create: CREATE_CLOSED });
            void (async () => {
                let image: { data: string } | undefined;
                // A picture that cannot be read leaves the list without one.
                if (input.kind !== "reference" && input.image)
                    image = await base64Of(input.image).then(
                        (data) => ({ data }),
                        () => undefined,
                    );
                const request = ((): CreateSurfaceRequest => {
                    const base = { id: surfaceId, name, mutationId };
                    switch (input.kind) {
                        case "reference": {
                            const target = input.reference;
                            if (target.kind === "artifact")
                                return { ...base, type: "artifact", artifactId: target.id };
                            if (target.kind === "bot")
                                return { ...base, type: "bot", botId: target.id };
                            return { ...base, type: "task", taskId: target.id };
                        }
                        default:
                            return {
                                ...base,
                                type: input.kind,
                                ...(image === undefined ? {} : { image }),
                            };
                    }
                })();
                let delay = 1_000;
                for (;;) {
                    if (disposed || life.signal.aborted) return;
                    try {
                        const response = await deps.client.createSurface(request, {
                            signal: life.signal,
                        });
                        if (disposed) return;
                        surfaceAdopt(verityHarnessSurfaceProject(endpoint, response.surface));
                        creates = creates.filter((create) => create.surfaceId !== surfaceId);
                        republish();
                        settle.resolve();
                        return;
                    } catch (error) {
                        if (disposed || life.signal.aborted) return;
                        if (refused(error)) {
                            creates = creates.filter((create) => create.surfaceId !== surfaceId);
                            const kind =
                                input.kind === "reference" ? input.reference.kind : input.kind;
                            republish({
                                createsRefused: new Map([
                                    ...snapshot.createsRefused,
                                    [
                                        surfaceId,
                                        {
                                            type: { kind },
                                            name,
                                            error: createRefusal(kind, image !== undefined, error),
                                        },
                                    ],
                                ]),
                            });
                            settle.reject(error);
                            return;
                        }
                        // The ID names the list, so asking again can only ever
                        // make it once: a repeat answers with the list made.
                        await waitFor(delay, life.signal);
                        delay = Math.min(delay * 2, 10_000);
                    }
                }
            })();
            return surfaceId;
        },
        chatOpen(surfaceId) {
            // Where a chat is held never moves.
            const found = snapshot.chats.get(surfaceId);
            if (found !== undefined) return Promise.resolve(found);
            const running = chatOpenings.get(surfaceId);
            if (running !== undefined) return running.answer;
            if (disposed) return Promise.reject(new UserError("This connection has closed."));
            const abort = new AbortController();
            const stopped = (): boolean => disposed || abort.signal.aborted;
            const cancelled = (): UserError => new UserError("The chat was not opened.");
            // One idempotency key for every attempt; the Surface already makes it once.
            const mutationId = idCreate();
            const making = creates.find((create) => create.surfaceId === surfaceId);
            const answer = (async (): Promise<VerityHarnessSessionLocation> => {
                // A Surface still being made has no chat to ask for until it exists.
                if (making !== undefined)
                    await making.created.catch(() => {
                        throw new UserError(
                            referenceKindIs(making.kind)
                                ? "This was not added to the sidebar."
                                : `This ${KIND_NOUNS[making.kind]} was not made.`,
                        );
                    });
                let delay = 1_000;
                for (;;) {
                    if (stopped()) throw cancelled();
                    try {
                        const response = await deps.client.ensureSurfaceChat(surfaceId, {
                            mutationId,
                            signal: abort.signal,
                        });
                        const location: VerityHarnessSessionLocation = {
                            sessionId: response.agent.id as VerityHarnessSessionId,
                            groupId: response.agent.workspaceId as VerityHarnessGroupId,
                        };
                        deps.chatFound?.(location);
                        if (!disposed) {
                            surfaceAdopt(verityHarnessSurfaceProject(endpoint, response.surface));
                            republish({
                                chats: new Map([...snapshot.chats, [surfaceId, location]]),
                            });
                        }
                        // Found, but no longer asked for: nothing opens it.
                        if (stopped()) throw cancelled();
                        return location;
                    } catch (error) {
                        if (stopped()) throw cancelled();
                        if (refused(error))
                            throw chatRefusal(
                                error,
                                snapshot.surfaces.find((surface) => surface.id === surfaceId)?.type,
                            );
                        // A request that never arrived, or a daemon still
                        // preparing the chat's folder, is asked again.
                        await waitFor(delay, abort.signal);
                        delay = Math.min(delay * 2, 10_000);
                    }
                }
            })();
            chatOpenings.set(surfaceId, { answer, abort });
            const settle = (next: VerityHarnessSurfaceChatOpening | undefined): void => {
                // A later open, or a cancel, owns the entry now.
                if (chatOpenings.get(surfaceId)?.answer !== answer) return;
                chatOpenings.delete(surfaceId);
                if (disposed) return;
                const chats = new Map(snapshot.chatsOpening);
                if (next === undefined) chats.delete(surfaceId);
                else chats.set(surfaceId, next);
                publish({ chatsOpening: chats });
            };
            answer.then(
                () => settle(undefined),
                (error: unknown) => settle({ phase: "failed", error: verityHarnessUserError(error) }),
            );
            publish({
                chatsOpening: new Map([...snapshot.chatsOpening, [surfaceId, CHAT_OPENING]]),
            });
            return answer;
        },
        chatOpenCancel(surfaceId) {
            const running = chatOpenings.get(surfaceId);
            if (running !== undefined) {
                chatOpenings.delete(surfaceId);
                running.abort.abort();
            }
            if (disposed || !snapshot.chatsOpening.has(surfaceId)) return;
            const chats = new Map(snapshot.chatsOpening);
            chats.delete(surfaceId);
            publish({ chatsOpening: chats });
        },
        referenceAdd(reference, name) {
            if (disposed || snapshot.viewer === undefined) return;
            const existing = verityHarnessSurfaceReferenceFind(snapshot.surfaces, reference);
            if (existing === undefined) {
                store.surfaceCreate({ kind: "reference", name, reference });
                return;
            }
            if (!snapshot.joined.some((surface) => surface.id === existing.id))
                store.surfaceJoin(existing.id);
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            stop();
            life.abort();
            listeners.clear();
            ops = [];
            creates = [];
            for (const running of chatOpenings.values()) running.abort.abort();
            chatOpenings.clear();
        },
    };
    return store;
}
