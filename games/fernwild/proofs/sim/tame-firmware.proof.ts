import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { timeTame, turnAround, twoRaptorsDown } from "./scenarios";

// Flash two Simple Firmware in a flash pot from small cores (a level-1 lodestone takes two), then upload one lodestone
// on them and one on prime biogel, the best raw charge a lodestone finds: the firmware wins.
export default defineProof(game, {
  proves: ["taming.crafted-bait"],
  setup(s) {
    twoRaptorsDown(s, { egg_s: 2, glowpod: 10, gel_ration: 2, filament: 20, prime_biogel: 10 });
    s.command("cheat", { give: { flash_pot: 1, timber: 10 }, toHotbar: ["flash_pot"] });
  },
  async play(p) {
    // The pot goes down to the side, clear of the lodestone in front, and cold: scrap timber under it lights it.
    const facing = (await p.probe()).yaw;
    await p.heading(facing + Math.PI / 2);
    await p.press("Digit1");
    await p.hold("mouse0", { until: (r) => r.fuel >= 0, ms: 80, timeoutMs: 3000 });
    for (let timber = 0; timber < 6; timber += 1) await p.press("KeyE");
    await p.expect((r) => r.fuel > 150, "six scrap timber under the pot");
    await p.heading(facing);
    await p.act("craft", { recipeId: "cook_firmware_simple", count: 2 });
    await p.waitFor((r) => r.firmware >= 2, { timeoutMs: 90_000, note: "the pot flashes two Simple Firmware" });
    await p.expect((r) => r.eggsCarried === 0, "the cores went into them");
    const bait = await timeTame(p, (r) => r.firmwareSlot, 0);
    await turnAround(p);
    const raw = await timeTame(p, (r) => r.primeSlot, 1);
    await p.expect(() => bait.seconds < raw.seconds, `firmware uploaded in ${bait.seconds}s, prime biogel in ${raw.seconds}s`);
  },
});
