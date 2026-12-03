import {
  computeGameDay,
  DEFAULT_TIME_SCALE,
  getScaledElapsedMs,
  sanitizeGameTimeScale,
  SECONDS_PER_GAME_DAY,
} from "@jgengine/core/time/gameClock";
import { createPacedSchedule } from "@jgengine/core/time/pacedSchedule";
import {
  computeBillDueAt,
  COOLANT_RATE_PER_KW,
  ELECTRICITY_RATE_PER_KW,
} from "@llmville/game/economy/billingRates";
import { CELL_RENT_PER_GAME_DAY, cellRentForCount } from "@llmville/game/datacenter/claims";
import { getDailyModifier } from "@llmville/game/economy/dailyMarket";
import type { BillType } from "@llmville/game/economy/events";
import { computeRackHardwareStats } from "@llmville/game/infrastructure/infrastructure";
import {
  rackThermalInputs,
  type RackSnapshot,
} from "@llmville/game/infrastructure/infrastructure";
import {
  getInstalledRackCoolingWaterConsumption,
  getRackCoolerOverheadKw,
} from "@llmville/game/infrastructure/infrastructure";

export const GRACE_PERIOD_DAYS = 5;
export const MAX_LATE_FEE_DAYS = 5;

export const APR_RATES: Record<BillType, number> = {
  electricity: 0.08,
  water: 0.06,
  rent: 0.12,
};

export interface DailyBillRow {
  billType: BillType;
  billCategory: "daily";
  description: string;
  amount: number;
  dueAt: number;
  gracePeriodDays: number;
  aprRate: number;
  lateFeeAccrued: number;
  isOverdue: boolean;
  billingPeriod: string;
  createdAt: number;
}

interface BillCalendar {
  now: number;
  createdAt: number;
  gameTimeScale: number | null | undefined;
  lastBilledGameDay: number | undefined;
}

export interface DailyBillsInputs extends BillCalendar {
  racks: readonly RackSnapshot[];
  electricityRacks?: readonly RackSnapshot[];
  electricityCoolerOverheadKw?: number;
  meteredComputeCents?: number;
  hasActiveCompute: boolean;
  claimedCellCount: number;
}

export type DailyBillsDecision =
  | { kind: "skip" }
  | { kind: "spawn"; gameDay: number; bills: DailyBillRow[] };

/** Bill once per game day (24 game hours). Skips the creation day and already-billed days. */
export function shouldSpawnDailyBills(args: BillCalendar): boolean {
  const timeScale = args.gameTimeScale ?? DEFAULT_TIME_SCALE;
  const createdGameDay = computeGameDay(args.createdAt, args.createdAt, timeScale);
  const billedThrough = Math.floor(Math.max(args.lastBilledGameDay ?? -1, createdGameDay));
  const billingDays = createPacedSchedule({ firstAt: SECONDS_PER_GAME_DAY, every: SECONDS_PER_GAME_DAY }, () => 0, { maxPerTick: 1 });
  billingDays.restore({ nextAt: (billedThrough + 1) * SECONDS_PER_GAME_DAY, fired: billedThrough, pausedAt: null });
  return billingDays.due(getScaledElapsedMs(args.createdAt, args.now, timeScale) / 1000).length > 0;
}

export function computeDailyBills(inputs: DailyBillsInputs): DailyBillsDecision {
  if (!shouldSpawnDailyBills(inputs)) return { kind: "skip" };
  const gameDay = computeGameDay(inputs.createdAt, inputs.now, inputs.gameTimeScale);
  return { kind: "spawn", gameDay, bills: computeDailyBillSnapshot(inputs, gameDay) };
}

export function nextDailyBillingPeriod(inputs: BillCalendar): { gameDay: number; startsAt: number; periodMs: number } {
  const currentDay = computeGameDay(inputs.createdAt, inputs.now, inputs.gameTimeScale);
  const gameDay = Math.max(currentDay, Math.floor(inputs.lastBilledGameDay ?? 0) + 1, 1);
  const periodMs = gameDayMs(inputs.gameTimeScale);
  return { gameDay, startsAt: inputs.createdAt + gameDay * periodMs, periodMs };
}

export function computeDailyBillSnapshot(inputs: DailyBillsInputs, gameDay: number): DailyBillRow[] {
  const electricityRacks = inputs.electricityRacks ?? inputs.racks;
  const hw = computeRackHardwareStats(electricityRacks);
  const dueAt = computeBillDueAt(inputs.now, inputs.gameTimeScale, GRACE_PERIOD_DAYS);
  const bills: DailyBillRow[] = [];

  const addBill = (type: BillType, desc: string, amt: number) => {
    bills.push({
      billType: type,
      billCategory: "daily",
      description: desc,
      amount: Math.max(type === "water" ? 5 : type === "electricity" ? 10 : 1, Math.floor(amt)),
      dueAt,
      gracePeriodDays: GRACE_PERIOD_DAYS,
      aprRate: APR_RATES[type],
      lateFeeAccrued: 0,
      isOverdue: false,
      billingPeriod: `Game day ${gameDay}`,
      createdAt: inputs.now,
    });
  };

  const coolingInputs = rackThermalInputs(inputs.racks);
  const coolingOverheadKw = inputs.electricityCoolerOverheadKw ?? getRackCoolerOverheadKw(rackThermalInputs(electricityRacks));
  const kW = hw.totalPowerDrawWatts / 1000 + coolingOverheadKw;
  const electricityRate = ELECTRICITY_RATE_PER_KW * getDailyModifier(new Date(inputs.now)).electricityMult;
  if (kW > 0 && inputs.hasActiveCompute) {
    addBill(
      "electricity",
      `Electricity: ${kW.toFixed(3)} kW × $${Math.round(electricityRate * 100) / 100}/kW`,
      kW * electricityRate,
    );
  }

  const meteredCents = Math.floor(inputs.meteredComputeCents ?? 0);
  if (meteredCents > 0) {
    const electricity = bills.find(bill => bill.billType === "electricity");
    if (electricity) {
      electricity.amount += meteredCents / 100;
      electricity.description += "; includes metered GPU exchange work";
    } else {
      bills.push({
        billType: "electricity", billCategory: "daily", description: "Electricity: metered GPU exchange work",
        amount: meteredCents / 100, dueAt, gracePeriodDays: GRACE_PERIOD_DAYS, aprRate: APR_RATES.electricity,
        lateFeeAccrued: 0, isOverdue: false, billingPeriod: `Game day ${gameDay}`, createdAt: inputs.now,
      });
    }
  }

  // Water bill only from cooling units that declare waterConsumption > 0 (bad water tiers + high-demand best tier).
  const waterUnits = getInstalledRackCoolingWaterConsumption(coolingInputs);
  if (waterUnits > 0) addBill("water", `Water: ${waterUnits} cooling units × $${COOLANT_RATE_PER_KW}/unit`, waterUnits * COOLANT_RATE_PER_KW);

  if (inputs.claimedCellCount > 0) {
    addBill(
      "rent",
      `Rent: ${inputs.claimedCellCount} cells × $${CELL_RENT_PER_GAME_DAY}/cell`,
      cellRentForCount(inputs.claimedCellCount),
    );
  }

  return bills;
}

export function computeBillTotalDue(bill: { amount: number; lateFeeAccrued: number }): number {
  return Math.round((bill.amount + bill.lateFeeAccrued) * 100) / 100;
}

function gameDayMs(timeScale: number | null | undefined): number {
  return (SECONDS_PER_GAME_DAY * 1000) / sanitizeGameTimeScale(timeScale);
}

export function isBillOverdue(bill: { dueAt: number }, now: number): boolean {
  return now > bill.dueAt;
}

export function gameDaysOverdue(
  bill: { dueAt: number },
  now: number,
  timeScale: number | null | undefined,
): number {
  return Math.max(0, (now - bill.dueAt) / gameDayMs(timeScale));
}

/** Late fees use the original invoice amount, never a previous fee. Already assessed fees are retained. */
export function computeBillLateFee(
  bill: { amount: number; aprRate: number; dueAt: number; lateFeeAccrued?: number },
  now: number,
  timeScale: number | null | undefined,
): number {
  const days = Math.min(MAX_LATE_FEE_DAYS, gameDaysOverdue(bill, now, timeScale));
  return Math.max(bill.lateFeeAccrued ?? 0, Math.round(bill.amount * bill.aprRate * days * 100) / 100);
}

export function outstandingBill(
  bill: { amount: number; aprRate: number; dueAt: number; lateFeeAccrued?: number },
  now: number,
  timeScale: number | null | undefined,
) {
  const lateFeeAccrued = computeBillLateFee(bill, now, timeScale);
  return {
    totalDue: computeBillTotalDue({ amount: bill.amount, lateFeeAccrued }),
    lateFeeAccrued,
    isOverdue: isBillOverdue(bill, now),
  };
}

/** Collection can transfer cash or leave the invoice open. It never changes a lab's assets. */
export function decideBillAutoPay(input: {
  bill: Parameters<typeof outstandingBill>[0];
  now: number;
  timeScale: number | null | undefined;
  money: number;
}) {
  const invoice = outstandingBill(input.bill, input.now, input.timeScale);
  const kind = input.money >= invoice.totalDue ? "pay" : invoice.isOverdue ? "past_due" : "defer";
  return { kind, ...invoice } as const;
}

/** Oldest-first; unpayable bills are deferred with late fees, not fatal on their own. */
export function orderBillsForAutoPay<T extends { paidAt?: number; createdAt: number }>(
  bills: readonly T[],
): T[] {
  return bills.filter((bill) => bill.paidAt === undefined).sort((a, b) => a.createdAt - b.createdAt);
}
