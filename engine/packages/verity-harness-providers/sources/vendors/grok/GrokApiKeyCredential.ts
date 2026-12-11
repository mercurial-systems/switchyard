import { BaseCredential } from "@/core/BaseCredential.js";

export type GrokApiKeyCredentialValue = {
    readonly source: "api-key";
    readonly token: string;
};

export interface GrokApiKeyCredentialLoadOptions {
    apiKey?: string;
    env?: NodeJS.ProcessEnv;
}

/** An xAI API key, explicit or from XAI_API_KEY. The Grok CLI's own sign-in is never read. */

export class GrokApiKeyCredential extends BaseCredential<
    "grok-api-key",
    GrokApiKeyCredentialValue
> {
    static async tryLoad(
        options: GrokApiKeyCredentialLoadOptions = {},
    ): Promise<GrokApiKeyCredential | null> {
        const env = options.env ?? process.env;
        const explicitApiKey = options.apiKey?.trim();
        if (explicitApiKey) {
            return new GrokApiKeyCredential({ source: "api-key", token: explicitApiKey });
        }

        const environmentApiKey = env.XAI_API_KEY?.trim();
        if (environmentApiKey) {
            return new GrokApiKeyCredential({ source: "api-key", token: environmentApiKey });
        }

        return null;
    }

    private constructor(credential: GrokApiKeyCredentialValue) {
        super("grok-api-key", credential);
    }
}
