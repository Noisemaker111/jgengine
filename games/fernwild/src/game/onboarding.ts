import type { OnboardingConfig, OnboardingPoint } from "@jgengine/core/onboarding/onboarding";
import { createOnboardingSystem } from "@jgengine/core/onboarding/onboardingSystem";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { markersOfKind } from "@jgengine/core/world/authoredSpawn";

import { editorLayers } from "../editorLayers";
import { BAG, HOTBAR } from "./bags";
import { piecesBuilt } from "./base";
import { cavesOf } from "./caves";
import { startArea } from "./character";
import { inWater } from "./climate";
import { creaturesView, nearestWild, tames } from "./creatures";
import { logbookView, nearestUnreadNote } from "./logbook";
import { grantXp, knowsSchematic, nearestHarvestable, technicianView } from "./technician";

const GREEN_SPIRE = markersOfKind(editorLayers, "spire").find((marker) => marker.meta?.["color"] === "green");

const held = (ctx: GameContext, userId: string, item: string): number => {
  const bags = ctx.player.inventoryFor(userId);
  return bags.count(BAG, item) + bags.count(HOTBAR, item);
};
const heldAny = (ctx: GameContext, userId: string, items: readonly string[]): number => items.reduce((sum, item) => sum + held(ctx, userId, item), 0);
const tamedA = (ctx: GameContext, species: string): boolean => tames(ctx).some((tame) => tame.species === species);

const BERRIES = ["glowpod", "rustpod", "cobaltpod", "amberpod"] as const;
const ARTIFACTS = ["shard_logic", "shard_tracker", "shard_bulk"] as const;
/** The beach's easy pickings: bots that run rather than fight. */
export const PREY = ["mowbot", "puckbot", "craneback"] as const;
const TROPHIES = ["hivemind_trophy_gamma", "hivemind_trophy_beta", "hivemind_trophy_alpha"] as const;

/** The nearest shallows from `from`: rings outward until the ground dips under the sea. */
function nearestWater(ctx: GameContext, from: OnboardingPoint, within: number): OnboardingPoint | null {
  if (inWater(ctx, from)) return from;
  for (let radius = 3; radius <= within; radius += 3) {
    for (let step = 0; step < 32; step += 1) {
      const angle = (step / 32) * Math.PI * 2;
      const x = from[0] + Math.sin(angle) * radius;
      const z = from[2] + Math.cos(angle) * radius;
      const at: OnboardingPoint = [x, ctx.world.groundHeightAt(x, z), z];
      if (inWater(ctx, at)) return at;
    }
  }
  return null;
}

/** The mouth of the nearest cave whose artifact the technician does not carry yet. */
function nearestCave(ctx: GameContext, from: OnboardingPoint, within: number): OnboardingPoint | null {
  let best: OnboardingPoint | null = null;
  let bestDistance = within;
  for (const cave of cavesOf(ctx)) {
    if (held(ctx, ctx.player.userId, cave.artifact) > 0) continue;
    const mouth = cave.layout.path[0];
    if (mouth === undefined) continue;
    const distance = Math.hypot(mouth[0] - from[0], mouth[1] - from[2]);
    if (distance <= bestDistance) {
      best = [mouth[0], ctx.world.groundHeightAt(mouth[0], mouth[1]), mouth[1]];
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The Technician's path, the first hours as steps. On the beach (the teaching area): punch a cable tree, gather
 * stone, craft the pick, learn and craft the hatchet, pick pods, top up coolant, upload a mowbot. Then out across the
 * island, each step opening the next tier as levels do: a stat point, a campfire and a gel
 * ration, a spear, a foil hut, the Craneback rig and a ridden Craneback, a technician's log, drain spikes, a
 * club and a lodestone, a cave's data shard, then the three tribute shards and the Hivemind. Each step points at
 * the nearest thing to do it with (arrow and minimap star).
 */
export const FIRST_DAY: OnboardingConfig<GameContext> = {
  id: "first-day",
  title: "Technician's path",
  style: "teaching-area",
  area: (ctx) => startArea(ctx),
  steps: [
    {
      id: "foil",
      text: "Punch a cable tree for foil",
      detail: "Walk up to a cable tree and left-click. Fists get mostly foil, a little scrap timber.",
      target: { kind: "tree", within: 120 },
      done: { progress: (ctx, userId) => Math.min(held(ctx, userId, "foil"), 10) + Math.min(held(ctx, userId, "timber"), 1), count: 11 },
    },
    {
      id: "stone",
      text: "Gather stone",
      detail: "Loose stones lie on the ground. Look at one and press E.",
      target: { kind: "stones", within: 120 },
      done: { progress: (ctx, userId) => Math.min(held(ctx, userId, "stone"), 1), count: 1 },
    },
    {
      id: "pick",
      text: "Craft a Stone Pick",
      detail: "Press I, open Crafting and make a Stone Pick: 1 stone, 1 scrap timber, 10 foil.",
      done: { when: (ctx, userId) => held(ctx, userId, "stone_pick") >= 1 },
      locks: ["learn"],
      grants: { xp: { amount: 20 } },
    },
    {
      id: "hatchet",
      text: "Learn and craft a Stone Hatchet",
      detail: "Levels give schematic points. Press I, open Schematics and learn the Stone Hatchet, then craft it: 1 flint, 1 scrap timber, 10 foil. The pick gets flint from rocks.",
      target: { kind: "rock", within: 120 },
      done: { when: (ctx, userId) => held(ctx, userId, "stone_hatchet") >= 1 },
      grants: { xp: { amount: 10 } },
    },
    {
      id: "pods",
      text: "Pick pods",
      detail: "Press E on coil shrubs. Pods keep your charge up, and grazer bots upload on them.",
      target: { kind: "bush", within: 120 },
      done: { progress: (ctx, userId) => heldAny(ctx, userId, BERRIES), count: 12 },
    },
    {
      id: "drink",
      text: "Top up coolant at the shore",
      detail: "Walk into the shallows and press E. Coolant runs dry faster than charge runs flat.",
      target: { kind: "water", within: 240 },
      done: { when: (ctx) => technicianView(ctx).tally.drinks >= 1 },
    },
    {
      id: "tame",
      text: "Upload a Mowbot",
      detail: "Punch a Mowbot until its battery is drained and it shuts down, then press E and jack in: put pods in its inventory and it uploads as it draws them. Hitting it again corrupts the upload; under 80% integrity it keeps a quirk.",
      target: { kind: "mowbot", within: 250 },
      done: { when: (ctx) => creaturesView(ctx).tamed >= 1 },
      grants: { xp: { amount: 40 } },
    },
    {
      id: "stat",
      text: "Level up a stat",
      detail: "Each level gives a stat point. Press I and put it in Health, Stamina, Weight or Melee.",
      inArea: false,
      done: { when: (ctx) => technicianView(ctx).spentPoints >= 1 },
    },
    {
      id: "campfire",
      text: "Build a Campfire",
      detail: "Learn it in Schematics, craft it (12 foil, 1 flint, 16 stone, 2 scrap timber), put it on the hotbar, then click to place it. A hatchet gets the most stone from a rock. It keeps you from freezing up at night.",
      inArea: false,
      target: { kind: "rock", within: 120 },
      done: { when: (ctx) => piecesBuilt(ctx, "campfire") >= 1 },
      grants: { xp: { amount: 15 } },
    },
    {
      id: "meat",
      text: "Salvage a wreck for biogel",
      detail: "Wreck a Mowbot, Puckbot or Craneback, then keep hitting the wreck: the pick drains its biogel tank, the hatchet strips salvage.",
      inArea: false,
      target: { kind: "prey", within: 300 },
      done: { when: (ctx, userId) => heldAny(ctx, userId, ["biogel", "gel_ration"]) >= 1 },
    },
    {
      id: "cook",
      text: "Cure biogel into a ration",
      detail: "Stand by your campfire, press I and cure the raw biogel into gel rations. Rations charge you and repair; raw gel fouls your systems.",
      inArea: false,
      done: { when: (ctx, userId) => held(ctx, userId, "gel_ration") >= 1 },
      grants: { xp: { amount: 15 } },
    },
    {
      id: "spear",
      text: "Craft a Spear",
      detail: "Your first weapon: 8 scrap timber, 2 flint, 12 filament. Lodestone packs and Sparkspitters hunt the open ground; red eyes hunt, yellow eyes run.",
      inArea: false,
      done: { when: (ctx, userId) => held(ctx, userId, "spear") >= 1 },
      grants: { xp: { amount: 15 } },
    },
    {
      id: "hut",
      text: "Build a foil hut",
      detail: "Level 4 opens foil: a foundation, a doorframe, three walls, a door and a ceiling. A roof keeps the rain off; a door keeps lodestones out.",
      inArea: false,
      done: {
        progress: (ctx) =>
          Math.min(piecesBuilt(ctx, "foil_foundation"), 1) +
          Math.min(piecesBuilt(ctx, "foil_doorframe"), 1) +
          Math.min(piecesBuilt(ctx, "foil_wall"), 3) +
          Math.min(piecesBuilt(ctx, "foil_door"), 1) +
          Math.min(piecesBuilt(ctx, "foil_ceiling"), 1),
        count: 7,
      },
      grants: { xp: { amount: 40 } },
    },
    {
      id: "saddle",
      text: "Learn the Craneback Rig",
      detail: "At level 5 the Craneback Rig opens in Schematics. A Craneback carries more than you and can be ridden.",
      inArea: false,
      done: { when: (ctx) => knowsSchematic(ctx, "craneback_rig") },
    },
    {
      id: "craneback",
      text: "Upload a Craneback",
      detail: "Drain it and feed it pods. Its eyes glow yellow: skittish, it bolts when hit, so stay on it.",
      inArea: false,
      target: { kind: "craneback", within: 1500 },
      done: { when: (ctx) => tamedA(ctx, "craneback") },
      grants: { xp: { amount: 60 } },
    },
    {
      id: "ride",
      text: "Rig and ride your Craneback",
      detail: "Craft the rig, put it in your Craneback's inventory, then press E on it to climb on.",
      inArea: false,
      done: { when: (ctx) => creaturesView(ctx).riding?.species === "craneback" },
      grants: { xp: { amount: 20 } },
    },
    {
      id: "note",
      text: "Read a technician's log",
      detail: "Technicians before you left logs at the island's landmarks. Each one you read adds to your logbook and gives experience.",
      inArea: false,
      target: { kind: "note", within: 4000 },
      done: { when: (ctx) => logbookView(ctx).notes.seen >= 1 },
    },
    {
      id: "drain_spike",
      text: "Make drain spikes",
      detail: "At level 6 learn the Grinder and Drain Spike: 5 drainpods and 1 soured gel. Drain spikes keep a big bot's battery flat while the upload runs.",
      inArea: false,
      done: { when: (ctx, userId) => held(ctx, userId, "drain_spike") >= 1 },
      grants: { xp: { amount: 30 } },
    },
    {
      id: "club",
      text: "Craft a Grounding Club",
      detail: "At level 8 the Grounding Club opens: it drains a bot's battery far faster than fists.",
      inArea: false,
      done: { when: (ctx, userId) => held(ctx, userId, "grounding_club") >= 1 },
    },
    {
      id: "lodestone",
      text: "Upload a Lodestone",
      detail: "Lodestones bite back, and their magnets can yank a metal tool from your hand. Club one down, keep it flat with drain spikes, and feed it raw biogel.",
      inArea: false,
      target: { kind: "lodestone", within: 1500 },
      done: { when: (ctx) => tamedA(ctx, "lodestone") },
      grants: { xp: { amount: 120 } },
    },
    {
      id: "artifact",
      text: "Take a data shard from a cave",
      detail: "Each cave hides a colony data shard on a pedestal at its deepest chamber. Caves are dark and full of things that bite; something old hums under the Furnace Shaft.",
      inArea: false,
      target: { kind: "cave", within: 4000 },
      done: { when: (ctx, userId) => cavesOf(ctx).some((cave) => held(ctx, userId, cave.artifact) > 0) },
      grants: { xp: { amount: 200 } },
    },
    {
      id: "tribute",
      text: "Carry the Clever, Hunter and Massive data shards",
      detail: "The Green Spire asks for these three. The Hunter is in the Breathing Hollow, the Clever in the Undervault, the Massive in the Furnace Shaft.",
      inArea: false,
      target: { kind: "cave", within: 4000 },
      done: { progress: (ctx, userId) => ARTIFACTS.filter((item) => held(ctx, userId, item) > 0).length, count: ARTIFACTS.length },
      grants: { xp: { amount: 300 } },
    },
    {
      id: "hivemind",
      text: "Defeat the Hivemind",
      detail: "Pay the tribute at the Green Spire's terminal and bring your strongest bots: everyone within 30 m goes to her lair. In her later phases she seizes your bots' uplinks.",
      inArea: false,
      ...(GREEN_SPIRE === undefined ? {} : { target: { at: [GREEN_SPIRE.position.x, GREEN_SPIRE.position.y, GREEN_SPIRE.position.z] as const } }),
      done: { when: (ctx, userId) => heldAny(ctx, userId, TROPHIES) >= 1 },
    },
  ],
  locate: {
    tree: (ctx, from, within) => nearestHarvestable(ctx, from, within, "strike", "foil"),
    stones: (ctx, from, within) => nearestHarvestable(ctx, from, within, "pick", "stone"),
    rock: (ctx, from, within) => nearestHarvestable(ctx, from, within, "strike", "flint"),
    bush: (ctx, from, within) => nearestHarvestable(ctx, from, within, "pick", "glowpod"),
    water: nearestWater,
    mowbot: (ctx, from, within) => nearestWild(ctx, "mowbot", from, within),
    prey: (ctx, from, within) => nearestWild(ctx, PREY, from, within),
    craneback: (ctx, from, within) => nearestWild(ctx, "craneback", from, within),
    lodestone: (ctx, from, within) => nearestWild(ctx, "lodestone", from, within),
    note: nearestUnreadNote,
    cave: nearestCave,
  },
};

/** The technician's path, installed with the game's systems. */
export const firstDay = createOnboardingSystem(FIRST_DAY, { grantXp: (ctx, _userId, amount) => grantXp(ctx, amount) });
