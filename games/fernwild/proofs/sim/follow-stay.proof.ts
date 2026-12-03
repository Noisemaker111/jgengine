import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// A tame follows when whistled and stays when told to. Setup puts a fresh tame Craneback beside the technician.
// Play walks off and it waits where it rebooted; T calls it after them; U makes it stay as they walk on.
export default defineProof(game, {
  proves: ["creatures.follow-stay"],
  setup(s) {
    s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
    s.command("cheat", { summon: { species: "craneback", level: 10, distance: 4, tamed: true } });
    s.waitFor((p) => p.cranebackDist > 0 && p.cranebackDist < 6, { timeoutMs: 3000 });
  },
  async play(p) {
    const away = (await p.probe()).cranebackYaw + Math.PI;
    await p.heading(away);
    await p.hold("KeyW", { until: (r) => r.cranebackDist > 15, timeoutMs: 20_000 });
    await p.wait(3000);
    await p.expect((r) => r.cranebackDist > 15, "fresh from its upload, it waits where it rebooted");
    await p.press("KeyT");
    await p.waitFor((r) => r.cranebackDist < 6, { timeoutMs: 20_000, note: "whistled, it comes after the technician" });
    await p.heading(away);
    await p.hold("KeyW", { ms: 3000 });
    await p.waitFor((r) => r.cranebackDist < 6, { timeoutMs: 10_000, note: "and catches up when they walk on" });
    await p.press("KeyU");
    await p.hold("KeyW", { until: (r) => r.cranebackDist > 15, timeoutMs: 20_000 });
    await p.wait(3000);
    await p.expect((r) => r.cranebackDist > 15, "told to stay, it stays as they walk away");
  },
});
