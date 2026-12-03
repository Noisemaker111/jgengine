import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// A placed recharge cradle is where the technician is rebuilt after being wrecked, once. Setup places one, walks the technician
// forty metres off and wakes a wild Scrapper beside them. Play stands there until the Scrapper wrecks them: they are rebuilt on
// the cradle, and the cradle is used up.
export default defineProof(game, {
  proves: ["survival.respawn-point"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("cheat", { give: { recharge_cradle: 1 }, toHotbar: ["recharge_cradle"] });
    s.press("Digit1");
    s.hold("mouse0", { until: (p) => p.bags > 0, ms: 80, timeoutMs: 3000 });
    s.command("cheat", { turn: Math.PI });
    s.hold("KeyW", { until: (p) => Math.hypot(p.x - p.bagX, p.z - p.bagZ) > 40, timeoutMs: 20_000 });
    s.command("cheat", { summon: { species: "scrapper", level: 60, distance: 4 } });
  },
  async play(p) {
    const start = await p.probe();
    await p.expect((r) => r.bags === 1 && Math.hypot(r.x - r.bagX, r.z - r.bagZ) > 40, "the cradle stands forty metres behind, a wild Scrapper in front");
    await p.waitFor((r) => r.bags === 0, { timeoutMs: 60_000, note: "the Scrapper wrecks the technician" });
    await p.expect((r) => Math.hypot(r.x - start.bagX, r.z - start.bagZ) < 1.5, "they are rebuilt on the recharge cradle");
    await p.expect((r) => r.health === r.healthMax, "with full health");
  },
});
