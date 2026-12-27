import { memo, useEffect, useMemo, useState } from "react";
import type { Slide } from "@shared/deck";
import { Cobalt } from "./Cobalt";
import { hydrateLayout, sampleContent } from "@shared/presenton/slots";
import { ASSET_ORIGIN, resolveTemplateAssets, type PresentonLayout, type PresentonTemplate } from "@shared/presenton/templates";
import { TemplateV2HtmlSlidePreview } from "../presenton/components/TemplateV2HtmlSlidePreview";

const cache = new Map<string, Promise<PresentonTemplate>>();
export function fetchTemplate(id: string): Promise<PresentonTemplate> {
    let pending = cache.get(id);
    if (!pending) {
        pending = fetch(`${ASSET_ORIGIN}/templates/${id}/template.json`).then(async (response) => {
            if (!response.ok) throw new Error(`Template ${id} is missing.`);
            return resolveTemplateAssets(await response.json() as PresentonTemplate);
        });
        cache.set(id, pending);
    }
    return pending;
}

export function useTemplate(id: string | null | undefined): PresentonTemplate | null {
    const [template, setTemplate] = useState<PresentonTemplate | null>(null);
    useEffect(() => {
        if (!id) return;
        let live = true;
        void fetchTemplate(id).then((loaded) => live && setTemplate(loaded));
        return () => { live = false; };
    }, [id]);
    return template && template.id === id ? template : null;
}

/**
 * One slide through Presenton's own HTML renderer: the layout hydrated with the slide's content
 * (or the layout's sample copy when no content is given, e.g. in the template gallery).
 */
export const PresentonSlide = memo(function PresentonSlide({ template, layout, content, fixedSize, className }: { template: PresentonTemplate; layout: PresentonLayout | undefined; content?: Slide["content"]; fixedSize?: boolean; className?: string }) {
    const slide = useMemo(() => layout ? { ui: content ? hydrateLayout(layout, content) : hydrateLayout(layout, undefined) } : null, [layout, content]);
    if (!slide) return <div className={`flex aspect-video items-center justify-center bg-raised text-[10px] text-ink-3 ${className ?? ""}`}>Layout missing</div>;
    if (template.id === "cobalt" && layout) {
        const copy = (content ?? sampleContent(layout)).copy as Record<string,string>;
        return <Cobalt id={layout.id} copy={copy} fixedSize={fixedSize} className={className}/>;
    }
    return <TemplateV2HtmlSlidePreview slide={slide} fonts={template.fonts} fixedSize={fixedSize} className={className} />;
}, (a,b)=>a.template===b.template && a.layout===b.layout && a.fixedSize===b.fixedSize && a.className===b.className && (a.content===b.content || JSON.stringify(a.content)===JSON.stringify(b.content)));

export function layoutOf(template: PresentonTemplate | null, layoutId: string | undefined): PresentonLayout | undefined {
    return template?.layouts.find((layout) => layout.id === layoutId);
}
