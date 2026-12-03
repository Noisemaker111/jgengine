import type { VitalLink } from "@jgengine/core/stats/vitals";

/**
 * What a cave's air does to whoever stands in it: a shift to the temperature they feel, and vital rates a
 * second on top of their own. Each is an area that doses its occupants; the technician's tick adds them in.
 */
export interface CaveHazard {
  label: string;
  /** The notice on walking in. */
  warning: string;
  /** Degrees added to the ambient temperature inside. */
  temperatureC?: number;
  /** Per-second changes to the occupant's vitals. */
  rates?: readonly VitalLink[];
}

/** The island's hostile caves: the Mire Vault's foul air, the Furnace Shaft's heat, the Frost Vault's cold (strengths approx). */
export const CAVE_HAZARDS: Readonly<Record<string, CaveHazard>> = {
  cave_mire_vault: {
    label: "Swamp gas",
    warning: "Swamp gas: it eats at your seals. Get through fast.",
    rates: [
      { vital: "oxygen", rate: -5 },
      { vital: "health", rate: -0.5 },
    ],
  },
  cave_furnace_shaft: { label: "Searing heat", warning: "The air is searing. Top up your coolant, and do not linger.", temperatureC: 28 },
  cave_frost_vault: { label: "Bitter cold", warning: "Bitter cold. Wear thermal gear or keep moving.", temperatureC: -30 },
};
