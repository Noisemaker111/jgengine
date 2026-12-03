import { describe, expect, test } from "bun:test";
import { actShop, createShop, tickShop, type PizzaOrder, type ShopAction, type ShopState } from "./rules";
import { createStaff, hireStaff, readStaff, scheduleStaff, tickStaff, type StaffRoster, type StaffRouteSeconds } from "./staff";

const routeSeconds: StaffRouteSeconds = () => 24;

function offered(shop: ShopState): PizzaOrder {
  const order = shop.orders.find((ticket) => ticket.stage === "offered");
  if (!order) throw new Error("Expected an offered ticket");
  return order;
}

function act(shop: ShopState, order: PizzaOrder, ...steps: Extract<ShopAction, { orderId: string }>["type"][]) {
  for (const type of steps) expect(actShop(shop, "manual", { type, orderId: order.id })).toBeNull();
}

function bake(shop: ShopState, order: PizzaOrder) {
  act(shop, order, "accept", "stretch", "sauce", "top", "top", "load");
  tickShop(shop, 7);
  act(shop, order, "pull", "box");
}

function establishedShop() {
  const shop = createShop();
  for (let i = 0; i < 5; i++) {
    if (!shop.stock.dough) expect(actShop(shop, "manual", { type: "restock" })).toBeNull();
    const order = offered(shop);
    bake(shop, order);
    act(shop, order, "pickup", "deliver");
  }
  return shop;
}

describe("pizza staffing", () => {
  test("unlocks staff on paid sales and preflights both the hire and selected wages", () => {
    const shop = createShop();
    const staff = createStaff();
    expect(hireStaff(shop, staff, "ines", ["opening"])).toMatch(/unknown/i);
    expect(hireStaff(shop, staff, "inez-sill", ["opening"])).toMatch(/5 paid deliveries/);
    expect(readStaff(shop, staff).candidates).toHaveLength(6);
    expect(hireStaff(shop, staff, "jory-quill", ["opening"])).toMatch(/12 paid deliveries/);
    expect(shop.cash).toBe(3000);
    expect(staff.workers).toHaveLength(0);

    const shopWithSales = establishedShop();
    shopWithSales.cash = 690;
    expect(hireStaff(shopWithSales, staff, "inez-sill", [])).toMatch(/choose/i);
    expect(hireStaff(shopWithSales, staff, "inez-sill", ["opening", "opening"])).toMatch(/different/i);
    expect(hireStaff(shopWithSales, staff, "inez-sill", ["opening", "rush"])).toMatch(/scheduled wages/i);
    expect(hireStaff(shopWithSales, staff, "inez-sill", ["opening"])).toBeNull();
    expect(shopWithSales.cash).toBe(240);
    expect(hireStaff(shopWithSales, staff, "inez-sill", ["opening"])).toMatch(/already hired/i);
    expect(shopWithSales.cash).toBe(240);
  });

  test("runs a staffed work day with timed prep, bake and route before the paid handoff", () => {
    const shop = establishedShop();
    const staff = createStaff();
    const openingCash = shop.cash;
    for (const id of ["inez-sill", "mae-rill", "orin-bell"]) expect(hireStaff(shop, staff, id, ["opening"])).toBeNull();
    expect(shop.cash).toBe(openingCash - 450 - 700 - 750);
    const order = offered(shop);
    const destinations: string[] = [];
    const route = (destinationId: PizzaOrder["destinationId"]) => {
      destinations.push(destinationId);
      return routeSeconds(destinationId);
    };

    const stages = [order.stage];
    for (let i = 0; i < 65 && order.stage !== "carried"; i++) {
      tickStaff(shop, staff, 1, route);
      if (stages.at(-1) !== order.stage) stages.push(order.stage);
    }
    expect(stages).toEqual(["offered", "dough", "sauce", "toppings", "oven", "baked", "carried"]);
    expect(order.bakedAt! - order.loadedAt!).toBeGreaterThanOrEqual(7);
    expect(order.bake).toBe(45);
    expect(order.carrierId).toBe("staff:orin-bell");
    expect(destinations).toEqual([order.destinationId]);
    expect(shop.delivered).toBe(5);
    expect(shop.cash).toBe(openingCash - 1900 - 500);
    expect(readStaff(shop, staff).wagesPaid).toBe(500);
    const driver = readStaff(shop, staff).workers.find((worker) => worker.role === "driver")!;
    expect(driver.status).toBe("en-route");
    expect(driver.job?.readyAt).toBe(shop.now + 25);
    expect(actShop(shop, "manual", { type: "pickup", orderId: order.id })).not.toBeNull();
    expect(actShop(shop, "manual", { type: "deliver", orderId: order.id })).not.toBeNull();

    tickStaff(shop, staff, 24, route);
    expect(shop.delivered).toBe(5);
    tickStaff(shop, staff, 1, route);
    expect(shop.delivered).toBe(6);
    expect(shop.receipt).toMatchObject({ orderId: order.id, bake: 45 });
    expect(shop.receipt!.total).toBeGreaterThan(0);
    expect(shop.cash).toBe(openingCash - 1900 - 500 + shop.receipt!.total);
    expect(actShop(shop, driver.actorId, { type: "deliver", orderId: order.id })).not.toBeNull();
    expect(shop.delivered).toBe(6);
  });

  test("bills completed scheduled minutes, even idle, and preserves payroll across JSON resume", () => {
    const shop = establishedShop();
    const staff = createStaff();
    expect(hireStaff(shop, staff, "mae-rill", ["rush", "close"])).toBeNull();
    const startingCash = shop.cash;
    tickStaff(shop, staff, 120 - shop.now - 0.5, routeSeconds);
    expect(readStaff(shop, staff)).toMatchObject({ block: "opening", blockRemaining: 0.5, wagesPaid: 0 });
    expect(readStaff(shop, staff).workers[0]?.status).toBe("off-shift");
    tickStaff(shop, staff, 0.5, routeSeconds);
    expect(readStaff(shop, staff)).toMatchObject({ block: "rush", wagesPaid: 0 });
    expect(readStaff(shop, staff).workers[0]?.status).toBe("idle");
    tickStaff(shop, staff, 59.5, routeSeconds);
    expect(shop.cash).toBe(startingCash);

    const resumed: { shop: ShopState; staff: StaffRoster } = JSON.parse(JSON.stringify({ shop, staff }));
    tickStaff(shop, staff, 180.5, routeSeconds);
    for (const seconds of [0.5, 60, 60, 60]) tickStaff(resumed.shop, resumed.staff, seconds, routeSeconds);
    expect(resumed).toEqual({ shop, staff });
    expect(readStaff(shop, staff)).toMatchObject({ block: "opening", wagesPaid: 720 });
    expect(shop.cash).toBe(startingCash - 720);
    tickStaff(shop, staff, 0, routeSeconds);
    tickStaff(shop, staff, 60, routeSeconds);
    expect(shop.cash).toBe(startingCash - 720);
  });

  test("starts another prep while the oven is full, then leaves it waiting without skipping a stage", () => {
    const shop = establishedShop();
    const staff = createStaff();
    expect(hireStaff(shop, staff, "mae-rill", ["opening"])).toBeNull();
    const [first, second] = shop.orders.filter((order) => order.stage === "offered");
    if (!first || !second) throw new Error("Expected two offered tickets");
    expect(actShop(shop, "manual", { type: "restock" })).toBeNull();
    act(shop, second, "accept", "stretch", "sauce", "top");
    act(shop, first, "accept", "stretch", "sauce", "top", "top", "load");
    tickStaff(shop, staff, 1, routeSeconds);
    expect(readStaff(shop, staff).workers[0]?.job).toMatchObject({ orderId: second.id, action: "top" });
    tickStaff(shop, staff, 5, routeSeconds);
    expect(second.toppings).toHaveLength(2);
    expect(second.stage).toBe("toppings");
    expect(first.stage).toBe("oven");
    expect(readStaff(shop, staff).workers[0]).toMatchObject({ status: "blocked", reason: expect.stringMatching(/oven occupied/i) });
    tickStaff(shop, staff, 20, routeSeconds);
    expect(first.bake).toBe(45);
    expect(second.loadedAt).toBeGreaterThanOrEqual(first.bakedAt!);
  });

  test("unfunded staff leave manual work available, and a dispatched driver finishes their trip", () => {
    const shop = establishedShop();
    const staff = createStaff();
    expect(hireStaff(shop, staff, "mae-rill", ["opening"])).toBeNull();
    expect(hireStaff(shop, staff, "orin-bell", ["opening"])).toBeNull();
    expect(actShop(shop, "manual", { type: "restock" })).toBeNull();
    const order = offered(shop);
    bake(shop, order);
    tickStaff(shop, staff, 1, routeSeconds);
    expect(order.carrierId).toBe("staff:orin-bell");

    shop.cash = 0;
    expect(scheduleStaff(staff, "orin-bell", [])).toBeNull();
    const next = offered(shop);
    act(shop, next, "accept");
    tickStaff(shop, staff, 60 - shop.now, routeSeconds);
    expect(readStaff(shop, staff).workers[0]).toMatchObject({ status: "blocked", reason: expect.stringMatching(/wages/i) });
    expect(readStaff(shop, staff).workers[1]).toMatchObject({ status: "en-route", scheduled: false });
    expect(shop.cash).toBe(0);
    expect(readStaff(shop, staff).wagesPaid).toBe(0);
    expect(next.stage).toBe("dough");
    act(shop, next, "stretch");

    tickStaff(shop, staff, 8, routeSeconds);
    expect(order.stage).toBe("delivered");
    expect(shop.cash).toBe(shop.receipt!.total);
    expect(shop.delivered).toBe(6);
    expect(readStaff(shop, staff).workers[1]?.status).toBe("off-shift");
  });

  test("manual prep and pickup beat pending work without duplicate stock use, wages or payout", () => {
    const shop = establishedShop();
    const staff = createStaff();
    for (const id of ["mae-rill", "orin-bell"]) expect(hireStaff(shop, staff, id, ["opening"])).toBeNull();
    const order = offered(shop);
    act(shop, order, "accept");
    tickStaff(shop, staff, 1, routeSeconds);
    expect(readStaff(shop, staff).workers[0]?.job).toMatchObject({ action: "stretch", orderId: order.id });
    const dough = shop.stock.dough;
    act(shop, order, "stretch", "sauce", "top", "top", "load");
    tickStaff(shop, staff, 7, routeSeconds);
    expect(shop.stock.dough).toBe(dough - 1);
    act(shop, order, "pull", "box", "pickup");
    tickStaff(shop, staff, 1, routeSeconds);
    expect(readStaff(shop, staff).workers[1]?.job).toBeNull();
    expect(order.carrierId).toBe("manual");
    act(shop, order, "deliver");
    const paid = shop.cash;
    tickStaff(shop, staff, 60 - shop.now, routeSeconds);
    expect(shop.cash).toBe(paid - 380);
    expect(shop.delivered).toBe(6);
    expect(actShop(shop, "manual", { type: "deliver", orderId: order.id })).not.toBeNull();
    tickStaff(shop, staff, 0.5, routeSeconds);
    expect(shop.cash).toBe(paid - 380);
  });

  test("a driver declines an unavailable or late route without claiming its box", () => {
    const shop = establishedShop();
    const staff = createStaff();
    expect(hireStaff(shop, staff, "orin-bell", ["opening"])).toBeNull();
    const order = offered(shop);
    bake(shop, order);
    tickStaff(shop, staff, 1, () => null);
    expect(readStaff(shop, staff).workers[0]).toMatchObject({ status: "blocked", reason: expect.stringMatching(/no route/i) });
    tickStaff(shop, staff, 1, () => 600);
    expect(readStaff(shop, staff).workers[0]).toMatchObject({ status: "blocked", reason: expect.stringMatching(/not enough time/i) });
    expect(order).toMatchObject({ stage: "boxed", carrierId: null });
    act(shop, order, "pickup", "deliver");
    expect(shop.delivered).toBe(6);
  });
});
