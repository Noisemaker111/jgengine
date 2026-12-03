import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { lodestonePair } from "./scenarios";

// A newbuild takes each stat whole from one parent, its card says which, and a mutation can raise one. Setup pairs two level 20 lodestones
// whose wild levels were rolled apart, with every mutation roll made certain (the normal 2.5% would take dozens of
// newbuilds to show one), until their core drops, and hands over a campfire to boot it by.
export default defineProof(game, {
  proves: ["breeding.inherit-mutate"],
  setup(s) {
    lodestonePair(s);
    s.command("cheat", { mutationChance: 1 });
    s.waitFor((p) => p.eggs >= 1, { timeoutMs: 80_000 });
    s.command("cheat", { give: { campfire: 1, timber: 10 }, toHotbar: ["campfire"], breedingSpeed: 1000 });
  },
  async play(p) {
    await p.press("Digit1");
    await p.hold("mouse0", { until: (r) => r.fuel >= 0, ms: 80, timeoutMs: 3000 });
    for (let timber = 0; timber < 4; timber += 1) await p.press("KeyE");
    await p.waitFor((r) => r.babies >= 1, { timeoutMs: 30_000, note: "warmed by the campfire, the core boots" });
    await p.expect((r) => r.babyStrays === 0, "every stat it has is one parent's levels, mutations taken off");
    await p.expect((r) => r.babyFromMother + r.babyFromFather >= 1, "its card names the parent of each stat the two did not share");
    await p.expect((r) => r.babyMutated >= 1, "and marks a stat a mutation raised past its parent's");
  },
});
