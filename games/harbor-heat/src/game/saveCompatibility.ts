import type { SaveBackend } from "@jgengine/core/save/saveStore";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import type { PersistConfig } from "@jgengine/core/game/defineGame";
import type { WorldSnapshot } from "@jgengine/core/runtime/worldSnapshot";
import { loadLegacySave } from "../../../shared/legacySave";

// Historical identifiers are a save-format compatibility contract, never product copy.
const LEGACY_IDS: Readonly<Record<string, string>> = {
  "hot_wheels": "borrowed_wheels",
  "jobs.hot_wheels": "jobs.borrowed_wheels",
  "obj_vcpd_sign": "obj_hhpd_sign",
  "pistol_vice": "pistol_harbor",
  "shop:ammunation": "shop:brine_arms",
  "shop_ammunation": "shop_brine_arms",
  "vest_kevlar": "vest_ballistic",
  "vice_stash": "harbor_stash",
  "ocean_drive": "mainsail_boulevard",
  "vcpd_station": "hhpd_station",
  "vice-dunes": "harbor-dunes",
  "vice-isle": "harbor-heat",
  "vice-isle-06": "harbor-heat-06",
  "vice-isle-cops": "harbor-heat-cops",
  "vice-isle-lots": "harbor-heat-lots",
  "vice-isle-setup": "harbor-heat-setup",
  "vice-palms": "harbor-palms",
  "vice.bestRace": "harbor.bestRace",
  "vice.bounty": "harbor.bounty",
  "vice.continue": "harbor.continue",
  "vice.convoyStage": "harbor.convoyStage",
  "vice.driving": "harbor.driving",
  "vice.garage": "harbor.garage",
  "vice.log": "harbor.log",
  "vice.mission": "harbor.mission",
  "vice.race": "harbor.race",
  "vice.safehouse": "harbor.safehouse",
  "vice.shop": "harbor.shop",
  "vice.slot": "harbor.slot",
  "vice.started": "harbor.started",
  "vice.stashes": "harbor.stashes",
  "vice.wanted": "harbor.wanted"
};

function translate(value: unknown): unknown {
  if (typeof value === "string") return LEGACY_IDS[value] ?? value;
  if (Array.isArray(value)) return value.map(translate);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [LEGACY_IDS[key] ?? key, translate(item)]));
}

/** Whole-world save version 2 renames content ids; a version-1 slot under the current key is translated on load. */
export const HARBOR_WORLD_SAVE: PersistConfig = {
  version: 2,
  migrate: (data) => {
    if (data === null || typeof data !== "object" || Array.isArray(data)) return data as WorldSnapshot;
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, translate(value)])) as unknown as WorldSnapshot;
  },
};

/** Prefer current saves; import an existing legacy slot once without changing its bytes. */
/** `backend` defaults to the one the world save writes through, where the older build kept its slot. */
export async function loadSavedProgress(ctx: GameContext, backend?: SaveBackend): Promise<boolean> {
  return loadLegacySave(ctx.game.save, backend, "jgengine:save:vice-isle", "jgengine:save:harbor-heat", LEGACY_IDS);
}
