import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

/** A stocked technician: the hotbar and the inventory draw game-icons.net item icons. */
export default defineFlow(game, {
  browser: true,
  async run(f) {
    await f.waitFor((p) => p.creatures > 0, { timeoutMs: 60000 });
    await f.command("cheat", {
      give: { stone_pick: 1, stone_hatchet: 1, spear: 1, torch: 1, foil: 40, timber: 20, stone: 30, flint: 12, filament: 50, salvage: 6, glowpod: 15, biogel: 4, gel_ration: 3, drain_spike: 5, coolant_flask: 1, campfire: 1, foil_wall: 4, thermal_vest: 1 },
      toHotbar: ["stone_pick", "stone_hatchet", "spear", "torch", "glowpod", "gel_ration"],
    });
    await f.wait(800);
    await f.shot("fernwild-icons-hotbar");
    await f.press("KeyI");
    await f.wait(800);
    await f.shot("fernwild-icons-inventory");
  },
});
