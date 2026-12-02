import { advancePhase, createPhaseClock, type PhaseClockState } from "@jgengine/core/ai/phaseLadder";
import { command, keybind, proximityPrompt, type PositionedPrompt } from "@jgengine/core/interaction/proximityPrompt";
import { teleportPlayer } from "@jgengine/core/movement/teleport";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import { ridingOf } from "../engine-local/scene/riding";
import { createSummonedEncounter, type SummonCandidate, type SummonedEncounter, type SummonedEncounterState } from "../engine-local/summonedEncounter/summonedEncounter";
import { markersOfKind } from "@jgengine/core/world/authoredSpawn";
import { ringWallSolids } from "@jgengine/core/world/worldSolids";

import { editorLayers } from "../editorLayers";
import { BAG, HOTBAR } from "./bags";
import { creatureAlive, creatureHealth, moveCreature, puppetTames, removeCreatureNow, slayCreature, spawnCreature, tames } from "./creatures";
import { HIVE_CAPS, HIVE_CLOCK, HIVE_LAIR, HIVE_PHASES, HIVE_TIERS, hiveTier, PORTAL_RANGE, SPIT } from "./data/bosses";
import { itemLabel } from "./data/items";
import { setScreen } from "./screens";
import { drugSurvivor, give, survivorLevel, takeAnywhere, webSurvivor } from "./survivor";

/** The layer the lair's wall occupies in the world's collision. */
const SOLIDS_LAYER = "fernwild:hiveLair";
/** How near the obelisk's foot E reaches its terminal, metres. */
const TERMINAL_REACH = 12;
/** Seconds the acid takes to fly, for the drawing. */
export const SPIT_FLIGHT = 0.6;
/** Seconds into the fight her first spit comes. */
export const FIRST_SPIT = 3;

interface Hive {
  arena: SummonedEncounter<SummonCandidate>;
  /** The Hivemind's creature id while she is in the lair. */
  boss: string | null;
  phase: PhaseClockState | null;
  /** The Hive Drone she has called. */
  hive: string[];
  nextSpit: number;
  /** Her last spit, for the drawing: from her to where the survivor stood. */
  spit: { at: number; from: readonly [number, number, number]; to: readonly [number, number, number] } | null;
  /** The phase tell on screen and until when. */
  tell: { text: string; until: number } | null;
  /** Her health as a share of her species' (1, ARK's; a server's boss difficulty, or a proof, turns it down). */
  strength: number;
}

const hiveOf = perContext((ctx: GameContext): Hive => {
  ctx.world.solids.set(SOLIDS_LAYER, lairWall(ctx));
  return { arena: lairEncounter(), boss: null, phase: null, hive: [], nextSpit: 0, spit: null, tell: null, strength: 1 };
});

/** Her lair's fight: a survivor level the summon asks, the artifact cost, the portal, and the trip home. */
function lairEncounter(): SummonedEncounter<SummonCandidate> {
  return createSummonedEncounter<SummonCandidate>({
    tiers: HIVE_TIERS,
    portalSeconds: HIVE_CLOCK.portalSeconds,
    partyCaps: HIVE_CAPS,
    lead: "survivor",
    victorySeconds: HIVE_CLOCK.victorySeconds,
  });
}

/** The lair's ring wall, standing on its islet. */
export function lairWall(ctx: GameContext) {
  return ringWallSolids({ center: HIVE_LAIR.center, radius: HIVE_LAIR.radius, height: HIVE_LAIR.wallHeight, thickness: 5, sides: 36, groundHeight: ctx.world.groundHeightAt });
}

/** The Green Obelisk: where the terminal stands, on the ground under the floating spire. */
export function greenObelisk(ctx: GameContext): readonly [number, number, number] {
  const marker = markersOfKind(editorLayers, "obelisk").find((entry) => entry.meta?.["color"] === "green");
  if (marker === undefined) throw new Error("editor.scene.json has no green obelisk");
  const { x, z } = marker.position;
  return [x, ctx.world.groundHeightAt(x, z), z];
}

function flat(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
}

function inLair(at: readonly number[]): boolean {
  return Math.hypot(at[0]! - HIVE_LAIR.center[0], at[2]! - HIVE_LAIR.center[1]) <= HIVE_LAIR.radius + 2;
}

/** A point in the lair `along` of the way from its centre to the wall, at `angle` (0 is east, π west). */
function lairSpot(along: number, angle: number): [number, number] {
  return [HIVE_LAIR.center[0] + Math.cos(angle) * HIVE_LAIR.radius * along, HIVE_LAIR.center[1] + Math.sin(angle) * HIVE_LAIR.radius * along];
}

// --- the terminal ----------------------------------------------------------------------------------

function nearTerminal(ctx: GameContext): boolean {
  const me = ctx.scene.entity.get(ctx.player.userId);
  return me !== null && flat(me.position, greenObelisk(ctx)) <= TERMINAL_REACH;
}

function carried(ctx: GameContext, item: string): number {
  return ctx.player.inventory.count(BAG, item) + ctx.player.inventory.count(HOTBAR, item);
}

/** E at the Green Obelisk's foot: its terminal, listing each difficulty's tribute. */
export function obeliskPrompts(ctx: GameContext): PositionedPrompt[] {
  if (!nearTerminal(ctx) || hiveOf(ctx).arena.state().phase !== "idle") return [];
  const [x, , z] = greenObelisk(ctx);
  return [{ id: "obelisk:green", position: { x, z }, priority: 3, prompt: proximityPrompt({ radius: TERMINAL_REACH + 1, display: keybind("interact", "Green Obelisk · Summon the Hivemind"), invoke: command("obeliskUse") }) }];
}

export function useObelisk(ctx: GameContext): void {
  if (nearTerminal(ctx)) setScreen(ctx, "obelisk");
}

/** Pay a difficulty's tribute and open the portal. */
export function summonHivemind(ctx: GameContext, tierId: string): void {
  const tier = hiveTier(tierId);
  if (tier === null || !nearTerminal(ctx)) return;
  const result = hiveOf(ctx).arena.summon(tier.id, { count: (item) => carried(ctx, item), take: (item, count) => void takeAnywhere(ctx, item, count) }, { level: survivorLevel(ctx) }, ctx.time.now());
  if (!result.ok) {
    const check = result.check;
    const why = result.reason === "busy" ? "The Hivemind is already summoned" : check !== undefined && !check.requirementMet ? `Requires level ${tier.minLevel}` : `Missing ${check?.missing.map((entry) => `${entry.need - entry.have} ${itemLabel(entry.item)}`).join(", ") ?? "tribute"}`;
    ctx.game.notices.push({ text: why, tone: "deny" });
    return;
  }
  setScreen(ctx, null);
  ctx.game.notices.push({ text: `${tier.label} Hivemind summoned. The portal opens in ${Math.round(hiveOf(ctx).arena.secondsLeft(ctx.time.now()) ?? 0)} seconds: stay near the obelisk with your bots.`, tone: "success" });
}

/** What the terminal screen lists: each difficulty, its level and tribute against what the survivor carries. */
export function obeliskView(ctx: GameContext) {
  const level = survivorLevel(ctx);
  const arena = hiveOf(ctx).arena;
  return {
    busy: arena.state().phase !== "idle",
    tiers: HIVE_TIERS.map((tier) => {
      const check = arena.check(tier.id, (item) => carried(ctx, item), { level });
      return {
        id: tier.id,
        label: tier.label,
        minLevel: tier.minLevel,
        levelOk: check.requirementMet,
        ok: check.ok,
        tribute: Object.entries(tier.cost).map(([item, need]) => ({ item, label: itemLabel(item), need, have: carried(ctx, item) })),
        rewards: Object.entries(tier.rewards).map(([item, count]) => ({ item, label: itemLabel(item), count })),
      };
    }),
  };
}

// --- the fight -------------------------------------------------------------------------------------

/** Everyone the portal can take: the survivor and each living tame of theirs within range of the obelisk. */
function gather(ctx: GameContext): SummonCandidate[] {
  const obelisk = greenObelisk(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || flat(me.position, obelisk) > PORTAL_RANGE) return [];
  const out: SummonCandidate[] = [{ id: ctx.player.userId, kind: "survivor", at: [me.position[0], me.position[1], me.position[2]] }];
  for (const tame of tames(ctx)) if (flat(tame.at, obelisk) <= PORTAL_RANGE) out.push({ id: tame.id, kind: "companion", at: [tame.at[0], tame.at[1], tame.at[2]] });
  return out;
}

function callHive(ctx: GameContext, hive: Hive, count: number): void {
  for (let index = 0; index < count; index += 1) {
    // Out of the walls all round her.
    const id = spawnCreature(ctx, "hivedrone", lairSpot(0.85, (index / count) * Math.PI * 2 + ctx.rng() * 0.4), { level: 1 + Math.floor(ctx.rng() * 30) });
    if (id !== null) hive.hive.push(id);
  }
}

function clearLair(ctx: GameContext, hive: Hive): void {
  for (const id of [...hive.hive, ...(hive.boss === null ? [] : [hive.boss])]) removeCreatureNow(ctx, id);
  hive.boss = null;
  hive.phase = null;
  hive.hive = [];
  hive.spit = null;
  hive.tell = null;
}

function enter(ctx: GameContext, hive: Hive, tierId: string, admitted: readonly SummonCandidate[], refused: number): void {
  const tier = hiveTier(tierId)!;
  // ARK's portal pulls riders off their mounts; both go through.
  ridingOf(ctx).dismount(ctx.player.userId);
  const start = lairSpot(0.75, Math.PI);
  teleportPlayer(ctx, ctx.player.userId, { x: start[0], z: start[1], yaw: Math.PI / 2 });
  // The tames stand either side of the survivor, not between them and her.
  admitted
    .filter((entry) => entry.kind === "companion")
    .forEach((entry, index) => moveCreature(ctx, entry.id, lairSpot(0.8, Math.PI + (index % 2 === 0 ? 1 : -1) * (0.3 + Math.floor(index / 2) * 0.15))));
  // She waits in the middle of her lair.
  hive.boss = spawnCreature(ctx, tier.species, lairSpot(0, 0), { level: 1 });
  const health = hive.boss === null || hive.strength === 1 ? null : ctx.scene.entity.stats.get(hive.boss, "health");
  if (hive.boss !== null && health !== null) ctx.scene.entity.stats.set(hive.boss, "health", { max: health.max * hive.strength, current: health.max * hive.strength });
  hive.phase = createPhaseClock(HIVE_PHASES);
  // She greets them with a spit before she closes in.
  hive.nextSpit = ctx.time.now() + FIRST_SPIT;
  callHive(ctx, hive, HIVE_PHASES[0]!.hive);
  const left = refused > 0 ? ` ${refused} could not come through.` : "";
  ctx.game.notices.push({ text: `The ${tier.label} Hivemind's lair. Kill her!${left}`, tone: "deny" });
}

function fight(ctx: GameContext, hive: Hive, dt: number): void {
  const now = ctx.time.now();
  const arena = hive.arena;
  const me = ctx.scene.entity.get(ctx.player.userId);
  // A survivor no longer in the lair (dead, back on the beach) has left the fight; so has a tame that died.
  if (arena.inside(ctx.player.userId) && (me === null || !inLair(me.position))) arena.leave(ctx.player.userId);
  for (const id of arena.state().party["companion"] ?? []) if (!creatureAlive(ctx, id)) arena.leave(id);
  const health = hive.boss === null ? null : creatureHealth(ctx, hive.boss);
  if (health === null || hive.phase === null || arena.state().phase !== "fight") return;
  const step = advancePhase(HIVE_PHASES, hive.phase, health, dt);
  hive.phase = step.state;
  if (step.tell !== null) {
    hive.tell = { text: step.tell.id, until: now + step.tell.seconds };
    ctx.game.notices.push({ text: step.tell.id, tone: "deny" });
  }
  const phase = step.phase;
  if (step.changed) {
    callHive(ctx, hive, phase.hive);
    // She reaches into the technician's bots: for a while they are puppets of her signal, frozen, or enraged turned on you.
    const at = ctx.scene.entity.get(hive.boss!)?.position;
    if (phase.puppet > 0 && at !== undefined) puppetTames(ctx, at, HIVE_LAIR.radius + 10, phase.puppet, phase.turn === true);
  }
  const boss = ctx.scene.entity.get(hive.boss!);
  if (now >= hive.nextSpit && boss !== null && me !== null && arena.inside(ctx.player.userId)) {
    hive.nextSpit = now + phase.spitEvery;
    if (flat(boss.position, me.position) <= SPIT.range) {
      hive.spit = { at: now, from: [boss.position[0], boss.position[1] + 3, boss.position[2]], to: [me.position[0], me.position[1] + 1, me.position[2]] };
      ctx.scene.entity.effect({ from: boss.id, to: me.id, effect: "damage", via: { amount: SPIT.damage } });
      drugSurvivor(ctx, SPIT.torpor);
      webSurvivor(ctx, SPIT.webSlow, SPIT.webSeconds);
      ctx.scene.entity.floatText({ instanceId: me.id, text: "Webbed!", kind: "damage" });
    }
  }
}

/** The obelisk's clock: the portal, the fight, the win and the trip home. */
export function tickHivemind(ctx: GameContext, dt: number): void {
  const hive = hiveOf(ctx);
  const now = ctx.time.now();
  if (hive.tell !== null && hive.tell.until <= now) hive.tell = null;
  if (hive.arena.state().phase === "fight") fight(ctx, hive, dt);
  const events = hive.arena.tick(now, { targetAlive: () => hive.boss !== null && creatureAlive(ctx, hive.boss), gather: () => gather(ctx) });
  for (const event of events) {
    const tier = hiveTier(event.tier)!;
    if (event.type === "entered") enter(ctx, hive, event.tier, event.admitted, event.refused.length);
    else if (event.type === "closed") ctx.game.notices.push({ text: "The portal closed with nobody near the obelisk. The tribute is spent.", tone: "deny" });
    else if (event.type === "won") {
      if ((event.party["survivor"] ?? []).includes(ctx.player.userId)) for (const [item, count] of Object.entries(tier.rewards)) give(ctx, item, count);
      // Her hive dies with her.
      for (const id of hive.hive) slayCreature(ctx, id);
      ctx.game.notices.push({ text: `The ${tier.label} Hivemind is dead! ${Object.entries(tier.rewards).map(([item, count]) => `${count} ${itemLabel(item)}`).join(", ")}. Back to the obelisk in a minute.`, tone: "success" });
    } else if (event.type === "lost") {
      const companions = event.party["companion"] ?? [];
      for (const id of companions) slayCreature(ctx, id);
      clearLair(ctx, hive);
      ctx.game.notices.push({ text: companions.length > 0 ? `The Hivemind won. ${companions.length} bots left in her lair are lost.` : "The Hivemind won.", tone: "deny" });
    } else if (event.type === "returned") {
      const obelisk = greenObelisk(ctx);
      for (const entry of event.returns) {
        // Home where they stood, looking at the obelisk.
        if (entry.kind === "survivor") teleportPlayer(ctx, entry.id, { x: entry.to[0], z: entry.to[2], yaw: Math.atan2(obelisk[0] - entry.to[0], obelisk[2] - entry.to[2]) });
        else moveCreature(ctx, entry.id, [entry.to[0], entry.to[2]]);
      }
      clearLair(ctx, hive);
      ctx.game.notices.push({ text: "Back at the Green Obelisk", tone: "success" });
    }
  }
}

/** What the HUD and the world draw: the fight's phase and clock, her health and phase, the portal and her last spit. */
export function hiveView(ctx: GameContext) {
  const hive = hiveOf(ctx);
  const state = hive.arena.state();
  const now = ctx.time.now();
  const tier = state.tier === null ? null : hiveTier(state.tier);
  return {
    phase: state.phase,
    tier: tier?.label ?? null,
    secondsLeft: hive.arena.secondsLeft(now),
    inside: hive.arena.inside(ctx.player.userId),
    boss: hive.boss === null ? null : { id: hive.boss, health: creatureHealth(ctx, hive.boss) ?? 0, phase: hive.phase?.phaseId ?? null, at: ctx.scene.entity.get(hive.boss)?.position ?? null },
    hive: hive.hive.filter((id) => creatureAlive(ctx, id)).length,
    tell: hive.tell?.text ?? null,
    survivors: state.party["survivor"]?.length ?? 0,
    companions: state.party["companion"]?.length ?? 0,
  };
}

export type HiveView = ReturnType<typeof hiveView>;

/** The acid in flight, for the drawing: where it is now, or null. */
export function spitInFlight(ctx: GameContext): readonly [number, number, number] | null {
  const spit = hiveOf(ctx).spit;
  const t = spit === null ? 1 : (ctx.time.now() - spit.at) / SPIT_FLIGHT;
  if (spit === null || t < 0 || t >= 1) return null;
  const lerp = (i: number) => spit.from[i]! + (spit.to[i]! - spit.from[i]!) * t;
  return [lerp(0), lerp(1) + Math.sin(t * Math.PI) * 4, lerp(2)];
}

/** ARK's admin SetHealth on the Hivemind: her health to this share of its max, for proofs. */
export function setHiveHealth(ctx: GameContext, share: number): void {
  const boss = hiveOf(ctx).boss;
  const health = boss === null ? null : ctx.scene.entity.stats.get(boss, "health");
  if (boss === null || health === null) return;
  ctx.scene.entity.stats.set(boss, "health", { current: Math.max(0, Math.min(1, share)) * health.max });
}

/** ARK's server boss difficulty: each Hivemind summoned from now on has this share of her health. */
export function setHiveStrength(ctx: GameContext, share: number): void {
  hiveOf(ctx).strength = Math.max(0.0001, Math.min(1, share));
}

interface HiveSave {
  arena: SummonedEncounterState;
  boss: string | null;
  phase: PhaseClockState | null;
  hive: string[];
  nextSpit: number;
}

export function hiveSave(ctx: GameContext) {
  return {
    key: "fernwild.hive",
    snapshot: (): HiveSave => {
      const hive = hiveOf(ctx);
      return { arena: hive.arena.snapshot(), boss: hive.boss, phase: hive.phase, hive: [...hive.hive], nextSpit: hive.nextSpit };
    },
    hydrate: (data: HiveSave) => {
      const hive = hiveOf(ctx);
      hive.arena.restore(data.arena);
      hive.boss = data.boss;
      hive.phase = data.phase;
      hive.hive = [...data.hive];
      hive.nextSpit = data.nextSpit;
    },
  };
}

export function resetHivemind(ctx: GameContext): void {
  const hive = hiveOf(ctx);
  hive.arena.reset();
  hive.boss = null;
  hive.phase = null;
  hive.hive = [];
  hive.spit = null;
  hive.tell = null;
  hive.strength = 1;
}
