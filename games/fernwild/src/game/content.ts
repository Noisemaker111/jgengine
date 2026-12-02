import type { GameContextEntityEntry, GameContextItemEntry } from "@jgengine/core/runtime/gameContext";

import { ITEMS } from "./data/items";
import { SPECIES } from "./data/species";
import { MAX_LEVEL, TECHNICIAN } from "./data/technician";

/** Every entity by catalog id: the technician and each species. A creature's body stays where it falls, for harvesting. */
const entities: Record<string, GameContextEntityEntry> = {
  player: {
    role: "player",
    stats: { health: { max: TECHNICIAN.health }, level: { max: MAX_LEVEL }, xp: { max: 5 } },
    receive: { damage: { order: ["health"] } },
    // The game handles a technician's death (body left where they fell, a wake on the beach); the entity stays.
    onDeath: { keep: true },
    movement: { poses: ["standing", "running", "crouch"], walkSpeed: TECHNICIAN.walkSpeed },
  },
  ...Object.fromEntries(
    Object.values(SPECIES).map((def): [string, GameContextEntityEntry] => [
      def.id,
      {
        role: "npc",
        stats: { health: { max: def.health.base } },
        receive: { damage: { order: ["health"] } },
        onDeath: { keep: true },
        movement: { walkSpeed: def.walk },
      },
    ]),
  ),
};

/** Every item answers its hotbar key: the technician system's "hotbar" use equips or eats it. */
const items: Record<string, GameContextItemEntry> = Object.fromEntries(ITEMS.map((item) => [item.id, { use: "hotbar" }]));

export const content = {
  entityById: (id: string) => entities[id] ?? null,
  itemById: (id: string) => items[id] ?? null,
};
