import type { Curve } from "@jgengine/core/progression/leveling";
import type { ComfortConfig } from "@jgengine/core/survival/bodyTemperature";
import type { VitalDef } from "@jgengine/core/stats/vitals";

/**
 * The technician, an android maintenance unit. Base values and per-point gains are set by hand; drain and
 * regen rates tuned by feel are marked "approx".
 */
export const TECHNICIAN = {
  health: 100,
  stamina: 100,
  oxygen: 100,
  food: 100,
  water: 100,
  weight: 100,
  torpor: 200,
  /** m/s walking; running is about 1.8x. */
  walkSpeed: 4.9,
  runMultiplier: 1.8,
  /** At or under this much health the technician is injured and slowed. */
  injuredAt: 30,
  injuredSpeed: 0.5,
  /** Seconds the hull seal holds under water from full (approx), and how far below the surface the head goes under. */
  breathSeconds: 45,
  headUnder: 1.4,
  /** Stamina per second while running (approx). */
  runStamina: 5,
  jumpStamina: 5,
  /** XP per gathering swing that took something (approx). */
  gatherXp: 0.4,
  /** XP for an upload (flat for now). A kill gives the bot's kill XP. */
  tameXp: 20,
  /** Coolant per top-up from a lake or the sea shallows (approx). */
  drink: 10,
} as const;

/** One levelable stat and what each point adds. */
export interface LevelStat {
  id: "health" | "stamina" | "oxygen" | "food" | "water" | "weight" | "melee" | "speed" | "fortitude" | "crafting";
  label: string;
  /** Added per point (absolute for pools, percentage points for melee/speed/crafting, fortitude points). */
  per: number;
  unit: "" | "%";
}

export const LEVEL_STATS: readonly LevelStat[] = [
  { id: "health", label: "Health", per: 10, unit: "" },
  { id: "stamina", label: "Stamina", per: 10, unit: "" },
  { id: "oxygen", label: "Seal", per: 20, unit: "" },
  { id: "food", label: "Charge", per: 10, unit: "" },
  { id: "water", label: "Coolant", per: 10, unit: "" },
  { id: "weight", label: "Weight", per: 10, unit: "" },
  { id: "melee", label: "Melee Damage", per: 5, unit: "%" },
  { id: "speed", label: "Movement Speed", per: 1.5, unit: "%" },
  { id: "fortitude", label: "Fortitude", per: 2, unit: "" },
  { id: "crafting", label: "Crafting Skill", per: 10, unit: "%" },
];

/** The vitals the HUD shows; running flat or running hot costs about 1 HP per 5 s, with discharge creeping up. */
export function technicianVitals(): VitalDef[] {
  return [
    { id: "health", max: TECHNICIAN.health, rate: 0.35, regenCost: [{ vital: "food", perPoint: 0.25 }] },
    { id: "stamina", max: TECHNICIAN.stamina, rate: 8, regenDelay: 1.2 },
    // The seal refills at the surface; under water the technician's tick drains it, and empty, shorting out takes health (approx).
    { id: "oxygen", max: TECHNICIAN.oxygen, rate: 10, regenDelay: 1, whenEmpty: [{ vital: "health", rate: -4 }], flags: [{ id: "drowning", when: "atMost", on: 0, off: 0.05 }] },
    { id: "food", max: TECHNICIAN.food, rate: -100 / 3000, whenEmpty: [{ vital: "health", rate: -0.2 }, { vital: "torpor", rate: 0.5 }], flags: [{ id: "hungry", when: "atMost", on: 0.1, off: 0.12 }, { id: "starving", when: "atMost", on: 0 , off: 0.01 }] },
    { id: "water", max: TECHNICIAN.water, rate: -100 / 2400, whenEmpty: [{ vital: "health", rate: -0.2 }, { vital: "torpor", rate: 0.5 }], flags: [{ id: "thirsty", when: "atMost", on: 0.1, off: 0.12 }, { id: "dehydrated", when: "atMost", on: 0, off: 0.01 }] },
    { id: "torpor", max: TECHNICIAN.torpor, start: 0, rate: -2, flags: [{ id: "unconscious", when: "atLeast", on: 1, off: 0.5 }] },
  ];
}

/** Freezing up burns charge, overheating boils off coolant; fortitude widens the band. Thresholds approx. */
export const COMFORT: ComfortConfig = {
  comfortC: [12, 32],
  bands: {
    comfortable: "comfortable",
    cold: [{ id: "cold", at: 0 }, { id: "freezing", at: 14 }],
    hot: [{ id: "hot", at: 0 }, { id: "scorching", at: 14 }],
  },
  drainPerDegree: 0.08,
  coldDrains: "food",
  heatDrains: "water",
  damageAfterC: 14,
  damagePerDegree: 0.2,
  fortitudeC: 0.5,
};

/**
 * Total XP to reach each level. Set point by point to level 30; past that the curve interpolates
 * between anchors.
 */
export const XP_TO_LEVEL: Curve = {
  kind: "piecewise",
  points: [
    [1, 0], [2, 5], [3, 20], [4, 40], [5, 70], [6, 120], [7, 190], [8, 270], [9, 360], [10, 450],
    [11, 550], [12, 660], [13, 780], [14, 910], [15, 1050], [16, 1200], [17, 1360], [18, 1530], [19, 1710], [20, 1900],
    [21, 2100], [22, 2310], [23, 2530], [24, 2760], [25, 3000], [26, 3250], [27, 3510], [28, 3780], [29, 4060], [30, 4350],
    [40, 7800], [50, 12250], [60, 17700], [73, 73000], [80, 184500], [90, 566358], [100, 1798538], [105, 4098538],
  ],
  round: "floor",
};

export const MAX_LEVEL = 105;

/** Schematic points granted on reaching each level. */
export function schematicPointsFor(level: number): number {
  if (level < 2) return 0;
  if (level < 10) return 8;
  if (level < 20) return 12;
  if (level < 30) return 16;
  if (level < 40) return 20;
  if (level < 50) return 24;
  if (level < 60) return 28;
  if (level < 73) return 40;
  if (level < 87) return 50;
  if (level < 99) return 60;
  return 70;
}

export const SCHEMATIC_POINTS: Curve = {
  kind: "steps",
  values: Array.from({ length: MAX_LEVEL + 1 }, (_, level) => schematicPointsFor(level)),
};
