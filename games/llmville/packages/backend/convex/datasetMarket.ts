import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import {
  addCurrency, canReserveLeaseCash, deductCurrency, hasCashCreditRoom, isExactCashBalance, settleReservedCash,
} from "./currency";
import {
  datasetLotValidator, MAX_DATASET_PRICE_CENTS, MAX_OPEN_DATASET_ORDERS, openDatasetOrdersForOwner,
} from "./datasetMarketSchema";
import { resolveActor } from "./permissions";
import { earnedPeerCashCents, moneyCents, readPlayerState, type PlayerState } from "./playerProfile";

const DAY_MS = 86_400_000;
const NPC_LANE = "dataset-purchase";
const NPC_PRICE_CENTS = 1_600;
const NPC_DATA_TOKENS = 200 as const;
const NPC_DAILY_POOL = 32;
const GLOBAL_BUCKET = "global";
const MAX_BOARD_OFFERS = 64;
const HISTORY_LIMIT = 24;

type DatasetOrder = Doc<"datasetOrders">;
export type DatasetOrderView = {
  id: Id<"datasetOrders">;
  dataTokens: 200 | 500;
  priceCents: number;
  status: DatasetOrder["status"];
  side: "buyer" | "seller" | "market";
  npc: boolean;
  expiresAt?: number;
  canCancel?: true;
};

const ok = { ok: true } as const;
const fail = <T extends string>(reason: T) => ({ ok: false, reason }) as const;
const validRequestId = (requestId: string) => /^[A-Za-z0-9_-]{8,96}$/.test(requestId);

async function ownedLab(ctx: QueryCtx, gameId: Id<"games">) {
  const owner = await resolveActor(ctx, undefined);
  if (!owner || isBotActorExternalId(owner)) return null;
  const game = await ctx.db.get(gameId);
  return game?.createdBy === owner ? game : null;
}

function exactDataTokens(state: PlayerState) {
  const dataTokens = state.economy["data"] ?? 0;
  return Number.isSafeInteger(dataTokens) && dataTokens >= 0 ? dataTokens : null;
}

function viewOf(order: DatasetOrder, owner: string, gameId?: Id<"games">): DatasetOrderView {
  return {
    id: order._id,
    dataTokens: order.dataTokens,
    priceCents: order.priceCents,
    status: order.status,
    side: order.buyer?.owner === owner ? "buyer" : order.seller?.owner === owner ? "seller" : "market",
    npc: !order.buyer,
    ...(order.status === "open" && order.expiresAt !== undefined ? { expiresAt: order.expiresAt } : {}),
    ...(order.status === "open" && order.buyer?.gameId === gameId && gameId !== undefined ? { canCancel: true } : {}),
  };
}

function liveOffers(ctx: QueryCtx, now: number) {
  return ctx.db.query("datasetOrders")
    .withIndex("by_status_expiry", q => q.eq("status", "open").gt("expiresAt", now))
    .take(MAX_BOARD_OFFERS);
}

async function requestForOwner(ctx: QueryCtx, owner: string, requestId: string) {
  const [posted, filled] = await Promise.all([
    ctx.db.query("datasetOrders").withIndex("by_buyer_request", q =>
      q.eq("buyer.owner", owner).eq("buyer.requestId", requestId)).unique(),
    ctx.db.query("datasetOrders").withIndex("by_seller_request", q =>
      q.eq("seller.owner", owner).eq("seller.requestId", requestId)).unique(),
  ]);
  return { posted, filled };
}

async function npcUsage(ctx: QueryCtx, now: number, owner: string) {
  const epoch = Math.floor(now / DAY_MS);
  const ownerBucket = `owner:${owner}`;
  const usage = (bucket: string) => ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q =>
    q.eq("lane", NPC_LANE).eq("epoch", epoch).eq("bucket", bucket)).unique();
  const [account, pool] = await Promise.all([usage(ownerBucket), usage(GLOBAL_BUCKET)]);
  return { pool, epoch, ownerBucket, available: !account && (pool?.units ?? 0) < NPC_DAILY_POOL };
}

export const board = query({
  args: { gameId: v.id("games"), refreshMinute: v.optional(v.number()) },
  handler: async (ctx, { gameId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game || game.closingAt !== undefined) return null;
    const owner = game.createdBy;
    const now = Date.now();
    const [state, npc, offers, open, bought, sold] = await Promise.all([
      readPlayerState(ctx, owner),
      npcUsage(ctx, now, owner),
      liveOffers(ctx, now),
      openDatasetOrdersForOwner(ctx, owner),
      ctx.db.query("datasetOrders").withIndex("by_buyer_settlement", q => q.eq("buyer.owner", owner).gt("settledAt", undefined))
        .order("desc").take(HISTORY_LIMIT),
      ctx.db.query("datasetOrders").withIndex("by_seller_settlement", q => q.eq("seller.owner", owner).gt("settledAt", undefined))
        .order("desc").take(HISTORY_LIMIT),
    ]);
    const receipts = [...bought, ...sold].sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0)).slice(0, HISTORY_LIMIT);
    return {
      earnedCashCents: earnedPeerCashCents(state),
      dataTokens: exactDataTokens(state) ?? 0,
      npcAvailable: npc.available,
      npcPriceCents: NPC_PRICE_CENTS,
      npcDataTokens: NPC_DATA_TOKENS,
      offers: offers.map(order => viewOf(order, owner)),
      activity: [...open, ...receipts].map(order => viewOf(order, owner, gameId)),
    };
  },
});

export const post = mutation({
  args: { gameId: v.id("games"), dataTokens: datasetLotValidator, priceCents: v.number(), requestId: v.string() },
  handler: async (ctx, { gameId, dataTokens, priceCents, requestId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    if (!validRequestId(requestId)) return fail("invalid_request_id");
    if (priceCents <= 0 || priceCents > MAX_DATASET_PRICE_CENTS || !isExactCashBalance(priceCents)) return fail("invalid_price");

    const owner = game.createdBy;
    const { posted, filled } = await requestForOwner(ctx, owner, requestId);
    if (posted || filled) {
      return posted?.buyer?.gameId === gameId && posted.dataTokens === dataTokens && posted.priceCents === priceCents
        ? ok : fail("request_conflict");
    }
    const now = Date.now();
    const [open, offers, state] = await Promise.all([
      openDatasetOrdersForOwner(ctx, owner), liveOffers(ctx, now), readPlayerState(ctx, owner),
    ]);
    if (open.length >= MAX_OPEN_DATASET_ORDERS) return fail("too_many_open_orders");
    if (offers.length >= MAX_BOARD_OFFERS) return fail("market_full");
    if (earnedPeerCashCents(state) < priceCents) return fail("insufficient_earned_cash");
    const balance = moneyCents(state.economy["money"] ?? 0);
    if (balance === null || !isExactCashBalance(balance - priceCents) ||
        !await canReserveLeaseCash(ctx, owner, balance - priceCents, priceCents)) return fail("wallet_limit");

    const expiresAt = now + DAY_MS;
    await settleReservedCash(ctx, owner, -priceCents, "earned");
    const orderId = await ctx.db.insert("datasetOrders", {
      buyer: { owner, gameId, requestId }, dataTokens, priceCents, status: "open", expiresAt,
    });
    const expiryWakeId = await ctx.scheduler.runAt(expiresAt, internal.datasetMarket.expireOrder, { orderId });
    await ctx.db.patch(orderId, { expiryWakeId });
    return ok;
  },
});

export const fulfill = mutation({
  args: { gameId: v.id("games"), orderId: v.optional(v.id("datasetOrders")), requestId: v.string() },
  handler: async (ctx, { gameId, orderId, requestId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    if (!validRequestId(requestId)) return fail("invalid_request_id");

    const owner = game.createdBy;
    const { posted, filled } = await requestForOwner(ctx, owner, requestId);
    if (posted || filled) {
      return filled?.seller?.gameId === gameId && (filled.buyer ? filled._id === orderId : orderId === undefined)
        ? ok : fail("request_conflict");
    }
    const now = Date.now();
    const order = orderId === undefined ? null : await ctx.db.get(orderId);
    if (orderId !== undefined &&
        (order?.status !== "open" || !order.buyer || order.expiresAt === undefined || order.expiresAt <= now)) {
      return fail("order_unavailable");
    }
    const dataTokens = order?.dataTokens ?? NPC_DATA_TOKENS;
    const priceCents = order?.priceCents ?? NPC_PRICE_CENTS;
    const buyer = order?.buyer;
    if (buyer?.owner === owner) return fail("self_trade");
    let buyerDataAfter: number | undefined;
    if (buyer) {
      const buyerLab = await ctx.db.get(buyer.gameId);
      if (!buyerLab || buyerLab.closingAt !== undefined || buyerLab.createdBy !== buyer.owner) return fail("order_unavailable");
      const buyerData = exactDataTokens(await readPlayerState(ctx, buyer.owner));
      if (buyerData === null || !Number.isSafeInteger(buyerData + dataTokens)) return fail("buyer_data_limit");
      buyerDataAfter = buyerData + dataTokens;
    }
    const npc = orderId === undefined ? await npcUsage(ctx, now, owner) : undefined;
    if (npc && !npc.available) return fail("npc_order_filled");
    const state = await readPlayerState(ctx, owner);
    const sellerData = exactDataTokens(state);
    if (sellerData === null) return fail("invalid_data_balance");
    if (sellerData < dataTokens) return fail("insufficient_data");
    const balance = moneyCents(state.economy["money"] ?? 0);
    if (balance === null || !isExactCashBalance(balance + priceCents) ||
        !await hasCashCreditRoom(ctx, owner, balance + priceCents)) return fail("wallet_limit");

    const debited = await deductCurrency(ctx, gameId, "data", dataTokens);
    if (!debited.success || debited.newBalance !== sellerData - dataTokens) throw new Error("Dataset debit did not settle exactly");
    await settleReservedCash(ctx, owner, priceCents, "earned");
    const seller = { owner, gameId, requestId };
    if (order && buyer) {
      const credited = await addCurrency(ctx, buyer.gameId, "data", dataTokens);
      if (!credited.success || credited.newBalance !== buyerDataAfter) throw new Error("Dataset credit did not settle exactly");
      if (order.expiryWakeId) await ctx.scheduler.cancel(order.expiryWakeId);
      await ctx.db.patch(order._id, { status: "completed", seller, settledAt: now, expiryWakeId: undefined });
    } else if (npc) {
      await ctx.db.insert("npcMarketUsage", {
        lane: NPC_LANE, epoch: npc.epoch, bucket: npc.ownerBucket, units: 1, cents: priceCents,
      });
      if (npc.pool) await ctx.db.patch(npc.pool._id, { units: npc.pool.units + 1, cents: npc.pool.cents + priceCents });
      else await ctx.db.insert("npcMarketUsage", {
        lane: NPC_LANE, epoch: npc.epoch, bucket: GLOBAL_BUCKET, units: 1, cents: priceCents,
      });
      await ctx.db.insert("datasetOrders", { seller, dataTokens, priceCents, status: "completed", settledAt: now });
    }
    return ok;
  },
});

async function refundOpenOrder(ctx: MutationCtx, order: DatasetOrder) {
  if (order.status !== "open" || !order.buyer) return;
  if (order.expiryWakeId && order.expiresAt !== undefined && order.expiresAt > Date.now()) {
    await ctx.scheduler.cancel(order.expiryWakeId);
  }
  await settleReservedCash(ctx, order.buyer.owner, order.priceCents, "earned");
  await ctx.db.patch(order._id, { status: "cancelled", settledAt: Date.now(), expiryWakeId: undefined });
}

export const cancel = mutation({
  args: { gameId: v.id("games"), orderId: v.id("datasetOrders") },
  handler: async (ctx, { gameId, orderId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    const order = await ctx.db.get(orderId);
    if (order?.buyer?.owner !== game.createdBy || order.buyer.gameId !== gameId) return fail("order_unavailable");
    if (order.status === "cancelled") return ok;
    if (order.status !== "open") return fail("order_unavailable");
    await refundOpenOrder(ctx, order);
    return ok;
  },
});

export async function cancelOpenDatasetOrdersForLab(ctx: MutationCtx, gameId: Id<"games">) {
  const orders = await ctx.db.query("datasetOrders").withIndex("by_buyer_game_status", q =>
    q.eq("buyer.gameId", gameId).eq("status", "open")).take(MAX_OPEN_DATASET_ORDERS);
  for (const order of orders) await refundOpenOrder(ctx, order);
}

export const expireOrder = internalMutation({
  args: { orderId: v.id("datasetOrders") },
  handler: async (ctx, { orderId }) => {
    const order = await ctx.db.get(orderId);
    if (order?.status !== "open" || order.expiresAt === undefined || order.expiresAt > Date.now()) return;
    await refundOpenOrder(ctx, order);
  },
});
