import { describe, expect, it } from "vitest";

import { parseVerityCredentials } from "../../sources/verity/credentials/parseVerityCredentials.js";

const machineKey = Buffer.alloc(32, 1).toString("base64");
const publicKey = Buffer.alloc(32, 2).toString("base64");
const secret = Buffer.alloc(32, 3).toString("base64");

describe("parseVerityCredentials", () => {
    it("reads a data-key account and keeps the stored form untouched", () => {
        const parsed = parseVerityCredentials({
            encryption: { machineKey, publicKey },
            token: "verity-token",
        });

        expect(parsed.credentials).toEqual({
            encryption: {
                machineKey: new Uint8Array(32).fill(1),
                publicKey: new Uint8Array(32).fill(2),
                type: "dataKey",
            },
            token: "verity-token",
        });
        expect(parsed.stored).toEqual({
            encryption: { machineKey, publicKey },
            token: "verity-token",
        });
    });

    it("reads a legacy account secret", () => {
        const parsed = parseVerityCredentials({ secret, token: "verity-token" });

        expect(parsed.credentials).toEqual({
            encryption: { secret: new Uint8Array(32).fill(3), type: "legacy" },
            token: "verity-token",
        });
        expect(parsed.stored).toEqual({ secret, token: "verity-token" });
    });

    it("ignores fields Verity Harness added that Verity Harness does not use", () => {
        const parsed = parseVerityCredentials({
            createdAt: 12,
            secret,
            token: "verity-token",
        });

        expect(parsed.stored).toEqual({ secret, token: "verity-token" });
    });

    it("rejects a file that claims both encryption formats", () => {
        expect(() =>
            parseVerityCredentials({
                encryption: { machineKey, publicKey },
                secret,
                token: "verity-token",
            }),
        ).toThrow("exactly one encryption format");
    });

    it("rejects a file that claims neither encryption format", () => {
        expect(() => parseVerityCredentials({ token: "verity-token" })).toThrow(
            "exactly one encryption format",
        );
    });

    it("rejects a key that is not 32 base64 bytes", () => {
        expect(() =>
            parseVerityCredentials({ secret: Buffer.alloc(16, 3).toString("base64"), token: "t" }),
        ).toThrow("32-byte base64");
    });

    it("rejects a file with no token", () => {
        expect(() => parseVerityCredentials({ secret })).toThrow(
            "format Verity Harness understands",
        );
    });
});
