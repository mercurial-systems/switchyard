// Vendors Presenton (Apache-2.0) code and assets into Runway. Re-run to update or add templates:
//   node scripts/vendor-presenton.mjs /path/to/presenton-main [template ...]
// Code → src/fundraising/presenton (imports rewritten to relative, Apache header added).
// Templates, fonts, placeholders → resources/presenton/assets (served by main as presenton://assets/…).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const source = resolve(process.argv[2] ?? "../../../presenton-main");
const templates = process.argv.length > 3 ? process.argv.slice(3) : ["general", "modern", "swift", "standard", "momentum", "mosaic", "signal", "executive", "pulse", "landmark"];
const next = join(source, "servers/nextjs");
const code = resolve("src/fundraising/presenton");
const assets = resolve("resources/presenton/assets");

const files = [
    "lib/template-v2-json-to-html.ts", "lib/chart-browser.ts", "lib/math.ts", "lib/svg-color.ts",
    "components/slide-editor/charts/chart-data.ts",
    "components/slide-editor/infographics/infographic-editing.ts", "components/slide-editor/infographics/infographic-icons.ts",
    "components/slide-editor/layout/flowLayout.ts", "components/slide-editor/layout/wrappedFlexLayout.ts",
    "components/slide-editor/text/local-fonts.ts", "components/slide-editor/text/markdown-text.ts",
    "components/slide-editor/text/template-v2-text-editing.ts", "components/slide-editor/text/template-v2-text.ts",
    "components/slide-editor/text/text-line-height.ts", "components/slide-editor/text/text-runs.ts",
    "components/slide-editor/types.ts",
    "app/(presentation-generator)/components/TemplateV2HtmlSlidePreview.tsx",
];
const header = (path) => `// Ported from Presenton (https://github.com/presenton/presenton), Apache-2.0.\n// Original: servers/nextjs/${path}. Modified for Runway: imports, asset URLs (see src/fundraising/presenton/README.md).\n`;
const outPath = (path) => join(code, path.replace("app/(presentation-generator)/components/", "components/"));

// Only vendored files are replaced; Runway shims (e.g. utils/api.ts) live beside them.
for (const path of files) {
    let text = readFileSync(join(next, path), "utf8");
    const target = outPath(path);
    text = text.replace(/(from\s+|import\(\s*)["']@\/([^"']+)["']/g, (_, lead, spec) => {
        let rel = relative(dirname(target), outPath(spec)).replaceAll("\\", "/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return `${lead}"${rel}"`;
    });
    text = text.replace(/^"use client";\n/, "");
    // Assets come from main's presenton:// protocol instead of Next's /vendor and /static routes.
    text = text.replaceAll("`/vendor/fonts/", "`presenton://assets/fonts/").replaceAll("\"/vendor/fonts/", "\"presenton://assets/fonts/");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, header(path) + text);
}

// Runway patches (kept here so re-vendoring reapplies them).
const patch = (path, edit) => {
    const target = outPath(path);
    const before = readFileSync(target, "utf8");
    const after = edit(before);
    if (after === before) throw new Error(`patch did not apply: ${path}`);
    writeFileSync(target, after);
};
patch("lib/chart-browser.ts", (text) => {
    // Chart.js from npm instead of injecting /vendor scripts (no Next server; CSP allows only 'self').
    const start = text.indexOf("export function loadChartBrowserRuntime");
    return `import { Chart as ChartJs } from "chart.js/auto";\nimport ChartJsDataLabels from "chartjs-plugin-datalabels";\n${text.slice(0, start)}let runtime: Promise<ChartBrowserRuntime> | undefined;\nexport function loadChartBrowserRuntime(): Promise<ChartBrowserRuntime> {\n    runtime ??= Promise.resolve().then(() => {\n        const Chart = ChartJs as unknown as ChartConstructorLike;\n        Chart.register(ChartJsDataLabels);\n        return { Chart, ChartDataLabels: ChartJsDataLabels };\n    });\n    return runtime;\n}\n`;
});
patch("lib/template-v2-json-to-html.ts", (text) => {
    // data-rw-slot on hydrated slot text and images so the builder can edit them in place.
    const textStart = text.indexOf("function renderText(item: JsonRecord");
    const imageStart = text.indexOf("function renderImage(item: JsonRecord");
    const mark = (from, to, a, b) => text.slice(0, from) + text.slice(from, to).replaceAll(a, b) + text.slice(to);
    text = mark(textStart, text.indexOf("function renderTextList"), "return `<div style=", "return `<div${slotAttribute(item)} style=");
    text = mark(imageStart, text.indexOf("function renderText(item"), "return `<div style=", "return `<div${slotAttribute(item)} style=");
    text = mark(imageStart, text.indexOf("function renderText(item"), "return `<img alt=", "return `<img${slotAttribute(item)} alt=");
    return `${text}\n// Runway: marks hydrated slot elements (see shared/fundraising/presenton/slots.ts) for in-place editing.\nfunction slotAttribute(item: JsonRecord): string {\n  const slot = readString(item.__rw_slot);\n  return slot ? \` data-rw-slot="\${escapeAttribute(slot)}"\` : "";\n}\n`;
});

rmSync(assets, { recursive: true, force: true });
mkdirSync(join(assets, "templates"), { recursive: true });
const families = new Set();
for (const id of templates) {
    cpSync(join(source, "templates", id), join(assets, "templates", id), { recursive: true });
    const template = JSON.parse(readFileSync(join(source, "templates", id, "template.json"), "utf8"));
    for (const [, url] of Object.entries(template.fonts ?? {})) {
        const family = /family=([^:&]+)/.exec(String(url))?.[1];
        if (family) families.add(decodeURIComponent(family.replaceAll("+", " ")).toLowerCase().replaceAll(" ", ""));
    }
}
// Google-hosted families map to Presenton's bundled copies (public/vendor/fonts/<category>/<family>).
for (const category of ["sans_serif", "serif", "display"]) {
    for (const family of families) {
        const dir = join(next, "public/vendor/fonts", category, family);
        if (existsSync(dir)) cpSync(dir, join(assets, "fonts", category, family), { recursive: true });
    }
}
cpSync(join(source, "servers/fastapi/static/images"), join(assets, "static/images"), { recursive: true });
cpSync(join(source, "servers/fastapi/static/icons/placeholder.svg"), join(assets, "static/icons/placeholder.svg"));
cpSync(join(source, "LICENSE"), join(assets, "LICENSE-presenton"));
console.log(`vendored ${files.length} files, templates: ${templates.join(", ")}, font families: ${[...families].join(", ")}`);
