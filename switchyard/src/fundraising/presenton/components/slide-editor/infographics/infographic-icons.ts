// Ported from Presenton (https://github.com/presenton/presenton), Apache-2.0.
// Original: servers/nextjs/components/slide-editor/infographics/infographic-icons.ts. Modified for Runway: imports, asset URLs (see renderer/presenton/README.md).
export type NormalizedInfographicIcon = {
  url: string;
  color: string;
};

export const INFOGRAPHIC_EXAMPLE_ICON_URLS = {
  discover: "/static/icons/bold/binoculars-bold.svg",
  define: "/static/icons/bold/target-bold.svg",
  plan: "/static/icons/bold/wrench-bold.svg",
  execute: "/static/icons/bold/megaphone-bold.svg",
  measure: "/static/icons/bold/chart-line-up-bold.svg",
} as const;

const DEFAULT_ICON_URLS = Object.values(INFOGRAPHIC_EXAMPLE_ICON_URLS);

export function defaultInfographicIcon(index = 0): NormalizedInfographicIcon {
  const safeIndex = Math.max(0, Math.floor(index));
  return {
    url: DEFAULT_ICON_URLS[safeIndex % DEFAULT_ICON_URLS.length],
    color: "FFFFFF",
  };
}
