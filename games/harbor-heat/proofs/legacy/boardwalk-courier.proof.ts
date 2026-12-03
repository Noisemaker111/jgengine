import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

export default defineProof(game, {
  state: "title",
  proves: ["save.continue", "open-world.jobs-pay"],
  async play(p) {
    await p.expect((r) => r.atTitle === 1 && r.canContinue === 0, "a fresh title has no run to continue");
    await p.act("game.start");
    const start = await p.expect(
      (r) => r.atTitle === 0 && r.courierRunning === 0 && r.delivered === 0 && r.courierDistance >= 0 && r.courierDistance < 9,
      "the new courier starts at dispatch without a parcel or any deliveries",
    );
    await p.heading(Math.PI);
    await p.hold(["KeyW", "ShiftLeft"], { until: (r) => r.z <= -56, timeoutMs: 15000 });
    await p.heading(Math.PI / 2);
    await p.hold("KeyW", { until: (r) => r.cash > start.cash, timeoutMs: 5000 });
    const stash = await p.expect((r) => r.cash > start.cash, "the boardwalk stash adds cash before the courier job");
    await p.heading(-Math.PI / 2);
    await p.hold("KeyW", { until: (r) => r.x <= start.x, timeoutMs: 5000 });
    await p.heading(0);
    await p.hold(["KeyW", "ShiftLeft"], { until: (r) => r.courierDistance >= 0 && r.courierDistance < 7, timeoutMs: 15000 });
    await p.press("KeyE");
    const parcel = await p.expect(
      (r) => r.courierRunning === 1 && r.courierRoute === 0 && r.courierRemaining > 60 && r.courierDistance > 50,
      "dispatch opens the first Boardwalk job and starts its deadline",
    );
    await p.heading(Math.atan2(parcel.courierX - parcel.x, parcel.courierZ - parcel.z));
    await p.hold("KeyW", { ms: 4000 });
    await p.act("session.pause", { paused: true });
    const checkpoint = await p.expect(
      (r) => r.paused === 1 && r.courierRunning === 1 && r.courierDistance < parcel.courierDistance - 15
        && r.courierRemaining < parcel.courierRemaining - 3 && r.cash === stash.cash,
      "walking toward the tower advances the job clock and position, without paying early",
    );
    await p.act("session.save");
    await p.restart("title");
    await p.expect((r) => r.atTitle === 1 && r.canContinue === 1, "the new session boots to the title with a default save loaded");
    await p.act("game.start");
    const resumed = await p.expect(
      (r) => r.atTitle === 0 && r.paused === 0 && r.courierRunning === 1 && r.courierRoute === checkpoint.courierRoute
        && Math.abs(r.courierRemaining - checkpoint.courierRemaining) < 0.25
        && Math.hypot(r.x - checkpoint.x, r.z - checkpoint.z) < 0.5 && r.cash === checkpoint.cash,
      "resuming the default save keeps the parcel, elapsed deadline, stash earnings and mid-route position",
    );
    await p.heading(Math.atan2(resumed.courierX - resumed.x, resumed.courierZ - resumed.z));
    await p.hold("KeyW", { until: (r) => r.courierDistance >= 0 && r.courierDistance < 7, timeoutMs: 15000 });
    await p.press("KeyE");
    const handoff = await p.expect(
      (r) => r.courierRunning === 1 && r.runnerDistance > 3.5 && r.cash === checkpoint.cash,
      "the parcel snatcher appears at handoff and the job still has not paid",
    );
    await p.heading(Math.atan2(handoff.runnerX - handoff.x, handoff.runnerZ - handoff.z));
    await p.hold(["KeyW", "ShiftLeft"], { ms: 7000 });
    await p.expect(
      (r) => r.courierWon === 1 && r.delivered === 1 && r.runnerDistance === -1,
      "catching the snatcher closes the Boardwalk job with a winning receipt",
    );
    await p.expect(
      (r) => r.courierReward > 250 && r.cash - checkpoint.cash === r.courierReward,
      "the Boardwalk contract pays its base fare and time bonus into the wallet exactly once",
    );
  },
});
