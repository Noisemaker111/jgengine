import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { BEND, hire } from "./scenarios";

// A new day opens with the wave card's first goal up, one step at a time: "Hire a worker", then "open for
// business". The first step, a barista hired at the bend, puts a worker on the street and moves the card on.
export default defineProof(game, {
  proves: ["onboarding.first-goal"],
  async play(p) {
    await p.expect((r) => r.phase === 1 && r.opening === 1 && r.goal === 1 && r.towers === 0 && r.started === 0, "second 0: the goal's first step, hire a worker, is up and the street is empty");
    await hire(p, "worker_barista", BEND);
    await p.waitFor((r) => r.towers === 1, { timeoutMs: 20_000, note: "the barista clocks in on the plot" });
    await p.expect((r) => r.goal === 2 && r.opening === 1, "the card moved to the goal's next step, open for business");
  },
});
