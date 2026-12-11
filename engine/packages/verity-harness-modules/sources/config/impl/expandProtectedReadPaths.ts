import { opendir } from "node:fs/promises";
import { join, relative } from "node:path";

/**
 * `[permissions] protected_read_paths` as the absolute paths the read fence denies.
 *
 * `~/` is the person's home. An entry without a pattern is kept as written, existing or not; an
 * entry with `*` (within one name), `?` or `**` (any depth, dot folders included) becomes every
 * path that matches it now. Patterns under one folder share a single walk of it, which does not
 * descend into a match (the whole of it is denied) or follow links.
 *
 * Expanded once, when the daemon loads its configuration (a walk of a very large
 * folder takes seconds). The patterns are also matched when a path is read
 * ({@link protectedReadPatterns}), so a key file created later is fenced at once by the file tools
 * and, on macOS, the shell; this list remains the whole boundary for the other backends.
 */
export async function expandProtectedReadPaths(
    entries: readonly string[],
    home: string,
): Promise<string[]> {
    const literal = new Set<string>();
    const walks = new Map<string, { patterns: RegExp[]; deep: boolean; depth: number }>();
    for (const entry of entries) {
        const path = entry.startsWith("~/") ? join(home, entry.slice(2)) : entry;
        const segments = path.split("/");
        const first = segments.findIndex((segment) => /[*?]/.test(segment));
        if (first < 0) {
            literal.add(path);
            continue;
        }
        const root = segments.slice(0, first).join("/") || "/";
        const rest = segments.slice(first);
        const walk = walks.get(root) ?? { patterns: [], deep: false, depth: 0 };
        walk.patterns.push(patternRegExp(rest));
        walk.deep ||= rest.includes("**");
        walk.depth = Math.max(walk.depth, rest.length);
        walks.set(root, walk);
    }
    const found = new Set<string>();
    for (const [root, walk] of walks) await collect(root, root, walk, 1, found);
    return [...new Set([...literal, ...found])];
}

/** `a/**\/b*` relative to the walk's root as one anchored expression. */
function patternRegExp(segments: readonly string[]): RegExp {
    let source = "";
    segments.forEach((segment, index) => {
        const last = index === segments.length - 1;
        if (segment === "**") {
            source += last ? ".*" : "(?:[^/]+/)*";
            return;
        }
        source += segment
            .split("")
            .map((c) =>
                c === "*" ? "[^/]*" : c === "?" ? "[^/]" : c.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
            )
            .join("");
        if (!last) source += "/";
    });
    return new RegExp(`^${source}$`);
}

async function collect(
    root: string,
    directory: string,
    walk: { patterns: RegExp[]; deep: boolean; depth: number },
    depth: number,
    found: Set<string>,
): Promise<void> {
    let entries;
    try {
        entries = await opendir(directory);
    } catch {
        return; // missing or unreadable: nothing there to fence
    }
    const below: string[] = [];
    for await (const entry of entries) {
        const path = join(directory, entry.name);
        const name = relative(root, path);
        if (walk.patterns.some((pattern) => pattern.test(name))) {
            found.add(path);
            continue;
        }
        if (entry.isDirectory() && (walk.deep || depth < walk.depth)) below.push(path);
    }
    for (let i = 0; i < below.length; i += 16) {
        await Promise.all(
            below.slice(i, i + 16).map((path) => collect(root, path, walk, depth + 1, found)),
        );
    }
}

/**
 * The pattern entries of the read fence as anchored regular-expression sources, matched against
 * a path when it is read, so a file created after the engine started is fenced too. Same grammar
 * as the walk: `*` and `?` within one name, `**` any depth; a match is denied with everything
 * under it. With `caseInsensitive` (macOS and Windows volumes are by default) every letter matches
 * either case, the root's included. The sources use only what JavaScript and Seatbelt's POSIX
 * regex both read: bracket classes, plain groups, `*`, `?`, `.` and backslash escapes.
 */
export function protectedReadPatterns(
    entries: readonly string[],
    home: string,
    caseInsensitive: boolean,
): string[] {
    const fold = (text: string): string =>
        text
            .split("")
            .map((c) => {
                if (/[.+^${}()|[\]\\]/.test(c)) return `\\${c}`;
                return caseInsensitive && /[a-z]/i.test(c)
                    ? `[${c.toLowerCase()}${c.toUpperCase()}]`
                    : c;
            })
            .join("");
    const sources = new Set<string>();
    for (const entry of entries) {
        const path = entry.startsWith("~/") ? join(home, entry.slice(2)) : entry;
        const segments = path.split("/");
        const first = segments.findIndex((segment) => /[*?]/.test(segment));
        if (first < 0) continue;
        const root = segments.slice(0, first).join("/");
        const rest = segments.slice(first).map((segment, index, all) => {
            const last = index === all.length - 1;
            if (segment === "**") return last ? ".*" : "([^/]+/)*";
            const name = segment
                .split("")
                .map((c) => (c === "*" ? "[^/]*" : c === "?" ? "[^/]" : fold(c)))
                .join("");
            return last ? name : `${name}/`;
        });
        sources.add(`^${fold(root)}/${rest.join("")}(/.*)?$`);
    }
    return [...sources];
}
