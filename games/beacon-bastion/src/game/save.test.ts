import { beforeEach, describe, expect, test } from "bun:test";
import { createGameSave } from "@jgengine/core/save/saveDocument";
import { memorySaveBackend } from "@jgengine/core/save/saveStore";
import type { HeadlessRunner } from "@jgengine/core/runtime/headlessRunner";
import { createPhaseClock } from "@jgengine/core/ai/phaseLadder";

import { STARTING_LIVES } from "./entities/base/catalog";
import { keep, keepBooks, towerLevel } from "./keep";
import { resetSession, session } from "./session";
import { advanceKeep, beaconRunner } from "./testing";
import { beaconSave, beaconSlots, captureDefense, checkpointKeep, defenseSystem, keepCanCheckpoint, keepForNewRun, keepIsUnsaved, keepOpens, legacySystem, loadSlot, newestKeep, prepareKeep, refreshBeaconSlots, saveToSlot, validDefenseSave, worldSystem } from "./save";
import { drawRelics, finishRun, freshLegacy, legacy, openingGold, upgradeLegacy, writeLegacy } from "./waves/legacy";
import { MINIBOSS_ID, bossProfile } from "./waves/manifest";
import { beginRun } from "./menu";
import { worldHeartbeat } from "./systems";
import { gamePhase } from "@jgengine/core/game/gamePhase";

let runner: HeadlessRunner;
const world = () => keep.of(runner.ctx);
beforeEach(() => {
  runner = beaconRunner("Beacon keep save");
});

const documentSave = () =>
  createGameSave({
    backend: memorySaveBackend(),
    game: "beacon-bastion-test",
    systems: [legacySystem(runner.ctx), worldSystem(runner.ctx), defenseSystem(runner.ctx)],
  });

/** A run with something to save on every section: towers, a build rising, purse, walls, a boss and a wave. */
function playedIntoWave(): void {
  for (let wave = 0; wave < 6; wave += 1) {
    session.encounter.openWave();
    session.encounter.completeWave();
  }
  runner.ui.invoke("beacon.place", { kind: "worker_farmer", slot: "plot-1" });
  world().set("keep.gold", 200);
  runner.ui.invoke("beacon.act", { action: "worker_farmer:trunk:1", target: "worker_farmer-1" });
  runner.ui.invoke("beacon.place", { kind: "worker_construction", slot: "plot-4" });
  advanceKeep(runner, 1);
  world().set("keep.lives", 11);
  world().set("keep.bounty_earned", 133);
  session.boss = {
    instanceId: "warden-1",
    unitId: MINIBOSS_ID,
    state: createPhaseClock(bossProfile(MINIBOSS_ID)!.phases),
    stance: "opening",
  };
}

describe("the keep's save document", () => {
  test("a playing heartbeat saves the standing tower and purse journal for a reopened defense", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    } });
    try {
      await prepareKeep(runner.ctx, "keep");
      beginRun(runner.ctx);
      expect(gamePhase(runner.ctx)).toBe("playing");
      runner.ui.invoke("beacon.place", { kind: "worker_farmer", slot: "plot-1" });
      advanceKeep(runner, 10);
      const [tower] = keep.of(runner.ctx).instances();
      expect(tower?.ready).toBe(true);
      expect(runner.ctx.scene.entity.get(tower!.id)).not.toBeNull();
      worldHeartbeat.update?.(runner.ctx, 1);
      await checkpointKeep(runner.ctx, 0);
      expect(data.has("game-save:beacon-bastion:keep")).toBe(true);
      const journal = keepBooks(runner.ctx).snapshot();
      expect(keepBooks(runner.ctx).entries().map((entry) => entry.reason)).toContain("tower-build");
      const reopened = beaconRunner("reopened");
      await loadSlot(reopened.ctx, "keep");
      expect(keep.of(reopened.ctx).instances()).toHaveLength(1);
      // the standing tower is back in the scene, not only in the keep's books
      expect(reopened.ctx.scene.entity.get(tower!.id)).not.toBeNull();
      expect(keepBooks(reopened.ctx).snapshot()).toEqual(journal);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  test("checkpoints only an owned keep and stops if its bytes change", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    const writes: string[] = [];
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); writes.push(key); },
      removeItem: (key: string) => { data.delete(key); },
    } });
    try {
      const key = "game-save:beacon-bastion:keep";
      data.set(key, "existing bytes");
      await prepareKeep(runner.ctx, "keep");
      expect(keepIsUnsaved(runner.ctx)).toBe(true);
      await checkpointKeep(runner.ctx, 10);
      expect(data.get(key)).toBe("existing bytes");
      expect(writes).toEqual([]);
      await prepareKeep(runner.ctx, "ward");
      expect(keepIsUnsaved(runner.ctx)).toBe(true);
      world().set("keep.gold", 321);
      for (let i = 0; i < 10; i++) await checkpointKeep(runner.ctx, 1);
      expect(keepIsUnsaved(runner.ctx)).toBe(false);
      const ward = "game-save:beacon-bastion:ward";
      expect(writes.filter(entry => entry === ward)).toHaveLength(10);
      const reloaded = beaconRunner("Reloaded keep");
      await loadSlot(reloaded.ctx, "ward");
      expect(keep.of(reloaded.ctx).num("keep.gold")).toBe(321);
      data.set(ward, "newer bytes from another window");
      await checkpointKeep(runner.ctx, 1);
      expect(data.get(ward)).toBe("newer bytes from another window");
      expect(keepIsUnsaved(runner.ctx)).toBe(true);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  test("the next district can checkpoint to its career's slot after the last district banks a hold", async () => {
    const { game } = await import("../game.config");
    const { activeMap } = await import("../maps");
    const start = activeMap();
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
      get length() { return data.size; },
      key: (index: number) => [...data.keys()][index] ?? null,
    } });
    try {
      game.scenes.build("main-street");
      const street = beaconRunner("Main Street");
      await prepareKeep(street.ctx, "keep");
      beginRun(street.ctx);
      keep.of(street.ctx).set("keep.held", true);
      finishRun(street.ctx);
      await saveToSlot(street.ctx, "keep");
      game.scenes.build("downtown");
      const downtown = beaconRunner("Downtown");
      await loadSlot(downtown.ctx, "keep");
      beginRun(downtown.ctx);
      expect(keepCanCheckpoint(downtown.ctx)).toBe(true);
      downtown.ui.invoke("beacon.place", { kind: "worker_barista", slot: "plot-1" });
      advanceKeep(downtown, 10);
      worldHeartbeat.update?.(downtown.ctx, 1);
      await checkpointKeep(downtown.ctx, 0);
      const kept = await beaconSave(downtown.ctx).peek("keep");
      expect(kept.kind).toBe("loaded");
      if (kept.kind !== "loaded") throw new Error("Downtown did not checkpoint");
      expect(kept.value.systems["defense"]).toMatchObject({ map: "downtown" });
      expect(kept.value.systems["world"]).toMatchObject({ instances: { "worker_barista-1": { kind: "worker_barista", ready: true } } });
    } finally {
      game.scenes.build(start);
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  test("opening or preparing another keep does not overwrite the one left behind", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    } });
    try {
      const save = beaconSave(runner.ctx);
      await save.save();
      const key = "game-save:beacon-bastion:keep";
      const originalBytes = data.get(key);
      expect(originalBytes).toBeDefined();
      world().set("keep.gold", 999);
      await loadSlot(runner.ctx, "ward");
      expect(data.get(key)).toBe(originalBytes);
      await save.save();
      const wardKey = "game-save:beacon-bastion:ward";
      const wardBytes = data.get(wardKey);
      world().set("keep.gold", 888);
      await prepareKeep(runner.ctx, "beacon");
      expect(data.get(wardKey)).toBe(wardBytes);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
  test("a street an older build kept is listed as such, never resumed or picked for a new day, and its bytes stay", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const data = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
      get length() { return data.size; },
      key: (index: number) => [...data.keys()][index] ?? null,
    } });
    try {
      const save = beaconSave(runner.ctx);
      await save.switchSlot("ward", { flush: false });
      await save.save();
      // The newest keep on the shelf is Beacon Bastion's: an archer tower on a plot.
      const wardBytes = data.get("game-save:beacon-bastion:ward")!;
      const old = JSON.parse(wardBytes);
      old.value.savedAt = (old.value.savedAt ?? 0) + 1;
      const plot = Object.keys(keep.def.slots?.["plot"] ?? {})[0]!;
      old.value.systems.world.instances = { t1: { kind: "tower_archer", slot: plot, ready: true, facts: {} } };
      const oldBytes = JSON.stringify(old);
      data.set("game-save:beacon-bastion:keep", oldBytes);
      await refreshBeaconSlots(runner.ctx);
      const listed = beaconSlots.get("keep")!;
      expect(listed.empty).toBe(false);
      expect(keepOpens(listed)).toBe(false);
      expect(listed.name).toContain("older build");
      expect(keepOpens(beaconSlots.get("ward")!)).toBe(true);
      expect(beaconSlots.mostRecent()?.id).toBe("keep");
      expect(newestKeep()).toBe("ward");
      expect(keepForNewRun()).toBe("beacon");
      const raiders = JSON.parse(wardBytes);
      raiders.value.systems.defense.creeps = [{ instanceId: "r1", catalogId: "raider_scout", path: { position: [0, 0, 0], target: 1, heading: 0, done: false, distanceTravelled: 0 } }];
      expect(validDefenseSave(raiders.value.systems.defense)).toBe(false);
      expect(data.get("game-save:beacon-bastion:keep")).toBe(oldBytes);
      const emptyOldStreet = JSON.parse(wardBytes);
      emptyOldStreet.value.systems.campaign.difficulty = "knight";
      const emptyOldBytes = JSON.stringify(emptyOldStreet);
      data.set("game-save:beacon-bastion:keep", emptyOldBytes);
      await refreshBeaconSlots(runner.ctx);
      expect(keepOpens(beaconSlots.get("keep")!)).toBe(false);
      expect(newestKeep()).toBe("ward");
      expect(data.get("game-save:beacon-bastion:keep")).toBe(emptyOldBytes);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  test("the world section brings back purse, walls, towers with their levels and a build mid-rise", async () => {
    playedIntoWave();
    const facts = { ...world().facts() };
    const save = documentSave();
    await save.save();

    // A fresh defense, as a reload would build it, then the document read back.
    runner.ui.invoke("beacon.act", { action: "sell", target: "worker_farmer-1" });
    advanceKeep(runner, 0.25);
    resetSession();
    await save.load();

    expect(world().facts()).toEqual(facts);
    expect(towerLevel(world(), "worker_farmer-1")).toBe(2);
    expect(runner.ctx.scene.entity.get("worker_farmer-1")).not.toBeNull();
    expect(world().orders("build")[0]?.progress).toBeCloseTo(1 / 3);
    expect(session.encounter.view().wave).toBe(7);
    expect(session.boss?.unitId).toBe(MINIBOSS_ID);
    advanceKeep(runner, 3);
    expect(runner.ctx.scene.entity.get("worker_construction-2")).not.toBeNull();
  });

  test("a document from before the keep was a world loads as a fresh keep with its old purse and walls", async () => {
    const written = new Map<string, string>();
    const backend = {
      read: (key: string) => Promise.resolve(written.get(key) ?? null),
      write: (key: string, value: string) => Promise.resolve(void written.set(key, value)),
      remove: (key: string) => Promise.resolve(void written.delete(key)),
    };
    const old = createGameSave({ backend, game: "beacon-bastion-test", systems: [defenseSystem(runner.ctx)] });
    await old.save();
    // Rewrite the stored section the way the old build wrote it: purse, lives and towers inside `defense`.
    const [key, stored] = [...written.entries()].find(([, value]) => value.includes("\"defense\""))!;
    const document = JSON.parse(stored);
    Object.assign(document.value.systems.defense, {
      gold: 77,
      lives: 9,
      waveReady: true,
      waveStarted: true,
      lastWaveBonus: 0,
      gameOver: false,
      victory: false,
      towerSeq: 1,
      towers: [{ instanceId: "tower-1", catalogId: "worker_farmer", plotId: "plot-1", level: 2, cooldownSeconds: 0 }],
      queue: { jobs: [] },
    });
    written.set(key, JSON.stringify(document));

    runner.ui.invoke("beacon.place", { kind: "worker_farmer", slot: "plot-2" });
    const loaded = createGameSave({ backend, game: "beacon-bastion-test", systems: [legacySystem(runner.ctx), worldSystem(runner.ctx), defenseSystem(runner.ctx)] });
    await loaded.load();

    expect(world().num("keep.gold")).toBe(77);
    expect(world().num("keep.lives")).toBe(9);
    expect(world().fact("keep.wave_started")).toBe(true);
    expect(world().instances()).toEqual([]);
  });

  test("an unreadable world section falls back to a fresh keep instead of a half-built field", () => {
    const system = worldSystem(runner.ctx);
    runner.ui.invoke("beacon.place", { kind: "worker_farmer", slot: "plot-2" });
    system.restore({ time: 0, facts: { "keep.gold": 5, "keep.lives": 3 }, log: [], instances: { "ghost-1": { kind: "tower_ghost", slot: "plot-9", ready: true } } });
    expect(world().instances()).toEqual([]);
    expect(world().num("keep.gold")).toBe(openingGold(legacy.read(runner.ctx)));
    expect(world().num("keep.lives")).toBe(STARTING_LIVES);
    system.restore("not a world");
    expect(world().num("keep.lives")).toBe(STARTING_LIVES);
  });

  test("the defense section is only the live sim: director, tech, parcels, bought lots and the boss", () => {
    playedIntoWave();
    const snapshot = JSON.parse(JSON.stringify(captureDefense(runner.ctx)));
    expect(validDefenseSave(snapshot)).toBe(true);
    expect(Object.keys(snapshot).sort()).toEqual(["abilities", "boss", "clock", "countdown", "creepSeq", "creeps", "encounter", "map", "openingComposition", "parcels", "pressure", "spares"]);
  });

  test("the bank is its own section, so a new run does not clear it", async () => {
    playedIntoWave();
    const banked = {
      standing: 18,
      bankedGold: 120,
      offer: drawRelics("beacon:save"),
      run: { session: 3, closed: 2, carried: 0, optionId: "watch" },
    };
    writeLegacy(runner.ctx, banked);
    expect(world().fact("keep.banked")).toBe(false);

    const save = documentSave();
    await save.save();

    resetSession();
    writeLegacy(runner.ctx, freshLegacy());
    await save.load();

    expect(legacy.read(runner.ctx)).toEqual(banked);
    expect(session.encounter.view().wave).toBe(7);
  });

  test("an unreadable bank section is refused rather than half applied", async () => {
    expect(upgradeLegacy({ standing: -1, runs: 0, bankedGold: 0, boonId: null, offer: [] })).toBeNull();
    expect(upgradeLegacy({ standing: 1, runs: 0 })).toBeNull();
    expect(upgradeLegacy(freshLegacy())).not.toBeNull();

    const save = createGameSave({
      backend: memorySaveBackend(),
      game: "beacon-bastion-test",
      systems: [legacySystem(runner.ctx)],
    });
    await save.save();
    writeLegacy(runner.ctx, { ...freshLegacy(), standing: 99 });
    await save.load();
    expect(legacy.read(runner.ctx).standing).toBe(0);
  });
});
