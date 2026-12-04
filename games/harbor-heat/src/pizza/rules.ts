export const recipes = {
  margherita: { label: "Margherita", base: 1200, toppings: ["cheese", "basil"] },
  mushroom: { label: "Dock Mushroom", base: 1500, toppings: ["cheese", "mushroom"] },
  pepper: { label: "Pepper Wake", base: 1700, toppings: ["cheese", "pepperoni"] },
} as const;

export type RecipeId = keyof typeof recipes;
type Topping = (typeof recipes)[RecipeId]["toppings"][number];
type Ingredient = "dough" | "sauce" | Topping;
type Stock = Record<Ingredient, number>;

const routes = [
  { destinationId: "pizza-drop-boardwalk", recipeId: "margherita", seconds: 110 },
  { destinationId: "pizza-drop-pier", recipeId: "mushroom", seconds: 95 },
  { destinationId: "pizza-drop-market", recipeId: "pepper", seconds: 140 },
] as const;

export interface PizzaOrder {
  id: string;
  recipeId: RecipeId;
  destinationId: (typeof routes)[number]["destinationId"];
  seconds: number;
  stage: "offered" | "dough" | "sauce" | "toppings" | "oven" | "baked" | "boxed" | "carried" | "delivered" | "failed";
  deadline: number | null;
  toppings: Topping[];
  loadedAt: number | null;
  bakedAt: number | null;
  bake: number;
  carrierId: string | null;
  burned: boolean;
  consignment: boolean;
}

export interface Receipt {
  orderId: string;
  label: string;
  base: number;
  tip: number;
  deduction: number;
  total: number;
  quality: number;
  bake: number;
  match: number;
  heat: number;
  remaining: number;
  reason: string;
}

export interface ShopState {
  now: number;
  cash: number;
  stock: Stock;
  orders: PizzaOrder[];
  receipt: Receipt | null;
  delivered: number;
  rating: number;
  failed: number;
  reviews: number[];
  nextOrder: number;
  nextRoute: number;
  crewSeats?: number;
}

export type ShopAction =
  | { type: "accept" | "stretch" | "sauce" | "top" | "load" | "pull" | "box" | "pickup" | "deliver" | "remake"; orderId: string }
  | { type: "restock" }
  | { type: "rent" };

export const bakeWindow = { ready: 7, idealEnd: 11, burn: 15 } as const;
export const packPrice = 700;
export const scooterRental = 200;
export const recoveryDeduction = 450;
const startingStock: Stock = { dough: 4, sauce: 4, cheese: 4, basil: 4, mushroom: 4, pepperoni: 4 };
const ingredients = Object.keys(startingStock) as Ingredient[];

function terminal(order: PizzaOrder): boolean {
  return order.stage === "delivered" || order.stage === "failed";
}

function offer(state: ShopState, route: (typeof routes)[number], consignment = false): PizzaOrder {
  return {
    ...route,
    id: `pizza-${state.nextOrder++}`,
    stage: "offered",
    deadline: null,
    toppings: [],
    loadedAt: null,
    bakedAt: null,
    bake: 0,
    carrierId: null,
    burned: false,
    consignment,
  };
}

function refillOffers(state: ShopState): void {
  let open = state.orders.filter((order) => !terminal(order)).length;
  const slots = state.delivered === 0 ? 1 : (state.crewSeats ?? 1) + 1;
  while (open < slots) {
    const route = state.delivered === 0 ? routes[0] : routes[state.nextRoute++ % routes.length]!;
    state.orders.push(offer(state, route));
    open++;
  }
}

export function setShopCrewSize(state: ShopState, seats: number): void {
  state.crewSeats = Math.max(1, Math.min(4, seats));
  refillOffers(state);
}

export function createShop(): ShopState {
  const state: ShopState = {
    now: 0,
    cash: 3000,
    stock: { ...startingStock },
    orders: [],
    receipt: null,
    delivered: 0,
    rating: 5,
    failed: 0,
    reviews: [],
    nextOrder: 1,
    nextRoute: 1,
  };
  refillOffers(state);
  return state;
}

function remainingIngredients(order: PizzaOrder): readonly Ingredient[] {
  const { toppings } = recipes[order.recipeId];
  switch (order.stage) {
    case "dough": return ["dough", "sauce", ...toppings];
    case "sauce": return ["sauce", ...toppings];
    case "toppings": return toppings.slice(order.toppings.length);
    default: return [];
  }
}

function canMake(state: ShopState, order: PizzaOrder): boolean {
  const available = { ...state.stock };
  for (const other of state.orders) {
    if (other === order || other.consignment) continue;
    for (const ingredient of remainingIngredients(other)) available[ingredient]--;
  }
  const needed: Ingredient[] = ["dough", "sauce", ...recipes[order.recipeId].toppings];
  return needed.every((ingredient) => available[ingredient] > 0);
}

function settle(state: ShopState, order: PizzaOrder, expired: boolean): void {
  const recipe = recipes[order.recipeId];
  const remaining = Math.max(0, (order.deadline ?? state.now) - state.now);
  const bake = order.bake;
  const match = Math.round(30 * order.toppings.length / recipe.toppings.length);
  const at = expired ? order.deadline ?? state.now : state.now;
  const heat = order.bakedAt === null ? 0 : Math.max(0, 25 - Math.floor((at - order.bakedAt) / 4));
  const quality = bake + match + heat;
  const base = expired || quality < 45 ? 0 : quality < 70 ? Math.round(recipe.base * 0.75) : recipe.base;
  const tip = base === 0 ? 0 : Math.round(400 * (
    0.6 * (quality / 100 + heat / 25) / 2 + 0.4 * Math.min(1, remaining / 30)
  ));
  const deduction = order.consignment ? Math.min(base + tip, recoveryDeduction) : 0;
  const total = base + tip - deduction;
  const reason = expired ? "The delivery deadline passed."
    : quality < 45 ? "The customer refused a low-quality pie."
    : bake < 45 ? "Pull the next pie while the oven dial is in the bake window."
    : heat < 20 ? "The pie cooled in transit. Try a quicker route."
    : remaining < 30 ? "Deliver sooner to earn the full time tip."
    : "Well baked and delivered hot.";
  state.receipt = { orderId: order.id, label: recipe.label, base, tip, deduction, total, quality, bake, match, heat, remaining, reason };
  order.stage = base === 0 ? "failed" : "delivered";
  order.carrierId = null;
  state.cash += total;
  if (base === 0) state.failed++;
  else state.delivered++;
  state.reviews.push(base === 0 ? 1 : Math.max(1, quality / 20));
  if (state.reviews.length > 8) state.reviews.shift();
  state.rating = Math.round(state.reviews.reduce((sum, review) => sum + review, 0) / state.reviews.length * 10) / 10;
  state.orders = state.orders.filter((other) => other === order || !terminal(other));
  refillOffers(state);
}

export function tickShop(state: ShopState, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(state.now + seconds)) return;
  state.now += seconds;
  for (const order of state.orders) {
    const at = Math.min(state.now, order.deadline ?? state.now);
    if (order.stage === "oven" && order.loadedAt !== null && at >= order.loadedAt + bakeWindow.burn) order.burned = true;
  }
  const expiring = state.orders
    .filter((order) => !terminal(order) && order.deadline !== null && state.now > order.deadline)
    .sort((a, b) => (a.deadline ?? 0) - (b.deadline ?? 0));
  for (const order of expiring) settle(state, order, true);
}

export function actShop(state: ShopState, actorId: string, action: ShopAction): string | null {
  if (action.type === "rent") {
    if (state.cash < scooterRental) return "Scooter rental costs $2.";
    state.cash -= scooterRental;
    return null;
  }
  if (action.type === "restock") {
    if (state.cash >= packPrice) {
      if (state.stock.dough > 6) return "The pantry has room for at most eight dough pucks.";
      state.cash -= packPrice;
      for (const ingredient of ingredients) state.stock[ingredient] = Math.min(8, state.stock[ingredient] + 2);
      return null;
    }
    if (state.orders.some((order) => !terminal(order) && (order.consignment || (order.stage !== "offered" && !order.burned) || canMake(state, order)))) {
      return "A supply pack costs $7. Use the pie or stock you already have.";
    }
    const burntOrder = state.orders.find((order) => order.stage === "oven" && order.burned);
    if (burntOrder) {
      burntOrder.consignment = true;
      return null;
    }
    const index = state.orders.findIndex((order) => order.stage === "offered");
    if (index < 0) return "No room for the recovery ticket.";
    state.orders[index] = offer(state, routes[0], true);
    return null;
  }

  const order = state.orders.find((candidate) => candidate.id === action.orderId);
  if (!order || terminal(order)) return "That ticket is no longer open.";
  switch (action.type) {
    case "accept":
      if (order.stage !== "offered") return "That ticket is already in progress.";
      if (!order.consignment && !canMake(state, order)) return "Not enough ingredients. Visit the supply vendor.";
      order.deadline = state.now + order.seconds;
      order.stage = "dough";
      return null;
    case "stretch":
      if (order.stage !== "dough") return "Accept a ticket before stretching its dough.";
      if (!order.consignment) state.stock.dough--;
      order.stage = "sauce";
      return null;
    case "sauce":
      if (order.stage !== "sauce") return "Stretch the dough before adding sauce.";
      if (!order.consignment) state.stock.sauce--;
      order.stage = "toppings";
      return null;
    case "top": {
      if (order.stage !== "toppings") return "Add sauce before topping the pie.";
      const topping = recipes[order.recipeId].toppings[order.toppings.length];
      if (!topping) return "The toppings are complete. Load the oven.";
      if (!order.consignment) state.stock[topping]--;
      order.toppings.push(topping);
      return null;
    }
    case "load":
      if (order.stage !== "toppings" || order.toppings.length !== recipes[order.recipeId].toppings.length)
        return "Finish the recipe before loading the oven.";
      if (state.orders.some((other) => other.stage === "oven" && !other.burned)) return "The oven already holds a pie.";
      order.loadedAt = state.now;
      order.stage = "oven";
      return null;
    case "pull": {
      if (order.stage !== "oven" || order.loadedAt === null) return "Load the pie into the oven first.";
      if (order.burned) return "That pie burned. Remake it before the ticket expires.";
      const elapsed = state.now - order.loadedAt;
      if (state.now < order.loadedAt + bakeWindow.ready) return "Too early. Wait until the oven reaches the bake window.";
      order.bake = state.now <= order.loadedAt + bakeWindow.idealEnd ? 45 : 45 - Math.ceil(elapsed - bakeWindow.idealEnd) * 10;
      order.bakedAt = state.now;
      order.stage = "baked";
      return null;
    }
    case "box":
      if (order.stage !== "baked") return "Pull the baked pie before boxing.";
      order.stage = "boxed";
      return null;
    case "pickup":
      if (order.stage !== "boxed") return "Only an unclaimed boxed pie can be picked up.";
      order.carrierId = actorId;
      order.stage = "carried";
      return null;
    case "deliver":
      if (order.stage !== "carried" || order.carrierId !== actorId) return "The courier carrying this pie must deliver it.";
      settle(state, order, false);
      return null;
    case "remake":
      if (order.stage !== "oven" || !order.burned) return "Only a burned pie needs a remake.";
      if (!order.consignment && !canMake(state, order)) return "Not enough ingredients for a remake. Visit the supply vendor.";
      order.stage = "dough";
      order.toppings = [];
      order.loadedAt = null;
      order.burned = false;
      return null;
  }
}
