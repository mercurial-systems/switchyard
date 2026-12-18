// The cast in 3D (three.js, loaded on demand by components/Character.tsx): every agent is a small solid body with eyes
// on its surface, lit like a soft toy, turning in space. One WebGL context draws them all: each visible character is
// rendered into a slot of one hidden canvas and copied to its own 2D canvas, so a room of a hundred costs one context.
// A body breathes, wanders, turns its whole head to follow the pointer, spins when you touch it, and its eyes change
// shape with its mood (lib/characters.ts decides shape, colour and timings).
import * as THREE from "three";
import { INK, type Character, type Frame, type Mood } from "./characters";

type P3 = [number, number, number];
const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

// ------------------------------------------------------------------ bodies
/** A closed surface from a function of u (around, 0 at the front) and v (bottom to top): one vertex per pole, rings that
 *  wrap without a seam, so the shading is smooth everywhere. */
function surface(fn: (u: number, v: number) => P3, U = 120, V = 64): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  pos.push(...fn(0, 0));
  for (let j = 1; j < V; j++) for (let i = 0; i < U; i++) pos.push(...fn(i / U, j / V));
  pos.push(...fn(0, 1));
  const ring = (j: number, i: number) => 1 + (j - 1) * U + (i % U), top = 1 + (V - 1) * U;
  for (let i = 0; i < U; i++) { idx.push(0, ring(1, i + 1), ring(1, i)); idx.push(top, ring(V - 1, i), ring(V - 1, i + 1)); }
  for (let j = 1; j < V - 1; j++) for (let i = 0; i < U; i++) { const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i), d = ring(j + 1, i + 1); idx.push(a, b, d, a, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
type Mod = (theta: number, t: number, r: number, y: number) => [number, number];
type Warp = (p: P3) => P3;
/** Turned on a lathe: a profile of [radius, height] points from the bottom pole to the top one, smoothed. */
function lathe(profile: [number, number][], o: { depth?: number; mod?: Mod; warp?: Warp } = {}) {
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  return surface((u, v) => {
    const p = curve.getPoint(v); const th = u * TAU; let r = Math.max(0, p.x), y = p.y;
    if (v === 0 || v === 1) r = 0;
    if (o.mod) [r, y] = o.mod(th, v, r, y);
    const q: P3 = [r * Math.sin(th), y, r * Math.cos(th) * (o.depth ?? 1)];
    return o.warp ? o.warp(q) : q;
  });
}
/** A rounded box (superellipsoid): half-sizes and how square it is (small e = squarer). */
function block(ax: number, ay: number, az: number, e: number, warp?: Warp) {
  const s = (t: number) => Math.sign(t) * Math.abs(t) ** e;
  return surface((u, v) => {
    const th = u * TAU, ph = (v - 0.5) * Math.PI; const c = s(Math.cos(ph));
    const q: P3 = [ax * c * s(Math.sin(th)), ay * s(Math.sin(ph)), az * c * s(Math.cos(th))];
    return warp ? warp(q) : q;
  }, 96, 64);
}
const rotZ = (a: number): Warp => ([x, y, z]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];

/** Each body, and where its face sits when seen from the front: [x, y] and half the distance between the eyes. */
const BODIES: Record<string, { make: () => THREE.BufferGeometry; face: [number, number]; gap: number }> = {
  lantern: { face: [0, -0.16], gap: 0.25, make: () => lathe([[0, -0.8], [0.5, -0.82], [0.8, -0.56], [0.86, -0.16], [0.72, 0.24], [0.44, 0.46], [0.3, 0.52], [0.31, 0.7], [0.22, 0.8], [0, 0.82]]) },
  bell: { face: [0, -0.02], gap: 0.21, make: () => lathe([[0, -0.72], [0.62, -0.74], [0.93, -0.72], [0.9, -0.58], [0.68, -0.42], [0.58, -0.08], [0.52, 0.32], [0.38, 0.64], [0.17, 0.8], [0, 0.83]]) },
  onion: { face: [0, -0.2], gap: 0.25, make: () => lathe([[0, -0.82], [0.5, -0.78], [0.84, -0.44], [0.82, -0.04], [0.56, 0.3], [0.27, 0.52], [0.1, 0.74], [0, 0.94]]) },
  spool: { face: [0, 0], gap: 0.17, make: () => lathe([[0, -0.82], [0.62, -0.84], [0.84, -0.74], [0.82, -0.58], [0.56, -0.4], [0.5, 0], [0.56, 0.4], [0.82, 0.58], [0.84, 0.74], [0.62, 0.84], [0, 0.82]]) },
  cap: { face: [0, 0.3], gap: 0.25, make: () => lathe([[0, -0.82], [0.34, -0.84], [0.45, -0.72], [0.43, -0.3], [0.52, -0.12], [0.92, -0.06], [0.95, 0.14], [0.78, 0.52], [0.44, 0.78], [0, 0.86]]) },
  kite: { face: [0, 0.1], gap: 0.21, make: () => lathe([[0, -0.94], [0.2, -0.68], [0.58, -0.24], [0.74, 0.04], [0.62, 0.3], [0.22, 0.72], [0, 0.92]], { depth: 0.9 }) },
  arch: { face: [0, 0], gap: 0.25, make: () => lathe([[0, -0.76], [0.62, -0.78], [0.82, -0.68], [0.83, -0.36], [0.8, 0.12], [0.66, 0.52], [0.36, 0.78], [0, 0.85]]) },
  ghost: { face: [0, 0.14], gap: 0.25, make: () => lathe([[0, -0.46], [0.4, -0.52], [0.74, -0.68], [0.82, -0.5], [0.81, 0.12], [0.66, 0.54], [0.36, 0.79], [0, 0.86]], { mod: (th, t, r, y) => [r, y - 0.13 * Math.cos(th * 6) * bump(t, 2 / 7, 0.11)] }) },
  crown: { face: [0, -0.24], gap: 0.25, make: () => lathe([[0, -0.78], [0.62, -0.8], [0.82, -0.68], [0.8, -0.2], [0.82, 0.16], [0.8, 0.36], [0.58, 0.34], [0.3, 0.28], [0, 0.26]], { mod: (th, t, r, y) => [r, y + 0.34 * (0.5 + 0.5 * Math.cos(th * 5)) ** 1.4 * bump(t, 5 / 8, 0.11)] }) },
  bean: { face: [0.15, 0.06], gap: 0.2, make: () => lathe([[0, -0.84], [0.42, -0.8], [0.64, -0.5], [0.66, 0], [0.64, 0.5], [0.42, 0.8], [0, 0.84]], { warp: ([x, y, z]) => [x + 0.3 * (1 - (y / 0.84) ** 2) - 0.14, y, z] }) },
  pebble: { face: [0, 0.02], gap: 0.25, make: () => lathe([[0, -0.66], [0.5, -0.63], [0.87, -0.32], [0.91, 0.05], [0.75, 0.42], [0.4, 0.63], [0, 0.67]], { mod: (th, _t, r, y) => [r * (1 + 0.06 * Math.cos(th * 3 + 1)), y], warp: ([x, y, z]) => [x, y + 0.1 * x, z] }) },
  leaf: { face: [0, 0], gap: 0.19, make: () => lathe([[0, -1], [0.16, -0.76], [0.5, -0.32], [0.62, 0], [0.5, 0.32], [0.16, 0.76], [0, 1]], { depth: 0.78, warp: rotZ(-0.6) }) },
  gem: { face: [0, 0.14], gap: 0.25, make: () => lathe([[0, -0.9], [0.36, -0.48], [0.72, -0.04], [0.86, 0.26], [0.72, 0.5], [0.46, 0.6], [0, 0.62]], { mod: (th, _t, r, y) => [r * (0.93 + 0.07 * Math.abs(Math.cos(th * 3)) ** 0.6), y] }) },
  keystone: { face: [0, 0.12], gap: 0.25, make: () => block(0.72, 0.74, 0.56, 0.46, ([x, y, z]) => [x * (1 + 0.26 * y), y, z * (1 + 0.12 * y)]) },
  ticket: { face: [0, 0], gap: 0.24, make: () => block(0.9, 0.6, 0.46, 0.42, ([x, y, z]) => [x * (1 - 0.17 * bump(y, 0, 0.17)), y, z]) },
  tab: { face: [0, -0.04], gap: 0.24, make: () => block(0.74, 0.72, 0.62, 0.5, ([x, y, z]) => [x, y > 0 ? y * (1 + 0.2 / (1 + Math.exp(x / 0.1))) : y, z]) },
};

// ------------------------------------------------------------------ eyes
const EYE_N = 2.7;   // how square the eye's rounded outline is
function outline(n = 44): [number, number][] {
  const s = (t: number) => Math.sign(t) * Math.abs(t) ** (2 / EYE_N);
  return Array.from({ length: n }, (_, i) => { const a = (i / n) * TAU; return [s(Math.cos(a)), s(Math.sin(a))] as [number, number]; });
}
/** Keep the part of a convex outline where a*x + b*y <= c. */
function clip(pts: [number, number][], a: number, b: number, c: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length]; const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if (dp * dq < 0) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
const flat = (pts: [number, number][]) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
function arc() {
  const s = new THREE.Shape(); s.absarc(0, -0.5, 1.05, Math.PI * 0.14, Math.PI * 0.86, false); s.absarc(0, -0.5, 0.6, Math.PI * 0.86, Math.PI * 0.14, true);
  return new THREE.ShapeGeometry(s, 18);
}
type Kind = "pill" | "happy";

// ------------------------------------------------------------------ the engine
interface State { yaw: number; pitch: number; roll: number; bob: number; gx: number; gy: number; ol: number; or: number; big: number; blinkAt: number; second: boolean; last: number }
interface Rig { root: THREE.Group; turn: THREE.Group; body: THREE.Mesh; eyes: [THREE.Mesh, THREE.Mesh]; glints: [THREE.Mesh, THREE.Mesh]; mouth: THREE.Mesh; rx: number; ry: number }
interface Inst { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D; c: Character; mood: Mood; size: number; hidden: boolean; hoverAt: number; over: boolean; rig: Rig; st: State; rect: DOMRect | null; dirty: boolean }
export interface Handle { set(mood: Mood, size: number): void; hover(on: boolean): void; dispose(): void }
export interface Engine { mount(el: HTMLCanvasElement, c: Character, mood: Mood, size: number): Handle; still(c: Character, frame: Frame, px?: number): Promise<string> }

const NEAR = 460;    // px: how close the pointer comes before a character turns to it
// A 512px sheet fits sixteen 64px portraits per pair of rows. Larger groups
// flush in batches, with the same pixel density and antialiasing for every slot.
const ATLAS = 512;

export function create(): Engine {
  const gl = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
  gl.autoClear = false; gl.setPixelRatio(1); gl.setSize(ATLAS, ATLAS, false); gl.setClearColor(0x000000, 0); gl.outputColorSpace = THREE.SRGBColorSpace; gl.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(25, 1, 0.1, 20); cam.position.set(0, 0, 5.4); cam.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2622, 1.5));
  const key = new THREE.DirectionalLight(0xfff4e6, 2.5); key.position.set(-2.6, 3.6, 4.2); scene.add(key);
  const rim = new THREE.DirectionalLight(0xcfe4ff, 1.7); rim.position.set(3.2, 1.2, -3.4); scene.add(rim);

  const bodies = new Map<string, THREE.BufferGeometry>(); const faces = new Map<string, { at: THREE.Vector3; q: THREE.Quaternion }[]>();
  const mats = new Map<string, THREE.Material>();
  const ink = new THREE.MeshBasicMaterial({ color: new THREE.Color(INK) }), white = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const base = outline();
  const EYES: Record<Kind, [THREE.BufferGeometry, THREE.BufferGeometry]> = {
    pill: [flat(base), flat(base)],
    happy: [arc(), arc()],
  };
  const dot = new THREE.CircleGeometry(1, 20);

  function body(form: string) {
    let g = bodies.get(form);
    if (!g) {
      const def = BODIES[form] ?? BODIES.arch; g = def.make(); bodies.set(form, g);
      // where the eyes and the mouth meet the surface, found by looking at the body from the front
      const probe = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); const ray = new THREE.Raycaster(); const Z = new THREE.Vector3(0, 0, 1);
      const hit = (x: number, y: number) => {
        ray.set(new THREE.Vector3(x, y, 6), new THREE.Vector3(0, 0, -1)); const h = ray.intersectObject(probe)[0];
        const n = (h?.normal ?? h?.face?.normal ?? Z).clone().normalize(); const at = (h?.point ?? new THREE.Vector3(x, y, 0.6)).clone().addScaledVector(n, 0.022);
        return { at, q: new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(Z, n), 0.8) };
      };
      const [fx, fy] = def.face;
      faces.set(form, [hit(fx - def.gap, fy), hit(fx + def.gap, fy), hit(fx, fy - 0.3)]);
    }
    return g;
  }
  function material(color: string) {
    let m = mats.get(color);
    if (!m) { const col = new THREE.Color(color); m = new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: 0.2, roughness: 0.46, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.32 }); mats.set(color, m); }
    return m;
  }
  function rig(c: Character): Rig {
    const g = body(c.form); const f = faces.get(c.form)!; const root = new THREE.Group(), turn = new THREE.Group(); turn.rotation.order = "YXZ"; root.add(turn);
    const mesh = new THREE.Mesh(g, material(c.color)); turn.add(mesh);
    const rx = 0.118 * c.eye, ry = rx * c.tall;
    const eye = (i: 0 | 1) => {
      const a = new THREE.Group(); a.position.copy(f[i].at); a.quaternion.copy(f[i].q); turn.add(a);
      const e = new THREE.Mesh(EYES.pill[i], ink); a.add(e);
      const gl2 = new THREE.Mesh(dot, white); gl2.position.set(-0.3, 0.4, 0.02); gl2.scale.set(0.27, 0.27 * (rx / ry), 1); e.add(gl2);
      return [e, gl2] as const;
    };
    const [l, lg] = eye(0), [r, rg] = eye(1);
    const ma = new THREE.Group(); ma.position.copy(f[2].at); ma.quaternion.copy(f[2].q); turn.add(ma);
    const mouth = new THREE.Mesh(dot, ink); mouth.visible = false; ma.add(mouth);
    return { root, turn, body: mesh, eyes: [l, r], glints: [lg, rg], mouth, rx, ry };
  }

  // ---------------------------------------------------------------- one character's pose at a moment
  let px = -1e5, py = -1e5, moved = -Infinity;
  function pose(i: Inst, t: number, dt: number, frozen = false) {
    const c = i.c, s = i.st, m = i.mood, R = i.rig; const T = t - c.delay * 3;
    let yaw = 0.2 * Math.sin((TAU * T) / c.sway) + 0.08 * Math.sin((TAU * T) / (c.sway * 0.37) + 1.3);
    let pitch = 0.06 * Math.sin((TAU * T) / (c.sway * 0.61) + 0.7);
    let roll = (c.lean * Math.PI) / 180 + 0.04 * Math.sin((TAU * T) / (c.sway * 0.8));
    let bob = 0, sq = 0.03 * Math.sin((TAU * T) / c.breathe), gx = 0, gy = 0, ol = 1, or = 1, big = 1, mouth = 0, shake = 0; let kind: Kind = "pill";
    if (m === "busy") { sq = 0.035 * Math.sin(T * 5.4); bob = 0.02 * Math.abs(Math.sin(T * 5.4)); pitch += 0.16; yaw = 0.26 * Math.sin(T * 1.35); gx = 0.5 * Math.sin(T * 2.7); gy = -0.45; big = 1.04; }
    else if (m === "talking") { bob = 0.06 * Math.abs(Math.sin(T * 6.2)); sq = 0.045 * Math.sin(T * 12.4); big = 1.08; mouth = 0.55 + 0.45 * Math.sin(T * 17); pitch -= 0.05; }
    else if (m === "review") { roll += 0.2; yaw = 0.3 * Math.sin(T * 0.7); pitch -= 0.05; ol = 0.42; gx = 0.4 * Math.sin(T * 0.7 + 0.6); gy = 0.3; }
    else if (m === "off") { yaw = 0.08; pitch = 0.08; roll += 0.08; ol = or = 0.09; sq = 0.022 * Math.sin((TAU * T) / (c.breathe * 1.7)); }
    // the pointer: the whole body turns to it
    if (!frozen && m !== "off" && i.rect && t - moved < 3.2) {
      const b = i.rect; const dx = px - (b.left + b.width / 2), dy = py - (b.top + b.height / 2); const d = Math.hypot(dx, dy);
      if (d < NEAR + b.width) {
        const w = clamp(1 - (d - b.width) / NEAR, 0, 1) ** 0.6 * clamp((3.2 - (t - moved)) / 0.8, 0, 1); const span = Math.max(b.width * 1.4, 70);
        yaw = mix(yaw, clamp(dx / span, -1, 1) * 0.82, w); pitch = mix(pitch, clamp(dy / span, -1, 1) * 0.55, w);
        gx = mix(gx, clamp(dx / span, -1, 1) * 0.5, w); gy = mix(gy, clamp(-dy / span, -1, 1) * 0.45, w);
      }
    }
    // blinking
    if (!frozen && m !== "off") {
      if (s.blinkAt === 0) s.blinkAt = t + c.blink * (0.2 + (((c.delay * -7) % 1) + 1) % 1);
      const p = (t - s.blinkAt) / 0.15;
      if (p >= 0 && p < 1) { const o = Math.abs(1 - 2 * p) * 0.9 + 0.1; ol = Math.min(ol, o); or = Math.min(or, o); }
      else if (p >= 1) { if (c.dbl && !s.second) { s.second = true; s.blinkAt = t + 0.1; } else { s.second = false; s.blinkAt = t + c.blink * (0.55 + Math.random() * 0.9); } }
    }
    // touched: a hop and a full turn, with smiling eyes while the pointer stays
    let spin = 0;
    if (m !== "off") {
      if (i.over) { kind = "happy"; big = Math.max(big, 1.12); }
      const e = (t - i.hoverAt) / 0.72;
      if (e >= 0 && e < 1) { const ee = e < 0.5 ? 2 * e * e : 1 - (-2 * e + 2) ** 2 / 2; spin = TAU * ee; bob += 0.2 * Math.sin(Math.PI * e); sq += 0.08 * Math.sin(TAU * e); }
    }
    const k = frozen ? 1 : 1 - Math.exp(-dt * 10), ke = frozen ? 1 : 1 - Math.exp(-dt * 26);
    s.yaw += (yaw - s.yaw) * k; s.pitch += (pitch - s.pitch) * k; s.roll += (roll - s.roll) * k; s.bob += (bob - s.bob) * k;
    s.gx += (gx - s.gx) * k; s.gy += (gy - s.gy) * k; s.ol += (ol - s.ol) * ke; s.or += (or - s.or) * ke; s.big += (big - s.big) * k;
    R.root.rotation.z = s.roll; R.root.position.set(shake, s.bob + sq * 0.8 - 0.02, 0);
    R.turn.rotation.set(s.pitch, s.yaw + spin, 0); R.turn.scale.set(1 - sq * 0.7, 1 + sq, 1 - sq * 0.7);
    const open = [s.ol, s.or];
    for (const n of [0, 1] as const) {
      const e = R.eyes[n]; const g = EYES[kind][n]; if (e.geometry !== g) e.geometry = g;
      if (kind === "happy") e.scale.set(R.rx * 1.25 * s.big, R.rx * 1.25 * s.big, 1); else e.scale.set(R.rx * s.big, R.ry * s.big * open[n], 1);
      e.position.set(s.gx * R.rx * 0.5, s.gy * R.rx * 0.45, 0);
      const gl2 = R.glints[n]; gl2.visible = kind !== "happy" && open[n] > 0.55 && i.size >= 24; gl2.position.x = -0.3 - s.gx * 0.16; gl2.position.y = 0.4 - s.gy * 0.12;
    }
    R.mouth.visible = mouth > 0; if (mouth > 0) R.mouth.scale.set(0.05 + 0.02 * mouth, 0.018 + 0.05 * mouth, 1);
  }

  // ---------------------------------------------------------------- drawing: slots on one canvas, copied out
  const live = new Set<Inst>(); let raf = 0, frame = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const io = new IntersectionObserver((es) => { for (const e of es) { const i = byEl.get(e.target as HTMLCanvasElement); if (i) { i.hidden = !e.isIntersecting; if (!i.hidden) { i.dirty = true; i.rect = null; wake(); } } } }, { rootMargin: "60px" });
  const byEl = new Map<HTMLCanvasElement, Inst>();
  const slots: { i: Inst; x: number; y: number; s: number }[] = [];
  let cx = 0, cy = 0, row = 0;
  function flush() {
    for (const { i, x, y, s } of slots) { i.ctx.clearRect(0, 0, s, s); i.ctx.drawImage(gl.domElement, x, ATLAS - y - s, s, s, 0, 0, s, s); }
    slots.length = 0; cx = cy = row = 0;
  }
  function begin() { gl.setScissorTest(false); gl.clear(); gl.setScissorTest(true); }
  function draw(i: Inst, s: number) {
    if (cx + s > ATLAS) { cx = 0; cy += row; row = 0; }
    if (cy + s > ATLAS) { flush(); begin(); }
    gl.setViewport(cx, cy, s, s); gl.setScissor(cx, cy, s, s);
    scene.add(i.rig.root); gl.render(scene, cam); scene.remove(i.rig.root);
    slots.push({ i, x: cx, y: cy, s }); cx += s; row = Math.max(row, s);
  }
  function px2(size: number) { return Math.min(320, Math.max(24, Math.round(size * Math.min(2, devicePixelRatio || 1)))); }
  function tick(now: number) {
    raf = 0;
    if (document.hidden || !live.size) return;
    const t = now / 1000, frozen = reduced.matches;
    frame++;
    // Read geometry before changing canvas dimensions. Refresh moving targets in
    // staggered groups and skip layout reads while the pointer is inactive.
    let index = 0;
    if (!frozen && t - moved < 3.2) {
      for (const i of live) {
        if (!i.hidden && (!i.rect || ((frame + index) & 15) === 0)) i.rect = i.el.getBoundingClientRect();
        index++;
      }
    }
    let any = false;
    for (const i of live) {
      if (i.hidden || (frozen && !i.dirty)) continue;
      const s = px2(i.size);
      if (i.el.width !== s || i.el.height !== s) { i.el.width = i.el.height = s; i.rect = null; }
      const first = i.st.last === 0; const dt = clamp(t - (i.st.last || t), 0, 0.1); i.st.last = t;
      pose(i, frozen ? 0 : t, dt, frozen || first);
      if (!any) { begin(); any = true; }
      draw(i, s); i.dirty = false;
    }
    if (any) flush();
    if (any && !frozen) wake();
  }
  function wake() { if (!raf && live.size && !document.hidden) raf = requestAnimationFrame(tick); }
  function invalidate() { for (const i of live) { i.rect = null; i.dirty = true; } wake(); }
  reduced.addEventListener("change", invalidate);
  document.addEventListener("visibilitychange", invalidate);
  addEventListener("pointermove", (e) => {
    const now = performance.now() / 1000;
    if (now - moved >= 3.2) for (const i of live) i.rect = null;
    px = e.clientX; py = e.clientY; moved = now;
  }, { passive: true });
  addEventListener("scroll", () => { for (const i of live) i.rect = null; }, { passive: true, capture: true });
  addEventListener("resize", invalidate, { passive: true });

  const fresh = (): State => ({ yaw: 0, pitch: 0, roll: 0, bob: 0, gx: 0, gy: 0, ol: 1, or: 1, big: 1, blinkAt: 0, second: false, last: 0 });
  return {
    mount(el, c, mood, size) {
      const ctx = el.getContext("2d"); if (!ctx) throw new Error("no 2d canvas");
      const i: Inst = { el, ctx, c, mood, size, hidden: false, hoverAt: -10, over: false, rig: rig(c), st: fresh(), rect: null, dirty: true };
      live.add(i); byEl.set(el, i); io.observe(el); wake();
      return {
        set(m, s) { i.mood = m; i.size = s; i.rect = null; i.dirty = true; wake(); },
        hover(on) { if (on && !i.over) i.hoverAt = performance.now() / 1000; i.over = on; i.dirty = true; wake(); },
        dispose() { live.delete(i); byEl.delete(el); io.unobserve(el); },
      };
    },
    /** One still picture (a PNG data URL) for the Workbench: a three-quarter view, eyes open, shut, or talking. */
    still(c, frame2, size = 160) {
      const el = document.createElement("canvas"); el.width = el.height = size; const ctx = el.getContext("2d")!;
      const i: Inst = { el, ctx, c, mood: frame2 === "talk" ? "talking" : "idle", size, hidden: false, hoverAt: -10, over: false, rig: rig(c), st: fresh(), rect: null, dirty: true };
      pose(i, 0, 0, true); i.rig.turn.rotation.set(0.05, -0.3, 0); i.rig.turn.scale.set(1, 1, 1); i.rig.root.position.set(0, -0.02, 0);
      if (frame2 === "blink") for (const n of [0, 1] as const) { i.rig.eyes[n].scale.y = i.rig.ry * 0.1; i.rig.glints[n].visible = false; }
      if (frame2 === "talk") { i.rig.mouth.visible = true; i.rig.mouth.scale.set(0.07, 0.06, 1); }
      begin(); gl.setViewport(0, 0, size, size); gl.setScissor(0, 0, size, size); scene.add(i.rig.root); gl.render(scene, cam); scene.remove(i.rig.root);
      ctx.drawImage(gl.domElement, 0, ATLAS - size, size, size, 0, 0, size, size);
      // Let Chromium schedule the PNG encoding instead of synchronously
      // reading and compressing the GPU surface on the animation thread.
      return new Promise<string>((resolve, reject) => {
        el.toBlob((blob) => {
          if (!blob) { reject(new Error("No cast image")); return; }
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        }, "image/png");
      });
    },
  };
}
