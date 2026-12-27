import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type { Actor, Approval } from "@shared/domain";
import { slideTitle } from "@shared/deck";
import { audienceLabel, DEFAULT_SHARE_HOST, isWidening, shareRequestSchema, shareSettingsSchema, type Share, type ShareHostStatus, type ShareSettings } from "@shared/share";
import { audit, type DomainStore } from "../store/domain";
import { getDeckState, getDeckVersion } from "./deck";

/**
 * Deck sharing. A share pins one deck version, is encrypted on this Mac (AES-256-GCM; the key goes
 * in the link's #fragment, or is derived from a password with PBKDF2), and is uploaded as
 * ciphertext to the founder's Switchyard share service (tools/share-service). Publishing or widening a
 * share is an external side effect, so it only happens after the founder approves the exact
 * payload in the ApprovalBroker; revoking and narrowing apply at once. See ADR 0005.
 */

const PBKDF2_ITERATIONS = 600_000;

/** Rendering needs Electron (print route); app.ts installs it. Tests install a fake. */
export const shareRenderer: { render?: (deckId: string, version: number, pdf: boolean) => Promise<{ html: string; pdf?: Buffer; slides: number }> } = {};

// ponytail: a founder's password lives only in memory until its approval executes; after a
// restart the approval fails with a clear message and the founder shares again.
const passwords = new Map<string, string>();

interface Secret { key: string; kdf: { salt: string; iterations: number } | null }

/** Switchyard's publishing host; `RUNWAY_SHARE_HOST` points at a self-hosted or test service. */
export function getShareHost(): ShareHostStatus {
    const url = new URL(process.env.RUNWAY_SHARE_HOST ?? DEFAULT_SHARE_HOST);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("The share service must use https (http only on localhost for testing).");
    return { url: url.origin };
}

/**
 * This install's publishing identity: an Ed25519 key made on first publish and kept in the
 * encrypted store. The share service knows only its public half, so links can be changed or
 * revoked only from here — no account or token for the founder to manage.
 */
async function identity(store: DomainStore): Promise<{ privateKey: KeyObject; publicKey: string }> {
    let pem = (await store.query("select private_key from deck_share_identity where id = 1")).rows[0]?.private_key as string | undefined;
    if (!pem) {
        const fresh = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
        await store.transaction(async (tx) => {
            await tx.execute({ sql: "insert into deck_share_identity (id, private_key, created_at) values (1, ?, ?) on conflict(id) do nothing", args: [fresh, Date.now()] });
            await audit(tx, "founder", "share.identity", "deck.shares", { created: true });
        });
        pem = String((await store.query("select private_key from deck_share_identity where id = 1")).rows[0]!.private_key);
    }
    const privateKey = createPrivateKey(pem);
    return { privateKey, publicKey: String(createPublicKey(pem).export({ format: "jwk" }).x) };
}

export async function listShares(store: DomainStore): Promise<Share[]> {
    const rows = await store.query("select data from deck_shares order by created_at desc");
    return rows.rows.map((row) => JSON.parse(String(row.data)) as Share);
}

async function getShare(store: DomainStore, id: string): Promise<{ share: Share; secret: Secret | null }> {
    const row = (await store.query("select data, secret from deck_shares where id = ?", [id])).rows[0];
    if (!row) throw new Error("No such share.");
    return { share: JSON.parse(String(row.data)) as Share, secret: row.secret ? JSON.parse(String(row.secret)) as Secret : null };
}

async function putShare(store: DomainStore, share: Share, actor: Actor, action: string, detail: unknown, secret?: Secret): Promise<void> {
    await store.transaction(async (tx) => {
        await tx.execute({
            sql: secret
                ? "insert into deck_shares (id, data, secret, created_at) values (?, ?, ?, ?) on conflict(id) do update set data = excluded.data, secret = excluded.secret"
                : "insert into deck_shares (id, data, secret, created_at) values (?, ?, null, ?) on conflict(id) do update set data = excluded.data",
            args: secret ? [share.id, JSON.stringify(share), JSON.stringify(secret), share.createdAt] : [share.id, JSON.stringify(share), share.createdAt],
        });
        await audit(tx, actor, action, `share:${share.id}`, detail);
    });
    store.emit({ type: "deck.shares", shares: await listShares(store) });
}

/**
 * New share, or a widening change to an existing one: records the request and asks the founder
 * through the ApprovalBroker. Nothing leaves the machine until approval.
 */
export async function requestShare(store: DomainStore, input: unknown, actor: Actor, sessionId: string | null, shareId?: string): Promise<{ share: Share; approval: Approval }> {
    const { password, ...settings } = shareRequestSchema.parse(input);
    const host = getShareHost();
    if (settings.audience.kind === "password" && (actor !== "founder" || !password)) throw new Error("Password-protected shares are created by the founder in the Share dialog, who types the password there.");
    const deck = await getDeckVersion(store, settings.deckId, settings.version);
    if (deck.slides.length === 0) throw new Error(`Version ${settings.version} has no slides.`);
    const state = await getDeckState(store, settings.deckId);
    const snapshotName = state.versions.find((version) => version.version === settings.version)?.name ?? null;

    const existing = shareId ? (await getShare(store, shareId)).share : null;
    if (existing && existing.status !== "live") throw new Error("Only a live share can be changed; create a new one instead.");
    if (existing && !isWidening(existing.settings, settings)) throw new Error("This change only narrows the share; apply it directly without approval.");
    if (existing && existing.settings.audience.kind === "password" && settings.audience.kind === "password" && password) throw new Error("To change a password, revoke this share and create a new one.");

    const id = existing?.id ?? randomBytes(12).toString("hex");
    const payload = {
        shareId: id,
        change: existing ? "update" : "create",
        deckId: settings.deckId,
        snapshot: { title: deck.title, version: settings.version, name: snapshotName, slides: deck.slides.map(slideTitle) },
        audience: settings.audience.kind === "emails" ? { kind: "emails", emails: settings.audience.emails } : { kind: settings.audience.kind },
        expiresAt: settings.expiresAt === null ? null : new Date(settings.expiresAt).toISOString(),
        allowDownload: settings.allowDownload,
        destination: `${host.url}/s/${id}`,
        ...(existing ? { previous: { version: existing.settings.version, audience: audienceLabel(existing.settings.audience), expiresAt: existing.settings.expiresAt, allowDownload: existing.settings.allowDownload } } : {}),
    };
    const riskNotes = [
        settings.audience.kind === "link" ? "Anyone who gets this link can open the deck." : settings.audience.kind === "password" ? "Anyone with the link and the password can open the deck. The password is not shown here." : "Only the listed addresses can open it, after a one-time email code from the share service.",
        settings.allowDownload ? "Viewers can download a PDF." : "PDF download is off (viewers can still screenshot).",
        "The deck is encrypted on this Mac; the share service stores only ciphertext.",
    ];
    if (password) passwords.set(id, password);
    const approval = await store.createApproval({ kind: "share", target: host.url, summary: `${existing ? "Update" : "Publish"} deck share (v${settings.version}${snapshotName ? ` “${snapshotName}”` : ""}) — ${audienceLabel(settings.audience)}`, payload, riskNotes, sessionId }, actor);
    const share: Share = existing
        ? { ...existing, pending: settings, approvalId: approval.id }
        : { id, settings, pending: settings, approvalId: approval.id, status: "pending", url: null, snapshotName, createdAt: Date.now(), publishedAt: null, revokedAt: null, views: null, lastViewedAt: null, error: null };
    await putShare(store, share, actor, existing ? "share.request_update" : "share.request", { approvalId: approval.id, payloadHash: approval.payloadHash });
    return { share, approval };
}

/** Runs after the founder decides a share approval: publish the exact approved payload, or drop the request. */
export async function onShareDecision(store: DomainStore, approval: Approval): Promise<void> {
    const payload = approval.payload as { shareId?: string };
    if (!payload?.shareId) return;
    const { share, secret } = await getShare(store, payload.shareId);
    if (share.approvalId !== approval.id) return;
    if (approval.status === "rejected") {
        passwords.delete(share.id);
        const next: Share = share.status === "pending" ? { ...share, status: "rejected", pending: null } : { ...share, pending: null, approvalId: null };
        await putShare(store, next, "founder", "share.rejected", { approvalId: approval.id, note: approval.note });
        return;
    }
    if (approval.status !== "approved") return;
    try {
        const settings = settingsFromPayload(approval.payload, share);
        const published = await publish(store, share, secret, settings);
        await store.finishApproval(approval.id, approval.payloadHash, "succeeded", { url: published.url, version: settings.version });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await putShare(store, { ...share, status: share.status === "live" ? "live" : "failed", pending: null, error: message }, "founder", "share.failed", { approvalId: approval.id, error: message });
        await store.finishApproval(approval.id, approval.payloadHash, "failed", { error: message }).catch(() => undefined);
    } finally {
        passwords.delete(share.id);
    }
}

/** The approved payload is the source of truth (the founder may have edited it, e.g. removed an address). */
function settingsFromPayload(payload: unknown, share: Share): ShareSettings {
    const value = payload as { deckId: string; snapshot: { version: number }; audience: ShareSettings["audience"]; expiresAt: string | null; allowDownload: boolean };
    return shareSettingsSchema.parse({
        deckId: value.deckId ?? share.settings.deckId,
        version: value.snapshot?.version ?? share.pending?.version,
        audience: value.audience,
        expiresAt: value.expiresAt === null ? null : Date.parse(value.expiresAt),
        allowDownload: value.allowDownload,
    });
}

async function publish(store: DomainStore, share: Share, secret: Secret | null, settings: ShareSettings, actor: Actor = "founder"): Promise<Share> {
    if (!shareRenderer.render) throw new Error("Deck rendering is not available in this process.");
    const password = passwords.get(share.id);
    let next = secret;
    if (!next || (settings.audience.kind === "password" && password)) {
        if (settings.audience.kind === "password" && !password) throw new Error("The password for this share is no longer in memory (Switchyard restarted). Share again and enter it.");
        next = await newSecret(settings.audience.kind === "password" ? password! : null);
    }
    const rendered = await shareRenderer.render(settings.deckId, settings.version, settings.allowDownload);
    const deck = await getDeckVersion(store, settings.deckId, settings.version);
    const title = `${deck.title}${share.snapshotName ? ` — ${share.snapshotName}` : ""}`;
    const envelope = await encrypt(next, JSON.stringify({ title, html: rendered.html, slides: rendered.slides, ...(rendered.pdf ? { pdf: rendered.pdf.toString("base64") } : {}) }));
    if (envelope.length > 35 * 1024 * 1024) throw new Error(`This deck is ${Math.round(envelope.length / 1024 / 1024)} MB encrypted, over the share service's limit. Turn off PDF download or use smaller pictures.`);
    const url = await hostRequest(store, "PUT", share.id, { audience: settings.audience, expiresAt: settings.expiresAt, title, envelope });
    const published: Share = { ...share, settings, pending: null, approvalId: null, status: "live", url, publishedAt: Date.now(), error: null };
    await putShare(store, published, actor, "share.published", { version: settings.version, audience: audienceLabel(settings.audience), expiresAt: settings.expiresAt, allowDownload: settings.allowDownload, url }, next);
    return published;
}

/**
 * At startup: a share whose approval was decided but never finished (Switchyard quit or crashed while
 * publishing) is marked failed, and its approval too, so nothing waits forever or publishes late.
 */
export async function recoverShares(store: DomainStore): Promise<void> {
    for (const share of await listShares(store)) {
        if (!share.approvalId || !share.pending) continue;
        const approval = await store.getApproval(share.approvalId);
        if (!approval || approval.status === "pending") continue;
        const message = "Switchyard stopped before this share was published. Nothing was sent; share again.";
        if (approval.status === "approved") await store.finishApproval(approval.id, approval.payloadHash, "failed", { error: message }).catch(() => undefined);
        await putShare(store, { ...share, status: share.status === "live" ? "live" : approval.status === "rejected" ? "rejected" : "failed", pending: null, approvalId: null, error: approval.status === "rejected" ? null : message }, "founder", "share.recovered", { approvalId: approval.id, approvalStatus: approval.status });
    }
}

/** Narrowing changes (earlier expiry, fewer emails, download off) apply directly — no approval. */
export async function narrowShare(store: DomainStore, id: string, input: unknown, actor: Actor): Promise<Share> {
    const settings = shareSettingsSchema.parse(input);
    const { share, secret } = await getShare(store, id);
    if (share.status !== "live") throw new Error("Only a live share can be changed.");
    if (isWidening(share.settings, settings)) throw new Error("This change widens the share and needs your approval; use Share → Update.");
    if (share.settings.allowDownload && !settings.allowDownload) {
        // The PDF is inside the ciphertext, so blocking download means re-uploading without it.
        return await publish(store, share, secret, settings, actor);
    }
    await hostRequest(store, "PUT", share.id, { audience: settings.audience, expiresAt: settings.expiresAt, title: undefined });
    const next: Share = { ...share, settings };
    await putShare(store, next, actor, "share.narrow", { audience: audienceLabel(settings.audience), expiresAt: settings.expiresAt, allowDownload: settings.allowDownload });
    return next;
}

export async function revokeShare(store: DomainStore, id: string, actor: Actor): Promise<Share> {
    const { share } = await getShare(store, id);
    if (share.status === "live") await hostRequest(store, "DELETE", id);
    if (share.status === "pending" && share.approvalId) await store.decideApproval(share.approvalId, "reject", "Revoked by the founder before publishing.", actor).catch(() => undefined);
    const next: Share = { ...share, status: "revoked", pending: null, revokedAt: Date.now() };
    await putShare(store, next, actor, "share.revoke", {});
    return next;
}

export async function refreshShareStats(store: DomainStore): Promise<Share[]> {
    for (const share of await listShares(store)) {
        if (share.status !== "live") continue;
        try {
            const stats = await hostRequest(store, "GET", `${share.id}/stats`) as unknown as { views: number; lastViewedAt: number | null };
            if (stats.views !== share.views) await putShare(store, { ...share, views: stats.views, lastViewedAt: stats.lastViewedAt }, "founder", "share.stats", { views: stats.views });
        } catch {
            // Stats are best-effort; the share itself is unaffected.
        }
    }
    return await listShares(store);
}

/** The full link to send: viewer URL plus the key in the #fragment (never sent to the server). */
export async function shareLink(store: DomainStore, id: string): Promise<string> {
    const { share, secret } = await getShare(store, id);
    if (share.status !== "live" || !share.url || !secret) throw new Error("This share is not live.");
    return secret.kdf ? share.url : `${share.url}#k=${secret.key}`;
}

async function hostRequest(store: DomainStore, method: "PUT" | "DELETE" | "GET", path: string, body?: unknown): Promise<string> {
    const { privateKey, publicKey } = await identity(store);
    const url = new URL(`${getShareHost().url}/api/shares/${path}`);
    const payload = body === undefined ? "" : JSON.stringify(body);
    const ts = Date.now();
    const digest = createHash("sha256").update(payload).digest("hex");
    const signature = sign(null, Buffer.from(`${method}\n${url.pathname}\n${ts}\n${digest}`), privateKey).toString("base64url");
    const response = await fetch(url, {
        method,
        headers: { "x-runway-key": publicKey, "x-runway-ts": String(ts), "x-runway-sig": signature, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: payload }),
        signal: AbortSignal.timeout(60_000),
    });
    const result = await response.json().catch(() => ({})) as { url?: string; error?: string };
    if (!response.ok) throw new Error(`Share service: ${result.error ?? response.statusText}`);
    return method === "GET" ? result as unknown as string : result.url ?? "";
}

async function newSecret(password: string | null): Promise<Secret> {
    if (!password) return { key: Buffer.from(randomBytes(32)).toString("base64url"), kdf: null };
    const salt = randomBytes(16);
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, base, 256);
    return { key: Buffer.from(bits).toString("base64url"), kdf: { salt: salt.toString("base64"), iterations: PBKDF2_ITERATIONS } };
}

/** Envelope the viewer (tools/share-service/viewer.html) decrypts with WebCrypto. */
export async function encrypt(secret: Secret, plaintext: string): Promise<string> {
    const key = await crypto.subtle.importKey("raw", Buffer.from(secret.key, "base64url"), "AES-GCM", false, ["encrypt"]);
    const iv = randomBytes(12);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
    return JSON.stringify({ v: 1, iv: iv.toString("base64"), ct: Buffer.from(ct).toString("base64"), kdf: secret.kdf });
}
