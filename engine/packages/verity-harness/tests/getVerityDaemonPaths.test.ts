import { join } from "node:path";

import { expect, it } from "vitest";

import { getVerityDaemonPaths } from "../sources/lifecycle/getVerityDaemonPaths.js";

it.skipIf(process.platform !== "darwin")(
    "keeps the daemon in the switchyard-owned home and ignores VERITY_HARNESS_HOME_DIR",
    () => {
        const paths = getVerityDaemonPaths(
            { VERITY_HARNESS_HOME_DIR: "/Users/someone/.verity" },
            "/Users/someone",
        );
        const home = "/Users/someone/Library/Application Support/Switchyard/harness";

        expect(paths.verityHome).toBe(join(home, "state"));
        expect(paths.socketPath).toBe(join(home, "state", "agent", "server.sock"));
        expect(paths.tokenPath).toBe(join(home, "state", "agent", "token"));
        expect(Buffer.byteLength(paths.socketPath)).toBeLessThanOrEqual(103);
    },
);

it("moves everything with VERITY_HARNESS_HOME", () => {
    const paths = getVerityDaemonPaths({ VERITY_HARNESS_HOME: "/Volumes/data/h" }, "/Users/x");

    expect(paths.directory).toBe("/Volumes/data/h/state/agent");
    expect(paths.logPath).toBe("/Volumes/data/h/state/agent/daemon.log");
});
