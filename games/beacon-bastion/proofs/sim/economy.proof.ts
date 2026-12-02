import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { TOWER_CATALOG } from "../../src/game/entities/towers/catalog";
import { BEND, CORNER, keyFor, staff } from "./scenarios";

const BARISTA = TOWER_CATALOG["worker_barista"]!.cost;

// A barista and a farmer already stand at the bend; the till is what the opening cash left. Playing wave 1,
// every gadget they take down pays scrap into the till, and that scrap alone buys the next hire before the
// town pays for any held wave.
export default defineProof(game, {
  proves: ["td.economy"],
  setup(s) {
    staff(s, "worker_barista", BEND);
    staff(s, "worker_farmer", CORNER);
  },
  async play(p) {
    const start = await p.expect((r) => r.bounty === 0 && r.started === 0 && r.gold < BARISTA, "no scrap pay yet, the street not open, too little cash for another barista");
    await p.act("wave.send");
    await p.press(keyFor("worker_barista"));
    // Every coin the till gained came from kills: no wave was paid for, and the rise is no more than the kill pay.
    await p.waitFor((r) => r.gold >= BARISTA && r.wavePay === 0 && r.gold - start.gold <= r.bounty, { timeoutMs: 120_000, note: "kill pay alone covers a second barista, before any wave is paid for" });
    await p.act("tower.build", { point: [6, 0, 14] });
    await p.waitFor((r) => r.towers === 3, { timeoutMs: 30_000, note: "the kill pay bought a third worker" });
  },
});
