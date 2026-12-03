import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// A Coilsheep uploads passively: no club, no drain spikes. Walk up while it is low on charge, hand it a
// pod with E, wait for it to draw it down, and again, until it is yours, running the whole time.
export default defineProof(game, {
  proves: ["taming.passive-feed"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("cheat", { give: { glowpod: 100 }, tamingSpeed: 20, summon: { species: "coilsheep", level: 1, distance: 2.5 } });
    s.wait(300);
  },
  async play(p) {
    const start = await p.probe();
    await p.press("KeyE");
    await p.waitFor((r) => r.tameProgress > 0, { timeoutMs: 2000, note: "it took the first pod from the hand" });
    // It grazes on between pods: keep up with it, face it, and offer again.
    for (let meal = 0; meal < 120 && (await p.probe()).tamed === start.tamed; meal += 1) {
      await p.expect((r) => r.screen === 0, "no shutdown: no inventory to open, it stays running");
      await p.heading((await p.probe()).coilsheepYaw);
      if ((await p.probe()).coilsheepDist > 2.2) await p.hold("KeyW", { until: (r) => r.coilsheepDist <= 2.2, ms: 100, timeoutMs: 3000 });
      await p.heading((await p.probe()).coilsheepYaw);
      await p.press("KeyE");
      await p.wait(300);
    }
    const end = await p.probe();
    await p.expect((r) => r.tamed === start.tamed + 1 && r.pods < start.pods, `hand-fed ${start.pods - end.pods} pods while low, the Coilsheep is uploaded (progress ${end.tameProgress}%)`);
  },
});
