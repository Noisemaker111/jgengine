import type { GameContext, GameLoop } from "@jgengine/core/shell/gameKit.draw";

import { openKeepTitle } from "./game/menu";
import { beaconSave, newestKeep, saveToSlot } from "./game/save";
import { rebindAction } from "@jgengine/core/game/controlGate";
import type { ActionCodes } from "@jgengine/core/input/actionBindings";

import { focusMenu } from "./game/ui/menu/menuFocus";
import { keepProfile } from "./game/thumbs";
import { arrive, openKeep } from "./game/travel";
import { setupWorld } from "./game/world/setup";

export const loop: GameLoop<GameContext> = {
  onInit(ctx) {
    setupWorld(ctx);
    // Boot to the keep's title: the world stands behind it, the clock does not run.
    openKeepTitle(ctx);
    // A district trip rebuilt the game: pick the career back up on the new map.
    void arrive(ctx);
    // The menu states a capture host reaches: hold the keep, then stand in front of it.
    ctx.game.commands.define("menu.commander", {
      apply: (state, input) => {
        const value = (input as { commander?: string } | undefined)?.commander;
        keepProfile.commander = typeof value === "string" && value.length > 0 ? value : null;
        return state;
      },
    });
    ctx.game.commands.define("menu.save", {
      apply: (state) => {
        void saveToSlot(state, beaconSave(state).slot());
        return state;
      },
    });
    ctx.game.commands.define("menu.title", {
      apply: (state) => {
        openKeepTitle(state);
        focusMenu(null);
        return state;
      },
    });
    ctx.game.commands.define("menu.keeps", {
      apply: (state) => {
        openKeepTitle(state);
        focusMenu("keeps");
        return state;
      },
    });
    // The title's Continue: the newest kept day, on its own map.
    ctx.game.commands.define("menu.continue", {
      validate: () => (newestKeep() === null ? { reason: "no-save", message: "No street kept yet" } : null),
      apply: (state) => {
        void openKeep(state, newestKeep()!);
        return state;
      },
    });
    // The Controls settings: bind an action to new keys (null restores the game's own).
    ctx.game.commands.define<{ action: string; codes: ActionCodes | null }>("settings.rebind", {
      apply: (state, input) => {
        rebindAction(state, input.action, input.codes);
        return state;
      },
    });
    ctx.game.commands.define("menu.new", {
      apply: (state) => {
        openKeepTitle(state);
        focusMenu("new");
        return state;
      },
    });
  },
  onNewPlayer() {},
};

