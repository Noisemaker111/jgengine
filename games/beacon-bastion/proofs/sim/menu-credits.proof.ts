import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// The game boots to the title. Its Credits verb shows the credits; starting a day leaves the title for the street.
export default defineProof(game, {
  proves: ["menu.start-and-credits"],
  state: "title",
  async play(p) {
    await p.expect((r) => r.phase === 0 && r.menu === 0, "the title, on its main screen");
    await p.act("menu.pane", { pane: "credits" });
    await p.expect((r) => r.menu === 2, "the credits show");
    await p.act("run.begin");
    await p.waitFor((r) => r.phase === 1 && r.opening === 1, { timeoutMs: 5000, note: "the day starts: the street is open for hiring" });
    await p.expect((r) => r.menu === 0, "the title's credits closed with it");
  },
});
