import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ConfigModule } from "../../sources/config/index.js";
import {
    harnessSocketPath,
    harnessStateHome,
    resolveHarnessHome,
} from "../../sources/impl/harnessHome.js";

describe("harness home", () => {
    it("defaults to the switchyard-owned folder, never ~/.verity or ~/Verity", () => {
        const home = resolveHarnessHome(
            { VERITY_HARNESS_HOME_DIR: "/Users/someone/.verity" },
            "/Users/someone",
            "darwin",
        );

        expect(home).toBe("/Users/someone/Library/Application Support/Switchyard/harness");
        expect(harnessStateHome(home)).toBe(join(home, "state"));
    });

    it("moves with VERITY_HARNESS_HOME, which must be absolute", () => {
        expect(
            resolveHarnessHome({ VERITY_HARNESS_HOME: "/Volumes/data/h" }, "/Users/x", "darwin"),
        ).toBe("/Volumes/data/h");
        expect(() => resolveHarnessHome({ VERITY_HARNESS_HOME: "relative" }, "/Users/x")).toThrow(
            "absolute",
        );
    });

    it("keeps the socket inside the home when it fits, and short when it would not", () => {
        const agent = join(resolveHarnessHome({}, "/Users/someone", "darwin"), "state", "agent");
        expect(harnessSocketPath(agent, "darwin")).toBe(join(agent, "server.sock"));

        const deep = join("/Users/someone", "a".repeat(90), "state", "agent");
        const short = harnessSocketPath(deep, "darwin");
        expect(Buffer.byteLength(short)).toBeLessThanOrEqual(103);
        expect(short).toMatch(/^\/tmp\/verity-harness-\d+\/[0-9a-f]{16}\.sock$/u);
        expect(harnessSocketPath(deep, "darwin")).toBe(short);
    });

    it("lays the configuration out under the harness home and never reads the person's ~/.verity", async () => {
        const root = await mkdtemp(join(tmpdir(), "harness-home-layout-"));
        const config = await ConfigModule.load(join(root, "state"));
        const paths = config.configuration.paths;

        expect(paths.verityHome).toBe(join(root, "state"));
        expect(paths.publicHome.startsWith(root)).toBe(true);
        expect(
            config.workspacesHome.startsWith(root) ||
                process.env.VERITY_HARNESS_WORKSPACES_DIRECTORY !== undefined,
        ).toBe(true);
        expect(config.verityEnvironment.VERITY_HARNESS_HOME_DIR).toBe(join(root, "state"));
        await rm(root, { force: true, recursive: true });
    });
});
