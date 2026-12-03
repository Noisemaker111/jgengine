import { createGameSave, GAME_SAVE_VERSION, type GameSave, type GameSaveSystem } from "@jgengine/core/save/saveDocument";
import { localSaveBackend } from "@jgengine/core/save/saveStore";
import { createSaveSlots, slotNumber, type SaveSlotMeta, type SaveSlots } from "@jgengine/core/save/saveSlots";
import { gameSaveSlotSource, refreshSaveSlots, type SaveSlotsRefresh } from "@jgengine/core/save/saveSlotIndex";
import type { PathFollowState } from "@jgengine/core/nav/pathFollow";
import { perContext } from "@jgengine/core/runtime/perContext";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import type { ClockSnapshot } from "@jgengine/core/time/simClock";
import type { LedgerState } from "@jgengine/core/economy/transactionLedger";
import type { WorldFactValue, WorldModelState } from "@jgengine/core/worldModel/worldModel";

import { BASE_CATALOG_ID, BASE_ENTITY_ID } from "./entities/base/catalog";
import { CREEP_CATALOG, creepDef } from "./entities/enemies/catalog";
import { resetProjectiles } from "./combat/pendingProjectiles";
import { keep, keepBooks, resetKeep, spawnStandingTowers } from "./keep";
import { newShield, newSpeedStats, resetSession, session, type BossRuntime } from "./session";
import { freshLegacy, openingKeep, readLegacy, relicLoop, upgradeLegacy, writeLegacy } from "./waves/legacy";
import { campaign, freshCampaign, readCampaign } from "./campaign";
import { seasonProgress } from "./season";
import { bindRunMode } from "./waves/mode";
import type { AbilityKitState } from "@jgengine/core/combat/abilityKit";
import type { WaveCountdownState } from "@jgengine/core/waves/waveCountdown";
import { MINIBOSS_ID } from "./waves/manifest";
import type { EncounterState } from "@jgengine/core/waves/encounter";
import type { PressurePlan } from "@jgengine/core/waves/pressure";
import { KEEP_POINT, ROUTES, SPAWN_POINT_KEY } from "./world/path";
import { captureKeepThumb, keepProfile } from "./thumbs";
import { defineStore } from "@jgengine/core/store/defineStore";
import { activeMap, type MapId } from "../maps";

/** The streets a player can keep. One document per street, all inside the shared save document (slot ids keep their first names). */
export const KEEP_SLOTS = ["keep", "ward", "beacon"] as const;
export const KEEP_LABEL: Record<string, string> = { keep: "Maple Street", ward: "Elm Street", beacon: "Oak Street" };

/** A document written before the keep was a world: its purse, walls and wave flags sat in this section. */
interface PreWorldFields {
  gold?: number;
  lives?: number;
  waveReady?: boolean;
  waveStarted?: boolean;
  lastWaveBonus?: number;
  bountyEarned?: number;
  banked?: boolean;
  gameOver?: boolean;
  victory?: boolean;
}

/**
 * The real-time half of a run as the save document stores it: the clock, the wave director, the
 * boss and every piece of tech mid-route. Cash, attention, plots, workers and hires are the `world` section.
 */
export interface DefenseSave extends PreWorldFields {
  clock: ClockSnapshot;
  encounter: EncounterState;
  pressure: PressurePlan;
  boss: BossRuntime | null;
  openingComposition: string[];
  creepSeq: number;
  creeps: {
    instanceId: string;
    catalogId: string;
    path: PathFollowState;
    route?: string;
    shield?: number;
    healIn?: number;
    notifyIn?: number;
    alive?: number;
    dropped?: boolean;
    installing?: number;
    updated?: boolean;
    power?: number | null;
  }[];
  /** Plots a drone's parcel is blocking. */
  parcels?: string[];
  /** Spare lots the town bought open this day. */
  spares?: string[];
  /** The map the day was played on; its plots only fit that map. */
  map?: MapId;
  /** The clock to the next wave and what an early call would pay. */
  countdown?: WaveCountdownState;
  /** Ability cooldowns. */
  abilities?: AbilityKitState;
}

export function captureDefense(ctx: GameContext): DefenseSave {
  return {
    clock: ctx.time.snapshot(),
    encounter: session.encounter.snapshot(),
    pressure: { ...session.pressure },
    boss: session.boss === null ? null : { instanceId: session.boss.instanceId, unitId: session.boss.unitId, state: { ...session.boss.state }, stance: session.boss.stance },
    openingComposition: [...session.openingComposition],
    creepSeq: session.creepSeq,
    creeps: [...session.creeps.values()].map((creep) => ({
      instanceId: creep.instanceId,
      catalogId: creep.catalogId,
      path: creep.path,
      route: creep.route,
      shield: creep.shield?.current() ?? 0,
      healIn: creep.healIn,
      notifyIn: creep.notifyIn,
      alive: creep.alive,
      dropped: creep.dropped,
      installing: creep.installing,
      updated: creep.updated,
      power: creep.power,
    })),
    countdown: session.countdown.snapshot(),
    parcels: [...session.parcels],
    spares: [...session.sinks.spares],
    map: activeMap(),
    abilities: session.abilities.state(),
  };
}

/** Whether this load restored a keep world, or a pre-world document left the keep fresh. */
const worldLoaded = perContext(() => ({ restored: false }));

/**
 * Put a stored run back on the live world: the same raiders on the same stretch of route. Active frost
 * slows ride on a 1.6 s stat modifier, so they restart from clean. A pre-world document carries its
 * purse, walls and wave flags here; they move into the fresh keep, and its towers are not kept.
 */
export function restoreDefense(ctx: GameContext, save: DefenseSave): void {
  ctx.time.hydrate(save.clock);
  // The campaign section loads first, so the career's mode says which waves this run was on.
  bindRunMode(campaign.read(ctx).mode);
  for (const id of [...session.creeps.keys(), BASE_ENTITY_ID]) ctx.scene.entity.despawn(id);
  resetSession();
  resetProjectiles();

  session.encounter.restore(save.encounter);
  session.pressure = { ...save.pressure };
  session.boss = save.boss === null ? null : {
    instanceId: save.boss.instanceId,
    unitId: save.boss.unitId ?? MINIBOSS_ID,
    state: { ...save.boss.state },
    stance: save.boss.stance,
  };
  session.openingComposition = [...save.openingComposition];
  session.creepSeq = save.creepSeq;

  ctx.scene.entity.spawn(BASE_CATALOG_ID, { id: BASE_ENTITY_ID, position: KEEP_POINT, role: "prop" });
  if (!worldLoaded(ctx).restored) migratePreWorld(ctx, save);
  session.parcels = new Set((save.parcels ?? []).filter((id) => typeof id === "string"));
  session.sinks.spares = new Set((save.spares ?? []).filter((id) => typeof id === "string"));

  if (save.countdown !== undefined) session.countdown.restore(save.countdown);
  if (save.abilities !== undefined) session.abilities.restore(save.abilities);
  for (const creep of save.creeps) {
    // Something saved under a name this build no longer fields is left off the street.
    if (CREEP_CATALOG[creep.catalogId] === undefined) continue;
    const def = creepDef(creep.catalogId);
    ctx.scene.entity.spawn(creep.catalogId, { id: creep.instanceId, position: creep.path.position, role: "npc" });
    ctx.scene.entity.setPose(creep.instanceId, { position: creep.path.position, rotationY: creep.path.heading });
    const route = typeof creep.route === "string" && ROUTES[creep.route] !== undefined ? creep.route : SPAWN_POINT_KEY;
    const shield = def.shield === undefined ? null : newShield(ctx, creep.instanceId, def.shield);
    if (shield !== null) ctx.scene.entity.stats.set(creep.instanceId, "shield", { current: Math.max(0, Math.min(def.shield!.max, creep.shield ?? def.shield!.max)) });
    session.creeps.set(creep.instanceId, {
      instanceId: creep.instanceId,
      catalogId: creep.catalogId,
      route,
      path: { ...creep.path },
      speedStats: newSpeedStats(def.speed),
      shield,
      healIn: creep.healIn ?? def.heals?.everySeconds ?? 0,
      notifyIn: creep.notifyIn ?? def.notify?.everySeconds ?? 0,
      alive: creep.alive ?? 0,
      dropped: creep.dropped ?? false,
      installing: creep.installing ?? 0,
      updated: creep.updated ?? false,
      power: def.power === undefined ? null : (typeof creep.power === "number" ? creep.power : def.power.max),
    });
  }
}

function migratePreWorld(ctx: GameContext, save: PreWorldFields): void {
  const world = keep.of(ctx);
  const facts: [string, WorldFactValue | undefined][] = [
    ["keep.gold", save.gold],
    ["keep.lives", save.lives],
    ["keep.wave_ready", save.waveReady],
    ["keep.wave_started", save.waveStarted],
    ["keep.last_bonus", save.lastWaveBonus],
    ["keep.bounty_earned", save.bountyEarned],
    ["keep.banked", save.banked],
    ["keep.fallen", save.gameOver],
    ["keep.held", save.victory],
  ];
  for (const [key, value] of facts) if (value !== undefined && typeof value === typeof world.fact(key)) world.set(key, value);
  world.set("keep.wave", session.encounter.view().wave);
}

const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const waypoint = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 3 && value.every(number);

/** A document this build can actually restore, rather than a half-applied world. */
export function validDefenseSave(value: unknown): value is DefenseSave {
  if (typeof value !== "object" || value === null) return false;
  const save = value as DefenseSave;
  return (
    typeof save.clock === "object" && save.clock !== null && number(save.clock.now) &&
    typeof save.encounter === "object" && save.encounter !== null && Number.isSafeInteger(save.encounter.wave) &&
    typeof save.pressure === "object" && save.pressure !== null && Number.isSafeInteger(save.pressure.tier) &&
    Array.isArray(save.openingComposition) && Number.isSafeInteger(save.creepSeq) &&
    Array.isArray(save.creeps) && save.creeps.every((creep) =>
      typeof creep?.instanceId === "string" && typeof creep.catalogId === "string" && CREEP_CATALOG[creep.catalogId] !== undefined &&
      typeof creep.path === "object" && creep.path !== null && waypoint(creep.path.position) && number(creep.path.target) &&
      number(creep.path.heading) && typeof creep.path.done === "boolean" && number(creep.path.distanceTravelled))
  );
}

/**
 * A stored keep world this build can run: facts, a clock and a log, with every tower a kind and plot
 * this declaration still has. Anything else falls back to a fresh keep instead of a half-built field.
 */
export function validWorldSave(value: unknown): value is WorldModelState {
  if (typeof value !== "object" || value === null) return false;
  const state = value as WorldModelState;
  if (!number(state.time) || typeof state.facts !== "object" || state.facts === null || !Array.isArray(state.log)) return false;
  if (!number(state.facts["keep.gold"]) || !number(state.facts["keep.lives"])) return false;
  const plots = new Set(Object.keys(keep.def.slots?.["plot"] ?? {}));
  return Object.values(state.instances ?? {}).every((tower) =>
    typeof tower === "object" && tower !== null && keep.def.kinds?.[tower.kind] !== undefined &&
    typeof tower.slot === "string" && plots.has(tower.slot) && typeof tower.ready === "boolean");
}

/**
 * Whether this build can run a stored keep: every worker in its world a trade this build hires, and every
 * piece of tech in its day one this build fields. A keep from before the town was Do Not Disturb (towers
 * `tower_*`, raiders `raider_*`) fails: it is listed as an older build's, never resumed or picked for a new
 * day while another street is free, and its bytes stay where they are.
 */
export function keepThisBuildRuns(systems: Readonly<Record<string, unknown>>): boolean {
  const career = systems["campaign"];
  if (typeof career === "object" && career !== null && "difficulty" in career
    && (career.difficulty === "squire" || career.difficulty === "knight" || career.difficulty === "warlord")) return false;
  if (systems["world"] !== undefined && !validWorldSave(systems["world"])) return false;
  return systems["defense"] === undefined || validDefenseSave(systems["defense"]);
}

/** Whether a listed keep is one this build can open (see {@link keepThisBuildRuns}). */
export function keepOpens(slot: SaveSlotMeta): boolean {
  return !slot.empty && slotNumber(slot, "olderBuild") !== 1;
}

const boundSave = perContext(() => ({ save: null as GameSave | null }));
const checkpoints = perContext(() => ({ slot: null as string | null, raw: null as string | null, elapsed: 0, pending: null as Promise<void> | null, guarding: false, failed: false }));
const unsavedKeep = defineStore<boolean>("beacon:unsaved", () => true);

function keepBytes(slot: string): string | null {
  return localStorage.getItem(`game-save:beacon-bastion:${slot}`);
}

function resumableKeep(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const document: unknown = JSON.parse(raw);
    if (typeof document !== "object" || document === null || !("version" in document) || document.version !== GAME_SAVE_VERSION || !("value" in document)) return false;
    const value = document.value;
    if (typeof value !== "object" || value === null || !("game" in value) || value.game !== "beacon-bastion" || !("systems" in value)) return false;
    const systems = value.systems;
    if (typeof systems !== "object" || systems === null) return false;
    return "world" in systems && validWorldSave(systems.world) && "defense" in systems && validDefenseSave(systems.defense)
      && "legacy" in systems && upgradeLegacy(systems.legacy) !== null;
  } catch { return false; }
}

/** Whether this defense has a slot it may update automatically. */
export function keepIsUnsaved(ctx: GameContext): boolean {
  return unsavedKeep.read(ctx);
}

export function keepCanCheckpoint(ctx: GameContext): boolean {
  const state = checkpoints(ctx);
  return state.slot !== null && !state.failed;
}

/** Save a live defense at most once a second, only while its slot still contains our last write. */
export function checkpointKeep(ctx: GameContext, dt: number): Promise<void> | undefined {
  const state = checkpoints(ctx);
  if (state.pending !== null) return state.pending;
  if (state.slot === null || state.failed) return;
  state.elapsed += dt;
  if (state.elapsed < 1) return;
  state.elapsed = 0;
  const save = beaconSave(ctx);
  const slot = state.slot;
  try {
    if (save.slot() !== slot || keepBytes(slot) !== state.raw) { state.failed = true; unsavedKeep.write(ctx, true); return; }
  } catch { state.failed = true; unsavedKeep.write(ctx, true); return; }
  state.guarding = true;
  const pending = save.save().then(() => {
    if (save.status() === "error") { state.failed = true; unsavedKeep.write(ctx, true); return; }
    state.raw = keepBytes(slot);
    unsavedKeep.write(ctx, false);
  }).catch(() => { state.failed = true; unsavedKeep.write(ctx, true); }).finally(() => { state.guarding = false; state.pending = null; });
  state.pending = pending;
  return pending;
}

/** Save on withdrawal without taking ownership of a different or externally changed keep. */
export async function withdrawKeep(ctx: GameContext): Promise<void> {
  await checkpoints(ctx).pending;
  if (!keepCanCheckpoint(ctx)) return;
  await captureKeepThumb();
  await checkpointKeep(ctx, 1);
  if (!keepCanCheckpoint(ctx)) throw new Error("The street changed or could not be saved.");
  await refreshBeaconSlots(ctx);
}

/** The keep's world as one save section: purse, walls, towers and their levels, builds under way. */
export function worldSystem(ctx: GameContext): GameSaveSystem {
  const freshKeep = () => {
    resetKeep(ctx, openingKeep(ctx));
    worldLoaded(ctx).restored = false;
  };
  return {
    name: "world",
    snapshot: () => keep.of(ctx).snapshot(),
    restore: (section) => {
      if (!validWorldSave(section)) return freshKeep();
      for (const tower of keep.of(ctx).instances()) ctx.scene.entity.despawn(tower.id);
      keep.of(ctx).restore(section);
      // A loaded keep opens its books at the purse it brought; the `books` section, when saved, replaces them.
      keepBooks(ctx).reset("load");
      spawnStandingTowers(ctx);
      worldLoaded(ctx).restored = true;
    },
    reset: freshKeep,
  };
}

/**
 * The keep's books as their own section, after the world: a restore puts the saved journal back and
 * squares it to the purse the world brought. A fresh or older keep keeps the books the world opened.
 */
export function booksSystem(ctx: GameContext): GameSaveSystem {
  return {
    name: "books",
    snapshot: () => keepBooks(ctx).snapshot(),
    restore: (section) => {
      if (!worldLoaded(ctx).restored || typeof section !== "object" || section === null) return;
      keepBooks(ctx).restore(section as LedgerState, "load");
    },
  };
}

/** The run's real-time half, as one save section: the director, the raiders on the road and the Warden. */
export function defenseSystem(ctx: GameContext): GameSaveSystem {
  return {
    name: "defense",
    snapshot: () => captureDefense(ctx),
    restore: (section) => {
      if (validDefenseSave(section)) restoreDefense(ctx, section);
    },
    reset: () => {
      for (const id of session.creeps.keys()) ctx.scene.entity.despawn(id);
      resetSession();
      resetProjectiles();
    },
  };
}

/**
 * What the keep has banked, as its own section: a new defense clears the field but not what the last
 * one left behind, and an empty keep resets it to nothing banked.
 */
/** The frame the keep was left in - a save card shows it. */
export function profileSystem(): GameSaveSystem {
  return {
    name: "profile",
    snapshot: () => ({ commander: keepProfile.commander, thumbnail: keepProfile.thumbnail }),
    restore: (next) => {
      const value = next as { commander?: string | null; thumbnail?: string | null };
      keepProfile.commander = typeof value.commander === "string" ? value.commander : null;
      keepProfile.thumbnail = typeof value.thumbnail === "string" ? value.thumbnail : null;
    },
    reset: () => {
      keepProfile.commander = null;
      keepProfile.thumbnail = null;
    },
  };
}

/** The keep's campaign: its difficulty, best stars and the war council's seats. */
export function campaignSystem(ctx: GameContext): GameSaveSystem {
  return {
    name: "campaign",
    snapshot: () => campaign.read(ctx),
    restore: (section) => campaign.write(ctx, readCampaign(section) ?? freshCampaign()),
    reset: () => campaign.write(ctx, freshCampaign()),
  };
}

export function legacySystem(ctx: GameContext): GameSaveSystem {
  return {
    name: "legacy",
    // The engine loop is the owner of the run in progress, so the section carries its own state.
    snapshot: () => ({ ...readLegacy(ctx), run: relicLoop(ctx).snapshot() }),
    restore: (section) => {
      const stored = upgradeLegacy(section);
      if (stored !== null) writeLegacy(ctx, stored);
    },
    reset: () => writeLegacy(ctx, freshLegacy()),
  };
}

/** The one save document for this run's world; the store keys it by context. */
export function beaconSave(ctx: GameContext): GameSave {
  const slot = boundSave(ctx);
  if (slot.save !== null) return slot.save;
  const save = createGameSave({
    backend: localSaveBackend({
      getItem: key => localStorage.getItem(key),
      setItem: (key, value) => {
        const state = checkpoints(ctx);
        if (state.guarding && state.slot !== null && key === `game-save:beacon-bastion:${state.slot}` && localStorage.getItem(key) !== state.raw) {
          throw new Error("Keep changed in another window");
        }
        localStorage.setItem(key, value);
      },
      removeItem: key => localStorage.removeItem(key),
      get length() { return localStorage.length; },
      key: index => localStorage.key(index),
    }),
    game: "beacon-bastion",
    slot: KEEP_SLOTS[0],
    clock: () => ctx.time.now(),
    playtime: () => ctx.time.now(),
    // The bank first, so a keep with no stored world opens with the purse that bank allows.
    systems: [campaignSystem(ctx), legacySystem(ctx), worldSystem(ctx), booksSystem(ctx), defenseSystem(ctx), profileSystem()],
  });
  slot.save = save;
  return save;
}

/** A non-empty text field of the saved profile system, or `null`. */
function profileText(profile: unknown, key: "commander" | "thumbnail"): string | null {
  if (typeof profile !== "object" || profile === null || !(key in profile)) return null;
  const value: unknown = Reflect.get(profile, key);
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The save-select index the menus render — filled from the documents, never from a flag. */
export const beaconSlots: SaveSlots = createSaveSlots({
  capacity: KEEP_SLOTS.length,
  slots: KEEP_SLOTS.map((id) => ({ id, empty: true, meta: {} })),
});

/** Re-read every keep's document into the menu index. `savedAt` and playtime come from the document. */
export function refreshBeaconSlots(ctx: GameContext): Promise<SaveSlotsRefresh> {
  return refreshSaveSlots(gameSaveSlotSource(beaconSave(ctx)), beaconSlots, {
    nameOf: (slot, document) => {
      if (!keepThisBuildRuns(document.systems)) return `${KEEP_LABEL[slot] ?? slot} · kept by an older build`;
      const commander = profileText(document.systems["profile"], "commander");
      if (commander !== null) return commander;
      const defense = document.systems["defense"];
      const wave = validDefenseSave(defense) ? defense.encounter.wave + 1 : 1;
      return `${KEEP_LABEL[slot] ?? slot} · wave ${wave}`;
    },
    metaOf: (_slot, document): Record<string, string | number> => {
      if (!keepThisBuildRuns(document.systems)) return { olderBuild: 1 };
      const defense = document.systems["defense"];
      if (!validDefenseSave(defense)) return {};
      const profile = document.systems["profile"];
      const commander = profileText(profile, "commander");
      const thumbnail = profileText(profile, "thumbnail");
      const world = document.systems["world"];
      const facts = validWorldSave(world) ? world.facts : { "keep.gold": defense.gold ?? 0, "keep.lives": defense.lives ?? 0 };
      return {
        ...(commander === null ? {} : { character: commander }),
        gold: Number(facts["keep.gold"] ?? 0),
        lives: Number(facts["keep.lives"] ?? 0),
        wave: defense.encounter.wave + 1,
        map: defense.map ?? "main-street",
        season: seasonProgress(readCampaign(document.systems["campaign"]) ?? freshCampaign()).held,
        overtime: (readCampaign(document.systems["campaign"]) ?? freshCampaign()).overtime[0]?.wave ?? 0,
        ...(thumbnail === null ? {} : { thumbnail }),
      };
    },
  });
}

/** Keep a run under a specific keep: switch the document to it, then write the live state. */
export async function saveToSlot(ctx: GameContext, slot: string): Promise<void> {
  await checkpoints(ctx).pending;
  const save = beaconSave(ctx);
  await captureKeepThumb();
  if (save.slot() !== slot) await save.switchSlot(slot);
  await save.save();
  const state = checkpoints(ctx);
  if (save.status() === "error") { state.failed = true; unsavedKeep.write(ctx, true); throw new Error("The street could not be saved."); }
  state.slot = slot;
  state.raw = keepBytes(slot);
  state.failed = false;
  unsavedKeep.write(ctx, false);
  await refreshBeaconSlots(ctx);
}

/** Read a keep back into the live world without saving over it first. */
export async function loadSlot(ctx: GameContext, slot: string): Promise<void> {
  await checkpoints(ctx).pending;
  const save = beaconSave(ctx);
  if (save.slot() === slot) {
    await save.load();
  } else {
    await save.switchSlot(slot, { flush: false });
  }
  const state = checkpoints(ctx);
  try { state.raw = keepBytes(slot); } catch { state.raw = null; }
  state.slot = resumableKeep(state.raw) ? slot : null;
  state.elapsed = 0;
  state.failed = false;
  unsavedKeep.write(ctx, state.slot === null);
}

export function firstEmptyKeep(): string | null {
  const empty = beaconSlots.list().find((slot) => slot.empty);
  return empty?.id ?? null;
}

const byAge = (a: SaveSlotMeta, b: SaveSlotMeta) => (a.savedAt ?? 0) - (b.savedAt ?? 0);

/**
 * Where a new defense goes: an empty keep, else the oldest one this build opens, and an older build's keep
 * only when every street holds one.
 */
export function keepForNewRun(): string | null {
  const empty = firstEmptyKeep();
  if (empty !== null) return empty;
  const held = beaconSlots.list().filter((slot) => !slot.empty).sort(byAge);
  return (held.find(keepOpens) ?? held[0])?.id ?? null;
}

/** The keep `Continue` resumes: the newest document this build opens, not a remembered flag. */
export function newestKeepSlot(): SaveSlotMeta | null {
  return beaconSlots.list().filter(keepOpens).sort(byAge).at(-1) ?? null;
}

export function newestKeep(): string | null {
  return newestKeepSlot()?.id ?? null;
}

/** Draft a fresh run into a keep: the run that follows is saved under that keep. */
export async function prepareKeep(ctx: GameContext, slot: string): Promise<void> {
  await checkpoints(ctx).pending;
  const save = beaconSave(ctx);
  // Switching only loads documents; a fresh run overwrites nothing until it saves.
  if (save.slot() !== slot) await save.switchSlot(slot, { flush: false });
  const state = checkpoints(ctx);
  let raw: string | null;
  try { raw = keepBytes(slot); } catch { state.slot = null; state.failed = true; unsavedKeep.write(ctx, true); return; }
  state.slot = raw === null ? slot : null;
  state.raw = raw;
  state.elapsed = 0;
  state.failed = false;
  unsavedKeep.write(ctx, true);
}

