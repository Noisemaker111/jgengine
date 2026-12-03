import { defineProof } from "@jgengine/core/suite/suiteProof";
import { game } from "../../src/pizza/game.config";
import { boxAndCarry, makeDelivery, makeFirstPie } from "../pizza-route";

export default defineProof(game, {
  state: "title",
  proves: ["open-world.jobs-pay", "onboarding.first-goal", "save.continue"],
  async play(p) {
    await p.expect((r) => r.atTitle === 1 && r.canContinue === 0, "a new game has no previous pizza shop");
    await p.act("game.start");
    await makeFirstPie(p);
    await boxAndCarry(p);
    await p.act("pizza.pause");
    const checkpoint = await p.expect((r) => r.playing === 0 && r.stage === 7 && r.remaining > 0, "a real delivery is saved on pause");
    await p.restart("title");
    await p.waitFor((r) => r.atTitle === 1 && r.canContinue === 1, { timeoutMs: 2000 });
    await p.act("pizza.continue");
    await p.expect((r) => r.playing === 1 && r.stage === 7 && r.cash === checkpoint.cash &&
      Math.abs(r.remaining - checkpoint.remaining) < 0.21 && Math.hypot(r.x - checkpoint.x, r.z - checkpoint.z) < 0.3,
      "Continue restores the box, cash, clock and courier position without awarding a payout");
    await makeDelivery(p);
  },
});
