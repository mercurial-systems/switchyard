// ponytail: a few patterns (the read fence holds ~10), compiled once each and tested against the
// path a read names and its canonical form: a microsecond per read, no walk, no file-system events.
const compiled = new Map<string, RegExp | null>();

/** Whether `path` (or anything above it) matches one of the anchored pattern sources. */
export function matchesDeniedReadPattern(path: string, patterns: readonly string[] = []): boolean {
    for (const source of patterns) {
        let pattern = compiled.get(source);
        if (pattern === undefined) {
            try {
                pattern = new RegExp(source);
            } catch {
                pattern = null;
            }
            compiled.set(source, pattern);
        }
        // A source that does not compile denies everything rather than nothing.
        if (pattern === null || pattern.test(path)) return true;
    }
    return false;
}
