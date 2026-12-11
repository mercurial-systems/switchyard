import type { VerityPluginResourceMediaType } from "./types.js";

const RESOURCE_MEDIA_TYPES: Readonly<Record<string, VerityPluginResourceMediaType>> = {
    ".css": "text/css",
    ".html": "text/html",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".js": "text/javascript",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
};

/** Returns the one media type both Verity Harness and the development host publish for a resource path. */
export function verityPluginAppResourceMediaType(
    path: string,
): VerityPluginResourceMediaType | undefined {
    const slash = path.lastIndexOf("/");
    const dot = path.lastIndexOf(".");
    if (dot <= slash) return undefined;
    return RESOURCE_MEDIA_TYPES[path.slice(dot).toLowerCase()];
}

export function isVerityPluginImageMediaType(mediaType: VerityPluginResourceMediaType): boolean {
    return mediaType.startsWith("image/");
}
