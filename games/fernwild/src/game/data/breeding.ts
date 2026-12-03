import type { BreedingSpecies, GrowthStage } from "../../engine-local/breeding/breeding";
import { pickWeighted } from "@jgengine/core/random/pick";

import type { TameStat } from "./species";

/** "h:mm" or "Nd h:mm" forging times, in seconds. */
function time(text: string): number {
  const match = /^(?:(\d+)d )?(\d+):(\d\d)$/.exec(text);
  if (match === null) throw new Error(`forging time ${text}`);
  return Number(match[1] ?? 0) * 86_400 + Number(match[2]) * 3600 + Number(match[3]) * 60;
}

/** The pairing interval for every species here: 18 to 48 hours. */
const COOLDOWN = [time("18:00"), time("48:00")] as const;
/** A pair forges after about a minute of standing together (approximate). */
const MATE_SECONDS = 60;

type Row = [incubation: readonly [number, number] | null, carry: string, maturation: string];

/**
 * The forging table for each species here: the core's curing range in °C (null when the cathode builds its
 * newbuild in its own chassis instead of dropping a core), curing or in-chassis build time and total build time at
 * default speeds. Coilcobra and Siphon are sterile; Ticklet and Choir Drone do not forge.
 */
const ROWS: Readonly<Record<string, Row>> = {
  mowbot: [[22, 30], "0:49", "15:25"],
  lodestone: [[20, 28], "1:59", "1d 13:02"],
  craneback: [null, "9:55", "2d 00:43"],
  ripsaw: [[26, 32], "1:39", "1d 22:17"],
  bulldozaur: [[22, 28], "2:29", "1d 22:17"],
  platebacker: [[22, 28], "2:46", "2d 03:26"],
  sirenhorn: [[24, 28], "1:25", "1d 02:27"],
  antennelk: [null, "6:06", "2d 23:13"],
  watchwing: [[29, 32], "1:39", "1d 13:02"],
  scrapper: [[32, 34], "4:59", "3d 20:35"],
  sparkspitter: [[28, 32], "1:08", "21:02"],
  ramjack: [[24, 28], "1:25", "1d 02:27"],
  frostbyte: [null, "4:10", "2d 00:43"],
  hulkloader: [null, "7:56", "3d 10:18"],
  shrikebot: [[20, 28], "1:59", "1d 22:17"],
  liftape: [null, "6:36", "3d 05:09"],
  coilsheep: [null, "4:10", "2d 00:43"],
  rootkit: [null, "4:10", "2d 00:43"],
  echo: [[28, 32], "1:08", "21:02"],
  thermite: [[16, 20], "2:37", "2d 00:43"],
  homer: [[12, 13.5], "2:56", "2d 06:27"],
  rollgrinder: [null, "4:57", "2d 09:52"],
  clawmaul: [[26, 32], "1:39", "1d 22:17"],
  rhinodrill: [null, "3:58", "2d 09:52"],
  timberjack: [null, "7:56", "3d 10:18"],
  warhorn: [[32, 34], "4:59", "7d 17:11"],
  fangsaw: [null, "4:10", "2d 00:43"],
  tuxbot: [[22, 30], "1:30", "1d 04:03"],
  smogrhino: [[22, 28], "2:29", "1d 22:17"],
  mirrorcat: [null, "4:10", "2d 00:43"],
  ironbear: [null, "3:58", "1d 22:17"],
  puckbot: [[24, 28], "0:49", "15:25"],
  bumperbot: [[16, 20], "2:37", "2d 00:43"],
  klepto: [[24, 32], "0:49", "21:02"],
  highrise: [null, "7:56", "3d 20:35"],
  pistonmare: [null, "7:56", "1d 22:17"],
  zipstrider: [[24, 28], "1:25", "1d 02:27"],
  sawbeaver: [null, "7:56", "2d 13:43"],
  hivedrone: [[4, 12], "1:25", "1d 01:01"],
  heatsink: [[30, 34], "2:29", "1d 22:17"],
  snapjaw: [[29, 35], "1:59", "1d 13:02"],
  arcwire: [[30, 34], "2:29", "1d 22:17"],
  springtoad: [[0, 50], "4:59", "1d 13:02"],
  lampjaw: [[0, 50], "4:59", "1d 13:02"],
  riptide: [[29, 35], "1:59", "1d 22:17"],
  railcrawler: [[18, 22], "2:29", "2d 03:26"],
  stingvolt: [[12, 16], "1:59", "1d 13:02"],
  wallcrawler: [[29, 35], "1:59", "1d 13:02"],
  hoover: [[28, 31], "4:59", "3d 20:35"],
  pylon: [[26, 29], "4:59", "3d 20:35"],
  switchback: [[24, 28], "1:25", "1d 22:17"],
};

/** The °C range a core of this species cures in, or null when the cathode builds the newbuild in its chassis instead. */
export function incubationBand(species: string): readonly [number, number] | null {
  return ROWS[species]?.[0] ?? null;
}

/** How a species forges, or null for one that cannot. A pair must stand within two chassis widths and a bit (approximate). */
export function breedingOf(species: string, radius: number): BreedingSpecies | null {
  const row = ROWS[species];
  if (row === undefined) return null;
  const [incubation, carry, maturation] = row;
  return {
    egg: incubation === null ? null : { incubation: { all: [{ gte: ["temperature", incubation[0]] }, { lte: ["temperature", incubation[1]] }] }, healthSeconds: EGG_HEALTH_SECONDS },
    carrySeconds: time(carry),
    maturationSeconds: time(maturation),
    mateSeconds: MATE_SECONDS,
    mateRange: radius * 2 + 2,
    cooldownSeconds: COOLDOWN,
  };
}

/** Build stages as shares of the build time: a newbuild for 10%, half-built for 40%, finished for the last 50%. */
export const BREEDING_STAGES: readonly GrowthStage[] = [
  { id: "baby", share: 0.1 },
  { id: "juvenile", share: 0.4 },
  { id: "adolescent", share: 0.5 },
];

/** Chance of two and of three newbuilds when a pair forges. */
export const MULTIPLES = { twins: 0.1, triplets: 0.02 } as const;

/** The odds for one pairing: one newbuild, sometimes two or three. */
export function litterOf(rng: () => number): number {
  const single = 1 - MULTIPLES.twins - MULTIPLES.triplets;
  return pickWeighted(rng, [1, 2, 3], (count) => (count === 1 ? single : count === 2 ? MULTIPLES.twins : MULTIPLES.triplets)) ?? 1;
}

/** The calibration interval: a newbuild asks for care every 8 hours. */
export const CARE_INTERVAL = time("8:00");
/** What a newbuild asks for: a tune-up, a walk, or a feed of its favourite charge. */
export const CARE_KINDS = ["cuddle", "walk", "feed"] as const;
/** Metres a newbuild must follow you for a walk (approximate). */
export const WALK_METRES = 30;
/** Full calibration raises every stat but stamina, seal and speed by 20%. */
export const IMPRINT_BONUS = 0.2;
export const IMPRINTED_STATS: readonly TameStat[] = ["health", "food", "weight", "melee"];
/** A core out of its temperature survives this long (approximate). */
export const EGG_HEALTH_SECONDS = 600;
/** Mutations: three rolls at 2.5%, each a glitch worth two more levels in one stat. */
export const MUTATIONS = { rolls: 3, chance: 0.025, amount: 2 } as const;
/** How big a newbuild is next to its parents; it builds to full size as it finishes (approximate). */
export const NEWBORN_SIZE = 0.25;
