import { createHash, randomUUID } from "node:crypto";
import type { Transaction } from "@libsql/client";
import { z } from "zod";
import { dataroomFolderSchema, fileNameSchema, MAX_DATAROOM_BYTES, type DataroomFile, type DataroomFolder, type DataroomPreview, type DataroomShare, type DataroomSnapshot } from "@shared/dataroom";
import type { Actor, Approval } from "@shared/domain";
import { audit, type DomainStore } from "../store/domain";
import { extractText, mimeFor } from "./extract";
import type { Vault } from "./vault";

/** Set by the app once the installation key is unlocked; MCP tools and IPC use it. */
export const dataroomHost: { vault: Vault | null; readExport: ((name: string) => Promise<Buffer>) | null } = { vault: null, readExport: null };

export function vaultOf(): Vault {
    if (!dataroomHost.vault) throw new Error("The data room is not available yet.");
    return dataroomHost.vault;
}

interface FileRow extends DataroomFile {
    blobs: Record<number, string>;
    deletedAt: number | null;
}

const recipientSchema = z.string().trim().min(3).max(300);

/** A data room approval payload carries this key; deck share payloads carry `shareId`. */
export interface DataroomSharePayload {
    dataroomShareId: string;
    fileId: string;
    file: string;
    folder: DataroomFolder;
    version: number;
    sha256: string;
    size: number;
    recipient: string;
    note: string | null;
}

export async function dataroomSnapshot(store: DomainStore): Promise<DataroomSnapshot> {
    return { files: await listFiles(store), shares: await listShares(store) };
}

export async function listFiles(store: DomainStore): Promise<DataroomFile[]> {
    const rows = await store.query("select data from dataroom_files where deleted_at is null order by updated_at desc");
    return rows.rows.map((row) => publicFile(JSON.parse(String(row.data)) as FileRow));
}

export async function listShares(store: DomainStore, fileId?: string): Promise<DataroomShare[]> {
    const rows = fileId
        ? await store.query("select data from dataroom_shares where file_id = ? order by created_at desc", [fileId])
        : await store.query("select data from dataroom_shares order by created_at desc limit 500");
    return rows.rows.map((row) => JSON.parse(String(row.data)) as DataroomShare);
}

export async function getFile(store: DomainStore, id: string): Promise<DataroomFile> {
    return publicFile(await fileRow(store, id));
}

/**
 * Adds a file, or a new version when a live file with the same folder and name exists. The bytes
 * are encrypted into the vault before the row commits; a failed commit removes the orphan blob.
 */
export async function addFile(store: DomainStore, vault: Vault, input: { folder: DataroomFolder; name: string; bytes: Uint8Array; origin: DataroomFile["origin"] }, actor: Actor): Promise<DataroomFile> {
    const folder = dataroomFolderSchema.parse(input.folder);
    const name = fileNameSchema.parse(input.name);
    if (input.bytes.length > MAX_DATAROOM_BYTES) throw new Error("Files in the data room are limited to 50 MB.");
    const blob = await vault.put(input.bytes);
    try {
        const file = await store.transaction(async (tx) => {
            const existing = await tx.execute({ sql: "select data from dataroom_files where folder = ? and name_key = ? and deleted_at is null", args: [folder, name.toLowerCase()] });
            const current = existing.rows[0] ? (JSON.parse(String(existing.rows[0].data)) as FileRow) : null;
            const next = withVersion(current ?? newRow(folder, name, input.origin, actor), blob, input.bytes, name, actor);
            await putRow(tx, next);
            await audit(tx, actor, current ? "dataroom.version" : "dataroom.add", `dataroom:${next.id}`, { folder, name, version: next.version, sha256: next.sha256, size: next.size, origin: input.origin });
            return next;
        });
        await emit(store);
        return publicFile(file);
    } catch (error) {
        await vault.remove(blob).catch(() => undefined);
        throw error;
    }
}

export async function replaceFile(store: DomainStore, vault: Vault, id: string, bytes: Uint8Array, actor: Actor): Promise<DataroomFile> {
    if (bytes.length > MAX_DATAROOM_BYTES) throw new Error("Files in the data room are limited to 50 MB.");
    const blob = await vault.put(bytes);
    try {
        const file = await store.transaction(async (tx) => {
            const next = withVersion(await fileRow(tx, id), blob, bytes, null, actor);
            await putRow(tx, next);
            await audit(tx, actor, "dataroom.version", `dataroom:${id}`, { version: next.version, sha256: next.sha256, size: next.size });
            return next;
        });
        await emit(store);
        return publicFile(file);
    } catch (error) {
        await vault.remove(blob).catch(() => undefined);
        throw error;
    }
}

export async function renameFile(store: DomainStore, id: string, name: string, actor: Actor): Promise<DataroomFile> {
    const clean = fileNameSchema.parse(name);
    return await patchRow(store, id, actor, "dataroom.rename", (row) => ({ ...row, name: clean, mime: mimeFor(clean) }), { name: clean });
}

export async function moveFile(store: DomainStore, id: string, folder: DataroomFolder, actor: Actor): Promise<DataroomFile> {
    const target = dataroomFolderSchema.parse(folder);
    return await patchRow(store, id, actor, "dataroom.move", (row) => ({ ...row, folder: target }), { folder: target });
}

/** Founder-only: shreds every version's blob; the ledger keeps the record of what was shared. */
export async function deleteFile(store: DomainStore, vault: Vault, id: string): Promise<void> {
    const row = await store.transaction(async (tx) => {
        const current = await fileRow(tx, id);
        const next: FileRow = { ...current, deletedAt: Date.now(), blobs: {} };
        await putRow(tx, next);
        await audit(tx, "founder", "dataroom.delete", `dataroom:${id}`, { name: current.name, versions: current.version });
        return current;
    });
    for (const blob of Object.values(row.blobs)) await vault.remove(blob).catch((error: unknown) => console.error("Could not remove a vault blob", error));
    await emit(store);
}

export async function readBytes(store: DomainStore, vault: Vault, id: string, version?: number): Promise<{ file: DataroomFile; version: number; bytes: Buffer }> {
    const row = await fileRow(store, id);
    const wanted = version ?? row.version;
    const blob = row.blobs[wanted];
    if (!blob) throw new Error(`Version ${wanted} of “${row.name}” does not exist.`);
    const bytes = await vault.get(blob);
    const sha = sha256(bytes);
    const expected = row.versions.find((v) => v.version === wanted)?.sha256;
    if (sha !== expected) throw new Error(`“${row.name}” v${wanted} does not match its recorded checksum.`);
    return { file: publicFile(row), version: wanted, bytes };
}

export async function readText(store: DomainStore, vault: Vault, id: string, version?: number): Promise<{ file: DataroomFile; version: number; text: string | null; note?: string }> {
    const { file, version: v, bytes } = await readBytes(store, vault, id, version);
    const text = extractText(file.name, bytes);
    return { file, version: v, text, ...(text === null ? { note: `Switchyard can't extract text from ${file.mime} locally.` } : text.trim() === "" ? { note: "No text found (it may be scanned or image-only)." } : {}) };
}

export async function previewFile(store: DomainStore, vault: Vault, id: string): Promise<DataroomPreview> {
    const { file, bytes } = await readBytes(store, vault, id);
    if (file.mime.startsWith("image/") && file.mime !== "image/svg+xml") return { mime: file.mime, kind: "image", data: new Uint8Array(bytes), text: null };
    if (file.mime === "application/pdf") return { mime: file.mime, kind: "pdf", data: new Uint8Array(bytes), text: extractText(file.name, bytes) };
    const text = extractText(file.name, bytes);
    return { mime: file.mime, kind: text === null ? "none" : "text", data: null, text };
}

// ── Sharing ────────────────────────────────────────────────────────────────

/** Asks the founder to approve sharing one exact version with one recipient. Never shares inline. */
export async function requestShare(store: DomainStore, input: { fileId: string; recipient: string; note?: string | null }, actor: Actor, sessionId: string | null): Promise<DataroomShare> {
    const recipient = recipientSchema.parse(input.recipient);
    const row = await fileRow(store, input.fileId);
    const share: DataroomShare = {
        id: randomUUID().replaceAll("-", "").slice(0, 16),
        fileId: row.id, fileName: row.name, version: row.version, sha256: row.sha256, recipient,
        via: "approval", approvalId: null, status: "pending", note: input.note?.trim() || null, requestedBy: actor, at: Date.now(), decidedAt: null,
    };
    const payload: DataroomSharePayload = { dataroomShareId: share.id, fileId: row.id, file: row.name, folder: row.folder, version: row.version, sha256: row.sha256, size: row.size, recipient, note: share.note };
    const approval = await store.createApproval({
        kind: "share",
        target: recipient,
        summary: `Share “${row.name}” (v${row.version}) with ${recipient}`,
        payload,
        riskNotes: [`Data room file from ${row.folder}. Approving records the share in the ledger; Switchyard does not send it — you deliver it (Save copy) or the agent attaches it to an approved form.`],
        sessionId,
    }, actor);
    const linked = { ...share, approvalId: approval.id };
    await store.transaction(async (tx) => {
        await putShare(tx, linked);
        await audit(tx, actor, "dataroom.share_request", `dataroom:${row.id}`, { shareId: share.id, approvalId: approval.id, recipient, version: row.version });
    });
    await emit(store);
    return linked;
}

export function isDataroomShare(approval: Approval): boolean {
    return approval.kind === "share" && typeof (approval.payload as { dataroomShareId?: unknown } | null)?.dataroomShareId === "string";
}

/** Settles the ledger row for a decided data room share approval (the approved payload is the truth). */
export async function onDataroomShareDecision(store: DomainStore, approval: Approval): Promise<void> {
    if (!isDataroomShare(approval) || (approval.status !== "approved" && approval.status !== "rejected")) return;
    const payload = approval.payload as DataroomSharePayload;
    const decided = await store.transaction(async (tx) => {
        const rows = await tx.execute({ sql: "select data from dataroom_shares where id = ?", args: [payload.dataroomShareId] });
        if (!rows.rows[0]) return null;
        const share = JSON.parse(String(rows.rows[0].data)) as DataroomShare;
        if (share.approvalId !== approval.id || share.status !== "pending") return null;
        const next: DataroomShare = { ...share, status: approval.status === "approved" ? "approved" : "rejected", recipient: recipientSchema.catch(share.recipient).parse(payload.recipient), note: approval.note ?? share.note, decidedAt: Date.now() };
        await putShare(tx, next);
        await audit(tx, "founder", `dataroom.share_${next.status}`, `dataroom:${share.fileId}`, { shareId: share.id, approvalId: approval.id, recipient: next.recipient, version: share.version });
        return next;
    });
    if (!decided) return;
    if (decided.status === "approved") await store.finishApproval(approval.id, approval.payloadHash, "succeeded", { recorded: "share ledger", recipient: decided.recipient, version: decided.version });
    await emit(store);
}

export interface UploadRecord {
    fileId: string;
    file: string;
    version: number;
    sha256: string;
    field: string;
}

/** After an approved submit really went out, every attached data room file becomes a ledger entry. */
export async function recordUploadShares(store: DomainStore, approval: Approval): Promise<void> {
    const payload = approval.payload as { url?: string; uploads?: UploadRecord[] } | null;
    if (approval.kind !== "submit" || approval.status !== "succeeded" || !payload?.uploads?.length) return;
    const recipient = (() => { try { return new URL(payload.url ?? "").host; } catch { return payload.url ?? "unknown site"; } })();
    await store.transaction(async (tx) => {
        for (const upload of payload.uploads!) {
            const share: DataroomShare = {
                id: randomUUID().replaceAll("-", "").slice(0, 16), fileId: upload.fileId, fileName: upload.file, version: upload.version, sha256: upload.sha256,
                recipient, via: "browser_upload", approvalId: approval.id, status: "shared", note: `Uploaded in “${upload.field}” on ${payload.url}`, requestedBy: approval.resolvedBy ?? "founder", at: Date.now(), decidedAt: approval.resolvedAt,
            };
            await putShare(tx, share);
            await audit(tx, "founder", "dataroom.share_uploaded", `dataroom:${upload.fileId}`, { shareId: share.id, approvalId: approval.id, recipient, version: upload.version });
        }
    });
    await emit(store);
}

// ── Internals ──────────────────────────────────────────────────────────────

function newRow(folder: DataroomFolder, name: string, origin: DataroomFile["origin"], actor: Actor): FileRow {
    const now = Date.now();
    return { id: randomUUID().replaceAll("-", "").slice(0, 16), folder, name, mime: mimeFor(name), size: 0, version: 0, sha256: "", origin, createdAt: now, updatedAt: now, updatedBy: actor, versions: [], blobs: {}, deletedAt: null };
}

function withVersion(row: FileRow, blob: string, bytes: Uint8Array, name: string | null, actor: Actor): FileRow {
    const version = row.version + 1;
    const sha = sha256(bytes);
    const mime = mimeFor(name ?? row.name);
    return {
        ...row, name: name ?? row.name, mime, size: bytes.length, version, sha256: sha, updatedAt: Date.now(), updatedBy: actor,
        versions: [...row.versions, { version, size: bytes.length, sha256: sha, mime, actor, createdAt: Date.now() }],
        blobs: { ...row.blobs, [version]: blob },
    };
}

async function patchRow(store: DomainStore, id: string, actor: Actor, action: string, change: (row: FileRow) => FileRow, detail: unknown): Promise<DataroomFile> {
    const file = await store.transaction(async (tx) => {
        const next = { ...change(await fileRow(tx, id)), updatedAt: Date.now(), updatedBy: actor };
        const clash = await tx.execute({ sql: "select id from dataroom_files where folder = ? and name_key = ? and deleted_at is null and id != ?", args: [next.folder, next.name.toLowerCase(), id] });
        if (clash.rows.length) throw new Error(`${next.folder} already has a file called “${next.name}”.`);
        await putRow(tx, next);
        await audit(tx, actor, action, `dataroom:${id}`, detail);
        return next;
    });
    await emit(store);
    return publicFile(file);
}

async function fileRow(executor: Pick<Transaction, "execute"> | DomainStore, id: string): Promise<FileRow> {
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error(`No data room file with id ${id}. Use dataroom_list for ids.`);
    const rows = "query" in executor
        ? await executor.query("select data from dataroom_files where id = ? and deleted_at is null", [id])
        : await executor.execute({ sql: "select data from dataroom_files where id = ? and deleted_at is null", args: [id] });
    if (!rows.rows[0]) throw new Error(`No data room file with id ${id}. Use dataroom_list for ids.`);
    return JSON.parse(String(rows.rows[0].data)) as FileRow;
}

async function putRow(tx: Transaction, row: FileRow): Promise<void> {
    await tx.execute({
        sql: "insert into dataroom_files (id, folder, name_key, data, updated_at, deleted_at) values (?, ?, ?, ?, ?, ?) on conflict(id) do update set folder = excluded.folder, name_key = excluded.name_key, data = excluded.data, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at",
        args: [row.id, row.folder, row.name.toLowerCase(), JSON.stringify(row), row.updatedAt, row.deletedAt],
    });
}

async function putShare(tx: Transaction, share: DataroomShare): Promise<void> {
    await tx.execute({ sql: "insert into dataroom_shares (id, file_id, data, created_at) values (?, ?, ?, ?) on conflict(id) do update set data = excluded.data", args: [share.id, share.fileId, JSON.stringify(share), share.at] });
}

function publicFile(row: FileRow): DataroomFile {
    const { blobs: _blobs, deletedAt: _deleted, ...file } = row;
    return file;
}

async function emit(store: DomainStore): Promise<void> {
    store.emit({ type: "dataroom", snapshot: await dataroomSnapshot(store) });
}

export function sha256(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
}
