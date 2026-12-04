import type { GameContext } from "@jgengine/core/runtime/gameContext";

import { keep } from "./keep";
import { session } from "./session";

/**
 * Onboarding as it happens: the first time each twist shows up on the street, one notice says what
 * it is and which worker answers it. Each tip shows once per day.
 */
export const TIPS = {
  distracted: "On their phone! A Teacher snaps them back",
  flyer: "Drones fly: Farmers reach them",
  camera: "Spotted! Take the camera down first",
  overheat: "Running hot: send a Firefighter",
  wet: "Soaked tech: Electricians hit ×2.5",
  boost: "Router boosting: take it out first",
  parcel: "Parcel on a plot: click to sign",
  update: "Updating: burst it before it armors",
} as const;

/** Notices pushed under this key are the moments the HUD raises as a banner: headline, then one line after a newline. */
export const BANNER_KEY = "banner";

export type TipId = keyof typeof TIPS;

/** Show a tip once per day. */
export function tip(ctx: GameContext, id: TipId): void {
  if (session.tipsShown.has(id)) return;
  session.tipsShown.add(id);
  ctx.game.notices.push({ text: TIPS[id], ttlMs: 6000 });
}

/** The opening goal, one verb at a time, until the street opens for business. */
export const OPENING_GOAL = ["Hire a worker", "Open for business"] as const;

/** The step between the two: a trade is picked and waits for a plot. */
export const PLACE_GOAL = "Place on a glowing plot";

/** Which opening step is up (1 hire, 2 open for business), or 0 once the street is open. */
export function openingStep(ctx: GameContext): 0 | 1 | 2 {
  const world = keep.of(ctx);
  if (world.fact("keep.wave_started") === true) return 0;
  return world.instances().length === 0 ? 1 : 2;
}
