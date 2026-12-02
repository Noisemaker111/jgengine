import { expect, test } from "bun:test";
import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { createHeadlessRunner, type HeadlessRunner } from "@jgengine/core/runtime/headlessRunner";

import { editorLayers } from "../editorLayers";
import { onNewPlayer, technicianStart, systems } from "../loop";
import { time, world } from "../world";
import { BAG, BAG_SLOTS, HOTBAR, HOTBAR_SLOTS } from "./bags";
import { content } from "./content";
import { recipeDef } from "./data/schematics";
import { itemDef, itemTraits } from "./data/items";
import { EGG_LAY_SECONDS, EGG_SIZES, eggItem, FIRMWARE_TIERS, firmwareItem } from "./data/firmware";
import { SPECIES } from "./data/species";
import { eggsOnGround, eggsSave, layerEgg, takeEgg } from "./eggs";

function runner(): HeadlessRunner {
  const definition = defineGameDefinition({
    name: "Fernwild (eggs test)",
    multiplayer: "off",
    world,
    time,
    authoredDocument: editorLayers,
    inventories: { [BAG]: { slots: BAG_SLOTS, traits: itemTraits }, [HOTBAR]: { slots: HOTBAR_SLOTS, traits: itemTraits } },
    systems,
    newGame: technicianStart,
    loop: { onNewPlayer },
  });
  return createHeadlessRunner({ definition, content, loop: definition.loop!, playerMovement: true });
}

const tick = (game: HeadlessRunner, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 0.05) game.step(0.05);
};

/** Jump the clock and let the systems catch up. */
const skip = (game: HeadlessRunner, seconds: number) => {
  game.ui.tryInvoke("cheat", { clock: game.ctx.time.now() + seconds });
  tick(game, 1.1);
};

const near = (game: HeadlessRunner, radius: number) => {
  const me = game.ctx.scene.entity.get(game.ctx.player.userId)!;
  return eggsOnGround(game.ctx).filter((egg) => Math.hypot(egg.at[0] - me.position[0], egg.at[2] - me.position[2]) <= radius);
};

test("core-shedding species shed cores sized to their chassis; in-chassis builders shed none", () => {
  expect(layerEgg("mowbot", SPECIES.mowbot!.radius)).toBe("egg_xs");
  expect(layerEgg("lodestone", SPECIES.lodestone!.radius)).toBe("egg_s");
  expect(layerEgg("craneback", SPECIES.craneback!.radius)).toBeNull();
  for (const size of EGG_SIZES) expect(itemDef(eggItem(size))).not.toBeNull();
});

test("every uploadable species takes its firmware tier and up before anything else, and lower tiers last", () => {
  for (const def of Object.values(SPECIES)) {
    if (def.firmware === null) continue;
    const foods = Object.keys(def.taming.foods);
    const at = FIRMWARE_TIERS.indexOf(def.firmware);
    expect(foods.slice(0, FIRMWARE_TIERS.length - at)).toEqual(FIRMWARE_TIERS.slice(at).map(firmwareItem));
    expect(foods.slice(foods.length - at)).toEqual(FIRMWARE_TIERS.slice(0, at).reverse().map(firmwareItem));
  }
  expect(SPECIES.lodestone!.firmware).toBe("simple");
  expect(SPECIES.scrapper!.firmware).toBe("exceptional");
  // Each tier flashes in the pot from a core of its size.
  FIRMWARE_TIERS.forEach((tier, index) => {
    const recipe = recipeDef(`cook_${firmwareItem(tier)}`)!;
    expect(recipe.station).toBe("flash_pot");
    expect(recipe.inputs[0]!.itemId).toBe(eggItem(EGG_SIZES[index]!));
  });
});

test("a wild cathode mowbot sheds cores beside it, a couple at most, and E takes one into the bag", () => {
  const game = runner();
  tick(game, 0.2);
  game.ui.tryInvoke("cheat", { destroyWild: true });
  game.ui.tryInvoke("cheat", { summon: { species: "mowbot", level: 5, distance: 1.5, sex: "female" } });
  game.ui.tryInvoke("cheat", { summon: { species: "craneback", level: 5, distance: 6, side: 6, sex: "female" } });
  tick(game, 1.1);
  expect(near(game, 20)).toHaveLength(0);
  for (let n = 0; n < 8; n += 1) skip(game, EGG_LAY_SECONDS * 1.6);
  const laid = near(game, 20);
  // Only the mowbot sheds, and it stops at two lying near it.
  expect(laid.length).toBeGreaterThanOrEqual(1);
  expect(laid.length).toBeLessThanOrEqual(2);
  expect(laid.every((egg) => egg.item === "egg_xs")).toBe(true);

  // Saved and restored, the cores are still there.
  const save = eggsSave(game.ctx);
  const snap = JSON.parse(JSON.stringify(save.snapshot()));
  save.hydrate(snap);
  expect(near(game, 20)).toHaveLength(laid.length);

  const egg = laid[0]!;
  game.ui.tryInvoke("cheat", { teleport: [egg.at[0], egg.at[2]] });
  tick(game, 0.2);
  takeEgg(game.ctx);
  expect(game.ctx.player.inventory.count(BAG, "egg_xs")).toBe(1);
  expect(near(game, 20)).toHaveLength(laid.length - 1);
});
