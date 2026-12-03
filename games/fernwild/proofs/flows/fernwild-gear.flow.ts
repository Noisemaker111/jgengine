import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

/** The inventory's centre pane: a thermal set in the bag, then worn in its five slots around the technician. */
export default defineFlow(game, {
  browser: true,
  async run(f) {
    await f.waitFor((p) => p.creatures > 0, { timeoutMs: 60000 });
    await f.command("cheat", { give: { thermal_hood: 1, thermal_vest: 1, thermal_leggings: 1, thermal_gloves: 1, thermal_boots: 1, foil: 30, filament: 40, stone: 12, stone_pick: 1 } });
    await f.press("KeyI");
    await f.wait(1500);
    await f.shot("gear-in-bag");
    await f.command("cheat", { wear: ["thermal_hood", "thermal_vest", "thermal_leggings", "thermal_gloves", "thermal_boots"] });
    await f.wait(1200);
    await f.shot("gear-worn");
  },
});
