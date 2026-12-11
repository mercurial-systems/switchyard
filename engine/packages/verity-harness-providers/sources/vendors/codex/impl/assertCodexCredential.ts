import { isBedrockCredential, type CodexProviderCredential } from "@/vendors/VendorCredential.js";

export function assertCodexCredential(value: unknown): asserts value is CodexProviderCredential {
    if (
        typeof value === "object" &&
        value !== null &&
        "name" in value &&
        ((value as { name: unknown }).name === "codex-api-key" || isBedrockCredential(value))
    )
        return;
    throw new Error("CodexProvider requires an OpenAI API key or a Bedrock credential.");
}
