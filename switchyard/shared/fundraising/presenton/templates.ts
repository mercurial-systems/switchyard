/** Presenton template JSON (templates/<id>/template.json), as far as Runway reads it. */
export interface PresentonTemplate {
    id: string;
    name: string;
    description: string;
    thumbnail?: string;
    layouts: PresentonLayout[];
    fonts: Record<string, string>;
    theme?: { colors?: Record<string, string>; fonts?: unknown };
}
export interface PresentonLayout {
    id: string;
    description?: string;
    components: Array<Record<string, unknown>>;
    elements?: Array<Record<string, unknown>>;
    background?: string;
}

/** Template ids shipped in presenton/assets/templates (see scripts/vendor-presenton.mjs). */
export const TEMPLATE_IDS = ["cobalt", "general", "modern", "swift", "standard", "momentum", "mosaic", "signal", "executive", "pulse", "landmark"] as const;
export const ASSET_ORIGIN = "presenton://assets";

/**
 * Template files reference their own assets as `static/…`; Presenton's server rewrote those when
 * seeding. Runway points them at main's presenton:// protocol so every window resolves them alike.
 */
export function resolveTemplateAssets(template: PresentonTemplate): PresentonTemplate {
    const base = `${ASSET_ORIGIN}/templates/${template.id}/`;
    const fix = (value: unknown): unknown => {
        if (value === "/static/images/replaceable_template_image.png") return `${ASSET_ORIGIN}/static/images/runway-${template.id}.jpg`;
        if (typeof value === "string") return value.startsWith("static/") ? base + value.split("/").map(encodeURIComponent).join("/") : value;
        if (Array.isArray(value)) return value.map(fix);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, fix(child)]));
        return value;
    };
    return fix(template) as PresentonTemplate;
}
