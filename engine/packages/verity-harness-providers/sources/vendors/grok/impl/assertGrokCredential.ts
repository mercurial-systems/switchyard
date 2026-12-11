import { GrokApiKeyCredential } from "@/vendors/grok/GrokApiKeyCredential.js";
import type { GrokCredential } from "@/vendors/VendorCredential.js";

export function assertGrokCredential(credential: unknown): asserts credential is GrokCredential {
    if (credential instanceof GrokApiKeyCredential) {
        return;
    }

    const received =
        credential === null
            ? "null"
            : typeof credential === "object" && credential !== null && "name" in credential
              ? String((credential as { name: unknown }).name)
              : typeof credential;

    throw new Error(`GrokProvider requires a grok-api-key credential, received ${received}.`);
}
