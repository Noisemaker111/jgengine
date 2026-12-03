import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { lodestonePair } from "./scenarios";

export default defineProof(game, {
  proves: ["breeding.pair-mate"],
  setup: (s) => lodestonePair(s),
  async play(p) {
    await p.waitFor((r) => r.mating === 1, { timeoutMs: 5000, note: "the pair forges" });
    await p.waitFor((r) => r.eggs >= 1, { timeoutMs: 75_000, note: "a forged core drops" });
  },
});
