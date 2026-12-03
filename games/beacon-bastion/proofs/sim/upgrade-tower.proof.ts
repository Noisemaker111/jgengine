import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { at, BEND, richTill, staff } from "./scenarios";

// A barista stands at the bend and the till is full. The player clicks her plot to open her card and presses U:
// she takes the next promotion on her ladder.
export default defineProof(game, {
  proves: ["td.upgrade-tower"],
  setup(s) {
    richTill(s);
    staff(s, "worker_barista", BEND);
  },
  async play(p) {
    await p.act("tower.build", at(...BEND));
    const card = await p.expect((r) => r.level === 1, "her card is open at level 1");
    await p.press("KeyU");
    await p.waitFor((r) => r.level === 2 && r.gold < card.gold, { timeoutMs: 20_000, note: "the promotion is paid for and she is level 2" });
  },
});
