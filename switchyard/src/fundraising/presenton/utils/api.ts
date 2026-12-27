// Runway replacement for Presenton's servers/nextjs/utils/api.ts: there is no backend server, so
// assets resolve to main's presenton:// protocol (templates, fonts, placeholders) or stay as-is.
export function resolveBackendAssetUrl(path?: string): string {
    const value = path?.trim() ?? "";
    if (!value) return "";
    if (/^(data:|blob:|presenton:|runway-asset:|https?:)/.test(value)) return value;
    if (value.startsWith("/static/")) return `presenton://assets${value}`;
    return value;
}
