import type { VerityHarnessFileTabKind } from "workbench-state";

/**
 * Every place this window can be, as a value. Paths and stored records are only
 * how a place is rendered for the router and written down; both parse back into
 * this union, which is where a place is defined.
 *
 * That is what lets a place be reasoned about instead of pattern-matched: asking
 * whether an address is inside a group compares two fields, rather than re-running
 * a path through the router's matcher and hoping it decodes the same way.
 *
 * A place is its identifiers and nothing else — no query, no fragment. Anything a
 * route must carry becomes a field here.
 */
export type VerityHarnessRoute =
    | {
          readonly kind: "chat";
          readonly verityHarnessId: string;
          readonly groupId: string;
          readonly chatId: string;
      }
    | { readonly kind: "chats" }
    | {
          readonly kind: "file";
          readonly verityHarnessId: string;
          readonly groupId: string;
          /** The session visible behind the file, absent in an empty workspace. */
          readonly chatId?: string;
          readonly fileKind: VerityHarnessFileTabKind;
          readonly path: string;
      }
    | { readonly kind: "group"; readonly verityHarnessId: string; readonly groupId: string }
    | { readonly kind: "home" }
    | { readonly kind: "inbox"; readonly verityHarnessId: string }
    | { readonly kind: "verityHarness"; readonly verityHarnessId: string }
    | { readonly kind: "settings" }
    | { readonly kind: "settingsSection"; readonly section: string };
/** The place a window opens on before it has been anywhere. */
export const VERITY_HARNESS_ROUTE_HOME: VerityHarnessRoute = { kind: "home" };

/**
 * The path the router addresses this place by. Identifiers are encoded because
 * they are values, not path syntax: one containing a slash names one thing, and
 * must not read as two segments.
 */
export function verityHarnessRoutePath(route: VerityHarnessRoute): string {
    const part = encodeURIComponent;
    switch (route.kind) {
        case "chat":
            return `/chats/${part(route.verityHarnessId)}/${part(route.groupId)}/${part(route.chatId)}`;
        case "chats":
            return "/chats";
        case "file": {
            const parent = route.chatId ? `/${part(route.chatId)}` : "";
            return `/chats/${part(route.verityHarnessId)}/${part(route.groupId)}${parent}/file/${part(route.fileKind)}/${part(route.path)}`;
        }
        case "group":
            return `/chats/${part(route.verityHarnessId)}/${part(route.groupId)}`;
        case "home":
            return "/";
        case "inbox":
            return `/inbox/${part(route.verityHarnessId)}`;
        case "verityHarness":
            return `/chats/${part(route.verityHarnessId)}`;
        case "settings":
            return "/settings";
        case "settingsSection":
            return `/settings/${part(route.section)}`;
    }
}

/** The segments of a path, decoded, with any query or fragment dropped. */
function segmentsOf(pathname: string): string[] | undefined {
    const cut = pathname.search(/[?#]/);
    const path = cut === -1 ? pathname : pathname.slice(0, cut);
    if (!path.startsWith("/")) return undefined;
    const parts = path.slice(1).split("/").filter(Boolean);
    try {
        return parts.map(decodeURIComponent);
    } catch {
        // A path holding a broken escape names nothing this router can address.
        return undefined;
    }
}

/** A file presentation written into an address, or nothing for an unknown value. */
function fileKindOf(value: string | undefined): VerityHarnessFileTabKind | undefined {
    return value === "file" || value === "diff" || value === "media" || value === "document"
        ? value
        : undefined;
}

/**
 * The place a path addresses, or nothing. This is where an address stops being
 * text and becomes one of the places above; a path matching no route is refused
 * here rather than carried around as a string that might be one.
 */
export function verityHarnessRoutePathParse(pathname: string): VerityHarnessRoute | undefined {
    const segments = segmentsOf(pathname);
    if (segments === undefined) return undefined;
    const [head, first, second, third, fourth, fifth, sixth] = segments;
    if (head === undefined) return VERITY_HARNESS_ROUTE_HOME;
    switch (head) {
        case "chats":
            if (first === undefined) return { kind: "chats" };
            if (second === undefined) return { kind: "verityHarness", verityHarnessId: first };
            if (third === undefined) return { kind: "group", groupId: second, verityHarnessId: first };
            if (third === "file" && segments.length === 6) {
                const fileKind = fileKindOf(fourth);
                return fileKind && fifth
                    ? {
                          fileKind,
                          groupId: second,
                          kind: "file",
                          verityHarnessId: first,
                          path: fifth,
                      }
                    : undefined;
            }
            if (fourth === undefined)
                return { chatId: third, groupId: second, kind: "chat", verityHarnessId: first };
            if (fourth === "file" && segments.length === 7) {
                const fileKind = fileKindOf(fifth);
                return fileKind && sixth
                    ? {
                          chatId: third,
                          fileKind,
                          groupId: second,
                          kind: "file",
                          verityHarnessId: first,
                          path: sixth,
                      }
                    : undefined;
            }
            return undefined;
        case "inbox":
            return first !== undefined && segments.length === 2
                ? { kind: "inbox", verityHarnessId: first }
                : undefined;
        case "settings":
            if (first === undefined) return { kind: "settings" };
            return segments.length === 2 ? { kind: "settingsSection", section: first } : undefined;
        default:
            return undefined;
    }
}

/** A required string field of a stored record, absent when it is not one. */
function fieldOf(record: Record<string, unknown>, name: string): string | undefined {
    const value = record[name];
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * The place a stored record describes, or nothing. Storage holds what an older
 * build wrote, or what somebody edited by hand, so it is parsed rather than
 * asserted: a record naming a place this build lacks is no longer a place.
 */
export function verityHarnessRouteParse(value: unknown): VerityHarnessRoute | undefined {
    if (typeof value !== "object" || value === null) return undefined;
    const record = value as Record<string, unknown>;
    switch (record["kind"]) {
        case "chat": {
            const verityHarnessId = fieldOf(record, "verityHarnessId");
            const groupId = fieldOf(record, "groupId");
            const chatId = fieldOf(record, "chatId");
            return verityHarnessId && groupId && chatId
                ? { chatId, groupId, kind: "chat", verityHarnessId }
                : undefined;
        }
        case "chats":
            return { kind: "chats" };
        case "file": {
            const verityHarnessId = fieldOf(record, "verityHarnessId");
            const groupId = fieldOf(record, "groupId");
            const chatId = fieldOf(record, "chatId");
            const fileKind = fileKindOf(fieldOf(record, "fileKind"));
            const path = fieldOf(record, "path");
            return verityHarnessId && groupId && fileKind && path
                ? {
                      ...(chatId ? { chatId } : {}),
                      fileKind,
                      groupId,
                      kind: "file",
                      verityHarnessId,
                      path,
                  }
                : undefined;
        }
        case "group": {
            const verityHarnessId = fieldOf(record, "verityHarnessId");
            const groupId = fieldOf(record, "groupId");
            return verityHarnessId && groupId ? { groupId, kind: "group", verityHarnessId } : undefined;
        }
        case "home":
            return VERITY_HARNESS_ROUTE_HOME;
        case "inbox": {
            const verityHarnessId = fieldOf(record, "verityHarnessId");
            return verityHarnessId ? { kind: "inbox", verityHarnessId } : undefined;
        }
        case "verityHarness": {
            const verityHarnessId = fieldOf(record, "verityHarnessId");
            return verityHarnessId ? { kind: "verityHarness", verityHarnessId } : undefined;
        }
        case "settings":
            return { kind: "settings" };
        case "settingsSection": {
            const section = fieldOf(record, "section");
            return section ? { kind: "settingsSection", section } : undefined;
        }
        default:
            return undefined;
    }
}

/** Whether two places are the same place. */
export function verityHarnessRouteSame(one: VerityHarnessRoute, other: VerityHarnessRoute): boolean {
    // A file tab is one destination per checkout and path. Its presentation and
    // the session visible behind it may change on a revisit; keeping either in
    // identity would leave duplicate Back entries for the same tab.
    if (one.kind === "file" && other.kind === "file")
        return (
            one.verityHarnessId === other.verityHarnessId &&
            one.groupId === other.groupId &&
            one.path === other.path
        );
    return verityHarnessRoutePath(one) === verityHarnessRoutePath(other);
}

/**
 * Whether a place sits inside one machine's group — the group itself, a
 * conversation, or a file in it. Everything else exists in its own right and
 * outlives the group going away.
 */
export function verityHarnessRouteInGroup(
    route: VerityHarnessRoute,
    verityHarnessId: string,
    groupId: string,
): boolean {
    return (
        (route.kind === "group" || route.kind === "chat" || route.kind === "file") &&
        route.verityHarnessId === verityHarnessId &&
        route.groupId === groupId
    );
}
