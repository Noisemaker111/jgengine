import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

export default defineProof(game, {
  proves: ["save.continue", "extraction.extract-bank"],
  state: "title",
  async play(p) {
    await p.act("deepward.enter");
    await p.expect(r => r.atTitle === 0 && r.mode === 0 && r.returns === 0 && r.stash === 0, "a new diver starts in Marrow with no stored haul");
    await p.heading(Math.PI);
    await p.hold("KeyW", { until: r => r.z < 9.5 });
    await p.act("deepward.interact");
    await p.expect(r => r.inDive === 1 && r.stratum === 1 && r.carried === 0 && r.oxygen > 0, "the departure rail opens a fresh receiving shift");

    await p.hold("KeyW", { until: r => r.z < -3.5 });
    await p.hold("KeyA", { until: r => r.x < -3.8 });
    await p.press("KeyE");
    await p.expect(r => r.carried === 0, "the spool takes time to search; starting the search does not grant loot");
    await p.wait(2200);
    const searched = await p.expect(r => r.carried === 1 && r.cacheMass > 0 && r.cacheValue > 0 && r.stash === 0,
      "the completed search puts valuable salvage in the cache, not the bank");

    await p.restart("title");
    await p.expect(r => r.atTitle === 1 && r.inDive === 0 && r.carried === 0, "reopening waits at the title instead of resuming the dive");
    await p.act("deepward.continue");
    await p.expect(r =>
      r.atTitle === 0 && r.inDive === 1 && r.stratum === 1 && r.carried === 1 && r.cacheMass === searched.cacheMass &&
      r.cacheValue === searched.cacheValue && r.stash === 0 && r.returns === 0 &&
      Math.hypot(r.x - searched.x, r.z - searched.z) < 0.1 && r.oxygen < r.tankSeconds && Math.abs(r.oxygen - searched.oxygen) < 1.1,
      "Continue restores the searched haul, receiving position, and spent air from the checkpoint");

    await p.heading(Math.PI);
    await p.hold("KeyD", { until: r => r.x > -1.4 });
    await p.hold("KeyS", { until: r => r.z > 1.2 });
    const beforeReturn = await p.probe();
    await p.act("deepward.interact");
    await p.expect(r => r.mode === 0 && r.returns === 1 && r.deaths === 0 && r.carried === 0 && r.stash === 1 &&
      r.stashValue === searched.cacheValue, "rail extraction ends the shift and banks the carried haul");
    await p.expect(r => r.banked - beforeReturn.banked === searched.cacheValue, "the rail pays exactly the carried haul's scrip value");
  },
});
