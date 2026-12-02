/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import type { HardwareModelId } from "@llmville/game/infrastructure/catalog";

import { hardwareTint } from "../../infrastructure/hardwareTint";
import { Icon } from "../../ui/kit";

/** The card's tier-tinted chip glyph, centred in a dark tile. */
export function GpuModelPreview({ hardwareModelId, size = 64 }: { hardwareModelId: HardwareModelId; size?: number }) {
  return <RuneView width={size} height={size} radius={8} fill="#0f172acc" border={{ width: 1, color: "#ffffff1a" }} clip justify="center" items="center">
    <Icon name="cpu" size={Math.round(size * 0.55)} color={hardwareTint(hardwareModelId)} />
  </RuneView>;
}
