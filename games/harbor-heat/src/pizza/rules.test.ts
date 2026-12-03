import { describe, expect, test } from "bun:test";
import { actShop, createShop, recipes, tickShop } from "./rules";
import type { PizzaOrder, ShopAction, ShopState } from "./rules";

type PieAction = Extract<ShopAction, { orderId: string }>["type"];

function act(state: ShopState, order: PizzaOrder, type: PieAction, actorId = "courier") {
  return actShop(state, actorId, { type, orderId: order.id });
}

function offered(state: ShopState): PizzaOrder {
  const order = state.orders.find((candidate) => candidate.stage === "offered");
  if (!order) throw new Error("Expected an offered ticket");
  return order;
}

function prep(state: ShopState, order: PizzaOrder) {
  for (const step of ["stretch", "sauce", "top", "top"] as const) expect(act(state, order, step)).toBeNull();
}

function carry(state: ShopState, order: PizzaOrder, bake = 9) {
  prep(state, order);
  expect(act(state, order, "load")).toBeNull();
  tickShop(state, bake);
  for (const step of ["pull", "box", "pickup"] as const) expect(act(state, order, step)).toBeNull();
}

describe("pizza shop", () => {
  test("starts the clock on acceptance and uses each ingredient at its own step", () => {
    const state = createShop();
    const order = offered(state);
    expect(state.cash).toBe(3000);
    expect(state.orders).toHaveLength(1);
    tickShop(state, 360);
    expect(order).toMatchObject({ destinationId: "pizza-drop-boardwalk", recipeId: "margherita", deadline: null });
    expect(act(state, order, "stretch")).toMatch(/accept/i);
    expect(act(state, order, "accept")).toBeNull();
    expect(order.deadline).toBe(360 + order.seconds);
    expect(act(state, order, "accept")).toMatch(/already/i);
    expect(state.stock.dough).toBe(4);
    expect(act(state, order, "top")).toMatch(/sauce/i);
    expect(act(state, order, "stretch")).toBeNull();
    expect(state.stock).toMatchObject({ dough: 3, sauce: 4, cheese: 4, basil: 4 });
    expect(act(state, order, "sauce")).toBeNull();
    expect(act(state, order, "top")).toBeNull();
    expect(act(state, order, "load")).toMatch(/finish/i);
    expect(act(state, order, "top")).toBeNull();
    expect(act(state, order, "top")).toMatch(/complete/i);
    expect(order.toppings).toEqual(recipes.margherita.toppings);
    expect(state.stock).toEqual({ dough: 3, sauce: 3, cheese: 3, basil: 3, mushroom: 4, pepperoni: 4 });
  });

  test("pays a good hot pie once and opens two distinct routes after the first sale", () => {
    const state = createShop();
    const order = offered(state);
    expect(act(state, order, "accept")).toBeNull();
    carry(state, order);
    expect(act(state, order, "pickup", "other")).toMatch(/unclaimed/i);
    expect(act(state, order, "deliver", "other")).toMatch(/courier/i);
    expect(state.cash).toBe(3000);
    expect(act(state, order, "deliver")).toBeNull();
    expect(state.receipt).toMatchObject({
      orderId: order.id, label: "Margherita", base: 1200, tip: 400, total: 1600,
      quality: 100, bake: 45, heat: 25, match: 30, remaining: order.seconds - 9,
    });
    expect(act(state, order, "deliver")).not.toBeNull();
    expect(state).toMatchObject({ cash: 4600, delivered: 1, failed: 0, rating: 5 });
    expect(state.orders.filter(({ stage }) => stage === "offered").map(({ destinationId }) => destinationId))
      .toEqual(["pizza-drop-pier", "pizza-drop-market"]);
  });

  test("rejects early pulls, burns at 15 s, and remakes from stock on the original deadline", () => {
    const state = createShop();
    const order = offered(state);
    expect(act(state, order, "accept")).toBeNull();
    prep(state, order);
    expect(act(state, order, "load")).toBeNull();
    tickShop(state, 6.99);
    expect(act(state, order, "pull")).toMatch(/early/i);
    tickShop(state, 8.01);
    expect(order.burned).toBe(true);
    expect(act(state, order, "pull")).toMatch(/burned/i);
    expect(act(state, order, "remake")).toBeNull();
    expect(order).toMatchObject({ stage: "dough", burned: false, toppings: [], deadline: order.seconds });
    expect(state.stock.dough).toBe(3);
    carry(state, order, 7);
    expect(state.stock.dough).toBe(2);
    expect(act(state, order, "deliver")).toBeNull();
    expect(state.receipt?.bake).toBe(45);
    expect(state.failed).toBe(0);
  });

  test("runs two pies in parallel with one oven and reserves committed ingredients", () => {
    const state = createShop();
    const first = offered(state);
    expect(act(state, first, "accept")).toBeNull();
    carry(state, first);
    expect(act(state, first, "deliver")).toBeNull();
    const [pier, market] = state.orders.filter(({ stage }) => stage === "offered");
    state.stock.dough = 1;
    expect(act(state, pier, "accept")).toBeNull();
    expect(act(state, market, "accept")).toMatch(/enough ingredients/i);
    expect(actShop(state, "courier", { type: "restock" })).toBeNull();
    expect(act(state, market, "accept")).toBeNull();
    prep(state, pier);
    prep(state, market);
    expect(pier.toppings).toEqual(recipes.mushroom.toppings);
    expect(market.toppings).toEqual(recipes.pepper.toppings);
    expect(act(state, pier, "load")).toBeNull();
    expect(act(state, market, "load")).toMatch(/already holds/i);
    tickShop(state, 15);
    expect(act(state, market, "load")).toBeNull();
    expect(act(state, pier, "remake")).toBeNull();
    expect(market.stage).toBe("oven");
    expect(pier.stage).toBe("dough");
  });

  test("reduces base pay on a cooled overbake and rejects poor quality", () => {
    const state = createShop();
    const order = offered(state);
    expect(act(state, order, "accept")).toBeNull();
    carry(state, order, 13);
    tickShop(state, 60);
    expect(act(state, order, "deliver")).toBeNull();
    expect(state.receipt).toMatchObject({ base: 900, quality: 65, bake: 25, heat: 10 });
    expect(state.rating).toBe(3.3);

    const market = state.orders.find(({ destinationId }) => destinationId === "pizza-drop-market")!;
    expect(act(state, market, "accept")).toBeNull();
    carry(state, market, 14.5);
    tickShop(state, 100);
    const cash = state.cash;
    expect(act(state, market, "deliver")).toBeNull();
    expect(state.receipt).toMatchObject({ base: 0, tip: 0, total: 0, quality: 35, reason: expect.stringMatching(/refused/i) });
    expect(state).toMatchObject({ cash, delivered: 1, failed: 1 });
  });

  test("resumes an in-flight pie from JSON and rejects overdue handoff without paying", () => {
    const state = createShop();
    const order = offered(state);
    expect(act(state, order, "accept")).toBeNull();
    carry(state, order);
    const resumed = JSON.parse(JSON.stringify(state)) as ShopState;
    tickShop(resumed, order.seconds - resumed.now);
    const atDeadline = structuredClone(resumed);
    expect(act(atDeadline, order, "deliver")).toBeNull();
    expect(atDeadline.receipt?.remaining).toBe(0);
    tickShop(resumed, 1);
    tickShop(state, 500);
    expect(resumed.receipt).toEqual(state.receipt);
    expect(resumed.receipt).toMatchObject({ orderId: order.id, total: 0, remaining: 0, reason: expect.stringMatching(/deadline/i) });
    expect(act(resumed, order, "deliver")).not.toBeNull();
    expect(resumed).toMatchObject({ cash: 3000, delivered: 0, failed: 1, rating: 1 });
    expect(offered(resumed).id).not.toBe(order.id);
    expect(offered(resumed).destinationId).toBe("pizza-drop-boardwalk");
  });

  test("sells $7 packs and $2 rentals without overdrawing or exceeding pantry capacity", () => {
    const state = createShop();
    expect(actShop(state, "courier", { type: "rent" })).toBeNull();
    expect(actShop(state, "courier", { type: "restock" })).toBeNull();
    expect(actShop(state, "courier", { type: "restock" })).toBeNull();
    expect(state).toMatchObject({ cash: 1400, stock: { dough: 8, sauce: 8 } });
    expect(actShop(state, "courier", { type: "restock" })).toMatch(/room/i);
    expect(state.cash).toBe(1400);
    state.cash = 199;
    expect(actShop(state, "courier", { type: "rent" })).toMatch(/\$2/);
    expect(actShop(state, "courier", { type: "restock" })).toMatch(/\$7/);
    expect(state.cash).toBe(199);
  });

  test("advances just one recoverable local order without minting cash or general stock", () => {
    const state = createShop();
    state.cash = 0;
    state.stock.dough = 0;
    const normal = offered(state);
    expect(act(state, normal, "accept")).toMatch(/enough ingredients/i);
    expect(actShop(state, "courier", { type: "restock" })).toBeNull();
    const recovery = offered(state);
    expect(recovery).toMatchObject({ consignment: true, destinationId: "pizza-drop-boardwalk" });
    expect(actShop(state, "courier", { type: "restock" })).not.toBeNull();
    expect(act(state, recovery, "accept")).toBeNull();
    carry(state, recovery);
    expect(state).toMatchObject({ cash: 0, stock: { dough: 0, sauce: 4, cheese: 4, basil: 4 } });
    expect(act(state, recovery, "deliver")).toBeNull();
    expect(state.receipt).toMatchObject({ deduction: 450, total: 1150 });
    expect(state.cash).toBe(1150);
  });

  test("advances a burned last pie under the same deadline when ordinary stock is unaffordable", () => {
    const state = createShop();
    state.cash = 0;
    state.stock.dough = 1;
    const order = offered(state);
    expect(act(state, order, "accept")).toBeNull();
    prep(state, order);
    expect(act(state, order, "load")).toBeNull();
    tickShop(state, 15);
    expect(act(state, order, "remake")).toMatch(/enough ingredients/i);
    expect(actShop(state, "courier", { type: "restock" })).toBeNull();
    expect(act(state, order, "remake")).toBeNull();
    expect(order).toMatchObject({ deadline: order.seconds, consignment: true });
    carry(state, order);
    expect(act(state, order, "deliver")).toBeNull();
    expect(state.receipt).toMatchObject({ deduction: 450, total: 1150 });
  });
});
