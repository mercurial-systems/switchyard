import { isAbsolute, relative, resolve } from "node:path";

import { createSensitiveReadPaths } from "./impl/createSensitiveReadPaths.js";
import { matchesDeniedReadPattern } from "./impl/deniedReadPattern.js";
import { createHostPolicyPrivatePaths } from "./impl/createHostPolicyPrivatePaths.js";
import { isPathInsideWorkspace } from "./impl/isPathInsideWorkspace.js";
import { isProtectedPath } from "./impl/isProtectedPath.js";
import { resolvePotentialPath } from "./impl/resolvePotentialPath.js";
import type { ComputeHostPolicy } from "../ComputeHostPolicy.js";
import { assertComputePermissions, type ComputePermissions } from "../ComputePermissions.js";

export async function assertCanReadPath(
    cwd: string,
    targetPath: string,
    permissions: ComputePermissions,
    hostPolicy: ComputeHostPolicy = {},
    options: {
        environment?: NodeJS.ProcessEnv;
        homeDirectory?: string;
        platform?: NodeJS.Platform;
    } = {},
): Promise<void> {
    assertComputePermissions(permissions);
    const absoluteTarget = isAbsolute(targetPath) ? targetPath : resolve(cwd, targetPath);
    const canonicalTarget = await resolvePotentialPath(absoluteTarget);
    const policyPrivatePaths = createHostPolicyPrivatePaths(
        hostPolicy,
        options.environment ?? process.env,
    );
    const deniedPaths = [...(permissions.deniedReadPaths ?? []), ...policyPrivatePaths];
    const platform = options.platform ?? process.platform;
    if (
        (platform === "darwin" &&
            permissions.mode !== "full_access" &&
            (MACOS_BY_NUMBER.test(absoluteTarget) || MACOS_BY_NUMBER.test(canonicalTarget))) ||
        isProtectedPath(absoluteTarget, deniedPaths) ||
        matchesDeniedReadPattern(absoluteTarget, permissions.deniedReadPatterns) ||
        matchesDeniedReadPattern(canonicalTarget, permissions.deniedReadPatterns) ||
        (await isCanonicalPathProtected(cwd, canonicalTarget, deniedPaths))
    ) {
        throw new Error(`Permission boundary blocks reading the denied path: ${targetPath}.`);
    }
    if (permissions.mode === "full_access" || (await isPathInsideWorkspace(cwd, absoluteTarget))) {
        return;
    }
    if (platform === "darwin" || platform === "linux") return;

    for (const allowedPath of [
        ...(permissions.allowedReadPaths ?? []),
        ...(hostPolicy.readableDirectories ?? []),
    ]) {
        const canonicalAllowedPath = await resolvePotentialPath(
            isAbsolute(allowedPath) ? allowedPath : resolve(cwd, allowedPath),
        );
        const pathFromAllowedRoot = relative(canonicalAllowedPath, canonicalTarget);
        if (
            pathFromAllowedRoot === "" ||
            (!pathFromAllowedRoot.startsWith("..") && !isAbsolute(pathFromAllowedRoot))
        ) {
            return;
        }
    }
    for (const sensitivePath of createSensitiveReadPaths({ ...options, hostPolicy })) {
        const canonicalSensitivePath = await resolvePotentialPath(sensitivePath);
        const pathFromSensitiveRoot = relative(canonicalSensitivePath, canonicalTarget);
        if (
            pathFromSensitiveRoot === "" ||
            (!pathFromSensitiveRoot.startsWith("..") && !isAbsolute(pathFromSensitiveRoot))
        ) {
            throw new Error(
                `Restricted permissions block reading private files outside the workspace: ${targetPath}. Select Full access only if you intend to expose this data to the model.`,
            );
        }
    }
}

// macOS names a file by number under /.vol/<device>/<inode> (volfs) and the engine's own open files
// under /dev/fd: neither path says what it reaches, so no denied path or pattern can match it, and
// `ls -i` gives any session the numbers. The file tools run in the engine, so a restricted read of
// either is refused outright (Seatbelt already refuses the shell's). Case-insensitive: so is "/".
// ponytail: macOS only; Linux's /proc/<pid>/fd and /proc/<pid>/root are the same class.
const MACOS_BY_NUMBER = /^\/(\.vol|dev)(\/|$)/iu;

async function isCanonicalPathProtected(
    cwd: string,
    canonicalTarget: string,
    deniedPaths: readonly string[],
): Promise<boolean> {
    for (const deniedPath of deniedPaths) {
        const absoluteDeniedPath = isAbsolute(deniedPath) ? deniedPath : resolve(cwd, deniedPath);
        if (isProtectedPath(canonicalTarget, [await canonicalDeniedPath(absoluteDeniedPath)])) {
            return true;
        }
    }
    return false;
}

// ponytail: every read checks the same denied paths (a read fence holds a few hundred), and
// resolving one costs an lstat per path segment: with ~230 that made each file operation ~10 ms
// and an agent's creation ~20 s. Their canonical forms are reused for 2 s, so a denied path
// swapped for a link is seen within 2 s. Upgrade path: invalidate on file-system events.
const DENIED_CANONICAL_TTL_MS = 2_000;
const deniedCanonical = new Map<string, { readonly at: number; readonly path: Promise<string> }>();

function canonicalDeniedPath(path: string): Promise<string> {
    const now = Date.now();
    const cached = deniedCanonical.get(path);
    if (cached !== undefined && now - cached.at < DENIED_CANONICAL_TTL_MS) return cached.path;
    if (deniedCanonical.size >= 4_096) deniedCanonical.clear();
    const resolved = resolvePotentialPath(path);
    deniedCanonical.set(path, { at: now, path: resolved });
    resolved.catch(() => deniedCanonical.delete(path));
    return resolved;
}
