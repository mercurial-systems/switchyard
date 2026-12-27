import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const MAGIC = Buffer.from("RWV1");
const BLOB_ID = /^[a-f0-9]{32}$/;

/**
 * Encrypted file vault. Each blob has its own random AES-256-GCM data key, wrapped by a key derived
 * from the installation key; the blob id is bound into both ciphertexts so blobs cannot be swapped.
 * On disk a blob is `RWV1 | wrapIv | wrapTag | wrappedKey | iv | tag | ciphertext` under a random
 * name: no file names, folders or plaintext ever touch the disk.
 */
export class Vault {
    private readonly kek: Buffer;

    constructor(private readonly root: string, installationKey: string) {
        this.kek = Buffer.from(hkdfSync("sha256", Buffer.from(installationKey, "utf8"), Buffer.alloc(0), "runway/vault/kek/v1", 32));
    }

    async put(bytes: Uint8Array): Promise<string> {
        const id = randomBytes(16).toString("hex");
        const dataKey = randomBytes(32);
        const wrapIv = randomBytes(12);
        const wrap = createCipheriv("aes-256-gcm", this.kek, wrapIv);
        wrap.setAAD(Buffer.from(id));
        const wrapped = Buffer.concat([wrap.update(dataKey), wrap.final()]);
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
        cipher.setAAD(Buffer.from(id));
        const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
        const path = await this.path(id, true);
        const file = await open(path, "wx", 0o600);
        try {
            await file.writeFile(Buffer.concat([MAGIC, wrapIv, wrap.getAuthTag(), wrapped, iv, cipher.getAuthTag(), body]));
        } finally {
            await file.close();
        }
        return id;
    }

    async get(id: string): Promise<Buffer> {
        const blob = await readFile(await this.path(id));
        if (blob.length < 4 + 12 + 16 + 32 + 12 + 16 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error("Not a Switchyard vault file.");
        let at = 4;
        const take = (n: number) => blob.subarray(at, (at += n));
        const wrapIv = take(12), wrapTag = take(16), wrapped = take(32), iv = take(12), tag = take(16), body = blob.subarray(at);
        try {
            const unwrap = createDecipheriv("aes-256-gcm", this.kek, wrapIv);
            unwrap.setAAD(Buffer.from(id));
            unwrap.setAuthTag(wrapTag);
            const dataKey = Buffer.concat([unwrap.update(wrapped), unwrap.final()]);
            const decipher = createDecipheriv("aes-256-gcm", dataKey, iv);
            decipher.setAAD(Buffer.from(id));
            decipher.setAuthTag(tag);
            return Buffer.concat([decipher.update(body), decipher.final()]);
        } catch {
            throw new Error("This vault file could not be decrypted (wrong key or the file was altered).");
        }
    }

    async remove(id: string): Promise<void> {
        await rm(await this.path(id), { force: true });
    }

    /**
     * The only way to turn a blob id into a path: the id must be a random hex name, the vault root
     * must be a real directory (not a symlink), and the blob must resolve inside it and not be a link.
     */
    async path(id: string, creating = false): Promise<string> {
        if (!BLOB_ID.test(id)) throw new Error("Invalid vault file reference.");
        await mkdir(this.root, { recursive: true, mode: 0o700 });
        const rootStat = await lstat(this.root);
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("The vault folder is not a plain directory.");
        const realRoot = await realpath(this.root);
        const path = join(realRoot, `${id}.rwv`);
        if (dirname(resolve(path)) !== realRoot) throw new Error("Vault path escapes the vault.");
        if (!creating) {
            const stat = await lstat(path);
            if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("Vault file is not a regular file.");
            if (dirname(await realpath(path)) !== realRoot) throw new Error("Vault path escapes the vault.");
        }
        return path;
    }
}
