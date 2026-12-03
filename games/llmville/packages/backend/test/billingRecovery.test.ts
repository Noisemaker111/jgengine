import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { convexTest } from "convex-test";
import { GRACE_PERIOD_DAYS, MAX_LATE_FEE_DAYS } from "@llmville/game/economy/billing";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { hardwareResaleValue } from "@llmville/game/store/resale";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const { seedOwnerEconomy } = await import("../convex/currency");
const { grantTerritoryCells, ownedClaimCount } = await import("../convex/datacenter");
const { authComponent } = await import("../convex/auth");

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map((path) => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

const createdAt = Date.UTC(2026, 10, 19, 12);
const gameDayMs = 3_600_000;

function fixture() {
  setSystemTime(new Date(createdAt));
  const t = convexTest(schema, modules);
  const batchArgs = (gameId: Id<"games">, nowMs = Date.now()) => ({
    players: [{ serverId: "server", userId: "owner", homeGameId: gameId }],
    nowMs,
  });
  return {
    t,
    async lab(userId: string) {
      const player = t.withIdentity({ subject: userId, name: userId });
      await player.mutation(api.user.createOrUpdate, { displayName: userId });
      const { gameId } = await player.mutation(api.world.bootstrapWorld, { displayName: userId });
      const { serverId } = (await player.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: userId })) as { serverId: string };
      return {
        player, gameId,
        state: async () => (await player.query(api.world.state, { gameId })).game!,
        scene: () => player.query(api.world.scene, { gameId }),
        bills: async () => (await player.query(api.bills.overview, { gameId }))!,
        spawn: (scheduledAt?: number) => t.mutation(internal.bills.spawnBillsBatch, batchArgs(gameId, scheduledAt)),
        collect: () => t.mutation(internal.bills.autoPayBillsBatch, batchArgs(gameId)),
        serveTick: () => t.mutation(internal.serving.tickServingIncomeBatch, {
          nowMs: Date.now(),
          players: [{ serverId, userId, homeGameId: gameId }],
        }),
      };
    },
    debt: (gameId: Id<"games">, amount: number, dueAt: number) => t.run((ctx) => ctx.db.insert("bills", {
      gameId, billType: "rent", billCategory: "daily", description: "Legacy datacenter rent", billingPeriod: "Nov 19, 2026",
      amount, dueAt, gracePeriodDays: GRACE_PERIOD_DAYS, aprRate: 0.1, lateFeeAccrued: 0, isOverdue: false, createdAt,
    })),
  };
}

afterEach(() => setSystemTime());

test("one billed period on reconnect, no missed-day backfill or repeated wallet debits", async () => {
  const { t, lab } = fixture();
  const owner = await lab("period-owner");
  await t.run(async (ctx) => {
    expect(await grantTerritoryCells(ctx, "period-owner", [{ cx: 20, cz: 20 }], true)).toMatchObject({ ok: true });
  });
  const start = (await owner.state()).money;
  expect((await owner.bills()).forecast).toMatchObject({ gameDay: 1, startsAt: createdAt + gameDayMs, bills: [{ amount: 2 }] });
  setSystemTime(new Date(createdAt + gameDayMs - 1));
  expect(await owner.spawn()).toEqual({ dailySpawned: 0 });

  setSystemTime(new Date(createdAt + gameDayMs));
  const firstTwo = await Promise.all([owner.spawn(), owner.spawn()]);
  expect(firstTwo.map((result) => result.dailySpawned).sort()).toEqual([0, 1]);
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 0, overdue: 0 });
  expect((await owner.state()).money).toBe(start - 2);
  expect(await owner.bills()).toMatchObject({ recentPayments: [{ billingPeriod: "Game day 1", totalPaid: 2 }] });

  setSystemTime(new Date(createdAt + 8 * gameDayMs + 900));
  expect((await owner.bills()).forecast).toMatchObject({ gameDay: 8, startsAt: createdAt + 8 * gameDayMs });
  expect(await owner.spawn(createdAt + 2 * gameDayMs)).toEqual({ dailySpawned: 1 });
  expect(await owner.spawn()).toEqual({ dailySpawned: 0 });
  expect((await owner.state()).money).toBe(start - 4);
  expect(await owner.bills()).toMatchObject({
    outstandingCount: 0,
    recentPayments: [{ billingPeriod: "Game day 8", totalPaid: 2 }, { billingPeriod: "Game day 1", totalPaid: 2 }],
    forecast: { gameDay: 9, startsAt: createdAt + 9 * gameDayMs },
  });
});

test("auto-pay settles exactly the remaining wallet and leaves a single receipt", async () => {
  const { t, lab, debt } = fixture();
  const ownerId = "exact-debt-owner";
  const owner = await lab(ownerId);
  const billId = await debt(owner.gameId, 100, createdAt - gameDayMs);
  await t.run((ctx) => seedOwnerEconomy(ctx, ownerId, { money: 109.99, data: 0 }));
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 1, overdue: 1 });
  expect((await owner.state()).money).toBe(109.99);

  await t.run((ctx) => seedOwnerEconomy(ctx, ownerId, { money: 110, data: 0 }));
  expect(await owner.collect()).toEqual({ paid: 1, unpaid: 0, overdue: 0 });
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 0, overdue: 0 });
  expect((await owner.state()).money).toBe(0);
  expect(await owner.bills()).toMatchObject({ outstandingCount: 0, recentPayments: [{ _id: billId, totalPaid: 110 }] });
});

test("arrears preserve the lab and its neighbors; the player can reduce future costs and sell one item", async () => {
  const { t, lab, debt } = fixture();
  const ownerId = "arrears-owner";
  const owner = await lab(ownerId);
  const neighbor = await lab("neighbor");
  const { player, gameId } = owner;
  expect(await player.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await player.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  expect(await player.mutation(api.store.buy, { gameId, itemId: "gpu_1", quantity: 2 })).toMatchObject({ ok: true });
  expect(await player.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  const rackId = (await owner.scene()).racks[0]!.id;
  expect(await player.mutation(api.rack.moveHardware, { gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 } })).toEqual({ moved: true });
  const modelId = await t.run(async (ctx) => {
    await seedOwnerEconomy(ctx, ownerId, { money: 0, data: 17 });
    expect(await grantTerritoryCells(ctx, "neighbor", [{ cx: 23, cz: 13 }], true)).toMatchObject({ ok: true });
    return ctx.db.insert("models", {
      gameId, name: "My saved model", qualityTier: "common", moneyPerToken: 0.06, tokensPerSecond: 6, tokensPerToken: 1,
      paramsB: 2, benchmarkScore: 62, launchState: "serving", isRevealed: true, createdAt, updatedAt: createdAt,
    });
  });
  const smallBill = await debt(gameId, 4, createdAt + GRACE_PERIOD_DAYS * gameDayMs);
  await debt(gameId, 500, createdAt + GRACE_PERIOD_DAYS * gameDayMs);
  const neighborBill = await debt(neighbor.gameId, 7, createdAt + GRACE_PERIOD_DAYS * gameDayMs);
  const before = await owner.state();
  const beforeScene = await owner.scene();
  const neighborBefore = await neighbor.state();
  const claimsBefore = await t.run((ctx) => ownedClaimCount(ctx, gameId));
  expect((await owner.bills()).forecast.bills).toEqual(expect.arrayContaining([expect.objectContaining({ billType: "electricity" })]));

  setSystemTime(new Date(createdAt + GRACE_PERIOD_DAYS * gameDayMs + 1));
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 2, overdue: 2 });
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 2, overdue: 2 });
  const after = await owner.state();
  expect(after.money).toBe(0);
  expect(after.dataTokens).toBe(before.dataTokens);
  expect(after.hardwareInventory).toEqual(before.hardwareInventory);
  expect(await owner.scene()).toEqual(beforeScene);
  expect(await t.run((ctx) => ownedClaimCount(ctx, gameId))).toBe(claimsBefore);
  expect(await t.run((ctx) => ownedClaimCount(ctx, neighbor.gameId))).toBe(1);
  expect((await neighbor.state()).money).toBe(neighborBefore.money);
  expect((await t.run((ctx) => ctx.db.get(neighborBill)))?.isOverdue).toBe(false);
  expect((await t.run((ctx) => ctx.db.query("users").withIndex("by_external_id", (q) => q.eq("externalId", ownerId)).unique()))?.bankruptAt).toBeUndefined();
  expect(await owner.bills()).toMatchObject({ overdueCount: 2, outstandingCount: 2 });

  const refund = hardwareResaleValue(getHardwareDefinition("gpu_1").buyPrice);
  expect(await player.mutation(api.store.sell, { gameId, itemId: "gpu_1" })).toEqual({ sold: true, refund });
  const afterSale = await owner.state();
  expect(afterSale.hardwareInventory["gpu_1"] ?? 0).toBe(0);
  expect(afterSale.buildInventory["starter_rack"]).toBe(1);
  expect(await player.mutation(api.bills.pay, { gameId, billId: smallBill })).toEqual({ paid: true, newBalance: refund - 4 });
  expect(await owner.bills()).toMatchObject({ overdueCount: 1, recentPayments: [{ _id: smallBill, totalPaid: 4 }] });
  const visitorAuth = spyOn(authComponent, "safeGetAuthUser").mockResolvedValue(undefined);
  try {
    expect(await neighbor.player.query(api.bills.overview, { gameId })).toBeNull();
    expect(await neighbor.player.query(api.bills.list, { gameId })).toHaveLength(1);
  } finally {
    visitorAuth.mockRestore();
  }
  expect(await player.mutation(api.bills.pay, { gameId, billId: neighborBill })).toMatchObject({ paid: false });

  expect(await player.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "serving", targetModelId: modelId })).toEqual({ ok: true });
  const cashBeforeServing = (await owner.state()).money;
  setSystemTime(new Date(Date.now() + 60_000));
  expect((await owner.serveTick()).totalGain).toBeGreaterThan(0);
  expect((await owner.state()).money).toBeGreaterThan(cashBeforeServing);

  expect(await player.mutation(api.rack.moveHardware, { gameId, rackId, from: { kind: "slot", slot: 0 }, to: { kind: "stock" } })).toEqual({ moved: true });
  expect((await owner.bills()).forecast.bills.map((bill) => bill.billType)).toEqual(["rent"]);
  expect((await owner.scene()).models).toEqual([expect.objectContaining({ _id: modelId })]);
});

test("a small payment ceiling tolerates fee movement without charging the ceiling itself", async () => {
  const { lab, debt } = fixture();
  const { player, gameId, state, bills } = await lab("late-payment-owner");
  const billId = await debt(gameId, 100, createdAt - gameDayMs);
  const shownTotal = (await bills()).unpaid[0]!.totalDue;
  expect(shownTotal).toBe(110);
  const cash = (await state()).money;
  setSystemTime(new Date(createdAt + 10_000));
  expect(await player.mutation(api.bills.pay, { gameId, billId, maxTotalDue: shownTotal + 0.50 })).toEqual({ paid: true, newBalance: cash - 110.03 });
  expect(await bills()).toMatchObject({ outstandingCount: 0, recentPayments: [{ totalPaid: 110.03 }] });
});

test("open collection rotates through bounded windows and skips long paid history", async () => {
  const { t, lab } = fixture();
  const owner = await lab("billing-history-owner");
  const { gameId } = owner;
  const startingMoney = (await owner.state()).money;
  const cheapBill = await t.run(async (ctx) => {
    const base = {
      gameId, billType: "rent", billCategory: "daily", description: "Historical rent", billingPeriod: "Game day 1", createdAt,
      dueAt: createdAt - 1, gracePeriodDays: GRACE_PERIOD_DAYS, aprRate: 0.1, lateFeeAccrued: 0, isOverdue: false,
    } as const;
    for (let i = 0; i < 200; i++) await ctx.db.insert("bills", { ...base, amount: 2, paidAt: createdAt - 200 + i });
    for (let i = 0; i < 55; i++) await ctx.db.insert("bills", { ...base, amount: 2000 });
    return ctx.db.insert("bills", { ...base, amount: 25, dueAt: createdAt + gameDayMs });
  });
  const first = await owner.bills();
  expect(first).toMatchObject({ hasMoreOpenBills: true, outstandingCount: 50, overdueCount: 50, outstandingTotal: 100_000 });
  expect(first.unpaid).toHaveLength(50);
  expect(first.recentPayments.map((bill) => bill.paidAt)).toEqual([-1, -2, -3, -4, -5].map((offset) => createdAt + offset));
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 20, overdue: 20 });
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 20, overdue: 20 });
  expect((await owner.state()).money).toBe(startingMoney);
  expect(await owner.collect()).toEqual({ paid: 1, unpaid: 15, overdue: 15 });
  expect((await owner.state()).money).toBe(startingMoney - 25);
  expect((await owner.bills()).recentPayments[0]).toMatchObject({ _id: cheapBill, totalPaid: 25 });
  expect(await owner.collect()).toEqual({ paid: 0, unpaid: 20, overdue: 20 });
});

test("the next estimate uses the next UTC tariff when the billing boundary crosses midnight", async () => {
  const { t, lab } = fixture();
  const { player, gameId, scene, bills, spawn } = await lab("tariff-owner");
  expect(await player.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await player.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  expect(await player.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  const rackId = (await scene()).racks[0]!.id;
  expect(await player.mutation(api.rack.moveHardware, { gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 } })).toEqual({ moved: true });
  await t.run(async (ctx) => {
    await ctx.db.patch(gameId, { lastBilledGameDay: 11 });
    await ctx.db.insert("hostedModels", { gameId, active: true, revenueShareHost: 0.5, createdAt, updatedAt: createdAt });
  });
  setSystemTime(new Date(Date.UTC(2026, 10, 19, 23, 30)));
  const forecast = (await bills()).forecast;
  const midnight = Date.UTC(2026, 10, 20);
  expect(forecast).toMatchObject({ gameDay: 12, startsAt: midnight });
  expect(forecast.bills.find((bill) => bill.billType === "electricity")).toMatchObject({ description: "Electricity: 0.120 kW × $600/kW", amount: 72, createdAt: midnight });
  setSystemTime(new Date(midnight));
  expect(await spawn()).toMatchObject({ dailySpawned: 2 });
  expect((await bills()).recentPayments.find((bill) => bill.billType === "electricity")).toMatchObject({ amount: 72, billingPeriod: "Game day 12" });
});

test("manual settlement matches the capped invoice and rejects stale quotes or repeat charges", async () => {
  const { t, lab, debt } = fixture();
  const { player, gameId, state, bills, collect } = await lab("pay-owner");
  const billId = await debt(gameId, 100, createdAt);
  const cash = (await state()).money;
  const initial = (await bills()).unpaid[0]!;
  expect(initial.totalDue).toBe(100);
  setSystemTime(new Date(createdAt + (MAX_LATE_FEE_DAYS + 30) * gameDayMs));
  expect(await player.mutation(api.bills.pay, { gameId, billId, maxTotalDue: initial.totalDue })).toMatchObject({ paid: false });
  expect((await state()).money).toBe(cash);
  const latest = (await bills()).unpaid[0]!;
  expect(latest).toMatchObject({ lateFeeAccrued: 50, totalDue: 150, isOverdue: true });
  const attempts = await Promise.all([player.mutation(api.bills.pay, { gameId, billId, maxTotalDue: latest.totalDue }), collect()]);
  expect(Number(attempts[0].paid) + attempts[1].paid).toBe(1);
  expect(await player.mutation(api.bills.pay, { gameId, billId })).toEqual({ paid: false, reason: "Bill already paid" });
  expect((await state()).money).toBe(cash - latest.totalDue);
  expect((await t.run((ctx) => ctx.db.get(billId)))?.lateFeeAccrued).toBe(50);
  expect(await bills()).toMatchObject({ outstandingCount: 0, overdueCount: 0, recentPayments: [{ _id: billId, totalPaid: 150 }] });
});
