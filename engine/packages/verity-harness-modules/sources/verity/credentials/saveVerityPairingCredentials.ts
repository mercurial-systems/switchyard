import { readFile } from "node:fs/promises";

import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

import type { StoredVerityCredentials } from "../VerityCredentials.js";
import type { VerityConnectionTarget } from "./resolveVerityConnectionTarget.js";
import { writeVerityJsonFile } from "./writeVerityJsonFile.js";

const veritySettingsSchema = Type.Record(Type.String(), Type.Unknown());

/** Persists the authorized credentials with the Verity Harness server that issued them. */
export async function saveVerityPairingCredentials(
    target: VerityConnectionTarget,
    credentials: StoredVerityCredentials,
): Promise<void> {
    const settings = await readSettings(target.settingsPath);
    await writeVerityJsonFile(target.settingsPath, { ...settings, serverUrl: target.serverUrl });
    await writeVerityJsonFile(target.credentialsPath, credentials);
}

async function readSettings(path: string): Promise<Record<string, unknown>> {
    try {
        const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
        return Value.Check(veritySettingsSchema, parsed) ? parsed : {};
    } catch {
        return {};
    }
}
