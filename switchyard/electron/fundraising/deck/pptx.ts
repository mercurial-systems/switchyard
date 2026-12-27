import PptxGenJS from "pptxgenjs";
import type { Deck } from "@shared/deck";

/** One rendered slide: the slide art (slot text hidden) and the slot text boxes measured on it. */
export interface SlideCapture {
    png: Buffer;
    texts: Array<{ text: string; x: number; y: number; w: number; h: number; fontSize: number; fontFamily: string; color: string; bold: boolean; italic: boolean; align: string; valign: string; lineHeight: number }>;
}

/** Slide pixels (1280×720) → inches on PowerPoint's 13.333×7.5 wide layout; CSS px → pt. */
const inch = (px: number) => px / 96;
const pt = (px: number) => px * 0.75;

/**
 * Presenton's own PPTX exporter is a separate closed package, so Switchyard builds the PPTX from the
 * same render: each slide's art (shapes, photos, charts, icons) as a full-bleed picture, with every
 * text slot re-created on top as a native, editable text box at its measured position and style.
 */
export async function buildPptx(deck: Deck, captures: SlideCapture[]): Promise<Buffer> {
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";
    pptx.title = deck.title;
    deck.slides.forEach((source, index) => {
        const capture = captures[index];
        if (!capture) return;
        const slide = pptx.addSlide();
        slide.addImage({ data: `data:image/png;base64,${capture.png.toString("base64")}`, x: 0, y: 0, w: 13.333, h: 7.5 });
        for (const text of capture.texts) {
            slide.addText(text.text, {
                x: inch(text.x), y: inch(text.y), w: inch(Math.max(text.w, 8)), h: inch(Math.max(text.h, 8)),
                fontFace: officeFont(text.fontFamily), fontSize: Math.max(6, pt(text.fontSize)), color: hex(text.color), bold: text.bold, italic: text.italic,
                align: text.align === "center" ? "center" : text.align === "right" || text.align === "end" ? "right" : "left",
                valign: text.valign === "center" ? "middle" : text.valign === "flex-end" || text.valign === "end" ? "bottom" : "top",
                margin: 0, lineSpacingMultiple: Math.min(2, Math.max(0.8, text.lineHeight)), fit: "shrink",
            });
        }
        if (source.speakerNotes) slide.addNotes(source.speakerNotes);
    });
    return await pptx.write({ outputType: "nodebuffer" }) as Buffer;
}

/**
 * Template fonts (Poppins, Montserrat, Playfair…) ship inside Switchyard, not in Office; an unknown face
 * falls back to Times. Map to faces every Mac and most PCs have; the slide art keeps the exact look.
 */
export function officeFont(family: string): string {
    return /playfair|tinos|serif|georgia|times|garamond/i.test(family) && !/sans/i.test(family) ? "Georgia" : "Helvetica Neue";
}

function hex(color: string): string {
    const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
    return match ? match.slice(1, 4).map((value) => Number(value).toString(16).padStart(2, "0")).join("").toUpperCase() : "000000";
}
