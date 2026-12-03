import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { editorLayers } from "../../src/editorLayers";
import { HERO_ID } from "../../src/game/hero";

function point(id: string) {
  const marker = editorLayers.markers.find((entry) => entry.id === id);
  if (marker === undefined) throw new Error(`Missing battlefield marker: ${id}`);
  return [marker.position.x, marker.position.y ?? 0, marker.position.z];
}

export default defineProof(game, {
  state: "menu-new",
  proves: ["onboarding.first-goal", "save.continue", "strategy.gather-economy", "strategy.produce-units", "strategy.win-lose-condition"],
  async play(p) {
    const opening = await p.expect((r) => r.fieldDesk === 1 && r.mission === 1 && r.missionPhase === 0
      && r.won === 0 && r.bankedGold === 0 && r.bankedLumber === 0,
      "a fresh field desk offers First Muster with no banked pay");
    await p.act("match.start", {});
    const start = await p.expect((r) => r.won === 0 && r.missionPhase === 1 && r.missionStep === 1 && r.barracks === 0,
      "First Muster opens by asking for a Barracks");
    await p.act("unit.order", { selection: [HERO_ID], point: [start.keepX, 0, start.keepZ + 3] });
    await p.wait(4_000);
    await p.expect((r) => r.heroZ > start.keepZ, "Bram obeys the order to wait behind the keep");
    await p.act("unit.order", { selection: ["peasant_1", "peasant_2"], point: point("goldmine_home") });
    await p.act("unit.order", { selection: ["peasant_3"], point: point("woods_e") });
    await p.waitFor((r) => r.lumber > start.lumber, { timeoutMs: 25_000, note: "a peasant hauls lumber back to the keep" });

    await p.act("build.arm", { type: "barracks" });
    await p.act("unit.order", { selection: [], point: [10, 0, 19] });
    await p.expect((r) => r.lumber < start.lumber, "placing the Barracks spends lumber");
    await p.wait(21_000);
    await p.expect((r) => r.barracks === 1 && r.missionStep === 2, "the completed Barracks advances the first objective");

    for (let recruits = 1; recruits <= 4; recruits += 1) {
      const purse = await p.waitFor((r) => r.gold >= 80 && r.lumber >= 10,
        { timeoutMs: 30_000, note: `the treasury can fund Footman ${recruits}` });
      await p.act("train.footman", {});
      await p.expect((r) => r.gold < purse.gold && r.lumber < purse.lumber, `queuing Footman ${recruits} debits both currencies`);
      await p.wait(15_000);
      await p.expect((r) => r.footmen === start.footmen + recruits, `Footman ${recruits} joins the field after training`);
      if (recruits < 4) await p.expect((r) => r.missionStep === 2 && r.missionCounted === recruits, `First Muster credits Footman ${recruits}`);
    }
    await p.expect((r) => r.missionStep === 3 && r.won === 0, "four trained Footmen unlock the march, not the mission win");

    await p.act("unit.order", { selection: [HERO_ID], point: [start.musterX, 0, start.musterZ] });
    await p.wait(8_000);
    await p.expect((r) => r.won === 1 && r.missionPhase === 2 && r.mission === 2 && r.fieldDesk === 1
      && r.bankedGold === 120 && r.bankedLumber === 40,
      "Bram reaches the muster ground and wins First Muster, banking pay for The Long Watch");

    await p.restart("menu-new");
    const restored = await p.expect((r) => r.won === 1 && r.mission === 2 && r.missionPhase === 2
      && r.bankedGold === 120 && r.bankedLumber === 40 && r.barracks === 0,
      "a fresh boot reloads First Muster's win and both currencies from the campaign checkpoint");
    await p.act("match.start", {});
    await p.expect((r) => r.mission === 2 && r.missionPhase === 1 && r.missionRemaining === 120
      && r.gold === opening.gold + restored.bankedGold && r.lumber === opening.lumber + restored.bankedLumber,
      "The Long Watch starts with the full two-minute clock and the banked pay in the treasury");

    await p.act("build.arm", { type: "guard_tower" });
    await p.act("unit.order", { selection: [], point: [0, 0, 22] });
    await p.wait(75_000);
    await p.expect((r) => r.towers === 1 && r.scoutsSent > 0 && r.missionPhase === 1,
      "the Guard Tower stands and the Marauders have sent scouts before the watch ends");
    await p.wait(45_000);
    await p.expect((r) => r.won === 2 && r.missionPhase === 2 && r.mission === 3 && r.bankedGold === 280 && r.bankedLumber === 100,
      "the keep survives The Long Watch, banking its pay and unlocking Road to Mid Vale");
    await p.expect((r) => r.fieldDesk === 1 && r.towers === 0,
      "The Long Watch ends the match, stops the clock, and returns to the field desk with a fresh battlefield");
  },
});
