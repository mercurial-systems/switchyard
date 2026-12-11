import { Type, type Static } from "@sinclair/typebox";

/**
 * Which envelope Verity Harness uses for this account.
 *
 * `legacy` accounts encrypt every payload directly with the account secret.
 * `dataKey` accounts encrypt with a per-scope AES key that is wrapped to the
 * account public key, so the account secret never leaves the phone.
 */
export const verityEncryptionVariantSchema = Type.Union([
    Type.Literal("dataKey"),
    Type.Literal("legacy"),
]);
export type VerityEncryptionVariant = Static<typeof verityEncryptionVariantSchema>;

/** The `access.key` file as Verity Harness writes it. Unknown fields are preserved by Verity Harness and ignored here. */
export const verityCredentialsFileSchema = Type.Object({
    encryption: Type.Optional(
        Type.Object({
            machineKey: Type.String({ minLength: 1 }),
            publicKey: Type.String({ minLength: 1 }),
        }),
    ),
    secret: Type.Optional(Type.String({ minLength: 1 })),
    token: Type.String({ minLength: 1 }),
});
export type VerityCredentialsFile = Static<typeof verityCredentialsFileSchema>;

/** The credentials exactly as they are stored back to disk, with keys still base64. */
export const storedVerityCredentialsSchema = Type.Object({
    encryption: Type.Optional(
        Type.Object({
            machineKey: Type.String({ minLength: 1 }),
            publicKey: Type.String({ minLength: 1 }),
        }),
    ),
    secret: Type.Optional(Type.String({ minLength: 1 })),
    token: Type.String({ minLength: 1 }),
});
export type StoredVerityCredentials = Static<typeof storedVerityCredentialsSchema>;

/** The credentials in the form the clients use, with keys decoded to raw bytes. */
export type VerityCredentials =
    | {
          encryption: { secret: Uint8Array; type: "legacy" };
          token: string;
      }
    | {
          encryption: { machineKey: Uint8Array; publicKey: Uint8Array; type: "dataKey" };
          token: string;
      };

/** Everything the Verity Harness clients need to reach the account this machine is signed in to. */
export interface VerityConnectionConfiguration {
    /** Standalone-only external CLI home; absent for isolated team connections. */
    cliHome?: string;
    /** Canonical SHA-256 identity of the stored credentials, safe to compare and persist. */
    credentialFingerprint: string;
    credentials: VerityCredentials;
    credentialsPath: string;
    /** The directory holding this agent's copy of the Verity Harness credentials, settings and machine identity. */
    verityHome: string;
    /** Whether the credentials were just copied in from a Verity Harness CLI installation. */
    imported: boolean;
    machineId?: string;
    serverUrl: string;
}
