import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// Herds come back. Setup waits for the beach herd by the technician's start, then clears every wild
// bot (an admin wipe). Play leaves, stays away out of sight for the four-minute refill, and
// walks back to find the beach repopulated.
export default defineProof(game, {
  proves: ["spawns.respawn-population"],
  setup(s) {
    s.waitFor((p) => p.wildNear >= 2, { timeoutMs: 20_000 });
    s.command("cheat", { destroyWild: true });
  },
  async play(p) {
    await p.expect((r) => r.wildNear === 0, "the beach is empty");
    const start = await p.probe();
    await p.hold("KeyW", { ms: 20_000 });
    await p.wait(250_000);
    await p.heading(Math.PI);
    await p.hold("KeyW", { ms: 1000 });
    await p.heading(Math.PI / 2);
    await p.hold("KeyW", { until: (r) => r.x >= start.x - 12, timeoutMs: 35_000 });
    await p.waitFor((r) => r.wildNear >= 2, { timeoutMs: 20_000, note: "the beach herd has come back" });
  },
});
