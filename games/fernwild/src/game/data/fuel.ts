import { createDoseTable } from "../../engine-local/stats/doseTable";
import type { VitalDose } from "@jgengine/core/stats/vitals";

const burns = (seconds: number): readonly VitalDose[] => [{ vital: "fuel", amount: seconds }];

/**
 * What each fuel gives a station that burns, in seconds of burning, in the order it is reached for (campfire,
 * flash pot and smelter: scrap timber lasts longest, foil is kindling; seconds approx). A station with a row
 * here burns: its fire is a fuel meter that drains a second a second, and while it is empty the station
 * cooks nothing and warms nobody.
 */
export const FUEL = createDoseTable({
  campfire: { timber: burns(30), foil: burns(7.5), spark_grit: burns(60) },
  flash_pot: { timber: burns(30), foil: burns(7.5), spark_grit: burns(60) },
  // A forge needs real fire: foil burns too fast to smelt on.
  smelter: { timber: burns(30), spark_grit: burns(60) },
});

/** The most fuel a fire holds, seconds. */
export const FUEL_MAX = 3600;
