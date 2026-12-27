import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { AuditEvent } from "@shared/domain";
import type { Vault } from "../dataroom/vault";
import type { DomainStore } from "./domain";

/**
 * A portable backup: every domain table plus the data room file contents, gzipped JSON sealed
 * with AES-256-GCM under a key scrypt-derived from a founder passphrase. It does not depend on
 * this Mac's Keychain, so it survives losing the installation key (ADR 0041).
 */
const MAGIC = Buffer.from("RUNWAYBK1");

export async function exportBackup(store: DomainStore, vault: Vault | null, passphrase: string): Promise<Buffer> {
    if (passphrase.length < 8) throw new Error("Use a passphrase of at least 8 characters.");
    const tables: Record<string, unknown[]> = {};
    const names = await store.query("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name");
    for (const row of names.rows) {
        const name = String(row.name);
        tables[name] = (await store.query(`select * from "${name.replaceAll('"', '""')}"`)).rows.map((value) => ({ ...value }));
    }
    const files: Record<string, string> = {};
    for (const row of tables.dataroom_files ?? []) {
        const data = JSON.parse(String((row as { data: string }).data)) as { blobs?: Record<string, string> };
        for (const blob of Object.values(data.blobs ?? {})) {
            if (vault && !(blob in files)) files[blob] = (await vault.get(blob)).toString("base64");
        }
    }
    const plain = gzipSync(JSON.stringify({ format: "runway-backup", version: 1, createdAt: Date.now(), tables, files }));
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", await derive(passphrase, salt), iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

/** Opens a backup; a wrong passphrase or any tampering fails the GCM tag check. */
export async function readBackup(file: Buffer, passphrase: string): Promise<{ createdAt: number; tables: Record<string, unknown[]>; files: Record<string, string> }> {
    if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("This is not a Switchyard backup.");
    let offset = MAGIC.length;
    const take = (n: number) => file.subarray(offset, (offset += n));
    const salt = take(16);
    const iv = take(12);
    const tag = take(16);
    const decipher = createDecipheriv("aes-256-gcm", await derive(passphrase, salt), iv);
    decipher.setAuthTag(tag);
    try {
        return JSON.parse(gunzipSync(Buffer.concat([decipher.update(file.subarray(offset)), decipher.final()])).toString("utf8"));
    } catch {
        throw new Error("The passphrase is wrong or the backup is damaged.");
    }
}

function derive(passphrase: string, salt: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => scrypt(passphrase.normalize("NFKC"), salt, 32, { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}

export function auditCsv(events: AuditEvent[]): string {
    const cell = (value: unknown) => {
        const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
        return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const rows = events.map((event) => [new Date(event.at).toISOString(), event.actor, event.action, event.entity, event.detail].map(cell).join(","));
    return `${["at", "actor", "action", "entity", "detail"].join(",")}\n${rows.join("\n")}\n`;
}
