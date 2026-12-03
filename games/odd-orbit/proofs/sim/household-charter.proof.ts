import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { TERM_DAYS } from "../../src/game/sim/charter";
import { DAY_LENGTH } from "../../src/world";

export default defineProof(game, {
  proves: ["life.home-decor", "life.job-income", "save.continue", "failure.lose-and-recover"],
  state: "title",
  async play(p) {
    await p.expect((s) => s.playing === 0 && s.canContinue === 0, "a fresh profile opens at the title");
    await p.act("orbit.new", {});
    const arrival = await p.expect((s) => s.playing === 1 && s.day === 0 && s.members === 4 && s.firstShifts === 0 && s.income === 0, "New career starts a household with no shifts or income");

    await p.act("build.tool", { toolId: "sleep_pod" });
    await p.act("world.pointer", { point: { x: 12, y: 0, z: -12 }, entity: null, object: null });
    const furnished = await p.expect((s) => s.builtPod === 1 && s.podX === 12 && s.podZ === -12 && s.credits === arrival.credits - 160, "buying a Torpor Pod places it and spends 160 credits");

    await p.act("member.direct", { id: "alien:0", goal: "work" });
    await p.expect((s) => s.directedShift === 1, "the inspector's work order sends the first member to Yield");
    await p.act("time.speed", { mult: 4 });
    await p.wait(9_000);
    await p.expect((s) => s.day === 0 && s.firstShifts === 1 && s.income > 0 && s.credits > furnished.credits, "the directed member completes a shift and the household earns wages");

    await p.waitFor((s) => s.clock >= DAY_LENGTH * (19 / 24), { timeoutMs: 15_000, note: "both paid work windows are closed before the checkpoint" });
    await p.act("orbit.pause", {});
    const saved = await p.probe();
    await p.restart("title");
    const restored = await p.expect((s) => s.playing === 0 && s.canContinue === 1 && s.clock === saved.clock, "reopening finds the paused career at its saved time");
    await p.expect((s) => s.firstShifts === saved.firstShifts && s.income === saved.income && s.credits === saved.credits && s.builtPod === 1 && s.podX === saved.podX && s.podZ === saved.podZ, "reopening restores the paid shift, balance, and placed pod");
    await p.act("orbit.continue", {});
    await p.expect((s) => s.playing === 1 && s.clock > restored.clock && s.firstShifts === saved.firstShifts && s.podX === saved.podX && s.podZ === saved.podZ, "Continue resumes the restored career rather than starting over");
    await p.expect((s) => s.income === saved.income && s.credits === saved.credits, "Continue preserves the restored income and spendable balance");

    await p.act("time.speed", { mult: 4 });
    const termAtQuadSpeed = TERM_DAYS * DAY_LENGTH * 1000 / 4;
    await p.waitFor((s) => s.day >= TERM_DAYS, { timeoutMs: termAtQuadSpeed, note: "the first term's closing midnight" });
    await p.expect((s) => s.term === 1 && s.strikes === 1 && s.review === 1 && s.evicted === 0, "missing the first term's goals earns a strike but the household can carry on");
    await p.act("charter.dismiss", {});
    await p.waitFor((s) => s.day >= 2 * TERM_DAYS, { timeoutMs: termAtQuadSpeed + 1000, note: "the second term's closing midnight" });
    const eviction = await p.expect((s) => s.term === 2 && s.strikes === 2 && s.review === 1 && s.evicted === 1, "a second missed term ends the charter in eviction");
    await p.wait(1000);
    await p.expect((s) => s.clock > eviction.clock && s.firstEnergy === eviction.firstEnergy, "live ticks no longer progress the evicted household's needs");
    await p.act("orbit.pause", {});
    await p.expect((s) => s.playing === 0 && s.evicted === 1, "leaving the eviction letter doesn't undo the loss");
    await p.act("orbit.new", {});
    await p.expect((s) => s.playing === 1 && s.day === 0 && s.evicted === 0 && s.strikes === 0 && s.firstShifts === 0 && s.income === 0 && s.builtPod === 0 && s.credits === arrival.credits, "a new career gets back into play but loses the evicted household's gains");
  },
});
