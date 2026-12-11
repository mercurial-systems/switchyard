import type { BedrockAwsCredential } from "@/vendors/bedrock/BedrockAwsCredential.js";
import type { BedrockBearerTokenCredential } from "@/vendors/bedrock/BedrockBearerTokenCredential.js";
import type { ClaudeApiKeyCredential } from "@/vendors/claude/ClaudeApiKeyCredential.js";
import type { ClaudeAuthTokenCredential } from "@/vendors/claude/ClaudeAuthTokenCredential.js";
import type { ClaudeCodeCredential } from "@/vendors/claude/ClaudeCodeCredential.js";
import type { ClaudeOAuthCredential } from "@/vendors/claude/ClaudeOAuthCredential.js";
import type { CodexApiKeyCredential } from "@/vendors/codex/CodexApiKeyCredential.js";
import type { GeminiApiKeyCredential } from "@/vendors/gemini/GeminiApiKeyCredential.js";
import type { GrokApiKeyCredential } from "@/vendors/grok/GrokApiKeyCredential.js";

export type BedrockCredential = BedrockAwsCredential | BedrockBearerTokenCredential;

export type ClaudeCredential =
    | ClaudeApiKeyCredential
    | ClaudeAuthTokenCredential
    | ClaudeCodeCredential
    | ClaudeOAuthCredential;

export type AnthropicCredential = BedrockCredential | ClaudeCredential;

/** An OpenAI API key. ChatGPT sign-ins reach Codex only through `codex app-server`. */
export type CodexCredential = CodexApiKeyCredential;

export type CodexProviderCredential = BedrockCredential | CodexCredential;

export type GeminiCredential = GeminiApiKeyCredential;

/** An xAI API key. The Grok CLI's session and its proxy are not used by this build. */
export type GrokCredential = GrokApiKeyCredential;

export type VendorCredential =
    | AnthropicCredential
    | CodexCredential
    | GeminiCredential
    | GrokCredential;

export function isBedrockCredential(value: unknown): value is BedrockCredential {
    if (typeof value !== "object" || value === null || !("name" in value)) return false;
    const name = (value as { name: unknown }).name;
    return name === "bedrock-aws" || name === "bedrock-bearer-token";
}
