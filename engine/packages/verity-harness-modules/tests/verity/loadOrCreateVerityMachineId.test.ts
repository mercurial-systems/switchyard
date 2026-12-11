import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import {
    loadOrCreateVerityMachineId,
    replaceVerityMachineId,
} from "../../sources/verity/credentials/loadOrCreateVerityMachineId.js";

const directories: string[] = [];

afterEach(async () => {
    await Promise.all(
        directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
    );
});

it("keeps one persistent machine identity", async () => {
    const directory = await mkdtemp(join(tmpdir(), "verity-machine-"));
    directories.push(directory);
    const path = join(directory, "verity", "machine.json");

    expect(await loadOrCreateVerityMachineId(path, () => "machine-1")).toBe("machine-1");
    expect(await loadOrCreateVerityMachineId(path, () => "machine-2")).toBe("machine-1");
});

it("replaces only the identity Verity Harness refused", async () => {
    const directory = await mkdtemp(join(tmpdir(), "verity-machine-replace-"));
    directories.push(directory);
    const path = join(directory, "verity", "machine.json");
    await loadOrCreateVerityMachineId(path, () => "machine-1");

    expect(await replaceVerityMachineId(path, "machine-1", () => "machine-2")).toBe("machine-2");
    // Another daemon already replaced it; a late refusal of the old identity keeps the new one.
    expect(await replaceVerityMachineId(path, "machine-1", () => "machine-3")).toBe("machine-2");
    expect(await loadOrCreateVerityMachineId(path, () => "machine-4")).toBe("machine-2");
});

it("returns the persisted winner when daemons create the identity concurrently", async () => {
    const directory = await mkdtemp(join(tmpdir(), "verity-machine-race-"));
    directories.push(directory);
    const path = join(directory, "verity", "machine.json");

    const identities = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
            loadOrCreateVerityMachineId(path, () => `machine-${String(index)}`),
        ),
    );

    expect(new Set(identities).size).toBe(1);
    expect(identities[0]).toMatch(/^machine-/u);
});
