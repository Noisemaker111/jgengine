import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { at, BEND, CORNER, hire } from "./scenarios";

/** The plot by the school-zone sign, the third the road reaches. */
const SIGN: [number, number] = [6, 14];

// Following only what the game says. The wave card: "Hire workers on the open plots, then open for business",
// so a barista and a farmer are hired and the street opens. The first phone ping puts a worker on their phone
// and the tip names the answer, a Teacher, who is hired next; until she clocks in, the town's Do Not Disturb
// button (E) gets everyone to look up. The worker card's Promote (U) spends the kill pay on the barista.
export default defineProof(game, {
  proves: ["onboarding.find-features"],
  async play(p) {
    await p.expect((r) => r.towers === 0 && r.started === 0 && r.teachers === 0 && r.cooling === 0 && r.topLevel === 0, "a new day: nothing used yet");
    await hire(p, "worker_barista", BEND);
    await hire(p, "worker_farmer", CORNER);
    await p.waitFor((r) => r.towers === 2, { timeoutMs: 20_000, note: "hire: two workers on the plots" });
    await p.act("wave.send");
    await p.expect((r) => r.started === 1, "open for business: wave 1 is called");
    await p.waitFor((r) => r.distracted > 0, { timeoutMs: 120_000, note: "a phone pings a worker and the tip names Teachers" });
    await p.press("KeyE");
    await p.waitFor((r) => r.cooling > 0 && r.distracted === 0, { timeoutMs: 5000, note: "Do Not Disturb: everyone looks up from their phone" });
    await p.waitFor((r) => r.gold >= 90, { timeoutMs: 300_000, note: "kill pay covers a teacher" });
    await hire(p, "worker_teacher", SIGN);
    await p.waitFor((r) => r.teachers === 1, { timeoutMs: 20_000, note: "the teacher clocks in to answer the notifications" });
    await p.act("tower.build", at(...BEND));
    await p.waitFor((r) => r.gold >= 120, { timeoutMs: 300_000, note: "cash for a promotion" });
    await p.press("KeyU");
    await p.waitFor((r) => r.topLevel >= 2, { timeoutMs: 20_000, note: "promote: the barista climbs her ladder" });
  },
});
