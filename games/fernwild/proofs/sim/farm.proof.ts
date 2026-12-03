import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// A circuit bed grows a harvest from a seed chip, but only once it has water and slag fertilizer. Setup places a small
// circuit bed in front of the technician with a glowpod seed chip, a bag of slag fertilizer and a coolant flask carried.
// Play plants the seed chip and waits: with no fertilizer it does not grow. Then E feeds and waters it, the circuitry
// grows in, and E picks ten glowpods.
export default defineProof(game, {
  proves: ["survival.farm"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("cheat", { give: { circuit_bed: 1, glowpod_chip: 1, fertilizer: 1, coolant_flask: 1 }, toHotbar: ["circuit_bed"] });
    // Onto open sand, clear of the mast palm by the spawn.
    s.hold("KeyD", { ms: 700 });
    s.press("Digit1");
    s.hold("mouse0", { until: (p) => p.plots > 0, ms: 80, timeoutMs: 3000 });
  },
  async play(p) {
    await p.waitFor((r) => r.plotSeeded === 0, { timeoutMs: 3000, note: "a bare circuit bed stands in front" });
    // E with the seed chip carried plants it; the fertilizer and coolant flask wait their turn.
    await p.press("KeyE");
    await p.expect((r) => r.plotSeeded === 1, "the seed chip is planted");
    // Planted but not yet fed, it waits: a minute on, it has not grown.
    await p.wait(60_000);
    await p.expect((r) => r.plotGrowth === 0, "a seed chip with no fertilizer does not grow");
    await p.press("KeyE");
    await p.expect((r) => r.plotFertilizer > 0, "E adds the fertilizer");
    await p.press("KeyE");
    await p.expect((r) => r.plotWater > 0, "E pours the coolant_flask in");
    const before = (await p.probe()).glowpods;
    await p.waitFor((r) => r.plotGrowth > 0, { timeoutMs: 30_000, note: "watered and fertilized, the circuitry grows" });
    // Top the water up whenever E would (the bed draws water as it grows), until it ripens.
    for (let tend = 0; tend < 40 && (await p.probe()).plotGrowth < 100; tend += 1) {
      if ((await p.probe()).plotWater <= 75) await p.press("KeyE");
      await p.wait(20_000);
    }
    await p.expect((r) => r.plotGrowth === 100, "the circuitry is fully grown");
    await p.press("KeyE");
    await p.expect((r) => r.glowpods >= before + 10, "E picks ten glowpods from it");
  },
});
