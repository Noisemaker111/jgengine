import type { SpoilRule } from "../../engine-local/inventory/spoilage";
import type { VitalDose } from "@jgengine/core/stats/vitals";
import type { ToolProfile } from "@jgengine/core/world/resourceNode";

import { EGG_LABEL, EGG_SIZES, eggItem, FIRMWARE_LABEL, FIRMWARE_TIERS, firmwareItem } from "./firmware";
import { SPECIES } from "./species";
import { STRUCTURES } from "./structures";

/**
 * Gel goes off in the bag, a unit at a time per stack: raw biogel in 10 minutes, gel rations
 * in 20, both into soured gel, the drain spike's base. Soured gel itself breaks down in an hour.
 */
export const SPOILS: Readonly<Record<string, SpoilRule>> = {
  biogel: { seconds: 600, into: "soured_gel" },
  prime_biogel: { seconds: 600, into: "soured_gel" },
  gel_ration: { seconds: 1200, into: "soured_gel" },
  soured_gel: { seconds: 3600, into: null },
  // Wild cores and firmware go bad too, firmware much slower (approx).
  ...Object.fromEntries(EGG_SIZES.map((size) => [eggItem(size), { seconds: 1800, into: null }])),
  ...Object.fromEntries(FIRMWARE_TIERS.map((tier) => [firmwareItem(tier), { seconds: 7200, into: null }])),
};

/** What slotting one unit does to the technician. */
export interface Consume {
  food?: number;
  water?: number;
  health?: number;
  stamina?: number;
  torpor?: number;
}

/** A tool's swing: how it gathers, how far it reaches and what it hits for. */
export interface ToolDef {
  /** Gathering against cable trees, rocks and coil shrubs. */
  gather: ToolProfile;
  /** Metres. */
  reach: number;
  /** Damage at 100% melee. */
  damage: number;
  /** What a hit doses into a bot, at 100% melee (a club's discharge shuts it down). */
  hits?: readonly VitalDose[];
  /** Stamina per swing. */
  stamina: number;
  /** Seconds between swings. */
  cooldown: number;
  /** What a structure tier sees this hit as (timber ignores fists and stone tools). Default `"primitive"`. */
  damageClass?: "fist" | "primitive" | "ranged" | "metal";
  /** A weapon that fires instead of swinging: a click spends one ammo and hits the first bot along the aim. */
  ranged?: RangedDef;
  /** Swings or shots that land before it breaks; absent for what never wears. */
  durability?: number;
}

/** What one shot of an ammo lands: damage, and doses into the bot it hits (an EMP arrow's discharge, a Mag Bola's hold). */
export interface ShotDef {
  damage: number;
  doses: readonly VitalDose[];
}

/** A firing weapon: how far it hits, and its ammo in the order it reaches for them (the first one carried fires). */
export interface RangedDef {
  /** Metres. */
  range: number;
  ammo: Readonly<Record<string, ShotDef>>;
}

export type ItemKind = "resource" | "consumable" | "tool" | "structure" | "armor" | "saddle" | "ammo";

/** One item as the technician carries it: weight in kg per unit and how many stack in one slot. */
export interface ItemDef {
  id: string;
  label: string;
  kind: ItemKind;
  weight: number;
  stack: number;
  consume?: Consume;
  tool?: ToolDef;
  /** Armour: the body slot it is worn in and how far it widens the comfortable band, in °C. */
  wear?: WearDef;
  /** Short words for the tooltip. */
  note: string;
}

/** The armour slots, in the order the inventory lists them. */
export const GEAR_SLOTS = [
  { id: "head", label: "Head" },
  { id: "torso", label: "Torso" },
  { id: "legs", label: "Legs" },
  { id: "hands", label: "Hands" },
  { id: "feet", label: "Feet" },
] as const;

export type GearSlot = (typeof GEAR_SLOTS)[number]["id"];

export interface WearDef {
  slot: GearSlot;
  /** °C added to the top of the comfortable band (heat shielding). */
  heatC: number;
  /** °C taken off the bottom of the comfortable band (cold shielding). */
  coldC: number;
}

/** Thermal cloth keeps the sun off more than it keeps the cold out; five pieces add 10 °C at the hot end and 7.5 °C at the cold end. */
const cloth = (id: string, label: string, slot: GearSlot, weight: number): ItemDef => ({
  id, label, kind: "armor", weight, stack: 1, wear: { slot, heatC: 2, coldC: 1.5 }, note: "Keeps the sun off. Double-click to wear it.",
});

const resource = (id: string, label: string, weight: number, stack: number, note: string): ItemDef => ({ id, label, kind: "resource", weight, stack, note });
const pod = (id: string, label: string, consume: Consume, note: string): ItemDef => ({ id, label, kind: "consumable", weight: 0.1, stack: 100, consume, note });

/**
 * Bare hands: an 8-damage punch, foil from cable trees, a little stone from rocks. A punch drains charge
 * as well as hurts: it lands 1.75x its damage as discharge, so a mowbot shuts down before it is wrecked.
 * Each tool's `hits` are the doses one hit lands in a bot.
 */
export const FIST: ToolDef = {
  gather: { power: 1, biases: { foil: 1, timber: 0.35, stone: 0.5, flint: 0.25, filament: 0, biogel: 0.5, salvage: 0.5 }, defaultBias: 0 },
  reach: 1.6,
  damage: 8,
  hits: [{ vital: "torpor", amount: 8 * 1.75 }],
  damageClass: "fist",
  stamina: 5,
  cooldown: 0.55,
};

/** Hand picking with E: filament and pods from coil shrubs, stones off the ground. */
export const PICK_UP: ToolDef = {
  gather: { power: 1, biases: { filament: 1, stone: 1, flint: 1 }, defaultBias: 1 },
  reach: 2.2,
  damage: 0,
  stamina: 0,
  cooldown: 0.35,
};

export const ITEMS: readonly ItemDef[] = [
  resource("foil", "Foil", 0.02, 200, "Light metal sheet torn from cable trees."),
  resource("timber", "Scrap Timber", 0.5, 100, "Beam stock chopped from cable trees. A hatchet gets far more."),
  resource("stone", "Stone", 0.5, 100, "Broken rock. A hatchet on boulders gets plenty."),
  resource("flint", "Flint", 0.05, 100, "Sharp stone flakes. A pick on boulders gets plenty."),
  resource("filament", "Filament", 0.01, 300, "Fine wire pulled from coil shrubs by hand."),
  resource("salvage", "Salvage", 0.01, 200, "Plating, wire and servos stripped from a wreck."),
  resource("metal", "Metal", 1, 300, "Raw ore from the glinting rocks high in the mountains."),
  resource("metal_ingot", "Metal Ingot", 1, 200, "Smelted from metal ore in a lit smelter. Metal tools are made of it."),
  resource("obsidian", "Obsidian", 1, 100, "Black volcanic glass from the volcano and the high cliffs."),
  resource("crystal", "Crystal", 1, 100, "Clear shards from the highest peaks and the snow."),
  resource("oil", "Oil", 0.2, 100, "Thick black oil from the dark rocks on the frozen shore."),
  resource("spark_grit", "Spark Grit", 0.01, 100, "Ground flint and stone that lights fires."),
  resource("glowpod_chip", "Glowpod Seed Chip", 0.01, 100, "Picked from pod shrubs now and then. Plant it in a circuit bed."),
  resource("fertilizer", "Slag Fertilizer", 0.1, 20, "Ground from soured gel and foil. A circuit bed's circuitry grows only while it has some."),
  // Data shards: one on a pedestal at the end of each cave, back half an hour after it is taken.
  resource("shard_logic", "Data Shard: Logic", 1, 1, "A glowing colony data shard from the deepest chamber of the Undervault; the island's guardian wants it."),
  resource("shard_aerial", "Data Shard: Aerial", 1, 1, "A glowing colony data shard from the deepest chamber of the Maze Vault. The Hivemind never asks for it; hive gauntlets are made with it."),
  resource("shard_tracker", "Data Shard: Tracker", 1, 1, "A glowing colony data shard from the deepest chamber of the Breathing Hollow; the island's guardian wants it."),
  resource("shard_shredder", "Data Shard: Shredder", 1, 1, "A glowing colony data shard from the deepest chamber of the Flooded Conduit. The Hivemind never asks for it; hive treads are made with it."),
  resource("shard_swarm", "Data Shard: Swarm", 1, 1, "A glowing colony data shard from the deepest chamber of the Lamp Gallery. The Hivemind never asks for it; hive greaves are made with it."),
  resource("shard_bulk", "Data Shard: Bulk", 1, 1, "A glowing colony data shard from the deepest chamber of the Furnace Shaft; the island's guardian wants it."),
  resource("shard_firewall", "Data Shard: Firewall", 1, 1, "A glowing colony data shard from the deepest chamber of the Mire Vault. The Hivemind never asks for it; hive gauntlets are made with it."),
  resource("shard_torque", "Data Shard: Torque", 1, 1, "A glowing colony data shard from the deepest chamber of the Frost Vault. The Hivemind never asks for it; hive greaves are made with it."),
  // The Hivemind's tribute trophies, found in the wrecks of the bots that carry them, and what she leaves.
  resource("homer_beacon", "Homer Homing Beacon", 2, 100, "Found in a wrecked Homer. The Hivemind's Beta and Alpha tribute asks for them."),
  resource("arcwire_coil", "Arcwire Coil", 2, 100, "Found in a wrecked Arcwire. The Hivemind's Beta and Alpha tribute asks for them."),
  resource("hoover_turbine", "Hoover Turbine", 2, 100, "Found in a wrecked Hoover Leviathan or Pylon Walker. The Hivemind's Beta and Alpha tribute asks for them."),
  resource("coilcobra_capacitor", "Coilcobra Capacitor", 2, 100, "Found in a wrecked Coilcobra. The Hivemind's Beta and Alpha tribute asks for them."),
  resource("alloy", "Hive Alloy", 0.1, 100, "Strange glowing matter the guardians leave behind. The alloy pick and hive gear are made with it."),
  resource("hive_flag", "Hive Banner", 2, 1, "A banner of the Hivemind, for whoever beat her. Hive greaves are woven from it."),
  resource("hivemind_trophy_gamma", "Gamma Hivemind Trophy", 5, 1, "Proof you beat the Gamma Hivemind. Hive greaves are made around it."),
  resource("hivemind_trophy_beta", "Beta Hivemind Trophy", 5, 1, "Proof you beat the Beta Hivemind. Hive gauntlets are made around it."),
  resource("hivemind_trophy_alpha", "Alpha Hivemind Trophy", 5, 1, "Proof you beat the Alpha Hivemind. Hive treads are made around it."),
  { id: "biogel", label: "Raw Biogel", kind: "consumable", weight: 0.1, stack: 40, consume: { food: 10, health: -5 }, note: "Conductive gel from a wreck's reserve tank. The colony printed it as fuel; the bots learned to run on it. Cure it on a campfire." },
  { id: "prime_biogel", label: "Prime Biogel", kind: "consumable", weight: 0.1, stack: 20, consume: { food: 15, health: -5 }, note: "Rich gel from a big machine's core tank. Scavenger bots upload fastest on it." },
  { id: "gel_ration", label: "Gel Ration", kind: "consumable", weight: 0.1, stack: 40, consume: { food: 20, health: 8 }, note: "A full charge, and repairs a little." },
  { id: "soured_gel", label: "Soured Gel", kind: "consumable", weight: 0.1, stack: 50, consume: { food: 5, health: -10, torpor: 25 }, note: "Gone sour and conductive. Ground into drain spikes." },
  pod("glowpod", "Glowpod", { food: 1.5, water: 0.2 }, "A bright pod grazer bots love."),
  pod("rustpod", "Rustpod", { food: 1.5, water: 0.2 }, "A common red pod."),
  pod("cobaltpod", "Cobaltpod", { food: 1.5, water: 0.2 }, "A common blue pod."),
  pod("amberpod", "Amberpod", { food: 1.5, water: 0.2 }, "A common yellow pod."),
  pod("drainpod", "Drainpod", { food: 1.5, torpor: 8 }, "Drains whoever slots it toward shutdown."),
  pod("joltpod", "Joltpod", { food: 1.5, water: -5, torpor: -7.5 }, "Jolts whoever slots it awake and boils off coolant."),
  // Wild cores: a charge in a pinch, but worth more flashed into firmware.
  ...EGG_SIZES.map((size): ItemDef => ({ id: eggItem(size), label: EGG_LABEL[size], kind: "consumable", weight: 0.5, stack: 100, consume: { food: 10, health: -2 }, note: "A spare core shed by a wild bot. Flash it into firmware in a flash pot." })),
  ...FIRMWARE_TIERS.map((tier): ItemDef => ({ id: firmwareItem(tier), label: FIRMWARE_LABEL[tier], kind: "consumable", weight: 0.1, stack: 100, consume: { food: 30 }, note: "Firmware: bots of this tier and below upload fastest and cleanest on it." })),
  { id: "drain_spike", label: "Drain Spike", kind: "consumable", weight: 0.1, stack: 100, consume: { health: -5, torpor: 40 }, note: "Jacked into a downed bot's port to keep its battery flat." },
  { id: "jumpstart", label: "Jumpstart", kind: "consumable", weight: 0.1, stack: 100, consume: { stamina: 30, water: -10, torpor: -40 }, note: "Jolts a discharged unit back up fast." },
  {
    id: "stone_pick", label: "Stone Pick", kind: "tool", weight: 1, stack: 1, note: "Foil from cable trees, flint from rocks, ore from metal, obsidian, crystal and oil rocks.",
    tool: { durability: 40, gather: { power: 1.5, biases: { foil: 1.6, timber: 0.25, flint: 1.6, stone: 0.35, metal: 1.6, obsidian: 1.6, crystal: 1.6, oil: 1.6, biogel: 1.4, salvage: 0.4 }, defaultBias: 0 }, reach: 2.2, damage: 15, stamina: 3, cooldown: 0.7 },
  },
  {
    id: "stone_hatchet", label: "Stone Hatchet", kind: "tool", weight: 1, stack: 1, note: "Scrap timber from cable trees, stone from rocks.",
    tool: { durability: 40, gather: { power: 1.5, biases: { timber: 2.2, foil: 0.3, stone: 2.2, flint: 0.25, metal: 0.3, obsidian: 0.25, crystal: 0.25, oil: 0.25, salvage: 1.4, biogel: 0.4 }, defaultBias: 0 }, reach: 2.2, damage: 10, stamina: 3, cooldown: 0.7 },
  },
  // Metal tools: more of everything per swing, they last longer, and only metal breaks stone (numbers approx).
  {
    id: "metal_pick", label: "Metal Pick", kind: "tool", weight: 1, stack: 1, note: "Far more flint and ore than a stone pick, and it breaks stone.",
    tool: { durability: 100, gather: { power: 2.5, biases: { foil: 1.6, timber: 0.25, flint: 1.6, stone: 0.35, metal: 1.6, obsidian: 1.6, crystal: 1.6, oil: 1.6, biogel: 1.4, salvage: 0.4 }, defaultBias: 0 }, reach: 2.2, damage: 20, damageClass: "metal", stamina: 3, cooldown: 0.7 },
  },
  {
    id: "metal_hatchet", label: "Metal Hatchet", kind: "tool", weight: 1, stack: 1, note: "Far more scrap timber and stone than a stone hatchet, and it breaks stone.",
    tool: { durability: 100, gather: { power: 2.5, biases: { timber: 2.2, foil: 0.3, stone: 2.2, flint: 0.25, metal: 0.3, obsidian: 0.25, crystal: 0.25, oil: 0.25, salvage: 1.4, biogel: 0.4 }, defaultBias: 0 }, reach: 2.2, damage: 18, damageClass: "metal", stamina: 3, cooldown: 0.7 },
  },
  // Past the Hivemind: Hive Alloy in a metal head gets the most from every rock and lasts three metal picks.
  {
    id: "alloy_pick", label: "Alloy Pick", kind: "tool", weight: 1, stack: 1, note: "Hive Alloy set in metal: the most flint, ore, obsidian, crystal and oil a swing gets, and it breaks stone.",
    tool: { durability: 300, gather: { power: 4, biases: { foil: 1.6, timber: 0.25, flint: 1.6, stone: 0.35, metal: 1.6, obsidian: 1.6, crystal: 1.6, oil: 1.6, biogel: 1.4, salvage: 0.4 }, defaultBias: 0 }, reach: 2.2, damage: 30, damageClass: "metal", stamina: 3, cooldown: 0.7 },
  },
  {
    id: "grounding_club", label: "Grounding Club", kind: "tool", weight: 1, stack: 1, note: "An insulated cudgel: every hit knocks charge out of a bot.",
    // A club hit lands 20 discharge: a level-1 lodestone (180) shuts down in 9 hits, a
    // craneback (240) in 12. Fists land more per swing than they did, but the club still drains faster.
    tool: { durability: 40, gather: { power: 1, biases: {}, defaultBias: 0 }, reach: 2.3, damage: 5, hits: [{ vital: "torpor", amount: 20 }], stamina: 6, cooldown: 0.9 },
  },
  {
    id: "spear", label: "Spear", kind: "tool", weight: 2, stack: 1, note: "A long, sharpened rod for fighting.",
    tool: { durability: 30, gather: { power: 1, biases: { biogel: 1, salvage: 0.5 }, defaultBias: 0 }, reach: 2.8, damage: 25, stamina: 7, cooldown: 0.9 },
  },
  { id: "torch", label: "Torch", kind: "tool", weight: 0.5, stack: 1, note: "Light and a little warmth.", tool: { gather: { power: 1, biases: {}, defaultBias: 0 }, reach: 1.8, damage: 8, stamina: 5, cooldown: 0.7 } },
  cloth("thermal_vest", "Thermal Vest", "torso", 1),
  cloth("thermal_leggings", "Thermal Leggings", "legs", 1),
  cloth("thermal_hood", "Thermal Hood", "head", 0.5),
  cloth("thermal_gloves", "Thermal Gloves", "hands", 0.5),
  cloth("thermal_boots", "Thermal Boots", "feet", 0.5),
  // Gear for the far end of the climb: crystal from the snow peaks and oil from the frozen shore keep
  // the cold out, and past the Hivemind her trophies, flag and Hive Alloy, with the five data shards her tribute never
  // asks for, make hive gear that widens the comfortable band at both ends.
  { id: "snow_mask", label: "Snow Mask", kind: "armor", weight: 1, stack: 1, wear: { slot: "head", heatC: 1, coldC: 6 }, note: "Crystal lenses in thick salvage: the peaks' cold and glare stay out. Double-click to wear it." },
  { id: "oilskin_coat", label: "Oilskin Coat", kind: "armor", weight: 3, stack: 1, wear: { slot: "torso", heatC: 3, coldC: 7 }, note: "Salvage sealed with oil: the frozen shore's wind runs off it. Double-click to wear it." },
  { id: "hive_greaves", label: "Hive Greaves", kind: "armor", weight: 4, stack: 1, wear: { slot: "legs", heatC: 6, coldC: 6 }, note: "Built round the Gamma Hivemind's trophy. Double-click to wear it." },
  { id: "hive_gauntlets", label: "Hive Gauntlets", kind: "armor", weight: 2, stack: 1, wear: { slot: "hands", heatC: 6, coldC: 6 }, note: "Built round the Beta Hivemind's trophy. Double-click to wear it." },
  { id: "hive_treads", label: "Hive Treads", kind: "armor", weight: 3, stack: 1, wear: { slot: "feet", heatC: 8, coldC: 8 }, note: "Built round the Alpha Hivemind's trophy. Double-click to wear it." },
  { id: "coolant_flask", label: "Coolant Flask", kind: "consumable", weight: 0.5, stack: 1, consume: { water: 20 }, note: "Carry spare coolant with you." },
  // The slingshot throws the stones in the bag: little damage, a lot of discharge, a short range.
  {
    id: "slingshot", label: "Slingshot", kind: "tool", weight: 1, stack: 1, note: "Throws stones from the bag. Shuts small bots down from a few metres away.",
    tool: { durability: 40, gather: { power: 1, biases: {}, defaultBias: 0 }, reach: 2, damage: 0, damageClass: "ranged", stamina: 4, cooldown: 1, ranged: { range: 20, ammo: { stone: { damage: 4, doses: [{ vital: "torpor", amount: 25 }] } } } },
  },
  // The bow: stone arrows wound, EMP arrows (a stone arrow with a drain spike head) shut bots down from
  // range. A level-1 lodestone (180 discharge) shuts down on two EMP arrows. Numbers approx.
  {
    id: "bow", label: "Bow", kind: "tool", weight: 1, stack: 1, note: "Fires arrows from the bag: EMP arrows first, then obsidian, then stone arrows.",
    tool: { durability: 50, gather: { power: 1, biases: {}, defaultBias: 0 }, reach: 2, damage: 0, damageClass: "ranged", stamina: 2, cooldown: 1.1, ranged: { range: 45, ammo: { emp_arrow: { damage: 8, doses: [{ vital: "torpor", amount: 95 }] }, obsidian_arrow: { damage: 40, doses: [{ vital: "torpor", amount: 5 }] }, stone_arrow: { damage: 25, doses: [{ vital: "torpor", amount: 10 }] } } } },
  },
  // The Mag Bola: thrown, it clamps a bot's legs and holds it still for a while; the biggest shrug it off.
  // The bola in hand is its own ammo. Hold time approx.
  {
    id: "bola", label: "Mag Bola", kind: "tool", weight: 0.5, stack: 10, note: "Magnet weights on a cable: clamps a bot's legs and holds it still. Too small for the biggest.",
    tool: { gather: { power: 1, biases: {}, defaultBias: 0 }, reach: 2, damage: 0, damageClass: "ranged", stamina: 4, cooldown: 1, ranged: { range: 25, ammo: { bola: { damage: 0, doses: [{ vital: "held", amount: 15 }] } } } },
  },
  { id: "stone_arrow", label: "Stone Arrow", kind: "ammo", weight: 0.05, stack: 100, note: "A flint-tipped arrow for the bow." },
  { id: "emp_arrow", label: "EMP Arrow", kind: "ammo", weight: 0.06, stack: 100, note: "A stone arrow with a capacitor head: its pulse drains a bot's battery from range." },
  { id: "obsidian_arrow", label: "Obsidian Arrow", kind: "ammo", weight: 0.05, stack: 100, note: "A volcanic-glass head that cuts deeper than flint. The bow fires it before stone arrows." },
  ...STRUCTURES.map((entry): ItemDef => ({ id: entry.id, label: entry.label, kind: "structure", weight: entry.weight, stack: 100, note: entry.note })),
  ...Object.values(SPECIES).flatMap((def): ItemDef[] =>
    def.saddle === null ? [] : [{ id: def.saddle, label: `${def.label} Rig`, kind: "saddle", weight: Math.max(4, Math.round(def.weight.base / 40)), stack: 1, note: `A harness rig: lets you ride an uploaded ${def.label}.` }],
  ),
];

const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));

export function itemDef(id: string): ItemDef | null {
  return BY_ID.get(id) ?? null;
}

export function itemLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

/** Stack limits and kinds for the engine's inventory model. */
export const itemTraits = {
  stackLimit: (id: string) => BY_ID.get(id)?.stack ?? 1,
  kind: (id: string) => BY_ID.get(id)?.kind ?? null,
};
