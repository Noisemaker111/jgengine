import { openTitle } from "@jgengine/core/game/gameFlow";
import { gamePhase, setGamePhase } from "@jgengine/core/game/gamePhase";
import type { GameContext } from "@jgengine/core/runtime/gameContext";

import { refreshBeaconSlots, withdrawKeep } from "./save";
import { menuFocus } from "./ui/menu/menuFocus";
import { restartDefense } from "./world/setup";

/** Boot into the keep with the defense already standing behind the title, and the clock stopped. */
export function openKeepTitle(ctx: GameContext): void {
  openTitle(ctx);
  void refreshBeaconSlots(ctx);
}

/** The title's backdrop is the standing keep; a new run clears it and hands control back. */
export function beginRun(ctx: GameContext): void {
  menuFocus.id = null;
  restartDefense(ctx);
  ctx.time.play();
  setGamePhase(ctx, "playing");
}

/** Hand control to a run already standing in the world (a loaded keep) without restarting it. */
export function enterRun(ctx: GameContext): void {
  menuFocus.id = null;
  ctx.time.play();
  setGamePhase(ctx, "playing");
}

export function pauseRun(ctx: GameContext): void {
  if (gamePhase(ctx) !== "playing") return;
  ctx.time.pause();
  setGamePhase(ctx, "paused");
}

export function resumeRun(ctx: GameContext): void {
  if (gamePhase(ctx) !== "paused") return;
  menuFocus.id = null;
  ctx.time.play();
  setGamePhase(ctx, "playing");
}

/** Keep the defense on disk, then stand in front of it. */
export async function withdrawToTitle(ctx: GameContext, _slot: string): Promise<void> {
  await withdrawKeep(ctx);
  openKeepTitle(ctx);
}

