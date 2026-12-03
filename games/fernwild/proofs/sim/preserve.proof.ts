import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// A cold locker keeps biogel four times as long as carrying it. Setup places one with raw biogel on the
// hotbar and more in the bag; play opens the locker, puts the bag's biogel in, and waits: the carried biogel
// sours at ten minutes, and a minute after that the biogel in the locker is still raw.
export default defineProof(game, {
  proves: ["crafting.preserve"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("cheat", { give: { cold_locker: 1, biogel: 1 }, toHotbar: ["cold_locker", "biogel"] });
    s.press("Digit1");
    s.hold("mouse0", { until: (p) => p.bins > 0, ms: 80, timeoutMs: 3000 });
    s.command("cheat", { give: { biogel: 1 } });
  },
  async play(p) {
    await p.expect((r) => r.bins === 1 && r.meatSlot >= 0, "a cold locker stands in front, with raw biogel in the bag and on the hotbar");
    await p.press("KeyE");
    await p.waitFor((r) => r.storedMeat === 0, { timeoutMs: 3000, note: "E opens the empty bin" });
    await p.act("storePut", { inventoryId: "inventory", slot: (await p.probe()).meatSlot });
    await p.expect((r) => r.storedMeat === 1, "the biogel goes into the locker");
    await p.waitFor((r) => r.souredGel >= 1, { timeoutMs: 620_000, note: "the carried biogel sours" });
    // The locker's biogel went in a few seconds after the carried biogel started souring; a minute on, it would be sour too.
    await p.wait(60_000);
    await p.expect((r) => r.storedMeat === 1, "a minute later the biogel in the locker is still raw");
  },
});
