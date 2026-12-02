import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { keep } from "../../src/game/keep";

// A town with attention to spare (setup), so the day runs on with nobody hired. Opening for business brings
// wave 1's earbuds and phones; the waves then roll in on their own clock, each a little sturdier than the last
// and with heavier tech in the mix, up to the server rack at wave 6.
export default defineProof(game, {
  proves: ["td.waves-escalate"],
  setup(s) {
    keep.of(s.ctx).set("keep.lives", 100_000);
  },
  async play(p) {
    await p.expect((r) => r.started === 0 && r.toughest === 0, "the street not open, no tech yet");
    await p.act("wave.send");
    const first = await p.waitFor((r) => r.wave === 1 && r.toughest > 0, { timeoutMs: 30_000, note: "wave 1's tech is on the street" });
    const third = await p.waitFor((r) => r.wave >= 3 && r.toughest > first.toughest, { timeoutMs: 600_000, note: "a later wave fields sturdier tech than wave 1" });
    await p.waitFor((r) => r.wave >= 6 && r.toughest > third.toughest, { timeoutMs: 900_000, note: "by wave 6 the server rack outweighs everything before it" });
  },
});
