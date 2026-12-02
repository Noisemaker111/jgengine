import type { BaseBuildingConfig, StructureShapeDef } from "../../engine-local/basebuilding/baseBuilding";
import type { SocketDef } from "@jgengine/core/placement/buildSockets";

/**
 * The building kit on its 3 m grid: foil, timber and stone foundations, walls, doorframes, doors and
 * ceilings, timber and stone pillars, the timber ramp, and the stations. Each piece sets its health,
 * level, schematic points and cost; shapes are placeholder boxes.
 */
export interface StructureDef {
  id: string;
  label: string;
  shape: string;
  tier: TierId;
  health: number;
  level: number;
  points: number;
  cost: Record<string, number>;
  /** kg per carried piece. */
  weight: number;
  note: string;
}

export type TierId = "foil" | "timber" | "stone" | "station";

const GRID = 3;
const HALF = GRID / 2;
const WALL = 3;
const THICK = 0.15;
const RIGHT = Math.PI / 2;

/** Socket yaw is the outward direction's angle `atan2(z, x)`, as `placement/buildSockets` reads it. */
function edges(kind: string, y: number): SocketDef[] {
  return [
    { name: `${kind}+x`, kind, position: [HALF, y, 0], yaw: 0 },
    { name: `${kind}+z`, kind, position: [0, y, HALF], yaw: RIGHT },
    { name: `${kind}-x`, kind, position: [-HALF, y, 0], yaw: Math.PI },
    { name: `${kind}-z`, kind, position: [0, y, -HALF], yaw: -RIGHT },
  ];
}

function corners(kind: string, y: number): SocketDef[] {
  return [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ].map(([x, z]) => ({ name: `${kind}${x}${z}`, kind, position: [x! * HALF, y, z! * HALF] as const, yaw: Math.atan2(z!, x!) }));
}

/** Both faces of a wall-like piece, so it can sit either way round. */
function faces(kind: string, y: number): SocketDef[] {
  return [
    { name: `${kind}a`, kind, position: [0, y, 0], yaw: RIGHT },
    { name: `${kind}b`, kind, position: [0, y, 0], yaw: -RIGHT },
  ];
}

const DOOR_W = 1.2;
const DOOR_H = 2.3;
const RAMP_STEPS = 10;

export const SHAPES: readonly StructureShapeDef[] = [
  // The slab's top is the floor, flush with the highest ground under it so a technician walks up onto it from that side;
  // its block runs 2 m down so uneven ground stays covered.
  { id: "foundation", boxes: [{ min: [-HALF, -2, -HALF], max: [HALF, 0, HALF] }], sockets: [...edges("floor_edge", 0), ...corners("floor_corner", 0)], ground: { lift: 0, maxStep: 1.6 } },
  { id: "wall", boxes: [{ min: [-HALF, 0, -THICK], max: [HALF, WALL, THICK] }], sockets: [...faces("wall_base", 0), ...faces("wall_top", WALL)] },
  {
    id: "doorframe",
    boxes: [
      { min: [-HALF, 0, -THICK], max: [-DOOR_W / 2, WALL, THICK] },
      { min: [DOOR_W / 2, 0, -THICK], max: [HALF, WALL, THICK] },
      { min: [-DOOR_W / 2, DOOR_H, -THICK], max: [DOOR_W / 2, WALL, THICK] },
    ],
    sockets: [...faces("wall_base", 0), ...faces("wall_top", WALL), { name: "door", kind: "door_slot", position: [0, 0, 0], yaw: 0 }],
  },
  {
    id: "door",
    boxes: [{ min: [-DOOR_W / 2, 0, -0.06], max: [DOOR_W / 2, DOOR_H, 0.06] }],
    // Swung 90° on its left hinge.
    openBoxes: [{ min: [-DOOR_W / 2 - 0.06, 0, 0], max: [-DOOR_W / 2 + 0.06, DOOR_H, DOOR_W] }],
    sockets: [
      { name: "hinge", kind: "door_hinge", position: [0, 0, 0], yaw: Math.PI },
      { name: "hinge-flip", kind: "door_hinge", position: [0, 0, 0], yaw: 0 },
    ],
  },
  { id: "ceiling", boxes: [{ min: [-HALF, -0.25, -HALF], max: [HALF, 0, HALF] }], sockets: [...edges("ceiling_edge", 0), ...corners("ceiling_corner", 0)] },
  {
    id: "pillar",
    boxes: [{ min: [-0.2, 0, -0.2], max: [0.2, WALL, 0.2] }],
    sockets: [{ name: "base", kind: "pillar_base", position: [0, 0, 0], yaw: 0 }, ...[0, 1, 2, 3].map((turn) => ({ name: `top${turn}`, kind: "pillar_top", position: [0, WALL, 0] as const, yaw: Math.PI / 4 + turn * RIGHT }))],
    ground: { lift: 0, maxStep: 0.5 },
  },
  {
    // Steps 0.3 m high and deep, under the technician's 0.35 m step, rising one wall height over one grid cell.
    id: "ramp",
    boxes: Array.from({ length: RAMP_STEPS }, (_, step) => {
      const rise = (WALL / RAMP_STEPS) * (step + 1);
      return { min: [(GRID / RAMP_STEPS) * step, Math.max(0, rise - 0.35), -HALF] as const, max: [(GRID / RAMP_STEPS) * (step + 1), rise, HALF] as const };
    }),
    sockets: [
      { name: "low-out", kind: "ramp_low", position: [0, 0, 0], yaw: Math.PI },
      { name: "low-in", kind: "ramp_low", position: [0, 0, 0], yaw: 0 },
      { name: "high", kind: "ramp_high", position: [GRID, WALL, 0], yaw: 0 },
    ],
  },
  { id: "campfire", boxes: [{ min: [-0.5, 0, -0.5], max: [0.5, 0.35, 0.5] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "grinder", boxes: [{ min: [-0.3, 0, -0.3], max: [0.3, 0.55, 0.3] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "smelter", boxes: [{ min: [-0.6, 0, -0.6], max: [0.6, 1.3, 0.6] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "flash_pot", boxes: [{ min: [-0.55, 0, -0.55], max: [0.55, 0.8, 0.55] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "storage_box", boxes: [{ min: [-0.5, 0, -0.35], max: [0.5, 0.6, 0.35] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "circuit_bed", boxes: [{ min: [-1, 0, -1], max: [1, 0.4, 1] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "cold_locker", boxes: [{ min: [-0.4, 0, -0.4], max: [0.4, 0.9, 0.4] }], ground: { maxStep: 0.6 }, floor: true },
  { id: "recharge_cradle", boxes: [{ min: [-0.45, 0, -1], max: [0.45, 0.15, 1] }], ground: { maxStep: 0.6 }, floor: true },
];

/** Which socket kinds mate: candidate kind `a` onto placed kind `b`. */
const RULES: BaseBuildingConfig["rules"] = [
  { a: "floor_edge", b: "floor_edge" },
  { a: "wall_base", b: "floor_edge", mutual: false },
  { a: "wall_base", b: "ceiling_edge", mutual: false },
  { a: "wall_base", b: "wall_top", mutual: false },
  { a: "ceiling_edge", b: "wall_top", mutual: false },
  { a: "ceiling_edge", b: "ceiling_edge" },
  { a: "ceiling_corner", b: "pillar_top", mutual: false },
  { a: "pillar_base", b: "floor_corner", mutual: false },
  { a: "pillar_base", b: "ceiling_corner", mutual: false },
  { a: "door_hinge", b: "door_slot", mutual: false },
  { a: "ramp_low", b: "floor_edge", mutual: false },
  { a: "ramp_low", b: "ceiling_edge", mutual: false },
  { a: "ramp_low", b: "ramp_high", mutual: false },
  { a: "ramp_high", b: "floor_edge", mutual: false },
  { a: "ramp_high", b: "ceiling_edge", mutual: false },
];

/**
 * Tier rules: foil takes anything but plain ranged shots; timber shrugs off fists, stone tools and
 * plain ranged shots; stone only takes metal tools and explosives.
 */
const TIERS: BaseBuildingConfig["tiers"] = [
  { id: "foil", at: 0, damage: { ranged: 0 } },
  { id: "timber", at: 1, damage: { fist: 0, primitive: 0, ranged: 0 } },
  { id: "stone", at: 2, damage: { "*": 0, metal: 1, explosive: 1 } },
  { id: "station", at: 3 },
];

export const TIER_COLORS: Record<TierId, string> = { foil: "#c9a85a", timber: "#8a5a34", stone: "#9a978f", station: "#6b5a48" };

const piece = (id: string, label: string, shape: string, tier: TierId, health: number, level: number, points: number, cost: Record<string, number>, weight: number, note: string): StructureDef => ({ id, label, shape, tier, health, level, points, cost, weight, note });

export const STRUCTURES: readonly StructureDef[] = [
  piece("campfire", "Campfire", "campfire", "station", 100, 2, 3, { foil: 12, flint: 1, stone: 16, timber: 2 }, 4, "Cures biogel into gel rations and keeps you from freezing up."),
  // The Storage Box: fifteen slots of things kept at home.
  piece("storage_box", "Storage Box", "storage_box", "station", 400, 4, 6, { timber: 25, foil: 20, filament: 10 }, 4, "Holds 15 stacks. E opens it."),
  // The Circuit Bed (level and cost approx): a seed chip, water and fertilizer grow circuitry picked again and again.
  piece("circuit_bed", "Circuit Bed", "circuit_bed", "station", 400, 15, 12, { foil: 40, filament: 50, stone: 50 }, 10, "Plant a seed chip, keep it watered and fertilized, and pick its circuitry. E tends it."),
  // The Cold Locker: gel kept in it goes off far slower (level and cost approx).
  piece("cold_locker", "Cold Locker", "cold_locker", "station", 400, 9, 9, { stone: 30, timber: 30, foil: 30, filament: 20 }, 10, "Keeps 6 stacks of gel and cores fresh four times as long. E opens it."),
  // The Recharge Cradle: a wrecked unit is rebuilt on it once, and it is used up.
  piece("recharge_cradle", "Recharge Cradle", "recharge_cradle", "station", 100, 4, 3, { salvage: 15, filament: 15 }, 2, "A one-time rebuild point: if your unit is wrecked, it is rebuilt here, once."),
  piece("foil_foundation", "Foil Foundation", "foundation", "foil", 2400, 4, 3, { foil: 20, timber: 6, filament: 15 }, 6, "The floor every hut starts from."),
  piece("foil_wall", "Foil Wall", "wall", "foil", 1600, 4, 3, { foil: 10, timber: 2, filament: 7 }, 4, "Snaps to a foundation edge."),
  piece("foil_doorframe", "Foil Doorframe", "doorframe", "foil", 2400, 4, 3, { foil: 8, timber: 6, filament: 6 }, 4, "A wall with a door gap."),
  piece("foil_door", "Foil Door", "door", "foil", 1600, 4, 3, { foil: 7, filament: 4 }, 4, "Fits a doorframe. E opens it."),
  piece("foil_ceiling", "Foil Ceiling", "ceiling", "foil", 1600, 4, 3, { foil: 15, timber: 4, filament: 10 }, 4, "A roof over walls."),
  piece("grinder", "Grinder", "grinder", "station", 1000, 6, 6, { stone: 65, salvage: 15 }, 12, "Grinds spark grit, drain spikes and slag fertilizer."),
  // The Flash Pot (level and points approximate): where cores are flashed into firmware.
  piece("flash_pot", "Flash Pot", "flash_pot", "station", 1000, 10, 9, { stone: 75, foil: 15, timber: 10, flint: 8 }, 20, "Flashes firmware from a core and gel: the bait bots upload fastest on."),
  // The Smelter (level, points and cost approx): fed scrap timber, it smelts metal ore into ingots.
  piece("smelter", "Smelter", "smelter", "station", 1000, 16, 12, { stone: 125, flint: 5, salvage: 65, timber: 20, filament: 40 }, 30, "Smelts metal ore into ingots while it burns. E feeds it scrap timber."),
  piece("timber_foundation", "Timber Foundation", "foundation", "timber", 15000, 11, 6, { timber: 80, foil: 20, filament: 15 }, 4, "Fists and stone tools can't break it."),
  piece("timber_wall", "Timber Wall", "wall", "timber", 10000, 11, 7, { timber: 40, foil: 10, filament: 7 }, 4, "Fists and stone tools can't break it."),
  piece("timber_doorframe", "Timber Doorframe", "doorframe", "timber", 10000, 11, 6, { timber: 30, foil: 8, filament: 6 }, 4, "A timber wall with a door gap."),
  piece("timber_door", "Timber Door", "door", "timber", 6250, 11, 4, { timber: 20, foil: 7, filament: 4 }, 4, "Fits a doorframe. E opens it."),
  piece("timber_ceiling", "Timber Ceiling", "ceiling", "timber", 10000, 11, 6, { timber: 60, foil: 15, filament: 10 }, 4, "A roof you can stand on."),
  piece("timber_ramp", "Timber Ramp", "ramp", "timber", 10000, 12, 3, { timber: 60, foil: 15, filament: 10 }, 4, "Climbs one wall height."),
  piece("timber_pillar", "Timber Pillar", "pillar", "timber", 6250, 12, 9, { timber: 40, foil: 10, filament: 7 }, 4, "Holds up ceilings from below."),
  piece("stone_foundation", "Stone Foundation", "foundation", "stone", 15000, 24, 6, { stone: 80, timber: 40, foil: 30 }, 4, "Only metal tools and explosives break it."),
  piece("stone_wall", "Stone Wall", "wall", "stone", 10000, 24, 8, { stone: 40, timber: 20, foil: 15 }, 4, "Only metal tools and explosives break it."),
  piece("stone_doorframe", "Stone Doorframe", "doorframe", "stone", 10000, 24, 6, { stone: 30, timber: 16, foil: 12 }, 4, "A stone wall with a door gap."),
  piece("reinforced_timber_door", "Reinforced Timber Door", "door", "stone", 6250, 24, 4, { stone: 20, timber: 14, foil: 8 }, 4, "A stone-tier door. E opens it."),
  piece("stone_ceiling", "Stone Ceiling", "ceiling", "stone", 10000, 24, 6, { stone: 60, timber: 30, foil: 20 }, 4, "A stone roof."),
  piece("stone_pillar", "Stone Pillar", "pillar", "stone", 6250, 25, 8, { stone: 30, timber: 15, foil: 10 }, 4, "Holds up ceilings from below."),
];

const BY_ID = new Map(STRUCTURES.map((entry) => [entry.id, entry]));

export function structureDef(id: string): StructureDef | null {
  return BY_ID.get(id) ?? null;
}

export const BASE_BUILDING: BaseBuildingConfig = {
  shapes: SHAPES,
  tiers: TIERS,
  pieces: STRUCTURES.map((entry) => ({ id: entry.id, shape: entry.shape, tier: entry.tier, health: entry.health })),
  rules: RULES,
  // No camera pitch reaches the sim, so a 3 m snap lets a cursor at chest height reach both floor edges and wall tops.
  snapDistance: 3,
};

/** Stations a recipe can need, by piece id. */
export const STATIONS: ReadonlySet<string> = new Set(["campfire", "grinder", "flash_pot", "smelter"]);

/** Pieces a wrecked technician is rebuilt on instead of the beach; each is used up by it. */
export const BEDS: ReadonlySet<string> = new Set(["recharge_cradle"]);

/** A piece that holds items: how many stacks, how fast what it holds goes off (1 is as fast as carried), and whether it takes only perishables. */
export interface ContainerSpec {
  slots: number;
  spoil: number;
  foodOnly?: boolean;
}

/** Pieces that hold items: E opens them beside your own inventory. */
export const CONTAINERS: Readonly<Record<string, ContainerSpec>> = {
  storage_box: { slots: 15, spoil: 1 },
  // A quarter of the carried rate, so gel lasts four times as long (approx).
  cold_locker: { slots: 6, spoil: 0.25, foodOnly: true },
};
