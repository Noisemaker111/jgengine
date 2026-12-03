import { defineProof } from "@jgengine/core/suite/suiteProof";
import { game } from "../../src/pizza/game.config";
import { boxAndCarry, makeDelivery, makeFirstPie, walkToGoal } from "../pizza-route";

export default defineProof(game, {
  proves: ["open-world.vehicle-enter-drive"],
  async play(p) {
    await makeFirstPie(p);
    await boxAndCarry(p);
    const rack = await p.probe();
    await p.heading(Math.atan2(rack.bikeX - rack.x, rack.bikeZ - rack.z));
    await p.hold("KeyW", { until: (r) => r.bikeDistance >= 0 && r.bikeDistance < 1.8 });
    await p.act("pizza.bike");
    const mounted = await p.expect((r) => r.riding === 1 && r.stage === 7, "the courier boards the bike with the box intact");
    await walkToGoal(p);
    await p.expect((r) => r.riding === 1 && Math.hypot(r.x - mounted.x, r.z - mounted.z) > 6, "riding moves the real bike to the customer");
    await p.wait(500);
    await makeDelivery(p);
    await p.press("KeyF");
    await p.expect((r) => r.riding === 0 && r.delivered === 1, "the courier parks without settling a second order");
  },
});
