// src/atlas/scene.ts — Atlas, the drawn half: the board (board.ts) as a matte circuit board in three.js. Regions are
// silkscreened areas, chips are packages with pins and one status LED, flows are copper traces with vias at every layer
// change. Text is never drawn in WebGL:
// the scene positions DOM anchors ([data-anchor] in the overlay) over what they name, so every label stays crisp and the
// agent cursors (src/agentic) can aim at a chip.
//
// Cost: the scene renders on demand. A frame is drawn only when the camera moves, the view changes, or a flight or an
// agent mark is running. Nothing runs while the view is hidden or off screen.
import * as THREE from "three";
import { ease } from "../agentic/targets";
import type { Board, Chip, Status, Trace } from "./board";

export interface Cam { x: number; z: number; dist: number; polar: number; az: number }
export interface ViewState {
  hover: string | null; selected: string | null;
  /** groups switched off in the legend */ hiddenGroups: Set<string>;
  /** draw detail traces as clearly as the main flows */ detail: boolean;
  /** chips an agent highlighted */ hl: Set<string>;
}
export type Lod = "far" | "mid" | "near";

const C = {
  bg: 0x05070a, board: 0x0a0d12, regionBox: 0x0d1117, regionEdge: 0x0b0e13, regionExt: 0x0a0e12, silk: 0x2a3442,
  chip: 0x151b23, chipFront: 0x131a24, chipExt: 0x1a1f27, chipHover: 0x222b37, chipDim: 0x0c1015, pin: 0x6f7782, pinDim: 0x2a2f36,
  copper: 0x8a6440, copperDetail: 0x2c251f, copperDim: 0x1d1813, down: 0x8f2d3a, ice: 0x8ed4ff, hot: 0x5f9fc8,
  led: { go: 0x4fdc9c, caution: 0xf4b54a, nogo: 0xff5d6d, unknown: 0x3a424e, idle: 0x3f8fca } as Record<Status, number>,
};
const reduced = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const FOV = 30;
const POLAR = [0.1, 1.0] as const, AZ = [-0.7, 0.7] as const;

const TRACE_VS = `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const TRACE_FS = `uniform vec3 uColor;
void main(){
  gl_FragColor = vec4(uColor, 1.0);
  #include <colorspace_fragment>
}`;

interface ChipMesh { chip: Chip; body: THREE.Mesh; mat: THREE.MeshStandardMaterial; led: THREE.Mesh; ledMat: THREE.MeshBasicMaterial; glow?: THREE.Mesh; outline: THREE.LineLoop; ring?: THREE.LineLoop; h: number }
interface TraceMesh { trace: Trace; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; vias: number[] }
interface Ring { line: THREE.LineLoop; t0: number; ms: number; base: THREE.Vector3 }

export class AtlasScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 2, 4000);
  private root = new THREE.Group();
  private board: Board | null = null;
  private chips = new Map<string, ChipMesh>();
  private traces: TraceMesh[] = [];
  private vias: THREE.InstancedMesh | null = null;
  private rings: Ring[] = [];
  private view: ViewState = { hover: null, selected: null, hiddenGroups: new Set(), detail: false, hl: new Set() };
  cam: Cam = { x: 0, z: 0, dist: 400, polar: 0.62, az: -0.1 };
  private fitCam: Cam | null = null;
  private flight: { from: Cam; to: Cam; t0: number; ms: number; done: () => void } | null = null;
  private raf = 0; private camDirty = true; private paused = false;
  private anchors: { el: HTMLElement; kind: string; id: string }[] = [];
  private w = 1; private h = 1;
  private disposers: (() => void)[] = [];
  lod: Lod = "far";
  private stats = { frames: 0, ms: 0, since: performance.now() };
  /** a user drag moved the camera (a click after it is not a pick) */ dragged = false;

  constructor(private host: HTMLElement, private overlay: HTMLElement, private cb: { onUser: () => void; onPick: (anchor: string | null) => void; onLod: (l: Lod) => void }) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(C.bg, 1);
    this.renderer.domElement.className = "atl-gl";
    host.prepend(this.renderer.domElement);
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight(0xc6d6ea, 0x020304, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(-120, 260, 160); this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x8ab4ff, 0.25); fill.position.set(200, 80, -160); this.scene.add(fill);
    const ro = new ResizeObserver(() => this.resize()); ro.observe(host); this.disposers.push(() => ro.disconnect());
    const io = new IntersectionObserver(([e]) => this.setPaused(!e.isIntersecting || document.hidden)); io.observe(host); this.disposers.push(() => io.disconnect());
    const vis = () => this.setPaused(document.hidden); document.addEventListener("visibilitychange", vis); this.disposers.push(() => document.removeEventListener("visibilitychange", vis));
    this.bindInput();
    this.resize();
  }

  // ── lifecycle ──
  dispose() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    for (const d of this.disposers) d();
    this.clearBoard();
    this.shadowTex.dispose(); this.spotTex.dispose();
    this.renderer.dispose(); this.renderer.domElement.remove();
  }
  private setPaused(p: boolean) { this.paused = p; if (!p) this.invalidate(); else { cancelAnimationFrame(this.raf); this.raf = 0; } }
  private resize() {
    // CSS px (the app scales the UI with CSS zoom: client sizes are pre-zoom, which is what the overlay is laid out in)
    this.w = Math.max(1, this.host.clientWidth); this.h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(this.w, this.h, false); this.camera.aspect = this.w / this.h; this.applyOffset();
    if (this.board) { const before = this.fitCam; this.fitCam = this.computeFit(); if (before && Math.abs(this.cam.dist - before.dist) < 1e-3) this.cam = { ...this.fitCam }; }
    this.camDirty = true; this.invalidate();
  }
  /** The floating panels cover the edges: the board centres in the free area between them (a shifted principal point). */
  insets = { l: 16, r: 344, t: 96, b: 16 };
  setInsets(i: { l: number; r: number; t: number; b: number }) { this.insets = i; this.applyOffset(); if (this.board) this.fitCam = this.computeFit(); this.camDirty = true; this.invalidate(); }
  private applyOffset(cam = this.camera) {
    const { l, r, t, b } = this.insets; cam.aspect = this.w / this.h;
    if (this.w > l + r + 200 && this.h > t + b + 200) cam.setViewOffset(this.w, this.h, (r - l) / 2, (b - t) / 2, this.w, this.h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
  }
  invalidate() { this.kick(); }
  private kick() { if (!this.raf && !this.paused) this.raf = requestAnimationFrame(this.frame); }

  // ── board ──
  // Materials do not dispose their shared textures. Keep one pair per scene,
  // including across board updates, and release them on leaving Atlas.
  private readonly shadowTex = softRect();
  private readonly spotTex = softSpot();
  private clearBoard() {
    this.root.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose?.(); });
    this.root.clear(); this.chips.clear(); this.traces = []; this.vias = null; this.rings = [];
  }
  private boardKey = "";
  setBoard(b: Board) {
    // byId is a derived Map. The arrays include every layout, status and label
    // input. Unrelated log updates must not destroy GPU buffers or active rings.
    const key = JSON.stringify(b);
    if (this.board && key === this.boardKey) return;
    this.boardKey = key;
    const first = !this.board; this.clearBoard(); this.board = b;
    const W = b.width + 22, D = b.depth + 22;
    // the board: a matte slab with mounting holes
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 1.6, D), new THREE.MeshStandardMaterial({ color: C.board, roughness: 0.94, metalness: 0 }));
    slab.position.y = -0.8; this.root.add(slab);
    const holeG = new THREE.RingGeometry(1.3, 2.3, 32), holeM = new THREE.MeshBasicMaterial({ color: 0x2b323c }), padM = new THREE.MeshBasicMaterial({ color: 0x020304 });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const ring = new THREE.Mesh(holeG, holeM); ring.rotation.x = -Math.PI / 2; ring.position.set(sx * (W / 2 - 5), 0.012, sz * (D / 2 - 5)); this.root.add(ring);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(1.3, 32), padM); hole.rotation.x = -Math.PI / 2; hole.position.set(sx * (W / 2 - 5), 0.011, sz * (D / 2 - 5)); this.root.add(hole);
    }
    // regions: a faint mask tint and a silkscreen outline
    for (const r of b.regions) {
      const tint = new THREE.Mesh(new THREE.PlaneGeometry(r.w, r.d), new THREE.MeshStandardMaterial({ color: r.kind === "box" ? C.regionBox : r.kind === "edge" ? C.regionEdge : C.regionExt, roughness: 0.95 }));
      tint.rotation.x = -Math.PI / 2; tint.position.set(r.x, 0.006, r.z); this.root.add(tint);
      const ol = rectLine(r.w, r.d, C.silk, r.kind === "external"); ol.position.set(r.x, 0.03, r.z); this.root.add(ol);
      // corner ticks: the region's title sits in the gap (DOM); a short bar marks where the silkscreen breaks
    }
    // traces
    this.buildTraces(b);
    // chips
    const { shadowTex, spotTex } = this;
    const shadowM = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.85, depthWrite: false, color: 0x000000 });
    const pinsNS: THREE.Matrix4[] = [], pinsEW: THREE.Matrix4[] = [];
    for (const c of b.chips) {
      const ext = c.kind === "external", front = c.kind === "frontend" || c.kind === "edge";
      const h = ext ? 0.75 : c.half ? 0.9 : 1.2;
      const shadow = new THREE.Mesh(new THREE.PlaneGeometry(c.w + 4, c.d + 4), shadowM); shadow.rotation.x = -Math.PI / 2; shadow.position.set(c.x, 0.04, c.z); this.root.add(shadow);
      const mat = new THREE.MeshStandardMaterial({ color: ext ? C.chipExt : front ? C.chipFront : C.chip, roughness: ext ? 0.7 : 0.48, metalness: ext ? 0.05 : 0.18 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(c.w, h, c.d), mat); body.position.set(c.x, h / 2 + 0.05, c.z); body.userData.chip = c.id; this.root.add(body);
      if (!ext) {
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.32, 16), new THREE.MeshBasicMaterial({ color: 0x07090c })); dot.rotation.x = -Math.PI / 2; dot.position.set(c.x - c.w / 2 + 0.9, h + 0.056, c.z - c.d / 2 + 0.8); this.root.add(dot);
        const step = 0.95, nx = Math.max(2, Math.floor((c.w - 2) / step)), nz = Math.max(1, Math.floor((c.d - 1.2) / step));
        for (let i = 0; i < nx; i++) { const x = c.x - ((nx - 1) * step) / 2 + i * step; for (const s of [-1, 1]) pinsNS.push(new THREE.Matrix4().makeTranslation(x, 0.22, c.z + s * (c.d / 2 + 0.28))); }
        for (let i = 0; i < nz; i++) { const z = c.z - ((nz - 1) * step) / 2 + i * step; for (const s of [-1, 1]) pinsEW.push(new THREE.Matrix4().makeTranslation(c.x + s * (c.w / 2 + 0.28), 0.22, z)); }
      }
      const ledMat = new THREE.MeshBasicMaterial({ color: C.led[c.status] });
      const led = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.22, 0.55), ledMat); led.position.set(c.x + c.w / 2 - 1.3, h + 0.16, c.z - c.d / 2 + 0.85); this.root.add(led);
      let glow: THREE.Mesh | undefined;
      if (c.status !== "unknown") {
        glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.9), new THREE.MeshBasicMaterial({ map: spotTex, color: C.led[c.status], transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.rotation.x = -Math.PI / 2; glow.position.set(led.position.x, h + 0.07, led.position.z); this.root.add(glow);
      }
      const outline = rectLine(c.w + 0.5, c.d + 0.5, C.ice); outline.position.set(c.x, h + 0.08, c.z); outline.visible = false; this.root.add(outline);
      let ring: THREE.LineLoop | undefined;
      if (c.status === "nogo" || c.status === "caution") { ring = rectLine(c.w + 2.6, c.d + 2.6, c.status === "nogo" ? C.led.nogo : 0x8a6a2c); ring.position.set(c.x, 0.05, c.z); this.root.add(ring); }
      this.chips.set(c.id, { chip: c, body, mat, led, ledMat, glow, outline, ring, h });
    }
    const pinM = new THREE.MeshStandardMaterial({ color: C.pin, roughness: 0.35, metalness: 0.75 });
    for (const [list, geo] of [[pinsNS, new THREE.BoxGeometry(0.34, 0.16, 0.62)], [pinsEW, new THREE.BoxGeometry(0.62, 0.16, 0.34)]] as const) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, pinM, list.length); list.forEach((m, i) => im.setMatrixAt(i, m)); this.root.add(im);
    }
    this.fitCam = this.computeFit();
    if (first) this.cam = { ...this.fitCam };
    this.applyView(); this.camDirty = true; this.invalidate();
  }

  private buildTraces(b: Board) {
    const viaPts: { x: number; z: number; t: number }[] = [];
    b.traces.forEach((t, ti) => {
      const w = t.tier === "main" ? 0.34 : 0.22;
      const pos: number[] = [], idx: number[] = [];
      for (let i = 1; i < t.path.length; i++) {
        const [ax, az] = t.path[i - 1], [bx, bz] = t.path[i];
        const len = Math.hypot(bx - ax, bz - az); if (len < 1e-6) continue;
        const ux = (bx - ax) / len, uz = (bz - az) / len, nx = -uz * (w / 2), nz = ux * (w / 2);
        const horiz = Math.abs(uz) < 0.5, y = horiz ? 0.07 : 0.085;
        const e = w / 2, sx = ax - ux * e, sz = az - uz * e, ex = bx + ux * e, ez = bz + uz * e;
        const v = pos.length / 3;
        pos.push(sx + nx, y, sz + nz, sx - nx, y, sz - nz, ex + nx, y, ez + nz, ex - nx, y, ez - nz);
        idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
        if (i < t.path.length - 1 && i > 1) viaPts.push({ x: bx, z: bz, t: ti });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      const mat = new THREE.ShaderMaterial({ vertexShader: TRACE_VS, fragmentShader: TRACE_FS, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color(C.copper) } } });
      const mesh = new THREE.Mesh(g, mat); this.root.add(mesh);
      this.traces.push({ trace: t, mesh, mat, vias: [] });
    });
    if (viaPts.length) {
      this.vias = new THREE.InstancedMesh(new THREE.RingGeometry(0.17, 0.42, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), viaPts.length);
      const m = new THREE.Matrix4();
      viaPts.forEach((p, i) => { m.makeTranslation(p.x, 0.1, p.z); this.vias!.setMatrixAt(i, m); this.traces[p.t].vias.push(i); });
      this.root.add(this.vias);
    }
  }

  // ── view state: hover, focus, filters, agent highlights → colours ──
  setView(v: ViewState) { this.view = v; this.applyView(); this.invalidate(); }
  private applyView() {
    const b = this.board; if (!b) return;
    const v = this.view, focus = v.hover ?? v.selected;
    const near = new Set<string>(); if (focus) { near.add(focus); for (const t of b.traces) { if (t.from === focus) near.add(t.to); if (t.to === focus) near.add(t.from); } }
    const hid = (c: Chip) => v.hiddenGroups.has(c.group);
    const col = new THREE.Color();
    for (const cm of this.chips.values()) {
      const c = cm.chip, dim = hid(c) || (!!focus && !near.has(c.id)) || (v.hl.size > 0 && !focus && !v.hl.has(c.id));
      const on = c.id === v.hover || c.id === v.selected;
      cm.mat.color.setHex(dim ? C.chipDim : on ? C.chipHover : c.kind === "external" ? C.chipExt : c.kind === "system" ? C.chip : C.chipFront);
      cm.ledMat.color.setHex(C.led[c.status]).multiplyScalar(dim ? 0.35 : 1);
      if (cm.glow) cm.glow.visible = !dim;
      cm.outline.visible = on || v.hl.has(c.id);
      (cm.outline.material as THREE.LineBasicMaterial).color.setHex(v.hl.has(c.id) && !on ? 0xb9c8ff : C.ice);
      if (cm.ring) cm.ring.visible = !hid(c);
    }
    for (const tm of this.traces) {
      const t = tm.trace, a = b.byId.get(t.from)!, z = b.byId.get(t.to)!;
      const hidden = hid(a) || hid(z);
      const touch = !!focus && (t.from === focus || t.to === focus);
      const marked = v.hl.size > 1 && v.hl.has(t.from) && v.hl.has(t.to);
      const main = t.tier === "main" || v.detail;
      const c = hidden ? 0x0e0c0a
        : touch || marked ? C.hot
        : focus || (v.hl.size > 0) ? (main ? C.copperDim : 0x15120f)
        : t.status === "nogo" ? C.down : main ? C.copper : C.copperDetail;
      tm.mat.uniforms.uColor.value.setHex(c);
      tm.mesh.renderOrder = touch ? 2 : 1; tm.mesh.position.y = touch || marked ? 0.03 : 0;
      if (this.vias) for (const i of tm.vias) this.vias.setColorAt(i, col.setHex(c).multiplyScalar(touch || marked ? 1 : 1.15));
    }
    if (this.vias?.instanceColor) this.vias.instanceColor.needsUpdate = true;
  }

  /** An agent's "pulse": a ring that swells off each chip a few times. */
  pulse(ids: string[], ms = 2400) {
    const t0 = performance.now();
    for (const id of ids) {
      const cm = this.chips.get(id); if (!cm) continue; const c = cm.chip;
      const line = rectLine(c.w + 1.2, c.d + 1.2, C.ice); line.position.set(c.x, 0.12, c.z); (line.material as THREE.LineBasicMaterial).transparent = true;
      this.root.add(line); this.rings.push({ line, t0, ms, base: new THREE.Vector3(1, 1, 1) });
    }
    this.invalidate();
  }

  // ── camera ──
  private place(c: Cam, cam = this.camera) {
    const sp = Math.sin(c.polar), cp = Math.cos(c.polar);
    cam.position.set(c.x + c.dist * sp * Math.sin(c.az), c.dist * cp, c.z + c.dist * sp * Math.cos(c.az));
    cam.up.set(0, 1, 0); cam.lookAt(c.x, 0, c.z); cam.updateMatrixWorld();
  }
  private computeFit(): Cam {
    const b = this.board!; const W = b.width + 14, D = b.depth + 14;
    const base: Cam = { x: 0, z: 2, dist: 400, polar: 0.46, az: -0.05 };
    const probe = this.camera.clone(); this.applyOffset(probe);
    const { l, r, t, b: bo } = this.insets;
    const fx = 1 - (l + r) / this.w, fy = 1 - (t + bo) / this.h; // the free area, as a share of the NDC range
    const corners = [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]];
    const cx = (l - r) / this.w, cy = (bo - t) / this.h; // the free area's centre in NDC
    const fits = (dist: number) => { this.place({ ...base, dist }, probe); return corners.every(([x, z]) => { const p = new THREE.Vector3(x, 0, z).project(probe); return Math.abs(p.x - cx) < fx * 0.97 && Math.abs(p.y - cy) < fy * 0.95 && p.z < 1; }); };
    let lo = 20, hi = 3000; for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    // centre the projected board vertically
    this.place({ ...base, dist: hi }, probe);
    const ys = corners.map(([x, z]) => new THREE.Vector3(x, 0, z).project(probe).y); const off = (Math.max(...ys) + Math.min(...ys)) / 2 - cy;
    return { ...base, dist: hi, z: base.z + off * D * 0.35 };
  }
  fit(): Cam { return this.fitCam ? { ...this.fitCam } : { ...this.cam }; }
  /** A camera that frames these chips (one: close, several: all of them). */
  camFor(ids: string[]): Cam {
    const cs = ids.map((i) => this.board?.byId.get(i)).filter(Boolean) as Chip[]; if (!cs.length) return this.fit();
    const x0 = Math.min(...cs.map((c) => c.x - c.w / 2)), x1 = Math.max(...cs.map((c) => c.x + c.w / 2)), z0 = Math.min(...cs.map((c) => c.z - c.d / 2)), z1 = Math.max(...cs.map((c) => c.z + c.d / 2));
    const span = Math.max((x1 - x0) / Math.max(this.camera.aspect, 0.5), (z1 - z0) * 1.3, 26);
    const dist = Math.min(this.fit().dist, (span * (cs.length === 1 ? 3.4 : 1.35)) / (2 * Math.tan((FOV * Math.PI) / 360)));
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2 + 1, dist, polar: cs.length === 1 ? 0.55 : 0.6, az: this.cam.az * 0.5 - 0.06 };
  }
  fly(to: Cam, ms = 900): Promise<void> {
    this.flight?.done();
    return new Promise((done) => {
      const target = this.clamp(to);
      if (reduced()) { this.cam = target; this.camDirty = true; this.invalidate(); return done(); }
      this.flight = { from: { ...this.cam }, to: target, t0: performance.now(), ms, done }; this.invalidate();
    });
  }
  stopFlight() { if (this.flight) { const f = this.flight; this.flight = null; f.done(); } }
  private clamp(c: Cam): Cam {
    const b = this.board; const fd = this.fitCam?.dist ?? 600;
    const lim = b ? { x: b.width / 2 + 10, z: b.depth / 2 + 10 } : { x: 1e4, z: 1e4 };
    return { x: Math.max(-lim.x, Math.min(lim.x, c.x)), z: Math.max(-lim.z, Math.min(lim.z, c.z)), dist: Math.max(fd * 0.07, Math.min(fd * 1.3, c.dist)),
      polar: Math.max(POLAR[0], Math.min(POLAR[1], c.polar)), az: Math.max(AZ[0], Math.min(AZ[1], c.az)) };
  }
  /** pixels per board unit at the target: drives the level of detail */
  private ppu() { return this.h / (2 * this.cam.dist * Math.tan((FOV * Math.PI) / 360)); }

  // ── input: drag = pan, right-drag / ⌥-drag / ⇧-drag = orbit, wheel / pinch = zoom at the pointer ──
  private ground(cx: number, cy: number, cam = this.camera): THREE.Vector3 | null {
    const r = this.host.getBoundingClientRect(); const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, cam);
    const p = new THREE.Vector3(); return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p);
  }
  private bindInput() {
    const el = this.host;
    let drag: { x: number; y: number; mode: "pan" | "orbit"; cam: Cam; probe: THREE.PerspectiveCamera; g0: THREE.Vector3 | null; id: number } | null = null;
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest?.("[data-atl-ui]")) return;
      this.stopFlight(); this.cb.onUser();
      const mode = e.button === 2 || e.altKey || e.shiftKey ? "orbit" : "pan";
      const probe = this.camera.clone(); this.place(this.cam, probe);
      drag = { x: e.clientX, y: e.clientY, mode, cam: { ...this.cam }, probe, g0: this.ground(e.clientX, e.clientY, probe), id: e.pointerId };
      this.dragged = false;
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!this.dragged && Math.abs(dx) + Math.abs(dy) > 4) { this.dragged = true; el.setPointerCapture?.(e.pointerId); el.classList.add("dragging"); }
      if (!this.dragged) return;
      if (drag.mode === "orbit") this.cam = this.clamp({ ...drag.cam, az: drag.cam.az - dx * 0.005, polar: drag.cam.polar - dy * 0.005 });
      else { const g1 = this.ground(e.clientX, e.clientY, drag.probe); if (g1 && drag.g0) this.cam = this.clamp({ ...drag.cam, x: drag.cam.x + (drag.g0.x - g1.x), z: drag.cam.z + (drag.g0.z - g1.z) }); }
      this.camDirty = true; this.invalidate();
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const wasDrag = this.dragged; drag = null; el.classList.remove("dragging");
      if (!wasDrag && e.button === 0) { const a = (e.target as HTMLElement).closest?.("[data-anchor]") as HTMLElement | null; this.cb.onPick(a?.dataset.pick ?? null); }
    };
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest?.("[data-atl-ui]")) return;
      e.preventDefault(); this.stopFlight(); this.cb.onUser();
      const zoom = e.ctrlKey || e.metaKey || (Math.abs(e.deltaY) > Math.abs(e.deltaX) * 2 && !e.shiftKey);
      if (zoom) {
        const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.012 : 0.0016));
        const p = this.ground(e.clientX, e.clientY);
        const next = this.clamp({ ...this.cam, dist: this.cam.dist * k }); const f = next.dist / this.cam.dist;
        if (p) { next.x = p.x + (this.cam.x - p.x) * f; next.z = p.z + (this.cam.z - p.z) * f; }
        this.cam = this.clamp(next);
      } else {
        const s = this.cam.dist / 900; this.cam = this.clamp({ ...this.cam, x: this.cam.x + e.deltaX * s, z: this.cam.z + e.deltaY * s });
      }
      this.camDirty = true; this.invalidate();
    };
    const ctx = (e: Event) => e.preventDefault();
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("contextmenu", ctx);
    this.disposers.push(() => { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); el.removeEventListener("wheel", wheel); el.removeEventListener("contextmenu", ctx); });
  }

  // ── the frame ──
  private frame = (now: number) => {
    this.raf = 0;
    const t0 = performance.now();
    if (this.flight) {
      const f = this.flight, t = Math.min(1, (now - f.t0) / f.ms), e = ease(t), L = (a: number, b: number) => a + (b - a) * e;
      this.cam = { x: L(f.from.x, f.to.x), z: L(f.from.z, f.to.z), dist: Math.exp(L(Math.log(f.from.dist), Math.log(f.to.dist))), polar: L(f.from.polar, f.to.polar), az: L(f.from.az, f.to.az) };
      this.camDirty = true; if (t >= 1) { this.flight = null; f.done(); }
    }
    this.rings = this.rings.filter((r) => {
      const k = (now - r.t0) / r.ms; if (k >= 1) { this.root.remove(r.line); r.line.geometry.dispose(); (r.line.material as THREE.Material).dispose(); return false; }
      const ph = (k * 3) % 1; r.line.scale.set(1 + ph * 0.22, 1, 1 + ph * 0.6); (r.line.material as THREE.LineBasicMaterial).opacity = (1 - ph) * 0.95; return true;
    });
    if (this.camDirty) {
      this.place(this.cam);
      const ppu = this.ppu(); const lod: Lod = ppu < 6.5 ? "far" : ppu < 15 ? "mid" : "near";
      if (lod !== this.lod) { this.lod = lod; this.cb.onLod(lod); }
    }
    this.renderer.render(this.scene, this.camera);
    if (this.camDirty) this.layoutAnchors();
    this.camDirty = false;
    this.stats.frames++; this.stats.ms += performance.now() - t0;
    if (this.flight || this.rings.length) this.kick();
  };

  // ── DOM anchors over the board ──
  refreshAnchors() {
    this.anchors = [...this.overlay.querySelectorAll<HTMLElement>("[data-anchor]")].map((el) => {
      const key = el.dataset.anchor ?? "", colon = key.indexOf(":");
      return { el, kind: colon < 0 ? key : key.slice(0, colon), id: key.slice(colon + 1) };
    });
    this.layoutAnchors();
  }
  private readonly projected = new THREE.Vector3();
  private project(x: number, y: number, z: number) { const p = this.projected.set(x, y, z).project(this.camera); return { x: (p.x * 0.5 + 0.5) * this.w, y: (-p.y * 0.5 + 0.5) * this.h, ok: p.z < 1 && p.z > -1 }; }
  private layoutAnchors() {
    const b = this.board; if (!b) return;
    for (const { el, kind, id } of this.anchors) {
      let box: { x: number; y: number; w: number; h: number } | null = null;
      if (kind === "chip" || kind === "callout") {
        const cm = this.chips.get(id); if (!cm) continue; const c = cm.chip, y = cm.h + 0.05;
        const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, z0 = c.z - c.d / 2, z1 = c.z + c.d / 2;
        const a = this.project(x0, y, z0), d = this.project(x1, y, z0), e = this.project(x0, y, z1), f = this.project(x1, y, z1);
        if (!a.ok || !d.ok || !e.ok || !f.ok) { el.style.visibility = "hidden"; continue; }
        const left = Math.min(a.x,d.x,e.x,f.x), right = Math.max(a.x,d.x,e.x,f.x), top = Math.min(a.y,d.y,e.y,f.y);
        box = kind === "chip" ? { x: left, y: top, w: right - left, h: Math.max(a.y,d.y,e.y,f.y) - top } : { x: right + 6, y: top, w: 0, h: 0 };
      } else if (kind === "region") {
        const r = b.regions.find((x) => x.id === id); if (!r) continue; const p = this.project(r.x - r.w / 2 + 0.6, 0.05, r.z - r.d / 2);
        box = { x: p.x, y: p.y, w: 0, h: 0 };
      } else if (kind === "trace") {
        const t = b.traces.find((x) => x.id === id); if (!t) continue; const p = this.project(t.mid[0], 0.1, t.mid[1]); box = { x: p.x, y: p.y, w: 0, h: 0 };
      } else if (kind === "board") {
        const p = this.project(-b.width / 2 - 4, 0.05, b.depth / 2 + 7); box = { x: p.x, y: p.y, w: 0, h: 0 };
      }
      if (!box) continue;
      el.style.visibility = "";
      el.style.transform = `translate3d(${Math.round(box.x)}px, ${Math.round(box.y)}px, 0)`;
      if (box.w) {
        el.style.width = `${Math.round(box.w)}px`; el.style.height = `${Math.round(box.h)}px`;
        const size = box.w < 64 ? "xs" : box.w < 120 ? "s" : box.w < 220 ? "m" : "l"; if (el.dataset.size !== size) el.dataset.size = size;
      }
    }
  }

  /** frame budget since the last call (smoke / devtools) */
  perf() { const s = this.stats, now = performance.now(); const out = { frames: s.frames, avgMs: s.frames ? +(s.ms / s.frames).toFixed(2) : 0, overSeconds: +((now - s.since) / 1000).toFixed(1), lod: this.lod, calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles };
    this.stats = { frames: 0, ms: 0, since: now }; return out; }
}

function rectLine(w: number, d: number, color: number, dashed = false): THREE.LineLoop {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-w / 2, 0, -d / 2), new THREE.Vector3(w / 2, 0, -d / 2), new THREE.Vector3(w / 2, 0, d / 2), new THREE.Vector3(-w / 2, 0, d / 2)]);
  const m = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 1.2, gapSize: 0.9 }) : new THREE.LineBasicMaterial({ color });
  const l = new THREE.LineLoop(g, m); if (dashed) l.computeLineDistances(); return l;
}
/** a soft rectangle (contact shadows under packages) and a soft spot (an LED's light on the package top) */
function softRect(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d")!;
  x.filter = "blur(9px)"; x.fillStyle = "#fff"; x.fillRect(22, 22, 84, 84);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function softSpot(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d")!;
  const g = x.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.4, "rgba(255,255,255,.35)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
