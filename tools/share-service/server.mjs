// Runway share service: hosts end-to-end encrypted deck snapshots for browser viewing.
// It stores only ciphertext — the key lives in the link's #fragment (or is derived from a
// password in the viewer), so this server never sees deck content. It enforces what only a server
// can: expiry, revocation, view counts, and a one-time email code before an email-restricted
// share's ciphertext is released. Node stdlib only; run with `node server.mjs`.
//
// Publishers need no account or token: each Runway install signs its requests with its own
// Ed25519 key, and a link can only be changed or revoked by the key that created it. Open
// publishing is bounded by per-key and per-IP quotas and a total storage cap.
//
// Env: PORT (8787), HOST (127.0.0.1), DATA_DIR (./data), PUBLIC_URL (http://HOST:PORT),
//      MAX_STORAGE_MB (20480), EMAIL_MODE: "console" (dev only: codes are printed, not sent) or
//      unset (email shares refused).
import { createHash, createPublicKey, randomBytes, randomInt, verify } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

const MAX_BLOB = 40 * 1024 * 1024;
const CODE_TTL = 10 * 60 * 1000;
const TOKEN_TTL = 12 * 60 * 60 * 1000;
const CLOCK_SKEW = 5 * 60 * 1000;
const MAX_LIVE_PER_KEY = 200;
const MAX_NEW_PER_IP_PER_DAY = 100;

export async function startShareService({ port = 8787, host = "127.0.0.1", dataDir = "./data", publicUrl, emailMode, sendEmail, maxStorageBytes = Number(process.env.MAX_STORAGE_MB ?? 20480) * 1024 * 1024 } = {}) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const viewer = await readFile(new URL("./viewer.html", import.meta.url), "utf8");
    // ponytail: quotas are counted from a scan at start plus in-memory tallies; a database when one box isn't enough.
    const usage = { bytes: 0, liveByOwner: new Map(), newByIp: new Map() };
    for (const name of await readdir(dataDir)) {
        if (name.endsWith(".blob")) usage.bytes += (await stat(join(dataDir, name))).size;
        if (name.endsWith(".json")) {
            const meta = JSON.parse(await readFile(join(dataDir, name), "utf8"));
            if (!meta.revokedAt && meta.owner) usage.liveByOwner.set(meta.owner, (usage.liveByOwner.get(meta.owner) ?? 0) + 1);
        }
    }
    const codes = new Map(); // `${id}:${email}` → { hash, expiresAt, tries }
    const sessions = new Map(); // access token → { id, email, expiresAt }
    const deliver = sendEmail ?? (emailMode === "console" ? async (to, code, id) => console.log(`[share-service] DEV ONLY — code for ${to} on share ${id}: ${code}`) : null);

    const metaPath = (id) => join(dataDir, `${id}.json`);
    const blobPath = (id) => join(dataDir, `${id}.blob`);
    const load = async (id) => /^[a-z0-9]{16,64}$/.test(id) ? JSON.parse(await readFile(metaPath(id), "utf8").catch(() => "null")) : null;
    const save = (meta) => writeFile(metaPath(meta.id), JSON.stringify(meta), { mode: 0o600 });
    const live = (meta) => meta && !meta.revokedAt && (meta.expiresAt === null || meta.expiresAt > Date.now());
    /** The signing key's owner id if the request is signed by it (method, path, time, body hash). */
    const publisher = (request, pathname, body) => {
        const key = String(request.headers["x-runway-key"] ?? "");
        const ts = Number(request.headers["x-runway-ts"]);
        const sig = String(request.headers["x-runway-sig"] ?? "");
        if (!/^[A-Za-z0-9_-]{43}$/.test(key) || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > CLOCK_SKEW) return null;
        try {
            const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key }, format: "jwk" });
            const message = `${request.method}\n${pathname}\n${ts}\n${sha(body)}`;
            return verify(null, Buffer.from(message), publicKey, Buffer.from(sig, "base64url")) ? sha(key).slice(0, 32) : null;
        } catch {
            return null;
        }
    };

    async function handle(request, response) {
        const url = new URL(request.url, "http://x");
        const send = (status, body, headers = {}) => {
            const json = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
            response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "referrer-policy": "no-referrer", ...headers }).end(json);
        };
        const parts = url.pathname.split("/").filter(Boolean);

        if (request.method === "GET" && parts[0] === "s" && parts.length === 2) {
            return send(200, viewer, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self' blob:; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'", "x-frame-options": "DENY" });
        }
        if (parts[0] !== "api" || parts[1] !== "shares") return send(404, { error: "not found" });
        const id = parts[2];

        // Publisher API (signed by the install's key): create/replace, settings, revoke, stats.
        if (request.method === "PUT" && parts.length === 3) {
            const raw = await readBody(request, MAX_BLOB);
            const owner = publisher(request, url.pathname, raw);
            if (!owner) return send(401, { error: "unauthorized" });
            if (!/^[a-z0-9]{16,64}$/.test(id ?? "")) return send(400, { error: "bad id" });
            const body = JSON.parse(raw.toString("utf8"));
            const audience = body.audience;
            if (!["link", "password", "emails"].includes(audience?.kind)) return send(400, { error: "bad audience" });
            if (audience.kind === "emails" && !deliver) return send(503, { error: "Email delivery is not configured on this share service, so email-restricted shares cannot be enforced." });
            const previous = await load(id);
            if (previous && previous.owner !== owner) return send(403, { error: "This link belongs to another publisher." });
            if (previous?.revokedAt) return send(410, { error: "This link was revoked; publish a new one." });
            const ip = String(request.headers["x-forwarded-for"] ?? request.socket.remoteAddress ?? "").split(",")[0].trim();
            if (!previous) {
                if ((usage.liveByOwner.get(owner) ?? 0) >= MAX_LIVE_PER_KEY) return send(429, { error: `Limit of ${MAX_LIVE_PER_KEY} live links reached; revoke some first.` });
                const day = `${ip}:${new Date().toISOString().slice(0, 10)}`;
                if ((usage.newByIp.get(day) ?? 0) >= MAX_NEW_PER_IP_PER_DAY) return send(429, { error: "Too many new links today from this network." });
                usage.newByIp.set(day, (usage.newByIp.get(day) ?? 0) + 1);
            }
            const envelopeBytes = typeof body.envelope === "string" ? Buffer.byteLength(body.envelope) : 0;
            const oldBytes = previous && envelopeBytes ? (await stat(blobPath(id)).catch(() => ({ size: 0 }))).size : 0;
            if (usage.bytes - oldBytes + envelopeBytes > maxStorageBytes) return send(507, { error: "The share service is out of storage." });
            const meta = {
                id,
                owner,
                audience: audience.kind === "emails" ? { kind: "emails", emails: audience.emails.map((email) => String(email).trim().toLowerCase()) } : { kind: audience.kind },
                expiresAt: body.expiresAt ?? null,
                title: String(body.title ?? previous?.title ?? "Pitch deck").slice(0, 120),
                views: previous?.views ?? 0,
                lastViewedAt: previous?.lastViewedAt ?? null,
                revokedAt: null,
                updatedAt: Date.now(),
            };
            if (typeof body.envelope === "string") {
                await writeFile(blobPath(id), body.envelope, { mode: 0o600 });
                usage.bytes += envelopeBytes - oldBytes;
            } else if (!previous) return send(400, { error: "envelope required" });
            await save(meta);
            if (!previous) usage.liveByOwner.set(owner, (usage.liveByOwner.get(owner) ?? 0) + 1);
            return send(200, { id, url: `${publicUrl}/s/${id}` });
        }
        if (request.method === "DELETE" && parts.length === 3) {
            const owner = publisher(request, url.pathname, await readBody(request, 1024));
            if (!owner) return send(401, { error: "unauthorized" });
            const meta = await load(id);
            if (!meta) return send(404, { error: "not found" });
            if (meta.owner !== owner) return send(403, { error: "This link belongs to another publisher." });
            if (!meta.revokedAt) usage.liveByOwner.set(owner, Math.max(0, (usage.liveByOwner.get(owner) ?? 1) - 1));
            usage.bytes -= (await stat(blobPath(id)).catch(() => ({ size: 0 }))).size;
            await save({ ...meta, revokedAt: Date.now() });
            await rm(blobPath(id), { force: true });
            for (const [key, session] of sessions) if (session.id === id) sessions.delete(key);
            return send(200, { revoked: true });
        }
        if (request.method === "GET" && parts[3] === "stats") {
            const owner = publisher(request, url.pathname, Buffer.alloc(0));
            if (!owner) return send(401, { error: "unauthorized" });
            const meta = await load(id);
            if (meta && meta.owner !== owner) return send(403, { error: "This link belongs to another publisher." });
            return meta ? send(200, { views: meta.views, lastViewedAt: meta.lastViewedAt, revoked: !!meta.revokedAt, expiresAt: meta.expiresAt }) : send(404, { error: "not found" });
        }

        // Viewer API (public).
        const meta = await load(id);
        if (request.method === "GET" && parts[3] === "meta") {
            if (!meta) return send(404, { error: "This link does not exist." });
            if (meta.revokedAt) return send(410, { error: "This link was revoked by the founder." });
            if (!live(meta)) return send(410, { error: "This link has expired." });
            return send(200, { title: meta.title, audience: meta.audience.kind, expiresAt: meta.expiresAt });
        }
        if (request.method === "POST" && parts[3] === "code") {
            const { email } = JSON.parse((await readBody(request, 4096)).toString("utf8"));
            const normalized = String(email ?? "").trim().toLowerCase();
            // Same answer whether or not the address is allowed, so the list can't be probed.
            if (live(meta) && meta.audience.kind === "emails" && meta.audience.emails.includes(normalized)) {
                const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
                codes.set(`${id}:${normalized}`, { hash: sha(code), expiresAt: Date.now() + CODE_TTL, tries: 0 });
                await deliver(normalized, code, id);
            }
            return send(200, { sent: true });
        }
        if (request.method === "POST" && parts[3] === "verify") {
            const { email, code } = JSON.parse((await readBody(request, 4096)).toString("utf8"));
            const key = `${id}:${String(email ?? "").trim().toLowerCase()}`;
            const entry = codes.get(key);
            if (!live(meta) || !entry || entry.expiresAt < Date.now() || ++entry.tries > 5 || entry.hash !== sha(String(code ?? ""))) return send(403, { error: "That code is not valid." });
            codes.delete(key);
            const access = randomBytes(24).toString("hex");
            sessions.set(access, { id, email: key.split(":")[1], expiresAt: Date.now() + TOKEN_TTL });
            return send(200, { access });
        }
        if (request.method === "GET" && parts[3] === "blob") {
            if (!live(meta)) return send(410, { error: "This link is no longer available." });
            if (meta.audience.kind === "emails") {
                const session = sessions.get(String(request.headers["x-share-access"] ?? ""));
                if (session?.id !== id || session.expiresAt < Date.now() || !meta.audience.emails.includes(session.email)) return send(403, { error: "Verify your email to view this deck." });
            }
            const envelope = await readFile(blobPath(id), "utf8").catch(() => null);
            if (!envelope) return send(410, { error: "This link is no longer available." });
            await save({ ...meta, views: meta.views + 1, lastViewedAt: Date.now() });
            return send(200, envelope);
        }
        return send(404, { error: "not found" });
    }

    const server = createServer((request, response) => {
        handle(request, response).catch((error) => {
            if (!response.headersSent) response.writeHead(error instanceof TooLarge ? 413 : 400, { "content-type": "application/json" }).end(JSON.stringify({ error: "bad request" }));
        });
    });
    await new Promise((resolve) => server.listen(port, host, resolve));
    const address = server.address();
    const base = publicUrl ?? `http://${host}:${address.port}`;
    publicUrl = base;
    return { url: base, close: () => new Promise((resolve) => server.close(resolve)) };
}

class TooLarge extends Error {}
async function readBody(request, max) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > max) throw new TooLarge();
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
const sha = (value) => createHash("sha256").update(value).digest("hex");

if (import.meta.url === `file://${process.argv[1]}`) {
    const service = await startShareService({
        port: Number(process.env.PORT ?? 8787),
        host: process.env.HOST ?? "127.0.0.1",
        dataDir: process.env.DATA_DIR ?? "./data",
        publicUrl: process.env.PUBLIC_URL,
        emailMode: process.env.EMAIL_MODE,
    });
    console.log(`Runway share service on ${service.url}`);
}
