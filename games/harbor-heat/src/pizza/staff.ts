import { actShop, bakeWindow, recipes, tickShop, type PizzaOrder, type ShopAction, type ShopState } from "./rules";

export const staffBlocks = ["opening", "rush", "close"] as const;
export type StaffBlock = (typeof staffBlocks)[number];
const minuteSeconds = 60;
const blockMinutes = 2;
const blockSeconds = blockMinutes * minuteSeconds;

export const staffCandidates = [
  { id: "inez-sill", name: "Inez Sill", role: "cashier", skill: 1, speed: 100, reliability: 90, hireCost: 450, wage: 120, unlockSales: 5 },
  { id: "mae-rill", name: "Mae Rill", role: "cook", skill: 1, speed: 100, reliability: 90, hireCost: 700, wage: 180, unlockSales: 5 },
  { id: "orin-bell", name: "Orin Bell", role: "driver", skill: 1, speed: 100, reliability: 90, hireCost: 750, wage: 200, unlockSales: 5 },
  { id: "tali-stave", name: "Tali Stave", role: "cashier", skill: 2, speed: 125, reliability: 100, hireCost: 650, wage: 156, unlockSales: 12 },
  { id: "vesper-rye", name: "Vesper Rye", role: "cook", skill: 2, speed: 125, reliability: 100, hireCost: 950, wage: 234, unlockSales: 12 },
  { id: "jory-quill", name: "Jory Quill", role: "driver", skill: 2, speed: 125, reliability: 100, hireCost: 1050, wage: 260, unlockSales: 12 },
] as const;

type Candidate = (typeof staffCandidates)[number];
export type StaffCandidateId = Candidate["id"];
type OrderStep = Extract<ShopAction, { orderId: string }>["type"];
type CounterStep = Exclude<OrderStep, "pickup" | "deliver">;
export type StaffRouteSeconds = (destinationId: PizzaOrder["destinationId"]) => number | null;
type StaffStatus = "off-shift" | "idle" | "working" | "blocked" | "en-route";

interface Work {
  orderId: string;
  startedAt: number;
  readyAt: number;
}

type StaffJob = Work & (
  | { action: CounterStep; toppings: number }
  | { action: "deliver"; destinationId: PizzaOrder["destinationId"] }
);

interface Worker {
  candidateId: StaffCandidateId;
  blocks: StaffBlock[];
  job: StaffJob | null;
  completed: number;
  wagesPaid: number;
  onPayroll: boolean;
  status: StaffStatus;
  reason: string;
}

export interface StaffRoster {
  workers: Worker[];
}

export function createStaff(): StaffRoster {
  return { workers: [] };
}

function blockAt(now: number): StaffBlock {
  return staffBlocks[Math.floor(now / blockSeconds) % staffBlocks.length]!;
}

function candidateFor(id: StaffCandidateId): Candidate {
  return staffCandidates.find((candidate) => candidate.id === id)!;
}

function skillFor(candidate: Candidate, worker: Worker): number {
  return Math.min(3, candidate.skill + Math.floor(worker.completed / 5));
}

function hireLock(shop: ShopState, staff: StaffRoster, candidate: Candidate): string | null {
  if (staff.workers.some((worker) => worker.candidateId === candidate.id)) return "Already hired.";
  if (shop.delivered < candidate.unlockSales) return `Unlocks after ${candidate.unlockSales} paid deliveries.`;
  if (shop.cash < candidate.hireCost + candidate.wage * blockMinutes) return "Not enough cash for hire and one block of wages.";
  return null;
}

function validBlocks(blocks: readonly StaffBlock[]): boolean {
  return blocks.every((block) => staffBlocks.includes(block)) && new Set(blocks).size === blocks.length;
}

export function hireStaff(shop: ShopState, staff: StaffRoster, candidateId: string, blocks: readonly StaffBlock[]): string | null {
  const candidate = staffCandidates.find(({ id }) => id === candidateId);
  if (!candidate) return "Unknown candidate.";
  const lock = hireLock(shop, staff, candidate);
  if (lock) return lock;
  if (!blocks.length || !validBlocks(blocks)) return "Choose one or more different shift blocks.";
  if (shop.cash < candidate.hireCost + candidate.wage * blockMinutes * blocks.length) return "Not enough cash for hire and the scheduled wages.";
  shop.cash -= candidate.hireCost;
  const scheduled = blocks.includes(blockAt(shop.now));
  staff.workers.push({
    candidateId: candidate.id, blocks: [...blocks], job: null, completed: 0, wagesPaid: 0, onPayroll: false,
    status: scheduled ? "idle" : "off-shift", reason: scheduled ? "Waiting for work." : "Not scheduled this block.",
  });
  return null;
}

export function scheduleStaff(staff: StaffRoster, candidateId: string, blocks: readonly StaffBlock[]): string | null {
  const worker = staff.workers.find((entry) => entry.candidateId === candidateId);
  if (!worker) return "Hire this candidate first.";
  if (!validBlocks(blocks)) return "Choose different shift blocks.";
  worker.blocks = [...blocks];
  return null;
}

export function readStaff(shop: ShopState, staff: StaffRoster) {
  const block = blockAt(shop.now);
  return {
    block,
    blockRemaining: blockSeconds - shop.now % blockSeconds,
    wagesPaid: staff.workers.reduce((total, worker) => total + worker.wagesPaid, 0),
    candidates: staffCandidates.map((candidate) => ({ ...candidate, lockReason: hireLock(shop, staff, candidate) })),
    workers: staff.workers.map((worker) => {
      const candidate = candidateFor(worker.candidateId);
      const scheduled = worker.blocks.includes(block);
      const finishingTrip = worker.job?.action === "deliver";
      return {
        ...candidate, skill: skillFor(candidate, worker), actorId: `staff:${candidate.id}`,
        blocks: [...worker.blocks], scheduled, completed: worker.completed, wagesPaid: worker.wagesPaid,
        status: !scheduled && !finishingTrip ? "off-shift" as const : worker.status,
        reason: !scheduled && !finishingTrip ? "Not scheduled this block." : worker.reason,
        job: worker.job && (scheduled || finishingTrip) ? { ...worker.job } : null,
      };
    }),
  };
}

function setStatus(worker: Worker, status: StaffStatus, reason: string): void {
  worker.status = status;
  worker.reason = reason;
}

function kitchenStep(order: PizzaOrder): CounterStep | null {
  switch (order.stage) {
    case "dough": return "stretch";
    case "sauce": return "sauce";
    case "toppings": return order.toppings.length < recipes[order.recipeId].toppings.length ? "top" : "load";
    case "oven": return order.burned ? "remake" : "pull";
    case "baked": return "box";
    default: return null;
  }
}

function beginWork(shop: ShopState, staff: StaffRoster, worker: Worker, candidate: Candidate, routeSeconds: StaffRouteSeconds): void {
  const available = shop.orders.filter((order) => !staff.workers.some((other) => other.job?.orderId === order.id));
  const skill = skillFor(candidate, worker);
  const actorId = `staff:${candidate.id}`;
  if (candidate.role === "driver") {
    let blocked: string | null = null;
    for (const order of available) {
      if (order.stage !== "boxed") continue;
      const route = routeSeconds(order.destinationId);
      if (route === null || !Number.isFinite(route) || route <= 0) {
        blocked = "No route to this customer.";
        continue;
      }
      const speed = candidate.speed + (skill - candidate.skill) * 5;
      const travel = Math.max(1, Math.ceil(route * 100 / speed + (100 - candidate.reliability) / 10));
      const readyAt = shop.now + travel;
      if (order.deadline === null || readyAt > order.deadline) {
        blocked = "Not enough time to reach this customer.";
        continue;
      }
      const refusal = actShop(shop, actorId, { type: "pickup", orderId: order.id });
      if (refusal) {
        blocked = refusal;
        continue;
      }
      worker.job = { action: "deliver", orderId: order.id, destinationId: order.destinationId, startedAt: shop.now, readyAt };
      setStatus(worker, "en-route", "Delivering a boxed pie.");
      return;
    }
    setStatus(worker, blocked ? "blocked" : "idle", blocked ?? "Waiting for a boxed pie.");
    return;
  }

  let order: PizzaOrder | undefined;
  let action: CounterStep | null = null;
  if (candidate.role === "cashier") {
    order = available.find((ticket) => ticket.stage === "baked") ?? available.find((ticket) => ticket.stage === "offered");
    if (order) action = order.stage === "offered" ? "accept" : "box";
    else setStatus(worker, "idle", "Waiting for an offer or baked pie.");
  } else {
    const ovenBusy = shop.orders.some((ticket) => ticket.stage === "oven" && !ticket.burned);
    order = available.find((ticket) => ticket.stage === "oven" && !ticket.burned && ticket.loadedAt !== null
      && shop.now >= ticket.loadedAt + bakeWindow.ready + Math.max(0, 2 - skill));
    order ??= available.find((ticket) => ticket.stage === "baked");
    order ??= available.find((ticket) => {
      const step = kitchenStep(ticket);
      return step !== null && step !== "pull" && (step !== "load" || !ovenBusy);
    });
    if (order) action = kitchenStep(order);
    else if (available.some((ticket) => kitchenStep(ticket) === "load")) setStatus(worker, "blocked", "Oven occupied; prepped pie is waiting.");
    else if (ovenBusy) setStatus(worker, "idle", "Waiting for the bake window.");
    else setStatus(worker, "idle", "Waiting for an accepted ticket.");
  }
  if (!order || !action) return;

  const base = action === "pull" ? 1 : action === "box" && candidate.role === "cashier" ? 5 : 3;
  const duration = action === "pull" ? 1 : Math.max(1, Math.ceil(base * 100 / candidate.speed + (100 - candidate.reliability) / 20) - (skill === 3 ? 1 : 0));
  worker.job = { action, orderId: order.id, toppings: order.toppings.length, startedAt: shop.now, readyAt: shop.now + duration };
  setStatus(worker, "working", `Working on ${action}.`);
}

function workSecond(shop: ShopState, staff: StaffRoster, routeSeconds: StaffRouteSeconds): void {
  for (const worker of staff.workers) {
    const job = worker.job;
    if (job?.action !== "deliver") continue;
    const order = shop.orders.find((ticket) => ticket.id === job.orderId);
    const actorId = `staff:${worker.candidateId}`;
    if (order?.stage === "carried" && order.carrierId === actorId) {
      if (shop.now < job.readyAt) continue;
      if (actShop(shop, actorId, { type: "deliver", orderId: job.orderId }) === null) worker.completed++;
    }
    worker.job = null;
  }

  let budget = shop.cash;
  const block = blockAt(shop.now);
  for (const worker of staff.workers) {
    const candidate = candidateFor(worker.candidateId);
    const scheduled = worker.blocks.includes(block);
    const funded = budget >= candidate.wage;
    if (funded && (scheduled || worker.onPayroll)) budget -= candidate.wage;
    const job = worker.job;
    if (job?.action === "deliver") continue;
    if (!scheduled || !funded) {
      worker.job = null;
      setStatus(worker, scheduled ? "blocked" : "off-shift", scheduled ? "Not enough cash for wages." : "Not scheduled this block.");
      continue;
    }
    if (job) {
      const order = shop.orders.find((ticket) => ticket.id === job.orderId);
      const step = job.action === "accept" ? (order?.stage === "offered" ? "accept" : null) : order && kitchenStep(order);
      if (step === job.action && order?.toppings.length === job.toppings) {
        if (shop.now < job.readyAt) continue;
        const refusal = actShop(shop, `staff:${candidate.id}`, { type: job.action, orderId: job.orderId });
        worker.job = null;
        if (refusal) {
          setStatus(worker, "blocked", refusal);
          continue;
        }
        if (job.action === "accept" || job.action === "box") worker.completed++;
        setStatus(worker, "idle", "Ready for the next task.");
        continue;
      }
      worker.job = null;
    }
    beginWork(shop, staff, worker, candidate, routeSeconds);
  }
}

export function tickStaff(shop: ShopState, staff: StaffRoster, seconds: number, routeSeconds: StaffRouteSeconds): void {
  const end = shop.now + seconds;
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isSafeInteger(Math.ceil(end))) return;
  if (!staff.workers.length) {
    tickShop(shop, seconds);
    return;
  }

  while (shop.now < end) {
    const block = blockAt(shop.now);
    for (const worker of staff.workers) if (worker.blocks.includes(block)) worker.onPayroll = true;
    const nextSecond = Math.floor(shop.now) + 1;
    tickShop(shop, Math.min(end, nextSecond) - shop.now);
    if (shop.now < nextSecond) break;
    if (nextSecond % minuteSeconds === 0) {
      for (const worker of staff.workers) {
        const { wage } = candidateFor(worker.candidateId);
        if (worker.onPayroll && shop.cash >= wage) {
          shop.cash -= wage;
          worker.wagesPaid += wage;
        }
        worker.onPayroll = false;
      }
    }
    workSecond(shop, staff, routeSeconds);
  }
}
