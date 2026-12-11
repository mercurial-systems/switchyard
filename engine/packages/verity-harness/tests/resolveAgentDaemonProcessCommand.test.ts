import { describe, expect, it } from "vitest";

import { resolveAgentDaemonProcessCommand } from "../sources/lifecycle/resolveAgentDaemonProcessCommand.js";

describe("resolveAgentDaemonProcessCommand", () => {
    it("relaunches a standalone binary directly", () => {
        expect(
            resolveAgentDaemonProcessCommand(undefined, {
                entrypoint: "/$bunfs/root/verity-harness.js",
                executable: "/usr/local/bin/verity-harness",
                execArguments: [],
                standalone: true,
            }),
        ).toEqual({
            arguments: ["run"],
            executable: "/usr/local/bin/verity-harness",
        });
    });

    it("preserves the Node-compatible script command", () => {
        expect(
            resolveAgentDaemonProcessCommand("/opt/verity/agent.js", {
                entrypoint: "/opt/verity-harness/cli.js",
                executable: "/usr/local/bin/node",
                execArguments: ["--enable-source-maps"],
                standalone: false,
            }),
        ).toEqual({
            arguments: ["--enable-source-maps", "/opt/verity/agent.js", "run"],
            executable: "/usr/local/bin/node",
        });
    });
});
