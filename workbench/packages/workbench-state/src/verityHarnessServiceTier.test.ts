import { expect, it } from "vitest";
import {
    verityHarnessServiceTierFromWire,
    verityHarnessServiceTierToWire,
} from "./verityHarnessServiceTier.js";

it("preserves opaque tier IDs through the wire boundary and clears the default with null", () => {
    expect(verityHarnessServiceTierToWire(verityHarnessServiceTierFromWire("ultrafast"))).toBe(
        "ultrafast",
    );
    expect(verityHarnessServiceTierToWire(verityHarnessServiceTierFromWire("priority"))).toBe("priority");
    expect(verityHarnessServiceTierFromWire("priority")).toBe("priority");
    expect(verityHarnessServiceTierFromWire(null)).toBeUndefined();
    expect(verityHarnessServiceTierToWire(undefined)).toBeNull();
    expect(verityHarnessServiceTierFromWire("future-tier")).toBe("future-tier");
});
