import { expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { createHeadlessRunner, type HeadlessRunner } from "@jgengine/core/runtime/headlessRunner";

import { onNewPlayer, technicianStart, systems } from "../loop";
import { world } from "../world";
import { content } from "./content";
import { itemTraits } from "./data/items";
import { BAG, BAG_SLOTS, HOTBAR, HOTBAR_SLOTS } from "./bags";
import { heldItem, nearestHarvestable, selectSlot, shuttle, technicianSave, technicianView, takeOff } from "./technician";

/** A technician on the authored beach with the real island under them and the technician system installed. */
function technicianRunner(): HeadlessRunner {
  const definition = defineGameDefinition({
    name: "Fernwild (test)",
    multiplayer: "off",
    world,
    inventories: { [BAG]: { slots: BAG_SLOTS, traits: itemTraits }, [HOTBAR]: { slots: HOTBAR_SLOTS, traits: itemTraits } },
    systems,
    newGame: technicianStart,
    loop: { onNewPlayer },
  });
  return createHeadlessRunner({ definition, content, loop: definition.loop! });
}

const tick = (runner: HeadlessRunner, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 0.05) runner.step(0.05);
};
const count = (runner: HeadlessRunner, item: string) => runner.ctx.player.inventory.count(BAG, item) + runner.ctx.player.inventory.count(HOTBAR, item);

test("boot on the beach, punch a cable tree, pick stones, craft a Stone Pick, level up", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  const facing = runner.ctx.scene.entity.get(runner.userId)!.rotationY;
  expect(technicianView(runner.ctx).aim.strike).not.toBeNull();

  // Fists strip foil fast and scrap timber slowly.
  for (let swing = 0; swing < 30 && (count(runner, "foil") < 10 || count(runner, "timber") < 1); swing += 1) {
    runner.ui.tryInvoke("fire", { yaw: facing });
    tick(runner, 0.6);
  }
  expect(count(runner, "foil")).toBeGreaterThanOrEqual(10);
  expect(count(runner, "timber")).toBeGreaterThanOrEqual(1);
  expect(count(runner, "foil")).toBeGreaterThan(count(runner, "timber") * 2);

  // E takes only what the technician looks at: facing the cable tree it picks nothing; turned to the stones it picks them.
  runner.ui.tryInvoke("harvest", {});
  expect(count(runner, "stone")).toBe(0);
  const me = runner.ctx.scene.entity.get(runner.userId);
  const stones = me === null ? null : nearestHarvestable(runner.ctx, me.position, 4, "pick", "stone");
  if (me === null || stones === null) throw new Error("no stones beside the technician");
  runner.ctx.scene.entity.setPose(runner.userId, { position: me.position, rotationY: Math.atan2(stones[0] - me.position[0], stones[2] - me.position[2]) });
  runner.ui.tryInvoke("harvest", {});
  expect(count(runner, "stone")).toBeGreaterThanOrEqual(1);

  runner.ui.tryInvoke("craft", { recipeId: "stone_pick" });
  expect(technicianView(runner.ctx).queue).toHaveLength(1);
  tick(runner, 6);
  expect(count(runner, "stone_pick")).toBe(1);
  expect(runner.ctx.player.inventory.count(HOTBAR, "stone_pick")).toBe(1);

  // A few more swings with the pick cross the level-2 threshold: one stat point, eight schematic points.
  runner.ctx.item.use.use({ from: runner.userId, itemId: runner.ctx.player.inventory.state(HOTBAR).slots[0]!.itemId, inventoryId: HOTBAR });
  for (let swing = 0; swing < 12 && technicianView(runner.ctx).level < 2; swing += 1) {
    runner.ui.tryInvoke("fire", { yaw: facing });
    tick(runner, 0.6);
  }
  const view = technicianView(runner.ctx);
  expect(view.level).toBe(2);
  expect(view.statPoints).toBe(1);
  expect(view.schematicPoints).toBe(8);
  runner.ui.tryInvoke("levelStat", { stat: "health" });
  expect(technicianView(runner.ctx).health.max).toBe(110);
  runner.ui.tryInvoke("learn", { schematicId: "campfire" });
  expect(technicianView(runner.ctx).schematicPoints).toBe(5);
});

test("running hot on dry coolant stops self-repair and costs about one health every five seconds", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  // Coolant lasts about 40 minutes untouched; charge outlasts it. The vitals are plain save data,
  // so the wait is skipped: prove the drain rate over a minute, then land the technician with dry coolant.
  const save = technicianSave(runner.ctx);
  const setWater = (water: number) => {
    const data = save.snapshot();
    data.vitals.values["water"] = water;
    save.hydrate(data);
  };
  setWater(50);
  const foodBefore = technicianView(runner.ctx).food.value;
  for (let second = 0; second < 60; second += 1) runner.step(1);
  const minute = technicianView(runner.ctx);
  const drained = 50 - minute.water.value;
  expect(drained).toBeGreaterThan(1.5);
  expect(drained).toBeLessThan(4);
  const drainedFood = foodBefore - minute.food.value;
  expect(drainedFood).toBeGreaterThan(0);
  // Charge outlasts coolant: at the measured drain rates a full battery lasts longer than a full coolant tank.
  expect((60 * minute.food.max) / drainedFood).toBeGreaterThan((60 * minute.water.max) / drained);
  setWater(0.2);
  for (let second = 0; second < 30 && !technicianView(runner.ctx).flags.includes("dehydrated"); second += 1) runner.step(1);
  const view = technicianView(runner.ctx);
  expect(view.flags).toContain("dehydrated");
  expect(view.flags).not.toContain("starving");
  const before = view.health.value;
  for (let second = 0; second < 25; second += 1) runner.step(1);
  const lost = before - technicianView(runner.ctx).health.value;
  expect(lost).toBeGreaterThan(4);
  expect(lost).toBeLessThan(6.5);
}, 20_000);

test("the HUD's health is the pool hits land on, the moment they land", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  runner.ui.tryInvoke("cheat", { xp: 100000, spend: { health: 10 } });
  tick(runner, 0.1);
  const shows = () => {
    const health = technicianView(runner.ctx).health;
    expect(health.max).toBe(pool().max);
    expect(health.value).toBeCloseTo(pool().current, 1);
  };
  const pool = () => runner.ctx.scene.entity.stats.get(runner.userId, "health")!;
  shows();
  expect(pool().max).toBeGreaterThan(100);
  const before = pool().current;
  runner.ctx.scene.entity.effect({ from: "lodestone", to: runner.userId, effect: "damage", via: { amount: 15 } });
  shows();
  expect(pool().current).toBeCloseTo(before - 15, 5);
});

test("raw biogel goes off in the bag: a unit every 10 minutes turns to soured gel, the drain spike's base", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  runner.ctx.player.inventory.put(BAG, "biogel", 2);
  for (let second = 0; second < 590; second += 1) runner.step(1);
  expect(count(runner, "biogel")).toBe(2);
  expect(count(runner, "soured_gel")).toBe(0);
  for (let second = 0; second < 20; second += 1) runner.step(1);
  expect(count(runner, "biogel")).toBe(1);
  expect(count(runner, "soured_gel")).toBe(1);
});

test("a save keeps how far the biogel has gone off", () => {
  const before = technicianRunner();
  tick(before, 0.1);
  before.ctx.player.inventory.put(BAG, "biogel", 2);
  for (let second = 0; second < 590; second += 1) before.step(1);
  const saved = technicianSave(before.ctx).snapshot();

  const after = technicianRunner();
  tick(after, 0.1);
  after.ctx.player.inventory.put(BAG, "biogel", 2);
  technicianSave(after.ctx).hydrate(saved);
  for (let second = 0; second < 20; second += 1) after.step(1);
  expect(count(after, "biogel")).toBe(1);
  expect(count(after, "soured_gel")).toBe(1);
});

test("double-clicked thermal cloth is worn in its slot, insulates and weighs, swaps, comes off and survives a save", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  const { ctx } = runner;
  ctx.player.inventory.put(BAG, "thermal_vest", 2);
  ctx.player.inventory.put(BAG, "thermal_hood", 1);
  const slotOf = (item: string) => ctx.player.inventory.state(BAG).slots.findIndex((stack) => stack?.itemId === item);
  const weightBefore = technicianView(ctx).weight.value;

  shuttle(ctx, BAG, slotOf("thermal_vest"));
  shuttle(ctx, BAG, slotOf("thermal_hood"));
  const worn = technicianView(ctx);
  expect(worn.gear.find((slot) => slot.id === "torso")?.item).toBe("thermal_vest");
  expect(worn.gear.find((slot) => slot.id === "head")?.item).toBe("thermal_hood");
  expect(ctx.player.inventory.count(BAG, "thermal_vest")).toBe(1);
  expect(ctx.player.inventory.count(HOTBAR, "thermal_hood")).toBe(0);
  expect(worn.insulation).toEqual({ heat: 4, cold: 3 });
  expect(worn.weight.value).toBe(weightBefore);
  const body = () => ctx.scene.entity.get(ctx.player.userId)?.worn ?? [];
  expect([...body()].sort()).toEqual(["thermal_hood", "thermal_vest"]);

  // The second vest replaces the first, which goes back into the bag.
  shuttle(ctx, BAG, slotOf("thermal_vest"));
  expect(ctx.player.inventory.count(BAG, "thermal_vest")).toBe(1);
  expect(technicianView(ctx).gear.find((slot) => slot.id === "torso")?.item).toBe("thermal_vest");

  const saved = technicianSave(ctx).snapshot();
  takeOff(ctx, "head");
  expect(ctx.player.inventory.count(BAG, "thermal_hood")).toBe(1);
  expect(technicianView(ctx).insulation).toEqual({ heat: 2, cold: 1.5 });
  expect(body()).toEqual(["thermal_vest"]);

  const after = technicianRunner();
  tick(after, 0.1);
  technicianSave(after.ctx).hydrate(saved);
  expect(technicianView(after.ctx).gear.filter((slot) => slot.item !== null).map((slot) => slot.id)).toEqual(["head", "torso"]);
});

test("a held slot that empties some other way leaves the hands empty, so the next number key still works", () => {
  const runner = technicianRunner();
  tick(runner, 0.1);
  const inventory = runner.ctx.player.inventory;
  inventory.put(HOTBAR, "stone_pick", 1);
  const slot = inventory.state(HOTBAR).slots.findIndex((stack) => stack?.itemId === "stone_pick");
  selectSlot(runner.ctx, slot);
  expect(technicianView(runner.ctx).activeSlot).toBe(slot);
  // Not the pick's own wear: a take from the hotbar, as building, slotting cells and crafting do.
  inventory.take(HOTBAR, "stone_pick", 1);
  tick(runner, 0.1);
  expect(technicianView(runner.ctx).activeSlot).toBeNull();
  expect(heldItem(runner.ctx)).toBeNull();
});
