import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { lodestoneDown } from "./scenarios";

/** The fastest any bot's discharge wears off, a second (0.3 at level 1, 0.5 at level 30). */
const FASTEST_DRAIN = 0.5;

// A lodestone partway uploaded, five raw biogel of the seven it needs at normal upload speed. Play gives it one
// last drain spike and then nothing: it stays down while that discharge and what it already had wear off, only
// then reboots wild, and the upload is gone.
export default defineProof(game, {
  proves: ["taming.wake-loses"],
  setup(s) {
    lodestoneDown(s, { biogel: 5, drain_spike: 1 });
    s.command("giveCreature", { inventoryId: "inventory", slot: s.probe().foodSlot });
    const drainSlot = s.ctx.player.inventory.state("inventory").slots.findIndex((stack) => stack?.itemId === "drain_spike");
    s.command("giveCreature", { inventoryId: "inventory", slot: drainSlot });
    s.waitFor((p) => p.tameProgress > 0, { timeoutMs: 20_000 });
    s.command("cheat", { tamingSpeed: 1 });
    // Let the shutdown's full discharge wear down until the drain spike has room to show.
    const full = s.probe().aimedTorpor;
    s.waitFor((p) => p.aimedTorpor < full - 50, { timeoutMs: 300_000 });
  },
  async play(p) {
    await p.expect((r) => r.aimedDown === 1 && r.tameProgress > 0, "down and partway uploaded");
    const start = await p.probe();
    await p.act("feedDrain", { itemId: "drain_spike" });
    await p.act("closeCreature", {});
    // Everything it has to wear off: the discharge it holds and the drain spike still taking effect.
    const earliest = start.clock + (start.aimedTorpor + 40) / FASTEST_DRAIN;
    await p.waitFor((r) => r.tameProgress >= 50, { timeoutMs: 400_000, note: "it draws its way past halfway" });
    await p.waitFor((r) => r.down === 0, { timeoutMs: 1_200_000, note: "its discharge wears off and it reboots" });
    await p.expect((r) => r.clock >= earliest, `it stayed down until its discharge was spent (not before ${Math.round(earliest)} s)`);
    await p.expect((r) => r.awakeProgress === 0 && r.tamed === 0, "wild again, the upload gone");
  },
});
