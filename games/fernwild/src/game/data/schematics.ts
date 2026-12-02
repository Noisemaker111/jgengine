import type { RecipeDef } from "@jgengine/core/crafting/recipe";

import { FIRMWARE_RECIPES } from "./firmware";
import { SPECIES } from "./species";
import { STRUCTURES } from "./structures";

/**
 * One schematic as ARK's Island has it: the level it opens at, its schematic-point cost, and the recipe it
 * teaches. Levels and costs are ARK's; recipes are ARK's where known (see README "Gap to target").
 */
export interface SchematicDef {
  id: string;
  level: number;
  points: number;
  recipe: RecipeDef;
}

type Inputs = Record<string, number>;

function schematic(id: string, level: number, points: number, inputs: Inputs, seconds: number, options: { count?: number; station?: string; output?: string } = {}): SchematicDef {
  return {
    id,
    level,
    points,
    recipe: {
      id,
      inputs: Object.entries(inputs).map(([itemId, count]) => ({ itemId, count })),
      outputs: [{ itemId: options.output ?? id, count: options.count ?? 1 }],
      seconds,
      requires: [id],
      ...(options.station === undefined ? {} : { station: options.station, stationRange: 4 }),
      category: options.station ?? "inventory",
    },
  };
}

const ITEM_SCHEMATICS: readonly SchematicDef[] = [
  schematic("stone_pick", 1, 0, { stone: 1, timber: 1, foil: 10 }, 5),
  schematic("torch", 1, 0, { flint: 1, stone: 1, timber: 5 }, 5),
  schematic("spear", 2, 3, { timber: 8, flint: 2, filament: 12 }, 5),
  schematic("stone_hatchet", 2, 3, { flint: 1, timber: 1, foil: 10 }, 5),
  schematic("thermal_boots", 3, 3, { filament: 25, salvage: 6 }, 5),
  schematic("thermal_gloves", 3, 3, { filament: 10, salvage: 2 }, 5),
  schematic("thermal_hood", 3, 3, { filament: 10, salvage: 2 }, 5),
  schematic("thermal_leggings", 3, 3, { filament: 40 }, 5),
  schematic("thermal_vest", 3, 3, { filament: 40 }, 5),
  schematic("coolant_flask", 3, 6, { salvage: 4, filament: 12 }, 5),
  schematic("slingshot", 5, 6, { salvage: 1, timber: 2, filament: 20 }, 5),
  schematic("spark_grit", 6, 3, { flint: 2, stone: 1 }, 2, { station: "grinder" }),
  schematic("drain_spike", 6, 6, { drainpod: 5, soured_gel: 1 }, 3, { station: "grinder" }),
  schematic("grounding_club", 8, 4, { timber: 4, filament: 15 }, 5),
  // ARK's bola (level and cost approx).
  schematic("bola", 9, 6, { filament: 10, salvage: 3, stone: 5 }, 3),
  // ARK: bow and stone arrows at 10, tranquilizer arrows at 21. Costs approx.
  schematic("bow", 10, 9, { timber: 15, filament: 50, salvage: 8 }, 5),
  schematic("stone_arrow", 10, 3, { foil: 2, flint: 1, filament: 2 }, 1, { count: 2 }),
  schematic("emp_arrow", 21, 12, { stone_arrow: 1, drain_spike: 1 }, 1),
  schematic("fertilizer", 15, 3, { soured_gel: 3, foil: 10 }, 5, { station: "grinder" }),
  schematic("jumpstart", 11, 6, { joltpod: 5, spark_grit: 2 }, 3, { station: "grinder" }),
  // ARK's metal tools: a pick is one ingot, a hatchet eight (levels and points approx).
  schematic("metal_pick", 19, 12, { metal_ingot: 1, timber: 1, salvage: 10 }, 5),
  schematic("metal_hatchet", 19, 12, { metal_ingot: 8, timber: 1, salvage: 10 }, 5),
  // The climb from 60 to the cap (ours, levels and points approx): the far corners' obsidian, crystal and oil, then
  // what the Hivemind leaves, one piece of hive gear per difficulty beaten.
  schematic("obsidian_arrow", 62, 20, { obsidian: 1, timber: 1, filament: 3 }, 1, { count: 2 }),
  schematic("snow_mask", 70, 24, { crystal: 3, salvage: 15, filament: 10 }, 5),
  schematic("oilskin_coat", 78, 30, { oil: 8, salvage: 25, filament: 30 }, 5),
  schematic("alloy_pick", 86, 35, { alloy: 10, metal_ingot: 20, crystal: 10, obsidian: 10 }, 10),
  schematic("hive_greaves", 95, 40, { hivemind_trophy_gamma: 1, hive_flag: 1, shard_swarm: 1, shard_torque: 1, alloy: 20, salvage: 40 }, 10),
  schematic("hive_gauntlets", 100, 45, { hivemind_trophy_beta: 1, shard_aerial: 1, shard_firewall: 1, alloy: 50, salvage: 20 }, 10),
  schematic("hive_treads", 105, 50, { hivemind_trophy_alpha: 1, shard_shredder: 1, alloy: 100, salvage: 30 }, 10),
];

/** Every schematic in ARK's level order: items above, building pieces from their own table. Level 1 schematics cost nothing and are known from the start. */
export const SCHEMATICS: readonly SchematicDef[] = [
  ...ITEM_SCHEMATICS,
  ...Object.values(SPECIES).flatMap((def) => (def.saddle === null || def.saddleSchematic === null ? [] : [schematic(def.saddle, def.saddleSchematic.level, def.saddleSchematic.points, def.saddleSchematic.cost, 10)])),
  ...STRUCTURES.map((entry) => schematic(entry.id, entry.level, entry.points, entry.cost, entry.shape === "foundation" || entry.tier === "station" ? 5 : 2)),
].sort((a, b) => a.level - b.level);

/** Station recipes that need no schematic: cooking on a campfire, firmware in a flash pot, and smelting in a forge. */
export const COOKING: readonly RecipeDef[] = [
  ...FIRMWARE_RECIPES,
  // ARK's forge: two ore make one ingot (seconds approx).
  { id: "smelt_metal", inputs: [{ itemId: "metal", count: 2 }], outputs: [{ itemId: "metal_ingot", count: 1 }], seconds: 20, station: "smelter", stationRange: 4, category: "smelter" },
  { id: "cook_meat", inputs: [{ itemId: "biogel", count: 1 }], outputs: [{ itemId: "gel_ration", count: 1 }], seconds: 20, station: "campfire", stationRange: 4, category: "campfire" },
];

const BY_ID = new Map(SCHEMATICS.map((entry) => [entry.id, entry]));

export function schematicDef(id: string): SchematicDef | null {
  return BY_ID.get(id) ?? null;
}

/** Every recipe the technician can ever craft: schematic recipes plus cooking. */
export const CRAFTING_RECIPES: readonly RecipeDef[] = [...SCHEMATICS.map((entry) => entry.recipe), ...COOKING];

export function recipeDef(id: string): RecipeDef | null {
  return CRAFTING_RECIPES.find((recipe) => recipe.id === id) ?? null;
}
