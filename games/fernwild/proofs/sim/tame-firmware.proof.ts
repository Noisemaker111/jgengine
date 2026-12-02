import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { timeTame, turnAround, twoRaptorsDown } from "./scenarios";

// Cook two Simple Firmware in a flash pot from small eggs (a level-1 lodestone eats two), then tame one lodestone
// on them and one on raw prime meat, the best food a lodestone finds raw: the firmware wins.
export default defineProof(game, {
  proves: ["taming.crafted-bait"],
  setup(s) {
    twoRaptorsDown(s, { egg_s: 2, glowpod: 10, gel_ration: 2, filament: 20, prime_biogel: 10 });
    s.command("cheat", { give: { flash_pot: 1, timber: 10 }, toHotbar: ["flash_pot"] });
  },
  async play(p) {
    // The pot goes down to the side, clear of the lodestone in front, and cold: timber under it lights it.
    const facing = (await p.probe()).yaw;
    await p.heading(facing + Math.PI / 2);
    await p.press("Digit1");
    await p.hold("mouse0", { until: (r) => r.fuel >= 0, ms: 80, timeoutMs: 3000 });
    for (let timber = 0; timber < 6; timber += 1) await p.press("KeyE");
    await p.expect((r) => r.fuel > 150, "six timber under the pot");
    await p.heading(facing);
    await p.act("craft", { recipeId: "cook_firmware_simple", count: 2 });
    await p.waitFor((r) => r.firmware >= 2, { timeoutMs: 90_000, note: "the pot cooks two Simple Firmware" });
    await p.expect((r) => r.eggsCarried === 0, "the eggs went into them");
    const bait = await timeTame(p, (r) => r.firmwareSlot, 0);
    await turnAround(p);
    const raw = await timeTame(p, (r) => r.primeSlot, 1);
    await p.expect(() => bait.seconds < raw.seconds, `firmware tamed in ${bait.seconds}s, prime meat in ${raw.seconds}s`);
  },
});
