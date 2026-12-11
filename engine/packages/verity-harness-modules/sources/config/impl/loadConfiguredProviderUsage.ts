import type { ProviderUsage } from "@verity-harness/providers";

import type { VerityHarnessConfigValues } from "../ConfigModule.js";

export interface LoadConfiguredProviderUsageOptions {
    readonly environment: NodeJS.ProcessEnv;
    readonly providerId: string;
    readonly providers: VerityHarnessConfigValues["providers"];
    readonly ignoreEnabled?: boolean;
    readonly signal?: AbortSignal;
}

/**
 * Whether an account can be asked for its usage at all. In this build none can: Claude's windows
 * arrive in band from the Agent SDK's rate-limit events, Codex is measured by codex app-server, and
 * the vendors' account-usage endpoints (Anthropic OAuth usage, ChatGPT /wham/usage, the Grok CLI
 * proxy's billing) are never called with a stored sign-in.
 */
export function hasConfiguredProviderUsageSource(
    _providers: VerityHarnessConfigValues["providers"],
    _providerId: string,
): boolean {
    return false;
}

/** No vendor usage endpoint is ever asked; see {@link hasConfiguredProviderUsageSource}. */
export function loadConfiguredProviderUsage(
    _options: LoadConfiguredProviderUsageOptions,
): Promise<ProviderUsage | null> {
    return Promise.resolve(null);
}
