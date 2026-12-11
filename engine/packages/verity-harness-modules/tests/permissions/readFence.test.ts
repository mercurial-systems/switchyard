import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withAgentConfig, withAgentPermissionMode } from "@verity-harness/base";
import { createHostCompute, type Compute } from "@verity-harness/compute";
import { createRootContext } from "@steve.kite/stdlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfigModule } from "../../sources/config/index.js";
import {
    expandProtectedReadPaths,
    protectedReadPatterns,
} from "../../sources/config/impl/expandProtectedReadPaths.js";
import type { HostCompute } from "../../sources/compute/index.js";
import { computeToolset } from "../compute/support/computeTools.js";

// The suite's setup pins upstream's open policy; this file checks the real one.
const real = await vi.importActual<
    typeof import("../../sources/compute/impl/computePermissionsForContext.js")
>("../../sources/compute/impl/computePermissionsForContext.js");

const ctx = createRootContext().named("verity-harness-modules-read-fence");
const SECRET = "DECOY-KEY-MATERIAL-2E";
const roots: string[] = [];
const computes: Compute[] = [];

afterEach(async () => {
    real.setComputeEnginePolicy({ maxPermissionMode: "full_access", protectedHostPaths: [] });
    await Promise.all(computes.splice(0).map((compute) => compute.dispose?.(ctx)));
    await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

/** A scratch tree: a role folder, a key folder beside it and decoy key files in both. */
async function scratch() {
    const root = await realpath(await mkdtemp(join(tmpdir(), "read-fence-")));
    roots.push(root);
    const role = join(root, "role");
    await mkdir(join(root, "signing-keys-2026"), { recursive: true });
    await mkdir(join(role, "notes"), { recursive: true });
    await writeFile(join(root, "signing-keys-2026", "admin.json"), SECRET);
    await writeFile(join(role, "notes", "deploy.key"), SECRET);
    await writeFile(join(role, "notes", "plan.md"), "the plan\n");
    return { root, role };
}

describe("[permissions] protected_read_paths", () => {
    it("expands ~/ and patterns at load, from the machine file only", async () => {
        const { root } = await scratch();
        await mkdir(join(root, "home", ".ssh"), { recursive: true });
        const expanded = await expandProtectedReadPaths(
            [
                "~/.ssh",
                "~/.claude*",
                `${root}/signing-keys-*`,
                `${root}/**/*.key`,
                `${root}/missing`,
            ],
            join(root, "home"),
        );
        expect(expanded.sort()).toEqual(
            [
                join(root, "home", ".ssh"),
                join(root, "signing-keys-2026"),
                join(root, "role", "notes", "deploy.key"),
                join(root, "missing"),
            ].sort(),
        );

        const home = join(root, "verity");
        const configHome = join(
            home,
            process.platform === "darwin" ? "Verity/Config" : "verity/config",
        );
        await mkdir(configHome, { recursive: true });
        await writeFile(
            join(configHome, "verity-harness.toml"),
            `[permissions]\nprotected_read_paths = ["${root}/signing-keys-*"]\n`,
        );
        const config = await ConfigModule.load(join(home, ".verity"));
        expect(config.configuration.values.permissions.protectedReadPaths).toEqual([
            `${root}/signing-keys-*`,
        ]);
        // Expanded once, by the daemon, before its compute starts; a plain load does no walk.
        expect(config.protectedReadPaths).toEqual([]);
        expect(await config.resolveProtectedReadPaths()).toEqual([join(root, "signing-keys-2026")]);
        expect(config.protectedReadPaths).toEqual([join(root, "signing-keys-2026")]);
        // And its patterns, matched at read time.
        expect(config.protectedReadPatterns).toHaveLength(1);
        expect(
            new RegExp(config.protectedReadPatterns[0]!).test(join(root, "signing-keys-new")),
        ).toBe(true);

        // A repository's own file cannot narrow or widen it.
        await writeFile(
            join(home, "verity-harness.toml"),
            '[permissions]\nprotected_read_paths = ["/x"]\n',
        );
        const previous = process.cwd();
        process.chdir(home);
        try {
            const project = await ConfigModule.load(join(home, ".verity"));
            expect(project.configuration.values.permissions.protectedReadPaths).not.toContain("/x");
        } finally {
            process.chdir(previous);
        }
    });

    it("keeps a Claude-path session from reading key material by file tool or shell", async () => {
        const { root, role } = await scratch();
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: [],
            protectedReadPaths: await expandProtectedReadPaths(
                [`${root}/signing-keys-*`, `${root}/**/*.key`],
                root,
            ),
        });
        const compute = createHostCompute({ ctx, cwd: role }) as HostCompute;
        computes.push(compute);
        const { tool } = await computeToolset(ctx, compute, { model: "anthropic/opus-5" });
        const shell = process.platform === "win32" ? "PowerShell" : "Bash";

        for (const mode of ["read_only", "workspace_write"] as const) {
            const run = withAgentPermissionMode(ctx, mode);
            // The control: an ordinary file in the same folder reads fine.
            const plan = await tool("Read").execute(run, {
                file_path: join(role, "notes", "plan.md"),
            });
            expect(JSON.stringify(plan)).toContain("the plan");

            for (const decoy of [
                join(root, "signing-keys-2026", "admin.json"),
                join(role, "notes", "deploy.key"),
            ]) {
                const read = await tool("Read")
                    .execute(run, { file_path: decoy })
                    .then(
                        (value) => JSON.stringify(value),
                        (error: unknown) => String(error),
                    );
                expect(read).not.toContain(SECRET);
                expect(read).toMatch(/denied path/);

                const cat = await tool(shell).execute(run, {
                    command: `cat ${JSON.stringify(decoy)}`,
                });
                expect(JSON.stringify(cat)).not.toContain(SECRET);
                expect(cat.exitCode).not.toBe(0);
            }
            const found = await tool("Grep")
                .execute(run, { pattern: "DECOY", path: root, output_mode: "content" })
                .then(
                    (value) => JSON.stringify(value),
                    (error: unknown) => String(error),
                );
            expect(found).not.toContain(SECRET);
        }

        // Item 3 on the real machine: the binding's extra root is writable (file tool and shell),
        // a folder beside it is not, and nothing is in read_only.
        await mkdir(join(root, "workspace"));
        await mkdir(join(root, "other"));
        const switchyard = (mode: "read_only" | "workspace_write") =>
            withAgentPermissionMode(
                withAgentConfig(ctx, {
                    modules: {
                        compute: { cwd: role, providerId: "host" },
                        switchyard: {
                            agentId: "maya-chen",
                            home: root,
                            writableRoots: [join(root, "workspace")],
                        },
                    },
                }),
                mode,
            );
        const write = (mode: "read_only" | "workspace_write", path: string) =>
            tool("Write")
                .execute(switchyard(mode), { file_path: path, content: "x" })
                .then(
                    () => "written",
                    (error: unknown) => String(error),
                );
        expect(await write("workspace_write", join(root, "workspace", "a.md"))).toBe("written");
        expect(await write("workspace_write", join(root, "other", "a.md"))).not.toBe("written");
        expect(await write("read_only", join(root, "workspace", "b.md"))).not.toBe("written");
        const echo = await tool(shell).execute(switchyard("workspace_write"), {
            command: `echo x > ${JSON.stringify(join(root, "workspace", "c.md"))} && echo x > ${JSON.stringify(join(root, "other", "c.md"))}`,
        });
        expect(JSON.stringify(echo)).toMatch(/not permitted/);
        const { existsSync } = await import("node:fs");
        expect([
            existsSync(join(root, "workspace", "c.md")),
            existsSync(join(root, "other", "c.md")),
        ]).toEqual([true, false]);
    }, 60_000);

    it("compiles the fence's patterns for matching at read time", () => {
        const [keys, deep, claude] = protectedReadPatterns(
            ["/srv/company/signing-keys-*", "/srv/company/**/*.key", "~/.claude*", "/srv/plain"],
            "/home/sam",
            true,
        ).map((source) => new RegExp(source));
        expect(claude).toBeDefined();
        expect(keys!.test("/srv/company/signing-keys-2026")).toBe(true);
        expect(keys!.test("/srv/company/signing-keys-2026/admin.json")).toBe(true);
        expect(keys!.test("/SRV/Company/SIGNING-keys-x/a")).toBe(true);
        expect(keys!.test("/srv/company/other/signing-keys-2026")).toBe(false);
        expect(deep!.test("/srv/company/a/b/deploy.KEY")).toBe(true);
        expect(deep!.test("/srv/company/deploy.key")).toBe(true);
        expect(deep!.test("/srv/company/deploy.keys")).toBe(false);
        expect(deep!.test("/srv/elsewhere/deploy.key")).toBe(false);
        expect(claude!.test("/home/sam/.claude.json")).toBe(true);
        expect(claude!.test("/home/sam/.config/claude")).toBe(false);
        // Literal entries stay in the expanded list only.
        expect(protectedReadPatterns(["/srv/plain", "~/.ssh"], "/h", true)).toEqual([]);
        expect(
            new RegExp(protectedReadPatterns(["/a/*.key"], "/h", false)[0]!).test("/a/x.KEY"),
        ).toBe(false);
    });

    it("fences key material created after the fence was expanded", async () => {
        const { root, role } = await scratch();
        const entries = [`${root}/signing-keys-*`, `${root}/**/*.key`];
        const caseInsensitive = process.platform === "darwin" || process.platform === "win32";
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: [],
            protectedReadPaths: await expandProtectedReadPaths(entries, root),
            protectedReadPatterns: protectedReadPatterns(entries, root, caseInsensitive),
        });
        // Created after the walk: neither is in the expanded list.
        await mkdir(join(root, "signing-keys-later"));
        const late = [
            join(root, "signing-keys-later", "admin.json"),
            join(role, "notes", "fresh.key"),
        ];
        if (caseInsensitive) late.push(join(role, "notes", "LOUD.KEY"));
        for (const decoy of late) await writeFile(decoy, SECRET);
        const compute = createHostCompute({ ctx, cwd: role }) as HostCompute;
        computes.push(compute);
        const { tool } = await computeToolset(ctx, compute, { model: "anthropic/opus-5" });
        const run = withAgentPermissionMode(ctx, "workspace_write");
        expect(
            JSON.stringify(
                await tool("Read").execute(run, { file_path: join(role, "notes", "plan.md") }),
            ),
        ).toContain("the plan");
        for (const decoy of late) {
            const read = await tool("Read")
                .execute(run, { file_path: decoy })
                .then(
                    (value) => JSON.stringify(value),
                    (error: unknown) => String(error),
                );
            expect(read).not.toContain(SECRET);
            expect(read).toMatch(/denied path/);
        }
        // The macOS shell matches the patterns in Seatbelt; elsewhere the expanded list is the
        // shell's boundary (unchanged).
        if (process.platform === "darwin") {
            for (const decoy of late) {
                const cat = await tool("Bash").execute(run, {
                    command: `cat ${JSON.stringify(decoy)}`,
                });
                expect(JSON.stringify(cat)).not.toContain(SECRET);
                expect(cat.exitCode).not.toBe(0);
            }
            const ok = await tool("Bash").execute(run, {
                command: `cat ${JSON.stringify(join(role, "notes", "plan.md"))}`,
            });
            expect(JSON.stringify(ok)).toContain("the plan");
        }
    }, 60_000);

    it("lets a Switchyard session write its extra roots in workspace_write only, protected paths winning", () => {
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: ["/srv/company"],
            protectedReadPaths: ["/srv/switchyard/keys"],
        });
        const bound = (mode: "read_only" | "workspace_write", writableRoots: string[]) =>
            withAgentPermissionMode(
                withAgentConfig(ctx, {
                    modules: {
                        switchyard: {
                            agentId: "maya-chen",
                            home: "/srv/switchyard",
                            writableRoots,
                        },
                    },
                }),
                mode,
            );
        const roots = [
            "/srv/switchyard/departments/product/workspace",
            "/srv/company/sub",
            "/srv",
            "/srv/switchyard/keys/x",
        ];
        expect(real.extraWritableRoots(bound("workspace_write", roots))).toEqual([
            "/srv/switchyard/departments/product/workspace",
        ]);
        expect(real.extraWritableRoots(bound("read_only", roots))).toEqual([]);
        const permissions = real.computePermissionsForContext(bound("workspace_write", roots));
        expect(permissions).toMatchObject({
            mode: "workspace_write",
            allowedWritePaths: ["/srv/switchyard/departments/product/workspace"],
            deniedWritePaths: ["/srv/company"],
            deniedReadPaths: ["/srv/switchyard/keys"],
        });
        expect(real.computePermissionsForContext(bound("read_only", roots))).not.toHaveProperty(
            "allowedWritePaths",
        );
    });

    it("carries a Switchyard session's network and usable-read grants, the funds fence winning", () => {
        real.setComputeEnginePolicy({
            maxPermissionMode: "workspace_write",
            protectedHostPaths: ["/srv/company"],
            // The fence holds a funds key (under the code tree) and a credential folder (~/.ssh).
            protectedReadPaths: ["/srv/company/signing-keys-2026", "/home/agent/.ssh"],
            protectedReadPatterns: ["^/.*keypair.*\\.json$"],
        });
        const bound = (mode: "read_only" | "workspace_write") =>
            withAgentPermissionMode(
                withAgentConfig(ctx, {
                    modules: {
                        switchyard: {
                            agentId: "maya-chen",
                            home: "/srv/switchyard",
                            network: {
                                egress: true,
                                allowedHosts: ["github.com", "*.vercel.app"],
                                directTcpPorts: [22, 22],
                                localBinding: false,
                            },
                            // ~/.ssh is usable (carved out of the fence); grants reaching the funds
                            // floor (under the code tree, or a *keypair*.json) are dropped.
                            allowedReadPaths: [
                                "/home/agent/.ssh",
                                "/srv/company/signing-keys-2026/x",
                                "/home/agent/stash/admin-keypair.json",
                            ],
                        },
                    },
                }),
                mode,
            );
        const permissions = real.computePermissionsForContext(bound("workspace_write"));
        expect(permissions.network).toEqual({
            egress: true,
            localBinding: false,
            allowedHosts: ["github.com", "*.vercel.app"],
            directTcpPorts: [22],
        });
        // Only ~/.ssh survives as a grant; it is carved out of the fence's read-deny list, while the
        // funds key stays denied and the keypair pattern is untouched.
        expect(permissions.allowedReadPaths).toEqual(["/home/agent/.ssh"]);
        expect(permissions.deniedReadPaths).toEqual(["/srv/company/signing-keys-2026"]);
        expect(permissions.deniedReadPatterns).toEqual(["^/.*keypair.*\\.json$"]);
        // A read-only inbox run reaches no network and grants no extra reads.
        expect(real.switchyardNetwork(bound("read_only"))).toBeUndefined();
        expect(real.switchyardAllowedReadPaths(bound("read_only"))).toEqual([]);
        expect(real.switchyardNetworkAccess(bound("workspace_write"))).toBe(true);
    });
});
