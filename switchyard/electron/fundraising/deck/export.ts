import { printBridge, workspaceSession } from "../host";
import { BrowserWindow } from "electron";
import { mkdir, readdir, readFile, lstat, open, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { appRoot, icons } from "../paths";
import type { DeckExport } from "@shared/deck";
import type { DomainStore } from "../store/domain";
import { getDeckState } from "./deck";
import { buildPptx, type SlideCapture } from "./pptx";
import { PRESENTON_ASSETS } from "./templates";

/**
 * Local exports into <vault>/exports. Export is not an external action, so no approval; sending
 * an exported file anywhere goes through the ApprovalBroker (deck sharing).
 */
export async function exportDeck(store: DomainStore, exportsDir: string, deckId: string, format: "pdf" | "pptx"): Promise<DeckExport & { path: string }> {
    const state = await getDeckState(store, deckId);
    if (state.deck.slides.length === 0) throw new Error("The deck has no slides yet.");
    await mkdir(exportsDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().slice(0, 23).replace(/[-:.]/g, "").replace("T", "-");
    const name = `${slug(state.deck.title)}-v${state.head}-${stamp}.${format}`;
    const path = join(exportsDir, name);
    const rendered = await renderDeck(deckId, state.head, format === "pdf" ? { pdf: true } : { captures: true });
    const data = format === "pdf" ? rendered.pdf! : await buildPptx(state.deck, rendered.captures!);
    await writeFile(path, data, { mode: 0o600, flag: "wx" });
    return { name, path, format, bytes: data.length, createdAt: Date.now() };
}

/**
 * Renders one deck version with the vendored Presenton renderer on the renderer's print route in an
 * offscreen, sandboxed window, then any of: a PDF (Chromium printing), per-slide captures for PPTX
 * (slide art with slot text hidden + the measured text boxes), and a self-contained static HTML
 * document (inline CSS, assets as data URLs, no scripts) for encrypted shares.
 */
export async function renderDeck(deckId: string, version: number, want: { pdf?: boolean; html?: boolean; captures?: boolean }): Promise<{ pdf?: Buffer; html?: string; captures?: SlideCapture[]; slides: number }> {
    const window = new BrowserWindow({
        show: false,
        width: 1280,
        height: 720,
        useContentSize: true,
        webPreferences: { session: workspaceSession(), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, offscreen: true, backgroundThrottling: false, preload: join(appRoot, "dist/preload.cjs"), additionalArguments: ["--switchyard-print"] },
    });
    try {
        printBridge(window.webContents, deckId, version);
        window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        window.webContents.on("will-navigate", event => event.preventDefault());
        await window.loadFile(join(appRoot, "dist/index.html"), { hash: `print/${deckId}/${version}` });
        const deadline = Date.now() + 30_000;
        while (!(await window.webContents.executeJavaScript("document.body.dataset.deckReady === '1'"))) {
            if (Date.now() > deadline) throw new Error("The deck did not finish rendering for export.");
            await new Promise((done) => setTimeout(done, 100));
        }
        const slides = Number(await window.webContents.executeJavaScript("document.querySelectorAll('[data-print-slide]').length"));
        let captures: SlideCapture[] | undefined;
        if (want.captures) {
            captures = [];
            for (let i = 0; i < slides; i++) {
                const texts = await window.webContents.executeJavaScript(`(${measureAndHide.toString()})(${i})`) as SlideCapture["texts"];
                await new Promise((done) => setTimeout(done, 150));
                const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720 });
                await window.webContents.executeJavaScript(`(${restore.toString()})()`);
                captures.push({ png: image.resize({ width: 1920, height: 1080, quality: "best" }).toPNG(), texts });
            }
        }
        // 1280×720 CSS px = 13.333×7.5 in, one slide per page.
        const pdf = want.pdf ? await window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: { width: 13.333, height: 7.5 }, margins: { top: 0, bottom: 0, left: 0, right: 0 } }) : undefined;
        const html = want.html ? await inlineAssets(String(await window.webContents.executeJavaScript(SNAPSHOT_SCRIPT))) : undefined;
        return { pdf, html, captures, slides };
    } finally {
        window.destroy();
    }
}

/**
 * Runs in the print page: shows only slide i at the top of the viewport, records each slot text's
 * box and typography (relative to the slide), then makes slot text transparent so the capture is
 * the slide's art alone. The PPTX puts the text back as native, editable text boxes.
 */
function measureAndHide(index: number) {
    const slides = [...document.querySelectorAll<HTMLElement>("[data-print-slide]")];
    slides.forEach((slide, i) => { slide.style.display = i === index ? "" : "none"; });
    window.scrollTo(0, 0);
    const slide = slides[index]!;
    const origin = slide.getBoundingClientRect();
    const scale = origin.width / 1280;
    const texts = [...slide.querySelectorAll<HTMLElement>("div[data-rw-slot]")].filter((node) => node.innerText.trim()).map((node) => {
        const rect = node.getBoundingClientRect();
        const run = (node.querySelector("span span") ?? node.querySelector("span") ?? node) as HTMLElement;
        const style = getComputedStyle(run);
        const outer = getComputedStyle(node);
        return {
            text: node.innerText.trim(),
            x: (rect.left - origin.left) / scale, y: (rect.top - origin.top) / scale, w: rect.width / scale, h: rect.height / scale,
            fontSize: parseFloat(style.fontSize), fontFamily: style.fontFamily.split(",")[0]!.replace(/["']/g, "").trim(),
            color: style.color, bold: Number(style.fontWeight) >= 600, italic: style.fontStyle === "italic",
            align: outer.textAlign, valign: outer.alignItems, lineHeight: parseFloat(style.lineHeight) / parseFloat(style.fontSize) || 1.2,
        };
    });
    const hide = document.createElement("style");
    hide.id = "rw-hide-text";
    hide.textContent = "div[data-rw-slot], div[data-rw-slot] * { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; }";
    document.head.append(hide);
    return texts;
}
function restore() {
    document.getElementById("rw-hide-text")?.remove();
    document.querySelectorAll<HTMLElement>("[data-print-slide]").forEach((slide) => { slide.style.display = ""; });
}

/** Static snapshot of the print page: inline CSS, no scripts; charts frozen as images. */
const SNAPSHOT_SCRIPT = `(() => {
    // Every slide fragment carries the template's @font-face CSS; keep one copy, or each font is inlined once per slide.
    const seen = new Set();
    for (const style of document.querySelectorAll("[data-print-root] style")) {
        if (seen.has(style.textContent)) style.remove(); else seen.add(style.textContent);
    }
    for (const canvas of document.querySelectorAll("canvas")) {
        const image = document.createElement("img");
        image.src = canvas.toDataURL("image/png");
        image.setAttribute("style", canvas.getAttribute("style") || "");
        canvas.replaceWith(image);
    }
    const css = [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules].map((rule) => rule.cssText); } catch { return []; } }).join("\\n").replaceAll("</style", "<\\\\/style");
    const reset = "html{background:#0b0c0e!important}body{background:transparent!important}html,body{height:auto!important;overflow:visible!important;margin:0}body::before{display:none!important}[data-print-slide]{margin:0 0 24px}.deck-print{background:transparent!important}";
    return "<!doctype html><html><head><meta charset=utf-8><style>" + css + "</style><style>" + reset + "</style></head><body>" + document.querySelector("[data-print-root]").outerHTML + "</body></html>";
})()`;

/** Shared decks open on any host, so presenton:// assets (art, fonts, icons) become data URLs. */
async function inlineAssets(html: string): Promise<string> {
    const urls = [...new Set(html.match(/presenton:\/\/(?:assets|icons)\/[^"')\s&]+/g) ?? [])];
    const mime = (path: string) => path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".png") ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" : path.endsWith(".webp") ? "image/webp" : /\.ttf$/i.test(path) ? "font/ttf" : /\.otf$/i.test(path) ? "font/otf" : /\.woff2$/i.test(path) ? "font/woff2" : "application/octet-stream";
    for (const url of urls) {
        const parsed = new URL(url);
        const root = parsed.host === "assets" ? PRESENTON_ASSETS : icons;
        const path = resolve(root, `.${decodeURIComponent(parsed.pathname)}`);
        if (!path.startsWith(root + sep)) continue;
        const data = await readFile(path).catch(() => null);
        if (data) html = html.replaceAll(url, `data:${mime(path)};base64,${data.toString("base64")}`);
    }
    return html;
}

export async function listExports(exportsDir: string): Promise<DeckExport[]> {
    const names = await readdir(exportsDir).catch(() => [] as string[]);
    const files: DeckExport[] = [];
    for (const name of names) {
        try {
            const path = await verifiedExport(exportsDir, name);
            const info = await lstat(path);
            files.push({name, format: /\.pdf$/i.test(name) ? "pdf" : "pptx", bytes:info.size, createdAt:info.mtimeMs});
        } catch { /* Skip unrelated, incomplete or removed files. */ }
    }
    return files.sort((a, b) => b.createdAt - a.createdAt);
}

export async function verifiedExport(dir: string, name: unknown) {
    const path = exportPath(dir, name);
    if (!(await lstat(dir)).isDirectory() || !(await lstat(path)).isFile()) throw new Error("Unavailable deck file.");
    const file = await open(path, "r");
    try {
        const header = Buffer.alloc(5);
        await file.read(header,0,5,0);
        if (/\.pdf$/i.test(path) ? header.toString() !== "%PDF-" : header.readUInt32BE(0) !== 0x504b0304)
            throw new Error("Invalid deck file.");
        return path;
    } finally { await file.close(); }
}

/** Only a plain file name inside the exports folder; no paths from the renderer. */
export function exportPath(exportsDir: string, name: unknown): string {
    if (typeof name !== "string" || name !== basename(name) || !/^[\p{L}\p{N} _().-]{1,200}\.(pdf|pptx)$/iu.test(name)) throw new Error("Not an export file name.");
    return join(exportsDir, name);
}

function slug(value: string): string {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "deck";
}
