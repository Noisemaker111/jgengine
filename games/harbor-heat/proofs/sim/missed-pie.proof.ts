import { defineProof } from "@jgengine/core/suite/suiteProof";
import { game } from "../../src/pizza/game.config";
import { boxAndCarry, makeDelivery, makeFirstPie } from "../pizza-route";

export default defineProof(game, {
  proves: ["failure.lose-and-recover"],
  async play(p) {
    await makeFirstPie(p);
    await p.waitFor((r) => r.burned === 1, { timeoutMs: 18000 });
    await p.waitFor((r) => r.failed === 1 && r.receipt === 1 && r.paid === 0 && r.cash === 3000 && r.rating === 1,
      { timeoutMs: 120000 });
    await p.press("KeyE");
    await makeFirstPie(p);
    await boxAndCarry(p);
    await makeDelivery(p, 3000, 2.5);
  },
});
