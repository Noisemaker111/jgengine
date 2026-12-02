import type { ContentProgressionRule } from "@jgengine/core/game/contentValidation";
import { recipeContent, type SuiteContent, type SuiteContentUse } from "@jgengine/core/suite/contentAudit";

import { islandCaves } from "../src/game/caves";
import { HIVE_TIERS, TROPHY_DROPS } from "../src/game/data/bosses";
import { incubationBand } from "../src/game/data/breeding";
import { CRAFTING_RECIPES, SCHEMATICS } from "../src/game/data/schematics";
import { HARVESTABLES } from "../src/game/data/harvestables";
import { SEEDS } from "../src/game/data/farm";
import { eggItem, eggSizeFor } from "../src/game/data/firmware";
import { FIST, ITEMS, PICK_UP, SPOILS, type ToolDef } from "../src/game/data/items";
import { SPECIES } from "../src/game/data/species";
import { START } from "../src/game/data/start";
import { STRUCTURES } from "../src/game/data/structures";
import { SUPPLY_TIERS } from "../src/game/data/supplyDrops";
import { MAX_LEVEL } from "../src/game/data/technician";
import { DRAIN_DOSES } from "../src/game/data/taming";

/** What a tool gets from a node: every resource it has a bias for. */
function yields(tool: ToolDef, kinds: readonly string[]): string[] {
  return kinds.filter((kind) => (tool.gather.biases?.[kind] ?? tool.gather.defaultBias ?? 0) > 0);
}

const tools = ITEMS.filter((item) => item.tool !== undefined);
const recipes = recipeContent(CRAFTING_RECIPES, "src/game/data/schematics.ts");

const harvest: ContentProgressionRule[] = Object.entries(HARVESTABLES).flatMap(([id, node]) => {
  const kinds = node.resources.map((resource) => resource.kind);
  const path = `src/game/data/harvestables.ts/${id}`;
  if (node.by === "pick") return [{ id: `pick:${id}`, path, requires: [], provides: yields(PICK_UP, kinds) }];
  return [
    { id: `strike:${id}:fist`, path, requires: [], provides: yields(FIST, kinds) },
    ...tools.flatMap((item) => (item.tool === undefined ? [] : [{ id: `strike:${id}:${item.id}`, path, requires: [item.id], provides: yields(item.tool, kinds) }])),
  ];
});

const carcasses: ContentProgressionRule[] = Object.values(SPECIES).map((species) => {
  const trophy = TROPHY_DROPS[species.id];
  return { id: `carcass:${species.id}`, path: `src/game/data/species.ts/${species.id}`, requires: [], provides: ["biogel", "salvage", ...(trophy === undefined ? [] : [trophy])] };
});

// Wild cathodes of every core-bearing species drop a spare core of their size (src/game/eggs.ts).
const laying: ContentProgressionRule[] = Object.values(SPECIES).flatMap((species) =>
  species.firmware === null || incubationBand(species.id) === null ? [] : [{ id: `lay:${species.id}`, path: "src/game/eggs.ts", requires: [], provides: [eggItem(eggSizeFor(species.radius))] }]);

const spoiling: ContentProgressionRule[] = Object.entries(SPOILS).flatMap(([from, rule]) =>
  rule.into === null ? [] : [{ id: `spoil:${from}`, path: "src/game/data/items.ts/SPOILS", requires: [from], provides: [rule.into] }]);

const crates: ContentProgressionRule[] = SUPPLY_TIERS.map((tier) => ({ id: `crate:${tier.id}`, path: `src/game/data/supplyDrops.ts/${tier.id}`, requires: [], provides: tier.loot.flatMap((entry) => (entry.item === undefined ? [] : [entry.item])) }));

const caves: ContentProgressionRule[] = islandCaves(() => 0).filter((cave) => cave.artifact !== "").map((cave) => ({ id: `cave:${cave.id}`, path: `src/editor.scene.json/${cave.id}`, requires: [], provides: [cave.artifact] }));

const bosses: ContentProgressionRule[] = HIVE_TIERS.map((tier) => ({ id: `boss:${tier.id}`, path: `src/game/data/bosses.ts/${tier.id}`, requires: Object.keys(tier.cost), provides: Object.keys(tier.rewards) }));

const uses: SuiteContentUse[] = [
  ...recipes.uses,
  { id: "eat", path: "src/game/data/items.ts", items: ITEMS.filter((item) => item.consume !== undefined).map((item) => item.id) },
  { id: "equip", path: "src/game/data/items.ts", items: ITEMS.filter((item) => item.tool !== undefined || item.wear !== undefined || item.kind === "saddle").map((item) => item.id) },
  { id: "tame-food", path: "src/game/data/species.ts", items: [...new Set(Object.values(SPECIES).flatMap((species) => Object.keys(species.taming.foods)))] },
  { id: "keep-under", path: "src/game/data/taming.ts", items: Object.keys(DRAIN_DOSES) },
  // A circuit bed takes a seed chip to plant and slag fertilizer to grow it (src/game/base.ts).
  { id: "plant", path: "src/game/data/farm.ts", items: [...Object.keys(SEEDS), "fertilizer"] },
  ...HIVE_TIERS.map((tier) => ({ id: `summon:${tier.id}`, path: `src/game/data/bosses.ts/${tier.id}`, items: Object.keys(tier.cost) })),
];

/** Fernwild's content for the game suite's data entries, read from the catalogs the game runs on. */
export const content: SuiteContent = {
  items: ITEMS.map((item) => ({
    id: item.id,
    ...(item.kind === "structure" ? { placeable: true } : {}),
    // A tool that hits from range fires the ammo its `ranged` profile names; one with none names nothing.
    ...(item.tool?.damageClass === "ranged" ? { ammo: Object.keys(item.tool.ranged?.ammo ?? {}) } : {}),
  })),
  start: [...(START.unlocked ?? [])],
  sources: [...recipes.sources, ...harvest, ...carcasses, ...laying, ...spoiling, ...crates, ...caves, ...bosses],
  uses,
  places: STRUCTURES.map((structure) => structure.id),
  runway: { axis: "level", cap: MAX_LEVEL, unlocks: SCHEMATICS.map((schematic) => ({ id: schematic.id, at: schematic.level })) },
};
