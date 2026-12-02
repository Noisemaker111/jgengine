import type { NewGameState } from "@jgengine/core/game/newGame";

/** ARK's fresh technician: washed up with empty hands and pockets, knowing only the level-1 schematics. */
export const START: NewGameState = {
  cash: {},
  kit: [],
  unlocked: ["stone_pick", "torch"],
  pieces: [],
  running: [],
};
