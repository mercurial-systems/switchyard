import { inflateRawSync, inflateSync } from "node:zlib";

const MAX_TEXT = 200_000;

export function mimeFor(name: string): string {
    const ext = name.toLowerCase().split(".").pop() ?? "";
    return ({
        pdf: "application/pdf",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        csv: "text/csv", md: "text/markdown", txt: "text/plain", json: "application/json",
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    } as Record<string, string>)[ext] ?? "application/octet-stream";
}

/** Plain text from the formats founders keep in a data room; null when Switchyard can't read it locally. */
export function extractText(name: string, bytes: Buffer): string | null {
    const mime = mimeFor(name);
    let text: string | null = null;
    if (mime.startsWith("text/") || mime === "application/json") text = bytes.toString("utf8");
    else if (mime === "application/pdf") text = pdfText(bytes);
    else if (mime.endsWith("wordprocessingml.document")) text = docxText(unzip(bytes));
    else if (mime.endsWith("spreadsheetml.sheet")) text = xlsxText(unzip(bytes));
    else if (mime.endsWith("presentationml.presentation")) text = pptxText(unzip(bytes));
    return text === null ? null : text.slice(0, MAX_TEXT);
}

// ── ZIP (Office files) ──────────────────────────────────────────────────────

/** Reads a zip's central directory; stored and deflated entries only (what Office writes). */
export function unzip(bytes: Buffer): Map<string, Buffer> {
    const files = new Map<string, Buffer>();
    let end = bytes.length - 22;
    while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new Error("Not a zip file.");
    const count = bytes.readUInt16LE(end + 10);
    let at = bytes.readUInt32LE(end + 16);
    for (let i = 0; i < count; i++) {
        if (bytes.readUInt32LE(at) !== 0x02014b50) break;
        const method = bytes.readUInt16LE(at + 10);
        const size = bytes.readUInt32LE(at + 20);
        const nameLength = bytes.readUInt16LE(at + 28);
        const skip = nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
        const name = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
        const local = bytes.readUInt32LE(at + 42);
        const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
        const data = bytes.subarray(start, start + size);
        if (method === 0) files.set(name, data);
        else if (method === 8) files.set(name, inflateRawSync(data));
        at += 46 + skip;
    }
    return files;
}

const entities = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const xmlText = (xml: string, para: RegExp, run: RegExp) =>
    xml.split(para).map((chunk) => [...chunk.matchAll(run)].map((m) => entities(m[1] ?? "")).join("")).filter((line) => line.trim()).join("\n");

function docxText(zip: Map<string, Buffer>): string {
    const xml = zip.get("word/document.xml")?.toString("utf8") ?? "";
    return xmlText(xml.replace(/<w:tab\/>/g, "<w:t>\t</w:t>"), /<\/w:p>/, /<w:t[^>]*>([^<]*)<\/w:t>/g);
}

function pptxText(zip: Map<string, Buffer>): string {
    const slides = [...zip.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    return slides.map((name, i) => `--- Slide ${i + 1} ---\n${xmlText(zip.get(name)!.toString("utf8"), /<\/a:p>/, /<a:t>([^<]*)<\/a:t>/g)}`).join("\n");
}

function xlsxText(zip: Map<string, Buffer>): string {
    const shared = [...(zip.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)]
        .map((m) => [...(m[1] ?? "").matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => entities(t[1] ?? "")).join(""));
    const names = [...(zip.get("xl/workbook.xml")?.toString("utf8") ?? "").matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => entities(m[1] ?? ""));
    const sheets = [...zip.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    return sheets.map((name, i) => {
        const rows = [...zip.get(name)!.toString("utf8").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
            [...(row[1] ?? "").matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((cell) => {
                const attrs = cell[1] ?? "", inner = cell[2] ?? "";
                const value = inner.match(/<v>([^<]*)<\/v>/)?.[1] ?? inner.match(/<t[^>]*>([^<]*)<\/t>/)?.[1] ?? "";
                return /t="s"/.test(attrs) ? (shared[Number(value)] ?? "") : entities(value);
            }).join(","));
        return `--- Sheet: ${names[i] ?? i + 1} ---\n${rows.join("\n")}`;
    }).join("\n");
}

// ── PDF ─────────────────────────────────────────────────────────────────────

/**
 * Text from a PDF's content streams: Flate streams, Tj/TJ/'/" strings, and ToUnicode CMaps for
 * CID fonts (what Chromium's print-to-PDF writes). Not a full PDF parser: encrypted PDFs, object
 * streams holding fonts, and scanned images yield little or nothing.
 */
// ponytail: hand-rolled extractor; swap in pdf.js if founders' PDFs come back empty.
export function pdfText(bytes: Buffer): string {
    const raw = bytes.toString("latin1");
    const streams = new Map<string, string>();
    const objects = new Map<string, string>();
    for (const m of raw.matchAll(/(\d+) (\d+) obj([\s\S]*?)endobj/g)) {
        const id = `${m[1]} ${m[2]}`;
        const body = m[3] ?? "";
        objects.set(id, body);
        const s = body.match(/^([\s\S]*?)stream\r?\n([\s\S]*?)\r?\nendstream/);
        if (!s) continue;
        const dict = s[1] ?? "", data = Buffer.from(s[2] ?? "", "latin1");
        try {
            streams.set(id, /FlateDecode/.test(dict) ? inflateSync(data).toString("latin1") : /\/Filter/.test(dict) ? "" : data.toString("latin1"));
        } catch {
            streams.set(id, "");
        }
    }
    // Font resource name → ToUnicode map, per font object; resolved through each page's /Font dict.
    const cmaps = new Map<string, Map<number, string>>();
    for (const [id, body] of objects) {
        const ref = body.match(/\/ToUnicode (\d+ \d+) R/)?.[1];
        if (ref && streams.has(ref)) cmaps.set(id, parseCMap(streams.get(ref)!));
    }
    const lines: string[] = [];
    for (const [id, body] of objects) {
        if (!/\/Type\s*\/Page\b/.test(body)) continue;
        const fonts = new Map<string, Map<number, string>>();
        const fontDict = body.match(/\/Font\s*<<([\s\S]*?)>>/)?.[1] ?? objects.get(body.match(/\/Font (\d+ \d+) R/)?.[1] ?? "") ?? "";
        for (const f of fontDict.matchAll(/\/([^\s/]+)\s+(\d+ \d+) R/g)) { const map = cmaps.get(f[2]!); if (map) fonts.set(f[1]!, map); }
        const resources = body.match(/\/Resources (\d+ \d+) R/)?.[1];
        if (resources) for (const f of (objects.get(resources)?.match(/\/Font\s*<<([\s\S]*?)>>/)?.[1] ?? "").matchAll(/\/([^\s/]+)\s+(\d+ \d+) R/g)) { const map = cmaps.get(f[2]!); if (map) fonts.set(f[1]!, map); }
        const contents = body.match(/\/Contents\s*(\[[^\]]*\]|\d+ \d+ R)/)?.[1] ?? "";
        const text = [...contents.matchAll(/(\d+ \d+) R/g)].map((m) => streams.get(m[1]!) ?? "").join("\n");
        lines.push(contentText(text, fonts));
        void id;
    }
    return lines.join("\n\f\n").replace(/[ \t]+\n/g, "\n").trim();
}

function parseCMap(cmap: string): Map<number, string> {
    const map = new Map<number, string>();
    const hex = (h: string) => { let s = ""; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return s; };
    for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const m of (block[1] ?? "").matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1]!, 16), hex(m[2]!));
    }
    for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
        for (const m of (block[1] ?? "").matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g)) {
            const lo = parseInt(m[1]!, 16), hi = parseInt(m[2]!, 16), dst = m[3]!;
            if (dst.startsWith("[")) [...dst.matchAll(/<([0-9a-fA-F]+)>/g)].forEach((d, i) => map.set(lo + i, hex(d[1]!)));
            else { const base = hex(dst.slice(1, -1)); for (let c = lo; c <= hi && c - lo < 65536; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo)); }
        }
    }
    return map;
}

function contentText(content: string, fonts: Map<string, Map<number, string>>): string {
    let font: Map<number, string> | undefined;
    let out = "";
    const decode = (token: string): string => {
        if (token.startsWith("<")) {
            const h = token.slice(1, -1).replace(/\s/g, "");
            if (font) { let s = ""; for (let i = 0; i + 4 <= h.length; i += 4) s += font.get(parseInt(h.slice(i, i + 4), 16)) ?? ""; return s; }
            let s = ""; for (let i = 0; i + 2 <= h.length; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2), 16)); return s;
        }
        const literal = token.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_m, e: string) => /^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8)) : ({ n: "\n", r: "", t: "\t", b: "", f: "", "(": "(", ")": ")", "\\": "\\" } as Record<string, string>)[e]!);
        if (!font) return literal;
        let s = ""; for (const ch of literal) s += font.get(ch.charCodeAt(0)) ?? ch; return s;
    };
    const tokens = /\/([^\s/<>[\]()]+)\s+[\d.]+\s+Tf|(\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>)\s*(Tj|'|")|\[((?:\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>|[^\]])*)\]\s*TJ|(T\*|ET|Td|TD|Tm)\b/g;
    for (const m of content.matchAll(tokens)) {
        if (m[1]) font = fonts.get(m[1]);
        else if (m[2]) out += (m[3] === "Tj" ? "" : "\n") + decode(m[2]);
        else if (m[4] !== undefined) {
            for (const part of m[4].matchAll(/(\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>)|(-?[\d.]+)/g)) {
                if (part[1]) out += decode(part[1]);
                else if (Number(part[2]) < -200) out += " ";
            }
        } else if (m[5] === "ET" || m[5] === "T*" || m[5] === "Td" || m[5] === "TD" || m[5] === "Tm") {
            if (!out.endsWith("\n") && !out.endsWith(" ")) out += m[5] === "ET" ? "\n" : " ";
        }
    }
    return out.replace(/ +/g, " ").replace(/\n /g, "\n");
}
