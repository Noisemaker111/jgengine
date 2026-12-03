import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { at, CORNER, hire } from "./scenarios";

/** Two plots by the first bend in the road, six metres apart: a Teacher on one reaches a worker on the other. */
const BY_THE_BEND: [number, number] = [-18, -14];
const NEXT_DOOR: [number, number] = [-24, -15.2];

// Following only what the game says. The wave card: "Hire a worker", then "open for business", so a barista
// and a farmer are hired and the street opens. The first phone ping puts a worker on their phone and the tip
// names the answer, a Teacher; until one clocks in, the town's Do Not Disturb button (E) gets everyone to look
// up. The Teacher is hired next door to the barista and snaps her off her phone the next time it pings. The
// worker card's Promote (U) spends the kill pay on the barista.
export default defineProof(game, {
  proves: ["onboarding.find-features"],
  async play(p) {
    await p.expect((r) => r.towers === 0 && r.started === 0 && r.teachers === 0 && r.cooling === 0 && r.topLevel === 0 && r.snapped === 0, "a new day: nothing used yet");
    await hire(p, "worker_barista", BY_THE_BEND);
    await hire(p, "worker_farmer", CORNER);
    await p.waitFor((r) => r.towers === 2, { timeoutMs: 20_000, note: "hire: two workers on the plots" });
    await p.act("wave.send");
    await p.expect((r) => r.started === 1, "open for business: wave 1 is called");
    await p.waitFor((r) => r.distracted > 0 && r.phoneTip === 1, { timeoutMs: 120_000, note: "a phone pings a worker and the tip on screen names Teachers" });
    await p.press("KeyE");
    await p.waitFor((r) => r.cooling > 0 && r.distracted === 0, { timeoutMs: 5000, note: "Do Not Disturb: everyone looks up from their phone" });
    await p.waitFor((r) => r.gold >= 90, { timeoutMs: 300_000, note: "kill pay covers a teacher" });
    await hire(p, "worker_teacher", NEXT_DOOR);
    await p.waitFor((r) => r.teachers === 1, { timeoutMs: 20_000, note: "the teacher clocks in next door to the barista" });
    await p.waitFor((r) => r.snapped > 0, { timeoutMs: 300_000, note: "the teacher snaps a worker off their phone" });
    await p.act("tower.build", at(...BY_THE_BEND));
    await p.waitFor((r) => r.gold >= 120, { timeoutMs: 300_000, note: "cash for a promotion" });
    await p.press("KeyU");
    await p.waitFor((r) => r.topLevel >= 2, { timeoutMs: 20_000, note: "promote: the barista climbs her ladder" });
  },
});
