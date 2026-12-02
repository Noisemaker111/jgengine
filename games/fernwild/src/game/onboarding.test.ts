import { expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { ONBOARDING_MARK, onboardingLock, onboardingOf, type OnboardingRuntime } from "@jgengine/core/onboarding/onboardingSystem";
import { createHeadlessRunner, type HeadlessRunner } from "@jgengine/core/runtime/headlessRunner";

import { onNewPlayer, technicianStart, systems } from "../loop";
import { world } from "../world";
import { content } from "./content";
import { itemTraits } from "./data/items";
import { BAG, BAG_SLOTS, HOTBAR, HOTBAR_SLOTS } from "./bags";
import { creaturesView, forceTame, nearestWild, spawnCreature } from "./creatures";
import { firstDay } from "./onboarding";
import { nearestHarvestable } from "./technician";

function firstDayRunner(): { runner: HeadlessRunner; onboarding: OnboardingRuntime } {
  const definition = defineGameDefinition({
    name: "Fernwild (test)",
    multiplayer: "off",
    world,
    inventories: { [BAG]: { slots: BAG_SLOTS, traits: itemTraits }, [HOTBAR]: { slots: HOTBAR_SLOTS, traits: itemTraits } },
    systems: [...systems, firstDay],
    loop: { onNewPlayer },
    newGame: technicianStart,
  });
  const runner = createHeadlessRunner({ definition, content, loop: defined(definition.loop) });
  const onboarding = onboardingOf(runner.ctx);
  if (onboarding === null) throw new Error("the first-day onboarding did not install");
  return { runner, onboarding };
}

function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

const tick = (runner: HeadlessRunner, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 0.05) runner.step(0.05);
};
const count = (runner: HeadlessRunner, item: string) => runner.ctx.player.inventory.count(BAG, item) + runner.ctx.player.inventory.count(HOTBAR, item);
const technician = (runner: HeadlessRunner) => defined(runner.ctx.scene.entity.get(runner.userId));
const here = (runner: HeadlessRunner) => technician(runner).position;
const step = (onboarding: OnboardingRuntime) => onboarding.run().current()?.step.id ?? null;

test("the technician's path walks a new technician from a punched cable tree to an uploaded mowbot, pointing at each thing", () => {
  const { runner, onboarding } = firstDayRunner();
  tick(runner, 0.3);

  // Step 1 points at the nearest cable tree, arrow and minimap star both.
  expect(step(onboarding)).toBe("foil");
  const tree = defined(nearestHarvestable(runner.ctx, here(runner), 120, "strike", "foil"));
  expect(onboarding.pointing()).toEqual(tree);
  expect(onboarding.waypoints.tracked()?.position).toEqual([tree[0], tree[2]]);
  expect(onboarding.markers.get(ONBOARDING_MARK)?.label).toBe("Punch a cable tree for foil");

  // Schematic learning waits for the pick.
  expect(onboardingLock(runner.ctx, "learn")).toBe("Craft a Stone Pick");
  expect(runner.ctx.game.commands.run("learn", { schematicId: "campfire" }).status).toBe("rejected");

  const facing = technician(runner).rotationY;
  for (let swing = 0; swing < 30 && step(onboarding) === "foil"; swing += 1) {
    runner.ui.tryInvoke("fire", { yaw: facing });
    tick(runner, 0.6);
  }
  expect(onboarding.run().isDone("foil")).toBe(true);

  // Step 2 points at loose stones, not a cable tree, and stars them on the minimap.
  expect(step(onboarding)).toBe("stone");
  tick(runner, 0.3);
  const stones = defined(nearestHarvestable(runner.ctx, here(runner), 120, "pick", "stone"));
  expect(onboarding.pointing()).toEqual(stones);
  expect(onboarding.markers.get(ONBOARDING_MARK)?.position).toEqual(stones);
  // Turned to the stones the pointer names, E picks them.
  const atStones = defined(runner.ctx.scene.entity.get(runner.userId)).position;
  runner.ctx.scene.entity.setPose(runner.userId, { position: atStones, rotationY: Math.atan2(stones[0] - atStones[0], stones[2] - atStones[2]) });
  runner.ui.tryInvoke("harvest", {});
  tick(runner, 0.2);
  expect(onboarding.run().isDone("stone")).toBe(true);

  // Step 3: crafting the pick completes it and frees schematic learning.
  expect(step(onboarding)).toBe("pick");
  runner.ui.tryInvoke("craft", { recipeId: "stone_pick" });
  tick(runner, 6);
  expect(count(runner, "stone_pick")).toBe(1);
  expect(onboarding.run().isDone("pick")).toBe(true);
  expect(onboardingLock(runner.ctx, "learn")).toBeNull();

  // Step 4 points at a rock with flint for the hatchet.
  expect(step(onboarding)).toBe("hatchet");
  tick(runner, 0.3);
  expect(onboarding.pointing()).toEqual(nearestHarvestable(runner.ctx, here(runner), 120, "strike", "flint"));
  runner.ctx.player.inventory.put(BAG, "stone_hatchet", 1);
  tick(runner, 0.3);

  // Step 5 points at a pod shrub; step 6 at the shallows.
  expect(step(onboarding)).toBe("pods");
  expect(onboarding.pointing()).toEqual(nearestHarvestable(runner.ctx, here(runner), 120, "pick", "glowpod"));
  runner.ctx.player.inventory.put(BAG, "glowpod", 12);
  tick(runner, 0.3);
  expect(step(onboarding)).toBe("drink");
  expect(onboarding.pointing()).not.toBeNull();
  const shore = defined(onboarding.pointing());
  runner.ctx.scene.entity.setPose(runner.userId, { position: shore, rotationY: 0 });
  tick(runner, 0.3);
  runner.ui.tryInvoke("harvest", {});
  tick(runner, 0.3);
  runner.ctx.scene.entity.setPose(runner.userId, { position: atStones, rotationY: facing });
  tick(runner, 0.3);

  // Step 7 points at a mowbot (or the mowbot herd's grounds), and an upload finishes the beach.
  expect(step(onboarding)).toBe("tame");
  tick(runner, 0.3);
  const mowbot = defined(nearestWild(runner.ctx, "mowbot", here(runner), 250));
  // The pointer looks on a 0.25 s beat, so a grazing mowbot may have stepped a little since.
  const pointed = defined(onboarding.pointing());
  expect(Math.hypot(pointed[0] - mowbot[0], pointed[2] - mowbot[2])).toBeLessThan(1);
  expect(onboarding.run().isFinished()).toBe(false);
  expect(creaturesView(runner.ctx).tamed).toBe(0);

  // A mowbot right in front, uploaded: the pointer moves onto it, then the day is done.
  const me = here(runner);
  const yaw = technician(runner).rotationY;
  const id = defined(spawnCreature(runner.ctx, "mowbot", [me[0] + Math.sin(yaw) * 2.5, me[2] + Math.cos(yaw) * 2.5]));
  tick(runner, 0.5);
  // The pointer follows the wandering mowbot on its 0.25 s look beat.
  const pointing = defined(onboarding.pointing());
  const mowbotAt = defined(runner.ctx.scene.entity.get(id)).position;
  expect(Math.hypot(pointing[0] - mowbotAt[0], pointing[2] - mowbotAt[2])).toBeLessThan(0.5);
  forceTame(runner.ctx);
  tick(runner, 0.3);
  expect(creaturesView(runner.ctx).tamed).toBe(1);
  // The beach is done; the path goes on across the island with a stat point, which points at nothing.
  expect(onboarding.run().isDone("tame")).toBe(true);
  expect(step(onboarding)).toBe("stat");
  expect(onboarding.run().isFinished()).toBe(false);
  expect(onboarding.pointing()).toBeNull();
});

test("skipping the first day lifts its locks and clears the pointer", () => {
  const { runner, onboarding } = firstDayRunner();
  tick(runner, 0.3);
  expect(onboarding.pointing()).not.toBeNull();
  expect(runner.ctx.game.commands.run("onboarding.skip", {}).status).toBe("applied");
  tick(runner, 0.3);
  expect(onboarding.run().isSkipped()).toBe(true);
  expect(onboardingLock(runner.ctx, "learn")).toBeNull();
  expect(onboarding.pointing()).toBeNull();
  expect(onboarding.markers.get(ONBOARDING_MARK)).toBeNull();
});
