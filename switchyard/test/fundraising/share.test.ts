import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain ESM service without types
import { startShareService } from "../../../tools/share-service/server.mjs";
import { applyDeckAction, createDeck } from "../../electron/fundraising/deck/deck";
import { getShareHost, listShares, narrowShare, onShareDecision, refreshShareStats, requestShare, revokeShare, shareLink, shareRenderer } from "../../electron/fundraising/deck/share";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { DomainStore } from "../../electron/fundraising/store/domain";
import { isWidening, type ShareSettings } from "@shared/share";

const dir = mkdtempSync(join(tmpdir(), "runway-share-"));
const codes: Array<{ to: string; code: string }> = [];
let store: DomainStore;
let service: { url: string; close(): Promise<void> };
let deckId = "";

beforeAll(async () => {
    store = await DomainStore.open(join(dir, "db"), "e".repeat(64));
    service = await startShareService({ port: 0, dataDir: join(dir, "host"), sendEmail: async (to: string, code: string) => { codes.push({ to, code }); } });
    process.env.RUNWAY_SHARE_HOST = service.url;
    shareRenderer.render = async (_deckId, _version, pdf) => ({ html: "<div class=deck-slide>Secret traction slide</div>", slides: 1, ...(pdf ? { pdf: Buffer.from("%PDF-1.7 fake") } : {}) });
    deckId = (await createDeck(store, { title: "Ledgerline", templateId: "general" }, "founder")).deckId;
    await applyDeckAction(store, deckId, { op: "create", slide: { layoutId: "title_intro", content: { right_text_panel: { headline_text: "Ledgerline", body_copy: "Automated month-end close for mid-market finance teams.", avatar_initials: "MC", attribution_name: "Maya Chen", attribution_detail: "CEO" } }, speakerNotes: "", sources: [] }, summary: "Title" }, "founder");
    await applyDeckAction(store, deckId, { op: "snapshot", name: "Sent to Sequoia v3" }, "founder");
});
afterAll(async () => {
    await service.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
});

const b64 = (value: string) => Buffer.from(value, value.includes("-") || value.includes("_") ? "base64url" : "base64");
async function open(link: string, access?: string, password?: string): Promise<{ title: string; html: string; pdf?: string }> {
    const url = new URL(link);
    const id = url.pathname.split("/")[2];
    const response = await fetch(`${service.url}/api/shares/${id}/blob`, { headers: access ? { "x-share-access": access } : {} });
    if (!response.ok) throw new Error(`${response.status}`);
    const envelope = await response.json() as { iv: string; ct: string; kdf: { salt: string; iterations: number } | null };
    const raw = password
        ? Buffer.from(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64(envelope.kdf!.salt), iterations: envelope.kdf!.iterations }, await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]), 256))
        : b64(new URLSearchParams(url.hash.slice(1)).get("k")!);
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(envelope.iv) }, key, b64(envelope.ct))));
}
const meta = async (id: string) => (await fetch(`${service.url}/api/shares/${id}/meta`)).status;
const approve = async (approvalId: string, payload?: unknown) => onShareDecision(store, await store.decideApproval(approvalId, "approve", null, "founder", payload));

describe("share widening rules", () => {
    const base: ShareSettings = { deckId: "a".repeat(16), version: 2, audience: { kind: "emails", emails: ["a@x.com", "b@x.com"] }, expiresAt: 1000, allowDownload: false };
    it("asks for approval only when more people could see more", () => {
        expect(isWidening(base, { ...base, audience: { kind: "emails", emails: ["a@x.com"] } })).toBe(false);
        expect(isWidening(base, { ...base, expiresAt: 500 })).toBe(false);
        expect(isWidening(base, { ...base, audience: { kind: "emails", emails: ["a@x.com", "c@x.com"] } })).toBe(true);
        expect(isWidening(base, { ...base, audience: { kind: "link" } })).toBe(true);
        expect(isWidening(base, { ...base, expiresAt: null })).toBe(true);
        expect(isWidening(base, { ...base, allowDownload: true })).toBe(true);
        expect(isWidening(base, { ...base, version: 3 })).toBe(true);
    });
});

describe("share lifecycle", () => {
    const link = { get deckId() { return deckId; }, version: 2, audience: { kind: "link" as const }, expiresAt: null, allowDownload: false };

    it("uses the built-in host (https only) and agents cannot create password shares", async () => {
        process.env.RUNWAY_SHARE_HOST = "http://example.com";
        expect(() => getShareHost()).toThrow(/https/);
        delete process.env.RUNWAY_SHARE_HOST;
        expect(getShareHost().url).toBe("https://decks.verity.dev");
        process.env.RUNWAY_SHARE_HOST = service.url;
        await expect(requestShare(store, { ...link, audience: { kind: "password" } }, "agent:abc", "abc")).rejects.toThrow(/founder/);
    });

    it("publishes only after approval, encrypted, and the host never sees the key", async () => {
        const { share, approval } = await requestShare(store, link, "agent:abc", "abc");
        expect(approval).toMatchObject({ kind: "share", status: "pending", payload: { deckId, snapshot: { title: "Ledgerline", version: 2, name: "Sent to Sequoia v3", slides: ["Ledgerline"] }, audience: { kind: "link" } } });
        expect(await meta(share.id)).toBe(404); // nothing left the machine yet
        await approve(approval.id);
        const [live] = await listShares(store);
        expect(live).toMatchObject({ id: share.id, status: "live", url: `${service.url}/s/${share.id}` });
        expect((await store.getApproval(approval.id))?.status).toBe("succeeded");
        const url = await shareLink(store, share.id);
        expect(url).toMatch(/#k=/);
        const deck = await open(url);
        expect(deck).toMatchObject({ title: "Ledgerline — Sent to Sequoia v3", html: expect.stringContaining("Secret traction slide") });
        expect(deck.pdf).toBeUndefined();
        const raw = await (await fetch(`${service.url}/api/shares/${share.id}/blob`)).text();
        expect(raw).not.toContain("Secret traction");

        // Narrowing applies directly; widening must go through approval and can be rejected.
        await narrowShare(store, share.id, { ...link, expiresAt: Date.now() + 86_400_000 }, "founder");
        await expect(narrowShare(store, share.id, { ...link, allowDownload: true }, "founder")).rejects.toThrow(/approval/);
        const widen = await requestShare(store, { ...link, allowDownload: true }, "founder", null, share.id);
        await onShareDecision(store, await store.decideApproval(widen.approval.id, "reject", "not yet", "founder"));
        expect((await listShares(store))[0]).toMatchObject({ status: "live", pending: null, settings: { allowDownload: false } });

        expect((await refreshShareStats(store)).find((item) => item.id === share.id)?.views).toBe(2);

        // Publishing needs no token, but only this install's key can change or revoke the link.
        expect((await fetch(`${service.url}/api/shares/${share.id}`, { method: "DELETE" })).status).toBe(401);
        const stranger = signedFetch();
        expect((await stranger("DELETE", share.id)).status).toBe(403);
        expect((await stranger("PUT", share.id, { audience: { kind: "link" }, expiresAt: null, envelope: "x" })).status).toBe(403);
        expect((await stranger("GET", `${share.id}/stats`)).status).toBe(403);
        await revokeShare(store, share.id, "founder");
        expect(await meta(share.id)).toBe(410);
        await expect(open(url)).rejects.toThrow("410");
        const actions = (await store.listAudit()).map((event) => event.action);
        expect(actions).toEqual(expect.arrayContaining(["share.request", "share.published", "share.narrow", "share.request_update", "share.rejected", "share.revoke"]));
    });

    it("password shares decrypt only with the password", async () => {
        const { share, approval } = await requestShare(store, { ...link, audience: { kind: "password" }, allowDownload: true, password: "correct horse" }, "founder", null);
        expect(JSON.stringify(approval.payload)).not.toContain("correct horse");
        await approve(approval.id);
        const url = await shareLink(store, share.id);
        expect(url).not.toContain("#k=");
        expect((await open(url, undefined, "correct horse")).pdf).toBeTruthy();
        await expect(open(url, undefined, "wrong password")).rejects.toThrow();
    });

    it("email shares release ciphertext only after a one-time code to a listed address; the founder's edit is what publishes", async () => {
        const { share, approval } = await requestShare(store, { ...link, audience: { kind: "emails", emails: ["partner@fund.com", "other@fund.com"] } }, "founder", null);
        // Founder narrows the audience while approving: only the edited payload is published.
        await approve(approval.id, { ...(approval.payload as object), audience: { kind: "emails", emails: ["partner@fund.com"] } });
        const url = await shareLink(store, share.id);
        await expect(open(url)).rejects.toThrow("403");
        const post = (path: string, body: unknown) => fetch(`${service.url}/api/shares/${share.id}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        await post("code", { email: "other@fund.com" });
        expect(codes).toEqual([]);
        await post("code", { email: "Partner@fund.com" });
        expect(codes).toHaveLength(1);
        expect((await post("verify", { email: "partner@fund.com", code: "000000" === codes[0]!.code ? "111111" : "000000" })).status).toBe(403);
        const { access } = await (await post("verify", { email: "partner@fund.com", code: codes[0]!.code })).json() as { access: string };
        expect((await open(url, access)).html).toContain("Secret traction slide");
    });
});

describe("share recovery", () => {
    it("fails shares whose approved publish never finished, instead of leaving them pending", async () => {
        const { recoverShares } = await import("../../electron/fundraising/deck/share");
        const { share, approval } = await requestShare(store, { deckId, version: 2, audience: { kind: "link" }, expiresAt: null, allowDownload: false }, "founder", null);
        await store.decideApproval(approval.id, "approve", null, "founder"); // approved, but the publish never ran (crash)
        await recoverShares(store);
        expect((await listShares(store)).find((item) => item.id === share.id)).toMatchObject({ status: "failed", pending: null, error: expect.stringContaining("Nothing was sent") });
        expect((await store.getApproval(approval.id))?.status).toBe("failed");
    });
});

/** Requests signed by a fresh key, i.e. a different Switchyard install. */
function signedFetch() {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const key = String(publicKey.export({ format: "jwk" }).x);
    return (method: string, path: string, body?: unknown) => {
        const url = new URL(`${service.url}/api/shares/${path}`);
        const payload = body === undefined ? "" : JSON.stringify(body);
        const ts = Date.now();
        const sig = sign(null, Buffer.from(`${method}\n${url.pathname}\n${ts}\n${createHash("sha256").update(payload).digest("hex")}`), privateKey).toString("base64url");
        return fetch(url, { method, headers: { "x-runway-key": key, "x-runway-ts": String(ts), "x-runway-sig": sig }, ...(body === undefined ? {} : { body: payload }) });
    };
}
