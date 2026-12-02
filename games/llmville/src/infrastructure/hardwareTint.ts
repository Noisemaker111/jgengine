import { getHardwareDefinition, type HardwareCategory } from "@llmville/game/infrastructure/catalog";

import { C } from "../ui/theme";

const CATEGORY_TINT: Record<HardwareCategory, string> = {
  consumer: C.cream,
  datacenter: C.teal,
  accelerator: C.amber,
  rack_scale: C.coral,
  appliance: C.muted,
};

/** The colour a hardware part is drawn in wherever the UI shows it: one hue per tier. */
export function hardwareTint(hardwareModelId: string): string {
  return CATEGORY_TINT[getHardwareDefinition(hardwareModelId).category];
}
