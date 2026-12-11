import type {
    CalendarEvent,
    CalendarOccurrence,
    CalendarRecurrence,
    CalendarRecurrenceInput,
    CalendarTiming,
    CalendarTimingInput,
    VerityHarnessEvent,
    Surface,
    SurfaceDocument,
    SurfaceMember,
    SurfaceMessage,
    SurfaceTarget,
    Todo,
} from "@verity-harness/client";
import type { VerityHarnessArtifactId } from "../artifacts/artifactTypes.js";
import type {
    VerityHarnessBotId,
    VerityHarnessSessionId,
    VerityHarnessTaskId,
} from "../verityHarness/verityHarnessTypes.js";
import { stringCompare } from "../utils/orderKeyDecimal.js";
import type {
    VerityHarnessCalendarEvent,
    VerityHarnessCalendarEventId,
    VerityHarnessCalendarOccurrence,
    VerityHarnessCalendarRecurrence,
    VerityHarnessCalendarTiming,
    VerityHarnessSurface,
    VerityHarnessSurfaceDocument,
    VerityHarnessSurfaceId,
    VerityHarnessSurfaceMember,
    VerityHarnessSurfaceMessage,
    VerityHarnessSurfaceMessageId,
    VerityHarnessSurfaceTarget,
    VerityHarnessSurfaceType,
    VerityHarnessSurfaceTodo,
    VerityHarnessSurfaceTodoId,
} from "./surfaceTypes.js";

/** The `surface.*` events a catalog follows. */
export const VERITY_HARNESS_SURFACE_EVENT_TYPES = [
    "surface.created",
    "surface.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

/** The `todo.*` events an open todo list follows. */
export const VERITY_HARNESS_TODO_EVENT_TYPES = [
    "todo.created",
    "todo.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

/** The event an open document follows. */
export const VERITY_HARNESS_SURFACE_DOCUMENT_EVENT_TYPES = [
    "surface.document.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

/** The events an open chat Surface follows for the messages people post in it. */
export const VERITY_HARNESS_SURFACE_MESSAGE_EVENT_TYPES = [
    "surface_message.created",
    "surface_message.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

/**
 * The events an open calendar follows. They carry whole series, never
 * occurrences, so each one only says the range on screen is read again.
 */
export const VERITY_HARNESS_CALENDAR_EVENT_TYPES = [
    "calendar_event.created",
    "calendar_event.updated",
] as const satisfies readonly VerityHarnessEvent["type"][];

/** The calendar a `calendar_event.*` event is about, or `undefined` for any other event. */
export function verityHarnessCalendarEventSurfaceOf(
    event: VerityHarnessEvent,
): VerityHarnessSurfaceId | undefined {
    switch (event.type) {
        case "calendar_event.created":
            return event.payload.event.surfaceId as VerityHarnessSurfaceId;
        case "calendar_event.updated":
            return event.payload.surfaceId as VerityHarnessSurfaceId;
        default:
            return undefined;
    }
}

export function verityHarnessCalendarTimingProject(timing: CalendarTiming): VerityHarnessCalendarTiming {
    return timing.kind === "timed"
        ? { kind: "timed", start: timing.start, end: timing.end, timeZone: timing.timeZone }
        : { kind: "allDay", startDate: timing.startDate, endDate: timing.endDate };
}

export function verityHarnessCalendarTimingWire(
    timing: VerityHarnessCalendarTiming,
): CalendarTimingInput {
    return timing.kind === "timed"
        ? { kind: "timed", start: timing.start, end: timing.end, timeZone: timing.timeZone }
        : { kind: "allDay", startDate: timing.startDate, endDate: timing.endDate };
}

export function verityHarnessCalendarRecurrenceProject(
    recurrence: CalendarRecurrence,
): VerityHarnessCalendarRecurrence {
    return {
        frequency: recurrence.frequency,
        interval: recurrence.interval,
        weekdays: recurrence.frequency === "weekly" ? recurrence.weekdays : null,
        end:
            recurrence.until !== null
                ? { kind: "until", date: recurrence.until }
                : recurrence.count !== null
                  ? { kind: "count", count: recurrence.count }
                  : { kind: "never" },
    };
}

export function verityHarnessCalendarRecurrenceWire(
    recurrence: VerityHarnessCalendarRecurrence,
): CalendarRecurrenceInput {
    const end = recurrence.end;
    const bounds = {
        interval: recurrence.interval,
        until: end.kind === "until" ? end.date : null,
        count: end.kind === "count" ? end.count : null,
    };
    return recurrence.frequency === "weekly"
        ? {
              frequency: "weekly",
              ...bounds,
              weekdays: recurrence.weekdays === null ? null : [...recurrence.weekdays],
          }
        : { frequency: recurrence.frequency, ...bounds };
}

export function verityHarnessCalendarEventProject(event: CalendarEvent): VerityHarnessCalendarEvent {
    return {
        id: event.id as VerityHarnessCalendarEventId,
        surfaceId: event.surfaceId as VerityHarnessSurfaceId,
        authorUserId: event.authorUserId,
        title: event.title,
        notes: event.notes,
        location: event.location,
        timing: verityHarnessCalendarTimingProject(event.timing),
        recurrence:
            event.recurrence === null
                ? null
                : verityHarnessCalendarRecurrenceProject(event.recurrence),
        status: event.status,
        deletedAt: event.deletedAt,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
        version: event.version,
    };
}

export function verityHarnessCalendarOccurrenceProject(
    occurrence: CalendarOccurrence,
): VerityHarnessCalendarOccurrence {
    return {
        eventId: occurrence.eventId as VerityHarnessCalendarEventId,
        index: occurrence.index,
        timing: verityHarnessCalendarTimingProject(occurrence.timing),
    };
}

/** The daemon's type name, as the kind this build shows, or as unsupported. */
export function verityHarnessSurfaceTypeProject(type: string): VerityHarnessSurfaceType {
    switch (type) {
        case "todo":
        case "document":
        case "calendar":
        case "system_monitor":
        case "chat":
        case "artifact":
        case "bot":
        case "task":
            return { kind: type };
        default:
            return { kind: "unsupported", type };
    }
}

function targetProject(target: SurfaceTarget): VerityHarnessSurfaceTarget {
    if (target.state === "unavailable") return { state: "unavailable", kind: target.type };
    switch (target.type) {
        case "artifact":
            return {
                state: "available",
                kind: "artifact",
                id: target.artifactId as VerityHarnessArtifactId,
                name: target.name,
                hasImage: target.hasImage,
                version: target.version,
            };
        case "bot":
            return {
                state: "available",
                kind: "bot",
                id: target.botId as VerityHarnessBotId,
                name: target.name,
                hasImage: target.hasImage,
                version: target.version,
            };
        case "task":
            return {
                state: "available",
                kind: "task",
                id: target.taskId as VerityHarnessTaskId,
                name: target.name,
                version: target.version,
            };
    }
}

function memberProject(member: SurfaceMember): VerityHarnessSurfaceMember {
    return { userId: member.userId, orderKey: member.orderKey, joinedAt: member.joinedAt };
}

export function verityHarnessSurfaceProject(endpoint: string, surface: Surface): VerityHarnessSurface {
    const base = endpoint.replace(/\/$/u, "");
    return {
        id: surface.id as VerityHarnessSurfaceId,
        type: verityHarnessSurfaceTypeProject(surface.type),
        name: surface.name,
        image:
            surface.image === null
                ? null
                : {
                      url: `${base}/v0/surfaces/${encodeURIComponent(surface.id)}/image`,
                      thumbhash: surface.image.thumbhash,
                  },
        members: surface.members.map(memberProject),
        // A daemon from before creators leaves the field out; that credits nobody.
        creatorUserId: surface.creatorUserId ?? null,
        ...(surface.target === undefined ? {} : { target: targetProject(surface.target) }),
        // A daemon from before Surface chats leaves the field out; that is no chat.
        chatAgentId: (surface.chatAgentId ?? null) as VerityHarnessSessionId | null,
        version: surface.version,
        updatedAt: surface.updatedAt,
    };
}

export function verityHarnessTodoProject(todo: Todo): VerityHarnessSurfaceTodo {
    const fields = {
        id: todo.id as VerityHarnessSurfaceTodoId,
        surfaceId: todo.surfaceId as VerityHarnessSurfaceId,
        text: todo.text,
        // A daemon from before authors leaves the field out; that credits nobody.
        authorUserId: todo.authorUserId ?? null,
        createdAt: todo.createdAt,
        updatedAt: todo.updatedAt,
        version: todo.version,
    };
    switch (todo.status) {
        case "active":
            return {
                ...fields,
                status: "active",
                orderKey: todo.orderKey,
                completedAt: null,
                deletedAt: null,
            };
        case "completed":
            return {
                ...fields,
                status: "completed",
                orderKey: null,
                completedAt: todo.completedAt,
                deletedAt: null,
            };
        case "deleted":
            return {
                ...fields,
                status: "deleted",
                orderKey: null,
                completedAt: todo.completedAt,
                deletedAt: todo.deletedAt,
            };
    }
}

export function verityHarnessSurfaceDocumentProject(
    document: SurfaceDocument,
): VerityHarnessSurfaceDocument {
    return {
        surfaceId: document.surfaceId as VerityHarnessSurfaceId,
        text: document.text,
        authorUserId: document.authorUserId,
        lastEditorUserId: document.lastEditorUserId,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
        version: document.version,
    };
}

export function verityHarnessSurfaceMessageProject(message: SurfaceMessage): VerityHarnessSurfaceMessage {
    return {
        id: message.id as VerityHarnessSurfaceMessageId,
        surfaceId: message.surfaceId as VerityHarnessSurfaceId,
        seq: message.seq,
        authorUserId: message.authorUserId,
        text: message.text,
        status: message.status,
        createdAt: message.createdAt,
        updatedAt: message.updatedAt,
        editedAt: message.editedAt,
        deletedAt: message.deletedAt,
        version: message.version,
    };
}

/** The fields a message update carries; absent fields are unchanged. */
export interface VerityHarnessSurfaceMessageChanges {
    readonly text?: string;
    readonly editedAt?: number | null;
    readonly status?: VerityHarnessSurfaceMessage["status"];
    readonly deletedAt?: number | null;
    readonly updatedAt: number;
}

/** One message change from the event stream, projected out of its wire envelope. */
export type VerityHarnessSurfaceMessageEvent =
    | { readonly type: "created"; readonly message: VerityHarnessSurfaceMessage }
    | {
          readonly type: "updated";
          readonly surfaceId: VerityHarnessSurfaceId;
          readonly messageId: VerityHarnessSurfaceMessageId;
          readonly previousVersion: string;
          readonly version: string;
          readonly changes: VerityHarnessSurfaceMessageChanges;
      };

export function verityHarnessSurfaceMessageEventProject(
    event: VerityHarnessEvent,
): VerityHarnessSurfaceMessageEvent | undefined {
    switch (event.type) {
        case "surface_message.created":
            return {
                type: "created",
                message: verityHarnessSurfaceMessageProject(event.payload.message),
            };
        case "surface_message.updated": {
            const { changes } = event.payload;
            return {
                type: "updated",
                surfaceId: event.payload.surfaceId as VerityHarnessSurfaceId,
                messageId: event.payload.messageId as VerityHarnessSurfaceMessageId,
                previousVersion: event.payload.previousVersion,
                version: event.payload.version,
                changes: {
                    updatedAt: changes.updatedAt,
                    ...(changes.text === undefined ? {} : { text: changes.text }),
                    ...(changes.editedAt === undefined ? {} : { editedAt: changes.editedAt }),
                    ...(changes.status === undefined ? {} : { status: changes.status }),
                    ...(changes.deletedAt === undefined ? {} : { deletedAt: changes.deletedAt }),
                },
            };
        }
        default:
            return undefined;
    }
}

/**
 * A message with an update's changes applied, or `undefined` when the result
 * is not a message the daemon could hold, which means it should be read again.
 */
export function verityHarnessSurfaceMessageChangesApply(
    message: VerityHarnessSurfaceMessage,
    changes: VerityHarnessSurfaceMessageChanges,
    version: string,
): VerityHarnessSurfaceMessage | undefined {
    const status = changes.status ?? message.status;
    const deletedAt = changes.deletedAt === undefined ? message.deletedAt : changes.deletedAt;
    if ((status === "deleted") !== (deletedAt !== null)) return undefined;
    return {
        ...message,
        text: changes.text ?? message.text,
        status,
        editedAt: changes.editedAt === undefined ? message.editedAt : changes.editedAt,
        deletedAt,
        updatedAt: changes.updatedAt,
        version,
    };
}

/** One document change from the event stream: the whole new text, and the version it followed. */
export interface VerityHarnessSurfaceDocumentEvent {
    readonly surfaceId: VerityHarnessSurfaceId;
    readonly previousVersion: string;
    readonly version: string;
    readonly text: string;
    readonly lastEditorUserId: string | null;
    readonly updatedAt: number;
    /** The mutation ID of the save that made this version, when one was given. */
    readonly mutationId?: string;
}

export function verityHarnessSurfaceDocumentEventProject(
    event: VerityHarnessEvent,
): VerityHarnessSurfaceDocumentEvent | undefined {
    if (event.type !== "surface.document.updated") return undefined;
    const { changes } = event.payload;
    return {
        surfaceId: event.payload.surfaceId as VerityHarnessSurfaceId,
        previousVersion: event.payload.previousVersion,
        version: event.payload.version,
        text: changes.text,
        lastEditorUserId: changes.lastEditorUserId,
        updatedAt: changes.updatedAt,
        ...(event.payload.mutationId === undefined ? {} : { mutationId: event.payload.mutationId }),
    };
}

/** One Surface change from the event stream, projected out of its wire envelope. */
export type VerityHarnessSurfaceEvent =
    | { readonly type: "created"; readonly surface: VerityHarnessSurface }
    | {
          readonly type: "updated";
          readonly surfaceId: VerityHarnessSurfaceId;
          readonly previousVersion: string;
          readonly version: string;
          readonly members: readonly VerityHarnessSurfaceMember[];
          /** The chat's agent, when this change is the chat being made. */
          readonly chatAgentId?: VerityHarnessSessionId | null;
          readonly updatedAt: number;
      };

export function verityHarnessSurfaceEventProject(
    endpoint: string,
    event: VerityHarnessEvent,
): VerityHarnessSurfaceEvent | undefined {
    switch (event.type) {
        case "surface.created":
            return {
                type: "created",
                surface: verityHarnessSurfaceProject(endpoint, event.payload.surface),
            };
        case "surface.updated":
            return {
                type: "updated",
                surfaceId: event.payload.surfaceId as VerityHarnessSurfaceId,
                previousVersion: event.payload.previousVersion,
                version: event.payload.version,
                members: event.payload.changes.members.map(memberProject),
                // Absent when the change is not the chat being made.
                ...(event.payload.changes.chatAgentId === undefined
                    ? {}
                    : {
                          chatAgentId: event.payload.changes
                              .chatAgentId as VerityHarnessSessionId | null,
                      }),
                updatedAt: event.payload.changes.updatedAt,
            };
        default:
            return undefined;
    }
}

/** The mutable fields a todo update carries; absent fields are unchanged. */
export interface VerityHarnessTodoChanges {
    readonly text?: string;
    readonly status?: VerityHarnessSurfaceTodo["status"];
    readonly orderKey?: string | null;
    readonly completedAt?: number | null;
    readonly deletedAt?: number | null;
    readonly updatedAt: number;
}

/** One todo change from the event stream, projected out of its wire envelope. */
export type VerityHarnessTodoEvent =
    | { readonly type: "created"; readonly todo: VerityHarnessSurfaceTodo }
    | {
          readonly type: "updated";
          readonly surfaceId: VerityHarnessSurfaceId;
          readonly todoId: VerityHarnessSurfaceTodoId;
          readonly previousVersion: string;
          readonly version: string;
          readonly changes: VerityHarnessTodoChanges;
      };

export function verityHarnessTodoEventProject(
    event: VerityHarnessEvent,
): VerityHarnessTodoEvent | undefined {
    switch (event.type) {
        case "todo.created":
            return { type: "created", todo: verityHarnessTodoProject(event.payload.todo) };
        case "todo.updated": {
            const { changes } = event.payload;
            return {
                type: "updated",
                surfaceId: event.payload.surfaceId as VerityHarnessSurfaceId,
                todoId: event.payload.todoId as VerityHarnessSurfaceTodoId,
                previousVersion: event.payload.previousVersion,
                version: event.payload.version,
                changes: {
                    updatedAt: changes.updatedAt,
                    ...(changes.text === undefined ? {} : { text: changes.text }),
                    ...(changes.status === undefined ? {} : { status: changes.status }),
                    ...(changes.orderKey === undefined ? {} : { orderKey: changes.orderKey }),
                    ...(changes.completedAt === undefined
                        ? {}
                        : { completedAt: changes.completedAt }),
                    ...(changes.deletedAt === undefined ? {} : { deletedAt: changes.deletedAt }),
                },
            };
        }
        default:
            return undefined;
    }
}

/**
 * A todo with an update's changes applied, or `undefined` when the result is
 * not a todo the daemon could hold — which means the change was not the one
 * this client thought it was, and the todo should be read again.
 */
export function verityHarnessTodoChangesApply(
    todo: VerityHarnessSurfaceTodo,
    changes: VerityHarnessTodoChanges,
    version: string,
): VerityHarnessSurfaceTodo | undefined {
    const status = changes.status ?? todo.status;
    const orderKey = changes.orderKey === undefined ? todo.orderKey : changes.orderKey;
    const completedAt = changes.completedAt === undefined ? todo.completedAt : changes.completedAt;
    const deletedAt = changes.deletedAt === undefined ? todo.deletedAt : changes.deletedAt;
    const fields = {
        id: todo.id,
        surfaceId: todo.surfaceId,
        text: changes.text ?? todo.text,
        authorUserId: todo.authorUserId,
        createdAt: todo.createdAt,
        updatedAt: changes.updatedAt,
        version,
    };
    if (status === "active")
        return orderKey === null
            ? undefined
            : { ...fields, status, orderKey, completedAt: null, deletedAt: null };
    if (status === "completed")
        return completedAt === null
            ? undefined
            : { ...fields, status, orderKey: null, completedAt, deletedAt: null };
    return deletedAt === null
        ? undefined
        : { ...fields, status, orderKey: null, completedAt, deletedAt };
}

/**
 * Whether `candidate` is a later version than `current`. Resource versions are
 * UUIDv7s, minted at the moment the resource changed, so their plain string
 * order is their order in time.
 */
export function verityHarnessVersionNewer(candidate: string, current: string): boolean {
    return stringCompare(candidate, current) > 0;
}
