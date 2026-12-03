import { afterEach, expect, jest, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addEarnedCash, LEASE_WALLET_CEILING_CENTS } from "../convex/currency";
import { moneyCents, patchPlayerState, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const market = api.datasetMarket;
const START = Date.UTC(2026, 11, 3, 12);
const DAY = 86_400_000;

afterEach(() => jest.useRealTimers());

function fixture() {
  jest.useFakeTimers({ now: START });
  const t = convexTest(schema, modules);
  const lab = async (owner: string) => {
    const as = t.withIdentity({ subject: owner, name: owner });
    const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!gameId) throw new Error("Expected a live lab");
    return {
      as, owner, gameId,
      board: () => as.query(market.board, { gameId }),
      post: (requestId: string, dataTokens: 200 | 500 = 200, priceCents = 1_600) =>
        as.mutation(market.post, { gameId, requestId, dataTokens, priceCents }),
      fulfill: (requestId: string, orderId?: Id<"datasetOrders">) =>
        as.mutation(market.fulfill, { gameId, requestId, ...(orderId ? { orderId } : {}) }),
      cancel: (orderId: Id<"datasetOrders">) => as.mutation(market.cancel, { gameId, orderId }),
    };
  };
  const secondLab = (gameId: Id<"games">) => t.run(async ctx => {
    const existing = await ctx.db.get(gameId);
    if (!existing) throw new Error("Expected a lab to copy");
    const { _id, _creationTime, ...game } = existing;
    return ctx.db.insert("games", game);
  });
  const seed = (owner: string, data: number, balance = 0, earnedPeerCashCents = 0) => t.run(ctx =>
    patchPlayerState(ctx, owner, state => ({ ...state, economy: { ...state.economy, money: balance / 100, data }, earnedPeerCashCents })));
  const wallet = (owner: string) => t.query(async ctx => {
    const state = await readPlayerState(ctx, owner);
    return { cash: moneyCents(state.economy["money"] ?? 0), earned: state.earnedPeerCashCents, data: state.economy["data"] ?? 0 };
  });
  const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  return { t, lab, secondLab, seed, wallet, advance };
}

test("a fixed lot trades exact earned cents for usable data with private, owner-scoped receipts", async () => {
  const f = fixture();
  const buyer = await f.lab("dataset-buyer");
  const seller = await f.lab("dataset-seller");
  const visitor = await f.lab("dataset-visitor");
  const priceCents = 2_537;
  const postArgs = { gameId: buyer.gameId, requestId: "fine-tune-lot", dataTokens: 500 as const, priceCents };
  expect(await f.t.query(market.board, { gameId: buyer.gameId })).toBeNull();
  expect(await visitor.as.query(market.board, { gameId: buyer.gameId })).toBeNull();
  expect(await visitor.as.mutation(market.post, postArgs)).toEqual({ ok: false, reason: "unauthorized" });
  expect(await buyer.post("fine-tune-lot", 500, priceCents)).toEqual({ ok: false, reason: "insufficient_earned_cash" });
  for (const invalid of [0, -1, 1.5, NaN, Infinity, 100_000_001]) {
    expect(await buyer.post("invalid-price", 500, invalid)).toEqual({ ok: false, reason: "invalid_price" });
  }
  await expect(buyer.as.mutation(market.post, { ...postArgs, dataTokens: 0 as 200 })).rejects.toThrow();

  await f.seed(buyer.owner, 0, 10_000, 8_000);
  await f.seed(seller.owner, 501);
  expect(await buyer.post("fine-tune-lot", 500, priceCents)).toEqual({ ok: true });
  expect(await buyer.post("fine-tune-lot", 500, priceCents)).toEqual({ ok: true });
  expect(await buyer.post("fine-tune-lot", 200, priceCents)).toEqual({ ok: false, reason: "request_conflict" });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 7_463, earned: 5_463, data: 0 });

  const { id } = (await seller.board())!.offers[0]!;
  const offer = { id, dataTokens: 500, priceCents, status: "open", side: "market", npc: false, expiresAt: START + DAY };
  expect(await visitor.board()).toMatchObject({ offers: [offer], activity: [] });
  expect((await visitor.board())!.offers).toEqual([offer]);
  expect(await buyer.fulfill("fine-tune-lot", id)).toEqual({ ok: false, reason: "request_conflict" });
  expect(await buyer.fulfill("no-self-trade", id)).toEqual({ ok: false, reason: "self_trade" });
  expect(await seller.cancel(id)).toEqual({ ok: false, reason: "order_unavailable" });

  expect(await seller.fulfill("deliver-fine-tune", id)).toEqual({ ok: true });
  expect(await seller.fulfill("deliver-fine-tune", id)).toEqual({ ok: true });
  expect(await seller.fulfill("deliver-fine-tune")).toEqual({ ok: false, reason: "request_conflict" });
  expect(await seller.post("deliver-fine-tune")).toEqual({ ok: false, reason: "request_conflict" });
  expect(await buyer.cancel(id)).toEqual({ ok: false, reason: "order_unavailable" });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 7_463, earned: 5_463, data: 500 });
  expect(await f.wallet(seller.owner)).toEqual({ cash: 2_537, earned: 2_537, data: 1 });
  const receipt = { id, dataTokens: 500, priceCents, status: "completed", npc: false };
  expect((await buyer.board())!.activity).toEqual([{ ...receipt, side: "buyer" }]);
  expect((await seller.board())!.activity).toEqual([{ ...receipt, side: "seller" }]);
  expect(await visitor.board()).toMatchObject({ offers: [], activity: [] });
});

test("a seller with no data cannot take a peer or NPC order and inexact wallets never settle", async () => {
  const f = fixture();
  const buyer = await f.lab("exact-buyer");
  const seller = await f.lab("exact-seller");
  await f.seed(buyer.owner, 0, 2_000, 2_000);
  expect(await buyer.post("exact-data-order")).toEqual({ ok: true });
  const { id } = (await buyer.board())!.offers[0]!;
  for (const data of [0, 199]) {
    await f.seed(seller.owner, data);
    expect(await seller.fulfill("exact-peer-check", id)).toEqual({ ok: false, reason: "insufficient_data" });
    expect(await seller.fulfill("exact-npc-check")).toEqual({ ok: false, reason: "insufficient_data" });
  }
  for (const data of [199.75, 500.25, -1, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await f.seed(seller.owner, data);
    expect(await seller.fulfill("exact-peer-check", id)).toEqual({ ok: false, reason: "invalid_data_balance" });
    expect(await seller.fulfill("exact-npc-check")).toEqual({ ok: false, reason: "invalid_data_balance" });
  }
  await f.seed(seller.owner, 200);
  for (const data of [0.25, Number.MAX_SAFE_INTEGER - 199]) {
    await f.seed(buyer.owner, data, 400, 400);
    expect(await seller.fulfill("exact-peer-check", id)).toEqual({ ok: false, reason: "buyer_data_limit" });
  }
  expect(await f.wallet(seller.owner)).toEqual({ cash: 0, earned: 0, data: 200 });
  expect(await seller.board()).toMatchObject({ npcAvailable: true, activity: [], offers: [{ id, status: "open" }] });

  await f.seed(buyer.owner, Number.MAX_SAFE_INTEGER - 200, 400, 400);
  expect(await seller.fulfill("exact-peer-check", id)).toEqual({ ok: true });
  expect(await f.wallet(seller.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 0 });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 400, earned: 400, data: Number.MAX_SAFE_INTEGER });
});

test("competing sellers and a concurrent retry can transfer and pay only once", async () => {
  const f = fixture();
  const buyer = await f.lab("race-buyer");
  const left = await f.lab("race-seller-one");
  const right = await f.lab("race-seller-two");
  await f.seed(buyer.owner, 0, 1_600, 1_600);
  await f.seed(left.owner, 200);
  await f.seed(right.owner, 200);
  expect(await buyer.post("raced-order")).toEqual({ ok: true });
  const { id } = (await buyer.board())!.offers[0]!;
  const [claimed, replay, competing] = await Promise.all([
    left.fulfill("race-delivery", id),
    left.fulfill("race-delivery", id),
    right.fulfill("race-delivery", id),
  ]);
  expect(replay).toEqual(claimed);
  expect([claimed, competing]).toEqual(expect.arrayContaining([{ ok: true }, { ok: false, reason: "order_unavailable" }]));
  const [winner, loser] = claimed.ok ? [left, right] : [right, left];
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 0, earned: 0, data: 200 });
  expect(await f.wallet(winner.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 0 });
  expect(await f.wallet(loser.owner)).toEqual({ cash: 0, earned: 0, data: 200 });
  expect((await buyer.board())!.activity).toHaveLength(1);
});

test("a single funded lot cannot fill two concurrent orders from the same seller", async () => {
  const f = fixture();
  const buyer = await f.lab("competing-dataset-buyer");
  const seller = await f.lab("one-lot-seller");
  await f.seed(buyer.owner, 0, 3_200, 3_200);
  await f.seed(seller.owner, 200);
  expect(await buyer.post("competing-order-one")).toEqual({ ok: true });
  expect(await buyer.post("competing-order-two")).toEqual({ ok: true });
  const offers = (await seller.board())!.offers;
  const results = await Promise.all(offers.map((order, i) => seller.fulfill(`concurrent-lot-${i}`, order.id)));
  expect(results).toEqual(expect.arrayContaining([{ ok: true }, { ok: false, reason: "insufficient_data" }]));
  expect(await f.wallet(seller.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 0 });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 0, earned: 0, data: 200 });
  expect((await buyer.board())!.offers).toHaveLength(1);
});

test("a payout needs headroom for a seller's own refund and never consumes a lot on refusal", async () => {
  const f = fixture();
  const buyer = await f.lab("headroom-dataset-buyer");
  const seller = await f.lab("headroom-dataset-seller");
  const ceiling = LEASE_WALLET_CEILING_CENTS;
  await f.seed(buyer.owner, 0, 6_000, 6_000);
  await f.seed(seller.owner, 200, ceiling - 1_600, 3_000);
  expect(await seller.post("refund-headroom", 200, 3_000)).toEqual({ ok: true });
  expect(await buyer.post("payout-too-high", 200, 1_601)).toEqual({ ok: true });
  const [own, peer] = (await seller.board())!.offers;
  expect(await f.t.run(ctx => addEarnedCash(ctx, seller.gameId, 16.01))).toEqual({ success: false, reason: "wallet_limit" });
  expect(await seller.fulfill("would-clobber-hold", peer!.id)).toEqual({ ok: false, reason: "wallet_limit" });
  expect(await f.wallet(seller.owner)).toEqual({ cash: ceiling - 4_600, earned: 0, data: 200 });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 4_399, earned: 4_399, data: 0 });
  expect(await buyer.cancel(peer!.id)).toEqual({ ok: true });
  expect(await buyer.post("payout-at-limit")).toEqual({ ok: true });
  const request = (await buyer.board())!.offers.find(offer => offer.side === "buyer")!;
  expect(await seller.fulfill("fits-with-hold", request.id)).toEqual({ ok: true });
  expect(await seller.cancel(own!.id)).toEqual({ ok: true });
  expect(await seller.cancel(own!.id)).toEqual({ ok: true });
  expect(await f.wallet(seller.owner)).toEqual({ cash: ceiling, earned: 4_600, data: 0 });
});

test("closing both labs keeps the paid trade and refunds only open escrow, with original provenance", async () => {
  const f = fixture();
  const buyer = await f.lab("closing-dataset-buyer");
  const seller = await f.lab("closing-dataset-seller");
  await f.seed(buyer.owner, 0, 12_345, 3_200);
  await f.seed(seller.owner, 200, 765);
  expect(await buyer.post("completed-before-close")).toEqual({ ok: true });
  const { id } = (await buyer.board())!.offers[0]!;
  expect(await seller.fulfill("sold-before-close", id)).toEqual({ ok: true });
  expect(await buyer.post("refund-at-close")).toEqual({ ok: true });
  const pending = (await buyer.board())!.offers[0]!;
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 9_145, earned: 0, data: 200 });

  expect(await buyer.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await seller.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await buyer.board()).toBeNull();
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 10_745, earned: 1_600, data: 200 });
  await f.advance(DAY);
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 10_745, earned: 1_600, data: 200 });
  expect(await f.wallet(seller.owner)).toEqual({ cash: 2_365, earned: 1_600, data: 0 });

  const newBuyer = await f.lab(buyer.owner);
  const newSeller = await f.lab(seller.owner);
  expect(newBuyer.gameId).not.toBe(buyer.gameId);
  expect(newSeller.gameId).not.toBe(seller.gameId);
  expect((await newBuyer.board())!.activity).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, status: "completed", side: "buyer" }),
    expect.objectContaining({ id: pending.id, status: "cancelled", side: "buyer" }),
  ]));
  expect((await newSeller.board())!.activity).toMatchObject([{ id, status: "completed", side: "seller" }]);
  expect(await newSeller.fulfill("sold-before-close", id)).toEqual({ ok: false, reason: "request_conflict" });
});

test("the open cap is per owner across labs and orders expire at 24 hours exactly once", async () => {
  const f = fixture();
  const buyer = await f.lab("expiring-dataset-buyer");
  const otherLab = await f.secondLab(buyer.gameId);
  const seller = await f.lab("expiring-dataset-seller");
  await f.seed(buyer.owner, 0, 8_000, 8_000);
  await f.seed(seller.owner, 200);
  for (const requestId of ["open-one", "open-two", "open-three"]) {
    expect(await buyer.post(requestId)).toEqual({ ok: true });
  }
  const { id } = (await seller.board())!.offers[0]!;
  expect((await buyer.board())!.activity).toContainEqual(expect.objectContaining({ id, canCancel: true }));
  const siblingBoard = await buyer.as.query(market.board, { gameId: otherLab });
  expect(siblingBoard!.activity.find(order => order.id === id)).toMatchObject({ status: "open", side: "buyer" });
  expect(siblingBoard!.activity.find(order => order.id === id)).not.toHaveProperty("canCancel");
  expect(await buyer.as.mutation(market.cancel, { gameId: otherLab, orderId: id })).toEqual({ ok: false, reason: "order_unavailable" });
  expect(await buyer.as.mutation(market.fulfill, { gameId: otherLab, orderId: id, requestId: "same-owner-lab" }))
    .toEqual({ ok: false, reason: "self_trade" });
  expect(await buyer.as.mutation(market.post, { gameId: otherLab, dataTokens: 200, priceCents: 1_600, requestId: "open-one" }))
    .toEqual({ ok: false, reason: "request_conflict" });
  expect(await buyer.as.mutation(market.post, { gameId: otherLab, dataTokens: 200, priceCents: 1_600, requestId: "open-four" }))
    .toEqual({ ok: false, reason: "too_many_open_orders" });
  await f.advance(DAY - 1);
  expect((await seller.board())!.offers).toHaveLength(3);
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 3_200, earned: 3_200, data: 0 });
  await f.advance(1);
  expect((await seller.board())!.offers).toEqual([]);
  expect(await seller.fulfill("late-delivery", id)).toEqual({ ok: false, reason: "order_unavailable" });
  expect((await buyer.board())!.activity.map(order => order.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
  expect(await buyer.cancel(id)).toEqual({ ok: true });
  expect(await buyer.post("open-one")).toEqual({ ok: true });
  await f.t.mutation(internal.datasetMarket.expireOrder, { orderId: id });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 8_000, earned: 8_000, data: 0 });
});

test("an older request's new delivery appears before a newer request's earlier settlement", async () => {
  const f = fixture();
  const buyer = await f.lab("receipt-order-buyer");
  const seller = await f.lab("receipt-order-seller");
  await f.seed(buyer.owner, 0, 3_200, 3_200);
  await f.seed(seller.owner, 200);
  expect(await buyer.post("old-open-request")).toEqual({ ok: true });
  const old = (await buyer.board())!.activity[0]!.id;
  await f.advance(10);
  expect(await buyer.post("new-open-request")).toEqual({ ok: true });
  const recent = (await buyer.board())!.activity.find(order => order.id !== old)!.id;
  expect(await buyer.cancel(recent)).toEqual({ ok: true });
  await f.advance(10);
  expect(await seller.fulfill("late-delivery-of-old", old)).toEqual({ ok: true });
  expect((await buyer.board())!.activity.map(order => [order.id, order.status])).toEqual([[old, "completed"], [recent, "cancelled"]]);
});

test("the NPC buys 200 real wallet tokens for 1,600 earned cents and resets its UTC quotas", async () => {
  const f = fixture();
  const seller = await f.lab("quiet-dataset-supplier");
  await f.seed(seller.owner, 400);
  expect(await seller.board()).toMatchObject({ npcAvailable: true, npcPriceCents: 1_600, npcDataTokens: 200 });
  expect(await seller.fulfill("first-npc-lot")).toEqual({ ok: true });
  expect(await seller.fulfill("first-npc-lot")).toEqual({ ok: true });
  expect(await seller.fulfill("second-npc-lot")).toEqual({ ok: false, reason: "npc_order_filled" });
  expect(await seller.board()).toMatchObject({
    npcAvailable: false, activity: [{ npc: true, status: "completed", side: "seller", priceCents: 1_600, dataTokens: 200 }],
  });
  expect(await seller.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const replacement = await f.lab(seller.owner);
  expect(await replacement.fulfill("npc-after-reset")).toEqual({ ok: false, reason: "npc_order_filled" });
  for (let i = 1; i < 31; i++) {
    const account = await f.lab(`npc-seller-${i}`);
    await f.seed(account.owner, 200);
    expect(await account.fulfill("fill-npc-pool")).toEqual({ ok: true });
  }
  const last = await f.lab("npc-last-slot-one");
  const competing = await f.lab("npc-last-slot-two");
  await f.seed(last.owner, 200);
  await f.seed(competing.owner, 200);
  const [first, second] = await Promise.all([last.fulfill("npc-global-cap"), competing.fulfill("npc-global-cap")]);
  expect([first, second]).toEqual(expect.arrayContaining([{ ok: true }, { ok: false, reason: "npc_order_filled" }]));
  const refused = first.ok ? competing : last;
  expect((await refused.board())!.npcAvailable).toBe(false);
  expect(await f.wallet(refused.owner)).toEqual({ cash: 0, earned: 0, data: 200 });
  await f.advance(DAY / 2 - 1);
  const midnightMinute = Math.floor((START + DAY / 2) / 60_000);
  const refresh = (refreshMinute: number) => replacement.as.query(market.board, { gameId: replacement.gameId, refreshMinute });
  expect((await refresh(midnightMinute))!.npcAvailable).toBe(false);
  await f.advance(1);
  expect((await refresh(midnightMinute + 1))!.npcAvailable).toBe(true);
  expect(await refused.fulfill("npc-global-cap")).toEqual({ ok: true });
  expect(await f.wallet(replacement.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 200 });
  expect(await f.wallet(refused.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 0 });
});

test("a scrape-only supplier can deliver to the NPC and fund a buyer's actual fine-tune", async () => {
  const f = fixture();
  const seller = await f.lab("scrape-only-supplier");
  const buyer = await f.lab("training-data-customer");
  const install = async (lab: typeof seller, x: number, lane: "scraping" | "training") => {
    const { as, gameId, owner } = lab;
    const joined = await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: owner });
    if (!("serverId" in joined) || !joined.serverId) throw new Error("Expected a shared world");
    expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0 }))
      .toEqual({ placed: true });
    const rackId = (await as.query(api.world.scene, { gameId })).racks[0]!.id;
    expect(await as.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
    expect(await as.mutation(api.rack.moveHardware, {
      gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
    })).toEqual({ moved: true });
    expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane })).toEqual({ ok: true });
    return { serverId: joined.serverId as Id<"jgGameServers">, userId: owner, homeGameId: gameId };
  };

  const scraper = await install(seller, 63.8, "scraping");
  await install(buyer, 75.8, "training");
  expect(await seller.as.mutation(api.inference.setScrapeTier, { gameId: seller.gameId, tier: "books" })).toEqual({ ok: true });
  const sellerBefore = await f.wallet(seller.owner);
  const buyerBefore = await f.wallet(buyer.owner);
  expect(sellerBefore).toMatchObject({ data: 0, earned: 0 });
  expect(buyerBefore).toMatchObject({ data: 0, earned: 0 });
  await f.advance(140_000);
  expect(await f.t.mutation(internal.serving.tickScrapingBatch, { players: [scraper], nowMs: Date.now() }))
    .toEqual({ gamesProcessed: 1, totalTokens: 700 });

  expect(await seller.fulfill("scraped-npc-delivery")).toEqual({ ok: true });
  await f.t.run(ctx => addEarnedCash(ctx, buyer.gameId, 40));
  expect(await buyer.post("buy-fine-tune-data", 500, 4_000)).toEqual({ ok: true });
  const { id } = (await seller.board())!.offers[0]!;
  expect(await seller.fulfill("scraped-peer-delivery", id)).toEqual({ ok: true });
  expect(await f.wallet(seller.owner)).toEqual({ cash: sellerBefore.cash! + 5_600, earned: 5_600, data: 0 });
  expect((await seller.as.query(api.world.scene, { gameId: seller.gameId })).models).toEqual([]);
  expect(await f.wallet(buyer.owner)).toEqual({ cash: buyerBefore.cash, earned: 0, data: 500 });
  expect(await buyer.as.mutation(api.models.train, { gameId: buyer.gameId, baseModelId: "llamma_3" }))
    .toEqual({ started: true });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: buyerBefore.cash, earned: 0, data: 0 });
});

test("the 64-order board refuses before escrow and accepts an order after a sale", async () => {
  const f = fixture();
  const seller = await f.lab("board-dataset-seller");
  await f.seed(seller.owner, 200);
  for (let i = 0; i < 22; i++) {
    const buyer = await f.lab(`board-dataset-buyer-${i}`);
    await f.seed(buyer.owner, 0, 4_800, 4_800);
    for (let j = 0; j < (i === 21 ? 1 : 3); j++) {
      expect(await buyer.post(`fill-dataset-board-${j}`)).toEqual({ ok: true });
    }
  }
  const replacement = await f.lab("board-dataset-overflow");
  await f.seed(replacement.owner, 0, 1_600, 1_600);
  expect(await replacement.post("after-capacity")).toEqual({ ok: false, reason: "market_full" });
  expect(await f.wallet(replacement.owner)).toEqual({ cash: 1_600, earned: 1_600, data: 0 });
  const board = (await seller.board())!;
  expect(board.offers).toHaveLength(64);
  expect(await seller.fulfill("free-dataset-board-slot", board.offers[0]!.id)).toEqual({ ok: true });
  expect(await replacement.post("after-capacity")).toEqual({ ok: true });
  expect((await seller.board())!.offers).toHaveLength(64);
});

test("recent activity is bounded independently of old live escrows and old idempotency receipts", async () => {
  const f = fixture();
  const buyer = await f.lab("history-dataset-buyer");
  await f.seed(buyer.owner, 0, 2_000, 2_000);
  expect(await buyer.post("older-live-order", 500, 800)).toEqual({ ok: true });
  const { id } = (await buyer.board())!.offers[0]!;
  for (let i = 0; i < 26; i++) {
    expect(await buyer.post(`recent-dataset-order-${i}`, 200, 100)).toEqual({ ok: true });
    const latest = (await buyer.board())!.offers.find(offer => offer.id !== id)!;
    expect(await buyer.cancel(latest.id)).toEqual({ ok: true });
  }
  const activity = (await buyer.board())!.activity;
  expect(activity).toHaveLength(25);
  expect(activity[0]).toMatchObject({ id, status: "open", expiresAt: START + DAY });
  expect(activity.slice(1).every(order => order.status === "cancelled")).toBe(true);
  expect(await buyer.post("recent-dataset-order-0", 200, 100)).toEqual({ ok: true });
  expect((await buyer.board())!.offers).toHaveLength(1);
  expect(await buyer.cancel(id)).toEqual({ ok: true });
  expect(await f.wallet(buyer.owner)).toEqual({ cash: 2_000, earned: 2_000, data: 0 });
});
