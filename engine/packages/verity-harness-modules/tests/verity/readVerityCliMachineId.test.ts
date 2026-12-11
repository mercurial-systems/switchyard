import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { readVerityCliMachineId } from "../../sources/verity/credentials/readVerityCliMachineId.js";
import type { VerityCredentials } from "../../sources/verity/VerityCredentials.js";

const directories: string[] = [];

afterEach(async () => {
    await Promise.all(
        directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
    );
});

async function verityHome(settings?: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "verity-cli-"));
    directories.push(directory);
    if (settings !== undefined) await writeFile(join(directory, "settings.json"), settings);
    return directory;
}

it("names the machine Verity Harness CLI registered from the same home", async () => {
    const home = await verityHome(JSON.stringify({ machineId: "cli-1", schemaVersion: 2 }));
    expect(await readVerityCliMachineId(home)).toBe("cli-1");
});

it("says nothing when no Verity Harness CLI is installed beside this daemon", async () => {
    expect(await readVerityCliMachineId(await verityHome())).toBeUndefined();
});

it("says nothing rather than guessing at settings it cannot read", async () => {
    expect(await readVerityCliMachineId(await verityHome("{ not json"))).toBeUndefined();
    expect(await readVerityCliMachineId(await verityHome("[]"))).toBeUndefined();
    expect(await readVerityCliMachineId(await verityHome('{"machineId":""}'))).toBeUndefined();
    expect(await readVerityCliMachineId(await verityHome('{"machineId":7}'))).toBeUndefined();
});

it("only associates a live CLI home using the same V2 account and server", async () => {
    const publicKey = Buffer.alloc(32, 7);
    const credentials: VerityCredentials = {
        token: "agent-token",
        encryption: { type: "dataKey", publicKey, machineKey: Buffer.alloc(32, 8) },
    };
    const home = await verityHome(
        JSON.stringify({ machineId: "cli", serverUrl: "https://verity.example" }),
    );
    const cli = {
        token: "different-token-same-account",
        encryption: {
            publicKey: publicKey.toString("base64"),
            machineKey: Buffer.alloc(32, 9).toString("base64"),
        },
    };
    await writeFile(join(home, "access.key"), JSON.stringify(cli));
    expect(
        await readVerityCliMachineId(home, { credentials, serverUrl: "https://verity.example/" }),
    ).toBe("cli");
    expect(
        await readVerityCliMachineId(home, { credentials, serverUrl: "https://other.example" }),
    ).toBeUndefined();
    cli.encryption.publicKey = Buffer.alloc(32, 10).toString("base64");
    await writeFile(join(home, "access.key"), JSON.stringify(cli));
    expect(
        await readVerityCliMachineId(home, { credentials, serverUrl: "https://verity.example" }),
    ).toBeUndefined();
});
