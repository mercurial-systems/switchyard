// Brand and removed-feature census of a built bundle.
// usage: node scripts/census.mjs <dir>   (exit 1 when a brand word is found outside CREDITS.md)
// Text files are read whole; binary files (fonts, images, wasm) by printable strings, like strings(1).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("usage: node scripts/census.mjs <dir>");
const BRAND = { happy: /happy/gi, slopus: /slopus/gi, "cluster-fluster": /cluster-fluster/gi };
const REMOVED = {
    posthog: /posthog/gi,
    workos: /workos/gi,
    tailcat: /tailcat/gi,
    "gpt-live": /gpt-?live/gi,
    ghostty: /ghostty/gi,
    blocknote: /blocknote/gi,
    mantine: /mantine/gi,
    dicebear: /dicebear/gi,
    "chief of staff": /chief[ _-]?of[ _-]?staff/gi,
};
const TEXT = /\.(js|mjs|css|html|json|svg|txt|md|map)$/i;

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path, out);
        else out.push(path);
    }
    return out;
}

const totals = {};
const hosts = new Map();
let brandHits = 0;
for (const path of walk(root)) {
    // The notices must name upstream; they are the one allowed exception.
    if (path.endsWith("CREDITS.md")) continue;
    const buffer = readFileSync(path);
    const text = TEXT.test(path)
        ? buffer.toString("utf8")
        : (buffer.toString("latin1").match(/[\x20-\x7e]{4,}/g) ?? []).join("\n");
    const name = relative(root, path);
    for (const [label, re] of Object.entries({ ...BRAND, ...REMOVED })) {
        const n = (text.match(re) ?? []).length;
        if (n === 0) continue;
        totals[label] = (totals[label] ?? 0) + n;
        if (label in BRAND) brandHits += n;
        const line = text.split("\n").find((l) => new RegExp(re.source, "i").test(l)) ?? "";
        const at = line.search(new RegExp(re.source, "i"));
        console.log(`${label}: ${name} x${n}  …${line.slice(Math.max(0, at - 60), at + 60)}…`);
    }
    if (TEXT.test(path))
        for (const match of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi))
            hosts.set(match[1].toLowerCase(), (hosts.get(match[1].toLowerCase()) ?? 0) + 1);
}
console.log("\ntotals:", JSON.stringify(totals));
console.log("hosts named in text:", JSON.stringify(Object.fromEntries([...hosts].sort((a, b) => b[1] - a[1]))));
process.exit(brandHits > 0 ? 1 : 0);
