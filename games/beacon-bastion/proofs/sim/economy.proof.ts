import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { BEND, CORNER, keyFor, staff } from "./scenarios";

// A barista and a farmer already stand at the bend; the till is what the opening cash left. Playing wave 1,
// every gadget they take down pays scrap into the till, and the till buys the next hire.
export default defineProof(game, {
  proves: ["td.economy"],
  setup(s) {
    staff(s, "worker_barista", BEND);
    staff(s, "worker_farmer", CORNER);
  },
  async play(p) {
    const start = await p.expect((r) => r.bounty === 0 && r.started === 0, "no scrap pay yet, the street not open");
    await p.act("wave.send");
    const paid = await p.waitFor((r) => r.bounty > 0 && r.gold > start.gold, { timeoutMs: 120_000, note: "kills pay scrap into the till" });
    await p.press(keyFor("worker_plumber"));
    await p.waitFor((r) => r.gold >= 65, { timeoutMs: 120_000, note: "enough cash for a plumber" });
    await p.act("tower.build", { point: [6, 0, 14] });
    await p.waitFor((r) => r.towers === 3 && r.bounty >= paid.bounty, { timeoutMs: 30_000, note: "the kill pay bought a third worker" });
  },
});
