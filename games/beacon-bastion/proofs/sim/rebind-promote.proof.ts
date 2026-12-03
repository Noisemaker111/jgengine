import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { at, BEND, richTill, staff } from "./scenarios";

// A barista stands at the bend and the till is full. The player pauses, opens Settings and moves Promote from U
// to J (the Controls row runs `settings.rebind`, as this proof does). Back at work with her card open, J promotes her, and U no longer does anything.
export default defineProof(game, {
  proves: ["settings.controls"],
  setup(s) {
    richTill(s);
    staff(s, "worker_barista", BEND);
  },
  async play(p) {
    await p.act("run.pause");
    await p.act("menu.pane", { pane: "settings" });
    await p.expect((r) => r.phase === 2 && r.menu === 1, "the pause shows Settings");
    await p.act("settings.rebind", { action: "upgradeTower", codes: ["KeyJ"] });
    await p.act("run.resume");
    await p.expect((r) => r.phase === 1 && r.menu === 0, "back at work, the menu closed");
    await p.act("tower.build", at(...BEND));
    await p.expect((r) => r.level === 1, "her card is open at level 1");
    let freed = "";
    await p.press("KeyU").catch((error: unknown) => {
      freed = String(error);
    });
    await p.expect((r) => /bound to no action/.test(freed) && r.level === 1, "U promotes nobody now: it is bound to nothing");
    await p.press("KeyJ");
    await p.waitFor((r) => r.level === 2, { timeoutMs: 5000, note: "J promotes her" });
  },
});
