import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { timeTame, turnAround, twoRaptorsDown } from "./scenarios";

// A lodestone's favourite is Simple Firmware: it uploads in a fraction of the time raw biogel takes, and cleaner.
export default defineProof(game, {
  proves: ["taming.preferred-food"],
  setup: (s) => twoRaptorsDown(s, { firmware_simple: 4, biogel: 20 }),
  async play(p) {
    const favourite = await timeTame(p, (r) => r.firmwareSlot, 0);
    await turnAround(p);
    const ordinary = await timeTame(p, (r) => r.rawMeatSlot, 1);
    await p.expect(() => favourite.seconds < ordinary.seconds / 2, `firmware uploaded in ${favourite.seconds}s, raw biogel in ${ordinary.seconds}s: under half`);
    await p.expect(() => favourite.effectiveness > ordinary.effectiveness, `firmware ended at ${favourite.effectiveness}% effectiveness, raw biogel at ${ordinary.effectiveness}%`);
  },
});
