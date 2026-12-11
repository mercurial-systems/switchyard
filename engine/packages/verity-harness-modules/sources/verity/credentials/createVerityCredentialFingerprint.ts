import { createHash } from "node:crypto";

import type { StoredVerityCredentials } from "../VerityCredentials.js";

/**
 * Computes a stable, non-secret identity for one parsed Verity Harness credential.
 *
 * The parsed stored shape contains exactly one encryption form. Rebuilding that
 * shape explicitly keeps the digest independent of source key order and fields
 * Verity Harness does not understand.
 */
export function createVerityCredentialFingerprint(credentials: StoredVerityCredentials): string {
    if ((credentials.secret === undefined) === (credentials.encryption === undefined)) {
        throw new Error(
            "A Verity Harness credential fingerprint needs exactly one encryption format.",
        );
    }
    const canonical =
        credentials.secret !== undefined
            ? JSON.stringify({
                  encryption: "legacy",
                  secret: credentials.secret,
                  token: credentials.token,
              })
            : JSON.stringify({
                  encryption: "dataKey",
                  machineKey: credentials.encryption!.machineKey,
                  publicKey: credentials.encryption!.publicKey,
                  token: credentials.token,
              });
    return createHash("sha256").update(canonical).digest("hex");
}
