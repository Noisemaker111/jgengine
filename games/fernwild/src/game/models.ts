import { librarySurfaceScan } from "@jgengine/assets/catalogs/materialLibrary";
import { libraryModel } from "@jgengine/assets/catalogs/modelLibrary";
import { humanoidAnimation } from "@jgengine/core/anim/humanoidActions";
import type { WornLayer } from "@jgengine/core/anim/wearable/wornRegion";
import type { ModelAttachment, ModelConfig } from "@jgengine/core/game/playableGame";
import type { ScatterGeneratorItem } from "@jgengine/core/scatter/scatterGenerator";
import type { ScatterSolidSpec } from "@jgengine/core/scatter/scatterSolids";
import { resolveModelPlan } from "@jgengine/core/model/resolveModel";

import { androidLook } from "./android";
import { bodyPacks } from "./assets";
import { BODIES, type BodyId } from "./character";
import { ROBOT_BODIES } from "./data/robotBodies";
import { bodyModel as robotModel } from "../engine-local/creatureBody/bodyPlan";
import { FLORA_GENERATOR } from "./flora";
import { HARVESTABLES } from "./data/harvestables";
import { itemDef } from "./data/items";

const NATURE = "/models/imported/quaternius-stylized-nature";
const nature = (file: string, targetHeight: number): ModelConfig => ({ url: `${NATURE}/${file}.glb`, targetHeight });
/** A rock tinted to read as the ore it holds. */
const ore = (file: string, targetHeight: number, material: NonNullable<ModelConfig["material"]>): ModelConfig => ({ ...nature(file, targetHeight), material });

/** A technician stands 1.8 m, slim beside every bot over mowbot size. */
const TECHNICIAN_HEIGHT = 1.8;

/** The packs' own idle, walk and run, plus the engine's authored jump, swim, punch, swing and gather. */
const TECHNICIAN_ANIMATION = humanoidAnimation({ idle: "CharacterArmature|Idle", walk: "CharacterArmature|Walk", run: "CharacterArmature|Run" });

const BODY_MODELS: Record<string, ModelConfig> = resolveModelPlan(
  bodyPacks,
  Object.fromEntries(BODIES.map((body) => [body.id, { model: body.model, style: { targetHeight: TECHNICIAN_HEIGHT, animation: TECHNICIAN_ANIMATION } }])),
);

/** A chassis drawn as an android: the pack figure's rig and clips under the machine finish and parts. */
function technicianModel(id: BodyId): ModelConfig {
  const model = BODY_MODELS[id];
  if (model === undefined) throw new Error(`fernwild: technician body "${id}" is missing from the Quaternius modular packs`);
  return { ...model, ...androidLook(id) };
}

/** A tool in the right fist: the haft runs down out of the grip, its head swings over and down. */
const GRIP: [number, number, number] = [2.62, 0, 0];

/** Each tool item the technician shows in hand, and how the fist holds it; anything else leaves the fist empty. */
const TOOLS: Record<string, { model: string; rotation: [number, number, number] }> = {
  stone_pick: { model: "survival/stone-pick", rotation: GRIP },
  stone_hatchet: { model: "survival/stone-hatchet", rotation: GRIP },
  grounding_club: { model: "survival/wooden-club", rotation: GRIP },
  spear: { model: "survival/spear", rotation: [1.75, 0, 0] },
  torch: { model: "survival/torch", rotation: [0.35, 0, 0] },
};

const inHand = (tool: { model: string; rotation: [number, number, number] }): ModelAttachment => ({
  slot: "hand.r",
  model: libraryModel(tool.model),
  position: [0, -0.09, 0.02],
  rotation: tool.rotation,
});

const HELD: Record<string, ModelAttachment> = Object.fromEntries(Object.entries(TOOLS).map(([item, tool]) => [item, inHand(tool)]));

/** Rough plant-fibre weave: ambientCG's CC0 canvas scan ("ambientcg-fabric007") for the grain, each piece keeping its own dye. */
const FIBRE = librarySurfaceScan("fabric/canvas", { tint: 0, repeat: 0.35 });

/** The cloth set in undyed tans and browns, each drawn over the body area its slot covers. */
const CLOTH_DYES: Record<string, string> = {
  thermal_hood: "#8a6a43",
  thermal_vest: "#a3845a",
  thermal_leggings: "#6c5034",
  thermal_gloves: "#5c432c",
  thermal_boots: "#4b3622",
  // The late gear: grey-blue snow mask, black oilskin, and the hive set in the Hivemind's dark violet.
  snow_mask: "#8fa3b3",
  oilskin_coat: "#1f1d1b",
  hive_greaves: "#3b2a4a",
  hive_gauntlets: "#3b2a4a",
  hive_treads: "#3b2a4a",
};

const WORN: Record<string, WornLayer> = Object.fromEntries(
  Object.entries(CLOTH_DYES).flatMap(([item, color]) => {
    const slot = itemDef(item)?.wear?.slot;
    return slot === undefined ? [] : [[item, { region: slot, material: { color, roughness: 0.97, scan: FIBRE } }]];
  }),
);

/** The model-library names the technician's tools draw, for the credits. */
export const TOOL_MODELS: readonly string[] = [...new Set(Object.values(TOOLS).map((tool) => tool.model))];

/**
 * The technician and every machine: each species is a robot body built in code (data/robotBodies.ts), an
 * animated GLB generated the first time it is drawn, at the species' standing height.
 */
export const entityModels: Record<string, ModelConfig> = {
  player: { ...technicianModel(BODIES[0].id), held: HELD, worn: WORN, looks: Object.fromEntries(BODIES.map((body) => [body.id, technicianModel(body.id)])) },
  ...Object.fromEntries(Object.entries(ROBOT_BODIES).map(([species, robot]) => [species, robotModel(robot.plan, robot.height)])),
};

export const objectModels: Record<string, ModelConfig> = {};

/** A palette item grown by an engine nature generator: a few seeded variants of one species. */
const grown = (generator: string, preset: string, params: Record<string, unknown> = {}, variants = 6): ScatterGeneratorItem => ({ generator, preset, params, variants });

/** A palette item drawn as machine flora (flora.ts): a few seeded variants of one form, instanced, impostors far away. */
const machine = (form: string, params: Record<string, unknown> = {}, variants = 6): ScatterGeneratorItem => ({ generator: FLORA_GENERATOR.id, preset: form, params, variants });

/** Lone cable trees on the plains branch low and wide; forest ones branch high, clear of the undergrowth. */
const MEADOW = { bole: 0.38 };

/**
 * Scatter palette item (the island's forests, rocks and coil shrubs in editor.scene.json) → what it draws.
 * The palette ids are the map's and stay as they are; every one that grows draws as machine flora: cable
 * trees, mast palms, canopy pylons, pylon pines, coil and pod shrubs, foil ferns, wire grass, wire blooms,
 * wire sprouts and fuse caps. Rocks, pebbles and drift scrap grow from the engine's nature generators, so
 * no two neighbours match; ore rocks stay catalog models.
 */
export const scatterModels: Record<string, ModelConfig | ScatterGeneratorItem> = {
  palm: machine("mast-palm"),
  tree: machine("cable-tree", { height: 13, spread: 4.5 }),
  tree2: machine("cable-tree", { height: 15, spread: 5, foil: "#5a9a74" }),
  tree3: machine("cable-tree", { height: 14, spread: 4.8, foil: "#6fa86a" }),
  pine: machine("pylon-pine"),
  pine2: machine("pylon-pine", { height: 12, spread: 3, foil: "#3a7058" }),
  redwood: machine("pylon-pine", { height: 38, spread: 7 }, 4),
  meadowtree: machine("cable-tree", { ...MEADOW, height: 11, spread: 5 }),
  meadowtree2: machine("cable-tree", { ...MEADOW, height: 13, spread: 5.5, foil: "#5a9a74" }),
  meadowtree3: machine("cable-tree", { ...MEADOW, height: 12, spread: 5.2, foil: "#6fa86a" }),
  deadtree: machine("dead-cable-tree", {}, 4),
  rock: grown("nature.rock", "rock", { size: 2.2, erosion: 0.2, smooth: true, crag: 0.9 }),
  boulder: grown("nature.rock", "boulder", { size: 4.6, erosion: 0.2, smooth: true, crag: 0.8 }),
  boulder2: grown("nature.rock", "slab", { size: 4.2, flatness: 0.55, moss: 0.4, smooth: true, crag: 0.8 }),
  bush: machine("coil-shrub"),
  berrybush: machine("pod-shrub"),
  fern: machine("foil-fern"),
  pebble: grown("nature.rock", "pebbles", { size: 0.42, color: "#b9b2a4", smooth: true }, 4),
  pebble2: grown("nature.rock", "pebbles", { size: 0.48, count: 4, color: "#cfc7b6", smooth: true }, 4),
  // The south beach and the jungle wall behind it.
  cycad: machine("coil-shrub", { height: 0.9, spread: 0.8 }, 4),
  fanpalm: machine("mast-palm", { height: 4.5, spread: 2 }, 4),
  treefern: machine("foil-fern", { trunk: 2.6, height: 1, spread: 2.2 }, 4),
  // Weathered stone standing out on the sand and in the surf, pale and barely mossed.
  seaboulder: grown("nature.rock", "boulder", { size: 6.5, stretch: 1.15, flatness: 0.95, facets: 6, erosion: 0.6, sink: 0.25, moss: 0.08, color: "#a39b8d", colorVariance: 0.16, smooth: true, crag: 0.6 }),
  searock: grown("nature.rock", "boulder", { size: 2.6, stretch: 1.3, flatness: 0.7, facets: 7, erosion: 0.5, sink: 0.2, moss: 0.05, color: "#9d9586", smooth: true, crag: 0.5 }, 4),
  driftwood: grown("nature.driftwood", "driftwood", {}, 4),
  log: grown("nature.driftwood", "fallen-log", {}, 3),
  bracken: machine("foil-fern", { spread: 1.1, foil: "#7aa860" }, 4),
  shrub: machine("coil-shrub", { height: 1.5, spread: 1.2, foil: "#6fa86a" }, 4),
  jungletree: machine("canopy-pylon"),
  youngtree: machine("cable-tree", { height: 6, spread: 2.4 }, 4),
  grass: machine("wire-grass", { height: 0.6, spread: 0.35 }, 4),
  flowers: machine("wire-bloom", {}, 4),
  tallgrass: machine("wire-grass", { height: 1, spread: 0.45 }, 4),
  plant: machine("wire-sprout", {}, 4),
  mushroom: machine("fuse-caps", {}, 4),
  // Resource rocks: metal glints on the mountains, obsidian is black glass, crystal glows, oil rock is tar-dark.
  metal_rock: ore("Rock_Medium_1", 2.6, { color: "#8a7a66", metalness: 0.75, roughness: 0.35 }),
  obsidian_rock: ore("Rock_Medium_3", 2.2, { color: "#1b1a22", metalness: 0.2, roughness: 0.08 }),
  crystal: ore("Pebble_Square_2", 1.4, { color: "#e9f4ff", metalness: 0.1, roughness: 0.05, emissive: "#9fd8ff", emissiveIntensity: 0.6 }),
  oil_rock: ore("Rock_Medium_2", 1.8, { color: "#2b2620", metalness: 0.1, roughness: 0.2 }),
};

/** How tall each rock stands above the sand, in metres at scale 1: the grown shapes' and ore models' heights. */
const ROCK_HEIGHTS: Readonly<Record<string, number>> = {
  rock: 0.8,
  searock: 1,
  boulder: 1.7,
  boulder2: 1.2,
  seaboulder: 3,
  metal_rock: 2.6,
  obsidian_rock: 2.2,
  crystal: 1.4,
  oil_rock: 1.8,
};

/**
 * The rocks the technician walks around instead of through: each blocks with a box as wide
 * as its harvest radius and as tall as the rock. Pebbles, plants and trees stay walk-through.
 */
export const rockSolids: Record<string, ScatterSolidSpec> = Object.fromEntries(
  Object.entries(ROCK_HEIGHTS).map(([item, height]) => [item, { radius: (HARVESTABLES[item]?.radius ?? 1) * 0.85, height }]),
);
