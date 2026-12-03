import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createLlmvilleTest } from "./backend";
import { api, internal } from "../src/api";
import type { Id } from "../src/dataModel";
import { earnedPeerCashForOwner, LEASE_WALLET_CEILING_CENTS, seedOwnerEconomy } from "../src/currency";
import { patchPlayerState } from "../src/playerProfile";

afterEach(() => setSystemTime());

const START = Date.UTC(2026, 10, 19, 12);

function fixture() {
  setSystemTime(START);
  const t = createLlmvilleTest();

  async function lab(userId: string, x: number) {
    const player = t.withIdentity({ subject: userId, name: userId });
    const { gameId } = await player.mutation(api.world.bootstrapWorld, { displayName: userId });
    if (!gameId) throw new Error("Fixture failed to start lab");
    const { serverId } = await player.mutation(api.runtime.joinServer, { gameId: "llmville" }) as { serverId: Id<"jgGameServers"> };
    const scene = () => player.query(api.world.scene, { gameId });
    const bills = async () => (await player.query(api.bills.overview, { gameId }))!;
    const money = async () => (await player.query(api.world.state, { gameId })).game!.money;
    expect(await player.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await player.mutation(api.build.place, { gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
    const rackId = (await scene()).racks[0]!.id;
    expect(await player.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
    expect(await player.mutation(api.rack.moveHardware, {
      gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
    })).toEqual({ moved: true });
    return { player, gameId, rackId, scene, bills, money, presence: { homeGameId: gameId, serverId, userId } };
  }
  return { t, lab };
}

test("an active peer GPU reservation adds electricity only to the physical host's daily bill", async () => {
  const { t, lab } = fixture();
  const host = await lab("lease-bills-host", 63.8);
  const renter = await lab("lease-bills-renter", 70.5);
  const dayStartsAt = (await host.bills()).forecast.startsAt;
  setSystemTime(dayStartsAt - 1);
  const offer = await host.player.mutation(api.computeExchange.offerGpu, {
    gameId: host.gameId, rackId: host.rackId, slotIndex: 0, durationCode: "short", priceCents: 2_000, requestId: "host-offer",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const hostIdleBills = (await host.bills()).forecast.bills;
  const renterIdleBills = (await renter.bills()).forecast.bills;
  expect(hostIdleBills.map(bill => bill.billType)).toEqual(["rent"]);
  expect(renterIdleBills.map(bill => bill.billType)).toEqual(["rent"]);

  await t.run(ctx => patchPlayerState(ctx, renter.presence.userId, state => ({ ...state, earnedPeerCashCents: 2_000 })));
  const lease = await renter.player.mutation(api.computeExchange.rentAndTrain, {
    gameId: renter.gameId, offerId: offer.offerId, requestId: "rent", quotedPriceCents: 2_000, baseModelId: "llamma_3",
  });
  if (!lease.ok || lease.endsAt === undefined) throw new Error("Fixture failed to book lease");
  expect((await renter.scene()).activeTrainingSessions).toHaveLength(1);
  expect((await host.scene()).activeTrainingSessions).toEqual([]);
  expect(await host.player.query(api.computeExchange.listableSlots, { gameId: host.gameId })).toMatchObject([
    { rackId: host.rackId, slotIndex: 0, status: "leased", offerId: offer.offerId },
  ]);
  expect(await renter.player.query(api.serving.stats, { gameId: renter.gameId })).toMatchObject({ totalGpus: 1, trainingGpus: 0 });

  setSystemTime(dayStartsAt);
  const electricity = (await host.bills()).forecast.bills.find(bill => bill.billType === "electricity");
  if (!electricity) throw new Error("The host's active reservation should add an electricity bill");
  expect(electricity.amount).toBeGreaterThan(0);
  expect((await renter.bills()).forecast.bills).toEqual(renterIdleBills);
  const hostBefore = await host.money();
  const renterBefore = await renter.money();
  expect(await t.mutation(internal.bills.spawnBillsBatch, {
    players: [host.presence, renter.presence], nowMs: Date.now(),
  })).toEqual({ dailySpawned: 3 });

  expect((await host.bills()).recentPayments).toEqual(expect.arrayContaining([
    expect.objectContaining({ billType: "electricity", totalPaid: electricity.amount }),
  ]));
  expect((await renter.bills()).recentPayments).toMatchObject([{ billType: "rent", totalPaid: renterIdleBills[0]!.amount }]);
  expect(await host.money()).toBe(hostBefore - hostIdleBills[0]!.amount - electricity.amount);
  expect(await renter.money()).toBe(renterBefore - renterIdleBills[0]!.amount);

  setSystemTime(lease.endsAt);
  expect((await host.bills()).forecast.bills.map(bill => bill.billType)).toEqual(["rent"]);
  await t.mutation(internal.computeExchange.finishLease, { offerId: offer.offerId });
  expect(await host.player.query(api.computeExchange.listableSlots, { gameId: host.gameId })).toMatchObject([
    { rackId: host.rackId, slotIndex: 0, status: "available" },
  ]);
});

test("a lease refund reserve blocks legacy serving credit without consuming its tick", async () => {
  const { t, lab } = fixture();
  const { player, gameId, rackId, money, presence } = await lab("lease-serving-wallet", 63.8);
  const modelId = await t.run(async ctx => {
    await seedOwnerEconomy(ctx, presence.userId, { money: LEASE_WALLET_CEILING_CENTS / 100, data: 0 });
    return ctx.db.insert("models", {
      gameId, name: "Legacy serving model", qualityTier: "common", moneyPerToken: 0.06, tokensPerSecond: 6,
      tokensPerToken: 1, paramsB: 2, benchmarkScore: 62, launchState: "serving", isRevealed: true,
      createdAt: START, updatedAt: START,
    });
  });
  expect(await player.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "serving", targetModelId: modelId }))
    .toEqual({ ok: true });
  expect(await player.mutation(api.computeExchange.rentAndTrain, {
    gameId, offerId: "cloud-starter", requestId: "rent", quotedPriceCents: 4_000, baseModelId: "llamma_3",
  })).toMatchObject({ ok: true });
  const tickAnchor = () => t.run(async ctx => (await ctx.db.get(gameId))!.lastServingTickAt);
  const before = await money();
  const anchor = await tickAnchor();
  setSystemTime(START + 5_000);
  const tick = () => t.mutation(internal.serving.tickServingIncomeBatch, { players: [presence], nowMs: Date.now() });
  expect(await tick()).toEqual({ gamesProcessed: 0, totalGain: 0 });
  expect(await money()).toBe(before);
  expect(await tickAnchor()).toBe(anchor);

  await t.run(ctx => seedOwnerEconomy(ctx, presence.userId, { money: 1_000, data: 0 }));
  const gain = (await tick()).totalGain;
  expect(gain).toBeGreaterThan(0);
  expect(await t.query(ctx => earnedPeerCashForOwner(ctx, presence.userId))).toBe(Math.round(gain * 100));
  expect(await money()).toBeGreaterThan(1_000);
  expect(await tickAnchor()).toBe(Date.now());
});
