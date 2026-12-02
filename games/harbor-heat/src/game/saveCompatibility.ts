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

const OLD_TEXT: readonly (readonly [RegExp, string])[] = [
  [/\bHot Wheels\b/g, "Borrowed Wheels"],
  [/\bDowntown Vice\b/g, "Downtown Lantern"],
  [/\bDowntown Crown\b/g, "Downtown Lantern"],
  [/\bAmmu-Isle\b/g, "Brine Arms"],
  [/\bKevlar Vest\b/g, "Ballistic Vest"],
  [/\bMarco Vance\b/g, "Marco Dellaro"],
  [/\bMarlin Prop\b/g, "Petrel Prop"],
  [/\bSunbeam Cab\b/g, "Dayglow Cab"],
  [/\bBandolero\b/g, "Dockhand"],
  [/\bMarlin\b/g, "Halyard"],
  [/\bVerve\b/g, "Flick"],
  [/\bVagabond\b/g, "Ridgeback"],
  [/\bMainsail Marlins\b/g, "Mainsail Gulls"],
  [/\bSlow Burn on Ocean Drive\b/g, "Slow Burn on Mainsail"],
];

/** Player-visible text only: never run this on an id or a key. */
export const migrateText = (text: string): string => OLD_TEXT.reduce((out, [from, to]) => out.replace(from, to), text);

const renamed = (id: string): string => (Object.hasOwn(LEGACY_IDS, id) ? LEGACY_IDS[id]! : id);

function put(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Translate renamed content ids in values and object keys. A modern key wins over an old one; text is never touched. */
export function migrateIds(value: unknown): unknown {
  if (typeof value === "string") return renamed(value);
  if (Array.isArray(value)) return value.map(migrateIds);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  const entries = Object.entries(value);
  for (const [key, item] of entries) if (renamed(key) === key) put(out, key, migrateIds(item));
  for (const [key, item] of entries) if (renamed(key) !== key && !Object.hasOwn(out, renamed(key))) put(out, renamed(key), migrateIds(item));
  return out;
}

/** The cash journal's refs are content ids; account owners and reasons stay as they are. */
export function migrateJournal(section: unknown): unknown {
  if (section === null || typeof section !== "object") return section;
  const journal = section as { entries?: unknown };
  if (!Array.isArray(journal.entries)) return section;
  const entries = journal.entries.map((entry) =>
    entry !== null && typeof entry === "object" && typeof (entry as { ref?: unknown }).ref === "string"
      ? { ...entry, ref: renamed((entry as { ref: string }).ref) }
      : entry,
  );
  return { ...journal, entries };
}

function migrateWorldState(state: unknown): unknown {
  const migrated = migrateIds(state) as { log?: unknown } | null;
  if (migrated === null || typeof migrated !== "object" || !Array.isArray(migrated.log)) return migrated;
  const log = migrated.log.map((entry) =>
    entry !== null && typeof entry === "object" && typeof (entry as { text?: unknown }).text === "string"
      ? { ...entry, text: migrateText((entry as { text: string }).text) }
      : entry,
  );
  return { ...migrated, log };
}

/** The engine keeps game stores as [key, value] rows; rename keys, keep a modern row over a legacy one, and rewrite only the city log's text. */
function migrateStoreRows(rows: unknown): unknown {
  if (!Array.isArray(rows)) return rows;
  const modern = new Set<string>();
  for (const row of rows) if (Array.isArray(row) && typeof row[0] === "string" && renamed(row[0]) === row[0]) modern.add(row[0]);
  const kept: unknown[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== "string") {
      kept.push(migrateIds(row));
      continue;
    }
    const key = renamed(row[0]);
    if (key !== row[0] && modern.has(key)) continue;
    kept.push([key, key === "harbor.world" ? migrateWorldState(row[1]) : migrateIds(row[1])]);
  }
  return kept;
}

/** Whole-world save version 2 renames content; a version-1 slot under the current key is translated on load. */
export const HARBOR_WORLD_SAVE: PersistConfig = {
  version: 2,
  migrate: (data) => {
    if (data === null || typeof data !== "object" || Array.isArray(data)) return data as WorldSnapshot;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) put(out, key, key === "store" ? migrateStoreRows(value) : migrateIds(value));
    return out as unknown as WorldSnapshot;
  },
};

const LEGACY_ID_TABLE: Readonly<Record<string, string>> = Object.assign(Object.create(null) as Record<string, string>, LEGACY_IDS);

/** Prefer current saves; import an existing legacy slot once without changing its bytes. */
/** `backend` defaults to the one the world save writes through, where the older build kept its slot. */
export async function loadSavedProgress(ctx: GameContext, backend?: SaveBackend): Promise<boolean> {
  return loadLegacySave(ctx.game.save, backend, "jgengine:save:vice-isle", "jgengine:save:harbor-heat", LEGACY_ID_TABLE);
}
