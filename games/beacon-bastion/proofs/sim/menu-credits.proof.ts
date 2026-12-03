import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// The game boots to the title. Its Credits verb shows the credits; its New Day verb opens the new-career screen,
// where the player picks Overtime and opens the street: the title gives way to the street, on that shift.
export default defineProof(game, {
  proves: ["menu.start-and-credits"],
  state: "title",
  async play(p) {
    await p.expect((r) => r.phase === 0 && r.menu === 0, "the title, on its main screen");
    await p.act("menu.pane", { pane: "credits" });
    await p.expect((r) => r.menu === 2, "the credits show");
    await p.act("menu.pane", { pane: "new" });
    await p.expect((r) => r.menu === 3 && r.difficulty !== 2, "New Day: the new-career screen, not yet on Overtime");
    await p.act("menu.start", { difficulty: "overtime", mode: "day" });
    await p.waitFor((r) => r.phase === 1 && r.opening === 1, { timeoutMs: 5000, note: "the day starts: the street is open for hiring" });
    await p.expect((r) => r.menu === 0 && r.difficulty === 2, "the title closed with it, and the career works the shift picked");
  },
});
