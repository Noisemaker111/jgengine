import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { lodestoneDown } from "./scenarios";

export default defineProof(game, {
  proves: ["taming.keep-under"],
  setup(s) {
    lodestoneDown(s, { drain_spike: 5 });
    // A drain spike into the shut-down lodestone's inventory, where the feed button takes it from.
    const slot = s.ctx.player.inventory.state("inventory").slots.findIndex((stack) => stack?.itemId === "drain_spike");
    s.command("giveCreature", { inventoryId: "inventory", slot });
    // Shut down it sits at full discharge; let it wear off until a dose has room to show.
    const full = s.probe().aimedTorpor;
    s.waitFor((p) => p.aimedTorpor < full - 25, { timeoutMs: 120_000 });
  },
  async play(p) {
    const before = (await p.probe()).aimedTorpor;
    await p.act("feedDrain", { itemId: "drain_spike" });
    await p.waitFor((r) => r.aimedTorpor > before + 5, { timeoutMs: 20_000, note: "the drain spike raises its discharge" });
  },
});
