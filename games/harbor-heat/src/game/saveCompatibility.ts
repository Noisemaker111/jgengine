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

const OLD_DISPLAY: readonly (readonly [RegExp, string])[] = [
  [/Hot Wheels/g, "Borrowed Wheels"],
  [/Downtown Vice/g, "Downtown Lantern"],
  [/Ammu-Isle/g, "Brine Arms"],
  [/Kevlar Vest/g, "Ballistic Vest"],
  [/Marco Vance/g, "Marco Dellaro"],
  [/Marlin Prop/g, "Petrel Prop"],
  [/Sunbeam Cab/g, "Dayglow Cab"],
  [/\bBandolero\b/g, "Brawler"],
  [/\bMarlin\b/g, "Halyard"],
  [/\bVerve\b/g, "Flick"],
  [/\bVagabond\b/g, "Ridgeback"],
  [/Mainsail Marlins/g, "Mainsail Gulls"],
  [/Slow Burn on Ocean Drive/g, "Slow Burn on Mainsail"],
];

const renamed = (id: string): string => (Object.hasOwn(LEGACY_IDS, id) ? LEGACY_IDS[id]! : id);

/** Translate renamed content ids (keys and values) and the old display names saved inside log and message text. A modern key wins over an old one. */
export function migrateIds(value: unknown): unknown {
  if (typeof value === "string") return OLD_DISPLAY.reduce((text, [from, to]) => text.replace(from, to), renamed(value));
  if (Array.isArray(value)) return value.map(migrateIds);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  const entries = Object.entries(value);
  for (const [key, item] of entries) if (renamed(key) === key) out[key] = migrateIds(item);
  for (const [key, item] of entries) if (renamed(key) !== key && !Object.hasOwn(out, renamed(key))) out[renamed(key)] = migrateIds(item);
  return out;
}

/** Whole-world save version 2 renames content; a version-1 slot under the current key is translated on load. */
export const HARBOR_WORLD_SAVE: PersistConfig = {
  version: 2,
  migrate: (data) => {
    if (data === null || typeof data !== "object" || Array.isArray(data)) return data as WorldSnapshot;
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, migrateIds(value)])) as unknown as WorldSnapshot;
  },
};

/** Prefer current saves; import an existing legacy slot once without changing its bytes. */
/** `backend` defaults to the one the world save writes through, where the older build kept its slot. */
export async function loadSavedProgress(ctx: GameContext, backend?: SaveBackend): Promise<boolean> {
  return loadLegacySave(ctx.game.save, backend, "jgengine:save:vice-isle", "jgengine:save:harbor-heat", LEGACY_IDS);
}
