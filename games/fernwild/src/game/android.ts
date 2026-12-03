import { materialCapabilitiesForSurface, type MaterialAsset, type MaterialAssignment, type MaterialSurfaceParameters } from "@jgengine/core/material/materialAsset";
import type { ModelAttachment, ModelConfig } from "@jgengine/core/game/playableGame";

import { encodeGlb, glbDataUrl, type GlbMaterial, type GlbPrimitive } from "../engine-local/creatureBody/glbWrite";
import type { BodyId } from "./character";

/**
 * The technician as an android: each chassis keeps its humanoid rig (so every clip, foot IK, held tool and
 * worn layer still fits) but its skin and cloth are re-surfaced as alloy plating, dark joints and glowing
 * seams, and bolted parts ride its bones: a visor, a chest core, a neck seal and lit rings at the shoulders,
 * elbows, wrists and knees.
 */

type V3 = [number, number, number];

/** The rig's bones are 100 units to the metre, so a part built in metres rides its bone at this scale. */
const BONE_SCALE = 0.01;

const PART_MATERIALS: GlbMaterial[] = [
  { name: "plate", color: "#8e969d", metalness: 0.8, roughness: 0.32 },
  { name: "joint", color: "#2a2e33", metalness: 0.7, roughness: 0.45 },
  { name: "glow", color: "#0e1416", emissive: "#47f0d2", emissiveStrength: 3 },
];
const MAT = { plate: 0, joint: 1, glow: 2 } as const;

function torus(major: number, minor: number, material: number, center: V3 = [0, 0, 0], around = 14, tube = 6): GlbPrimitive {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= around; i += 1) {
    const u = (i / around) * Math.PI * 2;
    for (let j = 0; j <= tube; j += 1) {
      const v = (j / tube) * Math.PI * 2;
      const n: V3 = [Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u)];
      positions.push(center[0] + Math.cos(u) * major + n[0] * minor, center[1] + n[1] * minor, center[2] + Math.sin(u) * major + n[2] * minor);
      normals.push(...n);
    }
  }
  for (let i = 0; i < around; i += 1) {
    for (let j = 0; j < tube; j += 1) {
      const a = i * (tube + 1) + j;
      const b = a + tube + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return { positions, normals, indices, material };
}

/** A strip of a cylinder round the Y axis, `arc` radians wide centred on +Z, `height` tall: a visor or a plate. */
function band(radius: number, height: number, arc: number, material: number, center: V3, steps = 10): GlbPrimitive {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = Math.PI / 2 - arc / 2 + (i / steps) * arc;
    for (const y of [-height / 2, height / 2]) {
      positions.push(center[0] + Math.cos(a) * radius, center[1] + y, center[2] + Math.sin(a) * radius);
      normals.push(Math.cos(a), 0, Math.sin(a));
    }
  }
  for (let i = 0; i < steps; i += 1) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  return { positions, normals, indices, material };
}

/** A flat disc facing +Z. */
function disc(radius: number, material: number, center: V3, sides = 12): GlbPrimitive {
  const positions = [...center];
  const normals = [0, 0, 1];
  const indices: number[] = [];
  for (let i = 0; i <= sides; i += 1) {
    const a = (i / sides) * Math.PI * 2;
    positions.push(center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius, center[2]);
    normals.push(0, 0, 1);
    if (i > 0) indices.push(0, i, i + 1);
  }
  return { positions, normals, indices, material };
}

/** One bolted part: its primitives in metres, built into an embedded GLB the first time it is drawn. */
function part(name: string, primitives: () => GlbPrimitive[]): ModelConfig {
  let url: string | null = null;
  return {
    get url(): string {
      url ??= glbDataUrl(encodeGlb({ nodes: [{ name, parent: -1, translation: [0, 0, 0], primitives: primitives() }], materials: PART_MATERIALS, clips: [] }));
      return url;
    },
    anchor: "origin",
    shadows: "none",
  };
}

/** A lit joint ring round the bone: a dark collar with a glowing seam. */
const ring = (radius: number) => part("joint", () => [torus(radius, radius * 0.28, MAT.joint), torus(radius * 1.04, radius * 0.1, MAT.glow, [0, radius * 0.2, 0])]);

const VISOR = part("visor", () => [band(0.1, 0.045, 2.2, MAT.glow, [0, 0.105, 0.005]), band(0.108, 0.018, 2.4, MAT.joint, [0, 0.14, 0.005]), torus(0.025, 0.008, MAT.plate, [0.105, 0.09, 0])]);
const CORE = part("core", () => [disc(0.045, MAT.glow, [0, 0.03, 0.135]), torus(0.05, 0.01, MAT.plate, [0, 0.03, 0.135])]);

const mount = (slot: string, model: ModelConfig): ModelAttachment => ({ slot, model, scale: BONE_SCALE });
const sides = (bone: string, model: ModelConfig): ModelAttachment[] => [mount(`${bone}.L`, model), mount(`${bone}.R`, model)];

const JOINTS: ModelAttachment[] = [
  mount("Neck", ring(0.055)),
  ...sides("UpperArm", ring(0.06)),
  ...sides("LowerArm", ring(0.05)),
  ...sides("Wrist", ring(0.04)),
  ...sides("LowerLeg", ring(0.07)),
  mount("Chest", CORE),
];

/** A chassis' finishes: the pack's material slot → the android surface drawn there. */
interface Chassis {
  surfaces: Record<string, MaterialSurfaceParameters>;
  /** Pack parts that are not the android (a sidearm, a sword). */
  hidden?: readonly string[];
  /** Whether it needs the bolted visor (the packs' own helmets carry one). */
  visor: boolean;
}

const alloy = (color: string, metalness = 0.75, roughness = 0.35): MaterialSurfaceParameters => ({ color, metalness, roughness });
const lit = (emissive: string, emissiveIntensity = 2.5): MaterialSurfaceParameters => ({ color: "#101416", metalness: 0.2, roughness: 0.3, emissive, emissiveIntensity });

/** Four original finishes over the packs' figures: white service plating, gunmetal, cobalt and field olive. */
export const CHASSIS: Record<BodyId, Chassis> = {
  "man-1": {
    surfaces: { SciFi_Light: alloy("#d8dcdf", 0.55, 0.3), SciFi_Light_Accent: lit("#47f0d2"), SciFi_Main: alloy("#3b434b"), SciFi_MainDark: alloy("#1f2429", 0.6, 0.5), Grey: lit("#47f0d2", 1.6) },
    visor: false,
  },
  "man-2": {
    surfaces: { Swat: alloy("#5d6872"), Swat_Black: alloy("#1d2126", 0.6, 0.5), Skin: alloy("#aab1b7", 0.85, 0.28), Visor: lit("#ffb347") },
    visor: false,
  },
  "woman-1": {
    surfaces: { Black: alloy("#23272c", 0.6, 0.5), LightBlue: lit("#4fd8ff"), Skin: alloy("#c6cbd0", 0.8, 0.3), Metal: alloy("#8d959c"), Blue: alloy("#2b5c8a", 0.7, 0.35), Hair_Black: alloy("#30353b", 0.85, 0.3), Brown: lit("#4fd8ff") },
    hidden: ["Pistol"],
    visor: true,
  },
  "woman-2": {
    surfaces: { Black: alloy("#25292e", 0.6, 0.5), Swat: alloy("#5d6b58", 0.6, 0.4), Skin: alloy("#b8bdc1", 0.8, 0.3), Grey: alloy("#6a7076"), Hair_Brown: alloy("#8a5a3a", 0.85, 0.3), Brown: lit("#ff6a3d") },
    visor: true,
  },
};

/** The android over one chassis' figure: re-surfaced slots, hidden extras and the bolted parts. */
export function androidLook(body: BodyId): Pick<ModelConfig, "materialAssets" | "materialAssignments" | "hiddenNodes" | "attachments"> {
  const chassis = CHASSIS[body];
  const slots = Object.entries(chassis.surfaces);
  const assets: MaterialAsset[] = slots.map(([slot, surface]) => ({ schemaVersion: 1, id: `${body}.${slot}`, name: slot, family: "metal", capabilities: materialCapabilitiesForSurface(surface), surface }));
  const assignments: MaterialAssignment[] = slots.map(([slot]) => ({ materialId: `${body}.${slot}`, selector: { slot } }));
  return {
    materialAssets: assets,
    materialAssignments: assignments,
    hiddenNodes: chassis.hidden ?? [],
    attachments: chassis.visor ? [...JOINTS, mount("Head", VISOR)] : JOINTS,
  };
}
