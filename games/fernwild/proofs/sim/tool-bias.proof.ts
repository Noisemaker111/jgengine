import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

export default defineProof(game, {
  proves: ["harvest.tool-bias"],
  setup(s) {
    s.waitFor((p) => p.treeDist >= 0, { timeoutMs: 60_000 });
    s.command("cheat", { give: { stone_hatchet: 1 }, toHotbar: ["stone_hatchet"] });
  },
  async play(p) {
    const start = await p.probe();
    await p.heading(start.treeYaw);
    await p.hold("KeyW", { until: (r) => r.aimStrike === 1, ms: 100, timeoutMs: 30_000 });
    const atTree = await p.probe();
    await p.hold("mouse0", { ms: 3000 });
    const fist = await p.probe();
    await p.press("Digit1");
    await p.hold("mouse0", { ms: 3000 });
    const fistTimber = fist.timber - atTree.timber;
    const fistFoil = fist.foil - atTree.foil;
    await p.expect(
      (r) => fistFoil > fistTimber && r.timber - fist.timber > fistTimber && r.timber - fist.timber > r.foil - fist.foil,
      "a fist gets foil from the cable tree, a hatchet gets scrap timber",
    );
  },
});
