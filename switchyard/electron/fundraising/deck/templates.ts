import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { resources } from "../paths";
import { resolveTemplateAssets, TEMPLATE_IDS, type PresentonTemplate } from "@shared/presenton/templates";

/** Vendored Presenton templates, fonts and placeholders. */
export const PRESENTON_ASSETS = join(resources, "presenton/assets");

const cache = new Map<string, PresentonTemplate>();
export async function loadTemplate(id: string): Promise<PresentonTemplate> {
    if (!(TEMPLATE_IDS as readonly string[]).includes(id)) throw new Error(`Unknown template "${id}". Available: ${TEMPLATE_IDS.join(", ")}.`);
    const cached = cache.get(id);
    if (cached) return cached;
    const template = resolveTemplateAssets(JSON.parse(await readFile(join(PRESENTON_ASSETS, "templates", id, "template.json"), "utf8")) as PresentonTemplate);
    cache.set(id, template);
    return template;
}
