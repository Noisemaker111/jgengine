import { v } from "convex/values";
import { evaluateRouting } from "@llmville/game/models/verification";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import { canReserveLeaseCash, isExactCashBalance, settleReservedCash } from "./currency";
import {
  MAX_EVAL_PRICE_CENTS, MAX_OPEN_EVAL_ORDERS, MAX_RUNNING_EVAL_JOBS, openEvalOrdersForOwner, runningEvalJobsForOwner,
} from "./evalMarketSchema";
import { resolveActor } from "./permissions";
import { earnedPeerCashCents, moneyCents, readPlayerState } from "./playerProfile";

const DAY_MS = 86_400_000;
const JOB_DURATION_MS = 15_000;
const NPC_LANE = "routing-eval";
const NPC_PRICE_CENTS = 1_200;
const NPC_DAILY_POOL = 32;
const EVAL_SUITE_VERSION = "routing-holdout-v1";
const GLOBAL_BUCKET = "global";
const MAX_BOARD_OFFERS = 64;
const HISTORY_LIMIT = 24;
const MODEL_LIMIT = 48;

type EvalOrder = Doc<"evalOrders">;
export type EvalOrderView = {
  id: Id<"evalOrders">;
  modelName: string;
  priceCents: number;
  status: EvalOrder["status"];
  side: "buyer" | "evaluator" | "market";
  npc: boolean;
  expiresAt?: number;
  dueAt?: number;
  report?: NonNullable<EvalOrder["report"]>;
};

const ok = { ok: true } as const;
const fail = <T extends string>(reason: T) => ({ ok: false, reason }) as const;
const validRequestId = (requestId: string) => /^[A-Za-z0-9_-]{8,96}$/.test(requestId);
const eligibleModel = (model: Doc<"models">) =>
  model.isRevealed === true && model.trainingType === "post_train" && !model.checkpointLicenseId && model.isLicensedBaseServe !== true &&
  Number.isFinite(model.trainingDataTokens) && (model.trainingDataTokens ?? 0) > 0 &&
  Number.isFinite(model.tflopsUsed) && (model.tflopsUsed ?? 0) > 0;

async function ownedLab(ctx: QueryCtx, gameId: Id<"games">) {
  const owner = await resolveActor(ctx, undefined);
  if (!owner || isBotActorExternalId(owner)) return null;
  const game = await ctx.db.get(gameId);
  return game?.createdBy === owner ? game : null;
}

function viewOf(order: EvalOrder, owner: string): EvalOrderView {
  const side = order.buyer?.owner === owner ? "buyer" : order.evaluator?.owner === owner ? "evaluator" : "market";
  return {
    id: order._id,
    modelName: order.snapshot.name,
    priceCents: order.priceCents,
    status: order.status,
    side,
    npc: !order.buyer,
    ...(order.status === "open" && order.expiresAt !== undefined ? { expiresAt: order.expiresAt } : {}),
    ...(order.dueAt !== undefined ? { dueAt: order.dueAt } : {}),
    ...(order.report && side !== "market" ? { report: order.report } : {}),
  };
}

function liveOffers(ctx: QueryCtx, now: number) {
  return ctx.db.query("evalOrders")
    .withIndex("by_status_expiry", q => q.eq("status", "open").gt("expiresAt", now))
    .take(MAX_BOARD_OFFERS);
}

async function currentSuiteSeed(ctx: MutationCtx) {
  const suite = await ctx.db.query("evalSuites").withIndex("by_version", q => q.eq("version", EVAL_SUITE_VERSION)).unique();
  if (suite) return suite.seed;
  const seed = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  await ctx.db.insert("evalSuites", { version: EVAL_SUITE_VERSION, seed });
  return seed;
}

async function liveBuyerOrders(ctx: QueryCtx, owner: string) {
  const [open, running] = await Promise.all([
    openEvalOrdersForOwner(ctx, owner),
    ctx.db.query("evalOrders").withIndex("by_buyer_status", q =>
      q.eq("buyer.owner", owner).eq("status", "running")).take(MAX_OPEN_EVAL_ORDERS),
  ]);
  return [...open, ...running];
}

async function requestForOwner(ctx: QueryCtx, owner: string, requestId: string) {
  const [posted, taken] = await Promise.all([
    ctx.db.query("evalOrders").withIndex("by_buyer_request", q =>
      q.eq("buyer.owner", owner).eq("buyer.requestId", requestId)).unique(),
    ctx.db.query("evalOrders").withIndex("by_evaluator_request", q =>
      q.eq("evaluator.owner", owner).eq("evaluator.requestId", requestId)).unique(),
  ]);
  return { posted, taken };
}

async function npcUsage(ctx: QueryCtx, now: number, owner: string) {
  const epoch = Math.floor(now / DAY_MS);
  const ownerBucket = `owner:${owner}`;
  const usage = (bucket: string) => ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q =>
    q.eq("lane", NPC_LANE).eq("epoch", epoch).eq("bucket", bucket)).unique();
  const [account, pool] = await Promise.all([usage(ownerBucket), usage(GLOBAL_BUCKET)]);
  return { account, pool, epoch, ownerBucket, available: !account && (pool?.units ?? 0) < NPC_DAILY_POOL };
}

export const board = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, { gameId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game || game.closingAt !== undefined) return null;
    const owner = game.createdBy;
    const now = Date.now();
    const [state, npc, models, offers, buying, evaluating, bought, evaluated] = await Promise.all([
      readPlayerState(ctx, owner),
      npcUsage(ctx, now, owner),
      ctx.db.query("models").withIndex("by_game_training_reveal", q =>
        q.eq("gameId", gameId).eq("trainingType", "post_train").eq("isRevealed", true))
        .order("desc").take(MODEL_LIMIT),
      liveOffers(ctx, now),
      liveBuyerOrders(ctx, owner),
      runningEvalJobsForOwner(ctx, owner),
      ctx.db.query("evalOrders").withIndex("by_buyer", q => q.eq("buyer.owner", owner)).order("desc").take(HISTORY_LIMIT + MAX_OPEN_EVAL_ORDERS),
      ctx.db.query("evalOrders").withIndex("by_evaluator", q => q.eq("evaluator.owner", owner)).order("desc").take(HISTORY_LIMIT + MAX_RUNNING_EVAL_JOBS),
    ]);
    const receipts = [...bought, ...evaluated].filter(order => order.status === "completed" || order.status === "cancelled")
      .sort((a, b) => b._creationTime - a._creationTime).slice(0, HISTORY_LIMIT);
    return {
      earnedCashCents: earnedPeerCashCents(state),
      npcAvailable: npc.available,
      npcPriceCents: NPC_PRICE_CENTS,
      models: models.filter(eligibleModel).map(model => ({ id: model._id, name: model.name })),
      offers: offers.map(order => viewOf(order, owner)),
      activity: [...buying, ...evaluating, ...receipts].map(order => viewOf(order, owner)),
    };
  },
});

export const post = mutation({
  args: { gameId: v.id("games"), modelId: v.id("models"), priceCents: v.number(), requestId: v.string() },
  handler: async (ctx, { gameId, modelId, priceCents, requestId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    if (!validRequestId(requestId)) return fail("invalid_request_id");
    if (priceCents <= 0 || priceCents > MAX_EVAL_PRICE_CENTS || !isExactCashBalance(priceCents)) return fail("invalid_price");
    const owner = game.createdBy;
    const { posted, taken } = await requestForOwner(ctx, owner, requestId);
    if (posted || taken) {
      return posted?.buyer?.gameId === gameId && posted.buyer.modelId === modelId && posted.priceCents === priceCents
        ? ok : fail("request_conflict");
    }
    const now = Date.now();
    const [model, active, offers, state] = await Promise.all([
      ctx.db.get(modelId), liveBuyerOrders(ctx, owner), liveOffers(ctx, now), readPlayerState(ctx, owner),
    ]);
    if (!model || model.gameId !== gameId || !eligibleModel(model)) return fail("ineligible_model");
    if (active.length >= MAX_OPEN_EVAL_ORDERS) return fail("too_many_open_orders");
    if (offers.length >= MAX_BOARD_OFFERS) return fail("market_full");
    if (earnedPeerCashCents(state) < priceCents) return fail("insufficient_earned_cash");
    const balance = moneyCents(state.economy["money"] ?? 0);
    if (balance === null || !isExactCashBalance(balance - priceCents) ||
        !await canReserveLeaseCash(ctx, owner, balance - priceCents, priceCents)) return fail("wallet_limit");

    const expiresAt = now + DAY_MS;
    await settleReservedCash(ctx, owner, -priceCents, "earned");
    const orderId = await ctx.db.insert("evalOrders", {
      snapshot: { name: model.name, policy: model.routingPolicy ?? "baseline", seed: await currentSuiteSeed(ctx) },
      buyer: { owner, gameId, modelId, requestId },
      priceCents,
      status: "open",
      expiresAt,
    });
    const expiryWakeId = await ctx.scheduler.runAt(expiresAt, internal.evalMarket.expireOrder, { orderId });
    await ctx.db.patch(orderId, { expiryWakeId });
    return ok;
  },
});

export const take = mutation({
  args: { gameId: v.id("games"), orderId: v.optional(v.id("evalOrders")), requestId: v.string() },
  handler: async (ctx, { gameId, orderId, requestId }) => {
    const game = await ownedLab(ctx, gameId);
    if (!game) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    if (!validRequestId(requestId)) return fail("invalid_request_id");
    const owner = game.createdBy;
    const { posted, taken } = await requestForOwner(ctx, owner, requestId);
    if (posted || taken) {
      return taken?.evaluator?.gameId === gameId && (taken.buyer ? taken._id === orderId : orderId === undefined)
        ? ok : fail("request_conflict");
    }
    if ((await runningEvalJobsForOwner(ctx, owner)).length >= MAX_RUNNING_EVAL_JOBS) return fail("too_many_active_evals");

    const now = Date.now();
    const dueAt = now + JOB_DURATION_MS;
    const evaluator = { owner, gameId, requestId };
    const state = await readPlayerState(ctx, owner);
    const balance = moneyCents(state.economy["money"] ?? 0);
    if (balance === null) return fail("wallet_limit");
    if (orderId !== undefined) {
      const order = await ctx.db.get(orderId);
      if (order?.status !== "open" || !order.buyer || order.expiresAt === undefined || order.expiresAt <= now) {
        return fail("order_unavailable");
      }
      if (order.buyer.owner === owner) return fail("self_trade");
      const buyerLab = await ctx.db.get(order.buyer.gameId);
      if (!buyerLab || buyerLab.closingAt !== undefined || buyerLab.createdBy !== order.buyer.owner) return fail("order_unavailable");
      if (!await canReserveLeaseCash(ctx, owner, balance, order.priceCents)) return fail("wallet_limit");
      if (order.expiryWakeId) await ctx.scheduler.cancel(order.expiryWakeId);
      await ctx.db.patch(orderId, { status: "running", evaluator, dueAt, expiryWakeId: undefined });
      await ctx.scheduler.runAt(dueAt, internal.evalMarket.completeOrder, { orderId });
      return ok;
    }

    const { ownerBucket, pool, epoch, available } = await npcUsage(ctx, now, owner);
    if (!available) return fail("npc_order_filled");
    if (!await canReserveLeaseCash(ctx, owner, balance, NPC_PRICE_CENTS)) return fail("wallet_limit");
    await ctx.db.insert("npcMarketUsage", { lane: NPC_LANE, epoch, bucket: ownerBucket, units: 1, cents: NPC_PRICE_CENTS });
    if (pool) await ctx.db.patch(pool._id, { units: pool.units + 1, cents: pool.cents + NPC_PRICE_CENTS });
    else await ctx.db.insert("npcMarketUsage", { lane: NPC_LANE, epoch, bucket: GLOBAL_BUCKET, units: 1, cents: NPC_PRICE_CENTS });
    const npcOrderId = await ctx.db.insert("evalOrders", {
      snapshot: { name: "Campus Dispatcher · Starter Evaluation", policy: "baseline", seed: await currentSuiteSeed(ctx) },
      priceCents: NPC_PRICE_CENTS,
      status: "running",
      evaluator,
      dueAt,
    });
    await ctx.scheduler.runAt(dueAt, internal.evalMarket.completeOrder, { orderId: npcOrderId });
    return ok;
  },
});

async function refundOpenOrder(ctx: MutationCtx, order: EvalOrder) {
  if (order.status !== "open" || !order.buyer) return;
  if (order.expiryWakeId && order.expiresAt !== undefined && order.expiresAt > Date.now()) {
    await ctx.scheduler.cancel(order.expiryWakeId);
  }
  await settleReservedCash(ctx, order.buyer.owner, order.priceCents, "earned");
  await ctx.db.patch(order._id, { status: "cancelled", expiryWakeId: undefined });
}

export const cancel = mutation({
  args: { gameId: v.id("games"), orderId: v.id("evalOrders") },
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

export async function cancelOpenEvalOrdersForLab(ctx: MutationCtx, gameId: Id<"games">) {
  const orders = await ctx.db.query("evalOrders").withIndex("by_buyer_game_status", q =>
    q.eq("buyer.gameId", gameId).eq("status", "open")).take(MAX_OPEN_EVAL_ORDERS);
  for (const order of orders) await refundOpenOrder(ctx, order);
}

export const expireOrder = internalMutation({
  args: { orderId: v.id("evalOrders") },
  handler: async (ctx, { orderId }) => {
    const order = await ctx.db.get(orderId);
    if (order?.status !== "open" || order.expiresAt === undefined || order.expiresAt > Date.now()) return;
    await refundOpenOrder(ctx, order);
  },
});

export const completeOrder = internalMutation({
  args: { orderId: v.id("evalOrders") },
  handler: async (ctx, { orderId }) => {
    const order = await ctx.db.get(orderId);
    if (order?.status !== "running" || !order.evaluator || order.dueAt === undefined || order.dueAt > Date.now()) return;
    const report = evaluateRouting({ seed: order.snapshot.seed, policy: order.snapshot.policy });
    await settleReservedCash(ctx, order.evaluator.owner, order.priceCents, "earned");
    await ctx.db.patch(orderId, { status: "completed", report });
  },
});
