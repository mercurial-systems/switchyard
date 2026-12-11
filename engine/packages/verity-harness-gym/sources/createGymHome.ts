import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, normalize, resolve, sep } from "node:path";

/** A file a scenario starts with: text, bytes, or bytes with a mode that matters. */
export type GymFixture =
    | string
    | Uint8Array
    | { readonly content: string | Uint8Array; readonly mode?: number };

export interface GymHomeOptions {
    /** Files written into the agent's working directory before it starts. */
    readonly files?: Readonly<Record<string, GymFixture>>;
    /** Extra `verity-harness.toml` content, appended after whatever the gym itself configures. */
    readonly config?: string;
    /** The default permission mode for messages whose composer mode does not override it. */
    readonly permissionMode?: "read_only" | "workspace_write" | "auto" | "full_access";
}

export interface GymHome {
    /** The throwaway folder holding both homes. */
    readonly root: string;
    /** Verity Harness's private root, the folder `startVerityHarness` is pointed at. */
    readonly verityHome: string;
    /** The public Verity Harness folder, where the daemon keeps its user-facing configuration. */
    readonly publicHomePath: string;
    /**
     * The agent's working directory, where fixtures land. It is a sibling of the public home
     * rather than the public home itself, because the daemon seeds starter configuration files
     * into the public home and a workspace must only ever hold what the scenario put there.
     */
    readonly workspacePath: string;
    /** Delete everything this home owns. */
    remove(): Promise<void>;
}

/**
 * A Unix socket path may not exceed roughly this many bytes, and the daemon's socket lives several
 * folders below the root. A gym would rather explain that up front than fail inside `listen`.
 */
const MAX_SOCKET_PATH = 100;

/**
 * Make one throwaway Verity Harness installation.
 *
 * It lives under the repository's scratch folder rather than the system temporary directory
 * because the daemon's socket path is bounded, and macOS temporary paths are long enough on their
 * own to exhaust that bound.
 */
export async function createGymHome(options: GymHomeOptions = {}): Promise<GymHome> {
    const scratch =
        process.env.VERITY_HARNESS_GYM_SCRATCH_DIRECTORY === undefined
            ? resolve(import.meta.dirname, "../../../.local")
            : resolve(process.env.VERITY_HARNESS_GYM_SCRATCH_DIRECTORY);
    await mkdir(scratch, { recursive: true });
    const runRoot = await mkdtemp(join(scratch, "r"));
    const root = await mkdtemp(join(runRoot, "i"));
    const verityHome = join(root, ".verity");
    const publicHome = join(root, process.platform === "darwin" ? "Verity" : "verity");
    const configHome = join(publicHome, process.platform === "darwin" ? "Config" : "config");
    const workspacePath = join(root, "workspace");
    const socketPath = join(verityHome, "agent", "server.sock");
    if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH) {
        await rm(root, { force: true, recursive: true });
        await rm(runRoot, { force: true, recursive: true });
        throw new Error(
            `A gym cannot start here: its socket path would be ${String(
                Buffer.byteLength(socketPath),
            )} bytes, and a Unix socket allows about ${String(MAX_SOCKET_PATH)}. ` +
                "Check the repository out somewhere shorter.",
        );
    }

    await mkdir(workspacePath, { recursive: true });
    await mkdir(configHome, { recursive: true });
    const config = [
        ...(options.permissionMode === undefined
            ? []
            : ["[defaults]", `permission_mode = "${options.permissionMode}"`, ""]),
        // The gym exercises every permission mode end to end, so its throwaway daemon's operator
        // raises the ceiling that a real machine keeps at workspace_write.
        ...(options.config?.includes("[permissions]") === true
            ? []
            : ["[permissions]", 'max_permission_mode = "full_access"', ""]),
        // Gym scenarios drive admin flows through the engine's own coordinator bot, which a real
        // switchyard machine never creates (seed_coordinator_bot defaults to false).
        ...(options.config?.includes("seed_coordinator_bot") === true ||
        options.config?.includes("[settings]") === true
            ? []
            : ["[settings]", "seed_coordinator_bot = true", ""]),
        ...(options.config === undefined
            ? []
            : [
                  options.config.includes("seed_coordinator_bot")
                      ? options.config
                      : options.config.replace(
                            /^\[settings\]$/mu,
                            "[settings]\nseed_coordinator_bot = true",
                        ),
                  "",
              ]),
    ].join("\n");
    if (config.trim().length > 0) {
        await writeFile(join(configHome, "verity-harness.toml"), config, "utf8");
    }

    for (const [path, fixture] of Object.entries(options.files ?? {})) {
        const target = resolveFixturePath(workspacePath, path);
        await mkdir(join(target, ".."), { recursive: true });
        const { content, mode } = normalizeFixture(fixture);
        await writeFile(target, content, mode === undefined ? {} : { mode });
    }

    return {
        verityHome,
        publicHomePath: publicHome,
        remove: async () => {
            await rm(root, { force: true, recursive: true });
            await rm(runRoot, { force: true, recursive: true });
        },
        root,
        workspacePath,
    };
}

/** Fixture paths are relative to the working directory, and may not point outside it. */
export function resolveFixturePath(workspacePath: string, path: string): string {
    if (isAbsolute(path)) {
        throw new Error(`A gym fixture path must be relative, but "${path}" is absolute.`);
    }
    const target = resolve(workspacePath, normalize(path));
    if (target !== workspacePath && !target.startsWith(workspacePath + sep)) {
        throw new Error(`A gym fixture path must stay inside the workspace, but "${path}" leaves.`);
    }
    return target;
}

function normalizeFixture(fixture: GymFixture): {
    content: string | Uint8Array;
    mode: number | undefined;
} {
    if (typeof fixture === "string" || fixture instanceof Uint8Array) {
        return { content: fixture, mode: undefined };
    }
    return { content: fixture.content, mode: fixture.mode };
}
