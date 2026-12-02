import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

/** At the Green Spire's terminal, as the boss phases proof stands. */
const SPIRE = [669, 258, 0] as const;

// Summon the Hivemind, beat her, and make what only her trophy makes. Setup brings a level-100 technician, their
// points in health and melee (her bite takes 180), to the Green Spire with the Gamma tribute (the Clever, Hunter and
// Massive artifacts), a spear in hand, and what hive greaves take besides her trophy and flag; and turns the
// server's boss difficulty down to a thousandth of her health, so one spear finishes her. Play opens the terminal, pays the tribute, goes through the portal, wrecks her in her
// lair, takes the trophy, Hive Alloy and flag she leaves, then learns hive greaves and makes them round the trophy.
export default defineProof(game, {
  proves: ["boss.summon-arena-reward", "boss.unlocks-progression"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("onboarding.skip");
    s.command("cheat", { clock: 1800, xp: 10_000_000, spend: { health: 60, melee: 40 }, teleport: [...SPIRE], hiveStrength: 0.001 });
    s.command("cheat", { give: { shard_logic: 1, shard_tracker: 1, shard_bulk: 1, shard_swarm: 1, shard_torque: 1, salvage: 40, spear: 1 }, toHotbar: ["spear"] });
    s.wait(300);
    s.press("Digit1");
  },
  async play(p) {
    await p.expect((r) => r.atSpire === 1 && r.hive === 0 && r.hiveTrophies === 0, "at the spire with nothing summoned and no trophy");
    await p.hold("KeyE", { until: (r) => r.screen === 1, timeoutMs: 3000 });
    await p.act("summonBoss", { tier: "gamma" });
    await p.waitFor((r) => r.hive === 1, { timeoutMs: 3000, note: "the tribute is paid and the portal counts down" });
    await p.waitFor((r) => r.hive === 2 && r.inLair === 1, { timeoutMs: 40_000, note: "the portal takes the technician to her lair" });
    // Close in and strike, turning to her as she moves; in reach, stand and swing.
    for (let swing = 0; swing < 120 && (await p.probe()).hive === 2; swing += 1) {
      const now = await p.probe();
      await p.heading(now.hiveYaw);
      await p.hold(now.hiveDist > 3 ? ["KeyW", "mouse0"] : ["mouse0"], { ms: 250 });
    }
    await p.expect((r) => r.hive === 3, "she is wrecked");
    await p.expect((r) => r.hiveTrophies === 1 && r.alloy >= 20, "her trophy and Hive Alloy are in the bag");
    await p.act("learn", { schematicId: "hive_greaves" });
    await p.act("craft", { recipeId: "hive_greaves" });
    await p.waitFor((r) => r.hiveGear === 1, { timeoutMs: 15_000, note: "hive greaves are made round her trophy" });
    await p.expect((r) => r.hiveTrophies === 0, "the trophy went into them");
  },
});
