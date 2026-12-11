import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createVerityCredentialFingerprint } from "../../sources/verity/credentials/createVerityCredentialFingerprint.js";
import {
    importVerityCredentials,
    inspectDaemonVerityCredentials,
    readExternalVerityCredentialFingerprint,
} from "../../sources/verity/credentials/importVerityCredentials.js";
import { parseVerityCredentials } from "../../sources/verity/credentials/parseVerityCredentials.js";

const temporaryDirectories: string[] = [];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map((directory) => rm(directory, { force: true, recursive: true })),
    );
});

async function createHome(prefix: string): Promise<{
    dataDirectory: string;
    home: string;
    sourceHome: string;
    targetHome: string;
}> {
    const root = await mkdtemp(join(tmpdir(), prefix));
    temporaryDirectories.push(root);
    const home = join(root, "home");
    const dataDirectory = join(home, ".verity-harness");
    const sourceHome = join(home, ".verity");
    await mkdir(sourceHome, { recursive: true });
    return { dataDirectory, home, sourceHome, targetHome: join(dataDirectory, "verity") };
}

// Neither the vendor relay nor the person's ~/.verity is a default in this build: tests that
// import name their own server and their own CLI home.
describe("importVerityCredentials", () => {
    it("imports current Verity Harness credentials and server settings", async () => {
        const { dataDirectory, home, sourceHome, targetHome } = await createHome("verity-import-");
        const source = {
            encryption: {
                machineKey: Buffer.alloc(32, 1).toString("base64"),
                publicKey: Buffer.alloc(32, 2).toString("base64"),
            },
            token: "verity-token",
        };
        await writeFile(join(sourceHome, "access.key"), JSON.stringify(source));
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ machineId: "machine-1", serverUrl: "https://verity.example" }),
        );

        const imported = await importVerityCredentials({
            dataDirectory,
            environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({
            credentialFingerprint: createVerityCredentialFingerprint(
                parseVerityCredentials(source).stored,
            ),
            imported: true,
            serverUrl: "https://verity.example",
        });
        expect(imported?.machineId).toMatch(uuidPattern);
        // Verity Harness's own machine id belongs to the CLI; this agent keeps its own.
        expect(imported?.machineId).not.toBe("machine-1");
        expect(JSON.parse(await readFile(join(targetHome, "machine.json"), "utf8"))).toEqual({
            id: imported?.machineId,
        });
        expect(await readFile(join(targetHome, "access.key"), "utf8")).toBe(
            `${JSON.stringify(source, null, 2)}\n`,
        );
        // Windows has no POSIX permission bits.
        if (process.platform !== "win32") {
            expect((await stat(targetHome)).mode & 0o777).toBe(0o700);
            expect((await stat(join(targetHome, "access.key"))).mode & 0o777).toBe(0o600);
            expect((await stat(join(targetHome, "machine.json"))).mode & 0o777).toBe(0o600);
        }
    });

    it("keeps a valid local copy when the Verity Harness source is malformed", async () => {
        const { dataDirectory, home, sourceHome, targetHome } =
            await createHome("verity-malformed-");
        await mkdir(targetHome, { recursive: true });
        await writeFile(join(sourceHome, "access.key"), "not-json");
        await writeFile(
            join(targetHome, "access.key"),
            JSON.stringify({ secret: Buffer.alloc(32, 3).toString("base64"), token: "existing" }),
        );

        const imported = await importVerityCredentials({
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://relay.example.test",
            },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({
            imported: false,
            serverUrl: "https://relay.example.test",
        });
        expect(imported?.credentials).toMatchObject({ token: "existing" });
    });

    it("keeps newer local credentials while still importing newer Verity Harness settings", async () => {
        const { dataDirectory, home, sourceHome, targetHome } = await createHome("verity-newest-");
        await mkdir(targetHome, { recursive: true });
        const sourceCredentialsPath = join(sourceHome, "access.key");
        const targetCredentialsPath = join(targetHome, "access.key");
        await writeFile(
            sourceCredentialsPath,
            JSON.stringify({ secret: Buffer.alloc(32, 1).toString("base64"), token: "older" }),
        );
        await writeFile(
            targetCredentialsPath,
            JSON.stringify({ secret: Buffer.alloc(32, 2).toString("base64"), token: "newer" }),
        );
        await utimes(sourceCredentialsPath, new Date(1_000), new Date(1_000));
        await utimes(targetCredentialsPath, new Date(2_000), new Date(2_000));
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://new-settings.example" }),
        );

        const imported = await importVerityCredentials({
            dataDirectory,
            environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({
            imported: false,
            serverUrl: "https://new-settings.example",
        });
        expect(imported?.credentials).toMatchObject({ token: "newer" });
    });

    it("keeps loading credentials when imported Verity Harness settings cannot be written", async () => {
        const { dataDirectory, home, sourceHome, targetHome } =
            await createHome("verity-settings-");
        await mkdir(targetHome, { recursive: true });
        await writeFile(
            join(targetHome, "access.key"),
            JSON.stringify({ secret: Buffer.alloc(32, 4).toString("base64"), token: "working" }),
        );
        const sourceSettingsPath = join(sourceHome, "settings.json");
        await writeFile(
            sourceSettingsPath,
            JSON.stringify({ serverUrl: "https://unwritable-settings.example" }),
        );
        // A directory where the settings file belongs makes the write fail.
        const targetSettingsPath = join(targetHome, "settings.json");
        await mkdir(targetSettingsPath);
        await utimes(targetSettingsPath, new Date(3_000), new Date(3_000));
        await utimes(sourceSettingsPath, new Date(4_000), new Date(4_000));

        const imported = await importVerityCredentials({
            dataDirectory,
            environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({
            imported: false,
            serverUrl: "https://unwritable-settings.example",
        });
        expect(imported?.credentials).toMatchObject({ token: "working" });
    });

    it("reports no connection when nothing is signed in", async () => {
        const { dataDirectory, home } = await createHome("verity-absent-");

        expect(
            await importVerityCredentials({
                dataDirectory,
                environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
                homeDirectory: home,
            }),
        ).toBeUndefined();
    });

    it("prefers the configured server over any stored setting", async () => {
        const { dataDirectory, home, sourceHome } = await createHome("verity-environment-");
        await writeFile(
            join(sourceHome, "access.key"),
            JSON.stringify({ secret: Buffer.alloc(32, 5).toString("base64"), token: "token" }),
        );
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://stored.example" }),
        );

        const imported = await importVerityCredentials({
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://configured.example/",
            },
            homeDirectory: home,
        });

        expect(imported?.serverUrl).toBe("https://configured.example");
    });

    it("uses distinct persistent machine identities for separate daemon sockets", async () => {
        const { dataDirectory, home, sourceHome } = await createHome("verity-scopes-");
        await writeFile(
            join(sourceHome, "access.key"),
            JSON.stringify({ secret: Buffer.alloc(32, 6).toString("base64"), token: "shared" }),
        );

        const first = await importVerityCredentials({
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://relay.example.test",
            },
            homeDirectory: home,
            machineScope: "/tmp/first.sock",
        });
        const second = await importVerityCredentials({
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://relay.example.test",
            },
            homeDirectory: home,
            machineScope: "/tmp/second.sock",
        });
        const restored = await importVerityCredentials({
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://relay.example.test",
            },
            homeDirectory: home,
            machineScope: "/tmp/first.sock",
        });

        expect(first?.machineId).toMatch(uuidPattern);
        expect(second?.machineId).toMatch(uuidPattern);
        expect(first?.machineId).toBe(restored?.machineId);
        expect(first?.machineId).not.toBe(second?.machineId);
    });

    it("loads daemon credentials and creates its machine identity without adopting external files", async () => {
        const { dataDirectory, home, sourceHome, targetHome } =
            await createHome("verity-no-adopt-");
        await mkdir(targetHome, { recursive: true });
        const source = { secret: Buffer.alloc(32, 13).toString("base64"), token: "external" };
        const target = { secret: Buffer.alloc(32, 14).toString("base64"), token: "paired" };
        const sourceCredentialsPath = join(sourceHome, "access.key");
        const targetCredentialsPath = join(targetHome, "access.key");
        await writeFile(sourceCredentialsPath, JSON.stringify(source));
        await writeFile(targetCredentialsPath, JSON.stringify(target));
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://external.example" }),
        );
        await writeFile(
            join(targetHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://paired.example" }),
        );
        await utimes(targetCredentialsPath, new Date(1_000), new Date(1_000));
        await utimes(
            sourceCredentialsPath,
            new Date(4_000_000_000_000),
            new Date(4_000_000_000_000),
        );

        const imported = await importVerityCredentials({
            adoptExternalCredentials: false,
            dataDirectory,
            environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({ imported: false, serverUrl: "https://paired.example" });
        expect(imported?.credentials).toMatchObject({ token: "paired" });
        expect(imported?.machineId).toMatch(uuidPattern);
        expect(await readFile(targetCredentialsPath, "utf8")).toBe(JSON.stringify(target));
        expect(JSON.parse(await readFile(join(targetHome, "machine.json"), "utf8"))).toEqual({
            id: imported?.machineId,
        });
    });

    it("skips an exact blocked external credential without overwriting or repointing a valid daemon copy", async () => {
        const { dataDirectory, home, sourceHome, targetHome } = await createHome("verity-blocked-");
        await mkdir(targetHome, { recursive: true });
        const source = { secret: Buffer.alloc(32, 7).toString("base64"), token: "blocked" };
        const target = { secret: Buffer.alloc(32, 8).toString("base64"), token: "allowed" };
        const sourcePath = join(sourceHome, "access.key");
        const targetPath = join(targetHome, "access.key");
        const sourceSettingsPath = join(sourceHome, "settings.json");
        await writeFile(sourcePath, JSON.stringify(source));
        await writeFile(targetPath, JSON.stringify(target));
        await writeFile(
            sourceSettingsPath,
            JSON.stringify({ serverUrl: "https://blocked.example" }),
        );
        await utimes(targetPath, new Date(1_000), new Date(1_000));
        await utimes(sourcePath, new Date(2_000), new Date(2_000));
        await utimes(sourceSettingsPath, new Date(2_000), new Date(2_000));
        const blocked = createVerityCredentialFingerprint(parseVerityCredentials(source).stored);

        const imported = await importVerityCredentials({
            blockedCredentialFingerprints: new Set([blocked]),
            dataDirectory,
            environment: {
                VERITY_HARNESS_HOME_DIR: join(home, ".verity"),
                VERITY_HARNESS_SERVER_URL: "https://relay.example.test",
            },
            homeDirectory: home,
        });

        expect(imported).toMatchObject({
            imported: false,
            serverUrl: "https://relay.example.test",
        });
        expect(imported?.credentials).toMatchObject({ token: "allowed" });
        expect(await readFile(targetPath, "utf8")).toBe(JSON.stringify(target));
        await expect(stat(join(targetHome, "settings.json"))).rejects.toMatchObject({
            code: "ENOENT",
        });
    });

    it("returns no configuration for an exact blocked daemon credential", async () => {
        const { dataDirectory, home, targetHome } = await createHome("verity-target-blocked-");
        await mkdir(targetHome, { recursive: true });
        const target = { secret: Buffer.alloc(32, 9).toString("base64"), token: "blocked" };
        await writeFile(join(targetHome, "access.key"), JSON.stringify(target));
        const blocked = createVerityCredentialFingerprint(parseVerityCredentials(target).stored);

        await expect(
            importVerityCredentials({
                blockedCredentialFingerprints: new Set([blocked]),
                dataDirectory,
                environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
                homeDirectory: home,
            }),
        ).resolves.toBeUndefined();
    });

    it("inspects daemon credentials without reading or copying the external Verity Harness installation", async () => {
        const { dataDirectory, sourceHome, targetHome } = await createHome("verity-inspect-");
        await mkdir(targetHome, { recursive: true });
        const source = { secret: Buffer.alloc(32, 10).toString("base64"), token: "external" };
        const target = { secret: Buffer.alloc(32, 11).toString("base64"), token: "daemon" };
        await writeFile(join(sourceHome, "access.key"), JSON.stringify(source));
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://external.example" }),
        );
        await writeFile(join(targetHome, "access.key"), JSON.stringify(target));
        await writeFile(
            join(targetHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://daemon.example" }),
        );

        const inspected = await inspectDaemonVerityCredentials({ dataDirectory, environment: {} });

        expect(inspected).toMatchObject({
            credentialFingerprint: createVerityCredentialFingerprint(
                parseVerityCredentials(target).stored,
            ),
            imported: false,
            serverUrl: "https://daemon.example",
        });
        expect(inspected?.credentials).toMatchObject({ token: "daemon" });
        expect(inspected?.machineId).toBeUndefined();
        await expect(stat(join(targetHome, "machine.json"))).rejects.toMatchObject({
            code: "ENOENT",
        });
        expect(await readFile(join(targetHome, "access.key"), "utf8")).toBe(JSON.stringify(target));
    });

    it("reads only the external credential fingerprint for rejection tombstoning", async () => {
        const { home, sourceHome } = await createHome("verity-source-fingerprint-");
        const source = { secret: Buffer.alloc(32, 12).toString("base64"), token: "external" };
        await writeFile(join(sourceHome, "access.key"), JSON.stringify(source));

        await expect(
            readExternalVerityCredentialFingerprint({
                environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
                homeDirectory: home,
            }),
        ).resolves.toBe(createVerityCredentialFingerprint(parseVerityCredentials(source).stored));
    });
});
