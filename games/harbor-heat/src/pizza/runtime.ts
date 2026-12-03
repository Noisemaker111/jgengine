import { editorMarkerPosition, findEditorMarker } from "@jgengine/core/editor/index";
import { setGamePhase } from "@jgengine/core/game/gamePhase";
import type { GameLoop, LoopPlayer } from "@jgengine/core/game/defineGame";
import { playerMovementHeading } from "@jgengine/core/movement/playerMovement";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import { createSaveStore, localSaveBackend } from "@jgengine/core/save/saveStore";
import { defineStore } from "@jgengine/core/store/defineStore";
import { boardVehicle, createVehicleSeats, leaveVehicle } from "@jgengine/core/scene/vehicleSeat";
import { editorLayers } from "../editorLayers";
import { disposeWorld, setupWorld } from "../game/world/setup";
import { disposeStreaming, setupStreaming, tickStreaming } from "../game/world/streaming";
import { actShop, bakeWindow, createShop, recipes, tickShop, type PizzaOrder, type ShopAction, type ShopState } from "./rules";

type Point = readonly [number, number, number];
type Pose = { position: Point; rotationY: number };
type Ride = "pizza-bike" | "pizza-scooter";
type Mode = "foot" | Ride;
type Screen = "title" | "play" | "pause" | "credits";
type ShopCheckpoint = { shop: ShopState; pose: Pose; mounted?: Mode; fleet?: Partial<Record<Ride, Pose>> };

export const RIDE: Record<Ride, { label: string; speed: number; capacity: number }> = {
  "pizza-bike": { label: "Bicycle", speed: 8.4, capacity: 2 },
  "pizza-scooter": { label: "Scooter", speed: 13, capacity: 3 },
};
const FOOT_SPEED = 4.4;
const REACH = 2.3;
const DOOR_REACH = 3;
const STATION: Record<string, string> = {
  "pizza-counter": "Ticket rail",
  "pizza-prep": "Prep bench",
  "pizza-oven": "Deck oven",
  "pizza-pass": "Boxing pass",
  "pizza-rack": "Delivery rack",
};
const markers = new Map(editorLayers.markers.filter((m) => m.id.startsWith("pizza-")).map((m) => [m.id, m]));
const spawn = markers.get("pizza-start");
if (spawn === undefined) throw new Error("Harbor Heat needs its pizza-start marker.");
const START: Pose = { position: editorMarkerPosition(spawn), rotationY: spawn.rotationY ?? 0 };

function startPose(ctx: GameContext): Pose {
  const [x, y, z] = START.position;
  return { position: [x, ctx.world.groundHeightAt(x, z) + y, z], rotationY: START.rotationY };
}

export function location(id: string): Point | null {
  const marker = markers.get(id);
  return marker === undefined ? null : editorMarkerPosition(marker);
}

export function locationName(id: string): string {
  return STATION[id] ?? markers.get(id)?.label ?? id;
}

export const shopStore = defineStore<ShopState>("harbor.pizza.shop", createShop);
export const screenStore = defineStore("harbor.pizza.screen", (): {
  screen: Screen;
  loaded: boolean;
  canContinue: boolean;
  receipt: boolean;
  selected: string;
  focus: string;
  message: string;
} => ({ screen: "title", loaded: false, canContinue: false, receipt: false, selected: "", focus: "", message: "" }));

const local = perContext(() => ({
  save: createSaveStore<ShopCheckpoint>({
    backend: localSaveBackend(),
    key: "harbor-heat-pizza",
    initial: { shop: createShop(), pose: START },
  }),
  seats: createVehicleSeats(),
  dt: 0,
  lastSave: 0,
  disposed: false,
}));

function updateScreen(ctx: GameContext, change: Partial<ReturnType<typeof screenStore.read>>) {
  screenStore.update(ctx, (old) => ({ ...old, ...change }));
}

function screen(ctx: GameContext, value: Screen) {
  updateScreen(ctx, { screen: value });
  setGamePhase(ctx, value === "play" ? "playing" : value === "pause" ? "paused" : "menu");
  if (value === "play") ctx.time.play();
  else ctx.time.pause();
}

function actor(ctx: GameContext) {
  return ctx.scene.entity.get(ctx.player.possession.active(ctx.player.userId));
}

function range(ctx: GameContext, at: Point): number {
  const body = actor(ctx);
  return body === null ? Infinity : Math.hypot(at[0] - body.position[0], at[2] - body.position[2]);
}

export function transport(ctx: GameContext): Mode {
  const id = ctx.player.possession.active(ctx.player.userId);
  return id === "pizza-bike" || id === "pizza-scooter" ? id : "foot";
}

export function selectedOrder(ctx: GameContext): PizzaOrder | undefined {
  const orders = shopStore.read(ctx).orders;
  const ui = screenStore.read(ctx);
  return orders.find((o) => o.id === ui.focus && o.stage !== "delivered" && o.stage !== "failed" && o.stage !== "offered")
    ?? orders.find((o) => o.stage === "carried" && o.carrierId === ctx.player.userId)
    ?? orders.find((o) => o.stage !== "offered" && o.stage !== "delivered" && o.stage !== "failed")
    ?? offeredOrder(ctx);
}

export function offeredOrder(ctx: GameContext): PizzaOrder | undefined {
  const offers = shopStore.read(ctx).orders.filter((order) => order.stage === "offered");
  return offers.find((order) => order.id === screenStore.read(ctx).selected) ?? offers[0];
}

export function atRail(ctx: GameContext): boolean {
  const at = location("pizza-counter");
  return at !== null && range(ctx, at) <= REACH && transport(ctx) === "foot";
}

export type Goal = {
  id: string;
  at: Point;
  distance: number;
  label: string;
  action: ShopAction;
  ready: boolean;
};

export function goalFor(ctx: GameContext, order = selectedOrder(ctx)): Goal | null {
  if (order === undefined) return null;
  let id: string;
  let label: string;
  let type: Extract<ShopAction, { orderId: string }>["type"];
  let ready = true;
  switch (order.stage) {
    case "offered": id = "pizza-counter"; label = "Take order"; type = "accept"; break;
    case "dough": id = "pizza-prep"; label = "Stretch dough"; type = "stretch"; break;
    case "sauce": id = "pizza-prep"; label = "Spread sauce"; type = "sauce"; break;
    case "toppings": {
      id = "pizza-prep";
      const next = recipes[order.recipeId].toppings[order.toppings.length];
      label = next === undefined ? "Load deck oven" : `Add ${next}`;
      type = next === undefined ? "load" : "top";
      if (type === "load") id = "pizza-oven";
      break;
    }
    case "oven":
      id = "pizza-oven";
      label = order.burned ? "Start over" : "Pull pizza";
      type = order.burned ? "remake" : "pull";
      ready = order.burned || shopStore.read(ctx).now - (order.loadedAt ?? 0) >= bakeWindow.ready;
      break;
    case "baked": id = "pizza-pass"; label = "Box pizza"; type = "box"; break;
    case "boxed": id = "pizza-rack"; label = "Pick up box"; type = "pickup"; break;
    case "carried": id = order.destinationId; label = "Hand over pizza"; type = "deliver"; break;
    default: return null;
  }
  const at = location(id);
  return at === null ? null : { id, at, label, action: { type, orderId: order.id }, distance: range(ctx, at), ready };
}

export function inReach(goal: Goal) {
  return goal.distance <= (goal.action.type === "deliver" ? DOOR_REACH : REACH);
}

export function rideInReach(ctx: GameContext, id: Ride): boolean {
  const body = ctx.scene.entity.get(id);
  return body !== null && range(ctx, body.position) <= REACH;
}

function interact(ctx: GameContext): string | null {
  const ui = screenStore.read(ctx);
  if (ui.screen !== "play") return null;
  if (ui.receipt) { updateScreen(ctx, { receipt: false }); return null; }
  const goal = goalFor(ctx);
  if (goal === null || !inReach(goal)) return goal === null ? "Check the ticket rail for an order." : `Go to ${locationName(goal.id)}.`;
  if (!goal.ready) return "Watch the needle. The dough’s still pale.";
  return perform(ctx, goal.action);
}

function save(ctx: GameContext) {
  const body = actor(ctx);
  if (body === null) return;
  const checkpoint = local(ctx).save;
  const fleet: Partial<Record<Ride, Pose>> = {};
  for (const ride of ["pizza-bike", "pizza-scooter"] as const) {
    const entity = ctx.scene.entity.get(ride);
    if (entity !== null) fleet[ride] = { position: entity.position, rotationY: entity.rotationY };
  }
  checkpoint.set({ shop: shopStore.read(ctx), pose: { position: body.position, rotationY: body.rotationY }, mounted: transport(ctx), fleet });
  void checkpoint.save().then((result) => {
    if (local(ctx).disposed) return;
    if (result.kind === "failed") updateScreen(ctx, { message: "Couldn’t save this shift on this device." });
    else if (!screenStore.read(ctx).canContinue) updateScreen(ctx, { canContinue: true });
  });
}

function rideHome(ctx: GameContext, id: Ride): Pose | null {
  const at = location(id);
  if (at === null) return null;
  const marker = findEditorMarker(editorLayers, id);
  return { position: [at[0], ctx.world.groundHeightAt(at[0], at[2]) + at[1], at[2]], rotationY: marker?.rotationY ?? 0 };
}

function putRide(ctx: GameContext, id: Ride) {
  const pose = rideHome(ctx, id);
  if (pose === null || ctx.scene.entity.get(id) !== null) return;
  ctx.scene.entity.spawn(id, {
    id, role: "prop", ...pose, movement: { walkSpeed: RIDE[id].speed, runMultiplier: 1 },
  });
  local(ctx).seats.register({ id, kit: { kind: "ground" } });
}

function leaveRide(ctx: GameContext) {
  const user = ctx.player.userId;
  const ride = transport(ctx);
  if (ride === "foot") return;
  leaveVehicle(ctx, local(ctx).seats, user, { distance: 1.25 });
  ctx.player.possession.possess(user, user);
  ctx.player.possession.disown(user, ride);
  ctx.scene.entity.update(ride, { role: "prop" });
  ctx.scene.entity.setVelocity(ride, [0, 0, 0]);
}

function switchRide(ctx: GameContext, id: Ride, restored = false) {
  if (screenStore.read(ctx).screen !== "play" || transport(ctx) !== "foot") return null;
  if (!restored && !rideInReach(ctx, id)) return `Step up to the ${RIDE[id].label.toLowerCase()} first.`;
  const user = ctx.player.userId;
  if (!restored && id === "pizza-scooter") {
    const reason = perform(ctx, { type: "rent" });
    if (reason !== null) return reason;
  }
  if (!boardVehicle(ctx, local(ctx).seats, user, id).ok) return "That ride is occupied.";
  ctx.player.possession.own(user, id);
  ctx.player.possession.possess(user, id);
  if (!restored) save(ctx);
  return null;
}

export function perform(ctx: GameContext, action: ShopAction): string | null {
  if (screenStore.read(ctx).screen !== "play") return "Open the shop first.";
  const prior = shopStore.read(ctx);
  if ("orderId" in action) {
    const order = prior.orders.find((o) => o.id === action.orderId);
    if (order === undefined) return "That ticket is gone.";
    const goal = goalFor(ctx, order);
    if (goal === null || goal.action.type !== action.type || !inReach(goal)) return "Do that at the marked station.";
    if (action.type === "pickup") {
      const riding = transport(ctx);
      const capacity = riding === "foot" ? 1 : RIDE[riding].capacity;
      if (prior.orders.filter((o) => o.stage === "carried" && o.carrierId === ctx.player.userId).length >= capacity) return "Your delivery bag is full.";
    }
    const riding = transport(ctx);
    if (action.type === "deliver" && riding !== "foot") {
      const body = actor(ctx);
      if (body === null || Math.hypot(body.velocity[0], body.velocity[2]) > 1) return "Stop before handing over the box.";
    } else if (riding !== "foot" && action.type !== "pickup") return "Get off the ride to work the counter.";
  } else if (action.type === "restock") {
    if (!atRail(ctx)) return "Buy stock at the ticket rail.";
  }
  const next = structuredClone(prior);
  const refusal = actShop(next, ctx.player.userId, action);
  if (refusal !== null) return refusal;
  shopStore.write(ctx, next);
  updateScreen(ctx, { message: "", ...(next.receipt?.orderId !== prior.receipt?.orderId ? { receipt: true } : {}) });
  if (action.type === "accept") ctx.game.audio.play("parcel_take");
  else if (action.type === "deliver") ctx.game.audio.play(next.receipt?.total === 0 ? "delivery_fail" : "delivery_chime");
  else if (action.type === "load" || action.type === "box") ctx.game.audio.play("prop_thunk");
  save(ctx);
  return null;
}

function announce(ctx: GameContext, message: string | null) {
  if (message !== null) updateScreen(ctx, { message });
}

function start(ctx: GameContext, keep: boolean) {
  if (screenStore.read(ctx).screen !== "title") return;
  const session = local(ctx);
  if (!screenStore.read(ctx).loaded && keep) return;
  const saved = session.save.value();
  const id = ctx.player.userId;
  leaveRide(ctx);
  const shop = keep ? saved.shop : createShop();
  shopStore.write(ctx, shop);
  ctx.scene.entity.setPose(id, keep ? saved.pose : startPose(ctx));
  ctx.scene.entity.setVelocity(id, [0, 0, 0]);
  for (const ride of ["pizza-bike", "pizza-scooter"] as const) {
    const pose = (keep ? saved.fleet?.[ride] : undefined) ?? rideHome(ctx, ride);
    if (pose === null) continue;
    ctx.scene.entity.setPose(ride, pose);
    ctx.scene.entity.setVelocity(ride, [0, 0, 0]);
  }
  session.lastSave = shop.now;
  session.dt = 0;
  screen(ctx, "play");
  updateScreen(ctx, { receipt: false, message: "", focus: "", selected: "" });
  if (keep && saved.mounted !== undefined && saved.mounted !== "foot") switchRide(ctx, saved.mounted, true);
  save(ctx);
}

function onInit(ctx: GameContext) {
  setupWorld(ctx, false);
  putRide(ctx, "pizza-bike");
  putRide(ctx, "pizza-scooter");
  setupStreaming(ctx, 220);
  screen(ctx, "title");
  void local(ctx).save.load().then((result) => {
    if (local(ctx).disposed) return;
    updateScreen(ctx, { loaded: true, canContinue: result.kind === "loaded" || screenStore.read(ctx).canContinue });
  });
  const define = ctx.game.commands.define;
  define("game.start", { apply: (c) => start(c, false) });
  define("pizza.continue", { apply: (c) => start(c, true) });
  define("pizza.credits", { apply: (c) => screen(c, "credits") });
  define("pizza.title", { apply: (c) => screen(c, "title") });
  define("pizza.use", { apply: (c) => announce(c, interact(c)) });
  define("pizza.stock", { apply: (c) => announce(c, perform(c, { type: "restock" })) });
  define("pizza.bike", { apply: (c) => announce(c, switchRide(c, "pizza-bike")) });
  define("pizza.scooter", { apply: (c) => announce(c, switchRide(c, "pizza-scooter")) });
  define("pizza.dismount", { apply: (c) => {
    if (screenStore.read(c).screen !== "play" || transport(c) === "foot") return;
    const body = actor(c);
    if (body !== null && Math.hypot(body.velocity[0], body.velocity[2]) > 1) return announce(c, "Stop before parking.");
    const state = shopStore.read(c);
    const carried = state.orders.filter((order) => order.stage === "carried" && order.carrierId === c.player.userId);
    if (carried.length > 1) {
      const rack = location("pizza-rack");
      if (rack === null || range(c, rack) > REACH) return announce(c, "Deliver one box or return to the rack before parking.");
      const extras = new Set(carried.slice(1).map((order) => order.id));
      shopStore.write(c, { ...state, orders: state.orders.map((order) => extras.has(order.id) ? { ...order, stage: "boxed", carrierId: null } : order) });
    }
    leaveRide(c);
    save(c);
  } });
  define("pizza.ticket", { apply: (c) => {
    const offers = shopStore.read(c).orders.filter((o) => o.stage === "offered");
    if (offers.length < 2) return;
    const selected = offers.findIndex((o) => o.id === screenStore.read(c).selected);
    updateScreen(c, { selected: offers[(Math.max(selected, 0) + 1) % offers.length]!.id });
  } });
  define("pizza.accept", { apply: (c) => {
    const next = offeredOrder(c);
    if (next !== undefined) announce(c, perform(c, { type: "accept", orderId: next.id }));
  } });
  define("pizza.focus", { apply: (c) => {
    const active = shopStore.read(c).orders.filter((o) => o.stage !== "offered" && o.stage !== "delivered" && o.stage !== "failed");
    if (active.length < 2) return;
    const current = active.findIndex((o) => o.id === selectedOrder(c)?.id);
    updateScreen(c, { focus: active[(current + 1) % active.length]!.id });
  } });
  define("pizza.pause", { apply: (c) => {
    const current = screenStore.read(c).screen;
    if (current === "play") { save(c); screen(c, "pause"); }
    else if (current === "pause") screen(c, "play");
  } });
}

function onNewPlayer(ctx: GameContext, player?: LoopPlayer) {
  const id = player?.userId ?? ctx.player.userId;
  ctx.scene.entity.spawn("street_runner", {
    id, role: "player", ...startPose(ctx), movement: { walkSpeed: FOOT_SPEED },
  });
  if (id === ctx.player.userId) ctx.camera.follow(id);
}

function onTick(ctx: GameContext, dt: number) {
  if (screenStore.read(ctx).screen !== "play" || !(dt > 0)) return;
  tickStreaming(ctx);
  const session = local(ctx);
  session.dt += dt;
  if (session.dt < 0.1) return;
  const prior = shopStore.read(ctx);
  const next = structuredClone(prior);
  tickShop(next, session.dt);
  session.dt = 0;
  shopStore.write(ctx, next);
  if (next.receipt?.orderId !== prior.receipt?.orderId) {
    updateScreen(ctx, { receipt: true, message: "" });
    ctx.game.audio.play("delivery_fail");
    save(ctx);
  }
  if (next.now - session.lastSave >= 5) { session.lastSave = next.now; save(ctx); }
}

export const pizzaLoop: GameLoop<GameContext> = {
  onInit, onNewPlayer, onTick,
  onDispose(ctx) {
    local(ctx).disposed = true;
    local(ctx).save.dispose();
    disposeStreaming(ctx);
    disposeWorld(ctx);
  },
};

export function pizzaProbe(ctx: GameContext) {
  const state = shopStore.read(ctx);
  const body = actor(ctx);
  const order = selectedOrder(ctx);
  const goal = goalFor(ctx, order);
  const bike = ctx.scene.entity.get("pizza-bike");
  const scooter = ctx.scene.entity.get("pizza-scooter");
  return {
    atTitle: screenStore.read(ctx).screen === "title" ? 1 : 0,
    playing: screenStore.read(ctx).screen === "play" ? 1 : 0,
    canContinue: screenStore.read(ctx).canContinue ? 1 : 0,
    x: body?.position[0] ?? 0,
    z: body?.position[2] ?? 0,
    heading: playerMovementHeading(ctx, ctx.player.userId),
    goalX: goal?.at[0] ?? 0,
    goalZ: goal?.at[2] ?? 0,
    goalDistance: goal?.distance ?? -1,
    kitchenGoal: goal !== null && STATION[goal.id] !== undefined ? 1 : 0,
    inReach: goal !== null && inReach(goal) ? 1 : 0,
    ready: goal?.ready === true ? 1 : 0,
    stage: order === undefined ? -1 : ["offered", "dough", "sauce", "toppings", "oven", "baked", "boxed", "carried", "delivered", "failed"].indexOf(order.stage),
    toppings: order?.toppings.length ?? 0,
    burned: order?.burned === true ? 1 : 0,
    cash: state.cash,
    delivered: state.delivered,
    failed: state.failed,
    rating: state.rating,
    paid: state.receipt?.total ?? 0,
    tip: state.receipt?.tip ?? 0,
    receipt: screenStore.read(ctx).receipt ? 1 : 0,
    remaining: order?.deadline == null ? 0 : Math.max(0, order.deadline - state.now),
    riding: transport(ctx) === "foot" ? 0 : transport(ctx) === "pizza-bike" ? 1 : 2,
    bikeX: bike?.position[0] ?? 0,
    bikeZ: bike?.position[2] ?? 0,
    bikeDistance: bike === null ? -1 : range(ctx, bike.position),
    scooterX: scooter?.position[0] ?? 0,
    scooterZ: scooter?.position[2] ?? 0,
    scooterDistance: scooter === null ? -1 : range(ctx, scooter.position),
  };
}
