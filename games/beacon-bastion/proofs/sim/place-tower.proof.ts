import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { BEND, CORNER, hire } from "./scenarios";

// The opening till hires a barista at the bend and a farmer on the corner. Opening for business sends the
// first earbuds and phones down the road, and the crew lands hits on them as they pass.
export default defineProof(game, {
  proves: ["td.place-tower"],
  async play(p) {
    await p.expect((r) => r.towers === 0 && r.creeps === 0, "an empty street");
    await hire(p, "worker_barista", BEND);
    await hire(p, "worker_farmer", CORNER);
    await p.waitFor((r) => r.towers === 2, { timeoutMs: 20_000, note: "both workers clock in" });
    await p.act("wave.send");
    await p.waitFor((r) => r.creeps > 0, { timeoutMs: 20_000, note: "wave 1 rolls onto the street" });
    await p.waitFor((r) => r.hurt > 0 || r.bounty > 0, { timeoutMs: 60_000, note: "the crew's throws land: tech in range takes damage" });
  },
});
