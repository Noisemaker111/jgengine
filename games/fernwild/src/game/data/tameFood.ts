import { createDoseTable } from "../../engine-local/stats/doseTable";
import type { VitalDose } from "@jgengine/core/stats/vitals";

const meal = (food: number): readonly VitalDose[] => [{ vital: "food", amount: food }];

/**
 * What an uploaded bot's charge meter gains from each item it draws from its own inventory, by diet, most
 * preferred first (biogel 50, pods 20 to 30; approximate). The same dose table shape as an upload diet.
 */
export const TAME_DIET = createDoseTable({
  scavenger: { prime_biogel: meal(50), biogel: meal(50), gel_ration: meal(50) },
  grazer: { glowpod: meal(30), rustpod: meal(20), cobaltpod: meal(20), amberpod: meal(20) },
});

/** A finished bot empties a full charge meter in about three hours (approximate). */
export const TAME_FOOD_DRAIN_SECONDS = 10_800;
/**
 * A newbuild draws faster while small: R x (1 - maturation) a second, on top of the finished rate. R here
 * empties a newbuild's full charge in about 40 minutes (approximate). A newbuild starts with a tenth.
 */
export const BABY_FOOD_DRAIN_SECONDS = 2400;
export const NEWBORN_FOOD = 0.1;
/** An uploaded bot running flat loses this share of its max health a second (approximate). */
export const STARVE_HEALTH_SHARE = 0.01;
