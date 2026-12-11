import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveVerityConnectionTarget } from "../../sources/verity/index.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        temporaryDirectories.splice(0).map(async (directory) => {
            await rm(directory, { force: true, recursive: true });
        }),
    );
});

describe("resolveVerityConnectionTarget", () => {
    it("uses Verity Harness CLI server settings before credentials exist", async () => {
        const root = await mkdtemp(join(tmpdir(), "verity-target-"));
        temporaryDirectories.push(root);
        const home = join(root, "home");
        const sourceHome = join(home, ".verity");
        const dataDirectory = join(home, ".verity-harness");
        await mkdir(sourceHome, { recursive: true });
        await writeFile(
            join(sourceHome, "settings.json"),
            JSON.stringify({ serverUrl: "https://verity.example/" }),
        );

        await expect(
            resolveVerityConnectionTarget({
                dataDirectory,
                environment: { VERITY_HARNESS_HOME_DIR: join(home, ".verity") },
                homeDirectory: home,
            }),
        ).resolves.toEqual({
            credentialsPath: join(dataDirectory, "verity", "access.key"),
            serverUrl: "https://verity.example",
            settingsPath: join(dataDirectory, "verity", "settings.json"),
        });
    });
});
