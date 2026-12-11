/**
 * The addresses a host may load: `#/sessions` (every session, the default), `#/session/<id>`
 * (one session, by its engine agent id) and `#/settings`. Anything else is the default.
 */
export type EmbedLink =
    | { readonly kind: "sessions" }
    | { readonly kind: "session"; readonly sessionId: string }
    | { readonly kind: "settings" };

export function embedLinkParse(hash: string): EmbedLink {
    const path = hash.replace(/^#/u, "");
    const session = /^\/session\/([^/?#]+)$/u.exec(path);
    if (session) {
        try {
            const sessionId = decodeURIComponent(session[1]!);
            if (sessionId.length > 0) return { kind: "session", sessionId };
        } catch {
            /* A broken escape names nothing. */
        }
    }
    if (path === "/settings") return { kind: "settings" };
    return { kind: "sessions" };
}
