import { describe, expect, it } from "vitest";

import {
    callsEmojiChecksum,
    callsEmojiForRawKey,
} from "../../../sources/mobileConnector/impl/callsEmoji.js";
import {
    createDaemonPairingKey,
    derivePairingSecrets,
    deviceTokenHash,
    pairingCommitment,
    pairingMac,
    pairingSharedSecret,
    pairingTranscriptHash,
} from "../../../sources/mobileConnector/impl/mobilePairingCrypto.js";

const filled = (value: number) => Buffer.alloc(32, value);

describe("daemon pairing crypto", () => {
    it("carries Telegram's exact emoji table", () => {
        expect(callsEmojiChecksum()).toBe(
            "c22c3a00d5a68df075fecc8cb8b730a45817a246a5ca70fa3b75d248ac5b54e9",
        );
        // Telegram's third published vector: the emoji for the raw key 00…1f.
        expect(callsEmojiForRawKey(Uint8Array.from({ length: 32 }, (_, index) => index))).toEqual([
            "🙉",
            "🇷🇺",
            "☔️",
            "✈️",
        ]);
    });

    it("reproduces the vectors computed independently with Python's hashlib and hmac", () => {
        const phone = createDaemonPairingKey(filled(1));
        const daemon = createDaemonPairingKey(filled(2));
        expect(phone.publicKey.toString("hex")).toBe(
            "a4e09292b651c278b9772c569f5fa9bb13d906b46ab68c9df9dc2b4409f8a209",
        );
        expect(daemon.publicKey.toString("hex")).toBe(
            "ce8d3ad1ccb633ec7b70c17814a5c76ecd029685050d344745ba05870e587d59",
        );
        const commitment = pairingCommitment(phone.publicKey, filled(4));
        expect(commitment.toString("hex")).toBe(
            "b005e18206cd3547a2b1dbfc1bc6e7a44b34ce14a12a093c79a68a94206c8575",
        );
        const shared = pairingSharedSecret(daemon.privateKey, phone.publicKey);
        expect(shared.toString("hex")).toBe(
            "2ed76ab549b1e73c031eb49c9448f0798aea81b698279a0c3dc3e49fbfc4b953",
        );
        const transcriptHash = pairingTranscriptHash({
            token: filled(3),
            commitment,
            phonePublicKey: phone.publicKey,
            daemonPublicKey: daemon.publicKey,
            phoneNonce: filled(4),
            daemonNonce: filled(5),
            address: "tcFixedVectorAddress",
            port: 24_781,
        });
        expect(transcriptHash.toString("hex")).toBe(
            "1504cfac0104336bbe8ad58f4e7f2059091d695124af9aa9814bab4691502238",
        );
        const secrets = derivePairingSecrets(shared, transcriptHash);
        expect(secrets.confirmKey.toString("hex")).toBe(
            "7d66468b1679a5cc33f6542cf55a770c9b3667eaa2d030b5e13179a45af10119",
        );
        expect(secrets.emoji).toEqual(["🐥", "🍑", "🇫🇷", "😛"]);
        expect(pairingMac(secrets.confirmKey, transcriptHash, "mobile").toString("hex")).toBe(
            "047d11d720522fb5b89238a972ad1aa4eeb46b80951c0ae9afbaf6b8a1f344f6",
        );
        expect(pairingMac(secrets.confirmKey, transcriptHash, "daemon").toString("hex")).toBe(
            "87c106ed82554fc46e46e39d3c41fcf1ec4ec5c02b9d3c4ea3d36e9136821f99",
        );
        expect(deviceTokenHash(secrets.deviceToken)).toBe(
            "5f8d248c43d90773f008a1fa490cbd665df09beaed75c1365a8bb1944755bab4",
        );
    });

    it("refuses low-order phone keys", () => {
        const daemon = createDaemonPairingKey();
        for (const hex of [
            "0000000000000000000000000000000000000000000000000000000000000000",
            "0100000000000000000000000000000000000000000000000000000000000000",
            "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
            "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
            "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
        ]) {
            expect(() => pairingSharedSecret(daemon.privateKey, Buffer.from(hex, "hex"))).toThrow(
                "The phone's public key is not usable for pairing.",
            );
        }
    });
});
