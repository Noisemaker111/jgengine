import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { lodestonePair } from "./scenarios";

export default defineProof(game, {
  proves: ["breeding.incubate"],
  setup(s) {
    lodestonePair(s);
    s.waitFor((p) => p.eggs >= 1, { timeoutMs: 80_000 });
    s.command("cheat", { give: { campfire: 1, timber: 10 }, toHotbar: ["campfire"], breedingSpeed: 1000 });
  },
  async play(p) {
    await p.expect((r) => r.eggTemperature < 20, "the night is too cold for the core");
    await p.press("Digit1");
    await p.hold("mouse0", { until: (r) => r.fuel >= 0, ms: 80, timeoutMs: 3000 });
    // A campfire goes down cold; scrap timber on it lights it.
    for (let timber = 0; timber < 4; timber += 1) await p.press("KeyE");
    await p.waitFor((r) => r.eggTemperature >= 20 && r.eggTemperature <= 28, { timeoutMs: 3000, note: "the lit campfire warms the core" });
    await p.waitFor((r) => r.babies >= 1, { timeoutMs: 30_000, note: "warmed by the campfire, it boots" });
  },
});
