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
import { SCHEMATICS, schematicDef, CRAFTING_RECIPES, recipeDef } from "./data/schematics";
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
import { COMFORT, SCHEMATIC_POINTS, LEVEL_STATS, MAX_LEVEL, TECHNICIAN, technicianVitals, XP_TO_LEVEL, type LevelStat } from "./data/technician";


type StatId = LevelStat["id"];

interface CraftSpec {
  recipeId: string;
}

/** Everything that is the technician's own and not the world's: vitals, levels, schematics, the crafting queue. */
interface Technician {
  vitals: Vitals;
  points: Record<StatId, number>;
  schematics: UnlockPoints;
  queue: WorkQueueState<CraftSpec>;
  harvest: ScatterHarvest;
  placed: boolean;
  activeSlot: number | null;
  swingReady: number;
  comfort: BodyComfort;
  /** The air and weather where the technician stood last tick. */
  climate: ClimateHere | null;
  /** Head under water this step: the seal drains. */
  underwater: boolean;
  /** The hostile air the technician stands in (a cave's gas, heat or cold), by name. */
  hazards: readonly string[];
  /** What sits in front of the technician: the struck node in reach, or what E would pick. */
  aim: { strike: string | null; pick: string | null; pickAt: { x: number; z: number } | null; water: boolean };
  dead: boolean;
  /** Webbed (the Hivemind's spit): moving at this share of speed until this game time. */
  web: { slow: number; until: number } | null;
  /** Lifetime tallies: gathers that took something, items crafted, coolant top-ups from water. */
  tally: Tally;
  /** Gel going off in the bag and on the hotbar. Timers restart on load. */
  spoilage: Spoilage;
  /** Armour worn in the five chassis slots. */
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

/** The technician's stats: pools start at the technician's base, percentages at 100%, fortitude at 0. */
const POINTS = createStatPoints({
  stats: Object.fromEntries(
    LEVEL_STATS.map((stat) => [stat.id, { base: stat.id === "melee" || stat.id === "speed" || stat.id === "crafting" ? 100 : stat.id === "fortitude" ? 0 : TECHNICIAN[stat.id], perPoint: stat.per }]),
  ) as Record<StatId, StatPointLine>,
});

const track = leveling({ xpForLevel: XP_TO_LEVEL, maxLevel: MAX_LEVEL, thresholdMode: "cumulative" });

const technicianOf = perContext((ctx: GameContext): Technician => ({
  vitals: createVitals(technicianVitals()),
  points: POINTS.empty(),
  schematics: freshSchematics(),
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

/** No schematic known; the new-game declaration (`data/start.ts`) teaches the starting ones. */
function freshSchematics(): UnlockPoints {
  return createUnlockPoints({ perLevel: SCHEMATIC_POINTS });
}

/** Know a schematic without spending points: how the new game hands out the level-1 ones. */
export function learnFree(ctx: GameContext, schematicId: string): void {
  if (schematicDef(schematicId) === null) throw new Error(`fernwild: no schematic "${schematicId}"`);
  technicianOf(ctx).schematics.spend(schematicId, 0);
}

// --- stats --------------------------------------------------------------------------------

function statValue(technician: Technician, id: StatId): number {
  return POINTS.value(technician.points, id);
}

/** The technician's level, 1 at the start. */
export function technicianLevel(ctx: GameContext): number {
  return ctx.scene.entity.stats.get(ctx.player.userId, "level")?.current ?? 1;
}

function unspentPoints(ctx: GameContext, technician: Technician): number {
  return POINTS.unspent(technician.points, technicianLevel(ctx) - 1);
}

/** Push levelled maxes into the vitals and the entity's health pool. */
function applyMaxes(ctx: GameContext, technician: Technician, fill: boolean): void {
  for (const id of ["health", "stamina", "oxygen", "food", "water"] as const) {
    technician.vitals.setMax(id, statValue(technician, id), fill);
  }
  ctx.scene.entity.stats.set(ctx.player.userId, "health", { max: technician.vitals.max("health"), current: technician.vitals.value("health") });
}

export function grantXp(ctx: GameContext, amount: number): void {
  const technician = technicianOf(ctx);
  const before = technicianLevel(ctx);
  track.grantXp(ctx.scene.entity.stats, ctx.player.userId, amount, (reached) => {
    ctx.game.notices.push({ text: `Level ${reached}! A stat point and ${technician.schematics.grantForLevel(reached)} schematic points to spend.`, tone: "success" });
  });
  if (technicianLevel(ctx) !== before) ctx.scene.entity.floatText({ instanceId: ctx.player.userId, text: "Level up!", kind: "pickup" });
}

// --- inventory ---------------------------------------------------------------------------

function slotsOf(state: InventoryState) {
  return state.slots.flatMap((slot) => (slot === null ? [] : [{ itemId: slot.itemId, quantity: slot.count }]));
}

function carried(ctx: GameContext) {
  return [...slotsOf(ctx.player.inventory.state(BAG)), ...slotsOf(ctx.player.inventory.state(HOTBAR))];
}

/** Worn armour weighs what it does in the bag. */
function worn(technician: Technician) {
  return technician.gear.worn().map((entry) => ({ itemId: entry.itemId, quantity: 1 }));
}

/** What the worn armour adds to each end of the comfortable band, in °C. */
function insulation(technician: Technician): { heat: number; cold: number } {
  let heat = 0;
  let cold = 0;
  for (const entry of technician.gear.worn()) {
    const wear = itemDef(entry.itemId)?.wear;
    heat += wear?.heatC ?? 0;
    cold += wear?.coldC ?? 0;
  }
  return { heat, cold };
}

/** The carrying bands: encumbered from 85% of the weight stat, slowing toward half speed at the limit. */
const ENCUMBRANCE = { soft: 0.85, floor: 0.5 } as const;

function encumbrance(ctx: GameContext, technician: Technician) {
  return resolveEncumbrance(totalLoad([...carried(ctx), ...worn(technician)], (id) => itemDef(id)?.weight ?? 0), statValue(technician, "weight"), ENCUMBRANCE);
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
  const technician = technicianOf(ctx);
  if (technician.activeSlot === null) return null;
  return ctx.player.inventory.state(HOTBAR).slots[technician.activeSlot]?.itemId ?? null;
}

function heldTool(ctx: GameContext, technician: Technician): { id: string | null; tool: ToolDef } {
  if (technician.activeSlot === null) return { id: null, tool: FIST };
  const slot = ctx.player.inventory.state(HOTBAR).slots[technician.activeSlot] ?? null;
  const tool = slot === null ? undefined : itemDef(slot.itemId)?.tool;
  return tool === undefined || slot === null ? { id: null, tool: FIST } : { id: slot.itemId, tool };
}

// --- gathering ---------------------------------------------------------------------------

function ensurePlacements(ctx: GameContext, technician: Technician): void {
  if (technician.placed) return;
  technician.harvest.setPlacements(resolveScatter(editorLayers, ctx.world.ground));
  technician.placed = true;
}

/** The nearest standing cable tree, rock or coil shrub gathered `by` that yields `resource`, within `within` metres of `from`. */
export function nearestHarvestable(ctx: GameContext, from: readonly [number, number, number], within: number, by: GatherBy, resource: string): [number, number, number] | null {
  const technician = technicianOf(ctx);
  ensurePlacements(ctx, technician);
  const yields = (item: string): boolean => {
    const kind = HARVESTABLES[item];
    return kind !== undefined && kind.by === by && kind.resources.some((grant) => grant.kind === resource);
  };
  const hit = technician.harvest.target({ x: from[0], z: from[2], yaw: 0, reach: within, cone: Math.PI, accepts: yields });
  return hit === null ? null : [hit.x, ctx.world.groundHeightAt(hit.x, hit.z), hit.z];
}

/**
 * A bite or blow from anything but the technician's hand (a ridden bot's bite) on the cable tree, rock or coil shrub in
 * front of `from`: the node gives what `tool` draws from it and loses its budget. What it gives is the
 * caller's to keep; null when nothing stands in reach.
 */
export function strikeHarvestable(ctx: GameContext, from: readonly [number, number, number], yaw: number, reach: number, tool: ToolProfile, multiplier: number): readonly ResourceGrant[] | null {
  const technician = technicianOf(ctx);
  ensurePlacements(ctx, technician);
  return technician.harvest.strike({ x: from[0], z: from[2], yaw, reach, tool, multiplier, accepts: (item) => HARVESTABLES[item] !== undefined })?.granted ?? null;
}

function grantGather(ctx: GameContext, technician: Technician, granted: readonly { kind: string; amount: number }[]): void {
  let got = false;
  for (const grant of granted) {
    const whole = Math.floor(grant.amount + ctx.rng());
    if (give(ctx, grant.kind, whole) > 0) got = true;
  }
  if (got) {
    technician.tally.gathered += 1;
    grantXp(ctx, TECHNICIAN.gatherXp);
  }
}

/** What E would pick from where the technician stands and faces: the nearest coil shrub or stones in front, never one behind a cable tree you face. */
function pickSpec(position: readonly [number, number, number], yaw: number) {
  return { x: position[0], z: position[2], yaw, reach: PICK_UP.reach, cone: PICK_CONE, accepts: gatheredBy("pick") };
}

/** Half-angle of what E reaches: what is in front, near what the crosshair is on. */
const PICK_CONE = 0.7;

function aimAt(ctx: GameContext, technician: Technician, position: readonly [number, number, number], yaw: number): Technician["aim"] {
  const label = (hit: { item: string } | null) => (hit === null ? null : (HARVESTABLES[hit.item]?.label ?? null));
  const strike = technician.harvest.target({ x: position[0], z: position[2], yaw, reach: heldTool(ctx, technician).tool.reach, accepts: gatheredBy("strike") });
  let pick = technician.harvest.target(pickSpec(position, yaw));
  // A trunk or boulder nearer than the stones and nearer the middle of the view is what the technician faces, where
  // the crosshair lands: E names only what it would take. A coil shrub off to the side of a trunk stays picked.
  const away = (hit: { x: number; z: number }) => Math.hypot(hit.x - position[0], hit.z - position[2]);
  const offAim = (hit: { x: number; z: number }) => {
    const turn = Math.atan2(hit.x - position[0], hit.z - position[2]) - yaw;
    return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
  };
  if (pick !== null && strike !== null && away(strike) < away(pick) && offAim(strike) <= offAim(pick)) pick = null;
  return { strike: label(strike), pick: label(pick), pickAt: pick === null ? null : { x: pick.x, z: pick.z }, water: inWater(ctx, position) };
}

/** Left click with a ranged weapon: spend the first carried ammo it takes and hit what lies along the aim. */
function fire(ctx: GameContext, technician: Technician, tool: ToolDef, yaw: number): void {
  const ranged = tool.ranged;
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (ranged === undefined || me === null) return;
  const ammo = Object.keys(ranged.ammo).find((id) => ctx.player.inventory.count(BAG, id) + ctx.player.inventory.count(HOTBAR, id) > 0);
  const shot = ammo === undefined ? undefined : ranged.ammo[ammo];
  if (ammo === undefined || shot === undefined) {
    technician.swingReady = ctx.time.now() + 0.5;
    ctx.game.notices.push({ text: `No ammo: needs ${Object.keys(ranged.ammo).map((id) => itemDef(id)?.label ?? id).join(" or ")}`, tone: "deny" });
    return;
  }
  if (!technician.vitals.spend("stamina", tool.stamina)) {
    ctx.game.notices.push({ text: "Too tired to draw", tone: "deny" });
    return;
  }
  technician.swingReady = ctx.time.now() + tool.cooldown;
  if (ctx.player.inventory.take(BAG, ammo, 1).status !== "ok") ctx.player.inventory.take(HOTBAR, ammo, 1);
  if (yaw !== me.rotationY) ctx.scene.entity.setPose(me.id, { position: me.position, rotationY: yaw });
  ctx.game.playEntityAnimation(ctx.player.userId, "swing");
  // A shot carries: every bot that hunts the loudest hears it.
  makeNoise(ctx, ctx.player.userId, 1, 5);
  const hit = shootCreature(ctx, ctx.player.userId, yaw, ranged.range, shot);
  if (hit?.killed === true) grantXp(ctx, hit.xp);
  wearHeld(ctx, technician);
}

/** One point of wear on the tool in hand; at zero it breaks and is gone from the hotbar. */
function wearHeld(ctx: GameContext, technician: Technician): void {
  const { id } = heldTool(ctx, technician);
  const spec = id === null ? null : toolDurability(id);
  if (id === null || spec === null) return;
  const worn = applyWear(technician.wear[id] ?? createDurability(spec), spec.wearPerUse ?? 1);
  if (!isBroken(worn)) {
    technician.wear[id] = worn;
    return;
  }
  delete technician.wear[id];
  ctx.player.inventory.take(HOTBAR, id, 1);
  if (ctx.player.inventory.count(HOTBAR, id) === 0) technician.activeSlot = null;
  ctx.game.notices.push({ text: `Your ${itemLabel(id)} broke`, tone: "deny" });
}

/** What repairing a worn tool would restore and cost; null when it is like new or never wears. */
function repairOf(technician: Technician, itemId: string) {
  const spec = toolDurability(itemId);
  const state = technician.wear[itemId];
  if (spec === null || state === undefined || state.current >= state.max) return null;
  return repairQuote(spec, state);
}

/** Repair a worn tool with materials from the bag and hotbar, back to like new. */
export function repairTool(ctx: GameContext, itemId: string): boolean {
  const technician = technicianOf(ctx);
  const quote = repairOf(technician, itemId);
  if (quote === null) return false;
  const short = quote.materials.find((cost) => ctx.player.inventory.count(BAG, cost.item) + ctx.player.inventory.count(HOTBAR, cost.item) < cost.count);
  if (short !== undefined) {
    ctx.game.notices.push({ text: `Repairing needs ${short.count} ${itemLabel(short.item)}`, tone: "deny" });
    return false;
  }
  for (const cost of quote.materials) if (cost.count > 0) takeAnywhere(ctx, cost.item, cost.count);
  delete technician.wear[itemId];
  ctx.game.notices.push({ text: `${itemLabel(itemId)} repaired`, tone: "success" });
  ctx.touch();
  return true;
}

/** Left click: swing whatever is in hand at what is in front. */
export function swing(ctx: GameContext, yaw?: number): void {
  const technician = technicianOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || technician.dead || technician.vitals.has("unconscious") || openScreen(ctx) !== null) return;
  const now = ctx.time.now();
  if (now < technician.swingReady) return;
  const held = heldItem(ctx);  if (held !== null && itemDef(held)?.kind === "structure") {
    technician.swingReady = now + 0.25;
    placeHeld(ctx, held, yaw);
    if (ctx.player.inventory.count(HOTBAR, held) === 0) technician.activeSlot = null;
    return;
  }
  const { tool } = heldTool(ctx, technician);
  if (tool.ranged !== undefined) {
    fire(ctx, technician, tool, yaw ?? me.rotationY);
    return;
  }
  if (!technician.vitals.spend("stamina", tool.stamina)) {
    ctx.game.notices.push({ text: "Too tired to swing", tone: "deny" });
    return;
  }
  technician.swingReady = now + tool.cooldown;
  ctx.game.playEntityAnimation(ctx.player.userId, heldTool(ctx, technician).id === null ? "attack" : "swing");
  // In third person the technician turns to where the camera aims before striking.
  if (yaw !== undefined && yaw !== me.rotationY) ctx.scene.entity.setPose(me.id, { position: me.position, rotationY: yaw });
  const melee = statValue(technician, "melee") / 100;
  makeNoise(ctx, ctx.player.userId, 0.5, 3);
  const struck = strikeCreature(ctx, ctx.player.userId, yaw ?? me.rotationY, tool, melee);
  if (struck !== null) {
    grantGather(ctx, technician, struck.granted);
    if (struck.killed) grantXp(ctx, struck.xp);
    wearHeld(ctx, technician);
    return;
  }
  if (strikeStructure(ctx, yaw ?? me.rotationY, tool.reach + 0.5, tool.damage * melee, tool.damageClass ?? "primitive")) {
    wearHeld(ctx, technician);
    return;
  }
  ensurePlacements(ctx, technician);
  const hit = technician.harvest.strike({
    x: me.position[0],
    z: me.position[2],
    yaw: yaw ?? me.rotationY,
    reach: tool.reach,
    tool: tool.gather,
    multiplier: melee,
    accepts: gatheredBy("strike"),
  });
  if (hit === null) return;
  grantGather(ctx, technician, hit.granted);
  wearHeld(ctx, technician);
  // Chopping wakes the Rootkits standing among the cable trees.
  if (hit.granted.some((grant) => grant.kind === "timber" || grant.kind === "foil")) disturbForest(ctx, me.position);
}

/**
 * The E prompts, one source for the key and the HUD: harvest what is in reach by hand, or top up coolant when
 * standing in water. The engine routes E to whichever prompt is active.
 */
export function technicianPrompts(ctx: GameContext): PositionedPrompt[] {
  const technician = technicianOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || technician.dead) return [];
  const prompts: PositionedPrompt[] = [];
  if (technician.aim.pick !== null && technician.aim.pickAt !== null) {
    prompts.push({ id: "harvest", position: technician.aim.pickAt, priority: 1, prompt: proximityPrompt({ radius: PICK_UP.reach + 2, display: keybind("interact", `Harvest ${technician.aim.pick}`), invoke: command("harvest") }) });
  }
  if (technician.aim.water) {
    prompts.push({ id: "drink", position: { x: me.position[0], z: me.position[2] }, prompt: proximityPrompt({ radius: 1, display: keybind("interact", "Top up coolant"), invoke: command("harvest") }) });
  }
  return prompts;
}

/** E: pick a coil shrub or stones within reach, or top up coolant when standing in water. */
export function use(ctx: GameContext): void {
  const technician = technicianOf(ctx);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null || technician.dead || technician.vitals.has("unconscious")) return;
  ensurePlacements(ctx, technician);
  // E takes what the prompt names, so it is read from the same aim the HUD shows.
  technician.aim = aimAt(ctx, technician, me.position, me.rotationY);
  const hit = technician.aim.pick === null ? null : technician.harvest.strike({ ...pickSpec(me.position, me.rotationY), tool: PICK_UP.gather });
  if (hit !== null) {
    ctx.game.playEntityAnimation(ctx.player.userId, "gather");
    grantGather(ctx, technician, hit.granted);
    return;
  }
  if (inWater(ctx, me.position)) {
    technician.vitals.change("water", TECHNICIAN.drink);
    technician.tally.drinks += 1;
  }
}


// --- consumables -------------------------------------------------------------------------

export function consume(ctx: GameContext, inventoryId: string, slot: number): boolean {
  const technician = technicianOf(ctx);
  const stack = ctx.player.inventory.state(inventoryId).slots[slot] ?? null;
  const effect = stack === null ? undefined : itemDef(stack.itemId)?.consume;
  if (stack === null || effect === undefined) return false;
  if (stack.itemId === "coolant_flask") {
    technician.vitals.change("water", effect.water ?? 0);
    return true;
  }
  ctx.player.inventory.take(inventoryId, stack.itemId, 1);
  for (const [vital, amount] of Object.entries(effect)) {
    if (vital === "health") ctx.scene.entity.stats.delta(ctx.player.userId, "health", amount);
    else technician.vitals.change(vital, amount);
  }
  feedConsumed(ctx, stack.itemId, 1);
  return true;
}

/** Number key: equip the tool there (again to put it away), or slot the cell that is there. */
export function selectSlot(ctx: GameContext, slot: number): void {
  const technician = technicianOf(ctx);
  const stack = ctx.player.inventory.state(HOTBAR).slots[slot] ?? null;
  const def = stack === null ? null : itemDef(stack.itemId);
  if (def?.consume !== undefined && def.tool === undefined) {
    consume(ctx, HOTBAR, slot);
    return;
  }
  const holdable = def?.tool !== undefined || def?.kind === "structure";
  technician.activeSlot = technician.activeSlot === slot || !holdable ? null : slot;
}

/** Double-click in the inventory: armour is worn, tools and consumables go to the hotbar, hotbar items come back. */
export function shuttle(ctx: GameContext, from: string, slot: number): void {
  if (wearArmour(ctx, from, slot)) return;
  const to = from === BAG ? HOTBAR : BAG;
  const moved = ctx.player.inventory.move(from, slot, to);
  if (moved.status !== "ok") ctx.game.notices.push({ text: to === HOTBAR ? "Hotbar is full" : "Inventory is full", tone: "deny" });
  const technician = technicianOf(ctx);
  if (from === HOTBAR && technician.activeSlot === slot) technician.activeSlot = null;
}

// --- armour ------------------------------------------------------------------------------

/** Wear the armour in this slot; whatever its chassis slot held goes back where it came from. */
export function wearArmour(ctx: GameContext, inventoryId: string, slot: number): boolean {
  const stack = ctx.player.inventory.state(inventoryId).slots[slot] ?? null;
  if (stack === null || itemDef(stack.itemId)?.wear === undefined) return false;
  const gear = technicianOf(ctx).gear;
  const result = gear.equipBest(stack.itemId);
  if (result.status !== "ok") return false;
  ctx.player.inventory.take(inventoryId, stack.itemId, 1);
  if (result.replaced !== null) ctx.player.inventory.put(inventoryId, result.replaced, 1, { slot });
  dress(ctx);
  return true;
}

/** Take off what a chassis slot holds, into the bag; refused when the bag is full. */
export function takeOff(ctx: GameContext, slotId: string): void {
  const gear = technicianOf(ctx).gear;
  const entry = gear.worn().find((worn) => worn.slotId === slotId);
  if (entry === undefined) return;
  if (ctx.player.inventory.put(BAG, entry.itemId, 1).status !== "ok") {
    ctx.game.notices.push({ text: "Inventory is full", tone: "deny" });
    return;
  }
  gear.unequip(slotId);
  dress(ctx);
}

/** The technician's chassis wears what its gear slots hold. */
function dress(ctx: GameContext): void {
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me === null) return;
  const wearing = technicianOf(ctx).gear.worn().map((entry) => entry.itemId);
  if ((me.worn ?? []).join() !== wearing.join()) ctx.scene.entity.update(me.id, { worn: wearing });
}

// --- schematics and crafting ----------------------------------------------------------------

export function knowsSchematic(ctx: GameContext, schematicId: string): boolean {
  return technicianOf(ctx).schematics.isUnlocked(schematicId);
}

export function learn(ctx: GameContext, schematicId: string): void {
  const technician = technicianOf(ctx);
  const schematic = schematicDef(schematicId);
  if (schematic === null) return;
  if (schematic.level > technicianLevel(ctx)) {
    ctx.game.notices.push({ text: `Needs level ${schematic.level}`, tone: "deny" });
    return;
  }
  const spent = technician.schematics.spend(schematic.id, schematic.points);
  if (!spent.ok) ctx.game.notices.push({ text: spent.reason === "insufficient-points" ? "Not enough schematic points" : "Already learned", tone: "deny" });
  else ctx.game.notices.push({ text: `Learned ${itemLabel(schematic.recipe.outputs[0]!.itemId)}`, tone: "success" });
}

function queueConfig(technician: Technician): WorkQueueConfig<CraftSpec, undefined, CraftSpec> {
  return {
    duration: (spec) => craftSeconds(recipeDef(spec.recipeId)!) / (statValue(technician, "crafting") / 100),
    capacity: 50,
    output: (job) => job.spec,
  };
}

/** What a recipe checks against: learned schematics, and the stations placed near the technician. */
function craftContext(ctx: GameContext, technician: Technician) {
  const me = ctx.scene.entity.get(ctx.player.userId);
  const origin: readonly [number, number] = me === null ? [0, 0] : [me.position[0], me.position[2]];
  return { unlocked: (id: string) => technician.schematics.isUnlocked(id), stations: stations(ctx), origin };
}

/** Why a recipe cannot start now, or null when it can. */
export function craftBlock(ctx: GameContext, recipe: RecipeDef): string | null {
  const technician = technicianOf(ctx);
  const check = canCraft(ctx.player.inventory.state(BAG), { slots: BAG_SLOTS }, itemTraits, recipe, craftContext(ctx, technician));
  if (check.ok) return null;
  if (check.reason === "locked") return "Not learned";
  if (check.reason === "no-station") return `Needs a ${itemLabel(check.station)}`;
  if (check.reason === "missing-inputs") return `Missing ${check.missing.map((entry) => `${entry.count} ${itemLabel(entry.itemId)}`).join(", ")}`;
  return "No room";
}

export function startCraft(ctx: GameContext, recipeId: string, count = 1): void {
  const technician = technicianOf(ctx);
  const recipe = recipeDef(recipeId);
  if (recipe === null) return;
  for (let made = 0; made < count; made += 1) {
    const blocked = craftBlock(ctx, recipe);
    if (blocked !== null) {
      if (made === 0) ctx.game.notices.push({ text: blocked, tone: "deny" });
      return;
    }
    const queued = enqueue(technician.queue, queueConfig(technician), { recipeId });
    if (!queued.ok) return;
    for (const input of recipe.inputs) ctx.player.inventory.take(BAG, input.itemId, input.count);
    technician.queue = queued.state;
  }
}

export function cancelCraft(ctx: GameContext, jobId: string): void {
  const technician = technicianOf(ctx);
  const cancelled = cancelJob(technician.queue, queueConfig(technician), jobId);
  if (!cancelled.ok) return;
  technician.queue = cancelled.state;
  for (const input of recipeDef(cancelled.job.spec.recipeId)?.inputs ?? []) give(ctx, input.itemId, input.count);
}

function finishCraft(ctx: GameContext, spec: CraftSpec): void {
  const recipe = recipeDef(spec.recipeId);
  if (recipe === null) return;
  for (const output of recipe.outputs) {
    const def = itemDef(output.itemId);
    // A freshly made tool goes onto the hotbar when there is room.
    const toHotbar = def?.tool !== undefined && ctx.player.inventory.put(HOTBAR, output.itemId, output.count).status === "ok";
    if (toHotbar) feedAdded(ctx, output.itemId, output.count);
    else give(ctx, output.itemId, output.count);
    ctx.game.notices.push({ text: `Crafted ${itemLabel(output.itemId)}`, tone: "success" });
  }
  technicianOf(ctx).tally.crafted += 1;
  grantXp(ctx, Math.max(1, craftSeconds(recipe) * 0.4));
}

// --- levelling -----------------------------------------------------------------------------

export function levelStat(ctx: GameContext, stat: StatId): void {
  const technician = technicianOf(ctx);
  if (!POINTS.spend(technician.points, stat, technicianLevel(ctx) - 1)) return;
  applyMaxes(ctx, technician, false);
  const def = LEVEL_STATS.find((entry) => entry.id === stat)!;
  if (["health", "stamina", "oxygen", "food", "water"].includes(stat)) technician.vitals.change(stat, def.per);
}

// --- the tick ------------------------------------------------------------------------------

export function tickTechnician(ctx: GameContext, dt: number): void {
  const technician = technicianOf(ctx);
  const id = ctx.player.userId;
  const me = ctx.scene.entity.get(id);
  if (me === null) return;
  // Building, slotting cells, crafting, ammo and wear all take from the hotbar; whichever emptied the slot in
  // hand, the hands are empty. A number key only reaches a filled slot, so an empty one held would
  // never be put away.
  if (technician.activeSlot !== null && (ctx.player.inventory.state(HOTBAR).slots[technician.activeSlot] ?? null) === null) technician.activeSlot = null;
  const health = ctx.scene.entity.stats.get(id, "health");
  if (health !== null) technician.vitals.change("health", health.current - technician.vitals.value("health"));
  // A blow that empties health wrecks the unit before this step's healing can paper over it.
  if (technician.vitals.value("health") <= 0 && !technician.dead) {
    die(ctx, technician);
    return;
  }

  const load = encumbrance(ctx, technician);
  const moving = Math.hypot(me.velocity[0], me.velocity[2]) > 0.5;
  const running = moving && ctx.input.isDown("sprint") && mountCanSprint(ctx) === null && canRun(ctx);
  // A hostile cave's air: its heat or cold on top of the weather, its gas on the vitals below.
  const air = caveExposure(ctx, id);
  const outside = climateAt(ctx, me.position);
  technician.climate = { ...outside, temperature: outside.temperature + air.temperatureC };
  technician.hazards = air.hazards;
  technician.comfort = bodyComfort(technician.climate.temperature, COMFORT, { fortitude: technician.points.fortitude * 2, ...insulation(technician) });
  const underwater = (playerMovementTelemetry(ctx, id)?.diveDepth ?? 0) >= TECHNICIAN.headUnder;
  technician.underwater = underwater;
  const extra = [
    ...(running ? [{ vital: "stamina", rate: -TECHNICIAN.runStamina }, { vital: "water", rate: -0.03 }] : []),
    ...(underwater ? [{ vital: "oxygen", rate: -TECHNICIAN.oxygen / TECHNICIAN.breathSeconds }] : []),
    ...(technician.comfort.damagePerSecond > 0 ? [{ vital: "health", rate: -technician.comfort.damagePerSecond }] : []),
    ...air.rates,
  ];
  // Running flat or running hot stops self-repair, so the 1 HP per 5 s actually lands.
  const wasting = technician.vitals.has("starving") || technician.vitals.has("dehydrated");
  const regen = { health: wasting ? 0 : 1, stamina: moving ? 0.5 : 1, oxygen: underwater ? 0 : 1 };
  const changes = technician.vitals.tick(dt, { drain: technician.comfort.drain, regen, extra });
  for (const change of changes) {
    if (change.id === "unconscious" && change.raised) ctx.game.notices.push({ text: "You shut down", tone: "deny" });
    if (change.id === "starving" && change.raised) ctx.game.notices.push({ text: "You are running flat", tone: "deny" });
    if (change.id === "dehydrated" && change.raised) ctx.game.notices.push({ text: "Your coolant is dry: running hot", tone: "deny" });
    if (change.id === "drowning" && change.raised) ctx.game.notices.push({ text: "Your seal is flooding: surface!", tone: "deny" });
  }
  ctx.scene.entity.stats.set(id, "health", { current: technician.vitals.value("health") });

  const injured = technician.vitals.value("health") <= TECHNICIAN.injuredAt;
  const knocked = technician.vitals.has("unconscious");
  if (technician.web !== null && technician.web.until <= ctx.time.now()) technician.web = null;
  const speed = TECHNICIAN.walkSpeed * (statValue(technician, "speed") / 100) * load.moveMultiplier * (injured ? TECHNICIAN.injuredSpeed : 1) * (knocked ? 0 : 1) * (technician.web?.slow ?? 1);
  if (Math.abs((me.movement?.walkSpeed ?? 0) - speed) > 0.01) ctx.scene.entity.update(id, { movement: { ...me.movement, walkSpeed: speed } });

  // Work at a station stops while the station cannot work (a campfire burnt out, or walked away from).
  const working = technician.queue.jobs.find((job) => job.status === "active");
  const needs = working === undefined ? null : recipeDef(working.spec.recipeId);
  const crafted = tickQueue(technician.queue, queueConfig(technician), needs === null || stationSatisfied(needs, craftContext(ctx, technician)) ? dt : 0);
  technician.queue = crafted.state;
  for (const event of crafted.events) if (event.type === "completed") finishCraft(ctx, event.output);
  spoil(ctx, technician, dt);

  ensurePlacements(ctx, technician);
  technician.harvest.tick(dt);
  technician.aim = aimAt(ctx, technician, me.position, me.rotationY);
  const holding = heldTool(ctx, technician).id;
  if ((me.held ?? null) !== holding) ctx.scene.entity.update(id, { held: holding });
  dress(ctx);

  if (technician.vitals.value("health") <= 0 && !technician.dead) die(ctx, technician);
  ctx.touch();
}

/** Carried gel goes off: each soured unit leaves its stack and soured gel (or nothing) takes its place. */
function spoil(ctx: GameContext, technician: Technician, dt: number): void {
  const stacks = [BAG, HOTBAR].flatMap((inventoryId) =>
    ctx.player.inventory.state(inventoryId).slots.flatMap((slot, index) => (slot === null ? [] : [{ key: `${inventoryId}:${index}`, itemId: slot.itemId, count: slot.count }])),
  );
  for (const unit of technician.spoilage.tick(dt, stacks)) {
    const inventoryId = unit.key.slice(0, unit.key.lastIndexOf(":"));
    ctx.player.inventory.take(inventoryId, unit.itemId, unit.count);
    if (unit.into !== null) give(ctx, unit.into, unit.count);
  }
}

/**
 * A wrecked unit: everything carried stays with the wreck where the technician fell, and it is rebuilt on the beach
 * (or the last recharge cradle it placed, which it uses up) with empty hands and full vitals, keeping its level and
 * schematics. The wreck lasts an hour.
 */
function die(ctx: GameContext, technician: Technician): void {
  technician.dead = true;
  const me = ctx.scene.entity.get(ctx.player.userId);
  const left = me === null ? 0 : leaveBody(ctx, me.position, technician.gear.worn().map((entry) => entry.itemId));
  technician.gear.reset();
  const bed = takeBed(ctx);
  const wake = bed === null ? "You are rebuilt on the beach." : "You are rebuilt on your recharge cradle.";
  ctx.game.notices.push({ text: left > 0 ? `Your unit was wrecked. Your things lie with the wreck where it fell. ${wake}` : `Your unit was wrecked. ${wake}`, tone: "deny" });
  respawn(ctx, technician, bed);
}

function respawn(ctx: GameContext, technician: Technician, bed: readonly [number, number, number] | null): void {
  technician.vitals.reset();
  technician.web = null;
  applyMaxes(ctx, technician, true);
  ctx.scene.entity.resetToSpawn(ctx.player.userId);
  if (bed !== null) ctx.scene.entity.setPose(ctx.player.userId, { position: [bed[0], bed[1] + 0.5, bed[2]] });
  technician.dead = false;
}

/** Webbed: the technician moves at `slow` of its speed for `seconds`. */
export function webTechnician(ctx: GameContext, slow: number, seconds: number): void {
  technicianOf(ctx).web = { slow, until: ctx.time.now() + seconds };
}

/** A Ticklet riding along patches the technician up. */
export function patchTechnician(ctx: GameContext, health: number): void {
  const technician = technicianOf(ctx);
  if (!technician.dead) technician.vitals.change("health", health);
}

/** A Ticklet swarm latched on: stamina drained. */
export function drainTechnicianStamina(ctx: GameContext, amount: number): void {
  technicianOf(ctx).vitals.change("stamina", -amount);
}

/** Discharge from venom or acid: enough of it and the technician shuts down. */
export function drugTechnician(ctx: GameContext, torpor: number): void {
  technicianOf(ctx).vitals.change("torpor", torpor);
}

/** Shift sprints while there is stamina for it: the mount's when riding, else the technician's. */
export function canRun(ctx: GameContext): boolean {
  const mount = mountCanSprint(ctx);
  if (mount !== null) return mount;
  const technician = technicianOf(ctx);
  return technician.vitals.value("stamina") > 1 && encumbrance(ctx, technician).canSprint && !technician.vitals.has("unconscious");
}

/** First spawn: the technician's pools from its level. */
export function setUpTechnician(ctx: GameContext): void {
  const technician = technicianOf(ctx);
  ctx.scene.entity.stats.set(ctx.player.userId, "level", { current: 1, max: MAX_LEVEL });
  ctx.scene.entity.stats.set(ctx.player.userId, "xp", { current: 0, max: track.xpForLevel(2) });
  applyMaxes(ctx, technician, true);
  // Place the island's 33k cable trees and rocks while the title loads, not on the Play click: the
  // renderer's foliage reads the same shared resolve, so Play no longer spends ~0.4 s on it.
  ensurePlacements(ctx, technician);
}

// --- save ----------------------------------------------------------------------------------

interface TechnicianSave {
  vitals: VitalsState;
  points: Record<StatId, number>;
  schematics: UnlockPointsState;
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

export function technicianSave(ctx: GameContext) {
  return {
    key: "fernwild.technician",
    snapshot: (): TechnicianSave => {
      const technician = technicianOf(ctx);
      return { vitals: technician.vitals.state(), points: { ...technician.points }, schematics: technician.schematics.snapshot(), queue: technician.queue, harvest: technician.harvest.snapshot(), tally: { ...technician.tally }, spoilage: technician.spoilage.snapshot(), gear: technician.gear.state(), wear: { ...technician.wear } };
    },
    hydrate: (data: TechnicianSave) => {
      const technician = technicianOf(ctx);
      technician.points = POINTS.normalize(data.points);
      technician.vitals.restore(data.vitals);
      technician.schematics.hydrate(data.schematics);
      technician.queue = data.queue;
      ensurePlacements(ctx, technician);
      technician.harvest.restore(data.harvest);
      technician.tally = { ...data.tally };
      technician.spoilage.restore(data.spoilage ?? {});
      if (!technician.gear.restore(data.gear ?? { slots: [] })) technician.gear.reset();
      technician.wear = { ...(data.wear ?? {}) };
      applyMaxes(ctx, technician, false);
    },
  };
}

export function resetTechnician(ctx: GameContext): void {
  const technician = technicianOf(ctx);
  technician.points = POINTS.empty();
  technician.vitals.reset();
  technician.schematics = freshSchematics();
  technician.queue = createWorkQueue<CraftSpec>();
  technician.harvest.reset();
  technician.activeSlot = null;
  technician.tally = { ...NO_TALLY };
  technician.spoilage = createSpoilage(SPOILS);
  technician.gear.reset();
  technician.wear = {};
}

// --- what the HUD reads ----------------------------------------------------------------------

export function technicianView(ctx: GameContext) {
  const technician = technicianOf(ctx);
  const xp = ctx.scene.entity.stats.get(ctx.player.userId, "xp");
  const lvl = technicianLevel(ctx);
  const load = encumbrance(ctx, technician);
  const pool = ctx.scene.entity.stats.get(ctx.player.userId, "health");
  const vital = (id: string) => ({ value: Math.round(technician.vitals.value(id) * 10) / 10, max: technician.vitals.max(id) });
  const now = ctx.time.now();
  return {
    level: lvl,
    xp: Math.floor(xp?.current ?? 0),
    xpNext: track.xpForLevel(Math.min(MAX_LEVEL, lvl + 1)),
    xpFrom: track.xpForLevel(lvl),
    statPoints: unspentPoints(ctx, technician),
    schematicPoints: technician.schematics.available(),
    // Damage lands on the entity's health pool first and reaches the vitals on the next tick: read the pool.
    health: pool === null ? vital("health") : { value: Math.round(pool.current * 10) / 10, max: pool.max },
    stamina: vital("stamina"),
    oxygen: vital("oxygen"),
    underwater: technician.underwater,
    food: vital("food"),
    water: vital("water"),
    torpor: vital("torpor"),
    weight: { value: Math.round(load.mass * 10) / 10, max: statValue(technician, "weight") },
    encumbered: load.tier !== "unencumbered",
    stats: LEVEL_STATS.map((stat) => ({ ...stat, points: technician.points[stat.id], value: statValue(technician, stat.id) })),
    flags: technician.vitals.flags(),
    temperature: Math.round(technician.comfort.ambientC),
    hazards: technician.hazards,
    comfort: technician.comfort.band,
    weather: technician.climate?.weather ?? "clear",
    // Carried tools that have worn: how much is left, and what repairing them costs and whether it can be paid.
    worn: Object.entries(technician.wear)
      .filter(([itemId]) => ctx.player.inventory.count(BAG, itemId) + ctx.player.inventory.count(HOTBAR, itemId) > 0)
      .map(([itemId, state]) => {
        const cost = repairOf(technician, itemId)?.materials ?? [];
        return { itemId, label: itemLabel(itemId), left: state.current, max: state.max, cost, canRepair: cost.every((entry) => ctx.player.inventory.count(BAG, entry.item) + ctx.player.inventory.count(HOTBAR, entry.item) >= entry.count) };
      }),
    held: ((id) => (id === null ? null : { itemId: id, left: technician.wear[id]?.current ?? toolDurability(id)?.max ?? null, max: toolDurability(id)?.max ?? null }))(heldTool(ctx, technician).id),
    gear: GEAR_SLOTS.map((slot) => ({ id: slot.id, label: slot.label, item: technician.gear.worn().find((entry) => entry.slotId === slot.id)?.itemId ?? null })),
    insulation: insulation(technician),
    sheltered: technician.climate?.covered ?? false,
    indoors: technician.climate?.enclosed ?? false,
    webbed: technician.web !== null && technician.web.until > now,
    tally: technician.tally,
    spentPoints: Object.values(technician.points).reduce((sum, points) => sum + points, 0),
    activeSlot: technician.activeSlot,
    aim: technician.aim,
    queue: technician.queue.jobs.map((job) => ({ id: job.id, recipeId: job.spec.recipeId, output: recipeDef(job.spec.recipeId)?.outputs[0]?.itemId ?? job.spec.recipeId, progress: jobProgress(job) })),
    schematics: SCHEMATICS.map((entry) => ({ id: entry.id, level: entry.level, points: entry.points, learned: technician.schematics.isUnlocked(entry.id) })),
  };
}

export type TechnicianView = ReturnType<typeof technicianView>;

/** Recipes the crafting tab lists: learned schematics plus station recipes. */
export function craftable(ctx: GameContext) {
  return CRAFTING_RECIPES.filter((recipe) => recipe.requires === undefined || technicianOf(ctx).schematics.isUnlocked(recipe.id)).map((recipe) => ({
    id: recipe.id,
    output: recipe.outputs[0]!.itemId,
    inputs: recipe.inputs.map((input) => ({ ...input, have: ctx.player.inventory.count(BAG, input.itemId) })),
    blocked: craftBlock(ctx, recipe),
  }));
}
