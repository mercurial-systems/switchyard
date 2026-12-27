import { createHash } from "node:crypto";
import type { Actor } from "@shared/domain";
import { audit, type DomainStore } from "../store/domain";

const MAX_BYTES = 10 * 1024 * 1024;
const MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

/**
 * Founder-uploaded slide images live in the encrypted store, content-addressed, and are referenced
 * from slides as runway-asset://<sha256>. Raster formats only (no SVG: it can carry script).
 */
export async function saveAsset(store: DomainStore, input: { mime: string; data: Uint8Array }, actor: Actor): Promise<string> {
    if (!MIMES.has(input.mime)) throw new Error("Upload a PNG, JPEG or WebP image.");
    if (input.data.byteLength > MAX_BYTES) throw new Error("Images must be 10 MB or smaller.");
    const hash = createHash("sha256").update(input.data).digest("hex");
    await store.transaction(async (tx) => {
        await tx.execute({ sql: "insert into deck_assets (hash, mime, data, created_at) values (?, ?, ?, ?) on conflict(hash) do nothing", args: [hash, input.mime, Buffer.from(input.data), Date.now()] });
        await audit(tx, actor, "deck.asset", `asset:${hash}`, { mime: input.mime, bytes: input.data.byteLength });
    });
    return `runway-asset://${hash}`;
}

/** These contents are company data. Never let the shared shell cache a
 * response past a startup switch, even when the picture is content-addressed. */
export async function readDeckAsset(store: DomainStore, url: string): Promise<Response> {
    const hash = new URL(url).host;
    if (!/^[a-f0-9]{64}$/.test(hash)) return new Response("Not found", { status: 404 });
    const row = (await store.query("select mime, data from deck_assets where hash = ?", [hash])).rows[0];
    if (!row) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(row.data as ArrayBuffer), {
        headers: { "content-type": String(row.mime), "cache-control": "no-store" },
    });
}
