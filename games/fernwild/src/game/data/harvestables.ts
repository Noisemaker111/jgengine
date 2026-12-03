import type { HarvestableDef } from "../../engine-local/harvest/scatterHarvest";

/** How a scatter species is gathered: struck (left click, tool bias applies) or picked by hand (E). */
export type GatherBy = "strike" | "pick";

export interface Harvestable extends HarvestableDef {
  by: GatherBy;
  label: string;
}

const REGROW = 600;

const tree = (label: string, budget: number, radius: number): Harvestable => ({
  by: "strike",
  label,
  budget,
  radius,
  respawn: REGROW,
  resources: [
    { kind: "timber", amount: [1, 2] },
    { kind: "foil", amount: [2, 3] },
  ],
});

const rock = (label: string, budget: number, radius: number): Harvestable => ({
  by: "strike",
  label,
  budget,
  radius,
  respawn: REGROW,
  resources: [
    { kind: "stone", amount: [1, 2] },
    { kind: "flint", amount: [1, 2] },
  ],
});

/** A resource rock: struck for its ore plus stone. A pick gets more ore, a hatchet more stone. */
const ore = (label: string, kind: string, budget: number, radius: number): Harvestable => ({
  by: "strike",
  label,
  budget,
  radius,
  respawn: REGROW * 2,
  resources: [
    { kind, amount: [1, 2] },
    { kind: "stone", amount: [0, 1] },
  ],
});

/** Wire growth picked by hand for filament. */
const weed = (label: string): Harvestable => ({ by: "pick", label, budget: 2, radius: 0.6, respawn: REGROW / 2, resources: [{ kind: "filament", amount: [1, 3] }] });

const bush = (label: string, pods: Record<string, number>): Harvestable => ({
  by: "pick",
  label,
  budget: 4,
  radius: 0.8,
  respawn: REGROW / 2,
  resources: [
    { kind: "filament", amount: [2, 4] },
    ...Object.entries(pods).map(([kind, most]) => ({ kind, amount: [0, most] as const })),
    ...(pods["glowpod"] === undefined ? [] : [{ kind: "glowpod_chip", amount: [0, 1] as const }]),
  ],
});

/** Scatter palette item → what it yields. Items not listed (wire grass) are scenery. */
export const HARVESTABLES: Readonly<Record<string, Harvestable>> = {
  palm: tree("Mast Palm", 30, 0.5),
  fanpalm: tree("Mast Palm", 20, 0.4),
  treefern: tree("Cable Tree", 15, 0.3),
  jungletree: tree("Canopy Pylon", 60, 0.7),
  youngtree: tree("Cable Tree", 25, 0.35),
  tree: tree("Cable Tree", 40, 0.6),
  tree2: tree("Cable Tree", 40, 0.6),
  tree3: tree("Cable Tree", 50, 0.7),
  meadowtree: tree("Cable Tree", 40, 0.6),
  meadowtree2: tree("Cable Tree", 40, 0.6),
  meadowtree3: tree("Cable Tree", 50, 0.7),
  pine: tree("Pylon Pine", 40, 0.6),
  pine2: tree("Pylon Pine", 35, 0.5),
  redwood: tree("Giant Pylon", 120, 1.4),
  deadtree: tree("Dead Cable Tree", 20, 0.5),
  boulder: rock("Boulder", 30, 1.4),
  boulder2: rock("Boulder", 30, 1.3),
  seaboulder: rock("Boulder", 45, 2.6),
  searock: rock("Rock", 24, 1.2),
  rock: rock("Rock", 18, 0.9),
  metal_rock: ore("Metal Rock", "metal", 40, 1.3),
  obsidian_rock: ore("Obsidian", "obsidian", 30, 1.1),
  crystal: { ...ore("Crystal", "crystal", 12, 0.7), resources: [{ kind: "crystal", amount: [1, 3] }] },
  oil_rock: ore("Oil Rock", "oil", 25, 1),
  flowers: weed("Wire Blooms"),
  tallgrass: weed("Wire Grass"),
  plant: weed("Wire Sprout"),
  mushroom: weed("Fuse Caps"),
  bush: bush("Coil Shrub", { glowpod: 2, rustpod: 2, cobaltpod: 2, amberpod: 2, drainpod: 1, joltpod: 1 }),
  berrybush: bush("Pod Shrub", { glowpod: 4, rustpod: 3, cobaltpod: 3, amberpod: 3, drainpod: 2, joltpod: 2 }),
  fern: bush("Foil Fern", { amberpod: 1 }),
  bracken: bush("Foil Fern", { amberpod: 1 }),
  cycad: bush("Coil Shrub", { rustpod: 1 }),
  shrub: bush("Coil Shrub", { glowpod: 2, rustpod: 2, cobaltpod: 2, amberpod: 2 }),
  pebble2: { by: "pick", label: "Stones", budget: 1, radius: 0.5, respawn: REGROW, resources: [{ kind: "stone", amount: 1 }, { kind: "flint", amount: [0, 1] }] },
  pebble: { by: "pick", label: "Stones", budget: 1, radius: 0.5, respawn: REGROW, resources: [{ kind: "stone", amount: 1 }, { kind: "flint", amount: [0, 1] }] },
};

/** Whether a species is gathered by `by`. */
export const gatheredBy = (by: GatherBy) => (item: string): boolean => HARVESTABLES[item]?.by === by;
