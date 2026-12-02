import { canCraft, craftSeconds, stationSatisfied, type RecipeDef } from "@jgengine/core/crafting/recipe";
import { createUnlockPoints, type UnlockPoints, type UnlockPointsState } from "../engine-local/economy/unlockPoints";
import { createScatterHarvest, type ScatterHarvest, type ScatterHarvestState } from "../engine-local/harvest/scatterHarvest";
import { resolveEncumbrance, totalLoad } from "@jgengine/core/inventory/encumbrance";
import { createEquipment, type Equipment, type EquipmentState } from "../engine-local/inventory/equipment";
import type { InventoryState } from "@jgengine/core/inventory/inventoryModel";
import { createSpoilage, type Spoilage } from "../engine-local/inventory/spoilage";
import { applyWear, createDurability, isBroken, repairQuote, type DurabilityState } from "@jgengine/core/item/durability";
import { leveling } from "@jgengine/core/progression/leveling";
import { createStatPoints, type StatPointLine } from "../engine-local/progression/statPoints";
import { playerMovementTelemetry } from "@jgengine/core/movement/playerMovement";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import { resolveScatter } from "@jgengine/core/scatter/scatterRegion";
import { scatterClearingOf } from "@jgengine/core/scatter/scatterClearing";
import { bodyComfort, type BodyComfort } from "@jgengine/core/survival/bodyTemperature";
import { createVitals, type Vitals, type VitalsState } from "@jgengine/core/stats/vitals";
import { cancelJob, createWorkQueue, enqueue, jobProgress, tick as tickQueue, type WorkQueueConfig, type WorkQueueState } from "@jgengine/core/work/jobQueue";
import type { ResourceGrant, ToolProfile } from "@jgengine/core/world/resourceNode";

import { editorLayers } from "../editorLayers";
import { BAG, BAG_SLOTS, HOTBAR } from "./bags";
import { ENGRAMS, engramDef, CRAFTING_RECIPES, recipeDef } from "./data/engrams";
import { gatheredBy, HARVESTABLES, type GatherBy } from "./data/harvestables";
import { command, keybind, proximityPrompt, type PositionedPrompt } from "@jgengine/core/interaction/proximityPrompt";
import { toolDurability } from "./data/toolWear";
import { FIST, GEAR_SLOTS, itemDef, itemLabel, itemTraits, PICK_UP, SPOILS, type ToolDef } from "./data/items";
import { placeHeld, stations, strikeStructure, takeBed } from "./base";
import { disturbForest, makeNoise, mountCanSprint, shootCreature, strikeCreature } from "./creatures";
import { caveExposure } from "./caves";
import { climateAt, inWater, type ClimateHere } from "./climate";
import { leaveBody } from "./deathBody";
import { feedAdded, feedConsumed } from "./pickupFeed";
import { openScreen } from "./screens";
import { COMFORT, ENGRAM_POINTS, LEVEL_STATS, MAX_LEVEL, SURVIVOR, survivorVitals, XP_TO_LEVEL, type LevelStat } from "./data/survivor";


type StatId = LevelStat["id"];

interface CraftSpec {
  recipeId: string;
}

/** Everything that is the survivor's own and not the world's: vitals, levels, engrams, the crafting queue. */
interface Survivor {
  vitals: Vitals;
  points: Record<StatId, number>;
  engrams: UnlockPoints;
  queue: WorkQueueState<CraftSpec>;
  harvest: ScatterHarvest;
  placed: boolean;
  activeSlot: number | null;
  swingReady: number;
  comfort: BodyComfort;
  /** The air and weather where the survivor stood last tick. */
  climate: ClimateHere | null;
  /** Head under water this step: breath drains. */
  underwater: boolean;
  /** The hostile air the survivor stands in (a cave's gas, heat or cold), by name. */
  hazards: readonly string[];
  /** What sits in front of the survivor: the struck node in reach, or what E would pick. */
  aim: { strike: string | null; pick: string | null; pickAt: { x: number; z: number } | null; water: boolean };
  dead: boolean;
  /** Webbed (the Hivemind's spit): moving at this share of speed until this game time. */
  web: { slow: number; until: number } | null;
  /** Lifetime tallies: gathers that took something, items crafted, drinks from water. */
  tally: Tally;
  /** Meat going off in the bag and on the hotbar. Timers restart on load. */
  spoilage: Spoilage;
  /** Armour worn in ARK's five body slots. */
  gear: Equipment;
  /** Each worn tool's durability, by item id: one carried pick or bow shares its kind's wear. Absent is like new. */
  wear: Record<string, DurabilityState>;
}

interface Tally {
  gathered: number;
  crafted: number;
  drinks: number;
}

const NO_TALLY: Tally = { gathered: 0, crafted: 0, drinks: 0 };

/** ARK's survivor stats: pools start at the survivor's base, percentages at 100%, fortitude at 0. */
const POINTS = createStatPoints({
  stats: Object.fromEntries(
    LEVEL_STATS.map((stat) => [stat.id, { base: stat.id === "melee" || stat.id === "speed" || stat.id === "crafting" ? 100 : stat.id === "fortitude" ? 0 : SURVIVOR[stat.id], perPoint: stat.per }]),
  ) as Record<StatId, StatPointLine>,
});

const track = leveling({ xpForLevel: XP_TO_LEVEL, maxLevel: MAX_LEVEL, thresholdMode: "cumulative" });

const survivorOf = perContext((ctx: GameContext): Survivor => ({
  vitals: createVitals(survivorVitals()),
  points: POINTS.empty(),
  engrams: freshEngrams(),
  queue: createWorkQueue<CraftSpec>(),
  harvest: createScatterHarvest({ kinds: HARVESTABLES, clearing: scatterClearingOf(ctx), rng: () => ctx.rng() }),
  placed: false,
  activeSlot: null,
  swingReady: 0,
  comfort: bodyComfort(25, COMFORT),
  climate: null,
  underwater: false,
  hazards: [],
  aim: { strike: null, pick: null, pickAt: null, water: false },
  dead: false,
  web: null,
  tally: { ...NO_TALLY },
  spoilage: createSpoilage(SPOILS),
  gear: createGear(),
  wear: {},
}));

function createGear(): Equipment {
  return createEquipment(
    GEAR_SLOTS.map((slot) => ({ id: slot.id, accepts: ["armor"] })),
    (itemId) => {
      const wear = itemDef(itemId)?.wear;
      return wear === undefined ? null : { slots: [wear.slot], kind: "armor" };
    },
  );
}

/** No engram known; the new-game declaration (`data/start.ts`) teaches the starting ones. */
function freshEngrams(): UnlockPoints {
  return createUnlockPoints({ perLevel: ENGRAM_POINTS });
}

/** Know an engram without spending points: how the new game hands out the level-1 ones. */
export function learnFree(ctx: GameContext, engramId: string): void {
  if (engramDef(engramId) === null) throw new Error(`fernwild: no schematic "${engramId}"`);
  survivorOf(ctx).engrams.spend(engramId, 0);
}

// --- stats --------------------------------------------------------------------------------

function statValue(survivor: Survivor, id: StatId): number {
  return POINTS.value(survivor.points, id);
}

/** The survivor's level, 1 at the start. */
export function survivorLevel(ctx: GameContext): number {
  return ctx.scene.entity.stats.get(ctx.player.userId, "level")?.current ?? 1;
}

function unspentPoints(ctx: GameContext, survivor: Survivor): number {
  return POINTS.unspent(survivor.points, survivorLevel(ctx) - 1);
}

/** Push levelled maxes into the vitals and the entity's health pool. */
function applyMaxes(ctx: GameContext, survivor: Survivor, fill: boolean): void {
  for (const id of ["health", "stamina", "oxygen", "food", "water"] as const) {
    survivor.vitals.setMax(id, statValue(survivor, id), fill);
  }
  ctx.scene.entity.stats.set(ctx.player.userId, "health", { max: survivor.vitals.max("health"), current: survivor.vitals.value("health") });
}

export function grantXp(ctx: GameContext, amount: number): void {
  const survivor = survivorOf(ctx);
  const before = survivorLevel(ctx);
  track.grantXp(ctx.scene.entity.stats, ctx.player.userId, amount, (reached) => {
    ctx.game.notices.push({ text: `Level ${reached}! A stat point and ${survivor.engrams.grantForLevel(reached)} schematic points to spend.`, tone: "success" });
  });
  if (survivorLevel(ctx) !== before) ctx.scene.entity.floatText({ instanceId: ctx.player.userId, text: "Level up!", kind: "pickup" });
}

// --- inventory ---------------------------------------------------------------------------

function slotsOf(state: InventoryState) {
  return state.slots.flatMap((slot) => (slot === null ? [] : [{ itemId: slot.itemId, quantity: slot.count }]));
}

function carried(ctx: GameContext) {
  return [...slotsOf(ctx.player.inventory.state(BAG)), ...slotsOf(ctx.player.inventory.state(HOTBAR))];
}

/** Worn armour weighs what it does in the bag, as in ARK. */
function worn(survivor: Survivor) {
  return survivor.gear.worn().map((entry) => ({ itemId: entry.itemId, quantity: 1 }));
}

/** What the worn armour adds to each end of the comfortable band, in °C. */
function insulation(survivor: Survivor): { heat: number; cold: number } {
  let heat = 0;
  let cold = 0;
  for (const entry of survivor.gear.worn()) {
    const wear = itemDef(entry.itemId)?.wear;
    heat += wear?.heatC ?? 0;
    cold += wear?.coldC ?? 0;
  }
  return { heat, cold };
}

/** Fernwild's carrying bands: encumbered from 85% of the weight stat, slowing toward half speed at the limit. */
const ENCUMBRANCE = { soft: 0.85, floor: 0.5 } as const;

function encumbrance(ctx: GameContext, survivor: Survivor) {
  return resolveEncumbrance(totalLoad([...carried(ctx), ...worn(survivor)], (id) => itemDef(id)?.weight ?? 0), statValue(survivor, "weight"), ENCUMBRANCE);
}

/** Put items in the bag; whatever does not fit is lost with a notice. */
export function give(ctx: GameContext, itemId: string, count: number): number {
  if (count <= 0) return 0;
  const put = ctx.player.inventory.put(BAG, itemId, count);
  if (put.status !== "ok") {
    ctx.game.notices.push({ text: `No room for ${itemLabel(itemId)}`, tone: "deny" });
    return 0;
  }
  feedAdded(ctx, itemId, count);
  return count;
}

/** Take `count` of an item from the bag, then the hotbar; false (and nothing taken) when there are not that many. */
export function takeAnywhere(ctx: GameContext, itemId: string, count: number): boolean {
  const inBag = ctx.player.inventory.count(BAG, itemId);
  const fromBag = Math.min(inBag, count);
  if (fromBag + ctx.player.inventory.count(HOTBAR, itemId) < count) return false;
  if (fromBag > 0) ctx.player.inventory.take(BAG, itemId, fromBag);
  if (count - fromBag > 0) ctx.player.inventory.take(HOTBAR, itemId, count - fromBag);
  return true;
}

/** The item in the active hotbar slot: a tool, or a structure to place. */
export function heldItem(ctx: GameContext): string | null {
  const survivor = survivorOf(ctx);
  if (survivor.activeSlot === null) return null;
  return ctx.player.inventory.state(HOTBAR).slots[survivor.activeSlot]?.itemId ?? null;
}

function heldTool(ctx: GameContext, survivor: Survivor): { id: string | null; tool: ToolDef } {
  if (survivor.activeSlot === null) return { id: null, tool: FIST };
  const slot = ctx.player.inventory.state(HOTBAR).slots[survivor.activeSlot] ?? null;
  const tool = slot === null ? undefined : itemDef(slot.itemId)?.tool;
  return tool === undefined || slot === null ? { id: null, tool: FIST } : { id: slot.itemId, tool };
}

// --- gathering ---------------------------------------------------------------------------

function ensurePlacements(ctx: GameContext, survivor: Survivor): void {
  if (survivor.placed) return;
  survivor.harvest.setPlacements(resolveScatter(editorLayers, ctx.world.ground));
  survivor.placed = true;
}

/** The nearest standing tree, rock or bush gathered `by` that yields `resource`, within `within` metres of `from`. */
export function nearestHarvestable(ctx: GameContext, from: readonly [number, number, number], within: number, by: GatherBy, resource: string): [number, number, number] | null {
  const survivor = survivorOf(ctx);
  ensurePlacements(ctx, survivor);
  const yields = (item: string): boolean => {
    const kind = HARVESTABLES[item];
    return kind !== undefined && kind.by === by && kind.resources.some((grant) => grant.kind === resource);
  };
  const hit = survivor.harvest.target({ x: from[0], z: from[2], yaw: 0, reach: within, cone: Math.PI, accepts: yields });
  return hit === null ? null : [hit.x, ctx.world.groundHeightAt(hit.x, hit.z), hit.z];
}

/**
 * A bite or blow from anything but the survivor's hand (a ridden tame's bite) on the tree, rock or bush in
 * front of `from`: the node gives what `tool` draws from it and loses its budget. What it gives is the
 * caller's to keep; null when nothing stands in reach.
 */
export function strikeHarvestable(ctx: GameContext, from: readonly [number, number, number], yaw: number, reach: number, tool: ToolProfile, multiplier: number): readonly ResourceGrant[] | null {
  const survivor = survivorOf(ctx);
  ensurePlacements(ctx, survivor);
  return survivor.harvest.strike({ x: from[0], z: from[2], yaw, reach, tool, multiplier, accepts: (item) => HARVESTABLES[item] !== undefined })?.granted ?? null;
}

function grantGather(ctx: GameContext, survivor: Survivor, granted: readonly { kind: string; amount: number }[]): void {
  let got = false;
  for (const grant of granted) {
    const whole = Math.floor(grant.amount + ctx.rng());
    if (give(ctx, grant.kind, whole) > 0) got = true;
  }
  if (got) {
    survivor.tally.gathered += 1;
    grantXp(ctx, SURVIVOR.gatherXp);
  }
}

/** What E would pick from where the survivor stands and faces: the nearest bush or stones in front, never one behind a tree you face. */
function pickSpec(position: readonly [number, number, number], yaw: number) {
  return { x: position[0], z: position[2], yaw, reach: PICK_UP.reach, cone: PICK_CONE, accepts: gatheredBy("pick") };
}

/** Half-angle of what E reaches: what is in front, as ARK picks what the crosshair is on. */
const PICK_CONE = 0.7;

function aimAt(ctx: GameContext, survivor: Survivor, position: readonly [number, number, number], yaw: number): Survivor["aim"] {
  const label = (hit: { item: string } | null) => (hit === null ? null : (HARVESTABLES[hit.item]?.label ?? null));
  const strike = survivor.harvest.target({ x: position[0], z: position[2], yaw, reach: heldTool(ctx, survivor).tool.reach, accepts: gatheredBy("strike") });
  let pick = survivor.harvest.target(pickSpec(position, yaw));
  // A trunk or boulder nearer than the stones and nearer the middle of the view is what the survivor faces, as
  // ARK's crosshair lands on the tree: E names only what it would take. A bush off to the side of a trunk stays picked.
  const away = (hit: { x: number; z: number }) => Math.hypot(hit.x - position[0], hit.z - position[2]);
  const offAim = (hit: { x: number; z: number }) => {
    const turn = Math.atan2(hit.x - position[0], hit.z - position[2]) - yaw;
    return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
  };
  if (pick !== null && strike !== null && away(strike) < away(pick) && offAim(strike) <= offAim(pick)) pick = null;
  return { strike: label(strike), pick: label(pick), pickAt: pick === null ? null : { x: pick.x, z: pick.z }, water: inWater(ctx, position) };
}

/** Left click with a ranged weapon: spend the first carried ammo it takes and hit what lies along the aim. */
function fire(ctx: GameContext, survivor: Survivor, tool: ToolDef, yaw: number): void {
  const ranged = tool.ranged;
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (ranged === undefined || me === null) return;
  const ammo = Object.keys(ranged.ammo).find((id) => ctx.player.inventory.count(BAG, id) + ctx.player.inventory.count(HOTBAR, id) > 0);
  const shot = ammo === undefined ? undefined : ranged.ammo[ammo];
  if (ammo === undefined || shot === undefined) {
    survivor.swingReady = ctx.time.now() + 0.5;
    ctx.game.notices.push({ text: `No ammo: needs ${Object.keys(ranged.ammo).map((id) => itemDef(id)?.label ?? id).join(" or ")}`, tone: "deny" });
    return;
  }
  if (!survivor.vitals.spend("stamina", tool.stamina)) {
    ctx.game.notices.push({ text: "Too tired to draw", tone: "deny" });
    return;
  }
  survivor.swingReady = ctx.time.now() + tool.cooldown;
  if (ctx.player.inventory.take(BAG, ammo, 1).status !== "ok") ctx.player.inventory.take(HOTBAR, ammo, 1);
  if (yaw !== me.rotationY) ctx.scene.entity.setPose(me.id, { position: me.position, rotationY: yaw });
  ctx.game.playEntityAnimation(ctx.player.userId, "swing");
  // A shot carries: every bot that hunts the loudest hears it.
  makeNoise(ctx, ctx.player.userId, 1, 5);
  const hit = shootCreature(ctx, ctx.player.userId, yaw, ranged.range, shot);
  if (hit?.killed === true) grantXp(ctx, hit.xp);
  wearHeld(ctx, survivor);
}

/** One point of wear on the tool in hand; at zero it breaks and is gone from the hotbar. */
function wearHeld(ctx: GameContext, survivor: Survivor): void {
  const { id } = heldTool(ctx, survivor);
  const spec = id === null ? null : toolDurability(id);
  if (id === null || spec === null) return;
  const worn = applyWear(survivor.wear[id] ?? createDurability(spec), spec.wearPerUse ?? 1);
  if (!isBroken(worn)) {
    survivor.wear[id] = worn;
    return;
  }
  delete survivor.wear[id];
  ctx.player.inventory.take(HOTBAR, id, 1);
  if (ctx.player.inventory.count(HOTBAR, id) === 0) survivor.activeSlot = null;
  ctx.game.notices.push({ text: `Your ${itemLabel(id)} broke`, tone: "deny" });
}

/** What repairing a worn tool would restore and cost; null when it is like new or never wears. */
function repairOf(survivor: Survivor, itemId: string) {
  const spec = toolDurability(itemId);
  const state = survivor.wear[itemId];
  if (spec === null || state === undefined || state.current >= state.max) return null;
  return repairQuote(spec, state);
}

/** Repair a worn tool with materials from the bag and hotbar, back to like new. */
export function repairTool(ctx: GameContext, itemId: string): boolean {
  const survivor = survivorOf(ctx);
  const quote = repairOf(survivor, itemId);
  if (quote === null) return false;
  const short = quote.materials.find((cost) => ctx.player.inventory.count(BAG, cost.item) + ctx.player.inventory.count(HOTBAR, cost.item) < cost.count);
  if (short !== undefined) {
    ctx.game.notices.push({ text: `Repairing needs ${short.count} ${itemLabel(short.item)}`, tone: "deny" });
    return false;
  }
  for (const cost of quote.materials) if (cost.count > 0) takeAnywhere(ctx, cost.item, cost.count);
  delete survivor.wear[itemId];
  ctx.game.notices.push({ text: `${itemLabel(itemId)} repaired`, tone: "success" });
  ctx.touch();
  return true;
}

/** Left click: swing whatever is in hand at what is in front. */
export function swing(ctx: GameContext, yaw?: number): void {
  const survivor = survivorOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || survivor.dead || survivor.vitals.has("unconscious") || openScreen(ctx) !== null) return;
  const now = ctx.time.now();
  if (now < survivor.swingReady) return;
  const held = heldItem(ctx);  if (held !== null && itemDef(held)?.kind === "structure") {
    survivor.swingReady = now + 0.25;
    placeHeld(ctx, held, yaw);
    if (ctx.player.inventory.count(HOTBAR, held) === 0) survivor.activeSlot = null;
    return;
  }
  const { tool } = heldTool(ctx, survivor);
  if (tool.ranged !== undefined) {
    fire(ctx, survivor, tool, yaw ?? me.rotationY);
    return;
  }
  if (!survivor.vitals.spend("stamina", tool.stamina)) {
    ctx.game.notices.push({ text: "Too tired to swing", tone: "deny" });
    return;
  }
  survivor.swingReady = now + tool.cooldown;
  ctx.game.playEntityAnimation(ctx.player.userId, heldTool(ctx, survivor).id === null ? "attack" : "swing");
  // Like ARK's third-person swing: the survivor turns to where the camera aims before striking.
  if (yaw !== undefined && yaw !== me.rotationY) ctx.scene.entity.setPose(me.id, { position: me.position, rotationY: yaw });
  const melee = statValue(survivor, "melee") / 100;
  makeNoise(ctx, ctx.player.userId, 0.5, 3);
  const struck = strikeCreature(ctx, ctx.player.userId, yaw ?? me.rotationY, tool, melee);
  if (struck !== null) {
    grantGather(ctx, survivor, struck.granted);
    if (struck.killed) grantXp(ctx, struck.xp);
    wearHeld(ctx, survivor);
    return;
  }
  if (strikeStructure(ctx, yaw ?? me.rotationY, tool.reach + 0.5, tool.damage * melee, tool.damageClass ?? "primitive")) {
    wearHeld(ctx, survivor);
    return;
  }
  ensurePlacements(ctx, survivor);
  const hit = survivor.harvest.strike({
    x: me.position[0],
    z: me.position[2],
    yaw: yaw ?? me.rotationY,
    reach: tool.reach,
    tool: tool.gather,
    multiplier: melee,
    accepts: gatheredBy("strike"),
  });
  if (hit === null) return;
  grantGather(ctx, survivor, hit.granted);
  wearHeld(ctx, survivor);
  // Chopping wakes the Rootkits standing among the trees.
  if (hit.granted.some((grant) => grant.kind === "wood" || grant.kind === "thatch")) disturbForest(ctx, me.position);
}

/**
 * The E prompts, one source for the key and the HUD: harvest what is in reach by hand, or drink when
 * standing in water. The engine routes E to whichever prompt is active.
 */
export function survivorPrompts(ctx: GameContext): PositionedPrompt[] {
  const survivor = survivorOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || survivor.dead) return [];
  const prompts: PositionedPrompt[] = [];
  if (survivor.aim.pick !== null && survivor.aim.pickAt !== null) {
    prompts.push({ id: "harvest", position: survivor.aim.pickAt, priority: 1, prompt: proximityPrompt({ radius: PICK_UP.reach + 2, display: keybind("interact", `Harvest ${survivor.aim.pick}`), invoke: command("harvest") }) });
  }
  if (survivor.aim.water) {
    prompts.push({ id: "drink", position: { x: me.position[0], z: me.position[2] }, prompt: proximityPrompt({ radius: 1, display: keybind("interact", "Drink"), invoke: command("harvest") }) });
  }
  return prompts;
}

/** E: pick a bush or stones within reach, or drink when standing in water. */
export function use(ctx: GameContext): void {
  const survivor = survivorOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || survivor.dead || survivor.vitals.has("unconscious")) return;
  ensurePlacements(ctx, survivor);
  // E takes what the prompt names, so it is read from the same aim the HUD shows.
  survivor.aim = aimAt(ctx, survivor, me.position, me.rotationY);
  const hit = survivor.aim.pick === null ? null : survivor.harvest.strike({ ...pickSpec(me.position, me.rotationY), tool: PICK_UP.gather });
  if (hit !== null) {
    ctx.game.playEntityAnimation(ctx.player.userId, "gather");
    grantGather(ctx, survivor, hit.granted);
    return;
  }
  if (inWater(ctx, me.position)) {
    survivor.vitals.change("water", SURVIVOR.drink);
    survivor.tally.drinks += 1;
  }
}


// --- eating ------------------------------------------------------------------------------

export function consume(ctx: GameContext, inventoryId: string, slot: number): boolean {
  const survivor = survivorOf(ctx);
  const stack = ctx.player.inventory.state(inventoryId).slots[slot] ?? null;
  const effect = stack === null ? undefined : itemDef(stack.itemId)?.consume;
  if (stack === null || effect === undefined) return false;
  if (stack.itemId === "waterskin") {
    survivor.vitals.change("water", effect.water ?? 0);
    return true;
  }
  ctx.player.inventory.take(inventoryId, stack.itemId, 1);
  for (const [vital, amount] of Object.entries(effect)) {
    if (vital === "health") ctx.scene.entity.stats.delta(ctx.player.userId, "health", amount);
    else survivor.vitals.change(vital, amount);
  }
  feedConsumed(ctx, stack.itemId, 1);
  return true;
}

/** Number key: equip the tool there (again to put it away), or eat what is there. */
export function selectSlot(ctx: GameContext, slot: number): void {
  const survivor = survivorOf(ctx);
  const stack = ctx.player.inventory.state(HOTBAR).slots[slot] ?? null;
  const def = stack === null ? null : itemDef(stack.itemId);
  if (def?.consume !== undefined && def.tool === undefined) {
    consume(ctx, HOTBAR, slot);
    return;
  }
  const holdable = def?.tool !== undefined || def?.kind === "structure";
  survivor.activeSlot = survivor.activeSlot === slot || !holdable ? null : slot;
}

/** Double-click in the inventory: armour is worn, tools and food go to the hotbar, hotbar items come back. */
export function shuttle(ctx: GameContext, from: string, slot: number): void {
  if (wearArmour(ctx, from, slot)) return;
  const to = from === BAG ? HOTBAR : BAG;
  const moved = ctx.player.inventory.move(from, slot, to);
  if (moved.status !== "ok") ctx.game.notices.push({ text: to === HOTBAR ? "Hotbar is full" : "Inventory is full", tone: "deny" });
  const survivor = survivorOf(ctx);
  if (from === HOTBAR && survivor.activeSlot === slot) survivor.activeSlot = null;
}

// --- armour ------------------------------------------------------------------------------

/** Wear the armour in this slot; whatever its body slot held goes back where it came from. */
export function wearArmour(ctx: GameContext, inventoryId: string, slot: number): boolean {
  const stack = ctx.player.inventory.state(inventoryId).slots[slot] ?? null;
  if (stack === null || itemDef(stack.itemId)?.wear === undefined) return false;
  const gear = survivorOf(ctx).gear;
  const result = gear.equipBest(stack.itemId);
  if (result.status !== "ok") return false;
  ctx.player.inventory.take(inventoryId, stack.itemId, 1);
  if (result.replaced !== null) ctx.player.inventory.put(inventoryId, result.replaced, 1, { slot });
  dress(ctx);
  return true;
}

/** Take off what a body slot holds, into the bag; refused when the bag is full. */
export function takeOff(ctx: GameContext, slotId: string): void {
  const gear = survivorOf(ctx).gear;
  const entry = gear.worn().find((worn) => worn.slotId === slotId);
  if (entry === undefined) return;
  if (ctx.player.inventory.put(BAG, entry.itemId, 1).status !== "ok") {
    ctx.game.notices.push({ text: "Inventory is full", tone: "deny" });
    return;
  }
  gear.unequip(slotId);
  dress(ctx);
}

/** The survivor's body wears what its gear slots hold. */
function dress(ctx: GameContext): void {
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null) return;
  const wearing = survivorOf(ctx).gear.worn().map((entry) => entry.itemId);
  if ((me.worn ?? []).join() !== wearing.join()) ctx.scene.entity.update(me.id, { worn: wearing });
}

// --- engrams and crafting ----------------------------------------------------------------

export function knowsEngram(ctx: GameContext, engramId: string): boolean {
  return survivorOf(ctx).engrams.isUnlocked(engramId);
}

export function learn(ctx: GameContext, engramId: string): void {
  const survivor = survivorOf(ctx);
  const engram = engramDef(engramId);
  if (engram === null) return;
  if (engram.level > survivorLevel(ctx)) {
    ctx.game.notices.push({ text: `Needs level ${engram.level}`, tone: "deny" });
    return;
  }
  const spent = survivor.engrams.spend(engram.id, engram.points);
  if (!spent.ok) ctx.game.notices.push({ text: spent.reason === "insufficient-points" ? "Not enough schematic points" : "Already learned", tone: "deny" });
  else ctx.game.notices.push({ text: `Learned ${itemLabel(engram.recipe.outputs[0]!.itemId)}`, tone: "success" });
}

function queueConfig(survivor: Survivor): WorkQueueConfig<CraftSpec, undefined, CraftSpec> {
  return {
    duration: (spec) => craftSeconds(recipeDef(spec.recipeId)!) / (statValue(survivor, "crafting") / 100),
    capacity: 50,
    output: (job) => job.spec,
  };
}

/** What a recipe checks against: learned engrams, and the stations placed near the survivor. */
function craftContext(ctx: GameContext, survivor: Survivor) {
  const me = ctx.scene.entity.get(ctx.player.userId);
  const origin: readonly [number, number] = me === null ? [0, 0] : [me.position[0], me.position[2]];
  return { unlocked: (id: string) => survivor.engrams.isUnlocked(id), stations: stations(ctx), origin };
}

/** Why a recipe cannot start now, or null when it can. */
export function craftBlock(ctx: GameContext, recipe: RecipeDef): string | null {
  const survivor = survivorOf(ctx);
  const check = canCraft(ctx.player.inventory.state(BAG), { slots: BAG_SLOTS }, itemTraits, recipe, craftContext(ctx, survivor));
  if (check.ok) return null;
  if (check.reason === "locked") return "Not learned";
  if (check.reason === "no-station") return `Needs a ${itemLabel(check.station)}`;
  if (check.reason === "missing-inputs") return `Missing ${check.missing.map((entry) => `${entry.count} ${itemLabel(entry.itemId)}`).join(", ")}`;
  return "No room";
}

export function startCraft(ctx: GameContext, recipeId: string, count = 1): void {
  const survivor = survivorOf(ctx);
  const recipe = recipeDef(recipeId);
  if (recipe === null) return;
  for (let made = 0; made < count; made += 1) {
    const blocked = craftBlock(ctx, recipe);
    if (blocked !== null) {
      if (made === 0) ctx.game.notices.push({ text: blocked, tone: "deny" });
      return;
    }
    const queued = enqueue(survivor.queue, queueConfig(survivor), { recipeId });
    if (!queued.ok) return;
    for (const input of recipe.inputs) ctx.player.inventory.take(BAG, input.itemId, input.count);
    survivor.queue = queued.state;
  }
}

export function cancelCraft(ctx: GameContext, jobId: string): void {
  const survivor = survivorOf(ctx);
  const cancelled = cancelJob(survivor.queue, queueConfig(survivor), jobId);
  if (!cancelled.ok) return;
  survivor.queue = cancelled.state;
  for (const input of recipeDef(cancelled.job.spec.recipeId)?.inputs ?? []) give(ctx, input.itemId, input.count);
}

function finishCraft(ctx: GameContext, spec: CraftSpec): void {
  const recipe = recipeDef(spec.recipeId);
  if (recipe === null) return;
  for (const output of recipe.outputs) {
    const def = itemDef(output.itemId);
    // ARK slots a freshly made tool onto the hotbar when there is room.
    const toHotbar = def?.tool !== undefined && ctx.player.inventory.put(HOTBAR, output.itemId, output.count).status === "ok";
    if (toHotbar) feedAdded(ctx, output.itemId, output.count);
    else give(ctx, output.itemId, output.count);
    ctx.game.notices.push({ text: `Crafted ${itemLabel(output.itemId)}`, tone: "success" });
  }
  survivorOf(ctx).tally.crafted += 1;
  grantXp(ctx, Math.max(1, craftSeconds(recipe) * 0.4));
}

// --- levelling -----------------------------------------------------------------------------

export function levelStat(ctx: GameContext, stat: StatId): void {
  const survivor = survivorOf(ctx);
  if (!POINTS.spend(survivor.points, stat, survivorLevel(ctx) - 1)) return;
  applyMaxes(ctx, survivor, false);
  const def = LEVEL_STATS.find((entry) => entry.id === stat)!;
  if (["health", "stamina", "oxygen", "food", "water"].includes(stat)) survivor.vitals.change(stat, def.per);
}

// --- the tick ------------------------------------------------------------------------------

export function tickSurvivor(ctx: GameContext, dt: number): void {
  const survivor = survivorOf(ctx);
  const id = ctx.player.userId;
  const me = ctx.scene.entity.get(id);
  if (me === null) return;
  // Building, feeding, crafting, ammo and wear all take from the hotbar; whichever emptied the slot in
  // hand, the hands are empty. A number key only reaches a filled slot, so an empty one held would
  // never be put away.
  if (survivor.activeSlot !== null && (ctx.player.inventory.state(HOTBAR).slots[survivor.activeSlot] ?? null) === null) survivor.activeSlot = null;
  const health = ctx.scene.entity.stats.get(id, "health");
  if (health !== null) survivor.vitals.change("health", health.current - survivor.vitals.value("health"));
  // A blow that empties health kills before this step's healing can paper over it.
  if (survivor.vitals.value("health") <= 0 && !survivor.dead) {
    die(ctx, survivor);
    return;
  }

  const load = encumbrance(ctx, survivor);
  const moving = Math.hypot(me.velocity[0], me.velocity[2]) > 0.5;
  const running = moving && ctx.input.isDown("sprint") && mountCanSprint(ctx) === null && canRun(ctx);
  // A hostile cave's air: its heat or cold on top of the weather, its gas on the vitals below.
  const air = caveExposure(ctx, id);
  const outside = climateAt(ctx, me.position);
  survivor.climate = { ...outside, temperature: outside.temperature + air.temperatureC };
  survivor.hazards = air.hazards;
  survivor.comfort = bodyComfort(survivor.climate.temperature, COMFORT, { fortitude: survivor.points.fortitude * 2, ...insulation(survivor) });
  const underwater = (playerMovementTelemetry(ctx, id)?.diveDepth ?? 0) >= SURVIVOR.headUnder;
  survivor.underwater = underwater;
  const extra = [
    ...(running ? [{ vital: "stamina", rate: -SURVIVOR.runStamina }, { vital: "water", rate: -0.03 }] : []),
    ...(underwater ? [{ vital: "oxygen", rate: -SURVIVOR.oxygen / SURVIVOR.breathSeconds }] : []),
    ...(survivor.comfort.damagePerSecond > 0 ? [{ vital: "health", rate: -survivor.comfort.damagePerSecond }] : []),
    ...air.rates,
  ];
  // An empty stomach or dry throat stops healing, as in ARK, so the 1 HP per 5 s actually lands.
  const wasting = survivor.vitals.has("starving") || survivor.vitals.has("dehydrated");
  const regen = { health: wasting ? 0 : 1, stamina: moving ? 0.5 : 1, oxygen: underwater ? 0 : 1 };
  const changes = survivor.vitals.tick(dt, { drain: survivor.comfort.drain, regen, extra });
  for (const change of changes) {
    if (change.id === "unconscious" && change.raised) ctx.game.notices.push({ text: "You passed out", tone: "deny" });
    if (change.id === "starving" && change.raised) ctx.game.notices.push({ text: "You are starving", tone: "deny" });
    if (change.id === "dehydrated" && change.raised) ctx.game.notices.push({ text: "You are dehydrated", tone: "deny" });
    if (change.id === "drowning" && change.raised) ctx.game.notices.push({ text: "You are drowning: surface!", tone: "deny" });
  }
  ctx.scene.entity.stats.set(id, "health", { current: survivor.vitals.value("health") });

  const injured = survivor.vitals.value("health") <= SURVIVOR.injuredAt;
  const knocked = survivor.vitals.has("unconscious");
  if (survivor.web !== null && survivor.web.until <= ctx.time.now()) survivor.web = null;
  const speed = SURVIVOR.walkSpeed * (statValue(survivor, "speed") / 100) * load.moveMultiplier * (injured ? SURVIVOR.injuredSpeed : 1) * (knocked ? 0 : 1) * (survivor.web?.slow ?? 1);
  if (Math.abs((me.movement?.walkSpeed ?? 0) - speed) > 0.01) ctx.scene.entity.update(id, { movement: { ...me.movement, walkSpeed: speed } });

  // Work at a station stops while the station cannot work (a campfire burnt out, or walked away from).
  const working = survivor.queue.jobs.find((job) => job.status === "active");
  const needs = working === undefined ? null : recipeDef(working.spec.recipeId);
  const crafted = tickQueue(survivor.queue, queueConfig(survivor), needs === null || stationSatisfied(needs, craftContext(ctx, survivor)) ? dt : 0);
  survivor.queue = crafted.state;
  for (const event of crafted.events) if (event.type === "completed") finishCraft(ctx, event.output);
  spoil(ctx, survivor, dt);

  ensurePlacements(ctx, survivor);
  survivor.harvest.tick(dt);
  survivor.aim = aimAt(ctx, survivor, me.position, me.rotationY);
  const holding = heldTool(ctx, survivor).id;
  if ((me.held ?? null) !== holding) ctx.scene.entity.update(id, { held: holding });
  dress(ctx);

  if (survivor.vitals.value("health") <= 0 && !survivor.dead) die(ctx, survivor);
  ctx.touch();
}

/** Carried meat goes off: each spoiled unit leaves its stack and spoiled meat (or nothing) takes its place. */
function spoil(ctx: GameContext, survivor: Survivor, dt: number): void {
  const stacks = [BAG, HOTBAR].flatMap((inventoryId) =>
    ctx.player.inventory.state(inventoryId).slots.flatMap((slot, index) => (slot === null ? [] : [{ key: `${inventoryId}:${index}`, itemId: slot.itemId, count: slot.count }])),
  );
  for (const unit of survivor.spoilage.tick(dt, stacks)) {
    const inventoryId = unit.key.slice(0, unit.key.lastIndexOf(":"));
    ctx.player.inventory.take(inventoryId, unit.itemId, unit.count);
    if (unit.into !== null) give(ctx, unit.into, unit.count);
  }
}

/**
 * Death, as in ARK: everything carried stays with the body where the survivor fell, and they wake on the beach (or
 * the last sleeping bag they placed, which it uses up) with empty hands and full vitals, keeping their level and
 * engrams. The body lasts an hour.
 */
function die(ctx: GameContext, survivor: Survivor): void {
  survivor.dead = true;
  const me = ctx.scene.entity.get(ctx.player.userId);
  const left = me === null ? 0 : leaveBody(ctx, me.position, survivor.gear.worn().map((entry) => entry.itemId));
  survivor.gear.reset();
  const bed = takeBed(ctx);
  const wake = bed === null ? "You wake on the beach." : "You wake on your sleeping bag.";
  ctx.game.notices.push({ text: left > 0 ? `You died. Your things lie with your body where you fell. ${wake}` : `You died. ${wake}`, tone: "deny" });
  respawn(ctx, survivor, bed);
}

function respawn(ctx: GameContext, survivor: Survivor, bed: readonly [number, number, number] | null): void {
  survivor.vitals.reset();
  survivor.web = null;
  applyMaxes(ctx, survivor, true);
  ctx.scene.entity.resetToSpawn(ctx.player.userId);
  if (bed !== null) ctx.scene.entity.setPose(ctx.player.userId, { position: [bed[0], bed[1] + 0.5, bed[2]] });
  survivor.dead = false;
}

/** Webbed: the survivor moves at `slow` of their speed for `seconds`. */
export function webSurvivor(ctx: GameContext, slow: number, seconds: number): void {
  survivorOf(ctx).web = { slow, until: ctx.time.now() + seconds };
}

/** A Ticklet riding along patches the technician up. */
export function patchSurvivor(ctx: GameContext, health: number): void {
  const survivor = survivorOf(ctx);
  if (!survivor.dead) survivor.vitals.change("health", health);
}

/** A Ticklet swarm latched on: stamina drained. */
export function drainSurvivorStamina(ctx: GameContext, amount: number): void {
  survivorOf(ctx).vitals.change("stamina", -amount);
}

/** Torpor from venom or acid: enough of it and the survivor passes out. */
export function drugSurvivor(ctx: GameContext, torpor: number): void {
  survivorOf(ctx).vitals.change("torpor", torpor);
}

/** Shift sprints while there is stamina for it: the mount's when riding, else the survivor's. */
export function canRun(ctx: GameContext): boolean {
  const mount = mountCanSprint(ctx);
  if (mount !== null) return mount;
  const survivor = survivorOf(ctx);
  return survivor.vitals.value("stamina") > 1 && encumbrance(ctx, survivor).canSprint && !survivor.vitals.has("unconscious");
}

/** First spawn: the survivor's pools from their level. */
export function setUpSurvivor(ctx: GameContext): void {
  const survivor = survivorOf(ctx);
  ctx.scene.entity.stats.set(ctx.player.userId, "level", { current: 1, max: MAX_LEVEL });
  ctx.scene.entity.stats.set(ctx.player.userId, "xp", { current: 0, max: track.xpForLevel(2) });
  applyMaxes(ctx, survivor, true);
  // Place the island's 33k trees and rocks while the title loads, not on the Play click: the
  // renderer's foliage reads the same shared resolve, so Play no longer spends ~0.4 s on it.
  ensurePlacements(ctx, survivor);
}

// --- save ----------------------------------------------------------------------------------

interface SurvivorSave {
  vitals: VitalsState;
  points: Record<StatId, number>;
  engrams: UnlockPointsState;
  queue: WorkQueueState<CraftSpec>;
  harvest: ScatterHarvestState;
  tally: Tally;
  /** Seconds each carried perishable stack has been going off; absent in saves from before spoilage. */
  spoilage?: Record<string, number>;
  /** Worn armour; absent in saves from before armour could be worn. */
  gear?: EquipmentState;
  /** Worn tools' durability; absent in saves from before tools wore. */
  wear?: Record<string, DurabilityState>;
}

export function survivorSave(ctx: GameContext) {
  return {
    key: "fernwild.survivor",
    snapshot: (): SurvivorSave => {
      const survivor = survivorOf(ctx);
      return { vitals: survivor.vitals.state(), points: { ...survivor.points }, engrams: survivor.engrams.snapshot(), queue: survivor.queue, harvest: survivor.harvest.snapshot(), tally: { ...survivor.tally }, spoilage: survivor.spoilage.snapshot(), gear: survivor.gear.state(), wear: { ...survivor.wear } };
    },
    hydrate: (data: SurvivorSave) => {
      const survivor = survivorOf(ctx);
      survivor.points = POINTS.normalize(data.points);
      survivor.vitals.restore(data.vitals);
      survivor.engrams.hydrate(data.engrams);
      survivor.queue = data.queue;
      ensurePlacements(ctx, survivor);
      survivor.harvest.restore(data.harvest);
      survivor.tally = { ...data.tally };
      survivor.spoilage.restore(data.spoilage ?? {});
      if (!survivor.gear.restore(data.gear ?? { slots: [] })) survivor.gear.reset();
      survivor.wear = { ...(data.wear ?? {}) };
      applyMaxes(ctx, survivor, false);
    },
  };
}

export function resetSurvivor(ctx: GameContext): void {
  const survivor = survivorOf(ctx);
  survivor.points = POINTS.empty();
  survivor.vitals.reset();
  survivor.engrams = freshEngrams();
  survivor.queue = createWorkQueue<CraftSpec>();
  survivor.harvest.reset();
  survivor.activeSlot = null;
  survivor.tally = { ...NO_TALLY };
  survivor.spoilage = createSpoilage(SPOILS);
  survivor.gear.reset();
  survivor.wear = {};
}

// --- what the HUD reads ----------------------------------------------------------------------

export function survivorView(ctx: GameContext) {
  const survivor = survivorOf(ctx);
  const xp = ctx.scene.entity.stats.get(ctx.player.userId, "xp");
  const lvl = survivorLevel(ctx);
  const load = encumbrance(ctx, survivor);
  const pool = ctx.scene.entity.stats.get(ctx.player.userId, "health");
  const vital = (id: string) => ({ value: Math.round(survivor.vitals.value(id) * 10) / 10, max: survivor.vitals.max(id) });
  const now = ctx.time.now();
  return {
    level: lvl,
    xp: Math.floor(xp?.current ?? 0),
    xpNext: track.xpForLevel(Math.min(MAX_LEVEL, lvl + 1)),
    xpFrom: track.xpForLevel(lvl),
    statPoints: unspentPoints(ctx, survivor),
    engramPoints: survivor.engrams.available(),
    // Damage lands on the entity's health pool first and reaches the vitals on the next tick: read the pool.
    health: pool === null ? vital("health") : { value: Math.round(pool.current * 10) / 10, max: pool.max },
    stamina: vital("stamina"),
    oxygen: vital("oxygen"),
    underwater: survivor.underwater,
    food: vital("food"),
    water: vital("water"),
    torpor: vital("torpor"),
    weight: { value: Math.round(load.mass * 10) / 10, max: statValue(survivor, "weight") },
    encumbered: load.tier !== "unencumbered",
    stats: LEVEL_STATS.map((stat) => ({ ...stat, points: survivor.points[stat.id], value: statValue(survivor, stat.id) })),
    flags: survivor.vitals.flags(),
    temperature: Math.round(survivor.comfort.ambientC),
    hazards: survivor.hazards,
    comfort: survivor.comfort.band,
    weather: survivor.climate?.weather ?? "clear",
    // Carried tools that have worn: how much is left, and what repairing them costs and whether it can be paid.
    worn: Object.entries(survivor.wear)
      .filter(([itemId]) => ctx.player.inventory.count(BAG, itemId) + ctx.player.inventory.count(HOTBAR, itemId) > 0)
      .map(([itemId, state]) => {
        const cost = repairOf(survivor, itemId)?.materials ?? [];
        return { itemId, label: itemLabel(itemId), left: state.current, max: state.max, cost, canRepair: cost.every((entry) => ctx.player.inventory.count(BAG, entry.item) + ctx.player.inventory.count(HOTBAR, entry.item) >= entry.count) };
      }),
    held: ((id) => (id === null ? null : { itemId: id, left: survivor.wear[id]?.current ?? toolDurability(id)?.max ?? null, max: toolDurability(id)?.max ?? null }))(heldTool(ctx, survivor).id),
    gear: GEAR_SLOTS.map((slot) => ({ id: slot.id, label: slot.label, item: survivor.gear.worn().find((entry) => entry.slotId === slot.id)?.itemId ?? null })),
    insulation: insulation(survivor),
    sheltered: survivor.climate?.covered ?? false,
    indoors: survivor.climate?.enclosed ?? false,
    webbed: survivor.web !== null && survivor.web.until > now,
    tally: survivor.tally,
    spentPoints: Object.values(survivor.points).reduce((sum, points) => sum + points, 0),
    activeSlot: survivor.activeSlot,
    aim: survivor.aim,
    queue: survivor.queue.jobs.map((job) => ({ id: job.id, recipeId: job.spec.recipeId, output: recipeDef(job.spec.recipeId)?.outputs[0]?.itemId ?? job.spec.recipeId, progress: jobProgress(job) })),
    engrams: ENGRAMS.map((entry) => ({ id: entry.id, level: entry.level, points: entry.points, learned: survivor.engrams.isUnlocked(entry.id) })),
  };
}

export type SurvivorView = ReturnType<typeof survivorView>;

/** Recipes the crafting tab lists: learned engrams plus cooking. */
export function craftable(ctx: GameContext) {
  return CRAFTING_RECIPES.filter((recipe) => recipe.requires === undefined || survivorOf(ctx).engrams.isUnlocked(recipe.id)).map((recipe) => ({
    id: recipe.id,
    output: recipe.outputs[0]!.itemId,
    inputs: recipe.inputs.map((input) => ({ ...input, have: ctx.player.inventory.count(BAG, input.itemId) })),
    blocked: craftBlock(ctx, recipe),
  }));
}
