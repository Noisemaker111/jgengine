import type { LootEntry } from "@jgengine/core/loot/lootTable";

/** One colour of supply crate, as ARK's wiki gives them for the island. */
export interface SupplyTier {
  id: string;
  label: string;
  /** The level a technician needs to open it (ARK wiki, the island). */
  minLevel: number;
  /** Its beam's colour. */
  color: string;
  /** How many picks from `loot` one crate holds. */
  rolls: number;
  loot: readonly LootEntry[];
}

/**
 * The six crate colours and what each holds. Levels are ARK's. The white and green resource ranges are the wiki's
 * (stone and flint 7–15, foil 30–90 … for white; 20–40, 40–100 … for green); higher tiers and the items in each are
 * approximate, scaled the same way over the things Fernwild has: better crates, more metal, stone walls and saddles.
 */
export const SUPPLY_TIERS: readonly SupplyTier[] = [
  {
    id: "white", label: "White", minLevel: 3, color: "#f2f2f2", rolls: 3,
    loot: [
      { item: "stone", count: [7, 15], weight: 3 }, { item: "flint", count: [7, 15], weight: 3 }, { item: "foil", count: [30, 90], weight: 3 },
      { item: "timber", count: [15, 30], weight: 3 }, { item: "filament", count: [30, 80], weight: 3 }, { item: "salvage", count: [25, 50], weight: 2 },
      { item: "glowpod", count: [10, 30], weight: 2 }, { item: "stone_pick", count: 1, weight: 1 }, { item: "stone_hatchet", count: 1, weight: 1 },
      { item: "spear", count: 1, weight: 1 }, { item: "torch", count: 1, weight: 1 }, { item: "coolant_flask", count: 1, weight: 1 },
      { item: "thermal_vest", count: 1, weight: 1 }, { item: "thermal_leggings", count: 1, weight: 1 },
    ],
  },
  {
    id: "green", label: "Green", minLevel: 15, color: "#4cd964", rolls: 4,
    loot: [
      { item: "stone", count: [20, 40], weight: 3 }, { item: "flint", count: [20, 40], weight: 3 }, { item: "timber", count: [40, 100], weight: 3 },
      { item: "filament", count: [50, 100], weight: 3 }, { item: "salvage", count: [40, 80], weight: 3 }, { item: "drain_spike", count: [5, 10], weight: 2 },
      { item: "gel_ration", count: [5, 15], weight: 2 }, { item: "slingshot", count: 1, weight: 1 }, { item: "grounding_club", count: 1, weight: 1 },
      { item: "thermal_hood", count: 1, weight: 1 }, { item: "thermal_gloves", count: 1, weight: 1 }, { item: "thermal_boots", count: 1, weight: 1 },
      { item: "recharge_cradle", count: 1, weight: 1 }, { item: "craneback_rig", count: 1, weight: 1 },
    ],
  },
  {
    id: "blue", label: "Blue", minLevel: 25, color: "#3a7bff", rolls: 5,
    loot: [
      { item: "metal", count: [20, 50], weight: 3 }, { item: "spark_grit", count: [20, 40], weight: 2 }, { item: "oil", count: [10, 20], weight: 2 },
      { item: "drain_spike", count: [10, 25], weight: 2 }, { item: "jumpstart", count: [10, 20], weight: 2 }, { item: "prime_biogel", count: [3, 6], weight: 2 },
      { item: "timber_foundation", count: [2, 5], weight: 1 }, { item: "timber_wall", count: [2, 5], weight: 1 }, { item: "timber_ceiling", count: [2, 4], weight: 1 },
      { item: "storage_box", count: [1, 2], weight: 1 }, { item: "craneback_rig", count: 1, weight: 1 }, { item: "lodestone_rig", count: 1, weight: 1 },
    ],
  },
  {
    id: "purple", label: "Purple", minLevel: 35, color: "#b05cff", rolls: 5,
    loot: [
      { item: "metal", count: [50, 100], weight: 3 }, { item: "obsidian", count: [10, 30], weight: 2 }, { item: "crystal", count: [10, 30], weight: 2 },
      { item: "oil", count: [20, 40], weight: 2 }, { item: "drain_spike", count: [25, 50], weight: 2 }, { item: "jumpstart", count: [20, 40], weight: 1 },
      { item: "stone_foundation", count: [2, 6], weight: 1 }, { item: "stone_wall", count: [2, 6], weight: 1 }, { item: "stone_ceiling", count: [2, 4], weight: 1 },
      { item: "reinforced_timber_door", count: 1, weight: 1 }, { item: "lodestone_rig", count: 1, weight: 1 },
    ],
  },
  {
    id: "yellow", label: "Yellow", minLevel: 45, color: "#ffd43a", rolls: 6,
    loot: [
      { item: "metal", count: [100, 200], weight: 3 }, { item: "obsidian", count: [30, 60], weight: 2 }, { item: "crystal", count: [30, 60], weight: 2 },
      { item: "spark_grit", count: [40, 80], weight: 2 }, { item: "prime_biogel", count: [10, 20], weight: 1 }, { item: "drain_spike", count: [50, 80], weight: 2 },
      { item: "stone_foundation", count: [4, 10], weight: 1 }, { item: "stone_wall", count: [4, 10], weight: 1 }, { item: "stone_doorframe", count: [1, 3], weight: 1 },
      { item: "reinforced_timber_door", count: [1, 2], weight: 1 }, { item: "lodestone_rig", count: 1, weight: 1 },
    ],
  },
  {
    id: "red", label: "Red", minLevel: 60, color: "#ff3b30", rolls: 7,
    loot: [
      { item: "metal", count: [200, 300], weight: 3 }, { item: "obsidian", count: [60, 100], weight: 2 }, { item: "crystal", count: [60, 100], weight: 2 },
      { item: "oil", count: [50, 100], weight: 2 }, { item: "spark_grit", count: [60, 100], weight: 2 }, { item: "drain_spike", count: [80, 100], weight: 1 },
      { item: "stone_foundation", count: [6, 12], weight: 1 }, { item: "stone_wall", count: [6, 12], weight: 1 }, { item: "stone_pillar", count: [2, 6], weight: 1 },
      { item: "reinforced_timber_door", count: [2, 3], weight: 1 }, { item: "lodestone_rig", count: 1, weight: 1 },
    ],
  },
];

const BY_ID = new Map(SUPPLY_TIERS.map((tier) => [tier.id, tier]));

export function supplyTier(id: string): SupplyTier | null {
  return BY_ID.get(id) ?? null;
}
