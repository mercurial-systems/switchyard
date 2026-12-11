import { describe, expect, it } from "vitest";

import { createVerityCredentialFingerprint } from "../../sources/verity/credentials/createVerityCredentialFingerprint.js";
import { parseVerityCredentials } from "../../sources/verity/credentials/parseVerityCredentials.js";

const secret = Buffer.alloc(32, 3).toString("base64");

describe("createVerityCredentialFingerprint", () => {
    it("is canonical for the parsed stored credential and exposes no credential material", () => {
        const first = parseVerityCredentials({
            ignored: "first",
            secret,
            token: "verity-token",
        });
        const second = parseVerityCredentials({
            token: "verity-token",
            secret,
            ignored: "second",
        });

        const fingerprint = createVerityCredentialFingerprint(first.stored);
        expect(fingerprint).toBe(createVerityCredentialFingerprint(second.stored));
        expect(fingerprint).toMatch(/^[0-9a-f]{64}$/u);
        expect(fingerprint).not.toContain(secret);
        expect(fingerprint).not.toContain("verity-token");
    });

    it("changes when any credential-bearing field changes", () => {
        const first = parseVerityCredentials({ secret, token: "first-token" });
        const second = parseVerityCredentials({ secret, token: "second-token" });

        expect(createVerityCredentialFingerprint(first.stored)).not.toBe(
            createVerityCredentialFingerprint(second.stored),
        );
    });
});
