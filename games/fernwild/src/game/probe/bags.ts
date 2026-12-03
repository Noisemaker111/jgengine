import type { GameContext } from "@jgengine/core/runtime/gameContext";
import {
  BAG,
  HOTBAR,
} from "../bags";
import {
  cavesOf,
} from "../caves";
import {
  creaturesView,
} from "../creatures";
import {
  HIVE_TIERS,
} from "../data/bosses";
import {
  EGG_SIZES,
  FIRMWARE_TIERS,
  eggItem,
  firmwareItem,
} from "../data/firmware";
import {
  STRUCTURES,
} from "../data/structures";

const PIECES: ReadonlySet<string> = new Set(STRUCTURES.map((entry) => entry.id));

/** What proofs and flows read about bags: its part of the capture probe. */
export function bagsProbe(ctx: GameContext) {
  const creatures = creaturesView(ctx);
  const tamesOn = creatures.viewing?.taming?.foods ?? null;
  const keyOf = (item: string): number => ctx.player.inventory.state(HOTBAR).slots.findIndex((slot) => slot?.itemId === item) + 1;
  return {
    foil: ctx.player.inventory.count(BAG, "foil"),
    timber: ctx.player.inventory.count(BAG, "timber"),
    stone: ctx.player.inventory.count(BAG, "stone"),
    filament: ctx.player.inventory.count(BAG, "filament"),
    flint: ctx.player.inventory.count(BAG, "flint"),
    pods: ["glowpod", "rustpod", "cobaltpod", "amberpod"].reduce((sum, item) => sum + ctx.player.inventory.count(BAG, item), 0),
    biogel: ctx.player.inventory.count(BAG, "biogel"),
    salvage: ctx.player.inventory.count(BAG, "salvage"),
    drainpods: ctx.player.inventory.count(BAG, "drainpod"),
    souredGel: ctx.player.inventory.count(BAG, "soured_gel"),
    drainSpikes: ctx.player.inventory.count(BAG, "drain_spike"),
    clubs: ctx.player.inventory.count(BAG, "grounding_club") + ctx.player.inventory.count(HOTBAR, "grounding_club"),
    // The bag slot holding a saddle, to double-click into an uploaded bot's inventory; -1 with none.
    saddleSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot !== null && slot.itemId.endsWith("_rig")),
    gelRation: ctx.player.inventory.count(BAG, "gel_ration"),
    hatchets: ctx.player.inventory.count(HOTBAR, "stone_hatchet") + ctx.player.inventory.count(BAG, "stone_hatchet"),
    // The bag slot of the first building piece, to double-click onto the hotbar (-1 with none), and the
    // hotbar key (1-based) holding one (0 with none). Campfires standing.
    pieceSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot !== null && PIECES.has(slot.itemId)),
    pieceKey: ctx.player.inventory.state(HOTBAR).slots.findIndex((slot) => slot !== null && PIECES.has(slot.itemId)) + 1,
    glowpods: ctx.player.inventory.count(BAG, "glowpod") + ctx.player.inventory.count(HOTBAR, "glowpod"),
    // The hotbar key (1-based) holding each tool; 0 when it is not on the hotbar.
    pickKey: keyOf("stone_pick"),
    hatchetKey: keyOf("stone_hatchet"),
    spearKey: keyOf("spear"),
    // The bag's raw biogel slot, and the raw biogel in the open container (-1 with none open).
    meatSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === "biogel"),
    picks: ctx.player.inventory.count(HOTBAR, "stone_pick") + ctx.player.inventory.count(BAG, "stone_pick"),
    // The bag slot of the first stack the bot whose inventory is open uploads on (what you double-click to load into it); -1 with none.
    foodSlot: tamesOn === null ? -1 : ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot !== null && tamesOn.includes(slot.itemId)),
    // Wild cores and firmware carried, any size or tier.
    eggsCarried: EGG_SIZES.reduce((sum, size) => sum + ctx.player.inventory.count(BAG, eggItem(size)), 0),
    firmware: FIRMWARE_TIERS.reduce((sum, tier) => sum + ctx.player.inventory.count(BAG, firmwareItem(tier)), 0),
    // Metal ingots carried, and the hotbar key (1-based) a metal pick sits on, 0 with none there.
    ingots: ctx.player.inventory.count(BAG, "metal_ingot"),
    metalPickKey: keyOf("metal_pick"),
    // The bag slot holding firmware (any tier), raw prime biogel and raw biogel, to double-click into a discharged bot; -1 with none.
    firmwareSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot !== null && slot.itemId.startsWith("firmware_")),
    primeSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === "prime_biogel"),
    rawMeatSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === "biogel"),
    stoneSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === "stone"),
    timberSlot: ctx.player.inventory.state(BAG).slots.findIndex((slot) => slot?.itemId === "timber"),
    // Artifacts carried in the bag and on the hotbar, and pedestals still holding one.
    artifacts: cavesOf(ctx).reduce((sum, cave) => sum + ctx.player.inventory.count(BAG, cave.artifact) + ctx.player.inventory.count(HOTBAR, cave.artifact), 0),
    // Stacks the technician carries in the bag and on the hotbar.
    carrying: [BAG, HOTBAR].reduce((sum, id) => sum + ctx.player.inventory.state(id).slots.filter((slot) => slot !== null).length, 0),
    alloy: ctx.player.inventory.count(BAG, "alloy"),
    // Hivemind trophies carried, and hive gear (made only around one) carried.
    hiveTrophies: HIVE_TIERS.reduce((sum, tier) => sum + ctx.player.inventory.count(BAG, `hivemind_trophy_${tier.id}`), 0),
    hiveGear: ["hive_greaves", "hive_gauntlets", "hive_treads"].reduce((sum, item) => sum + [BAG, HOTBAR].reduce((n, id) => n + ctx.player.inventory.count(id, item), 0), 0),
    empArrows: ctx.player.inventory.count(BAG, "emp_arrow") + ctx.player.inventory.count(HOTBAR, "emp_arrow"),
    stones: ctx.player.inventory.count(BAG, "stone") + ctx.player.inventory.count(HOTBAR, "stone"),
  };
}
