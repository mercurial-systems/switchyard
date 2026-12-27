import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";

/**
 * The installation key that encrypts Switchyard's database. It is generated locally and stored only
 * as an OS-keychain-protected blob (Electron safeStorage); there is no plaintext fallback.
 * Losing the keychain entry means the data cannot be recovered.
 */
export async function installationKey(userData: string): Promise<string> {
    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("OS-backed encryption is unavailable, so Switchyard cannot protect your data at rest.");
    }
    const path = join(userData, "runway.key");
    try {
        return safeStorage.decryptString(await readFile(path));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Switchyard's encryption key could not be unlocked.", { cause: error });
    }
    const key = randomBytes(32).toString("hex");
    await writeFile(path, safeStorage.encryptString(key), { mode: 0o600, flag: "wx" });
    return key;
}
