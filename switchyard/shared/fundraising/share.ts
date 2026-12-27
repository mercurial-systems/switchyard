import { z } from "zod";

/** Who can open a share. Password and email restrictions are enforced (crypto / share service), not just shown. */
export const shareAudienceSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("link") }),
    z.object({ kind: z.literal("password") }),
    z.object({ kind: z.literal("emails"), emails: z.array(z.email().max(200).transform((email) => email.toLowerCase())).min(1).max(50) }),
]);
export type ShareAudience = z.infer<typeof shareAudienceSchema>;

export const shareSettingsSchema = z.object({
    deckId: z.string().regex(/^[a-f0-9]{16}$/),
    /** A share is pinned to one deck version (usually a named snapshot), never the live deck. */
    version: z.number().int().min(1),
    audience: shareAudienceSchema,
    expiresAt: z.number().int().nullable(),
    allowDownload: z.boolean(),
});
export type ShareSettings = z.infer<typeof shareSettingsSchema>;

export const shareRequestSchema = shareSettingsSchema.extend({
    /** Only from the founder's dialog; never stored, never in an approval payload. */
    password: z.string().min(8).max(200).optional(),
});

export type ShareStatus = "pending" | "live" | "revoked" | "rejected" | "failed";
export interface Share {
    id: string;
    settings: ShareSettings;
    /** Settings waiting for approval (a new share, or a widening change to a live one). */
    pending: ShareSettings | null;
    approvalId: string | null;
    status: ShareStatus;
    /** Viewer URL without the key; the full link (with #k=…) is only copied, never displayed. */
    url: string | null;
    snapshotName: string | null;
    createdAt: number;
    publishedAt: number | null;
    revokedAt: number | null;
    views: number | null;
    lastViewedAt: number | null;
    error: string | null;
}

/** Runway's hosted publishing service; links look like https://decks.verity.dev/s/<id>. */
export const DEFAULT_SHARE_HOST = "https://decks.verity.dev";

export interface ShareHostStatus {
    url: string;
}

/**
 * Widening needs a fresh founder approval: new content, a broader audience, a later (or no)
 * expiry, or enabling download. Everything else (revoke, earlier expiry, fewer emails, blocking
 * download) only narrows who sees what, so it applies directly.
 */
export function isWidening(current: ShareSettings, next: ShareSettings): boolean {
    if (next.version !== current.version || next.deckId !== current.deckId) return true;
    if (next.allowDownload && !current.allowDownload) return true;
    if (current.expiresAt !== null && (next.expiresAt === null || next.expiresAt > current.expiresAt)) return true;
    const a = current.audience;
    const b = next.audience;
    if (a.kind !== b.kind) return true;
    if (a.kind === "emails" && b.kind === "emails") return b.emails.some((email) => !a.emails.includes(email));
    return false;
}

export function audienceLabel(audience: ShareAudience): string {
    if (audience.kind === "link") return "Anyone with the link";
    if (audience.kind === "password") return "Anyone with the link and password";
    return `Only ${audience.emails.join(", ")} (email code)`;
}
