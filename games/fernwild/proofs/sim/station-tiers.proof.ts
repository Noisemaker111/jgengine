import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// Spark Grit is ground at a Grinder: the bare inventory can't make it, a placed one can.
export default defineProof(game, {
  proves: ["crafting.station-tiers"],
  setup(s) {
    s.command("onboarding.skip");
    s.command("cheat", { xp: 2000, give: { flint: 4, stone: 2, grinder: 1 }, toHotbar: ["grinder"] });
    // Onto open sand, clear of the mast palm by the spawn.
    s.hold("KeyD", { ms: 700 });
  },
  async play(p) {
    await p.act("learn", { schematicId: "spark_grit" });
    const before = await p.probe();
    await p.act("craft", { recipeId: "spark_grit" });
    await p.wait(4000);
    await p.expect((r) => r.crafted === before.crafted, "with no grinder nearby, spark_grit doesn't craft");
    await p.press("Digit1");
    await p.waitFor((r) => r.ghost === 1, { timeoutMs: 3000, note: "a grinder ghost" });
    await p.hold("mouse0", { until: (r) => r.structures === 1, ms: 80, timeoutMs: 3000 });
    await p.act("craft", { recipeId: "spark_grit" });
    await p.waitFor((r) => r.crafted > before.crafted, { timeoutMs: 15_000, note: "beside a placed grinder, spark_grit crafts" });
  },
});
