// The app's icons are Bridle (bridle.verity.dev), vendored into ./bridle.js by `npm run icons`: add a name
// to that script's list and to BRIDLE below, never inline a glyph elsewhere. P keeps only what Bridle draws enclosed
// (a bare plus, x, tick and carets, used as small controls) and the two sign-in marks; same 24 grid and stroke.
import { bridleSvg, BRIDLE_NAMES } from "./bridle.js";

/** The app's own icon names -> Bridle names (a Bridle name can also be used directly). */
const BRIDLE: Record<string, string> = Object.fromEntries(Object.entries({
  user: "", wallet: "", key: "", mail: "", lock: "", eye: "", refresh: "", trash: "", building: "", search: "", folder: "", play: "", stop: "", clock: "", users: "", home: "", sidebar: "", inbox: "", settings: "",
  plug: "integration", chip: "ai-chip", map: "org-chart", ceo: "team-lead", townhall: "bank", hub: "network", library: "book", review: "task", atlas: "globe", external: "external-open", file: "document",
  copy: "file-duplicate", back: "arrow-left", alert: "warning", message: "chat", harness: "terminal", panel: "layout-split", send: "paper-plane", spark: "sparkles", bolt: "automation-trigger", pointer: "cursor",
  computer: "laptop", upload: "", forward: "arrow-right", zip: "file-zip", archive: "", image: "", globe: "", code: "", download: "", link: "", shield: "shield-check", agent: "ai-agent", info: "",
}).map(([k, v]) => [k, v || k]));
const HAS = new Set(BRIDLE_NAMES);
const drawn = new Map<string, string>();
/** The drawing inside a vendored Bridle icon (its outer <svg> is redrawn here so CSS that styles svg keeps working). */
function inner(name: string): string {
  let v = drawn.get(name);
  if (v === undefined) { const s = bridleSvg(name, { size: 24 }); v = s.slice(s.indexOf(">") + 1, s.lastIndexOf("</svg>")); drawn.set(name, v); }
  return v;
}

const P: Record<string, string> = {
  github: "M9 19c-4 1.2-4-2-6-2.5 M15 21v-3.2a3 3 0 0 0-.8-2.3c2.8-.3 5.8-1.4 5.8-6.2a4.8 4.8 0 0 0-1.3-3.3 4.5 4.5 0 0 0-.1-3.3s-1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.4 2.4 5.4 2.7 5.4 2.7a4.5 4.5 0 0 0-.1 3.3A4.8 4.8 0 0 0 4 9.3c0 4.8 3 5.9 5.8 6.2a3 3 0 0 0-.8 2.3V21",
  google: "M20 12.2c0-.6 0-1.1-.2-1.7H12v3.3h4.5a3.9 3.9 0 0 1-1.7 2.5 5 5 0 0 1-7.5-2.6 5 5 0 0 1 0-3.4A5 5 0 0 1 15.4 8l2.4-2.4A8.4 8.4 0 0 0 4.5 8.2a8.4 8.4 0 0 0 0 7.6 8.4 8.4 0 0 0 12.9 2.4c1.700-1.5 2.6-3.700 2.6-6z",
  x: "M6 6l12 12 M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  chevron: "M9 6l6 6-6 6",
  plus: "M12 5v14 M5 12h14",
  down: "M6 9l6 6 6-6",
};
export function Icon({ name, size = 18, className }: { name: keyof typeof P | string; size?: number; className?: string }) {
  const b = P[name] ? null : BRIDLE[name] ?? (HAS.has(name) ? name : null);
  const box = { className, width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.12, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  if (b && HAS.has(b)) return <svg {...box} dangerouslySetInnerHTML={{ __html: inner(b) }} />;
  return <svg {...box} strokeWidth={1.3}><path d={P[name] ?? P.x} /></svg>;
}
