import { isAbsolute } from "node:path";

import { describe, expect, it } from "vitest";

import { childProcessEnvironment, pinnedCodexExecutable } from "@/index.js";
import { codexCliAgent } from "@/vendors/foreignAgents/codexCliAgent.js";
import { codexAppServerLaunch } from "@/vendors/codexAppServer/resolveCodexExecutable.js";

describe("child process environment", () => {
    it("passes only the allowlisted variables to a vendor program", () => {
        const environment = childProcessEnvironment({
            PATH: "/usr/bin",
            HOME: "/Users/someone",
            LC_ALL: "en_US.UTF-8",
            HTTPS_PROXY: "http://127.0.0.1:8888",
            CODEX_HOME: "/Users/someone/.codex",
            ANTHROPIC_API_KEY: "secret",
            OPENAI_API_KEY: "secret",
            AWS_SECRET_ACCESS_KEY: "secret",
            GITHUB_TOKEN: "secret",
            VERITY_HARNESS_GYM_INFERENCE_URL: "http://elsewhere",
            NODE_OPTIONS: "--require /tmp/hook.js",
        });

        expect(environment).toEqual({
            PATH: "/usr/bin",
            HOME: "/Users/someone",
            LC_ALL: "en_US.UTF-8",
            HTTPS_PROXY: "http://127.0.0.1:8888",
            CODEX_HOME: "/Users/someone/.codex",
        });
    });
});

describe("codex app-server launch", () => {
    it.runIf(pinnedCodexExecutable() !== undefined)(
        "starts only the pinned official binary by absolute path, never npx or PATH",
        () => {
            const launch = codexAppServerLaunch({ PATH: "/usr/bin" });
            expect(isAbsolute(launch.command)).toBe(true);
            expect(launch.command).toBe(pinnedCodexExecutable());
            expect(launch.command).not.toContain("npx");
            expect(launch.args).toEqual(["app-server"]);
        },
    );

    it("refuses a relative harness command instead of searching PATH", () => {
        expect(() => codexCliAgent.connect({ command: "codex", env: {} })).toThrow("absolute path");
    });
});
