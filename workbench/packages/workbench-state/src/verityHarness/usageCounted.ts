/**
 * Tokens a run counts toward the Switchyard cap: the engine's `input` already includes cached input,
 * so the cache reads are taken out once (cache writes are new input and stay in) and the output is
 * added. The same measure as the Switchyard record (`switchyard/core/runtime.mjs` usageTokens), so the
 * Workbench and the Switchyard show one number for one run.
 */
export function countedTokens(counts: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
}): number {
    return Math.max(0, counts.input - counts.cacheRead + counts.output);
}
