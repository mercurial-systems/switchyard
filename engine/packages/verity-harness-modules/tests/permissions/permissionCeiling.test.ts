import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withAgentPermissionMode, type AgentPermissionMode } from "@verity-harness/base";
import { createRootContext } from "@steve.kite/stdlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../sources/api/ApiError.js";
import { requestedAgentMode } from "../../sources/api/requestedAgentMode.js";
import { ConfigModule, loadVerityHarnessConfiguration } from "../../sources/config/index.js";

// The suite's setup pins upstream's open policy; this file checks the real one.
const real = await vi.importActual<
    typeof import("../../sources/compute/impl/computePermissionsForContext.js")
>("../../sources/compute/impl/computePermissionsForContext.js");

const roots: string[] = [];
afterEach(async () => {
    real.setComputeEnginePolicy({ maxPermissionMode: "full_access", protectedHostPaths: [] });
    await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

async function home(machineToml?: string, projectToml?: string): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "permission-ceiling-"));
    roots.push(root);
    const configHome = join(
        root,
        process.platform === "darwin" ? "Verity/Config" : "verity/config",
    );
    await mkdir(configHome, { recursive: true });
    if (machineToml !== undefined)
        await writeFile(join(configHome, "verity-harness.toml"), machineToml);
    if (projectToml !== undefined) await writeFile(join(root, "verity-harness.toml"), projectToml);
    return join(root, ".verity");
}

function mode(permissionMode: AgentPermissionMode) {
    return {
        providerId: "claude",
        modelId: "anthropic/sonnet-5",
        effort: "medium" as const,
        serviceTier: null,
        permissionMode,
    };
}

describe("permission ceiling and protected host paths", () => {
    it("defaults to read-only, a workspace-write ceiling, no setup commands, and no protected host paths", async () => {
        const configuration = await loadVerityHarnessConfiguration(await home());

        expect(configuration.values.defaults.permissionMode).toBe("read_only");
        expect(configuration.values.permissions).toEqual({
            protectedPaths: [],
            // The read fence is the machine operator's (the Switchyard writes it); none by default.
            protectedReadPaths: [],
            maxPermissionMode: "workspace_write",
            allowWorkspaceSetupCommands: false,
        });
    });

    it("lets only the machine raise the ceiling or turn setup commands on", async () => {
        const root = await home(
            '[permissions]\nmax_permission_mode = "auto"\nallow_workspace_setup_commands = true\n',
        );
        expect((await loadVerityHarnessConfiguration(root)).values.permissions).toMatchObject({
            maxPermissionMode: "auto",
            allowWorkspaceSetupCommands: true,
        });

        const previous = process.cwd();
        const projectRoot = await home(
            undefined,
            '[permissions]\nmax_permission_mode = "full_access"\nallow_workspace_setup_commands = true\nprotected_paths = ["docs"]\n',
        );
        process.chdir(join(projectRoot, ".."));
        try {
            const values = (await loadVerityHarnessConfiguration(projectRoot)).values;
            expect(values.permissions.maxPermissionMode).toBe("workspace_write");
            expect(values.permissions.allowWorkspaceSetupCommands).toBe(false);
            // A repository may still add protections.
            expect(values.permissions.protectedPaths).toContain("docs");
        } finally {
            process.chdir(previous);
        }
    });

    it("refuses a default mode above the ceiling", async () => {
        await expect(
            loadVerityHarnessConfiguration(await home('[defaults]\npermission_mode = "auto"\n')),
        ).rejects.toThrow("above permissions.max_permission_mode");
    });

    it("refuses auto and full_access requests at the API with 403", () => {
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: [],
        });

        expect(requestedAgentMode(mode("workspace_write")).permissionMode).toBe("workspace_write");
        expect(requestedAgentMode(mode("read_only")).permissionMode).toBe("read_only");
        for (const elevated of ["auto", "full_access"] as const) {
            let thrown: unknown;
            try {
                requestedAgentMode(mode(elevated));
            } catch (error) {
                thrown = error;
            }
            expect(thrown).toBeInstanceOf(ApiError);
            expect(thrown).toMatchObject({ status: 403, code: "forbidden" });
        }
    });

    it("runs anything that bypassed a request at the ceiling and denies protected host writes", () => {
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: ["/srv/company-code"],
        });
        const ctx = createRootContext();

        // A reviewer's one-call Full access grant and Agent Base's own `auto` default both land at
        // the ceiling, with the protected folder still denied for writing.
        for (const elevated of ["auto", "full_access"] as const) {
            const permissions = real.computePermissionsForContext(
                withAgentPermissionMode(ctx, elevated),
            );
            expect(permissions.mode).toBe("workspace_write");
            expect(permissions.deniedWritePaths).toEqual(["/srv/company-code"]);
        }
        expect(
            real.computePermissionsForContext(withAgentPermissionMode(ctx, "read_only")).mode,
        ).toBe("read_only");
    });

    it("sets the process policy from the machine configuration when compute starts", async () => {
        const config = await ConfigModule.load(
            await home('[permissions]\nprotected_paths = ["/srv/company-code"]\n'),
        );
        expect(config.protectedHostPaths).toEqual(["/srv/company-code"]);
    });
});
