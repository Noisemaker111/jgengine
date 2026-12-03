import { defineProof } from "@jgengine/core/suite/suiteProof";
import { game } from "../../src/pizza/game.config";
import { location } from "../../src/pizza/runtime";
import { walkToGoal } from "../pizza-route";

export default defineProof(game, {
  state: "title",
  proves: ["tycoon.staff-upkeep"],
  async play(p) {
    await p.act("game.start");
    await p.expect((r) => r.cash === 3000 && r.delivered === 0 && r.staff === 0, "a fresh shop starts with no sales or staff");
    for (let number = 1; number <= 6; number++) {
      const from = await p.probe();
      if (from.z > 70) await walkToGoal(p, location("pizza-boardwalk-cut")!);
      await walkToGoal(p);
      if (number === 5) await p.act("pizza.stock");
      if (number === 6) {
        const before = await p.expect((r) => r.delivered === 5 && r.staffBookReach === 1, "five real payouts unlock the nearby rota");
        await p.act("pizza.staff.open");
        await p.act("pizza.staff.change", { kind: "hire", candidateId: "orin-bell", blocks: ["opening", "rush", "close"] });
        await p.expect((r) => r.staff === 1 && r.staffOnDuty === 1 && r.cash === before.cash - 750, "the roster signs Orin with a real fee");
        await p.act("pizza.staff.close");
      }
      await p.press("KeyE");
      await p.expect((r) => r.stage === 1, "accept the next real ticket");
      await walkToGoal(p);
      for (let prep = 0; prep < 4; prep++) await p.press("KeyE");
      await p.expect((r) => r.stage === 3 && r.toppings === 2, "finish the recipe by hand");
      await walkToGoal(p);
      await p.press("KeyE");
      await p.waitFor((r) => r.stage === 4 && r.ready === 1 && r.burned === 0, { timeoutMs: 12_000 });
      await p.press("KeyE");
      await p.expect((r) => r.stage === 5, "pull a correctly baked pizza");
      await walkToGoal(p);
      await p.press("KeyE");
      if (number === 6) {
        await p.waitFor((r) => r.staffBoxes === 1, { note: "Orin takes the real box from the rack", timeoutMs: 4_000 });
        await p.waitFor((r) => r.delivered === 6 && r.staffWorked === 1 && r.staffBoxes === 0, {
          note: "Orin reaches the door and closes the sixth sale",
          timeoutMs: 35_000,
        });
      } else {
        await p.expect((r) => r.stage === 6, "box the baked pizza at the pass");
        await walkToGoal(p);
        await p.press("KeyE");
        await p.expect((r) => r.stage === 7 && r.riding === 0, "walk away with the physical box");
        await walkToGoal(p);
        await p.press("KeyE");
        await p.expect((r) => r.delivered === number && r.receipt === 1 && r.paid > 0, "the customer pays once");
        await p.press("KeyE");
      }
    }
    await p.waitFor((r) => r.wages >= 200, { note: "the clock deducts a scheduled minute of wages", timeoutMs: 65_000 });
  },
});
