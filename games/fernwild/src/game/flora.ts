import { defineGenerator, registerGenerator } from "@jgengine/core/generator/generator";
import { defineParamSchema } from "@jgengine/core/generator/paramSchema";
import type { SeededRng } from "@jgengine/core/random/rng";

/**
 * The island's growth, built as machines: cable trees, mast palms, canopy pylons, pylon pines, coil and pod
 * shrubs, foil ferns, wire grass and blooms, fuse caps and the circuit beds' crop. One seeded generator draws
 * them all from a form and a few knobs (height, spread, metal, foil and glow colours, rust), so the scatter
 * field bakes a handful of variants of each and draws them instanced, with impostors far away.
 */

/** The generator output family: a {@link FloraMesh}, drawn by the mesh builder in `world/floraDraw.ts`. */
export const FLORA_OUTPUT = "wildwire-flora";

/** The three finishes machine flora is drawn in: bare metal, thin double-sided foil, and glow that ignores the light. */
export const FLORA_SURFACES = ["metal", "foil", "glow"] as const;
export type FloraSurface = (typeof FLORA_SURFACES)[number];

/** Triangles of one finish: positions in metres with the base at y = 0, sRGB vertex colours. */
export interface FloraPart {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface FloraMesh {
  flora: FloraForm;
  parts: Partial<Record<FloraSurface, FloraPart>>;
  triangles: number;
}

export function isFloraMesh(value: unknown): value is FloraMesh {
  return typeof value === "object" && value !== null && "flora" in value && "parts" in value;
}

const FORMS = [
  "cable-tree",
  "mast-palm",
  "canopy-pylon",
  "pylon-pine",
  "coil-shrub",
  "pod-shrub",
  "foil-fern",
  "wire-grass",
  "wire-bloom",
  "wire-sprout",
  "fuse-caps",
  "circuit-crop",
] as const;
export type FloraForm = (typeof FORMS)[number];

type V3 = [number, number, number];
type Rgb = readonly [number, number, number];

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const around = (angle: number, radius: number, y: number): V3 => [Math.cos(angle) * radius, y, Math.sin(angle) * radius];

function rgb(hex: string): Rgb {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

const shade = (color: Rgb, k: number): Rgb => [Math.min(1, color[0] * k), Math.min(1, color[1] * k), Math.min(1, color[2] * k)];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const RUST = rgb("#8a4a2a");
/** The pod colours a pod shrub carries: glow, rust, cobalt, amber, drain and jolt pods. */
const PODS = ["#6dffb8", "#ff7a3d", "#4f8cff", "#ffc23d", "#c35cff", "#fff36b"].map(rgb);

/** A frame across a direction: two unit vectors square to it and to each other. */
function across(direction: V3): [V3, V3] {
  const reference: V3 = Math.abs(direction[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = unit(cross(direction, reference));
  return [u, unit(cross(direction, u))];
}

/** A quadratic curve from `a` through the pull of `b` to `c`, as `steps + 1` points. */
function curve(a: V3, b: V3, c: V3, steps: number): V3[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const k = 1 - t;
    return [k * k * a[0] + 2 * k * t * b[0] + t * t * c[0], k * k * a[1] + 2 * k * t * b[1] + t * t * c[1], k * k * a[2] + 2 * k * t * b[2] + t * t * c[2]];
  });
}

class FloraBuilder {
  private readonly runs: Record<FloraSurface, { positions: number[]; colors: number[]; indices: number[] }> = {
    metal: { positions: [], colors: [], indices: [] },
    foil: { positions: [], colors: [], indices: [] },
    glow: { positions: [], colors: [], indices: [] },
  };

  vertex(surface: FloraSurface, p: V3, color: Rgb): number {
    const run = this.runs[surface];
    run.positions.push(p[0], p[1], p[2]);
    run.colors.push(color[0], color[1], color[2]);
    return run.positions.length / 3 - 1;
  }

  triangle(surface: FloraSurface, a: number, b: number, c: number): void {
    this.runs[surface].indices.push(a, b, c);
  }

  /** A tube along `path`, radius `radii[i]` at each point, its tip closed. */
  tube(surface: FloraSurface, path: readonly V3[], radii: readonly number[], sides: number, color: Rgb): void {
    const rings: number[][] = path.map((point, i) => {
      const next = path[Math.min(path.length - 1, i + 1)]!;
      const previous = path[Math.max(0, i - 1)]!;
      const [u, v] = across(unit([next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]]));
      const radius = radii[i] ?? radii[radii.length - 1] ?? 0.05;
      const light = 0.8 + 0.2 * (i / Math.max(1, path.length - 1));
      return Array.from({ length: sides }, (_, s) => {
        const angle = (s / sides) * Math.PI * 2;
        return this.vertex(surface, add(point, add(scale(u, Math.cos(angle) * radius), scale(v, Math.sin(angle) * radius))), shade(color, light));
      });
    });
    for (let i = 0; i < rings.length - 1; i += 1) {
      const ring = rings[i]!;
      const next = rings[i + 1]!;
      for (let s = 0; s < sides; s += 1) {
        const t = (s + 1) % sides;
        this.triangle(surface, ring[s]!, next[t]!, next[s]!);
        this.triangle(surface, ring[s]!, ring[t]!, next[t]!);
      }
    }
    const last = rings[rings.length - 1]!;
    const tip = this.vertex(surface, path[path.length - 1]!, color);
    for (let s = 0; s < sides; s += 1) this.triangle(surface, last[s]!, last[(s + 1) % sides]!, tip);
  }

  /** A flat four-cornered panel. */
  quad(surface: FloraSurface, corners: readonly [V3, V3, V3, V3], color: Rgb, edge: Rgb = color): void {
    const [a, b, c, d] = corners.map((corner, i) => this.vertex(surface, corner, i < 2 ? edge : color));
    this.triangle(surface, a!, b!, c!);
    this.triangle(surface, a!, c!, d!);
  }

  /** An ellipsoid: a pod, a cap, a bead. */
  blob(surface: FloraSurface, center: V3, radii: V3, color: Rgb, around = 6, rows = 4): void {
    const start = this.runs[surface].positions.length / 3;
    for (let j = 0; j <= rows; j += 1) {
      const v = (j / rows) * Math.PI;
      for (let i = 0; i <= around; i += 1) {
        const u = (i / around) * Math.PI * 2;
        const light = surface === "glow" ? 1 : 0.7 + 0.3 * ((Math.cos(v) + 1) / 2);
        this.vertex(surface, [center[0] + Math.sin(v) * Math.cos(u) * radii[0], center[1] + Math.cos(v) * radii[1], center[2] + Math.sin(v) * Math.sin(u) * radii[2]], shade(color, light));
      }
    }
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < around; i += 1) {
        const a = start + j * (around + 1) + i;
        const b = a + around + 1;
        this.triangle(surface, a, a + 1, b);
        this.triangle(surface, a + 1, b + 1, b);
      }
    }
  }

  /**
   * A frond: a folded foil strip arching out from `start` along `azimuth`, `length` long, rising by
   * `rise` and drooping by `droop` at its tip, widest a third of the way out.
   */
  frond(start: V3, azimuth: number, length: number, rise: number, droop: number, width: number, color: Rgb, steps: number): void {
    const out: V3 = [Math.cos(azimuth), 0, Math.sin(azimuth)];
    const side: V3 = [-Math.sin(azimuth), 0, Math.cos(azimuth)];
    const spine = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      return add(start, add(scale(out, length * t), [0, rise * Math.sin(Math.PI * t * 0.8) - droop * t * t, 0]));
    });
    for (let i = 0; i < steps; i += 1) {
      const halfAt = (k: number) => width * Math.sin(Math.PI * (0.12 + 0.88 * (k / steps)));
      const a = spine[i]!;
      const b = spine[i + 1]!;
      const fold: V3 = [0, width * 0.25, 0];
      const edge = shade(color, 0.75);
      for (const sign of [-1, 1]) {
        this.quad("foil", [add(a, fold), add(b, fold), add(b, scale(side, sign * halfAt(i + 1))), add(a, scale(side, sign * halfAt(i)))], edge, shade(color, 1.1));
      }
    }
  }

  build(flora: FloraForm): FloraMesh {
    const parts: Partial<Record<FloraSurface, FloraPart>> = {};
    let triangles = 0;
    for (const surface of FLORA_SURFACES) {
      const run = this.runs[surface];
      if (run.indices.length === 0) continue;
      parts[surface] = { positions: Float32Array.from(run.positions), colors: Float32Array.from(run.colors), indices: Uint32Array.from(run.indices) };
      triangles += run.indices.length / 3;
    }
    return { flora, parts, triangles };
  }
}

export const FLORA_SCHEMA = defineParamSchema({
  groups: [
    { id: "shape", label: "Shape" },
    { id: "colour", label: "Colour" },
  ],
  fields: [
    { type: "seed", key: "seed", label: "seed", default: "" },
    { type: "select", key: "form", label: "form", group: "shape", vary: false, options: FORMS.map((value) => ({ value })), default: "cable-tree" },
    { type: "range", key: "height", label: "height", group: "shape", min: 0.1, max: 60, step: 0.05, default: 13, unit: "m", vary: false },
    { type: "range", key: "spread", label: "spread", group: "shape", min: 0.1, max: 20, step: 0.05, default: 4.5, unit: "m", vary: false },
    { type: "range", key: "bole", label: "branching height", group: "shape", min: 0.2, max: 0.9, step: 0.01, default: 0.55 },
    { type: "range", key: "trunk", label: "trunk", group: "shape", min: 0, max: 8, step: 0.05, default: 0, unit: "m", vary: false },
    { type: "range", key: "foliage", label: "foil", group: "shape", min: 0, max: 1, step: 0.01, default: 1, vary: false },
    { type: "color", key: "metal", label: "metal", group: "colour", default: "#7a8086", explore: { hue: 10, saturation: 0.1, lightness: 0.06 } },
    { type: "color", key: "foil", label: "foil", group: "colour", default: "#4f8f62", explore: { hue: 14, saturation: 0.15, lightness: 0.07 } },
    { type: "color", key: "glow", label: "glow", group: "colour", default: "#6dffb8", explore: { hue: 18, saturation: 0.1, lightness: 0.04 } },
    { type: "range", key: "rust", label: "rust", group: "colour", min: 0, max: 1, step: 0.01, default: 0.15 },
  ],
  presets: [
    { id: "cable-tree", label: "Cable tree", values: { form: "cable-tree" } },
    { id: "dead-cable-tree", label: "Dead cable tree", values: { form: "cable-tree", height: 12, spread: 3.5, foliage: 0, rust: 0.65 } },
    { id: "mast-palm", label: "Mast palm", values: { form: "mast-palm", height: 9, spread: 3.2, foil: "#5c9a5a" } },
    { id: "canopy-pylon", label: "Canopy pylon", values: { form: "canopy-pylon", height: 15, spread: 5.5, foil: "#3f8a6e" } },
    { id: "pylon-pine", label: "Pylon pine", values: { form: "pylon-pine", height: 16, spread: 3.6, foil: "#2f6650", glow: "#ff5a4a" } },
    { id: "coil-shrub", label: "Coil shrub", values: { form: "coil-shrub", height: 1.2, spread: 1, metal: "#b8733e" } },
    { id: "pod-shrub", label: "Pod shrub", values: { form: "pod-shrub", height: 1.2, spread: 1, foil: "#4a8456" } },
    { id: "foil-fern", label: "Foil fern", values: { form: "foil-fern", height: 0.6, spread: 0.9, foil: "#5aa06a" } },
    { id: "wire-grass", label: "Wire grass", values: { form: "wire-grass", height: 0.8, spread: 0.4, foil: "#6d9a4e", metal: "#a07a46" } },
    { id: "wire-bloom", label: "Wire blooms", values: { form: "wire-bloom", height: 0.5, spread: 0.3, foil: "#6d9a4e", glow: "#ff7ad9" } },
    { id: "wire-sprout", label: "Wire sprout", values: { form: "wire-sprout", height: 1.1, spread: 0.7 } },
    { id: "fuse-caps", label: "Fuse caps", values: { form: "fuse-caps", height: 0.35, spread: 0.25, metal: "#c9c2b0", glow: "#ffb347" } },
    { id: "circuit-crop", label: "Circuit crop", values: { form: "circuit-crop", height: 0.9, spread: 0.8, foil: "#4f9a5e" } },
  ],
});

interface Look {
  random: SeededRng;
  detail: number;
  height: number;
  spread: number;
  bole: number;
  trunk: number;
  foliage: number;
  metal: Rgb;
  foil: Rgb;
  glow: Rgb;
}

/** A random value in `[a, b)`. */
const between = (look: Look, a: number, b: number): number => lerp(a, b, look.random());
const sidesOf = (look: Look, most: number): number => (look.detail >= 0.75 ? most : Math.max(3, most - 2));

/** Cables twisted round a core up to `top`, splayed at the foot like roots. */
function cableTrunk(b: FloraBuilder, look: Look, top: number, radius: number): void {
  const steps = look.detail >= 0.75 ? 8 : 5;
  const cables = look.detail >= 0.75 ? 4 : 3;
  const sides = sidesOf(look, 6);
  const twist = between(look, 0.8, 1.4) * Math.PI;
  for (let k = 0; k < cables; k += 1) {
    const start = (k / cables) * Math.PI * 2 + between(look, -0.2, 0.2);
    const path: V3[] = [around(start, radius * 2.6, -0.15)];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      path.push(around(start + t * twist, radius * (0.55 + 0.9 * (1 - t) ** 3), t * top));
    }
    b.tube("metal", path, path.map((_, i) => radius * 0.42 * (1 - 0.3 * (i / path.length))), sides, shade(look.metal, between(look, 0.85, 1.05)));
  }
  b.tube("metal", [[0, 0, 0], [0, top * 1.02, 0]], [radius * 0.5, radius * 0.38], sides, shade(look.metal, 0.7));
}

/** A cluster of foil panels round `center`, facing mostly up and out. */
function panels(b: FloraBuilder, look: Look, center: V3, reach: number, size: number, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const at = add(center, [between(look, -reach, reach), between(look, -reach * 0.5, reach * 0.5), between(look, -reach, reach)]);
    const yaw = between(look, 0, Math.PI * 2);
    const tilt = between(look, -0.7, 0.7);
    const u: V3 = [Math.cos(yaw), 0, Math.sin(yaw)];
    const v: V3 = [-Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), Math.cos(yaw) * Math.cos(tilt)];
    const w = size * between(look, 0.8, 1.25);
    const h = w * 0.6;
    const color = shade(look.foil, between(look, 0.75, 1.2));
    b.quad("foil", [add(at, add(scale(u, -w), scale(v, -h))), add(at, add(scale(u, w), scale(v, -h))), add(at, add(scale(u, w), scale(v, h))), add(at, add(scale(u, -w), scale(v, h)))], color, shade(color, 0.8));
  }
}

function cableTree(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const radius = height * 0.035;
  const bole = height * look.bole;
  cableTrunk(b, look, bole, radius);
  const branches = 5 + Math.floor(look.random() * 3);
  const steps = look.detail >= 0.75 ? 5 : 3;
  for (let i = 0; i < branches; i += 1) {
    const azimuth = (i / branches) * Math.PI * 2 + between(look, -0.3, 0.3);
    const start: V3 = [0, bole * between(look, 0.85, 1), 0];
    const reach = spread * between(look, 0.55, 1);
    const end = around(azimuth, reach, height * between(look, 0.72, 0.95));
    const path = curve(start, around(azimuth, reach * 0.4, lerp(start[1], end[1], 0.8)), end, steps);
    b.tube("metal", path, path.map((_, k) => radius * lerp(0.4, 0.1, k / steps)), sidesOf(look, 5), shade(look.metal, 0.9));
    if (look.foliage <= 0) continue;
    for (const t of look.detail >= 0.75 ? [0.55, 0.8, 1] : [0.65, 1]) {
      const at = path[Math.round(t * steps)]!;
      panels(b, look, add(at, [0, spread * 0.06, 0]), spread * 0.26, spread * 0.17, Math.max(1, Math.round(look.foliage * (look.detail >= 0.75 ? 7 : 5))));
    }
    if (look.random() < 0.6) b.blob("glow", end, [radius * 0.35, radius * 0.35, radius * 0.35], look.glow, 5, 3);
  }
}

function mastPalm(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const radius = height * 0.03;
  const lean = between(look, 0, Math.PI * 2);
  const steps = look.detail >= 0.75 ? 6 : 4;
  const top = around(lean, height * 0.12, height);
  const mast = curve([0, 0, 0], around(lean, height * 0.01, height * 0.5), top, steps);
  const sides = sidesOf(look, 6);
  b.tube("metal", mast, mast.map((_, i) => radius * lerp(1.1, 0.7, i / steps)), sides, look.metal);
  const rings = Math.min(12, Math.floor(height / 0.9));
  for (let i = 1; i < rings; i += 1) {
    const t = i / rings;
    const k = 1 - t;
    const at: V3 = add(scale(around(lean, height * 0.01, height * 0.5), 2 * k * t), scale(top, t * t));
    b.tube("metal", [add(at, [0, -0.05, 0]), add(at, [0, 0.05, 0])], [radius * lerp(1.4, 0.95, t)], sides, shade(look.metal, 0.65));
  }
  const fronds = look.detail >= 0.75 ? 9 : 6;
  for (let i = 0; i < fronds; i += 1) {
    b.frond(top, (i / fronds) * Math.PI * 2 + between(look, -0.2, 0.2), spread * between(look, 0.8, 1.1), spread * 0.3, spread * 0.75, spread * 0.11, shade(look.foil, between(look, 0.85, 1.15)), look.detail >= 0.75 ? 5 : 3);
  }
  const pods = 3 + Math.floor(look.random() * 3);
  for (let i = 0; i < pods; i += 1) b.blob("glow", add(top, around((i / pods) * Math.PI * 2, radius * 1.4, -radius * 1.5)), [radius * 0.8, radius, radius * 0.8], look.glow, 5, 3);
  b.tube("metal", [top, add(top, [0, height * 0.07, 0])], [radius * 0.25, radius * 0.1], 3, look.metal);
  b.blob("glow", add(top, [0, height * 0.075, 0]), [radius * 0.3, radius * 0.3, radius * 0.3], look.glow, 4, 3);
}

function canopyPylon(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const radius = height * 0.022;
  const neck: V3 = [0, height * 0.72, 0];
  const sides = sidesOf(look, 5);
  const legs = 3;
  const feet = Array.from({ length: legs }, (_, i) => around((i / legs) * Math.PI * 2 + between(look, -0.15, 0.15), height * 0.12, -0.1));
  for (const foot of feet) b.tube("metal", [foot, neck], [radius, radius * 0.7], sides, look.metal);
  for (const level of [0.3, 0.55]) {
    const ring = feet.map((foot) => add(scale(foot, 1 - level), scale(neck, level)));
    ring.forEach((point, i) => b.tube("metal", [point, ring[(i + 1) % legs]!], [radius * 0.35], 3, shade(look.metal, 0.8)));
  }
  b.tube("metal", [neck, [0, height * 0.97, 0]], [radius * 0.8, radius * 0.5], sides, look.metal);
  const tiers: [number, number][] = [[height * 0.82, spread], [height * 0.95, spread * 0.6]];
  const count = look.detail >= 0.75 ? 10 : 7;
  tiers.forEach(([y, reach], tier) => {
    const offset = tier * (Math.PI / count) + between(look, 0, 0.3);
    for (let i = 0; i < count; i += 1) {
      const a = offset + (i / count) * Math.PI * 2;
      const gap = (Math.PI / count) * 0.85;
      const color = shade(look.foil, i % 2 === 0 ? 1.05 : 0.85);
      const droop = reach * 0.2;
      b.quad("foil", [around(a - gap * 0.4, reach * 0.12, y + 0.1), around(a + gap * 0.4, reach * 0.12, y + 0.1), around(a + gap, reach, y - droop), around(a - gap, reach, y - droop)], color, shade(color, 1.15));
      if (tier === 0 && i % 2 === 0) {
        const end = around(a, reach * 0.75, y - droop * 0.8);
        b.tube("metal", [neck, end], [radius * 0.3, radius * 0.18], 3, shade(look.metal, 0.75));
        b.blob("glow", add(end, [0, -radius * 1.2, 0]), [radius * 0.5, radius * 0.7, radius * 0.5], look.glow, 4, 3);
      }
    }
  });
}

function pylonPine(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const radius = height * 0.022;
  b.tube("metal", [[0, -0.1, 0], [0, height * 0.5, 0], [0, height, 0]], [radius, radius * 0.6, radius * 0.15], sidesOf(look, 6), look.metal);
  const tiers = Math.max(4, Math.min(10, Math.round(height / 2.6)));
  const fins = look.detail >= 0.75 ? 9 : 6;
  for (let i = 0; i < tiers; i += 1) {
    const t = i / (tiers - 1);
    const y = height * (0.28 + 0.66 * t);
    const reach = spread * (1 - 0.78 * t) * between(look, 0.9, 1.1);
    const lift = height * 0.08;
    const turn = between(look, 0, Math.PI);
    const color = shade(look.foil, lerp(0.8, 1.1, t));
    for (let f = 0; f < fins; f += 1) {
      const a = turn + (f / fins) * Math.PI * 2;
      const half = (Math.PI / fins) * 0.75;
      b.quad("foil", [around(a - 0.15, radius * 1.2, y + lift), around(a + 0.15, radius * 1.2, y + lift), around(a + half, reach, y - reach * 0.32), around(a - half, reach, y - reach * 0.32)], color, shade(color, 0.75));
    }
  }
  b.blob("glow", [0, height + radius * 0.4, 0], [radius * 0.6, radius * 0.6, radius * 0.6], look.glow, 5, 3);
}

function coilShrub(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  b.blob("metal", [0, 0.02, 0], [spread * 0.18, spread * 0.1, spread * 0.18], shade(look.metal, 0.6), 6, 3);
  const coils = 5 + Math.floor(look.random() * 4);
  const steps = look.detail >= 0.75 ? 6 : 4;
  for (let i = 0; i < coils; i += 1) {
    const azimuth = (i / coils) * Math.PI * 2 + between(look, -0.3, 0.3);
    const tilt = between(look, 0.3, 0.9);
    const direction = unit([Math.cos(azimuth) * tilt, 1, Math.sin(azimuth) * tilt]);
    const [u, v] = across(direction);
    const length = height * between(look, 0.6, 1);
    const turns = between(look, 2.5, 4);
    const coil = spread * 0.11;
    const base = around(azimuth, spread * 0.08, 0);
    const path = Array.from({ length: Math.round(turns * steps) + 1 }, (_, k) => {
      const t = k / (turns * steps);
      const angle = t * turns * Math.PI * 2;
      return add(add(base, scale(direction, length * t)), add(scale(u, Math.cos(angle) * coil * (0.5 + 0.5 * t)), scale(v, Math.sin(angle) * coil * (0.5 + 0.5 * t))));
    });
    b.tube("metal", path, [spread * 0.022], 3, shade(look.metal, between(look, 0.85, 1.1)));
    if (look.random() < 0.5) b.blob("glow", path[path.length - 1]!, [spread * 0.05, spread * 0.05, spread * 0.05], look.glow, 4, 3);
  }
  if (look.foliage > 0) panels(b, look, [0, height * 0.3, 0], spread * 0.4, spread * 0.16, Math.round(4 * look.foliage));
}

function podShrub(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const stalks = look.detail >= 0.75 ? 12 : 8;
  for (let i = 0; i < stalks; i += 1) {
    const azimuth = between(look, 0, Math.PI * 2);
    const up = between(look, 0.25, 1);
    const end = around(azimuth, spread * Math.cos(up * 1.2) * between(look, 0.6, 1), height * Math.sin(up * 1.3) * between(look, 0.7, 1));
    b.tube("metal", [[0, 0, 0], add(scale(end, 0.5), [0, height * 0.15, 0]), end], [spread * 0.03, spread * 0.015], 3, shade(look.metal, 0.75));
    const pod = PODS[Math.floor(look.random() * PODS.length)] ?? look.glow;
    b.blob("glow", end, [spread * 0.08, spread * 0.1, spread * 0.08], pod, 5, 3);
  }
  panels(b, look, [0, height * 0.45, 0], spread * 0.55, spread * 0.2, look.detail >= 0.75 ? 10 : 6);
}

function foilFern(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  let crown: V3 = [0, height * 0.15, 0];
  if (look.trunk > 0) {
    cableTrunk(b, look, look.trunk, look.trunk * 0.05);
    crown = [0, look.trunk, 0];
  }
  b.blob("metal", crown, [spread * 0.07, spread * 0.06, spread * 0.07], shade(look.metal, 0.7), 5, 3);
  const fronds = look.detail >= 0.75 ? 10 : 7;
  for (let i = 0; i < fronds; i += 1) {
    b.frond(crown, (i / fronds) * Math.PI * 2 + between(look, -0.25, 0.25), spread * between(look, 0.75, 1.05), height * between(look, 0.7, 1), height * 0.9 + crown[1] * 0.2, spread * 0.09, shade(look.foil, between(look, 0.8, 1.15)), look.detail >= 0.75 ? 4 : 3);
  }
}

/** Wire blades: one thin triangle each, metal at the root shading to foil at the tip, a few tipped with glow. */
function blades(b: FloraBuilder, look: Look, count: number, height: number, spread: number): void {
  for (let i = 0; i < count; i += 1) {
    const at = around(between(look, 0, Math.PI * 2), spread * Math.sqrt(look.random()) * 0.6, 0);
    const lean = between(look, 0, Math.PI * 2);
    const tall = height * between(look, 0.55, 1.1);
    const tip = add(at, around(lean, tall * between(look, 0.1, 0.4), tall));
    const side: V3 = [-Math.sin(lean) * height * 0.03, 0, Math.cos(lean) * height * 0.03];
    const root = shade(look.metal, 0.6);
    const a = b.vertex("foil", add(at, side), root);
    const c = b.vertex("foil", add(at, scale(side, -1)), root);
    const t = b.vertex("foil", tip, shade(look.foil, between(look, 0.9, 1.3)));
    b.triangle("foil", a, t, c);
    if (look.random() < 0.15) {
      const g0 = b.vertex("glow", tip, look.glow);
      const g1 = b.vertex("glow", add(tip, [side[0] * 1.5, -tall * 0.12, side[2] * 1.5]), look.glow);
      const g2 = b.vertex("glow", add(tip, [-side[0] * 1.5, -tall * 0.12, -side[2] * 1.5]), look.glow);
      b.triangle("glow", g0, g1, g2);
    }
  }
}

function wireBloom(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  blades(b, look, look.detail >= 0.75 ? 6 : 4, height * 0.7, spread);
  const stems = 3 + Math.floor(look.random() * 3);
  for (let i = 0; i < stems; i += 1) {
    const at = around(between(look, 0, Math.PI * 2), spread * 0.4 * look.random(), 0);
    const top = add(at, around(between(look, 0, Math.PI * 2), spread * 0.15, height * between(look, 0.7, 1)));
    b.tube("metal", [at, top], [0.008], 3, look.metal);
    b.blob("glow", top, [0.045, 0.04, 0.045], shade(look.glow, between(look, 0.85, 1.1)), 5, 3);
  }
}

function wireSprout(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const leaves = look.detail >= 0.75 ? 6 : 4;
  for (let i = 0; i < leaves; i += 1) {
    b.frond([0, 0.02, 0], (i / leaves) * Math.PI * 2 + between(look, -0.3, 0.3), spread * between(look, 0.7, 1), height * 0.55, height * 0.35, spread * 0.16, shade(look.foil, between(look, 0.85, 1.15)), 3);
  }
  const path = Array.from({ length: 13 }, (_, i): V3 => {
    const t = i / 12;
    return [Math.cos(t * Math.PI * 5) * 0.04, height * t, Math.sin(t * Math.PI * 5) * 0.04];
  });
  b.tube("metal", path, [0.012], 3, look.metal);
  b.blob("glow", path[path.length - 1]!, [0.05, 0.05, 0.05], look.glow, 4, 3);
}

function fuseCaps(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  const fuses = 3 + Math.floor(look.random() * 3);
  for (let i = 0; i < fuses; i += 1) {
    const at = around(between(look, 0, Math.PI * 2), spread * Math.sqrt(look.random()), 0);
    const tall = height * between(look, 0.45, 1);
    const radius = spread * between(look, 0.12, 0.2);
    b.tube("metal", [add(at, [0, -0.02, 0]), add(at, [0, tall, 0])], [radius * 0.55], 6, look.metal);
    b.tube("glow", [add(at, [0, tall * 0.55, 0]), add(at, [0, tall * 0.68, 0])], [radius * 0.6], 6, look.glow);
    b.blob("metal", add(at, [0, tall, 0]), [radius * 1.3, radius * 0.6, radius * 1.3], shade(look.metal, 0.85), 6, 3);
  }
}

/** The circuit bed's crop: a grid of stalks, each with two foil leaves and a glowing pod. */
function circuitCrop(b: FloraBuilder, look: Look): void {
  const { height, spread } = look;
  for (let x = -1; x <= 1; x += 1) {
    for (let z = -1; z <= 1; z += 1) {
      const at: V3 = [x * spread * 0.6 + between(look, -0.06, 0.06), 0, z * spread * 0.6 + between(look, -0.06, 0.06)];
      const top = add(at, [between(look, -0.05, 0.05), height * between(look, 0.75, 1), between(look, -0.05, 0.05)]);
      b.tube("metal", [at, top], [0.02, 0.012], 4, look.metal);
      for (const side of [0, Math.PI]) b.frond(add(at, [0, height * 0.35, 0]), side + between(look, -0.5, 0.5), spread * 0.35, height * 0.2, height * 0.1, spread * 0.08, look.foil, 3);
      b.blob("glow", top, [0.07, 0.09, 0.07], look.glow, 5, 3);
    }
  }
}

const BUILD: Record<FloraForm, (builder: FloraBuilder, look: Look) => void> = {
  "cable-tree": cableTree,
  "mast-palm": mastPalm,
  "canopy-pylon": canopyPylon,
  "pylon-pine": pylonPine,
  "coil-shrub": coilShrub,
  "pod-shrub": podShrub,
  "foil-fern": foilFern,
  "wire-grass": (b, look) => blades(b, look, look.detail >= 0.75 ? 14 : 9, look.height, look.spread),
  "wire-bloom": wireBloom,
  "wire-sprout": wireSprout,
  "fuse-caps": fuseCaps,
  "circuit-crop": circuitCrop,
};

const isForm = (value: string): value is FloraForm => (FORMS as readonly string[]).includes(value);

/** Machine flora: one form of the island's grown machinery, seeded. */
export const FLORA_GENERATOR = defineGenerator({
  id: "wildwire.flora",
  label: "Machine flora",
  output: FLORA_OUTPUT,
  schema: FLORA_SCHEMA,
  lods: [1, 0.5],
  generate(params, context): FloraMesh {
    const form = isForm(params.form) ? params.form : "cable-tree";
    const builder = new FloraBuilder();
    const size = context.random("size");
    BUILD[form](builder, {
      random: context.random("shape"),
      detail: context.detail,
      height: params.height * lerp(0.85, 1.15, size()),
      spread: params.spread * lerp(0.85, 1.15, size()),
      bole: params.bole,
      trunk: params.trunk,
      foliage: params.foliage,
      metal: mix(rgb(params.metal), RUST, params.rust),
      foil: rgb(params.foil),
      glow: rgb(params.glow),
    });
    return builder.build(form);
  },
});

registerGenerator(FLORA_GENERATOR);
