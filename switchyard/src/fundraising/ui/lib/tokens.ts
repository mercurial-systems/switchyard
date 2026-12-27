import { fundraisingSurface } from "@fund/lib/surface";
/**
 * Resolved design tokens for canvas/SVG props that cannot take `var(--x)` (custom drawn
 * components, Sigma, canvas). Read at render, so an accent change is picked up on the next render.
 */
export function token(name: string): string {
    if (typeof document === "undefined") return "";
    return getComputedStyle(fundraisingSurface()).getPropertyValue(`--${name}`).trim();
}

/** `#rrggbb` token value with an alpha, for canvas styles. */
export function alpha(hex: string, value: number): string {
    const n = parseInt(hex.slice(1, 7), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${value})`;
}
