import {Action} from "@fund/controls";
// Present mode, after Presenton's PresentationMode (arrow keys, notes, timer — Apache-2.0),
// plus the print route used for PDF, PPTX captures and share snapshots.
import { useEffect, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import type { Deck } from "@shared/deck";
import type { PresentonTemplate } from "@shared/presenton/templates";
import { fetchTemplate, layoutOf, PresentonSlide } from "./presenton";
import "./print.css";

/** Presenter view: current slide, next slide, notes and a timer. ←/→/Space to move, Esc to leave. */
export function Presenter({ deck, template, start, onClose }: { deck: Deck; template: PresentonTemplate; start: number; onClose: () => void }) {
    const [index, setIndex] = useState(start);
    const [started] = useState(() => Date.now());
    const [now, setNow] = useState(Date.now());
    const last = deck.slides.length - 1;
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        const keydown = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
            if (event.key === "ArrowRight" || event.key === " " || event.key === "PageDown") setIndex((i) => Math.min(last, i + 1));
            if (event.key === "ArrowLeft" || event.key === "PageUp") setIndex((i) => Math.max(0, i - 1));
        };
        window.addEventListener("keydown", keydown);
        return () => { clearInterval(timer); window.removeEventListener("keydown", keydown); };
    }, [last, onClose]);
    const slide = deck.slides[index]!;
    const next = deck.slides[index + 1];
    const elapsed = Math.floor((now - started) / 1000);
    return (
        <div className="fixed inset-0 z-[200] flex flex-col bg-black" role="dialog" aria-modal="true" aria-label="Presenter view">
            <div className="flex h-12 shrink-0 items-center justify-between px-5 text-[11px] text-ink-3">
                <span className="numeric font-mono">{index + 1} / {deck.slides.length}</span>
                <span className="numeric font-mono text-ink-2">{String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}</span>
                <Action className="flex items-center gap-1.5 hover:text-ink" onClick={onClose}><X size={14} />Exit (Esc)</Action>
            </div>
            <div className="flex min-h-0 flex-1 gap-6 px-6 pb-6">
                <Action className="min-w-0 flex-[3] self-center" onClick={() => setIndex((i) => Math.min(last, i + 1))} aria-label="Next slide">
                    <div className="pointer-events-none"><PresentonSlide key={slide.id} template={template} layout={layoutOf(template, slide.layoutId)} content={slide.content} className="rounded" /></div>
                </Action>
                <div className="flex min-w-0 flex-1 flex-col gap-4">
                    <div className="text-[9px] uppercase tracking-[0.16em] text-ink-3">Next</div>
                    {next ? <div className="pointer-events-none"><PresentonSlide key={next.id} template={template} layout={layoutOf(template, next.layoutId)} content={next.content} className="rounded" /></div> : <div className="flex aspect-video items-center justify-center rounded border border-line text-[11px] text-ink-3">End of deck</div>}
                    <div className="text-[9px] uppercase tracking-[0.16em] text-ink-3">Notes</div>
                    <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-[17px] leading-7 text-ink">{slide.speakerNotes || <span className="text-ink-3">No notes for this slide.</span>}</div>
                </div>
            </div>
        </div>
    );
}

/** Print route (`#print/<deckId>/<version>`): every slide at 1280×720, one per page. */
export function PrintDeck() {
    const [data, setData] = useState<{ deck: Deck; template: PresentonTemplate } | null>(null);
    useEffect(() => {
        const [, deckId, version] = location.hash.split("/");
        void window.runway.deckVersion(deckId!, Number(version)).then(async (deck) => setData({ deck, template: await fetchTemplate(deck.templateId) }));
    }, []);
    useLayoutEffect(() => {
        if (!data) return;
        document.documentElement.classList.remove("dark");
        let live = true;
        // Ready once fonts have loaded and every Chart.js canvas has drawn.
        const poll = async () => {
            await document.fonts.ready;
            const charts = (window as { __PRESENTON_JSON_CHARTS__?: { status: string } }).__PRESENTON_JSON_CHARTS__;
            if (!live) return;
            if (charts && charts.status === "pending") { setTimeout(() => void poll(), 100); return; }
            setTimeout(() => { if (live) document.body.dataset.deckReady = "1"; }, 300);
        };
        void poll();
        return () => { live = false; };
    }, [data]);
    if (!data) return null;
    return (
        <div data-print-root className="deck-print">
            {data.deck.slides.map((slide) => (
                <div key={slide.id} data-print-slide className="deck-print-slide">
                    <PresentonSlide template={data.template} layout={layoutOf(data.template, slide.layoutId)} content={slide.content} fixedSize />
                </div>
            ))}
        </div>
    );
}
