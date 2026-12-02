import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { BEND, hire } from "./scenarios";

// A new day opens with the wave card's first goal up: "Hire workers on the open plots, then open for business".
// The first step toward it, a barista hired at the bend, puts a worker on the street.
export default defineProof(game, {
  proves: ["onboarding.first-goal"],
  async play(p) {
    await p.expect((r) => r.phase === 1 && r.opening === 1 && r.towers === 0 && r.started === 0, "second 0: the opening goal is up and the street is empty");
    await hire(p, "worker_barista", BEND);
    await p.waitFor((r) => r.towers === 1, { timeoutMs: 20_000, note: "the barista clocks in on the plot" });
    await p.expect((r) => r.opening === 1, "the goal's next step, open for business, is still offered");
  },
});
