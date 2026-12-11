import { describe, expect, it } from "vitest";

import { countedTokens } from "./usageCounted.js";

describe("countedTokens", () => {
    it("is the Switchyard cap's measure: input already holds the cache, so reads come out once", () => {
        // A recorded Claude Haiku run: the Switchyard counted 18,352.
        const run = { input: 67_562, output: 3_229, cacheRead: 52_439, cacheWrite: 0 };
        expect(countedTokens(run)).toBe(18_352);
        // The old Workbench sum counted the cache reads twice.
        expect(run.input + run.output + run.cacheRead + run.cacheWrite).toBe(123_230);
        // Cache writes are new input and stay counted.
        expect(countedTokens({ input: 1_000, output: 10, cacheRead: 0 })).toBe(1_010);
        expect(countedTokens({ input: 0, output: 0, cacheRead: 5 })).toBe(0);
    });
});
