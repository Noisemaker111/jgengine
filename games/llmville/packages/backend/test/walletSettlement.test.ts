import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { NPC_CHECKPOINT_ID } from "../convex/checkpointMarketSchema";
import { addCurrency, adjustCurrencyByDelta, canReserveLeaseCash, currencyBalanceForOwner, earnedPeerCashForOwner, LEASE_WALLET_CEILING_CENTS, settleReservedCash } from "../convex/currency";
import { readStockForOwner, STOCK_ID, writeStock } from "../convex/inventory";
import { patchPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "../convex/training";
import { RACK_COOLING_UNIT_ID_VALUES } from "@llmville/game/infrastructure/catalog";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const { settleCheckpointServing } = await import("../convex/checkpointMarket");
const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const START = Date.UTC(2026, 11, 3, 6);
const CEILING = LEASE_WALLET_CEILING_CENTS;
const PEER_PRICE = 12_345;
const WORK_PRICE = 6_500;
const CLOUD_PRICE = 4_000;
const LIMIT = { ok: false, reason: "wallet_limit" };

afterEach(() => setSystemTime());

function fixture() {
  setSystemTime(START);
  const t = convexTest(schema, modules);
  async function lab(owner: string) {
    const as = t.withIdentity({ subject: owner, name: owner });
    const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!gameId) throw new Error("Expected a lab");
    const setCash = (cents: number) => t.run(ctx => patchPlayerState(ctx, owner, state => ({
      ...state, economy: { ...state.economy, money: cents / 100 },
    })));
    const cash = () => t.run(async ctx => Math.round((await currencyBalanceForOwner(ctx, owner, "money")) * 100));
    const earned = () => t.query(ctx => earnedPeerCashForOwner(ctx, owner));
    const seedEarned = (earnedPeerCashCents: number) =>
      t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, earnedPeerCashCents })));
    const rent = (offerId: Id<"gpuLeaseOffers"> | "cloud-starter", quotedPriceCents: number) =>
      as.mutation(api.computeExchange.rentAndTrain, { gameId, offerId, quotedPriceCents, baseModelId: "llamma_3", requestId: "rent" });
    return { as, owner, gameId, setCash, cash, rent, earned, seedEarned };
  }
  const finish = (offerId: Id<"gpuLeaseOffers">) => t.mutation(internal.computeExchange.finishLease, { offerId });
  return { t, lab, finish };
}

test("cash headroom covers two host payouts and a renter refund on the same account", async () => {
  const { t, lab, finish } = fixture();
  const host = await lab("host");
  const peer = await lab("peer");
  await peer.seedEarned(PEER_PRICE);
  await host.as.mutation(api.runtime.joinServer, { gameId: "llmville" });
  expect(await host.as.mutation(api.store.buy, { gameId: host.gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await host.as.mutation(api.build.place, {
    gameId: host.gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0,
  })).toEqual({ placed: true });
  const rackId = (await host.as.query(api.world.scene, { gameId: host.gameId })).racks[0]!.id;
  expect(await host.as.mutation(api.store.buy, { gameId: host.gameId, itemId: "gpu_1", quantity: 2 })).toMatchObject({ ok: true });
  for (const slot of [0, 1]) {
    expect(await host.as.mutation(api.rack.moveHardware, {
      gameId: host.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot },
    })).toEqual({ moved: true });
  }
  const offer = await host.as.mutation(api.computeExchange.offerGpu, {
    gameId: host.gameId, rackId, slotIndex: 0, priceCents: PEER_PRICE, durationCode: "short", requestId: "peer-offer",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const npcWork = () => host.as.mutation(api.computeExchange.acceptNpcGpuWork, {
    gameId: host.gameId, rackId, slotIndex: 1, orderId: "warmup", requestId: "npc-work",
  });

  await host.setCash(CEILING + 1);
  expect(await host.rent("cloud-starter", CLOUD_PRICE)).toEqual(LIMIT);
  expect(await npcWork()).toEqual(LIMIT);
  expect(await peer.rent(offer.offerId, PEER_PRICE)).toEqual(LIMIT);
  expect(await host.cash()).toBe(CEILING + 1);
  expect(await peer.cash()).toBe(150_000);

  await host.setCash(CEILING - WORK_PRICE - PEER_PRICE + 1);
  const cloud = await host.rent("cloud-starter", CLOUD_PRICE);
  const work = await npcWork();
  if (!cloud.ok || !work.ok || !work.endsAt) throw new Error("Expected cloud and NPC work bookings");
  expect(await peer.rent(offer.offerId, PEER_PRICE)).toEqual(LIMIT);
  await t.run(ctx => adjustCurrencyByDelta(ctx, host.gameId, "money", -0.02));
  const booking = await peer.rent(offer.offerId, PEER_PRICE);
  if (!booking.ok || !booking.endsAt) throw new Error("Expected peer booking after freeing two cents");

  expect(await t.run(ctx => addCurrency(ctx, host.gameId, "money", 0.01))).toMatchObject({ success: true });
  expect(await t.run(ctx => adjustCurrencyByDelta(ctx, host.gameId, "money", 0.01)))
    .toEqual({ success: false, reason: "wallet_limit" });
  expect(await host.cash()).toBe(CEILING - WORK_PRICE - PEER_PRICE - CLOUD_PRICE);
  await t.run(async ctx => {
    const state = await readTrainingStateForOwner(ctx, host.owner, Date.now());
    await writeTrainingStateForOwner(ctx, host.owner, { ...state, queue: { ...state.queue, jobs: [] } });
  });
  setSystemTime(booking.endsAt + 1);
  for (const id of [work.offerId, booking.offerId, cloud.offerId]) {
    await Promise.all([finish(id), finish(id)]);
  }
  expect(await t.run(ctx => ctx.db.get(work.offerId))).toMatchObject({ status: "settled", paidCents: WORK_PRICE });
  expect(await t.run(ctx => ctx.db.get(booking.offerId))).toMatchObject({ status: "settled", paidCents: PEER_PRICE });
  expect(await t.run(ctx => ctx.db.get(cloud.offerId))).toMatchObject({ status: "refunded", refundedCents: CLOUD_PRICE });
  expect(await host.cash()).toBe(CEILING);
  expect(await host.earned()).toBe(WORK_PRICE + PEER_PRICE);
  expect(await peer.earned()).toBe(0);
  expect(await t.run(ctx => addCurrency(ctx, host.gameId, "money", 0.01))).toMatchObject({ success: true });
  expect(await host.cash()).toBe(CEILING + 1);
});

test("checkpoint credits cannot spend cash set aside for a lease refund", async () => {
  const { t, lab } = fixture();
  const seller = await lab("seller");
  const buyer = await lab("buyer");
  await buyer.seedEarned(5);
  const starter = await seller.as.mutation(api.checkpointMarket.buyCheckpoint, {
    buyerGameId: seller.gameId, listingId: NPC_CHECKPOINT_ID, quotedPriceCents: 4_000, requestId: "buy-npc-starter",
  });
  if (!starter.ok) throw new Error(starter.reason);
  await seller.setCash(CEILING);
  expect(await seller.rent("cloud-starter", CLOUD_PRICE)).toMatchObject({ ok: true });
  const modelId = await t.run(ctx => ctx.db.insert("models", {
    gameId: seller.gameId, name: "Trained checkpoint", baseModelId: "llamma_3", qualityTier: "common",
    paramsB: 2, precision: "fp16", benchmarkScore: 65, moneyPerToken: 0.05, tokensPerSecond: 6, tokensPerToken: 0.015,
    launchState: "owned", isRevealed: true, trainingType: "post_train", trainingDataTokens: 500,
    tflopsUsed: 11, createdAt: START, updatedAt: START,
  }));
  const listing = await seller.as.mutation(api.checkpointMarket.listCheckpoint, { modelId, priceCents: 5, requestId: "publish-model" });
  if (!listing.ok) throw new Error(listing.reason);
  expect(await buyer.as.mutation(api.checkpointMarket.buyCheckpoint, {
    buyerGameId: buyer.gameId, listingId: listing.listingId, quotedPriceCents: 5, requestId: "buy-peer-model",
  })).toEqual(LIMIT);
  expect(await seller.as.mutation(api.checkpointMarket.sellCheckpointToNpc, {
    modelId, orderId: "starter-fine-tune-v1", quotedPriceCents: 25_000, requestId: "sell-npc-model",
  })).toEqual(LIMIT);
  expect(await t.run(async ctx => {
    const game = await ctx.db.get(seller.gameId);
    if (!game) throw new Error("Expected a lab");
    return settleCheckpointServing(ctx, game, START, new Map([[starter.licenseId, 1]]));
  })).toBe(0);
  expect(await buyer.cash()).toBe(150_000);
  expect(await seller.cash()).toBe(CEILING - CLOUD_PRICE);
  expect(await t.run(ctx => ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q => q.eq("lane", "checkpoint-app")).first())).toBeNull();
});

test("a larger hold can replace its old reserve without counting those cents twice", async () => {
  const { t, lab } = fixture();
  const renter = await lab("reserve-replacement");
  await renter.setCash(CEILING);
  expect(await renter.rent("cloud-starter", CLOUD_PRICE)).toMatchObject({ ok: true });
  const afterAdditionalHold = CEILING - CLOUD_PRICE - 200;
  const totalHold = CLOUD_PRICE + 200;
  const affordable = (replace: number) => t.query(ctx =>
    canReserveLeaseCash(ctx, renter.owner, afterAdditionalHold, totalHold, replace));
  expect(await affordable(0)).toBe(false);
  expect(await affordable(CLOUD_PRICE)).toBe(true);
  expect(await affordable(-1)).toBe(false);

  await t.run(ctx => settleReservedCash(ctx, renter.owner, -200));
  expect(await renter.cash()).toBe(afterAdditionalHold);
  await t.run(ctx => settleReservedCash(ctx, renter.owner, 200));
  expect(await renter.cash()).toBe(CEILING - CLOUD_PRICE);
  await expect(t.run(ctx => settleReservedCash(ctx, renter.owner, 0.5))).rejects.toThrow("Invalid market wallet adjustment");
});

test("an equipment bid cannot consume headroom already promised to the same owner's leased compute", async () => {
  const { t, lab } = fixture();
  const host = await lab("auction-and-compute-host");
  const bidder = await lab("auction-only-renter");
  await bidder.seedEarned(101);
  await host.as.mutation(api.runtime.joinServer, { gameId: "llmville" });
  expect(await host.as.mutation(api.store.buy, { gameId: host.gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await host.as.mutation(api.build.place, { gameId: host.gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toMatchObject({ placed: true });
  expect(await host.as.mutation(api.store.buy, { gameId: host.gameId, itemId: "gpu_1", quantity: 2 })).toMatchObject({ ok: true });
  const rackId = (await host.as.query(api.world.scene, { gameId: host.gameId })).racks[0]!.id;
  expect(await host.as.mutation(api.rack.moveHardware, {
    gameId: host.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  const work = await host.as.mutation(api.computeExchange.acceptNpcGpuWork, {
    gameId: host.gameId, rackId, slotIndex: 0, orderId: "warmup", requestId: "reserved-npc-job",
  });
  expect(work).toMatchObject({ ok: true });
  const sale = await host.as.mutation(api.equipmentAuctions.postLot, {
    gameId: host.gameId, lot: { kind: "gpu", gpuId: "gpu_1" }, startPriceCents: 100, requestId: "reserved-gpu-sale",
  });
  if (!sale.ok) throw new Error(sale.reason);
  await host.setCash(CEILING - WORK_PRICE - 100);
  const bid = (amountCents: number, requestId: string) => bidder.as.mutation(api.equipmentAuctions.bid, {
    gameId: bidder.gameId, auctionId: sale.auctionId, amountCents, requestId,
  });
  expect(await bid(101, "too-much-credit")).toEqual(LIMIT);
  expect(await bidder.cash()).toBe(150_000);
  expect(await bid(100, "one-cent-lower")).toMatchObject({ ok: true, amountCents: 100 });
  expect(await t.run(ctx => addCurrency(ctx, host.gameId, "money", 0.01))).toEqual({ success: false, reason: "wallet_limit" });
  expect(await bidder.cash()).toBe(149_900);
});

test("resales preserve every stock category when the lease refund reserves the wallet's last cents", async () => {
  const { t, lab, finish } = fixture();
  const renter = await lab("reseller");
  const stock = [
    [STOCK_ID.build, "starter_rack"],
    [STOCK_ID.hardware, "gpu_1"],
    [STOCK_ID.cooling, RACK_COOLING_UNIT_ID_VALUES[0]],
  ] as const;
  await t.run(async ctx => {
    for (const [kind, item] of stock) await writeStock(ctx, renter.owner, kind, { [item]: 1 });
  });
  await renter.setCash(CEILING);
  const booking = await renter.rent("cloud-starter", CLOUD_PRICE);
  if (!booking.ok || booking.endsAt === undefined) throw new Error("Expected a reserved lease");
  for (const [kind, itemId] of stock) {
    expect(await renter.as.mutation(api.store.sell, { gameId: renter.gameId, itemId })).toEqual({ sold: false, reason: "wallet_limit" });
    expect(await t.run(ctx => readStockForOwner(ctx, renter.owner, kind))).toEqual({ [itemId]: 1 });
  }
  expect(await renter.cash()).toBe(CEILING - CLOUD_PRICE);
  setSystemTime(booking.endsAt);
  await finish(booking.offerId);
  for (const [kind, itemId] of stock) {
    expect(await renter.as.mutation(api.store.sell, { gameId: renter.gameId, itemId })).toMatchObject({ sold: true });
    expect(await t.run(ctx => readStockForOwner(ctx, renter.owner, kind))).toEqual({});
  }
});

test("a due sweep schedules later lease pages even if the oldest page cannot finish", async () => {
  const { t } = fixture();
  const [stalled, later, future] = await t.run(async ctx => {
    const insert = (endsAt: number, etaMs: number) => ctx.db.insert("gpuLeaseOffers", {
      source: "npc", status: "active", hardwareId: "gpu_3", vramGb: 24, priceCents: CLOUD_PRICE,
      durationCode: "short", durationMs: 120_000, createdAt: endsAt - 120_000, expiresAt: START + 3_600_000,
      startsAt: endsAt - 120_000, endsAt, etaMs,
    });
    const stalled = await Promise.all(Array.from({ length: 24 }, () => insert(START - 1, 120_001)));
    return [stalled, await insert(START, 120_000), await insert(START + 1, 120_000)] as const;
  });
  await t.mutation(internal.computeExchange.reconcileDueLeases, {});
  for (let round = 0; round < 6; round++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await t.finishInProgressScheduledFunctions();
  }
  expect(await t.run(ctx => ctx.db.get(later))).toMatchObject({ status: "refunded" });
  expect(await t.run(ctx => ctx.db.get(future))).toMatchObject({ status: "active" });
  expect(await t.run(async ctx => Promise.all(stalled.map(async id => (await ctx.db.get(id))?.status))))
    .toEqual(Array.from({ length: 24 }, () => "active"));
});

test("a client end cursor cannot expand the server's offer fit page", async () => {
  const { t, lab } = fixture();
  const renter = await lab("browser");
  await t.run(async ctx => {
    for (let index = 0; index < 40; index++) {
      await ctx.db.insert("gpuLeaseOffers", {
        source: "player", status: "open", hardwareId: "gpu_1", vramGb: 8, priceCents: PEER_PRICE,
        durationCode: "short", durationMs: 120_000, createdAt: START, expiresAt: START + 1_000 + index,
      });
    }
  });
  const { continueCursor: endCursor } = await t.query(async ctx => ctx.db.query("gpuLeaseOffers")
    .withIndex("by_status_expires", q => q.eq("status", "open")).order("desc")
    .paginate({ cursor: null, numItems: 35 }));
  const result = await renter.as.query(api.computeExchange.offers, {
    gameId: renter.gameId,
    paginationOpts: { cursor: null, endCursor, numItems: 1, maximumRowsRead: 1_000, maximumBytesRead: 1_000_000 },
  });
  expect(result.page).toHaveLength(24);
  expect(result.pageStatus).toBe("SplitRequired");
});
