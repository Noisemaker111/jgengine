import type { ProofPlay, ProofSetup } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";

export type Probe = ReturnType<NonNullable<NonNullable<typeof game.capture>["probe"]>>;

/** A levelled technician with a club in hand, a level-1 lodestone four metres ahead, taming twenty times faster. */
export function lodestoneAhead(s: ProofSetup<Probe>, give: Record<string, number> = {}): void {
  s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
  s.command("cheat", { xp: 100_000, spend: { health: 45, stamina: 8 }, give: { grounding_club: 1, biogel: 10, ...give }, toHotbar: ["grounding_club"], tamingSpeed: 20 });
  s.press("Digit1");
  s.hold("KeyD", { until: (p) => p.acrossSpawn > 3, ms: 200, timeoutMs: 4000 });
  s.hold("KeyW", { ms: 250 });
  s.command("cheat", { summon: { species: "lodestone", level: 1, distance: 4 } });
  s.wait(700);
}

/** {@link lodestoneAhead}, clubbed into discharge, its inventory open. */
export function lodestoneDown(s: ProofSetup<Probe>, give: Record<string, number> = {}): void {
  lodestoneAhead(s, give);
  s.hold("mouse0", { until: (p) => p.aimedDown === 1, timeoutMs: 30_000 });
  s.hold("KeyE", { until: (p) => p.screen === 1, timeoutMs: 3000 });
}

/** {@link lodestoneDown}, fed and uploaded, its inventory still open. */
export function lodestoneTamed(s: ProofSetup<Probe>, give: Record<string, number> = {}): void {
  lodestoneDown(s, give);
  s.command("giveCreature", { inventoryId: "inventory", slot: s.probe().foodSlot });
  s.waitFor((p) => p.tamed === 1, { timeoutMs: 45_000 });
}

/** An uploaded cathode and anode lodestone beside the technician, pairing on, at night on the plains behind the start beach. */
export function lodestonePair(s: ProofSetup<Probe>): void {
  s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
  s.command("cheat", { clock: 3500, teleport: [-340, 520, 0] });
  s.wait(1000);
  s.command("cheat", { summon: { species: "lodestone", level: 20, distance: 6, side: -3.5, sex: "female", tamed: true, mating: true } });
  s.command("cheat", { summon: { species: "lodestone", level: 20, distance: 6, side: -1, sex: "male", tamed: true, mating: true } });
}

/**
 * Two lodestones discharged (level 1 unless `level` says), one three metres ahead of the technician and one three behind, taming twenty
 * times faster, with `give` in the bag: the side-by-side for comparing two feeds.
 */
export function twoRaptorsDown(s: ProofSetup<Probe>, give: Record<string, number>, level = 1): void {
  s.waitFor((p) => p.creatures > 0, { timeoutMs: 60_000 });
  // The beach's own herds cleared first: the taming proofs test taming, not whatever the start's zones roll.
  s.command("cheat", { destroyWild: true, xp: 100_000, give, tamingSpeed: 20 });
  s.hold("KeyD", { until: (p) => p.acrossSpawn > 3, ms: 200, timeoutMs: 4000 });
  s.hold("KeyW", { ms: 250 });
  s.command("cheat", { summon: { species: "lodestone", level, distance: 3, knockedOut: true } });
  s.command("cheat", { summon: { species: "lodestone", level, distance: -3, knockedOut: true } });
  s.wait(500);
}

/**
 * Feed the discharged lodestone in front from bag slot `slot` of the probe and time it to the upload. Opens its
 * inventory with E first. Resolves with the game seconds it took, the effectiveness it ended on and its bonus levels.
 */
export async function timeTame(p: ProofPlay<Probe>, slotOf: (r: Probe) => number, tamesBefore: number): Promise<{ seconds: number; effectiveness: number; bonus: number }> {
  await p.hold("KeyE", { until: (r) => r.screen === 1, timeoutMs: 3000 });
  const start = await p.probe();
  await p.act("giveCreature", { inventoryId: "inventory", slot: slotOf(start) });
  const done = await p.waitFor((r) => r.tamed > tamesBefore, { timeoutMs: 60_000, note: "tamed" });
  await p.act("closeCreature", {});
  return { seconds: Math.round((done.clock - start.clock) * 10) / 10, effectiveness: done.lastTameEffectiveness, bonus: done.lastTameBonus };
}

/** Turn round to face the lodestone behind: half a turn from where the technician faces now. */
export async function turnAround(p: ProofPlay<Probe>): Promise<void> {
  const facing = (await p.probe()).yaw;
  await p.heading(facing + Math.PI);
  await p.hold("KeyW", { ms: 120 });
}
