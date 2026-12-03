import type { GameContext, GameLoop } from "@jgengine/core/shell/gameKit.draw";

import { openKeepTitle } from "./game/menu";
import { beaconSave, keepForNewRun, newestKeep, saveToSlot } from "./game/save";
import { DIFFICULTY_IDS, type DifficultyId } from "./game/campaign";
import { gamePhase } from "@jgengine/core/game/gamePhase";
import { defineRebindCommand } from "@jgengine/core/game/gameFlow";

import { focusMenu } from "./game/ui/menu/menuFocus";
import { keepProfile } from "./game/thumbs";
import { arrive, openKeep, startNewDay } from "./game/travel";
import { setupWorld } from "./game/world/setup";

interface NewDayInput {
  slot?: string;
  difficulty?: string;
  mode?: string;
  commander?: string | null;
}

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
    // The Controls settings' rebind, the engine's own command.
    defineRebindCommand(ctx);
    // The title's New Day: the Commission screen's Open button and an empty street's card start a career here.
    ctx.game.commands.define<NewDayInput | undefined>("menu.start", {
      validate: (state, input) => {
        if (gamePhase(state) !== "menu") return { reason: "no-menu" };
        return (input?.slot ?? keepForNewRun()) === null ? { reason: "no-street", message: "No street free" } : null;
      },
      apply: (state, input) => {
        const difficulty = DIFFICULTY_IDS.includes(input?.difficulty as DifficultyId) ? (input!.difficulty as DifficultyId) : "fulltime";
        const commander = typeof input?.commander === "string" && input.commander.trim() !== "" ? input.commander.trim() : null;
        void startNewDay(state, input?.slot ?? keepForNewRun()!, { difficulty, mode: input?.mode === "overtime" ? "overtime" : "day", commander });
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

