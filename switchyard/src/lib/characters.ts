// The cast: which character each AI agent wears (components/Character.tsx draws it, alive). Deterministic and pure: the
// same agent always gets the same character, read from the roster only, for any company. Every character is one flat,
// bold silhouette and a pair of eyes; the eyes carry the mood. The department picks the colour (so a team reads as a
// team), the agent id picks the silhouette, the size and set of the eyes, the lean and the timings, so no two agents
// stand, blink or breathe alike. No image files: the shapes are paths, drawn in the app and sent to the Workbench as
// small SVGs (svgFor). Runs under Node too.
import type { Agent, Level, Presence } from "./types";

export type Accessory = "glasses" | "headset" | "antenna" | "cap" | "bowtie" | "sprout" | "none";
/** What the character is doing: presence, plus "talking" while one of the agent's runs streams output in this app. */
export type Mood = "idle" | "busy" | "talking" | "review" | "off";   // no sad, worried or stressed faces: a blocked agent stays calm
export type Frame = "open" | "blink" | "talk";
export const FRAMES: Frame[] = ["open", "blink", "talk"];

/** A silhouette in a 100 x 100 box: its outline, where the face sits, and how far apart the eyes are. */
export interface Shape { d: string; face: [number, number]; gap: number }
// Our own family, from the yard: lamps, bells, tickets, tunnel mouths, keystones, spools. Soft, a little odd, never a
// plain circle or star.
export const SHAPES: Record<string, Shape> = {
  lantern: { d: "M38 14h24a4 4 0 0 1 4 4v6c14 4 22 16 22 32c0 20-14 30-38 30s-38-10-38-30c0-16 8-28 22-32v-6a4 4 0 0 1 4-4z", face: [50, 56], gap: 13.5 },
  bell: { d: "M50 10c20 0 30 16 31 36c1 12 4 20 9 27c3 5 0 11-6 11h-68c-6 0-9-6-6-11c5-7 8-15 9-27c1-20 11-36 31-36z", face: [50, 54], gap: 13 },
  ticket: { d: "M22 20h56a10 10 0 0 1 10 10v10a10 10 0 0 0 0 20v10a10 10 0 0 1-10 10h-56a10 10 0 0 1-10-10v-10a10 10 0 0 0 0-20v-10a10 10 0 0 1 10-10z", face: [50, 50], gap: 13.5 },
  arch: { d: "M14 84v-34c0-22 16-38 36-38s36 16 36 38v34c0 3-2 5-5 5h-62c-3 0-5-2-5-5z", face: [50, 50], gap: 14 },
  keystone: { d: "M20 14h60c6 0 10 4 10 10c0 30-10 52-34 64c-4 2-8 2-12 0c-24-12-34-34-34-64c0-6 4-10 10-10z", face: [50, 42], gap: 14.5 },
  bean: { d: "M30 16c14-8 34-6 46 6c14 14 16 38 4 52c-10 12-28 16-42 10c-10-4-12-12-18-20c-6-8-12-14-10-26c1-10 10-17 20-22z", face: [51, 48], gap: 13 },
  ghost: { d: "M14 50c0-22 16-38 36-38s36 16 36 38v32c0 6-6 8-10 4l-4-4c-3-3-7-3-10 0l-4 4c-3 3-7 3-10 0l-4-4c-3-3-7-3-10 0l-4 4c-5 5-16 3-16-4z", face: [50, 46], gap: 14 },
  gem: { d: "M34 12h32c4 0 7 2 10 5l12 14c4 5 4 11 0 16l-28 36c-5 6-15 6-20 0l-28-36c-4-5-4-11 0-16l12-14c3-3 6-5 10-5z", face: [50, 40], gap: 14 },
  spool: { d: "M24 12h52c6 0 10 4 10 10c0 8-8 12-8 28s8 20 8 28c0 6-4 10-10 10h-52c-6 0-10-4-10-10c0-8 8-12 8-28s-8-20-8-28c0-6 4-10 10-10z", face: [50, 50], gap: 12 },
  leaf: { d: "M18 82c-6-34 10-66 64-68c2 54-30 72-64 68z", face: [51, 50], gap: 12 },
  onion: { d: "M50 6c3 8 10 14 20 22c12 10 18 20 18 32c0 18-16 30-38 30s-38-12-38-30c0-12 6-22 18-32c10-8 17-14 20-22z", face: [50, 60], gap: 14 },
  tab: { d: "M16 30c0-6 4-10 10-10h12l6-6c2-2 4-3 7-3h22c6 0 10 4 10 10v54c0 6-4 10-10 10h-47c-6 0-10-4-10-10z", face: [50, 52], gap: 13.5 },
  kite: { d: "M50 8c4 0 7 2 9 5l26 34c3 4 3 9 0 13l-26 30c-5 5-13 5-18 0l-26-30c-3-4-3-9 0-13l26-34c2-3 5-5 9-5z", face: [50, 52], gap: 12.5 },
  pebble: { d: "M22 30c6-14 26-20 42-14c16 6 26 20 24 38c-2 18-16 30-36 32c-20 2-38-8-40-26c-1-10 4-20 10-30z", face: [51, 50], gap: 14 },
  cap: { d: "M50 12c24 0 40 14 40 30c0 8-6 12-14 12h-4v18c0 8-6 14-14 14h-16c-8 0-14-6-14-14v-18h-4c-8 0-14-4-14-12c0-16 16-30 40-30z", face: [50, 38], gap: 14 },
  crown: { d: "M14 30c0-6 6-8 10-4l12 12l8-18c2-6 10-6 12 0l8 18l12-12c4-4 10-2 10 4v36c0 12-10 20-22 20h-28c-12 0-22-8-22-20z", face: [50, 60], gap: 14 },
};
const SHAPE_NAMES = Object.keys(SHAPES);

/** Flat, loud colours, ordered so neighbours in the roster never look alike. */
export const PALETTE: [string, string][] = [
  ["tomato", "#ff5a36"], ["blue", "#3d7dff"], ["sun", "#ffc21a"], ["green", "#22c55e"], ["pink", "#f0469a"], ["teal", "#14b8a6"], ["violet", "#8b5cf6"],
  ["amber", "#ff9422"], ["sky", "#38bdf8"], ["cream", "#ece7dc"], ["lime", "#a3e635"], ["coral", "#ff6b81"], ["clay", "#c08552"], ["slate", "#8d93a0"],
];
/** The eyes: one warm near-black on every colour. */
export const INK = "#17130f";

export interface Character {
  /** `<shape>.<colour name>`: names this character (logs, tests, the Workbench's frame cache) */
  render: string; form: string; color: string; accessory: Accessory; tier: Level;
  d: string; face: [number, number]; gap: number;
  /** the agent's own eyes: size, how tall, and a standing lean of the body (degrees) */
  eye: number; tall: number; lean: number;
  /** seeded timings (s) and offsets, so no two characters breathe, blink or sway in step */
  breathe: number; blink: number; sway: number; delay: number; dbl: boolean;
}

/** FNV-1a: a stable 32-bit hash of the agent id. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Accessory by what the role does (first match wins). Kept as a fact about the role; the flat cast does not draw it. */
const ROLE_ACCESSORY: [RegExp, Accessory][] = [
  [/audit|review|\bqa\b|compliance|verification|probe|hygiene/i, "glasses"],
  [/support|responder|liaison|community|relations|onboarding/i, "headset"],
  [/\bsre\b|monitor|operator|keeper|reliability|on-?call|capacity|incident/i, "antenna"],
  [/engineer|maintainer|integrator|developer|builder|decoder|implement/i, "cap"],
  [/administrator|registrar|steward|economist|advisor|planner|custody|governance|treasur/i, "bowtie"],
  [/architect|designer|research|writer|copy|docs|product/i, "sprout"],
];
export function accessoryFor(title: string): Accessory {
  for (const [re, a] of ROLE_ACCESSORY) if (re.test(title)) return a;
  return "none";
}

// The company's departments in roster order (lib/api.ts sets it on every load): the nth department wears the nth
// colour. A department the roster does not list gets a colour from its name.
let ORDER: string[] = [];
export function setCastOrder(departmentIds: string[]) { ORDER = departmentIds; }
export function colorOf(department: string): [string, string] {
  const i = ORDER.indexOf(department);
  return PALETTE[(i >= 0 ? i : hash(department || "none")) % PALETTE.length];
}

export function characterFor(agent: Pick<Agent, "id" | "title" | "department" | "level">): Character {
  const h = hash(agent.id); const r = (shift: number, n: number) => ((h >>> shift) % n);
  const form = SHAPE_NAMES[hash(`${agent.id}/shape`) % SHAPE_NAMES.length]; const shape = SHAPES[form];
  const [name, color] = colorOf(agent.department);
  return {
    render: `${form}.${name}`, form, color, accessory: agent.level === "executive" ? "none" : accessoryFor(agent.title), tier: agent.level,
    d: shape.d, face: shape.face, gap: shape.gap,
    eye: 0.92 + r(3, 5) * 0.05,        // 0.92 – 1.12
    tall: 1.22 + r(7, 5) * 0.08,       // how much taller than wide: 1.22 – 1.54
    lean: r(9, 9) - 4,                 // -4° – 4°
    breathe: 3.4 + r(11, 17) / 10,     // 3.4 – 5.0 s
    blink: 3.2 + r(15, 41) / 10,       // 3.2 – 7.2 s
    sway: 6 + r(19, 50) / 10,          // 6 – 11 s
    delay: -(r(23, 60) / 10),          // start mid-cycle
    dbl: r(27, 2) === 1,               // some blink twice
  };
}

export const MOOD_OF: Record<Presence, Mood> = { working: "busy", in_review: "review", blocked: "idle", idle: "idle", off: "off" };

/** One still frame as a small SVG (the Workbench shows these as images): open, blink (eyes shut) or talk (mouth open). */
export function svgFor(c: Character, frame: Frame = "open"): string {
  const [fx, fy] = c.face; const rx = 6.3 * c.eye, ry = rx * c.tall;
  const eye = (x: number) => (frame === "blink"
    ? `<rect x="${(x - rx).toFixed(1)}" y="${(fy - 1.1).toFixed(1)}" width="${(rx * 2).toFixed(1)}" height="2.2" rx="1.1" fill="${INK}"/>`
    : `<ellipse cx="${x.toFixed(1)}" cy="${fy}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${INK}"/><circle cx="${(x - rx * 0.32).toFixed(1)}" cy="${(fy - ry * 0.38).toFixed(1)}" r="${(rx * 0.27).toFixed(1)}" fill="#fff"/>`);
  const mouth = frame === "talk" ? `<ellipse cx="${fx}" cy="${(fy + ry + 7).toFixed(1)}" rx="3.4" ry="2.6" fill="${INK}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g transform="rotate(${c.lean} 50 90)"><path d="${c.d}" fill="${c.color}" stroke="${c.color}" stroke-width="5" stroke-linejoin="round"/>${eye(fx - c.gap)}${eye(fx + c.gap)}${mouth}</g></svg>`;
}
