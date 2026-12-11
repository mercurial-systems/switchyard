import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createRootContext } from "@steve.kite/stdlib";
import { afterEach, describe, expect, it } from "vitest";

import { acquireVerityHarnessStorageLock } from "../../sources/runtime/VerityHarnessStorageLock.js";

const createdDirectories = new Set<string>();

afterEach(async () => {
    await Promise.all(
        [...createdDirectories].map(async (directory) => {
            await rm(directory, { force: true, recursive: true });
        }),
    );
    createdDirectories.clear();
});

describe("acquireVerityHarnessStorageLock", () => {
    it("enforces one live owner and permits the next owner after release", async () => {
        const directory = await createTestDirectory();
        const path = join(directory, "agent.lock");
        const first = await acquireVerityHarnessStorageLock(path);

        await expect(acquireVerityHarnessStorageLock(path)).rejects.toThrow(
            /already owned by process/u,
        );

        await first.release(createRootContext());
        const second = await acquireVerityHarnessStorageLock(path);
        await second.release(createRootContext());
    });
});

async function createTestDirectory(): Promise<string> {
    const scratch = resolve(import.meta.dirname, "../../../.context");
    await mkdir(scratch, { recursive: true });
    const directory = await mkdtemp(join(scratch, "verity-harness-lock-"));
    createdDirectories.add(directory);
    return directory;
}
