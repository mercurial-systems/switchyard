import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { saveVerityPairingCredentials } from "../../sources/verity/credentials/saveVerityPairingCredentials.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map(async (directory) => await rm(directory, { force: true, recursive: true })),
    );
});

describe("saveVerityPairingCredentials", () => {
    it("preserves settings, records the issuing server, and protects both files", async () => {
        const directory = await mkdtemp(join(tmpdir(), "verity-pairing-save-"));
        temporaryDirectories.push(directory);
        const settingsPath = join(directory, "settings.json");
        const credentialsPath = join(directory, "access.key");
        await mkdir(directory, { recursive: true });
        await writeFile(settingsPath, JSON.stringify({ machineId: "phone-machine" }));

        await saveVerityPairingCredentials(
            {
                credentialsPath,
                serverUrl: "https://verity.example",
                settingsPath,
            },
            { secret: Buffer.alloc(32, 7).toString("base64"), token: "verity-token" },
        );

        await expect(readJson(settingsPath)).resolves.toEqual({
            machineId: "phone-machine",
            serverUrl: "https://verity.example",
        });
        await expect(readJson(credentialsPath)).resolves.toEqual({
            secret: Buffer.alloc(32, 7).toString("base64"),
            token: "verity-token",
        });
        // Windows has no POSIX permission bits.
        if (process.platform !== "win32") {
            expect((await stat(settingsPath)).mode & 0o777).toBe(0o600);
            expect((await stat(credentialsPath)).mode & 0o777).toBe(0o600);
        }
    });
});

async function readJson(path: string): Promise<unknown> {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
}
