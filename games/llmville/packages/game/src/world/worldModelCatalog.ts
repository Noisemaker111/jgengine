import { createAssetCatalog, type AssetCatalog, type ModelAssetRef } from "@jgengine/core/scene/assetCatalog";
import type { AssetFrame } from "@llmville/game/world/assetFrame";
import type { GridFootprint } from "@llmville/game/world/grid";

export const WORLD_MODEL_CATEGORY = {
  infrastructure: "infrastructure",
  decor: "decor",
  furniture: "furniture",
  hardware: "hardware",
} as const;

export type WorldModelCategory = (typeof WORLD_MODEL_CATEGORY)[keyof typeof WORLD_MODEL_CATEGORY];

export interface WorldModelAsset {
  label: string;
  prompt: string;
  suggestedPath: string;
  modelPath?: string;
  category?: WorldModelCategory;
  footprint?: GridFootprint;
  /** Spatial contract: forward axis, anchor, footprint fit. Prefer over baseRotation/baseScale. */
  frame?: AssetFrame;
  defaultScale?: number | [number, number, number];
  basePosition?: [number, number, number];
  /** @deprecated Prefer frame.sourceForward + frame.correction */
  baseRotation?: [number, number, number];
  baseScale?: number | [number, number, number];
}

function createAsset(
  label: string,
  slug: string,
  prompt: string,
  options: Pick<WorldModelAsset, "modelPath" | "category" | "footprint" | "frame" | "defaultScale" | "basePosition" | "baseRotation" | "baseScale"> = {},
): WorldModelAsset {
  return {
    label,
    prompt,
    suggestedPath: `/models/${slug}.glb`,
    ...options,
  };
}

export const LOW_END_GPU_IDS = [
  "gpu_1", "gpu_2", "gpu_3", "gpu_4",
  "gpu_5", "gpu_6", "gpu_7", "gpu_8",
] as const;

function createGpuAsset(
  id: string,
  label: string,
  options?: Pick<WorldModelAsset, "modelPath">,
): WorldModelAsset {
  const isLowEnd = (LOW_END_GPU_IDS as readonly string[]).includes(id);
  return createAsset(
    label,
    `hardware/${id}`,
    `${label} graphics card for an AI lab tycoon game, isolated hero prop, accurate board proportions, visible cooler shroud and PCIe bracket, realistic materials, slightly stylized but grounded, game-ready topology, clean UVs, fully textured PBR, no background, no stand, origin centered for easy placement`,
    isLowEnd ? { modelPath: "/models/hardware/low-end-gpu.glb", category: WORLD_MODEL_CATEGORY.hardware, ...options } : { category: WORLD_MODEL_CATEGORY.hardware, ...options },
  );
}

export const WORLD_MODEL_CATALOG = {
  neon_sign: createAsset(
    "Neon Sign",
    "decor/neon-sign",
    "Wall-mounted neon startup sign for a cozy AI lab game, futuristic tubing, readable silhouette, metal backplate, soft emissive glow baked into textures, compact hero prop, game-ready topology, isolated asset, no background",
    { modelPath: "/models/decor/neon-sign.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  potted_plant: createAsset(
    "Potted Plant",
    "decor/potted-plant",
    "Cozy office potted plant for an AI startup game, ceramic planter, lush leafy silhouette, slightly stylized realistic leaves, clean readable shape from gameplay distance, fully textured PBR, game-ready topology, isolated asset, no background",
    { modelPath: "/models/decor/potted-plant.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  holo_poster: createAsset(
    "Holo Poster",
    "decor/holo-poster",
    "Freestanding holographic poster stand for an AI lab tycoon game, slim metal support, translucent display panel, sci-fi benchmark poster vibe, clean emissive surfaces, fully textured PBR, game-ready topology, isolated asset, no background",
    { modelPath: "/models/decor/holo-poster.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  llmville_banner: createAsset(
    "LLMville Banner",
    "decor/llmville-banner",
    "Fabric skyline banner for a startup lab interior.",
    { modelPath: "/models/decor/llmville-banner.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  motivational_poster: createAsset(
    "Move Fast Poster",
    "decor/motivational-poster",
    "Wall poster with bold startup typography.",
    { modelPath: "/models/decor/motivational-poster.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  ethernet_art_display: createAsset(
    "Cable Art Panel",
    "decor/ethernet-art-display",
    "Rainbow patch cable wall art panel.",
    { modelPath: "/models/decor/cable-art-panel.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  office_plant_large: createAsset(
    "Floor Plant",
    "decor/office-plant-large",
    "Tall potted plant for lab corners.",
    { modelPath: "/models/decor/office-plant-large.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 2, depth: 2 } },
  ),
  fiber_optic_tree: createAsset(
    "Fiber Tree",
    "decor/fiber-optic-tree",
    "Blinking fiber optic accent tree in a planter.",
    { modelPath: "/models/decor/fiber-optic-tree.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  cable_tidy_bin: createAsset(
    "Cable Tidy Bin",
    "decor/cable-tidy-bin",
    "Labeled bin for spare networking cable.",
    { modelPath: "/models/decor/cable-tidy-bin.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  folding_chair: createAsset(
    "Folding Chair",
    "decor/folding-chair",
    "Compact metal folding chair.",
    { modelPath: "/models/decor/folding-chair.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  rug_corner: createAsset(
    "Corner Rug",
    "decor/rug-corner",
    "Low-pile corner rug.",
    { modelPath: "/models/decor/rug-corner.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 2, depth: 2 } },
  ),
  yoga_mat_corner: createAsset(
    "Stretch Mat",
    "decor/yoga-mat-corner",
    "Foam wellness mat for the lab floor.",
    { modelPath: "/models/decor/yoga-mat-corner.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 2 } },
  ),
  snack_fridge: createAsset(
    "Snack Fridge",
    "decor/snack-fridge",
    "Mini fridge for the operator break zone.",
    { modelPath: "/models/decor/snack-fridge.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 2, depth: 1 } },
  ),
  energy_drink_crate: createAsset(
    "Energy Drink Crate",
    "decor/energy-drink-crate",
    "Wire crate of canned energy drinks.",
    { modelPath: "/models/decor/energy-drink-crate.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  side_table: createAsset(
    "Side Table",
    "decor/side-table",
    "Small round side table.",
    { modelPath: "/models/decor/side-table.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  monitor_stand: createAsset(
    "Monitor Riser",
    "decor/monitor-stand",
    "Desk monitor riser shelf.",
    { modelPath: "/models/decor/monitor-stand.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  bookshelf_unit: createAsset(
    "Bookshelf",
    "decor/bookshelf-unit",
    "Wood bookshelf with storage boxes.",
    { modelPath: "/models/furniture/bookshelf.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  trophy_shelf: createAsset(
    "Trophy Shelf",
    "decor/trophy-shelf",
    "Narrow display shelf for trophies.",
    { modelPath: "/models/decor/trophy-shelf.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 2 } },
  ),
  server_plushie: createAsset(
    "Server Plushie",
    "decor/server-plushie",
    "Cute rack mascot plush toy.",
    { modelPath: "/models/decor/server-plushie.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  wall_clock: createAsset(
    "Wall Clock",
    "decor/wall-clock",
    "Analog wall clock.",
    { modelPath: "/models/decor/wall-clock.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  desk_lamp: createAsset(
    "Desk Lamp",
    "decor/desk-lamp",
    "Articulated desk lamp.",
    { modelPath: "/models/decor/desk-lamp.glb", category: WORLD_MODEL_CATEGORY.decor, footprint: { width: 1, depth: 1 } },
  ),
  beanbag_corner: createAsset(
    "Beanbag Corner",
    "furniture/beanbag-corner",
    "Cozy oversized beanbag lounge chair for an indie AI tycoon game, soft fabric folds, plush volume, warm modern color palette, realistic stitching and seams, fully textured PBR, game-ready topology, isolated asset, no background",
    { modelPath: "/models/furniture/beanbag-corner.glb", category: WORLD_MODEL_CATEGORY.furniture, footprint: { width: 2, depth: 2 } },
  ),
  coffee_cart: createAsset(
    "Coffee Cart",
    "furniture/coffee-cart",
    "Compact office coffee cart for a startup game, rolling metal frame, espresso machine, mugs and utility shelf, cozy premium breakroom styling, fully textured PBR, game-ready topology, isolated asset, no background",
    { modelPath: "/models/furniture/coffee-cart.glb", category: WORLD_MODEL_CATEGORY.furniture, footprint: { width: 2, depth: 1 } },
  ),
  whiteboard_wall: createAsset(
    "Whiteboard Wall",
    "furniture/whiteboard-wall",
    "Large wall whiteboard for an AI startup lab, aluminum frame, marker tray, faint equations and architecture sketches, realistic materials, clean readable silhouette, fully textured PBR, game-ready topology, isolated asset, no background",
    { modelPath: "/models/furniture/whiteboard-wall.glb", category: WORLD_MODEL_CATEGORY.furniture, footprint: { width: 2, depth: 1 } },
  ),
  garage_bookshelf: createAsset(
    "Garage Bookshelf",
    "furniture/bookshelf",
    "Garage storage bookshelf with boxes and clutter for a scrappy AI lab space, wood shelves, readable silhouette, fully textured PBR, game-ready topology, isolated asset, no background",
    {
      modelPath: "/models/furniture/bookshelf.glb",
      category: WORLD_MODEL_CATEGORY.furniture,
      footprint: { width: 1, depth: 1 },
      frame: {
        anchor: "floor-center",
        fitFootprint: true,
      },
    },
  ),
  gpu_1: createGpuAsset("gpu_1", "Sprout 60"),
  gpu_2: createGpuAsset("gpu_2", "Sprout 70"),
  gpu_3: createGpuAsset("gpu_3", "Sprout 80"),
  gpu_4: createGpuAsset("gpu_4", "Sprout 80 Ti"),
  gpu_5: createGpuAsset("gpu_5", "Fern 60"),
  gpu_6: createGpuAsset("gpu_6", "Fern 70"),
  gpu_7: createGpuAsset("gpu_7", "Fern 80"),
  gpu_8: createGpuAsset("gpu_8", "Fern 80 Ti"),
  gpu_9: createGpuAsset("gpu_9", "Moss 60"),
  gpu_10: createGpuAsset("gpu_10", "Moss 70"),
  gpu_11: createGpuAsset("gpu_11", "Moss 80"),
  gpu_12: createGpuAsset("gpu_12", "Moss 90"),
  gpu_13: createGpuAsset("gpu_13", "Bramble 60 Ti"),
  gpu_14: createGpuAsset("gpu_14", "Bramble 70 Ti"),
  gpu_15: createGpuAsset("gpu_15", "Bramble 80"),
  gpu_16: createGpuAsset("gpu_16", "Bramble 90"),
  gpu_17: createGpuAsset("gpu_17", "Grove 4000"),
  gpu_18: createGpuAsset("gpu_18", "Grove 5000"),
  gpu_19: createGpuAsset("gpu_19", "Grove 6000"),
  gpu_20: createGpuAsset("gpu_20", "Cairn A1 40GB"),
  gpu_21: createGpuAsset("gpu_21", "Cairn A1 80GB"),
  gpu_22: createGpuAsset("gpu_22", "Cairn B1"),
  gpu_23: createGpuAsset("gpu_23", "Cairn B2"),
  gpu_24: createGpuAsset("gpu_24", "Cairn C1"),
} as const satisfies Record<string, WorldModelAsset>;

export type WorldModelId = keyof typeof WORLD_MODEL_CATALOG;

export function getWorldModelAsset(id: string | null | undefined): WorldModelAsset | null {
  if (!id) return null;
  return WORLD_MODEL_CATALOG[id as WorldModelId] ?? null;
}

export interface WorldModelAssetRef extends ModelAssetRef, WorldModelAsset {}

function buildWorldModelAssetCatalog(): AssetCatalog<WorldModelAssetRef> {
  const catalog = createAssetCatalog<WorldModelAssetRef>();
  for (const [id, asset] of Object.entries(WORLD_MODEL_CATALOG)) {
    if (!asset.modelPath) continue;
    catalog.register(id, { ...asset, url: asset.modelPath });
  }
  return catalog;
}

export const worldModelAssetCatalog: AssetCatalog<WorldModelAssetRef> = buildWorldModelAssetCatalog();
