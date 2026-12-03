import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { BEND, browserStorage, hire } from "./scenarios";

// A barista is hired at the bend and the day is saved to its street. Quitting and opening the game again lands
// on the title over an empty town; Continue opens the kept street with the barista still at work.
export default defineProof(game, {
  proves: ["save.continue"],
  setup() {
    browserStorage();
  },
  async play(p) {
    await p.expect((r) => r.towers === 0, "an empty street");
    await hire(p, "worker_barista", BEND);
    await p.waitFor((r) => r.towers === 1, { timeoutMs: 20_000, note: "the barista clocks in" });
    await p.act("run.pause");
    await p.act("menu.save");
    await p.restart("title");
    await p.expect((r) => r.phase === 0 && r.towers === 0, "a new session opens on the title, the street behind it empty");
    await p.act("menu.continue");
    await p.waitFor((r) => r.phase === 1 && r.towers === 1, { timeoutMs: 10_000, note: "Continue opens the kept street with the barista on it" });
  },
});
