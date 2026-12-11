import { basename, extname, join } from "node:path";

import { computePermissions, type Compute, type ComputeFileStat } from "@verity-harness/compute";

import type { GitModule } from "../../git/index.js";
import { MAX_AVATAR_BYTES, normalizeProjectAvatar } from "./normalizeProjectAvatar.js";

const IMAGE_EXTENSIONS = new Set([".gif", ".jpeg", ".jpg", ".png", ".tif", ".tiff", ".webp"]);
const SKIPPED_DIRECTORIES = new Set([
    ".git",
    ".next",
    "build",
    "cache",
    "coverage",
    "dist",
    "node_modules",
    "target",
    "vendor",
]);
const DISCOVERY_BUDGET_MS = 2_000;
const DISCOVERY_ENTRY_BUDGET = 200;
const PRODUCT = computePermissions("full_access");

interface DirectoryEntry {
    readonly name: string;
    readonly stat: ComputeFileStat | undefined;
}

/** A directory's entries with what each one is, read on the machine the folder is on. */
async function readEntries(
    machine: Compute,
    directory: string,
): Promise<readonly DirectoryEntry[]> {
    const names = await machine.fs.readdir(PRODUCT, directory);
    const bounded = names.slice(0, DISCOVERY_ENTRY_BUDGET);
    const stats = await machine.fs.lstatMany(
        PRODUCT,
        bounded.map((name) => join(directory, name)),
    );
    return bounded.map((name, index) => ({ name, stat: stats[index] }));
}

/**
 * Looks for a picture the repository already keeps of itself.
 *
 * A project's own logo is the best avatar it can have, and repositories keep one in a small,
 * predictable set of places. The search is bounded in both entries and time because it runs while
 * someone is waiting for a project to appear, and finding nothing is an ordinary outcome.
 */
export async function findRepositoryAvatar(
    machine: Compute,
    root: string,
): Promise<Buffer | undefined> {
    const deadline = Date.now() + DISCOVERY_BUDGET_MS;
    const candidates: { path: string; score: number }[] = [];
    const directories = [
        root,
        ...[".github", "assets", "branding", "docs", "public", "resources", "static"].map(
            (directory) => join(root, directory),
        ),
        join(root, "src"),
    ];
    let inspected = 0;
    for (const directory of directories) {
        if (inspected >= DISCOVERY_ENTRY_BUDGET || Date.now() >= deadline) break;
        let entries;
        try {
            entries = await readEntries(machine, directory);
        } catch {
            continue;
        }
        for (const entry of entries) {
            if (Date.now() >= deadline) break;
            inspected += 1;
            if (inspected > DISCOVERY_ENTRY_BUDGET) break;
            if (
                entry.stat === undefined ||
                entry.stat.isSymbolicLink ||
                SKIPPED_DIRECTORIES.has(entry.name)
            )
                continue;
            if (entry.stat.isDirectory && directory === join(root, "src")) {
                let children;
                try {
                    children = await readEntries(machine, join(directory, entry.name));
                } catch {
                    continue;
                }
                for (const child of children) {
                    if (Date.now() >= deadline) break;
                    inspected += 1;
                    if (
                        inspected > DISCOVERY_ENTRY_BUDGET ||
                        child.stat?.isFile !== true ||
                        !IMAGE_EXTENSIONS.has(extname(child.name).toLocaleLowerCase())
                    ) {
                        continue;
                    }
                    candidates.push({
                        path: join(directory, entry.name, child.name),
                        score: avatarCandidateScore(child.name, 2),
                    });
                }
                continue;
            }
            if (
                !entry.stat.isFile ||
                !IMAGE_EXTENSIONS.has(extname(entry.name).toLocaleLowerCase())
            ) {
                continue;
            }
            candidates.push({
                path: join(directory, entry.name),
                score: avatarCandidateScore(entry.name, directory === root ? 0 : 1),
            });
        }
    }
    for (const candidate of candidates
        .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
        .slice(0, 32)) {
        if (Date.now() >= deadline) break;
        try {
            const info = await machine.fs.lstat(PRODUCT, candidate.path);
            if (!info.isFile || info.size > MAX_AVATAR_BYTES) continue;
            const bytes = Buffer.from(
                await machine.fs.readFileBuffer(PRODUCT, candidate.path, {
                    maxBytes: MAX_AVATAR_BYTES,
                    noFollow: true,
                }),
            );
            await normalizeProjectAvatar(bytes);
            return bytes;
        } catch {
            // Try the next deterministic candidate.
        }
    }
    return undefined;
}

/**
 * Never asks a hosting service (GitHub, GitLab, Bitbucket, Gravatar) for an owner's picture: this
 * build makes no outbound request to describe a project. A project without a picture of its own
 * simply has none.
 */
export async function findHostingAvatar(
    _git: GitModule,
    _remote: string,
): Promise<Buffer | undefined> {
    return undefined;
}

function avatarCandidateScore(name: string, depth: number): number {
    const stem = basename(name, extname(name)).toLocaleLowerCase("en-US");
    const preferred = ["logo", "icon", "app-icon", "appicon", "brand"];
    const index = preferred.indexOf(stem);
    let score = index === -1 ? 0 : 100 - index * 10;
    score -= depth * 10;
    if (/(?:wordmark|banner|screenshot|badge|favicon|dark|light)/u.test(stem)) score -= 60;
    return score;
}
