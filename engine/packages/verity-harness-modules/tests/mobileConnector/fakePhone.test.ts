import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { callsEmojiChecksum } from "../../sources/mobileConnector/impl/callsEmoji.js";
import {
    commitment,
    derive,
    mac,
    phoneKey,
    specEmoji,
    specEmojiTable,
} from "./support/fakePhone.js";

const filled = (value: number) => Buffer.alloc(32, value);

/**
 * The test phone is a second implementation of the API.md mobile connector. Pinning it to the specification's
 * table and vectors is what makes its agreement with the daemon a real cross-check.
 */
describe("the test phone follows the API.md mobile connector", () => {
    it("reads the exact Telegram table from the specification", () => {
        const table = specEmojiTable();
        expect(table).toHaveLength(333);
        expect(createHash("sha256").update(table.join("\n"), "utf8").digest("hex")).toBe(
            "c22c3a00d5a68df075fecc8cb8b730a45817a246a5ca70fa3b75d248ac5b54e9",
        );
        expect(callsEmojiChecksum()).toBe(
            "c22c3a00d5a68df075fecc8cb8b730a45817a246a5ca70fa3b75d248ac5b54e9",
        );
        const counting = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
        expect(specEmoji(Buffer.alloc(32))).toEqual(["😉", "😉", "😉", "😉"]);
        expect(specEmoji(counting)).toEqual(["💍", "☔️", "📅", "🍞"]);
        expect(specEmoji(createHash("sha256").update(counting).digest())).toEqual([
            "🙉",
            "🇷🇺",
            "☔️",
            "✈️",
        ]);
    });

    it("reproduces the specification's fixed vectors", () => {
        const own = phoneKey(filled(1));
        const daemon = phoneKey(filled(2));
        expect(own.publicKey.toString("hex")).toBe(
            "a4e09292b651c278b9772c569f5fa9bb13d906b46ab68c9df9dc2b4409f8a209",
        );
        const committed = commitment(own.publicKey, filled(4));
        expect(committed.toString("hex")).toBe(
            "b005e18206cd3547a2b1dbfc1bc6e7a44b34ce14a12a093c79a68a94206c8575",
        );
        const secrets = derive({
            own,
            daemonPublicKey: daemon.publicKey,
            token: filled(3),
            commitment: committed,
            phoneNonce: filled(4),
            daemonNonce: filled(5),
            address: "tcFixedVectorAddress",
            port: 24_781,
        });
        expect(secrets.sharedSecret.toString("hex")).toBe(
            "2ed76ab549b1e73c031eb49c9448f0798aea81b698279a0c3dc3e49fbfc4b953",
        );
        expect(secrets.transcriptHash.toString("hex")).toBe(
            "1504cfac0104336bbe8ad58f4e7f2059091d695124af9aa9814bab4691502238",
        );
        expect(secrets.emojiKey.toString("hex")).toBe(
            "db13c3369f2c423f0882e4edd4c726d2d09b29e6cf3b9115ce5ea72fa01d7883",
        );
        expect(secrets.deviceToken.toString("hex")).toBe(
            "adeefdd089d2127e9c3b71ad3c3c7f400d7ef9e7fa5f025b536bb6907409561e",
        );
        expect(mac(secrets, "mobile").toString("hex")).toBe(
            "047d11d720522fb5b89238a972ad1aa4eeb46b80951c0ae9afbaf6b8a1f344f6",
        );
        expect(mac(secrets, "daemon").toString("hex")).toBe(
            "87c106ed82554fc46e46e39d3c41fcf1ec4ec5c02b9d3c4ea3d36e9136821f99",
        );
        expect(secrets.emoji).toEqual(["🐥", "🍑", "🇫🇷", "😛"]);
    });
});
