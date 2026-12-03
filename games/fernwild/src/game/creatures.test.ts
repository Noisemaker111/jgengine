import { expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { createHeadlessRunner, type HeadlessRunner } from "@jgengine/core/runtime/headlessRunner";

import { game } from "../game.config";
import { onNewPlayer, technicianStart, systems } from "../loop";
import { world } from "../world";
import { BAG, BAG_SLOTS, HOTBAR, HOTBAR_SLOTS } from "./bags";
import { content } from "./content";
import { airliftView, creatureCard, creaturesView } from "./creatures";
import { itemTraits } from "./data/items";
import { openScreen } from "./screens";
import { nearestHarvestable } from "./technician";
import { editorLayers } from "../editorLayers";
import { markersOfKind } from "@jgengine/core/world/authoredSpawn";
import { speciesDef, wildLevelCap } from "./data/species";
import { AIRBORNE } from "./data/flight";
import { entityModels } from "./models";

function islandRunner(): HeadlessRunner {
  const definition = defineGameDefinition({
    name: "Fernwild (creatures test)",
    multiplayer: "off",
    world,
    inventories: { [BAG]: { slots: BAG_SLOTS, traits: itemTraits }, [HOTBAR]: { slots: HOTBAR_SLOTS, traits: itemTraits } },
    systems,
    newGame: technicianStart,
    loop: { onNewPlayer },
  });
  // The game's own movement: sprint gating, swimming, and a ridden flyer's flight.
  return createHeadlessRunner({ definition, content, loop: definition.loop!, playerMovement: true, movement: game.controls?.movement });
}

const tick = (runner: HeadlessRunner, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 0.05) runner.step(0.05);
};
const bagSlot = (runner: HeadlessRunner, itemId: string) => runner.ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === itemId);
const equip = (runner: HeadlessRunner, itemId: string) => {
  runner.ui.tryInvoke("shuttle", { inventoryId: BAG, slot: bagSlot(runner, itemId) });
  runner.ctx.item.use.use({ from: runner.userId, itemId, inventoryId: HOTBAR });
};
const facing = (runner: HeadlessRunner) => runner.ctx.scene.entity.get(runner.userId)!.rotationY;

const wildNames = (runner: HeadlessRunner) => runner.ctx.scene.entity.list().filter((entity) => entity.id !== runner.userId).map((entity) => entity.name);
const farthest = (runner: HeadlessRunner) => {
  const me = runner.ctx.scene.entity.get(runner.userId)!.position;
  return Math.max(...runner.ctx.scene.entity.list().filter((entity) => entity.id !== runner.userId).map((entity) => Math.hypot(entity.position[0] - me[0], entity.position[2] - me[2])));
};

test("every species any spawn zone lists has stats and a body, so no zone stays empty", () => {
  const listed = new Set(
    markersOfKind(editorLayers, "creature_spawn").flatMap((marker) => ((marker.meta ?? {}) as { species?: readonly { species: string }[] }).species ?? []).map((entry) => entry.species),
  );
  expect(listed.size).toBeGreaterThan(40);
  const missing = [...listed].filter((species) => speciesDef(species) === null || entityModels[species] === undefined);
  expect(missing).toEqual([]);
});

test("only the herds near the technician are awake, and they follow the technician across the island", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  // The south beach wakes with its beach herds: mowbots and cranebacks, nothing from the far side of the island.
  const beach = new Set(wildNames(runner));
  expect(beach.has("mowbot")).toBe(true);
  expect(beach.has("craneback")).toBe(true);
  expect(creaturesView(runner.ctx).count).toBeGreaterThan(5);
  expect(farthest(runner)).toBeLessThan(320);

  // Carried to the farthest jungle zone across the island, the beach herds sleep (they are gone) and the zones there wake.
  const beachIds = new Set(runner.ctx.scene.entity.list().map((entity) => entity.id).filter((id) => id !== runner.userId));
  const me0 = runner.ctx.scene.entity.get(runner.userId)!.position;
  const far = markersOfKind(editorLayers, "creature_spawn")
    .filter((marker) => marker.meta?.["biome"] === "jungle")
    .sort((a, b) => Math.hypot(b.position.x - me0[0], b.position.z - me0[2]) - Math.hypot(a.position.x - me0[0], a.position.z - me0[2]))[0]!;
  expect(Math.hypot(far.position.x - me0[0], far.position.z - me0[2])).toBeGreaterThan(1000);
  runner.ctx.scene.entity.setPose(runner.userId, { position: [far.position.x, runner.ctx.world.groundHeightAt(far.position.x, far.position.z), far.position.z], rotationY: 0 });
  tick(runner, 0.2);
  const there = runner.ctx.scene.entity.list().filter((entity) => entity.id !== runner.userId);
  expect(there.length).toBeGreaterThan(0);
  expect(there.some((entity) => beachIds.has(entity.id))).toBe(false);
  expect(farthest(runner)).toBeLessThan(320);
});

test("club a lodestone until it shuts down, upload it on raw biogel, rig it and ride it", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  // A technician who levelled health and stamina, as anyone taking on a lodestone with a club must: it
  // bites for 15 every 0.8 s while they swing, so they need far more than a new technician's 100 health.
  runner.ui.tryInvoke("cheat", { xp: 100000, give: { grounding_club: 1, biogel: 10, lodestone_rig: 1 }, tamingSpeed: 20, spend: { health: 45, stamina: 8 } });
  equip(runner, "grounding_club");
  runner.ui.tryInvoke("cheat", { summon: { species: "lodestone", level: 1, distance: 2.5 } });

  let hits = 0;
  while (creaturesView(runner.ctx).down === 0 && hits < 40) {
    runner.ui.tryInvoke("fire", { yaw: facing(runner) });
    hits += 1;
    tick(runner, 0.95);
  }
  // A club hit lands 20 discharge on a level-1 lodestone's 180; its discharge bleeds off a little between swings.
  expect(hits).toBeGreaterThanOrEqual(9);
  expect(hits).toBeLessThanOrEqual(10);
  expect(creaturesView(runner.ctx).aimed?.taming?.unconscious).toBe(true);
  // It fought back the whole time, and the technician outlasted it.
  const health = runner.ctx.scene.entity.stats.get(runner.userId, "health")!;
  expect(health.current).toBeGreaterThan(0);
  expect(health.current).toBeLessThan(health.max - 150);

  runner.ui.tryInvoke("creatureUse", {});
  expect(openScreen(runner.ctx)).toBe("creature");
  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "biogel") });
  expect(creaturesView(runner.ctx).viewing?.inventory.some((slot) => slot?.itemId === "biogel")).toBe(true);
  for (let t = 0; t < 40 && creaturesView(runner.ctx).tamed === 0; t += 1) tick(runner, 1);
  const tame = creaturesView(runner.ctx).viewing!;
  expect(tame.tamed).toBe(true);
  // Seven raw biogel at level 1; the other three stay in its inventory.
  expect(tame.inventory.filter((slot) => slot?.itemId === "biogel").reduce((sum, slot) => sum + slot!.count, 0)).toBe(3);

  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "lodestone_rig") });
  expect(creaturesView(runner.ctx).viewing?.saddled).toBe(true);
  runner.ui.tryInvoke("closeCreature", {});
  runner.ui.tryInvoke("creatureUse", {});
  expect(runner.ctx.player.possession.active(runner.userId)).toBe(tame.id);
  expect(creaturesView(runner.ctx).riding?.id).toBe(tame.id);

  // W now drives the lodestone at its own walking pace, with the rider on its back.
  const start = runner.ctx.scene.entity.get(tame.id)!.position;
  runner.aim({ heading: facing(runner) });
  for (let t = 0; t < 1; t += 0.05) runner.step(0.05, { held: ["moveForward"] });
  const mount = runner.ctx.scene.entity.get(tame.id)!;
  expect(Math.hypot(mount.position[0] - start[0], mount.position[2] - start[2])).toBeGreaterThan(3.5);
  const rider = runner.ctx.scene.entity.get(runner.userId)!;
  expect(Math.hypot(rider.position[0] - mount.position[0], rider.position[2] - mount.position[2])).toBeLessThan(0.5);
  expect(rider.position[1]).toBeGreaterThan(mount.position[1] + 1);

  runner.ui.tryInvoke("creatureUse", {});
  expect(runner.ctx.player.possession.active(runner.userId)).toBe(runner.userId);
});

test("a tame levels on its own curve from kills, spends points into its stats, and a ridden sprint costs its stamina", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { give: { lodestone_rig: 1 }, summon: { species: "lodestone", level: 1, distance: 2.5 } });
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { forceTame: true });
  tick(runner, 0.1);
  const lodestone = creaturesView(runner.ctx).aimed!;
  expect(lodestone.tamed).toBe(true);
  expect(lodestone.growth).toMatchObject({ tamedAt: 1, gained: 0, unspent: 0, xpNext: 10 });
  expect(lodestone.stamina).toEqual({ value: 150, max: 150 });

  // 10 XP for the first level, 20 for the second: 35 XP is two levels and 5 toward the third.
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("cheat", { tameXp: 35 });
  let sheet = creaturesView(runner.ctx).viewing!;
  expect(sheet.level).toBe(3);
  expect(sheet.growth).toMatchObject({ gained: 2, unspent: 2, xp: 5, xpNext: 30 });

  // Each health point adds 5.4% of the 200 it was tamed with, to the max and to what it has.
  runner.ui.tryInvoke("levelTame", { stat: "health" });
  runner.ui.tryInvoke("levelTame", { stat: "health" });
  runner.ui.tryInvoke("levelTame", { stat: "stamina" });
  sheet = creaturesView(runner.ctx).viewing!;
  expect(sheet.health).toEqual({ value: 222, max: 222 });
  expect(sheet.growth!.unspent).toBe(0);
  expect(sheet.growth!.stats.find((stat) => stat.id === "health")!.points).toBe(2);

  // A kill by the tame gives it the kill's XP: a level-1 mowbot is worth 2.
  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "lodestone_rig") });
  runner.ui.tryInvoke("closeCreature", {});
  runner.ui.tryInvoke("creatureUse", {});
  expect(creaturesView(runner.ctx).riding?.id).toBe(lodestone.id);
  runner.ui.tryInvoke("cheat", { summon: { species: "mowbot", level: 1, distance: 2.4 } });
  const mount = runner.ctx.scene.entity.get(lodestone.id)!;
  const mowbot = runner.ctx.scene.entity.list().filter((entity) => entity.name === "mowbot").sort((a, b) => Math.hypot(a.position[0] - mount.position[0], a.position[2] - mount.position[2]) - Math.hypot(b.position[0] - mount.position[0], b.position[2] - mount.position[2]))[0]!;
  runner.ctx.scene.entity.setPose(mowbot.id, { position: [mount.position[0] + Math.sin(mount.rotationY) * 2.4, mount.position[1], mount.position[2] + Math.cos(mount.rotationY) * 2.4], rotationY: 0 });
  // A hurt mowbot runs; leave it one bite from being wrecked so the kill lands before it can.
  runner.ctx.scene.entity.stats.set(mowbot.id, "health", { current: 5 });
  const xpBefore = creaturesView(runner.ctx).riding!.growth!.xp;
  runner.ui.tryInvoke("fire", {});
  tick(runner, 0.1);
  expect(runner.ctx.scene.entity.stats.get(mowbot.id, "health")!.current).toBeLessThanOrEqual(0);
  expect(creaturesView(runner.ctx).riding!.growth!.xp - xpBefore).toBeCloseTo(2, 1);

  // Sprinting on its back burns 6 stamina a second; walking spends none.
  runner.aim({ heading: runner.ctx.scene.entity.get(lodestone.id)!.rotationY });
  const fresh = creaturesView(runner.ctx).riding!.stamina.value;
  for (let t = 0; t < 2; t += 0.05) runner.step(0.05, { held: ["moveForward", "sprint"] });
  const spent = fresh - creaturesView(runner.ctx).riding!.stamina.value;
  expect(spent).toBeGreaterThan(10);
  expect(spent).toBeLessThan(13);
});

test("bare fists discharge as well as hurt: a punch puts 1.75x its damage into discharge", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { summon: { species: "craneback", level: 1, distance: 1.2 } });
  tick(runner, 0.1);
  expect(creaturesView(runner.ctx).aimed?.label).toBe("Craneback");
  runner.ui.tryInvoke("fire", { yaw: facing(runner) });
  tick(runner, 0.1);
  const card = creaturesView(runner.ctx).aimed!;
  expect(card.health.value).toBe(card.health.max - 8);
  // 8 damage x 1.75 = 14 discharge, all of it on the bot.
  expect(card.taming?.torpor).toBe(14);
});

test("danger rises with distance: the beach herds are level 5 at most, the far side of the island rolls up to 30", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  const technician = runner.ctx.scene.entity.get(runner.userId);
  if (technician === null) throw new Error("no technician on the beach");
  const start = technician.position;
  // A herd's zone is 40 m across, so a bot may stand up to 40 m nearer the start than its zone's centre.
  const wild = runner.ctx.scene.entity.list().filter((entity) => entity.id !== runner.userId);
  expect(wild.length).toBeGreaterThan(5);
  for (const entity of wild) {
    const fromStart = Math.hypot(entity.position[0] - start[0], entity.position[2] - start[2]);
    expect(creatureCard(runner.ctx, entity.id)?.level ?? Infinity).toBeLessThanOrEqual(wildLevelCap(fromStart + 40));
  }
  const nearby = wild.filter((entity) => Math.hypot(entity.position[0] - start[0], entity.position[2] - start[2]) < 60);
  expect(nearby.length).toBeGreaterThan(0);
  for (const entity of nearby) expect(creatureCard(runner.ctx, entity.id)?.level ?? Infinity).toBeLessThanOrEqual(7);
  // The beach by the start keeps no hunters: a new technician learns the island before anything hunts them.
  expect(nearby.filter((entity) => ["aggressive", "pack", "ambush"].includes(speciesDef(entity.name)?.temperament ?? "")).map((entity) => entity.name)).toEqual([]);
  expect(wildLevelCap(0)).toBe(5);
  expect(wildLevelCap(500)).toBe(15);
  expect(wildLevelCap(2000)).toBe(30);
});

test("fists shut a mowbot down before they wreck it, at any wild level", () => {
  for (const level of [1, 15, 30]) {
    const runner = islandRunner();
    tick(runner, 0.1);
    runner.ui.tryInvoke("cheat", { summon: { species: "mowbot", level, distance: 1.2 } });
    tick(runner, 0.1);
    const me = runner.ctx.scene.entity.get(runner.userId);
    if (me === null) throw new Error("no technician on the beach");
    const near = (id: string) => {
      const at = runner.ctx.scene.entity.get(id)?.position;
      return at === undefined ? Infinity : Math.hypot(at[0] - me.position[0], at[2] - me.position[2]);
    };
    const mowbot = runner.ctx.scene.entity.list().filter((entity) => entity.name === "mowbot").sort((a, b) => near(a.id) - near(b.id))[0]?.id ?? "";
    expect(mowbot).not.toBe("");
    // The mowbot runs when hit: each swing, the technician has caught up with it again.
    for (let swing = 0; swing < 60 && runner.ctx.scene.entity.get(mowbot) !== undefined; swing += 1) {
      const yaw = facing(runner);
      const [x, , z] = me.position;
      const ahead: [number, number] = [x + Math.sin(yaw) * 1.2, z + Math.cos(yaw) * 1.2];
      runner.ctx.scene.entity.setPose(mowbot, { position: [ahead[0], runner.ctx.world.groundHeightAt(ahead[0], ahead[1]), ahead[1]], rotationY: 0 });
      tick(runner, 0.05);
      const card = creaturesView(runner.ctx).aimed;
      if (card?.taming?.unconscious === true) break;
      runner.ui.tryInvoke("fire", { yaw });
      tick(runner, 1);
    }
    expect(runner.ctx.scene.entity.get(mowbot)).toBeDefined();
    expect(creaturesView(runner.ctx).aimed?.taming?.unconscious).toBe(true);
  }
});

test("a mowbot runs when hit, and its wreck strips into biogel and salvage", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { give: { spear: 1, stone_pick: 1 }, summon: { species: "mowbot", level: 1, distance: 1.6 } });
  equip(runner, "spear");
  const mowbot = creaturesView(runner.ctx).aimed?.id ?? null;
  tick(runner, 0.1);
  expect(creaturesView(runner.ctx).aimed?.label).toBe("Mowbot");
  runner.ui.tryInvoke("fire", { yaw: facing(runner) });
  tick(runner, 0.95);
  expect(runner.ctx.scene.entity.distance(mowbot ?? creaturesView(runner.ctx).aimed!.id, runner.userId)!).toBeGreaterThan(2);
  runner.ui.tryInvoke("fire", { yaw: facing(runner) });
  tick(runner, 0.2);
  expect(creaturesView(runner.ctx).aimed?.dead).toBe(true);

  // Walk up to the wreck and strip it with a pick: biogel first, as the pick favours.
  const body = runner.ctx.scene.entity.get(creaturesView(runner.ctx).aimed!.id)!;
  const me = runner.ctx.scene.entity.get(runner.userId)!;
  const away = Math.atan2(body.position[0] - me.position[0], body.position[2] - me.position[2]);
  runner.ctx.scene.entity.setPose(runner.userId, { position: [body.position[0] - Math.sin(away) * 1.2, body.position[1], body.position[2] - Math.cos(away) * 1.2], rotationY: away });
  equip(runner, "stone_pick");
  for (let swing = 0; swing < 4; swing += 1) {
    runner.ui.tryInvoke("fire", { yaw: facing(runner) });
    tick(runner, 0.75);
  }
  expect(runner.ctx.player.inventory.count(BAG, "biogel")).toBeGreaterThan(runner.ctx.player.inventory.count(BAG, "salvage"));
});

test("a Rollgrinder carries stone at a quarter of its weight, bites stone from a boulder into its own inventory, and stops when loaded to its limit", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  // Stand five metres from the nearest boulder, facing it, with a tame Rollgrinder between.
  const me = runner.ctx.scene.entity.get(runner.userId)!.position;
  const rock = nearestHarvestable(runner.ctx, me, 200, "strike", "flint")!;
  expect(rock).not.toBeNull();
  const away = Math.atan2(me[0] - rock[0], me[2] - rock[2]);
  runner.ui.tryInvoke("cheat", { teleport: [rock[0] + Math.sin(away) * 5, rock[2] + Math.cos(away) * 5, away + Math.PI] });
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { give: { rollgrinder_rig: 1, stone: 100 }, summon: { species: "rollgrinder", level: 1, distance: 2.6, tamed: true } });
  tick(runner, 0.1);
  const tame = creaturesView(runner.ctx).aimed!;
  expect(tame.species).toBe("rollgrinder");

  // A hundred stone weighs 50 in the bag; on the Rollgrinder it weighs 12.5.
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "stone") });
  expect(creaturesView(runner.ctx).viewing!.weight.value).toBe(12.5);
  runner.ui.tryInvoke("takeCreature", { slot: 0 });
  expect(creaturesView(runner.ctx).viewing!.weight.value).toBe(0);

  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "rollgrinder_rig") });
  runner.ui.tryInvoke("closeCreature", {});
  runner.ui.tryInvoke("creatureUse", {});
  expect(creaturesView(runner.ctx).riding?.id).toBe(tame.id);
  const mount = runner.ctx.scene.entity.get(tame.id)!;
  const toRock = Math.atan2(rock[0] - mount.position[0], rock[2] - mount.position[2]);
  const stoneOn = () => creaturesView(runner.ctx).riding!.inventory.reduce((sum, slot) => sum + (slot?.itemId === "stone" ? slot.count : 0), 0);
  for (let bite = 0; bite < 4; bite += 1) {
    runner.ui.tryInvoke("fire", { yaw: toRock });
    tick(runner, 1.5);
  }
  const bitten = stoneOn();
  // Four bites at a stone bias of 6: about 36 stone into the tame, none into the bag (still the 100 taken back).
  expect(bitten).toBeGreaterThan(20);
  expect(runner.ctx.player.inventory.count(BAG, "stone")).toBe(100);

  // Loaded to its weight limit it will not gather more.
  const card = creaturesView(runner.ctx).riding!;
  runner.ui.tryInvoke("cheat", { tameLoad: { itemId: "stone", count: Math.ceil((card.weight.max - card.weight.value) / 0.125) + 1 } });
  expect(creaturesView(runner.ctx).riding!.weight.value).toBeGreaterThanOrEqual(card.weight.max);
  const loaded = stoneOn();
  runner.ui.tryInvoke("fire", { yaw: toRock });
  tick(runner, 1.5);
  expect(stoneOn()).toBe(loaded);
});

test("a ridden Watchwing climbs on Space and burns stamina in the air; out of stamina it drops to the ground", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { give: { watchwing_rig: 1 }, summon: { species: "watchwing", level: 1, distance: 2.5, tamed: true } });
  tick(runner, 0.1);
  const tame = creaturesView(runner.ctx).aimed!;
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "watchwing_rig") });
  runner.ui.tryInvoke("closeCreature", {});
  runner.ui.tryInvoke("creatureUse", {});
  expect(creaturesView(runner.ctx).riding?.id).toBe(tame.id);
  const altitude = () => {
    const at = runner.ctx.scene.entity.get(tame.id)!.position;
    return at[1] - runner.ctx.world.groundHeightAt(at[0], at[2]);
  };
  const full = creaturesView(runner.ctx).riding!.stamina.value;
  for (let t = 0; t < 3; t += 0.05) runner.step(0.05, { held: ["jump"] });
  expect(altitude()).toBeGreaterThan(10);
  // Hovering with no keys held still costs stamina while it is up.
  for (let t = 0; t < 5; t += 0.05) runner.step(0.05);
  expect(altitude()).toBeGreaterThan(10);
  expect(creaturesView(runner.ctx).riding!.stamina.value).toBeLessThan(full - 25);
  // Kept up until its stamina is spent, it falls out of the sky.
  for (let t = 0; t < 60 && creaturesView(runner.ctx).riding!.stamina.value > 1; t += 0.05) runner.step(0.05, { held: ["jump"] });
  for (let t = 0; t < 6; t += 0.05) runner.step(0.05, { held: ["jump"] });
  expect(altitude()).toBeLessThan(AIRBORNE);
});

test("a ridden Watchwing lifts a mowbot beside it and lets it go, but is too small to lift a lodestone", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { give: { watchwing_rig: 1 }, summon: { species: "watchwing", level: 1, distance: 2.5, tamed: true } });
  tick(runner, 0.1);
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("giveCreature", { inventoryId: BAG, slot: bagSlot(runner, "watchwing_rig") });
  runner.ui.tryInvoke("closeCreature", {});
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("cheat", { summon: { species: "lodestone", level: 1, distance: 2 } });
  tick(runner, 0.1);
  runner.ui.tryInvoke("airlift", {});
  expect(airliftView(runner.ctx).holding).toBeNull();
  runner.ui.tryInvoke("cheat", { summon: { species: "mowbot", level: 1, distance: 0.5 } });
  tick(runner, 0.1);
  runner.ui.tryInvoke("airlift", {});
  const mowbot = airliftView(runner.ctx).holding;
  expect(mowbot).toStartWith("mowbot_");
  runner.ui.tryInvoke("airlift", {});
  tick(runner, 0.1);
  expect(airliftView(runner.ctx).holding).toBeNull();
});

test("a Mowbot running its Harvest chip on Guard Zone trims the coil shrubs around its post into its own inventory", () => {
  const runner = islandRunner();
  tick(runner, 0.1);
  const me = runner.ctx.scene.entity.get(runner.userId)!.position;
  const bush = nearestHarvestable(runner.ctx, me, 300, "pick", "filament")!;
  expect(bush).not.toBeNull();
  runner.ui.tryInvoke("cheat", { teleport: [bush[0] + 4, bush[2], -Math.PI / 2] });
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { summon: { species: "mowbot", level: 1, distance: 2, tamed: true } });
  tick(runner, 0.1);
  const mowbot = creaturesView(runner.ctx).aimed!;
  expect(mowbot.species).toBe("mowbot");
  expect(mowbot.harvester).toBe(true);
  runner.ui.tryInvoke("creatureUse", {});
  runner.ui.tryInvoke("toggleHarvest", {});
  runner.ui.tryInvoke("closeCreature", {});
  expect(creatureCard(runner.ctx, mowbot.id)!.harvesting).toBe(true);
  tick(runner, 20);
  const carried = creatureCard(runner.ctx, mowbot.id)!.inventory.reduce((sum, slot) => sum + (slot?.itemId === "filament" ? slot.count : 0), 0);
  expect(carried).toBeGreaterThan(0);
});
