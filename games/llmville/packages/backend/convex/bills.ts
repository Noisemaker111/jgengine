import { forEachOnlinePlayer } from "@jgengine/convex/server";
import { v } from "convex/values";
import {
  computeBillTotalDue,
  computeDailyBillSnapshot,
  computeDailyBills,
  decideBillAutoPay,
  nextDailyBillingPeriod,
  orderBillsForAutoPay,
  outstandingBill,
  shouldSpawnDailyBills,
} from "@llmville/game/economy/billing";
import { getDailyModifier, formatDailyMarketDateKey } from "@llmville/game/economy/dailyMarket";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { hostLeases } from "./computeLeaseState";
import { capacityHostOffers } from "./computeCapacityState";
import { computeEnergyAccount, meteredSlotKey } from "./computeEnergy";
import { getRackCoolingUnitDefinition } from "@llmville/game/infrastructure/catalog";
import { loadGlobalFrontierOffset } from "./dailyMarket";
import { ownedClaimCount } from "./datacenter";
import { getEditorAccess, getReadAccess } from "./permissions";
import { currencyBalance, deductCurrency } from "./currency";
import { trainingJobsForGame } from "./training";
import { gameRacks, rackSnapshots } from "./worldObjects";

const BILL_COLLECTION_LIMIT = 20;
const BILL_LIST_LIMIT = 50;
const RECENT_PAYMENT_LIMIT = 5;

function openBills(ctx: QueryCtx, gameId: Id<"games">, afterCreationTime?: number) {
  return ctx.db.query("bills").withIndex("by_game_id_and_paid_at", (q) => {
    const open = q.eq("gameId", gameId).eq("paidAt", undefined);
    return afterCreationTime === undefined ? open : open.gt("_creationTime", afterCreationTime);
  });
}

function billCalendar(game: Doc<"games">, now: number) {
  return { now, createdAt: game.createdAt, gameTimeScale: game.gameTimeScale, lastBilledGameDay: game.lastBilledGameDay };
}

async function dailyBillInputs(ctx: QueryCtx, game: Doc<"games">, now: number) {
  const gameId = game._id;
  const [racks, trainingJobs, models, hostedModels, datacenterClaims, leases, capacity, energy] = await Promise.all([
    gameRacks(ctx, game),
    trainingJobsForGame(ctx, game, now),
    ctx.db.query("models").withIndex("by_game_id", (q) => q.eq("gameId", gameId)).collect(),
    ctx.db.query("hostedModels").withIndex("by_game_id_and_active", (q) => q.eq("gameId", gameId).eq("active", true)).collect(),
    ownedClaimCount(ctx, gameId),
    hostLeases(ctx, game.createdBy, "active"),
    capacityHostOffers(ctx, game.createdBy),
    computeEnergyAccount(ctx, game.createdBy),
  ]);
  const hasActiveLegacyLease = leases.some(lease => lease.hostGameId === gameId &&
    lease.startsAt !== undefined && lease.startsAt <= now && lease.endsAt !== undefined && now < lease.endsAt);
  const reserved = new Set([
    ...(energy?.meteredSlots ?? []),
    ...capacity.filter(offer => offer.hostGameId === gameId).map(offer => meteredSlotKey(gameId, offer.rackId, offer.slotIndex)),
  ]);
  const snapshots = rackSnapshots(racks);
  const electricityRacks = reserved.size === 0 ? snapshots : snapshots.map(rack => rack.installedHardwareModuleIds === undefined ? rack : ({
    ...rack,
    installedHardwareModuleIds: rack.installedHardwareModuleIds.map((id, slot) =>
      reserved.has(meteredSlotKey(gameId, rack.rackId, slot)) ? null : id),
  }));
  const electricityCoolerOverheadKw = reserved.size === 0 ? undefined : snapshots.reduce((kw, rack, index) => {
    if (!rack.installedCoolerId) return kw;
    const installed = rack.installedHardwareModuleIds?.filter(Boolean).length ?? 0;
    const nonMarket = electricityRacks[index]?.installedHardwareModuleIds?.filter(Boolean).length ?? 0;
    return kw + getRackCoolingUnitDefinition(rack.installedCoolerId).powerOverheadKw * (installed === 0 ? 1 : nonMarket / installed);
  }, 0);
  return {
    ...billCalendar(game, now),
    racks: snapshots,
    electricityRacks,
    ...(electricityCoolerOverheadKw === undefined ? {} : { electricityCoolerOverheadKw }),
    meteredComputeCents: energy?.cents ?? 0,
    energy,
    hasActiveCompute:
      hasActiveLegacyLease || trainingJobs.length > 0 || models.some((m) => m.launchState === "serving") || hostedModels.length > 0,
    claimedCellCount: datacenterClaims,
  };
}

export async function trySpawnDailyBills(ctx: MutationCtx, gameId: Id<"games">, now = Date.now()): Promise<number> {
  const game = await ctx.db.get(gameId);
  if (!game || game.closingAt !== undefined || !shouldSpawnDailyBills(billCalendar(game, now))) return 0;

  const inputs = await dailyBillInputs(ctx, game, now);
  const decision = computeDailyBills(inputs);
  if (decision.kind === "skip") return 0;

  const meteredComputeCents = Math.floor(inputs.meteredComputeCents);
  await Promise.all(decision.bills.map((bill) => ctx.db.insert("bills", {
    gameId, ...bill, ...(bill.billType === "electricity" && meteredComputeCents > 0 ? { meteredComputeCents } : {}),
  })));
  if (inputs.energy) {
    await ctx.db.patch(inputs.energy._id, { cents: inputs.energy.cents - meteredComputeCents, meteredSlots: undefined });
  }
  await ctx.db.patch(game._id, { lastBilledGameDay: decision.gameDay, updatedAt: Date.now() });
  if (decision.bills.length > 0) await autoPayBillsForGame(ctx, gameId, now);
  return decision.bills.length;
}

async function payBill(
  ctx: MutationCtx,
  bill: Doc<"bills">,
  invoice: ReturnType<typeof outstandingBill>,
  now: number,
) {
  const payment = await deductCurrency(ctx, bill.gameId, "money", invoice.totalDue);
  if (!payment.success) return { paid: false, reason: payment.reason } as const;
  await ctx.db.patch(bill._id, { paidAt: now, isOverdue: false, lateFeeAccrued: invoice.lateFeeAccrued });
  return { paid: true, newBalance: payment.newBalance } as const;
}

async function updateOpenBill(ctx: MutationCtx, bill: Doc<"bills">, { lateFeeAccrued, isOverdue }: ReturnType<typeof outstandingBill>) {
  if (lateFeeAccrued !== bill.lateFeeAccrued || isOverdue !== bill.isOverdue) {
    await ctx.db.patch(bill._id, { lateFeeAccrued, isOverdue });
  }
}

/** Collect what the lab can afford and leave arrears open for voluntary recovery. */
export async function autoPayBillsForGame(
  ctx: MutationCtx,
  gameId: Id<"games">,
  now = Date.now(),
): Promise<{ paid: number; unpaid: number; overdue: number }> {
  const game = await ctx.db.get(gameId);
  if (!game || game.closingAt !== undefined) return { paid: 0, unpaid: 0, overdue: 0 };

  const after = game.billCollectionAfterCreationTime;
  const page = await openBills(ctx, gameId, after).take(BILL_COLLECTION_LIMIT + 1);
  const unpaidBills = orderBillsForAutoPay(page.slice(0, BILL_COLLECTION_LIMIT));
  const nextAfter = page.length > BILL_COLLECTION_LIMIT ? page[BILL_COLLECTION_LIMIT - 1]!._creationTime : undefined;
  if (nextAfter !== after) await ctx.db.patch(gameId, { billCollectionAfterCreationTime: nextAfter });

  let paid = 0;
  let overdue = 0;
  let money = unpaidBills.length > 0 ? await currencyBalance(ctx, game, "money") : 0;

  for (const bill of unpaidBills) {
    const decision = decideBillAutoPay({ bill, now, timeScale: game.gameTimeScale, money });
    if (decision.kind === "pay") {
      const payment = await payBill(ctx, bill, decision, now);
      if (payment.paid) {
        money = payment.newBalance;
        paid++;
        continue;
      }
    }
    await updateOpenBill(ctx, bill, decision);
    if (decision.isOverdue) overdue++;
  }
  return { paid, unpaid: unpaidBills.length - paid, overdue };
}

function unpaidReceipt(bill: Doc<"bills">, game: Doc<"games">, now: number) {
  return { ...bill, id: bill._id, type: bill.billType, category: bill.billCategory, ...outstandingBill(bill, now, game.gameTimeScale) };
}

export const list = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    if (!(await getReadAccess(ctx, args.gameId, undefined))) return [];
    const game = await ctx.db.get(args.gameId);
    if (!game) return [];
    const now = Date.now();
    return orderBillsForAutoPay(await openBills(ctx, args.gameId).take(BILL_LIST_LIMIT)).map((bill) => unpaidReceipt(bill, game, now));
  },
});

export const overview = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    if (!(await getReadAccess(ctx, args.gameId, undefined))?.canEdit) return null;
    const game = await ctx.db.get(args.gameId);
    if (!game) return null;
    const now = Date.now();
    const [rows, paid, inputs] = await Promise.all([
      openBills(ctx, args.gameId).take(BILL_LIST_LIMIT + 1),
      ctx.db.query("bills").withIndex("by_game_id_and_paid_at", (q) => q.eq("gameId", args.gameId).gt("paidAt", undefined))
        .order("desc").take(RECENT_PAYMENT_LIMIT),
      dailyBillInputs(ctx, game, now),
    ]);
    const unpaid = orderBillsForAutoPay(rows.slice(0, BILL_LIST_LIMIT)).map((bill) => unpaidReceipt(bill, game, now));
    const next = nextDailyBillingPeriod(inputs);
    const tariffAt = Math.max(now, next.startsAt);
    return {
      now,
      hasMoreOpenBills: rows.length > BILL_LIST_LIMIT,
      outstandingCount: unpaid.length,
      overdueCount: unpaid.filter((bill) => bill.isOverdue).length,
      outstandingTotal: unpaid.reduce((sum, bill) => sum + bill.totalDue, 0),
      unpaid,
      recentPayments: paid.flatMap((bill) => bill.paidAt === undefined ? [] : [{ ...bill, paidAt: bill.paidAt, totalPaid: computeBillTotalDue(bill) }]),
      forecast: { ...next, bills: computeDailyBillSnapshot({ ...inputs, now: tariffAt }, next.gameDay) },
    };
  },
});

export const spawnBillsForAllGames = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), nowMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scheduled: number; remaining: boolean }> => forEachOnlinePlayer(ctx, {
    batchSize: 25, groupBy: "homeGameId", handler: internal.bills.spawnBillsBatch, continuation: internal.bills.spawnBillsForAllGames, ...args,
  }),
});

export const spawnBillsBatch = internalMutation({
  args: { players: v.array(v.object({ serverId: v.string(), userId: v.string(), homeGameId: v.optional(v.string()) })), nowMs: v.number() },
  handler: async (ctx, args) => {
    // The scheduled timestamp filters presence. The live snapshot belongs to the period when it is read.
    const now = Date.now();
    let dailySpawned = 0;
    for (const homeGameId of new Set(args.players.map(player => player.homeGameId))) {
      const gameId = homeGameId ? ctx.db.normalizeId("games", homeGameId) : null;
      if (!gameId) continue;
      dailySpawned += await trySpawnDailyBills(ctx, gameId, now);
    }
    return { dailySpawned };
  },
});

export const autoPayBillsForAllGames = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), nowMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scheduled: number; remaining: boolean }> => forEachOnlinePlayer(ctx, {
    batchSize: 25, groupBy: "homeGameId", handler: internal.bills.autoPayBillsBatch, continuation: internal.bills.autoPayBillsForAllGames, ...args,
  }),
});

export const autoPayBillsBatch = internalMutation({
  args: { players: v.array(v.object({ serverId: v.string(), userId: v.string(), homeGameId: v.optional(v.string()) })), nowMs: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    let paid = 0;
    let unpaid = 0;
    let overdue = 0;
    for (const homeGameId of new Set(args.players.map(player => player.homeGameId))) {
      const gameId = homeGameId ? ctx.db.normalizeId("games", homeGameId) : null;
      if (!gameId) continue;
      const result = await autoPayBillsForGame(ctx, gameId, now);
      paid += result.paid;
      unpaid += result.unpaid;
      overdue += result.overdue;
    }
    return { paid, unpaid, overdue };
  },
});

/** Applies today's frontier_release jump once per UTC day. */
export const applyDailyFrontierRelease = internalMutation({
  args: { nowMs: v.optional(v.number()) },
  returns: v.object({
    applied: v.boolean(),
    frontierOffset: v.number(),
    jump: v.number(),
  }),
  handler: async (ctx, args) => {
    const nowMs = args.nowMs ?? Date.now();
    const modifier = getDailyModifier(new Date(nowMs));
    const today = formatDailyMarketDateKey(new Date(nowMs));

    if (modifier.type !== "frontier_release" || modifier.frontierJump <= 0) {
      const offset = await loadGlobalFrontierOffset(ctx);
      return { applied: false, frontierOffset: offset, jump: 0 };
    }

    const existing = await ctx.db.query("globalEconomy").first();
    if (existing?.lastFrontierReleaseDate === today) {
      return { applied: false, frontierOffset: existing!.frontierOffset, jump: 0 };
    }

    const nextOffset = (existing?.frontierOffset ?? 0) + modifier.frontierJump;
    const updatedAt = Date.now();

    if (existing) {
      await ctx.db.patch(existing._id, {
        frontierOffset: nextOffset,
        lastFrontierReleaseDate: today,
        updatedAt,
      });
    } else {
      await ctx.db.insert("globalEconomy", {
        frontierOffset: nextOffset,
        lastFrontierReleaseDate: today,
        updatedAt,
      });
    }

    return { applied: true, frontierOffset: nextOffset, jump: modifier.frontierJump };
  },
});

export const pay = mutation({
  args: { gameId: v.id("games"), billId: v.id("bills"), externalId: v.optional(v.string()), maxTotalDue: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const [owned, bill] = await Promise.all([getEditorAccess(ctx, args.gameId, args.externalId), ctx.db.get(args.billId)]);
    if (!bill) return { paid: false, reason: "Bill not found" };
    if (bill.gameId !== owned.game._id) return { paid: false, reason: "Bill does not belong to this game" };
    if (bill.paidAt !== undefined) return { paid: false, reason: "Bill already paid" };
    const now = Date.now();
    const invoice = outstandingBill(bill, now, owned.game.gameTimeScale);
    if (args.maxTotalDue !== undefined && (!Number.isFinite(args.maxTotalDue) || invoice.totalDue > args.maxTotalDue)) {
      await updateOpenBill(ctx, bill, invoice);
      return { paid: false, reason: "The total changed. Review the updated bill before paying." };
    }
    return payBill(ctx, bill, invoice, now);
  },
});
