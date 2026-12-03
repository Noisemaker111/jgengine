import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// Nobody hired: the street opens for business and every gadget walks into the town hall. Each one that gets
// through costs attention span, and when the town's attention runs out the day is lost.
export default defineProof(game, {
  proves: ["td.leak-lose"],
  async play(p) {
    const start = await p.expect((r) => r.towers === 0 && r.lives > 0 && r.fallen === 0, "an empty street, the town focused");
    await p.act("wave.send");
    await p.waitFor((r) => r.lives < start.lives, { timeoutMs: 120_000, note: "tech reaches the town hall and attention drops" });
    await p.waitFor((r) => r.lives <= 0 && r.fallen === 1 && r.ended === 1, { timeoutMs: 1_200_000, note: "attention runs out and the day is lost" });
  },
});
