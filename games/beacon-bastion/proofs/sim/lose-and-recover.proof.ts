import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { keep } from "../../src/game/keep";
import { BEND, staff } from "./scenarios";

// The town is down to its last bit of attention with one barista on the street. Opening for business, a gadget
// gets through and the day is lost. The end-of-day card's "Clock in again" opens a new day: the town is focused
// again, and the cost is the day itself, its crew and its waves; the street starts over from wave 1, empty.
export default defineProof(game, {
  proves: ["failure.lose-and-recover"],
  setup(s) {
    staff(s, "worker_barista", BEND);
    keep.of(s.ctx).set("keep.lives", 1);
  },
  async play(p) {
    await p.expect((r) => r.towers === 1 && r.lives === 1 && r.ended === 0, "one worker on the street and one point of attention left");
    await p.act("wave.send");
    await p.waitFor((r) => r.fallen === 1 && r.ended === 1, { timeoutMs: 300_000, note: "tech gets through and the day is lost" });
    await p.act("legacy.choose", { boon: null });
    await p.expect((r) => r.ended === 0 && r.phase === 1 && r.lives > 1, "a new day: back on the street with the town focused");
    await p.expect((r) => r.towers === 0 && r.started === 0 && r.wave === 1, "the cost: the lost day's crew and waves are gone, back to wave 1 on an empty street");
  },
});
