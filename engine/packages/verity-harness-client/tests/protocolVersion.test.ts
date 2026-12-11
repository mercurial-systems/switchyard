import { describe, expect, it } from "vitest";

import {
    VERITY_HARNESS_MIN_PROTOCOL_VERSION,
    VERITY_HARNESS_PROTOCOL_VERSION,
} from "../sources/protocol/daemon.js";

describe("Verity Harness protocol version", () => {
    it("advances to protocol 30 for typed failures", () => {
        expect(VERITY_HARNESS_PROTOCOL_VERSION).toBe(30);
    });

    it("keeps the additive compatibility range rooted at protocol 22", () => {
        expect(VERITY_HARNESS_MIN_PROTOCOL_VERSION).toBe(22);
    });
});
