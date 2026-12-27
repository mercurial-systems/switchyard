import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({}));
import { exportPath } from "../../electron/fundraising/deck/export";
import { buildPptx } from "../../electron/fundraising/deck/pptx";
import type { Deck } from "@shared/deck";

const deck: Deck = { title: "Ledgerline", templateId: "general", slides: [
    { id: "aaaaaa", layoutId: "title_intro", content: {}, speakerNotes: "Open with the pain.", sources: [] },
    { id: "bbbbbb", layoutId: "title_intro", content: {}, speakerNotes: "", sources: [] },
] };
// 1×1 transparent PNG.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const text = { text: "Close in days", x: 672, y: 163, w: 530, h: 120, fontSize: 60, fontFamily: "Poppins", color: "rgb(17, 24, 39)", bold: true, italic: false, align: "left", valign: "flex-start", lineHeight: 0.8 };

describe("deck export", () => {
    it("builds a PPTX with the slide art plus native, editable text boxes and notes", async () => {
        const buffer = await buildPptx(deck, [{ png, texts: [text] }, { png, texts: [] }]);
        const zip = buffer.toString("latin1");
        expect(buffer.subarray(0, 2).toString()).toBe("PK");
        for (const part of ["ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/notesSlides/notesSlide1.xml", "ppt/media/"]) expect(zip).toContain(part);
        expect(zip).not.toContain("ppt/slides/slide3.xml");
    });

    it("only reveals plain export file names inside the exports folder", () => {
        expect(exportPath("/vault/exports", "acme-v3-20261101-120000.pdf")).toBe("/vault/exports/acme-v3-20261101-120000.pdf");
        for (const bad of ["../runway.db", "/etc/passwd.pdf", "x/../../y.pptx", "deck.exe", 42]) expect(() => exportPath("/vault/exports", bad)).toThrow();
    });
});

describe("PPTX fonts", () => {
    it("maps template faces Office lacks to common ones", async () => {
        const { officeFont } = await import("../../electron/fundraising/deck/pptx");
        expect(["Poppins", "Montserrat Bold", "Albert Sans", "Inter 1"].map(officeFont)).toEqual(Array(4).fill("Helvetica Neue"));
        expect(["Playfair Display", "Tinos Bold"].map(officeFont)).toEqual(["Georgia", "Georgia"]);
    });
});
