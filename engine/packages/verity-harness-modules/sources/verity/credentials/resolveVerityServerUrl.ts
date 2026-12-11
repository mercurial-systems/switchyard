/**
 * Chooses which sync server to talk to.
 *
 * The environment wins, then this agent's own settings, then the settings of the CLI the
 * credentials came from. There is no public default: this build never contacts the vendor's relay,
 * and sync itself is forced off in configuration.
 */
export function resolveVerityServerUrl(options: {
    environment: NodeJS.ProcessEnv;
    sourceServerUrl?: string;
    targetServerUrl?: string;
}): string {
    const configured =
        options.environment.VERITY_HARNESS_RELAY_SERVER_URL?.trim() ||
        options.environment.VERITY_HARNESS_SERVER_URL?.trim();
    const url = configured || options.targetServerUrl || options.sourceServerUrl;
    if (!url) throw new Error("No sync server is configured.");
    return url.replace(/\/+$/u, "");
}
