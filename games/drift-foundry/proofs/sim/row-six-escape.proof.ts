import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { RUN_PHASES } from "../../src/game/run/session";

const MENU = RUN_PHASES.indexOf("start");
const RACING = RUN_PHASES.indexOf("running");
const ESCAPED = RUN_PHASES.indexOf("won");
const DRIVE = ["KeyW", "ShiftLeft"] as const;

export default defineProof(game, {
  state: "title",
  proves: ["save.continue", "racing.lap-timing"],
  async play(p) {
    const fresh = await p.expect((s) => s.phase === MENU && s.checkpointTime === 0 && s.escapes === 0, "a fresh yard with no Continue checkpoint or escapes");
    await p.act("startRun");
    await p.expect((s) => s.phase === RACING && s.run < 5 && s.parts === 0 && s.salvage === 0, "a new stock buggy on the grid");

    await p.hold(DRIVE, { until: (s) => s.checkpointZ > 120 || s.phase !== RACING, timeoutMs: 15_000 });
    const before = await p.expect(
      (s) => s.phase === RACING && s.plow === 1 && s.parts >= 3 && s.collected >= 5 && s.salvage > 0
        && s.clearedGates === 1 && s.splitCount === 1 && s.firstSplit > 0 && s.firstSplit < s.checkpointTime && s.checkpointZ < 140,
      "the salvage sweep records the first barricade split before autosaving beyond it",
    );

    await p.restart("title");
    await p.expect(
      (s) => s.phase === MENU && s.checkpointTime === before.checkpointTime && s.checkpointZ === before.checkpointZ,
      "reopening the pit reads the checkpoint written by the salvage sweep",
    );
    await p.act("startRun");
    await p.expect(
      (s) => s.phase === RACING && s.plow === 1 && s.parts === before.parts && s.collected === before.collected && s.salvage === before.salvage,
      "Continue restores the collected drops, welded build and at-risk salvage",
    );
    await p.expect(
      (s) => Math.abs(s.z - before.checkpointZ) < 0.1 && Math.abs(s.runTime - before.checkpointTime) < 0.05,
      "Continue restores the road position and clock rather than restarting on the grid",
    );
    await p.expect(
      (s) => s.clearedGates === 1 && s.splitCount === 1 && s.firstSplit === before.firstSplit && Math.abs(s.lapTime - s.runTime) <= 1 / 60,
      "Continue restores the first barricade split and the elapsed lap clock",
    );
    await p.expect(
      (s) => before.rivalLead > before.checkpointZ + 20 && Math.abs(s.rivalLead - before.rivalLead) < 1,
      "Continue keeps the leading rival on the course rather than resetting the field to the grid",
    );

    for (const ramp of [150, 250, 350, 440]) {
      await p.hold(DRIVE, { until: (s) => s.run >= ramp - Math.max(5, s.speedKmh / 7.2) || s.phase !== RACING, timeoutMs: 15_000 });
      await p.expect((s) => s.phase === RACING && s.run < ramp && s.lapTime > 0 && s.lapsCompleted === 0, `arrived on the run-up to the ${ramp} m ramp with the lap clock running`);
      await p.hold([...DRIVE, "Space"], { ms: 300 });
      await p.expect((s) => s.airborne === 1, `the coil springs lift the buggy at the ${ramp} m ramp`);
    }
    await p.hold(DRIVE, { until: (s) => s.phase !== RACING, timeoutMs: 10_000 });
    await p.expect((s) => s.phase === ESCAPED && s.run >= 470 && s.clearedGates === 8, "the buggy clears all eight barricades and escapes");
    await p.expect(
      (s) => s.lapsCompleted === 1 && s.splitCount === 9 && s.firstSplit === before.firstSplit && Number.isFinite(s.shortestSegment) && s.shortestSegment > 0,
      "one completed lap records increasing splits at eight barricades and the finish flag",
    );
    await p.expect(
      (s) => s.lastLap > 0 && s.finishSplit <= s.runTime && s.runTime - s.finishSplit < 1 &&
        Math.abs(s.lastLap - s.finishSplit) <= 1 / 60,
      "the lap duration includes the time from the original grid to the finish flag",
    );
    await p.expect(
      (s) => s.finishPlace === 2 && s.rivalsFinished === 1 && s.banked === 465,
      "the continued run takes second behind a real rival and receives the second-place haul",
    );
    await p.expect((s) => s.escapes === 1 && s.banked > 0 && s.credits >= fresh.credits + s.banked && s.salvage === 0, "the first escape records a result and banks the haul");
  },
});
