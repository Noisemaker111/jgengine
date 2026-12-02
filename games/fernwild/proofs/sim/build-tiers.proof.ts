import { defineProof } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

// Fists dent foil but not timber. Setup builds a foil wall on its foundation, then a timber pillar a few
// metres to the right, and leaves the technician facing the pillar with nothing in hand.
const FOIL_WALL = 1600;
const TIMBER_PILLAR = 6250;

export default defineProof(game, {
  proves: ["building.tiers-durability"],
  setup(s) {
    s.command("cheat", { give: { foil_foundation: 1, foil_wall: 1, timber_pillar: 1 }, toHotbar: ["foil_foundation", "foil_wall", "timber_pillar"] });
    // Onto open sand, clear of the mast palm by the spawn, facing inland.
    s.hold("KeyD", { ms: 700 });
    s.hold("KeyW", { ms: 250 });
    s.press("Digit1");
    s.waitFor((p) => p.ghost === 1, { timeoutMs: 3000 });
    s.hold("mouse0", { until: (p) => p.structures === 1, ms: 80, timeoutMs: 3000 });
    s.hold("KeyS", { until: (p) => p.pastFloor < -4.2, ms: 80, timeoutMs: 3000 });
    s.press("Digit2");
    s.waitFor((p) => p.ghostSnapped === 1 && p.ghost === 1, { timeoutMs: 3000 });
    s.hold("mouse0", { until: (p) => p.structures === 2, ms: 80, timeoutMs: 3000 });
    s.hold("KeyD", { ms: 1500 });
    s.press("Digit3");
    s.waitFor((p) => p.ghost === 1, { timeoutMs: 3000 });
    s.hold("mouse0", { until: (p) => p.structures === 3, ms: 80, timeoutMs: 3000 });
    s.waitFor((p) => p.ghost === -1, { timeoutMs: 3000 });
  },
  async play(p) {
    await p.hold("KeyW", { until: (r) => r.aimedStructureHealth === TIMBER_PILLAR, ms: 80, timeoutMs: 4000 });
    await p.hold("KeyW", { ms: 400 });
    await p.hold("mouse0", { ms: 3000 });
    await p.expect((r) => r.aimedStructureHealth === TIMBER_PILLAR, "punches leave a timber pillar whole");
    await p.hold("KeyS", { ms: 400 });
    await p.hold("KeyA", { until: (r) => r.aimedStructureHealth === FOIL_WALL, ms: 80, timeoutMs: 5000 });
    await p.hold("KeyW", { ms: 400 });
    await p.hold("mouse0", { until: (r) => r.aimedStructureHealth > 0 && r.aimedStructureHealth < FOIL_WALL, ms: 80, timeoutMs: 3000 });
    await p.expect((r) => r.aimedStructureHealth > 0 && r.aimedStructureHealth < FOIL_WALL, "the same punches dent a foil wall");
  },
});
