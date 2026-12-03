import { evalCurve, type Curve } from "@jgengine/core/progression/leveling";
import { createDoseTable } from "../../engine-local/stats/doseTable";
import type { VitalDef, VitalDose } from "@jgengine/core/stats/vitals";

/**
 * Shutdown uploading as a body of meters. Discharge fills from hits and darts, wears off, and shuts the
 * bot down when full. While it is down it draws from its inventory whenever its belly is empty: each
 * item fills affinity (the upload), fills the belly for as long as it takes to draw down, and adds
 * ineffectiveness. Affinity full is the upload, at effectiveness 1 / (1 + ineffectiveness). Discharge wearing
 * off first reboots it and the upload is lost. Every number is a meter, a dose or a curve below.
 */

/** The levels the upload tables are written at: a wild bot's first level and its last. */
const LOW = 1;
const HIGH = 30;

/** A table value: `low` at level 1, `high` at level 30, straight lines between. */
function grows(low: number, high: number): Curve {
  return { kind: "piecewise", points: [[LOW, low], [HIGH, high]] };
}

/** A species' upload: its discharge at a level, the affinity an upload takes at a level, and its foods, most preferred first. */
export interface TamingDef {
  torpor: Curve;
  affinity: Curve;
  foods: Readonly<Record<string, readonly VitalDose[]>>;
  /** Uploaded while running, by hand-feeding it whenever it is low, never by shutting it down (passive uploads). */
  awake?: boolean;
}

/**
 * Passive uploads on the island: walk up while it is low on charge and hand it something it likes, wait for it
 * to draw it down, and feed it again; any hit scares it and the upload so far is lost.
 */
export const AWAKE_TAMES: ReadonlySet<string> = new Set(["coilsheep", "puckbot", "bumperbot", "pistonmare", "sawbeaver", "liftape"]);

/**
 * One food: the affinity it gives (in the species' plain charge, so raw biogel is 1 for a scavenger), the
 * seconds the belly takes to draw it down (the time to the next feed), and the ineffectiveness it adds.
 */
export function food(affinity: number, digestSeconds: number, ineffectiveness = 0.03): readonly VitalDose[] {
  return [
    { vital: "affinity", amount: affinity },
    { vital: "belly", amount: digestSeconds },
    { vital: "ineffectiveness", amount: ineffectiveness },
  ];
}

/** A species' table: discharge at level 1 and per level, plain-charge feeds an upload takes at levels 1 and 30, and its foods. */
export function tamingTable(torpor: { base: number; perLevel: number }, meals: readonly [number, number], foods: Readonly<Record<string, readonly VitalDose[]>>): TamingDef {
  return { torpor: grows(torpor.base, torpor.base + torpor.perLevel * (HIGH - LOW)), affinity: grows(meals[0], meals[1]), foods };
}

/** Shut-down discharge drain: 0.3 a second at level 1, 0.5 at level 30. */
export const TORPOR_DRAIN: Curve = grows(0.3, 0.5);

/** Ineffectiveness a hit adds per share of max health taken while down: 2. */
export const HIT_INEFFECTIVENESS = 2;

/** Share of the affinity an upload takes, lost a second while a shut-down bot has nothing it will draw. */
export const STARVE_LOSS = 0.001;

/** The longest anything can hold a bot still, seconds: a second bola tops it up, never past this. */
const HOLD_MAX = 30;

/** It reboots once discharge wears down to this share of full. */
export const WAKES_AT = 0.002;

/** The body a bot is uploaded through, at its level: the meters above, the flags it raises. */
export function tamingBody(def: TamingDef, level: number): VitalDef[] {
  const affinity = Math.max(1e-6, evalCurve(def.affinity, level));
  return [
    { id: "torpor", max: evalCurve(def.torpor, level), start: 0, rate: -evalCurve(TORPOR_DRAIN, level), flags: [{ id: "unconscious", when: "atLeast", on: 1, off: WAKES_AT }] },
    // The belly holds seconds of draw and empties one a second (the upload-speed multiplier scales it).
    { id: "belly", max: 1e6, start: 0, rate: -1 },
    { id: "affinity", max: affinity, start: 0, flags: [{ id: "tamed", when: "atLeast", on: 1 }] },
    { id: "ineffectiveness", max: 1e6, start: 0 },
    // Seconds a bola or a trap still holds it still; they wear off one a second.
    { id: "held", max: HOLD_MAX, start: 0, rate: -1 },
  ];
}

/** Upload effectiveness from the ineffectiveness an upload gathered: 1 clean, falling with every feed and hit. */
export function effectivenessOf(ineffectiveness: number): number {
  return 1 / (1 + Math.max(0, ineffectiveness));
}

/** Force-fed to a bot that is down: discharge over the seconds it releases. Pods are the cheap version of each. */
export const DRAIN_DOSES = createDoseTable(
  {
    any: {
      drainpod: [{ vital: "torpor", amount: 8, seconds: 3 }],
      drain_spike: [{ vital: "torpor", amount: 40, seconds: 16 }],
      joltpod: [{ vital: "torpor", amount: -7.5, seconds: 3 }],
      jumpstart: [{ vital: "torpor", amount: -40, seconds: 3 }],
    },
  },
  { fallback: "any" },
);

/** Bonus levels: half the wild level, scaled by upload effectiveness, floored. */
export function bonusLevels(level: number, effectiveness: number): number {
  return Math.floor((level * effectiveness) / 2);
}
