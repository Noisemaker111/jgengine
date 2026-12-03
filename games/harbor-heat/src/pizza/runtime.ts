import { editorMarkerPosition, findEditorMarker } from "@jgengine/core/editor/index";
import { setGamePhase } from "@jgengine/core/game/gamePhase";
import type { GameLoop, LoopPlayer } from "@jgengine/core/game/defineGame";
import { forgetPlayerMovement, playerMovementHeading } from "@jgengine/core/movement/playerMovement";
import { followPathLength, pathFollowSeek, type PathFollowConfig } from "@jgengine/core/nav/pathFollow";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import type { SnapshotModule } from "@jgengine/core/runtime/worldSnapshot";
import { createSaveStore, localSaveBackend } from "@jgengine/core/save/saveStore";
import { defineStore } from "@jgengine/core/store/defineStore";
import { boardVehicle, createVehicleSeats, leaveVehicle } from "@jgengine/core/scene/vehicleSeat";
import { editorLayers } from "../editorLayers";
import { disposeWorld, setupWorld } from "../game/world/setup";
import { disposeStreaming, setupStreaming, tickStreaming } from "../game/world/streaming";
import { actShop, bakeWindow, createShop, recipes, setShopCrewSize, tickShop, type PizzaOrder, type Receipt, type ShopAction, type ShopState } from "./rules";
import { createStaff, hireStaff, readStaff, scheduleStaff, staffBlocks, tickStaff, type StaffBlock, type StaffRoster } from "./staff";

type Point = readonly [number, number, number];
type Pose = { position: Point; rotationY: number };
type Ride = "pizza-bike" | "pizza-scooter";
type Mode = "foot" | Ride;
type Screen = "title" | "play" | "pause" | "credits" | "staff";
type ShopCheckpoint = { shop: ShopState; pose: Pose; mounted?: Mode; fleet?: Partial<Record<Ride, Pose>>; staff?: StaffRoster };
type LoopMode = "offline" | "host" | "client";
const CREW_MODELS = new Map([["seat1", "street_runner"], ["seat2", "ped_beach"], ["seat3", "contact_marco"], ["seat4", "ped_city"]]);

export const PIZZA_ROOM_INTENTS = [
  "pizza.use", "pizza.receipt.fold", "pizza.stock", "pizza.bike", "pizza.scooter", "pizza.dismount", "pizza.ticket", "pizza.accept", "pizza.focus", "pizza.pause",
  "pizza.staff.open", "pizza.staff.close", "pizza.staff.change",
] as const;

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
const staffStore = defineStore<StaffRoster>("harbor.pizza.staff", createStaff);

export function staffView(ctx: GameContext) {
  return readStaff(shopStore.read(ctx), staffStore.read(ctx));
}

export function canManageStaff(ctx: GameContext): boolean {
  return local(ctx).mode === "offline" || ctx.player.userId === "seat1";
}
type ScreenState = {
  screen: Screen;
  loaded: boolean;
  canContinue: boolean;
  receipt: boolean;
  selected: string;
  focus: string;
  message: string;
};
const initialScreen: ScreenState = { screen: "title", loaded: false, canContinue: false, receipt: false, selected: "", focus: "", message: "" };
const offlineScreen = defineStore("harbor.pizza.screen", initialScreen);
const joinedScreen: ScreenState = { ...initialScreen, screen: "play", loaded: true };
type HostedView = { ui: ScreenState; receipt: Receipt | null; ride: Mode };

const local = perContext(() => ({
  mode: "offline" as LoopMode,
  joined: new Map<string, HostedView>(),
  hasJoined: false,
  seats: createVehicleSeats(),
  dt: 0,
  lastSave: 0,
  disposed: false,
}));
const soloSave = perContext(() => createSaveStore<ShopCheckpoint>({
  backend: localSaveBackend(),
  key: "harbor-heat-pizza",
  initial: { shop: createShop(), pose: START },
}));

export const screenStore = {
  read(ctx: GameContext): ScreenState {
    const session = local(ctx);
    return session.mode === "offline" ? offlineScreen.read(ctx) : session.joined.get(ctx.player.userId)?.ui ?? joinedScreen;
  },
};

export function receiptFor(ctx: GameContext): Receipt | null {
  const session = local(ctx);
  return session.mode === "offline" ? shopStore.read(ctx).receipt : session.joined.get(ctx.player.userId)?.receipt ?? null;
}

function updateScreen(ctx: GameContext, change: Partial<ScreenState>, userId = ctx.player.userId) {
  const session = local(ctx);
  if (session.mode === "offline") {
    offlineScreen.update(ctx, (old) => ({ ...old, ...change }));
    return;
  }
  const view = session.joined.get(userId);
  if (view === undefined) return;
  view.ui = { ...view.ui, ...change };
  ctx.touch();
}

function screen(ctx: GameContext, value: Screen) {
  updateScreen(ctx, { screen: value });
  if (local(ctx).mode !== "offline") return;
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

export function atStaffBook(ctx: GameContext): boolean {
  const at = location("pizza-staff-book");
  return at !== null && range(ctx, at) <= REACH && transport(ctx) === "foot";
}

export function transport(ctx: GameContext): Mode {
  const id = ctx.player.possession.active(ctx.player.userId);
  return id === rideEntityId(ctx, "pizza-bike") ? "pizza-bike" : id === rideEntityId(ctx, "pizza-scooter") ? "pizza-scooter" : "foot";
}

function rideEntityId(ctx: GameContext, id: Ride): string {
  return local(ctx).mode === "offline" ? id : `ride:${id}`;
}

export function selectedOrder(ctx: GameContext): PizzaOrder | undefined {
  const orders = actionableOrders(ctx);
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

function actionableOrders(ctx: GameContext): readonly PizzaOrder[] {
  const orders = shopStore.read(ctx).orders;
  if (local(ctx).mode === "offline") return orders;
  return orders.filter((order) => order.stage !== "carried" || order.carrierId === ctx.player.userId);
}

function focusChoices(ctx: GameContext) {
  return actionableOrders(ctx).filter((order) => order.stage !== "offered" && order.stage !== "delivered" && order.stage !== "failed");
}

export function canSwapTicket(ctx: GameContext): boolean {
  return focusChoices(ctx).length > 1;
}

export type Goal = {
  id: string;
  at: Point;
  distance: number;
  label: string;
  action: Extract<ShopAction, { orderId: string }>;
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
  const entityId = rideEntityId(ctx, id);
  const body = ctx.scene.entity.get(entityId);
  return body !== null && (local(ctx).mode === "offline" || body.role === "prop") && range(ctx, body.position) <= REACH;
}

function ticketId(input: unknown): string | undefined {
  return input !== null && typeof input === "object" && "orderId" in input && typeof input.orderId === "string" ? input.orderId : undefined;
}

function interact(ctx: GameContext, input: unknown): string | null {
  const ui = screenStore.read(ctx);
  if (ui.screen !== "play") return null;
  const id = ticketId(input);
  if (ui.receipt && id === undefined) { updateScreen(ctx, { receipt: false }); return null; }
  const goal = goalFor(ctx);
  if (id !== undefined && (ui.receipt || goal?.action.orderId !== id ||
    (typeof input === "object" && input !== null && "step" in input && input.step !== goal.label))) {
    return "That ticket moved. Check the next station.";
  }
  if (goal === null || !inReach(goal)) return goal === null ? "Check the ticket rail for an order." : `Go to ${locationName(goal.id)}.`;
  if (!goal.ready) return "Watch the needle. The dough’s still pale.";
  return perform(ctx, goal.action);
}

function save(ctx: GameContext) {
  if (local(ctx).mode !== "offline") return;
  const body = actor(ctx);
  if (body === null) return;
  const checkpoint = soloSave(ctx);
  const fleet: Partial<Record<Ride, Pose>> = {};
  for (const ride of ["pizza-bike", "pizza-scooter"] as const) {
    const entity = ctx.scene.entity.get(ride);
    if (entity !== null) fleet[ride] = { position: entity.position, rotationY: entity.rotationY };
  }
  checkpoint.set({ shop: shopStore.read(ctx), staff: staffStore.read(ctx), pose: { position: body.position, rotationY: body.rotationY }, mounted: transport(ctx), fleet });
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
  const entityId = rideEntityId(ctx, id);
  if (pose === null || ctx.scene.entity.get(entityId) !== null) return;
  ctx.scene.entity.spawn(id, {
    id: entityId, role: "prop", ...pose, movement: { walkSpeed: RIDE[id].speed, runMultiplier: 1 },
  });
  local(ctx).seats.register({ id: entityId, kit: { kind: "ground" } });
}

function leaveRide(ctx: GameContext, user = ctx.player.userId) {
  const session = local(ctx);
  const view = session.joined.get(user);
  const ride = session.mode === "offline" ? transport(ctx) : view?.ride ?? "foot";
  if (ride === "foot") return;
  const entityId = rideEntityId(ctx, ride);
  leaveVehicle(ctx, session.seats, user, { distance: 1.25, camera: session.mode === "offline" });
  ctx.player.possession.possess(user, user);
  ctx.player.possession.disown(user, entityId);
  const body = ctx.scene.entity.get(entityId);
  if (body !== null) ctx.scene.entity.update(entityId, { role: "prop", movement: { ...body.movement, frozen: false } });
  ctx.scene.entity.setVelocity(entityId, [0, 0, 0]);
  if (view !== undefined) view.ride = "foot";
}

function switchRide(ctx: GameContext, id: Ride, restored = false) {
  if (screenStore.read(ctx).screen !== "play" || transport(ctx) !== "foot") return null;
  const session = local(ctx);
  const entityId = rideEntityId(ctx, id);
  if (session.seats.driverOf(entityId) !== null) return "That ride is occupied.";
  if (!restored && !rideInReach(ctx, id)) return `Step up to the ${RIDE[id].label.toLowerCase()} first.`;
  const user = ctx.player.userId;
  if (!restored && id === "pizza-scooter") {
    const reason = perform(ctx, { type: "rent" });
    if (reason !== null) return reason;
  }
  if (!boardVehicle(ctx, session.seats, user, entityId, { camera: session.mode === "offline" }).ok) return "That ride is occupied.";
  ctx.player.possession.own(user, entityId);
  ctx.player.possession.possess(user, entityId);
  const view = session.joined.get(user);
  if (view !== undefined) view.ride = id;
  if (!restored) save(ctx);
  return null;
}

export function perform(ctx: GameContext, action: ShopAction): string | null {
  const session = local(ctx);
  if (session.mode === "client" || (session.mode === "host" && !session.joined.has(ctx.player.userId))) return "Join the shop first.";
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
  if (next.receipt !== null && next.receipt.orderId !== prior.receipt?.orderId) showReceipt(ctx, next.receipt, ctx.player.userId);
  else updateScreen(ctx, { message: "" });
  if (action.type === "accept") ctx.game.audio.play("parcel_take");
  else if (action.type === "deliver") ctx.game.audio.play(next.receipt?.total === 0 ? "delivery_fail" : "delivery_chime");
  else if (action.type === "load" || action.type === "box") ctx.game.audio.play("prop_thunk");
  save(ctx);
  return null;
}

function showReceipt(ctx: GameContext, receipt: Receipt, userId: string) {
  const view = local(ctx).joined.get(userId);
  if (view !== undefined) view.receipt = receipt;
  updateScreen(ctx, { receipt: true, message: "" }, userId);
}

function announce(ctx: GameContext, message: string | null) {
  if (message !== null) updateScreen(ctx, { message });
}

function start(ctx: GameContext, keep: boolean) {
  if (screenStore.read(ctx).screen !== "title") return;
  const session = local(ctx);
  if (!screenStore.read(ctx).loaded && keep) return;
  const saved = soloSave(ctx).value();
  const id = ctx.player.userId;
  leaveRide(ctx);
  const shop = keep ? saved.shop : createShop();
  for (const worker of staffView(ctx).workers) ctx.scene.entity.despawn(worker.actorId);
  const staff = (keep ? saved.staff : undefined) ?? createStaff();
  shopStore.write(ctx, shop);
  staffStore.write(ctx, staff);
  syncStaffActors(ctx, shop, staff);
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

function onInit(ctx: GameContext, mode: LoopMode) {
  const session = local(ctx);
  session.mode = mode;
  setupWorld(ctx, false);
  if (mode !== "offline") disposeWorld(ctx);
  if (mode !== "client") {
    putRide(ctx, "pizza-bike");
    putRide(ctx, "pizza-scooter");
  }
  const define = ctx.game.commands.define;
  if (mode === "offline") {
    setupStreaming(ctx, 220);
    screen(ctx, "title");
    void soloSave(ctx).load().then((result) => {
      if (session.disposed) return;
      updateScreen(ctx, { loaded: true, canContinue: result.kind === "loaded" || screenStore.read(ctx).canContinue });
    });
    define("game.start", { apply: (c) => start(c, false) });
    define("pizza.continue", { apply: (c) => start(c, true) });
    define("pizza.credits", { apply: (c) => screen(c, "credits") });
    define("pizza.title", { apply: (c) => screen(c, "title") });
  } else {
    setGamePhase(ctx, "playing");
    const module: SnapshotModule<[string, HostedView][]> = {
      key: "harbor.pizza.seat",
      snapshot: () => [...session.joined].map(([userId, view]) => [userId, { ...view }]),
      project: (data, viewer) => data.filter(([userId]) => userId === viewer.userId),
      hydrate(data) {
        session.joined.clear();
        for (const [id, view] of data) session.joined.set(id, view);
        if (mode === "host") {
          session.seats.reset();
          for (const [id, { ride }] of session.joined) {
            if (ride !== "foot") session.seats.enter(id, rideEntityId(ctx, ride));
            if (!session.hasJoined) onPlayerLeave(ctx, { userId: id, isNew: false });
          }
          return;
        }
        const user = ctx.player.userId;
        const ride = session.joined.get(user)?.ride ?? "foot";
        const target = ride === "foot" ? user : rideEntityId(ctx, ride);
        if (ctx.player.possession.active(user) === target) return;
        ctx.player.possession.hydrateAll({
          owned: { [user]: target === user ? [user] : [user, target] },
          active: { [user]: target },
        });
        forgetPlayerMovement(ctx, user);
        ctx.camera.follow(target);
      },
    };
    ctx.game.registerReplicate?.(module as SnapshotModule);
  }
  const intent = (name: (typeof PIZZA_ROOM_INTENTS)[number], apply: (c: GameContext, input: unknown) => void) => define(name, {
    validate: (c) => mode === "host" && !session.joined.has(c.player.userId) ? { reason: "join-the-shop-first" } : null,
    apply: (c, input) => { if (mode !== "client") apply(c, input); },
  });
  const staffScreen = (c: GameContext, next: "play" | "staff") => {
    screen(c, next);
    updateScreen(c, { message: "" });
    if (mode !== "host") return;
    const body = actor(c);
    if (body === null) return;
    c.scene.entity.update(body.id, { movement: { ...body.movement, frozen: next === "staff" } });
    c.scene.entity.setVelocity(body.id, [0, 0, 0]);
    forgetPlayerMovement(c, c.player.userId);
  };
  intent("pizza.staff.open", (c) => {
    if (screenStore.read(c).screen === "play" && atStaffBook(c)) staffScreen(c, "staff");
  });
  intent("pizza.staff.close", (c) => {
    if (screenStore.read(c).screen === "staff") staffScreen(c, "play");
  });
  define("pizza.staff.change", {
    decode(input) {
      if (input !== null && typeof input === "object" && "kind" in input && (input.kind === "hire" || input.kind === "schedule")
        && "candidateId" in input && typeof input.candidateId === "string" && input.candidateId.length <= 32
        && "blocks" in input && Array.isArray(input.blocks) && input.blocks.length <= staffBlocks.length
        && input.blocks.every((block) => staffBlocks.includes(block))) {
        return { ok: true, value: { kind: input.kind, candidateId: input.candidateId, blocks: input.blocks as StaffBlock[] } };
      }
      return { ok: false, reason: "invalid-staff-change" };
    },
    apply(c, { kind, candidateId, blocks }) {
      if (mode === "client" || screenStore.read(c).screen !== "staff" || !atStaffBook(c)) return;
      if (!canManageStaff(c)) return announce(c, "The owner punches the crew’s timecards.");
      const shop = structuredClone(shopStore.read(c));
      const staff = structuredClone(staffStore.read(c));
      const reason = kind === "hire" ? hireStaff(shop, staff, candidateId, blocks) : scheduleStaff(staff, candidateId, blocks);
      if (reason !== null) return announce(c, reason);
      staffStore.write(c, staff);
      if (kind === "hire") shopStore.write(c, shop);
      syncStaffActors(c, shop, staff);
      updateScreen(c, { message: kind === "hire" ? "Signed onto the crew." : "The rota is pinned." });
      save(c);
    },
  });
  intent("pizza.use", (c, input) => announce(c, interact(c, input)));
  intent("pizza.receipt.fold", (c, input) => {
    const receipt = receiptFor(c);
    if (receipt !== null && receipt.orderId === ticketId(input)) updateScreen(c, { receipt: false });
  });
  intent("pizza.stock", (c) => announce(c, perform(c, { type: "restock" })));
  intent("pizza.bike", (c) => announce(c, switchRide(c, "pizza-bike")));
  intent("pizza.scooter", (c) => announce(c, switchRide(c, "pizza-scooter")));
  intent("pizza.dismount", (c) => {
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
  });
  intent("pizza.ticket", (c) => {
    const offers = shopStore.read(c).orders.filter((o) => o.stage === "offered");
    if (offers.length < 2) return;
    const selected = offers.findIndex((o) => o.id === screenStore.read(c).selected);
    updateScreen(c, { selected: offers[(Math.max(selected, 0) + 1) % offers.length]!.id });
  });
  intent("pizza.accept", (c, input) => {
    const id = ticketId(input) ?? offeredOrder(c)?.id;
    if (id === undefined) return;
    const next = shopStore.read(c).orders.find((order) => order.id === id);
    if (next?.stage !== "offered") return announce(c, "That offer was already taken.");
    announce(c, perform(c, { type: "accept", orderId: id }));
  });
  intent("pizza.focus", (c) => {
    const active = focusChoices(c);
    if (active.length < 2) return;
    const current = active.findIndex((o) => o.id === selectedOrder(c)?.id);
    updateScreen(c, { focus: active[(current + 1) % active.length]!.id });
  });
  intent("pizza.pause", (c) => {
    const current = screenStore.read(c).screen;
    if (current !== "play" && current !== "pause") return;
    const pause = current === "play";
    if (pause) save(c);
    screen(c, pause ? "pause" : "play");
    if (mode !== "host") return;
    const body = actor(c);
    if (body === null) return;
    c.scene.entity.update(body.id, { movement: { ...body.movement, frozen: pause } });
    c.scene.entity.setVelocity(body.id, [0, 0, 0]);
    forgetPlayerMovement(c, c.player.userId);
  });
}

function onNewPlayer(ctx: GameContext, player?: LoopPlayer) {
  const session = local(ctx);
  if (session.mode === "host" && player === undefined) return;
  const id = player?.userId ?? ctx.player.userId;
  if (session.mode === "host") {
    session.hasJoined = true;
    session.joined.set(id, { ui: joinedScreen, receipt: null, ride: "foot" });
    const prior = shopStore.read(ctx);
    const shop = { ...prior, orders: [...prior.orders] };
    setShopCrewSize(shop, session.joined.size);
    shopStore.write(ctx, shop);
  }
  const hosted = session.mode !== "offline";
  const model = hosted ? CREW_MODELS.get(id) : undefined;
  const seat = model === undefined ? null : location(`pizza-crew-${id}`);
  const pose = seat === null ? startPose(ctx) : { position: [seat[0], ctx.world.groundHeightAt(seat[0], seat[2]) + seat[1], seat[2]] as const, rotationY: 0 };
  ctx.scene.entity.spawn(model ?? "street_runner", {
    id, role: "player", ...pose, movement: { walkSpeed: FOOT_SPEED },
  });
  if (session.mode !== "host" && id === ctx.player.userId) ctx.camera.follow(id);
}

function onPlayerLeave(ctx: GameContext, { userId }: LoopPlayer) {
  const session = local(ctx);
  if (session.mode !== "host" || !session.joined.has(userId)) return;
  leaveRide(ctx, userId);
  forgetPlayerMovement(ctx, userId);
  ctx.player.motionFor(userId).takePending();
  ctx.scene.entity.despawn(userId);
  session.joined.delete(userId);
  const shop = shopStore.read(ctx);
  const next: ShopState = { ...shop, orders: shop.orders.map((order) => order.stage === "carried" && order.carrierId === userId
    ? { ...order, stage: "boxed", carrierId: null } : order) };
  setShopCrewSize(next, session.joined.size);
  shopStore.write(ctx, next);
}

function staffRoute(destination: PizzaOrder["destinationId"]): PathFollowConfig | null {
  const rack = location("pizza-rack");
  const door = location(destination);
  if (rack === null || door === null) return null;
  const promenade = destination === "pizza-drop-market" ? location("pizza-boardwalk-cut") : null;
  return { speed: FOOT_SPEED, waypoints: promenade === null ? [rack, door] : [rack, promenade, door] };
}

function staffRouteSeconds(destination: PizzaOrder["destinationId"]): number | null {
  const route = staffRoute(destination);
  return route === null ? null : followPathLength(route) / route.speed + 4;
}

function syncStaffActors(ctx: GameContext, shop: ShopState, staff: StaffRoster) {
  if (staff.workers.length === 0) return;
  for (const worker of readStaff(shop, staff).workers) {
    if (worker.status === "off-shift") {
      ctx.scene.entity.despawn(worker.actorId);
      continue;
    }
    const job = worker.job;
    const task = job?.action;
    const station = task === "box" ? "pizza-pass"
      : task === "load" || task === "pull" || task === "remake" ? "pizza-oven"
        : worker.role === "cashier" ? "pizza-counter" : worker.role === "cook" ? "pizza-prep" : "pizza-rack";
    const at = location(station);
    if (at === null) continue;
    const route = job?.action === "deliver" ? staffRoute(job.destinationId) : null;
    const moving = job !== null && route !== null
      ? pathFollowSeek(route, { kind: "normalized", value: (shop.now - job.startedAt) / (job.readyAt - job.startedAt) })
      : null;
    const [x, , z] = moving?.position ?? [at[0] - 0.9, at[1], at[2]];
    const pose = { position: [x, ctx.world.groundHeightAt(x, z), z] as const, rotationY: moving?.heading ?? Math.PI / 2 };
    if (ctx.scene.entity.get(worker.actorId) === null) {
      const model = worker.role === "cashier" ? "contact_inez" : worker.role === "cook" ? "ped_city" : "riptide_soldier";
      ctx.scene.entity.spawn(model, { ...pose, id: worker.actorId, role: "npc" });
    } else ctx.scene.entity.setPose(worker.actorId, pose);
  }
}

function onTick(ctx: GameContext, dt: number) {
  const session = local(ctx);
  if (!(dt > 0) || session.mode === "client") return;
  if (session.mode === "offline") {
    if (screenStore.read(ctx).screen !== "play") return;
    tickStreaming(ctx);
  } else if (session.joined.size === 0) return;
  session.dt += dt;
  if (session.dt < 0.1) return;
  const prior = shopStore.read(ctx);
  const next = structuredClone(prior);
  const roster = staffStore.read(ctx);
  if (roster.workers.length === 0) tickShop(next, session.dt);
  else {
    const staff = structuredClone(roster);
    tickStaff(next, staff, session.dt, staffRouteSeconds);
    staffStore.write(ctx, staff);
    syncStaffActors(ctx, next, staff);
  }
  session.dt = 0;
  shopStore.write(ctx, next);
  if (next.receipt !== null && next.receipt.orderId !== prior.receipt?.orderId) {
    const carrier = prior.orders.find((order) => order.id === next.receipt?.orderId)?.carrierId;
    const recipient = carrier?.startsWith("staff:") ? null : session.mode === "offline" ? ctx.player.userId : carrier;
    if (recipient != null) showReceipt(ctx, next.receipt, recipient);
    ctx.game.audio.play(next.receipt.total > 0 ? "delivery_chime" : "delivery_fail");
    save(ctx);
  }
  if (session.mode === "offline" && next.now - session.lastSave >= 5) { session.lastSave = next.now; save(ctx); }
}

export function createPizzaLoop({ hosted = false }: { hosted?: boolean | "client" } = {}): GameLoop<GameContext> {
  const mode = hosted === true ? "host" : hosted === "client" ? "client" : "offline";
  return {
    onInit: (ctx) => onInit(ctx, mode), onNewPlayer, onTick, onPlayerLeave,
    onDispose(ctx) {
      local(ctx).disposed = true;
      if (mode === "offline") {
        soloSave(ctx).dispose();
        disposeStreaming(ctx);
      }
      disposeWorld(ctx);
    },
  };
}

export const pizzaLoop = createPizzaLoop();

export function crewCount(ctx: GameContext) {
  if (local(ctx).mode === "offline") return 0;
  return ctx.scene.entity.ids().filter((id) => ctx.scene.entity.get(id)?.role === "player").length;
}

export function pizzaProbe(ctx: GameContext) {
  const state = shopStore.read(ctx);
  const body = actor(ctx);
  const order = selectedOrder(ctx);
  const goal = goalFor(ctx, order);
  const bike = ctx.scene.entity.get(rideEntityId(ctx, "pizza-bike"));
  const scooter = ctx.scene.entity.get(rideEntityId(ctx, "pizza-scooter"));
  const staff = staffStore.read(ctx);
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
    crew: crewCount(ctx),
    staff: staff.workers.length,
    staffOnDuty: staffView(ctx).workers.filter((worker) => worker.scheduled).length,
    staffBookReach: atStaffBook(ctx) ? 1 : 0,
    staffBoxes: state.orders.filter((candidate) => candidate.stage === "carried" && candidate.carrierId?.startsWith("staff:")).length,
    wages: staff.workers.reduce((total, worker) => total + worker.wagesPaid, 0),
    staffWorked: staff.workers.reduce((total, worker) => total + worker.completed, 0),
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
