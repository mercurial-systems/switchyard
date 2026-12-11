import { isAbsolute, join } from "node:path";

/**
 * Locates the sync CLI home credentials would be imported from. In this build that is only ever an
 * explicitly named folder (configuration passes the engine's own root); there is no default home
 * fallback, so the person's own install is never read.
 */
export function resolveVerityHome(environment: NodeJS.ProcessEnv, homeDirectory: string): string {
    const configured = environment.VERITY_HARNESS_HOME_DIR?.trim();
    if (!configured) throw new Error("No sync home is configured.");
    const expanded = configured.startsWith("~")
        ? join(homeDirectory, configured.slice(1))
        : configured;
    return isAbsolute(expanded) ? expanded : join(homeDirectory, expanded);
}
