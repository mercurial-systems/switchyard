import { chmod, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { syncVerityHarnessDocs } from "../../sources/documentation/syncVerityHarnessDocs.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
    await Promise.all(
        temporaryDirectories
            .splice(0)
            .map(async (path) => await rm(path, { force: true, recursive: true })),
    );
});

async function temporaryDirectory(name: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), name));
    temporaryDirectories.push(directory);
    return directory;
}

describe("syncVerityHarnessDocs", () => {
    it("extracts the packaged documentation into the Verity Harness home", async () => {
        const root = await temporaryDirectory("verity-harness-docs-");
        const source = join(root, "packaged-docs");
        const verityHome = join(root, ".verity");
        await mkdir(join(source, "guides"), { recursive: true });
        await writeFile(join(source, "README.md"), "# Verity Harness\n", "utf8");
        await writeFile(join(source, "guides", "workspaces.md"), "# Workspaces\n", "utf8");

        await syncVerityHarnessDocs(verityHome, source);

        await expect(readFile(join(verityHome, "docs", "README.md"), "utf8")).resolves.toBe(
            "# Verity Harness\n",
        );
        await expect(
            readFile(join(verityHome, "docs", "guides", "workspaces.md"), "utf8"),
        ).resolves.toBe("# Workspaces\n");
        expect((await lstat(join(verityHome, "docs", "README.md"))).mode & 0o222).toBe(0);
    });

    it("replaces read-only documentation on repeated startup", async () => {
        const root = await temporaryDirectory("verity-harness-docs-restart-");
        const source = join(root, "packaged-docs");
        const verityHome = join(root, ".verity");
        await mkdir(source, { recursive: true });
        await writeFile(join(source, "README.md"), "first release\n");
        await syncVerityHarnessDocs(verityHome, source);
        await writeFile(join(source, "README.md"), "second release\n");
        await syncVerityHarnessDocs(verityHome, source);
        await syncVerityHarnessDocs(verityHome, source);
        await expect(readFile(join(verityHome, "docs", "README.md"), "utf8")).resolves.toBe(
            "second release\n",
        );
        expect((await lstat(join(verityHome, "docs", "README.md"))).mode & 0o222).toBe(0);
    });

    it("restores shipped files to their current contents on every startup", async () => {
        const root = await temporaryDirectory("verity-harness-docs-update-");
        const source = join(root, "packaged-docs");
        const verityHome = join(root, ".verity");
        await mkdir(source, { recursive: true });
        await writeFile(join(source, "README.md"), "first release\n", "utf8");
        await syncVerityHarnessDocs(verityHome, source);

        await chmod(join(verityHome, "docs", "README.md"), 0o600);
        await writeFile(join(verityHome, "docs", "README.md"), "locally changed\n", "utf8");
        await writeFile(join(source, "README.md"), "second release\n", "utf8");

        await syncVerityHarnessDocs(verityHome, source);

        await expect(readFile(join(verityHome, "docs", "README.md"), "utf8")).resolves.toBe(
            "second release\n",
        );
        expect((await lstat(join(verityHome, "docs", "README.md"))).mode & 0o222).toBe(0);
    });

    it("does not follow a symlink placed at the managed documentation directory", async () => {
        const root = await temporaryDirectory("verity-harness-docs-symlink-");
        const source = join(root, "packaged-docs");
        const verityHome = join(root, ".verity");
        const outside = join(root, "outside");
        await mkdir(source, { recursive: true });
        await mkdir(verityHome, { recursive: true });
        await mkdir(outside, { recursive: true });
        await writeFile(join(source, "README.md"), "shipped\n", "utf8");
        await import("node:fs/promises").then(
            async ({ symlink }) =>
                await symlink(
                    outside,
                    join(verityHome, "docs"),
                    process.platform === "win32" ? "junction" : "dir",
                ),
        );

        await expect(syncVerityHarnessDocs(verityHome, source)).rejects.toThrow(
            "documentation directory is unsafe",
        );
        await expect(readFile(join(outside, "README.md"), "utf8")).rejects.toMatchObject({
            code: "ENOENT",
        });
    });

    it("does not follow a symlink nested inside the managed documentation directory", async () => {
        const root = await temporaryDirectory("verity-harness-docs-nested-symlink-");
        const source = join(root, "packaged-docs");
        const verityHome = join(root, ".verity");
        const outside = join(root, "outside");
        await mkdir(join(source, "guides"), { recursive: true });
        await mkdir(join(verityHome, "docs"), { recursive: true });
        await mkdir(outside, { recursive: true });
        await writeFile(join(source, "guides", "workspaces.md"), "shipped\n", "utf8");
        await import("node:fs/promises").then(
            async ({ symlink }) =>
                await symlink(
                    outside,
                    join(verityHome, "docs", "guides"),
                    process.platform === "win32" ? "junction" : "dir",
                ),
        );

        await expect(syncVerityHarnessDocs(verityHome, source)).rejects.toThrow(
            "documentation directory is unsafe",
        );
        await expect(readFile(join(outside, "workspaces.md"), "utf8")).rejects.toMatchObject({
            code: "ENOENT",
        });
    });
});
