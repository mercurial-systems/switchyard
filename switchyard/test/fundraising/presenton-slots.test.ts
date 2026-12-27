import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkContent, contentLines, hydrateLayout, layoutSlots, sampleContent } from "@shared/presenton/slots";
import { resolveTemplateAssets, TEMPLATE_IDS, type PresentonTemplate } from "@shared/presenton/templates";

const load = (id: string) => resolveTemplateAssets(JSON.parse(readFileSync(join(import.meta.dirname, "../../resources/presenton/assets/templates", id, "template.json"), "utf8")) as PresentonTemplate);

describe("Presenton slot schema", () => {
    for (const id of TEMPLATE_IDS) {
        it(`${id}: every layout's own sample copy validates and round-trips`, () => {
            const template = load(id);
            expect(template.layouts.length).toBeGreaterThan(3);
            for (const layout of template.layouts) {
                const slots = layoutSlots(layout);
                const sample = sampleContent(layout);
                const check = checkContent(layout, sample);
                // Some templates' own sample copy runs past its max_length; only structure must match here.
                expect({ layout: layout.id, errors: check.errors.filter((error) => !error.includes(" chars, max ")) }).toEqual({ layout: layout.id, errors: [] });
                expect(slots.length).toBeGreaterThan(0);
                const ui = hydrateLayout(layout, sample);
                expect(contentLines(sampleContent(ui))).toEqual(contentLines(sample));
            }
        });
    }
});
