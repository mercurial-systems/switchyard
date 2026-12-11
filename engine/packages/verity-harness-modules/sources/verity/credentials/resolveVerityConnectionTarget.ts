import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { getVerityPaths } from "./getVerityPaths.js";
import { resolveVerityHome } from "./resolveVerityHome.js";
import { resolveVerityServerUrl } from "./resolveVerityServerUrl.js";

export interface VerityConnectionTarget {
    readonly credentialsPath: string;
    readonly serverUrl: string;
    readonly settingsPath: string;
}

/** Resolves where a new pairing is stored and which Verity Harness server authorizes it. */
export async function resolveVerityConnectionTarget(options: {
    adoptExternalSettings?: boolean;
    dataDirectory: string;
    environment?: NodeJS.ProcessEnv;
    homeDirectory?: string;
}): Promise<VerityConnectionTarget> {
    const environment = options.environment ?? process.env;
    const homeDirectory = options.homeDirectory ?? homedir();
    const targetPaths = getVerityPaths(options.dataDirectory);
    const sourceHome = resolveVerityHome(environment, homeDirectory);
    const [sourceSettings, targetSettings] = await Promise.all([
        options.adoptExternalSettings === false
            ? undefined
            : readJson(join(sourceHome, "settings.json")),
        readJson(targetPaths.settingsPath),
    ]);
    const sourceServerUrl = readString(sourceSettings, "serverUrl");
    const targetServerUrl = readString(targetSettings, "serverUrl");
    return {
        credentialsPath: targetPaths.credentialsPath,
        serverUrl: resolveVerityServerUrl({
            environment,
            ...(sourceServerUrl === undefined ? {} : { sourceServerUrl }),
            ...(targetServerUrl === undefined ? {} : { targetServerUrl }),
        }),
        settingsPath: targetPaths.settingsPath,
    };
}

async function readJson(path: string): Promise<unknown | undefined> {
    try {
        return JSON.parse(await readFile(path, "utf8")) as unknown;
    } catch {
        return undefined;
    }
}

function readString(value: unknown, key: string): string | undefined {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const candidate = (value as Record<string, unknown>)[key];
    return typeof candidate === "string" && candidate.trim().length > 0
        ? candidate.trim()
        : undefined;
}
