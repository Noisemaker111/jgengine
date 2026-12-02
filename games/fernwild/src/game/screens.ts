import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";

/** Which full-screen technician panel is open: ARK's inventory (with crafting and stats), the schematic list, the logbook of creatures and notes, a creature's inventory, a storage container's, or the Green Spire's terminal. */
export type TechnicianScreen = "inventory" | "schematics" | "logbook" | "creature" | "storage" | "spire";

const open = perContext((_ctx: GameContext) => ({ screen: null as TechnicianScreen | null }));

export function openScreen(ctx: GameContext): TechnicianScreen | null {
  return open(ctx).screen;
}

export function toggleScreen(ctx: GameContext, screen: TechnicianScreen | null): void {
  const state = open(ctx);
  state.screen = state.screen === screen ? null : screen;
  ctx.touch();
}

export function setScreen(ctx: GameContext, screen: TechnicianScreen | null): void {
  open(ctx).screen = screen;
  ctx.touch();
}

const detail = perContext((_ctx: GameContext) => ({ on: false }));

/** ARK's extended HUD (H): the numbers under each vital icon. */
export function extendedHud(ctx: GameContext): boolean {
  return detail(ctx).on;
}

export function toggleExtendedHud(ctx: GameContext): void {
  const state = detail(ctx);
  state.on = !state.on;
  ctx.touch();
}
