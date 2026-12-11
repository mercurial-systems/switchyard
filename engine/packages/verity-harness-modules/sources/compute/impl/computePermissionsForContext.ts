import { isAbsolute, relative } from "node:path";

import {
    agentModuleConfig,
    agentPermissionMode,
    type AgentPermissionMode,
} from "@verity-harness/base";
import { computePermissions } from "@verity-harness/compute";
import type { Context } from "@steve.kite/stdlib";

import type { ComputePermissions } from "../Compute.js";
import { readSwitchyardBinding } from "../../switchyard/SwitchyardBinding.js";

const PERMISSION_MODE_RANK: Readonly<Record<AgentPermissionMode, number>> = {
    read_only: 0,
    workspace_write: 1,
    auto: 2,
    full_access: 3,
};

/** The machine's limits on what any agent operation may do, from configuration. */
export interface ComputeEnginePolicy {
    /** The highest mode any operation may run in; above it the operation is refused. */
    readonly maxPermissionMode: AgentPermissionMode;
    /** Absolute host folders no restricted command or file tool may write (company code). */
    readonly protectedHostPaths: readonly string[];
    /** Absolute host paths no restricted command or file tool may read (key material). */
    readonly protectedReadPaths?: readonly string[];
    /** The same fence's patterns, matched at read time (anchored regex sources). */
    readonly protectedReadPatterns?: readonly string[];
}

// ponytail: one process-wide policy, set from the daemon's configuration when its compute starts.
// One daemon has one configuration; a process that never sets it keeps upstream's behavior.
let enginePolicy: ComputeEnginePolicy = {
    maxPermissionMode: "full_access",
    protectedHostPaths: [],
    protectedReadPaths: [],
};

export function setComputeEnginePolicy(policy: ComputeEnginePolicy): void {
    enginePolicy = {
        ...policy,
        protectedHostPaths: [...policy.protectedHostPaths],
        protectedReadPaths: [...(policy.protectedReadPaths ?? [])],
        protectedReadPatterns: [...(policy.protectedReadPatterns ?? [])],
    };
}

const inside = (root: string, path: string): boolean => {
    const rel = relative(root, path);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The folders a Switchyard session may write besides its own (its binding's `writableRoots`), in
 * `workspace_write` only. Protected paths win: a root inside a protected folder, or holding one,
 * is dropped whole, since Codex's sandbox cannot carve a denied folder out of a writable root.
 */
export function extraWritableRoots(ctx: Context): readonly string[] {
    if (effectivePermissionMode(agentPermissionMode(ctx)) === "read_only") return [];
    const roots = readSwitchyardBinding(agentModuleConfig(ctx, "switchyard"))?.writableRoots ?? [];
    const denied = [...enginePolicy.protectedHostPaths, ...(enginePolicy.protectedReadPaths ?? [])];
    return roots.filter((root) => !denied.some((path) => inside(path, root) || inside(root, path)));
}

/**
 * The network a bound switchyard session may reach (its binding's `network`, the autonomous profile),
 * in `workspace_write`/`auto` only. Undefined leaves the mode's own default (no egress). A session
 * never reaches the network in `read_only`.
 */
export function switchyardNetwork(ctx: Context): ComputePermissions["network"] | undefined {
    if (effectivePermissionMode(agentPermissionMode(ctx)) === "read_only") return undefined;
    const net = readSwitchyardBinding(agentModuleConfig(ctx, "switchyard"))?.network;
    if (net === undefined) return undefined;
    return {
        egress: net.egress,
        localBinding: net.localBinding ?? false,
        ...(net.allowedHosts && net.allowedHosts.length > 0
            ? { allowedHosts: [...net.allowedHosts] }
            : {}),
        ...(net.directTcpPorts && net.directTcpPorts.length > 0
            ? { directTcpPorts: [...new Set(net.directTcpPorts)] }
            : {}),
    };
}

/** True when a bound switchyard session's network reaches anything (used by the Codex sandbox, which
 * is on/off only). False in `read_only` or without a network grant. */
export function switchyardNetworkAccess(ctx: Context): boolean {
    return switchyardNetwork(ctx)?.egress === true;
}

/**
 * Paths a bound switchyard session may read that the fence would otherwise deny (its usable
 * credentials: ~/.ssh and the git/npm/vercel logins). The key-material floor always wins and is never
 * granted: a grant under a protected host folder (the company code tree), or matching a protected
 * read pattern (the keypair / genesis / *.key / .env fence), is dropped. A credential folder such
 * as ~/.ssh is neither, so it is kept and carved out of the fence for this session only.
 */
export function switchyardAllowedReadPaths(ctx: Context): readonly string[] {
    if (effectivePermissionMode(agentPermissionMode(ctx)) === "read_only") return [];
    const granted =
        readSwitchyardBinding(agentModuleConfig(ctx, "switchyard"))?.allowedReadPaths ?? [];
    const hostFloor = enginePolicy.protectedHostPaths;
    const patterns = compiledFundsPatterns();
    return granted.filter(
        (path) =>
            !hostFloor.some((root) => inside(root, path) || inside(path, root)) &&
            !patterns.some((re) => re.test(path)),
    );
}

let fundsPatternCache: { readonly sources: readonly string[]; readonly res: RegExp[] } | undefined;
function compiledFundsPatterns(): RegExp[] {
    const sources = enginePolicy.protectedReadPatterns ?? [];
    if (fundsPatternCache?.sources !== sources) {
        const res: RegExp[] = [];
        for (const source of sources) {
            try {
                res.push(new RegExp(source));
            } catch {
                /* a source Seatbelt accepts but JS does not: the shell/Seatbelt fence still holds */
            }
        }
        fundsPatternCache = { sources, res };
    }
    return fundsPatternCache.res;
}

/** A request for a mode above what this machine's operator allows. */
export class PermissionModeNotAllowedError extends Error {
    constructor(mode: AgentPermissionMode, max: AgentPermissionMode) {
        super(
            `Permission mode "${mode}" is not allowed on this machine (the highest allowed is "${max}"). ` +
                "Only an operator can raise [permissions] max_permission_mode.",
        );
        this.name = "PermissionModeNotAllowedError";
    }
}

/**
 * The mode an operation actually runs in: the agent's own, lowered to the machine's ceiling.
 *
 * Requests above the ceiling are refused where they arrive (the API); this is the backstop for
 * everything that never passed through a request, such as Agent Base's own default mode for a new
 * agent or an automatic reviewer's one-call Full access grant. Nothing executes above the ceiling.
 */
export function effectivePermissionMode(mode: AgentPermissionMode): AgentPermissionMode {
    return PERMISSION_MODE_RANK[mode] > PERMISSION_MODE_RANK[enginePolicy.maxPermissionMode]
        ? enginePolicy.maxPermissionMode
        : mode;
}

/** Refuse a mode above the machine's ceiling. */
export function assertPermissionModeAllowed(
    mode: AgentPermissionMode,
    max: AgentPermissionMode = enginePolicy.maxPermissionMode,
): void {
    if (PERMISSION_MODE_RANK[mode] > PERMISSION_MODE_RANK[max]) {
        throw new PermissionModeNotAllowedError(mode, max);
    }
}

/**
 * Translate Agent Base's durable per-agent mode into the immutable boundary required by every
 * published compute operation.
 *
 * This is the one place every Verity-loop tool resolves its boundary, so it also enforces the
 * machine's limits: a mode above the operator's ceiling runs at the ceiling (including a reviewer's
 * one-call Full access elevation), and protected host folders are denied for writing in every
 * restricted mode. The compute backend remains the authority for host policy, symlink checks, and
 * native sandbox enforcement.
 */
export function computePermissionsForContext(ctx: Context): ComputePermissions {
    const mode = effectivePermissionMode(agentPermissionMode(ctx));
    if (mode === "full_access") return computePermissions(mode);
    const deniedWritePaths = [...enginePolicy.protectedHostPaths];
    const allowedReadPaths = [...switchyardAllowedReadPaths(ctx)];
    // A granted credential folder (~/.ssh) is carved out of the fence for this session, so the file
    // tools and the shell both let an autonomous run use it. The funds floor is never in the grant
    // (switchyardAllowedReadPaths drops it), so this can only ever carve a credential path.
    const deniedReadPaths = (enginePolicy.protectedReadPaths ?? []).filter(
        (fence) => !allowedReadPaths.some((grant) => inside(grant, fence) || inside(fence, grant)),
    );
    const deniedReadPatterns = [...(enginePolicy.protectedReadPatterns ?? [])];
    const allowedWritePaths = [...extraWritableRoots(ctx)];
    const network = switchyardNetwork(ctx);
    return computePermissions(mode, {
        ...(deniedWritePaths.length === 0 ? {} : { deniedWritePaths }),
        ...(deniedReadPaths.length === 0 ? {} : { deniedReadPaths }),
        ...(deniedReadPatterns.length === 0 ? {} : { deniedReadPatterns }),
        ...(allowedWritePaths.length === 0 ? {} : { allowedWritePaths }),
        ...(allowedReadPaths.length === 0 ? {} : { allowedReadPaths }),
        ...(network === undefined ? {} : { network }),
    });
}
