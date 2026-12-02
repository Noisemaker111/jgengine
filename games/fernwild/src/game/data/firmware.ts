import type { RecipeDef } from "@jgengine/core/crafting/recipe";
import type { VitalDose } from "@jgengine/core/stats/vitals";

/**
 * Firmware: five tiers, each flashed in a flash pot from a core of its size. A bot uploads about 5x faster
 * on its preferred tier (or any higher one) than on raw biogel or pods, with the best effectiveness; a lower
 * tier is worse than plain charge (0.66x). Each recipe's other inputs are pods, gel and filament (approximate).
 */

export const FIRMWARE_TIERS = ["basic", "simple", "regular", "superior", "exceptional"] as const;
export type FirmwareTier = (typeof FIRMWARE_TIERS)[number];

/** Core sizes, smallest first; each tier's firmware needs one core of the matching size. */
export const EGG_SIZES = ["xs", "s", "m", "l", "xl"] as const;
export type EggSize = (typeof EGG_SIZES)[number];

export const EGG_LABEL: Readonly<Record<EggSize, string>> = { xs: "Extra Small Core", s: "Small Core", m: "Medium Core", l: "Large Core", xl: "Extra Large Core" };
export const FIRMWARE_LABEL: Readonly<Record<FirmwareTier, string>> = { basic: "Basic Firmware", simple: "Simple Firmware", regular: "Regular Firmware", superior: "Superior Firmware", exceptional: "Exceptional Firmware" };

export const eggItem = (size: EggSize): string => `egg_${size}`;
export const firmwareItem = (tier: FirmwareTier): string => `firmware_${tier}`;

/** Named preferred tiers; every other species is placed by its discharge (how big a chassis it is). */
const PREFERRED: Readonly<Record<string, FirmwareTier>> = {
  mowbot: "basic", sparkspitter: "basic", sirenhorn: "basic", craneback: "basic",
  lodestone: "simple", bulldozaur: "simple", ramjack: "simple", switchback: "simple",
  thermite: "regular", ripsaw: "regular", watchwing: "regular", platebacker: "regular", fangsaw: "regular",
  homer: "superior", frostbyte: "superior", timberjack: "superior", clawmaul: "superior",
  scrapper: "exceptional", warhorn: "exceptional", mirrorcat: "exceptional", wallcrawler: "exceptional",
};

/** The tier a species uploads best on (and every tier above it). */
export function preferredFirmware(species: string, torpor: number): FirmwareTier {
  const named = PREFERRED[species];
  if (named !== undefined) return named;
  if (torpor < 150) return "basic";
  if (torpor < 300) return "simple";
  if (torpor < 700) return "regular";
  if (torpor < 1500) return "superior";
  return "exceptional";
}

/** The core a species sheds, by chassis size (radius in metres). */
export function eggSizeFor(radius: number): EggSize {
  if (radius < 0.6) return "xs";
  if (radius < 0.9) return "s";
  if (radius < 1.4) return "m";
  if (radius < 2.2) return "l";
  return "xl";
}

/** Each dose of `doses` scaled by vital: the plain charge's affinity, belly and ineffectiveness, times these. */
const scaled = (doses: readonly VitalDose[], by: Readonly<Record<string, number>>): VitalDose[] =>
  doses.map((dose) => ({ ...dose, amount: dose.amount * (by[dose.vital] ?? 1) }));

/**
 * A species' foods with firmware added in order: its preferred tier first, then the tiers above it,
 * then its own foods, then the tiers below (which it takes only when nothing better is carried).
 * `baseline` is the plain charge the firmware is measured against (raw biogel or glowpods): its tier and up
 * give four times the affinity and draw down in 80% of the time at a third of the ineffectiveness (about
 * five times the speed); a lower tier gives less affinity than plain charge and costs more.
 */
export function withFirmware(foods: Readonly<Record<string, readonly VitalDose[]>>, baseline: string, preferred: FirmwareTier): Record<string, readonly VitalDose[]> {
  const base = foods[baseline] ?? Object.values(foods)[0];
  if (base === undefined) return { ...foods };
  const good = scaled(base, { affinity: 4, belly: 0.8, ineffectiveness: 1 / 3 });
  const poor = scaled(base, { affinity: 1 / 1.3, belly: 1.15, ineffectiveness: 5 / 3 });
  const at = FIRMWARE_TIERS.indexOf(preferred);
  const above = FIRMWARE_TIERS.slice(at).map((tier) => [firmwareItem(tier), good] as const);
  const below = FIRMWARE_TIERS.slice(0, at).reverse().map((tier) => [firmwareItem(tier), poor] as const);
  return { ...Object.fromEntries(above), ...foods, ...Object.fromEntries(below) };
}

/** Flash-pot recipes, one per tier: a core plus pods, gel and filament (approx). */
const RECIPE_INPUTS: Readonly<Record<FirmwareTier, Record<string, number>>> = {
  basic: { glowpod: 5, rustpod: 10, amberpod: 10, gel_ration: 1, filament: 5 },
  simple: { glowpod: 5, gel_ration: 1, filament: 10 },
  regular: { cobaltpod: 10, gel_ration: 2, filament: 10 },
  superior: { gel_ration: 3, prime_biogel: 1, filament: 15 },
  exceptional: { glowpod: 10, prime_biogel: 2, filament: 20 },
};

/** 30 seconds a firmware in a lit pot. Firmware needs no schematic: the flash pot knows every recipe. */
export const FIRMWARE_RECIPES: readonly RecipeDef[] = FIRMWARE_TIERS.map((tier, index) => ({
  id: `cook_${firmwareItem(tier)}`,
  inputs: [{ itemId: eggItem(EGG_SIZES[index]!), count: 1 }, ...Object.entries(RECIPE_INPUTS[tier]).map(([itemId, count]) => ({ itemId, count }))],
  outputs: [{ itemId: firmwareItem(tier), count: 1 }],
  seconds: 30,
  station: "flash_pot",
  stationRange: 4,
  category: "flash_pot",
}));

/** A wild cathode core-shedder drops a spare core about this often (game seconds, approx). */
export const EGG_LAY_SECONDS = 600;
/** Cores lying near one bot before it stops shedding more. */
export const EGGS_NEARBY_CAP = 2;
