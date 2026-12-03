import { afterEach, expect, jest, test } from "bun:test";
import { convexTest } from "convex-test";
import { evaluateRouting } from "@llmville/game/models/verification";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { addEarnedCash, LEASE_WALLET_CEILING_CENTS } from "../convex/currency";
import { patchPlayerState, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const { board, post, take, cancel } = api.evalMarket;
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
    return { as, gameId, owner, board: () => as.query(board, { gameId }) };
  };
  const model = (gameId: Id<"games">, isRevealed = true) => t.run(ctx => ctx.db.insert("models", {
    gameId,
    name: "Router v1",
    qualityTier: "common",
    launchState: "owned",
    trainingType: "post_train",
    trainingDataTokens: 500,
    tflopsUsed: 11,
    moneyPerToken: 0.05,
    tokensPerSecond: 9,
    tokensPerToken: 0.01,
    isRevealed,
    routingPolicy: "route-tuned",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }));
  const seed = (owner: string, balance: number, earnedPeerCashCents: number) => t.run(ctx =>
    patchPlayerState(ctx, owner, state => ({ ...state, economy: { ...state.economy, money: balance / 100 }, earnedPeerCashCents })));
  const cash = (owner: string) => t.query(async ctx => {
    const state = await readPlayerState(ctx, owner);
    return {
      balance: Math.round((state.economy["money"] ?? 0) * 100),
      earned: state.earnedPeerCashCents,
    };
  });
  const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  return { t, lab, model, seed, cash, advance };
}

test("a peer order escrows earned cash and pays an offline evaluator once for the pinned routing policy", async () => {
  const f = fixture();
  const buyer = await f.lab("private-buyer");
  const evaluator = await f.lab("private-evaluator");
  const visitor = await f.lab("unrelated-lab");
  const modelId = await f.model(buyer.gameId);
  const hiddenId = await f.model(buyer.gameId, false);
  const untrainedId = await f.model(buyer.gameId);
  await f.t.run(ctx => ctx.db.patch(untrainedId, { tflopsUsed: 0 }));
  const order = { gameId: buyer.gameId, modelId, requestId: "post-router-v1", priceCents: 2_537 };
  const buyerStart = await f.cash(buyer.owner);
  const evaluatorStart = await f.cash(evaluator.owner);

  expect(await f.t.query(board, { gameId: buyer.gameId })).toBeNull();
  expect(await visitor.as.query(board, { gameId: buyer.gameId })).toBeNull();
  expect(await evaluator.board()).toMatchObject({ models: [], activity: [] });
  expect(await buyer.board()).toMatchObject({ models: [{ id: modelId, name: "Router v1" }] });
  expect(await visitor.as.mutation(post, order)).toEqual({ ok: false, reason: "unauthorized" });
  expect(await visitor.as.mutation(post, { ...order, gameId: visitor.gameId })).toEqual({ ok: false, reason: "ineligible_model" });
  expect(await buyer.as.mutation(post, { ...order, modelId: hiddenId })).toEqual({ ok: false, reason: "ineligible_model" });
  expect(await buyer.as.mutation(post, { ...order, modelId: untrainedId })).toEqual({ ok: false, reason: "ineligible_model" });
  expect(await buyer.as.mutation(post, { ...order, priceCents: 1.5 })).toEqual({ ok: false, reason: "invalid_price" });
  expect(await buyer.as.mutation(post, order)).toEqual({ ok: false, reason: "insufficient_earned_cash" });
  await f.seed(buyer.owner, buyerStart.balance, 10_000);
  expect(await buyer.as.mutation(post, order)).toEqual({ ok: true });
  expect(await buyer.as.mutation(post, order)).toEqual({ ok: true });
  expect(await buyer.as.mutation(post, { ...order, priceCents: 2_538 })).toEqual({ ok: false, reason: "request_conflict" });
  expect(await f.cash(buyer.owner)).toEqual({ balance: buyerStart.balance - 2_537, earned: 7_463 });

  const orderId = (await visitor.board())!.offers[0]!.id;
  expect(await visitor.board()).toMatchObject({
    offers: [{ id: orderId, modelName: "Router v1", priceCents: 2_537, status: "open", side: "market", npc: false }],
    activity: [],
  });
  expect((await visitor.board())!.offers[0]).toEqual({
    id: orderId, modelName: "Router v1", priceCents: 2_537, status: "open", side: "market", npc: false, expiresAt: START + DAY,
  });
  expect(await buyer.as.mutation(take, { gameId: buyer.gameId, orderId, requestId: "no-self-trade" })).toEqual({
    ok: false, reason: "self_trade",
  });
  expect(await visitor.as.mutation(cancel, { gameId: visitor.gameId, orderId })).toEqual({ ok: false, reason: "order_unavailable" });

  await f.t.run(ctx => ctx.db.patch(modelId, { name: "Router edited", routingPolicy: "format-shortcut" }));
  const claim = { gameId: evaluator.gameId, orderId, requestId: "claim-router-v1" };
  expect(await evaluator.as.mutation(take, claim)).toEqual({ ok: true });
  expect(await evaluator.as.mutation(take, claim)).toEqual({ ok: true });
  expect(await visitor.as.mutation(take, { ...claim, gameId: visitor.gameId })).toEqual({ ok: false, reason: "order_unavailable" });
  expect(await buyer.as.mutation(cancel, { gameId: buyer.gameId, orderId })).toEqual({ ok: false, reason: "order_unavailable" });
  await f.t.run(ctx => ctx.db.delete(modelId));
  const pinned = await f.t.run(ctx => ctx.db.get(orderId));
  expect(pinned?.snapshot).toMatchObject({ name: "Router v1", policy: "route-tuned" });
  const expected = evaluateRouting({ seed: pinned!.snapshot.seed, policy: "route-tuned" });
  await f.t.mutation(internal.evalMarket.completeOrder, { orderId });
  await f.advance(14_999);
  expect(await f.cash(evaluator.owner)).toEqual(evaluatorStart);
  expect((await evaluator.board())!.activity[0]!.status).toBe("running");

  await f.advance(1);
  const completed = {
    id: orderId, modelName: "Router v1", priceCents: 2_537, status: "completed", npc: false, dueAt: START + 15_000, report: expected,
  };
  expect((await buyer.board())!.activity).toEqual([{ ...completed, side: "buyer" }]);
  expect((await evaluator.board())!.activity).toEqual([{ ...completed, side: "evaluator" }]);
  expect(await visitor.board()).toMatchObject({ activity: [], offers: [] });
  await f.t.mutation(internal.evalMarket.completeOrder, { orderId });
  expect(await f.cash(evaluator.owner)).toEqual({ balance: evaluatorStart.balance + 2_537, earned: 2_537 });
});

test("a checkpoint gets the same blind report on repeat runs and the evaluator queue stays bounded", async () => {
  const f = fixture();
  const buyer = await f.lab("repeat-buyer");
  const evaluator = await f.lab("repeat-evaluator");
  const modelId = await f.model(buyer.gameId);
  await f.t.run(ctx => ctx.db.patch(modelId, { routingPolicy: undefined }));
  await f.seed(buyer.owner, 10_000, 3_000);
  for (const requestId of ["post-first-eval", "post-repeat-eval", "post-third-eval"]) {
    expect(await buyer.as.mutation(post, { gameId: buyer.gameId, modelId, priceCents: 1_000, requestId })).toEqual({ ok: true });
  }
  const [first, repeat, pending] = (await evaluator.board())!.offers;
  expect(await evaluator.as.mutation(take, {
    gameId: evaluator.gameId, orderId: first!.id, requestId: "take-first-eval",
  })).toEqual({ ok: true });
  expect(await evaluator.as.mutation(take, {
    gameId: evaluator.gameId, orderId: repeat!.id, requestId: "take-repeat-eval",
  })).toEqual({ ok: true });
  expect(await evaluator.as.mutation(take, {
    gameId: evaluator.gameId, orderId: pending!.id, requestId: "take-third-eval",
  })).toEqual({ ok: false, reason: "too_many_active_evals" });
  expect(await buyer.as.mutation(post, {
    gameId: buyer.gameId, modelId, priceCents: 1_000, requestId: "post-fourth-eval",
  })).toEqual({ ok: false, reason: "too_many_open_orders" });
  await f.advance(15_000);
  const suite = await f.t.query(ctx => ctx.db.query("evalSuites").unique());
  expect(suite?.version).toBe("routing-holdout-v1");
  const expected = evaluateRouting({ seed: suite!.seed, policy: "baseline" });
  expect((await evaluator.board())!.activity.map(order => order.report)).toEqual([expected, expected]);
  expect((await f.cash(evaluator.owner)).earned).toBe(2_000);
});

test("lab deletion refunds open orders atomically and accepted work still settles to both owners' history", async () => {
  const f = fixture();
  const buyer = await f.lab("reset-buyer");
  const evaluator = await f.lab("reset-evaluator");
  const modelId = await f.model(buyer.gameId);
  const order = { gameId: buyer.gameId, modelId, priceCents: 3_000 };
  await f.seed(buyer.owner, 20_000, 8_000);
  await f.seed(evaluator.owner, 1_000, 0);
  expect(await buyer.as.mutation(post, { ...order, requestId: "accepted-before-reset" })).toEqual({ ok: true });
  const orderId = (await buyer.board())!.offers[0]!.id;
  expect(await buyer.as.mutation(post, { ...order, requestId: "left-open-at-reset" })).toEqual({ ok: true });
  expect(await f.cash(buyer.owner)).toEqual({ balance: 14_000, earned: 2_000 });
  const claim = { gameId: evaluator.gameId, orderId, requestId: "settle-after-reset" };
  expect(await evaluator.as.mutation(take, claim)).toEqual({ ok: true });

  expect(await buyer.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await evaluator.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await f.cash(buyer.owner)).toEqual({ balance: 17_000, earned: 5_000 });
  expect(await evaluator.board()).toBeNull();
  await f.advance(15_000);
  expect(await f.cash(buyer.owner)).toEqual({ balance: 17_000, earned: 5_000 });
  expect(await f.cash(evaluator.owner)).toEqual({ balance: 4_000, earned: 3_000 });

  const newBuyer = await f.lab(buyer.owner);
  const newEvaluator = await f.lab(evaluator.owner);
  expect(newBuyer.gameId).not.toBe(buyer.gameId);
  expect(newEvaluator.gameId).not.toBe(evaluator.gameId);
  expect((await newBuyer.board())!.activity).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: orderId, status: "completed", side: "buyer" }),
    expect.objectContaining({ status: "cancelled", side: "buyer" }),
  ]));
  expect((await newEvaluator.board())!.activity).toMatchObject([{ id: orderId, status: "completed", side: "evaluator" }]);
  expect(await newEvaluator.as.mutation(take, { ...claim, gameId: newEvaluator.gameId })).toEqual({
    ok: false, reason: "request_conflict",
  });
  expect(await f.cash(evaluator.owner)).toEqual({ balance: 4_000, earned: 3_000 });
});

test("the same wallet keeps separate headroom for its own refund and an incoming evaluation payout", async () => {
  const f = fixture();
  const specialist = await f.lab("buyer-and-evaluator");
  const other = await f.lab("other-buyer");
  const specialistModel = await f.model(specialist.gameId);
  const otherModel = await f.model(other.gameId);
  const ceiling = LEASE_WALLET_CEILING_CENTS;
  await f.seed(specialist.owner, ceiling - 2_000, 3_000);
  await f.seed(other.owner, 20_000, 8_000);

  expect(await specialist.as.mutation(post, {
    gameId: specialist.gameId, modelId: specialistModel, priceCents: 3_000, requestId: "reserve-my-refund",
  })).toEqual({ ok: true });
  expect(await other.as.mutation(post, {
    gameId: other.gameId, modelId: otherModel, priceCents: 1_700, requestId: "reserve-their-payout",
  })).toEqual({ ok: true });
  const offers = (await specialist.board())!.offers;
  const own = offers.find(offer => offer.side === "buyer")!;
  const peer = offers.find(offer => offer.side === "market")!;
  expect(await specialist.as.mutation(take, {
    gameId: specialist.gameId, orderId: peer.id, requestId: "receive-their-payout",
  })).toEqual({ ok: true });
  expect(await f.t.run(ctx => addEarnedCash(ctx, specialist.gameId, 3.01))).toEqual({ success: false, reason: "wallet_limit" });
  expect(await f.t.run(ctx => addEarnedCash(ctx, specialist.gameId, 3))).toMatchObject({ success: true });

  expect(await specialist.as.mutation(cancel, { gameId: specialist.gameId, orderId: own.id })).toEqual({ ok: true });
  expect(await specialist.as.mutation(cancel, { gameId: specialist.gameId, orderId: own.id })).toEqual({ ok: true });
  expect(await f.cash(specialist.owner)).toEqual({ balance: ceiling - 1_700, earned: 3_300 });
  await f.advance(15_000);
  expect(await f.cash(specialist.owner)).toEqual({ balance: ceiling, earned: 5_000 });
});

test("unclaimed orders expire on schedule and cannot consume the buyer wallet forever", async () => {
  const f = fixture();
  const buyer = await f.lab("expiry-buyer");
  const evaluator = await f.lab("expiry-evaluator");
  const modelId = await f.model(buyer.gameId);
  await f.seed(buyer.owner, 10_000, 5_000);
  for (const requestId of ["first-expiry", "second-expiry", "third-expiry"]) {
    expect(await buyer.as.mutation(post, { gameId: buyer.gameId, modelId, priceCents: 1_000, requestId })).toEqual({ ok: true });
  }
  expect(await buyer.as.mutation(post, {
    gameId: buyer.gameId, modelId, priceCents: 1_000, requestId: "fourth-expiry",
  })).toEqual({ ok: false, reason: "too_many_open_orders" });
  const orderId = (await evaluator.board())!.offers[0]!.id;
  expect(await f.cash(buyer.owner)).toEqual({ balance: 7_000, earned: 2_000 });
  await f.advance(DAY);
  expect(await f.cash(buyer.owner)).toEqual({ balance: 10_000, earned: 5_000 });
  expect((await buyer.board())!.activity.map(order => order.status)).toEqual(["cancelled", "cancelled", "cancelled"]);
  expect(await evaluator.as.mutation(take, {
    gameId: evaluator.gameId, orderId, requestId: "claim-after-expiry",
  })).toEqual({ ok: false, reason: "order_unavailable" });
  await f.t.mutation(internal.evalMarket.expireOrder, { orderId });
  expect(await f.cash(buyer.owner)).toEqual({ balance: 10_000, earned: 5_000 });
});

test("a saturated player board rejects before escrow and admits a new order when a slot clears", async () => {
  const f = fixture();
  const evaluator = await f.lab("full-board-evaluator");
  expect((await evaluator.board())!.offers).toEqual([]);
  for (let index = 0; index < 22; index++) {
    const buyer = await f.lab(`market-buyer-${index}`);
    const modelId = await f.model(buyer.gameId);
    await f.seed(buyer.owner, 3_000, 3_000);
    for (let order = 0; order < (index === 21 ? 1 : 3); order++) {
      expect(await buyer.as.mutation(post, {
        gameId: buyer.gameId, modelId, priceCents: 300, requestId: `fill-board-${order}`,
      })).toEqual({ ok: true });
    }
  }
  const replacement = await f.lab("replacement-buyer");
  const pinned = await f.model(replacement.gameId);
  await f.seed(replacement.owner, 3_000, 3_000);
  const request = { gameId: replacement.gameId, modelId: pinned, priceCents: 300, requestId: "replace-board-slot" };
  expect(await replacement.as.mutation(post, request)).toEqual({ ok: false, reason: "market_full" });
  expect(await f.cash(replacement.owner)).toEqual({ balance: 3_000, earned: 3_000 });
  const fullBoard = await evaluator.board();
  expect(fullBoard!.offers).toHaveLength(64);
  expect(await evaluator.as.mutation(take, {
    gameId: evaluator.gameId, orderId: fullBoard!.offers[0]!.id, requestId: "clear-board-slot",
  })).toEqual({ ok: true });
  expect(await replacement.as.mutation(post, request)).toEqual({ ok: true });
  expect(await f.cash(replacement.owner)).toEqual({ balance: 2_700, earned: 2_700 });
  expect((await evaluator.board())!.offers).toHaveLength(64);
});

test("older live escrow stays cancellable when newer receipts exceed the history limit", async () => {
  const f = fixture();
  const buyer = await f.lab("busy-buyer");
  const modelId = await f.model(buyer.gameId);
  await f.seed(buyer.owner, 2_000, 2_000);
  expect(await buyer.as.mutation(post, {
    gameId: buyer.gameId, modelId, requestId: "old-unclaimed-order", priceCents: 800,
  })).toEqual({ ok: true });
  const open = (await buyer.board())!.activity[0]!;
  for (let i = 0; i < 26; i++) {
    const requestId = `new-cancelled-order-${i}`;
    expect(await buyer.as.mutation(post, { gameId: buyer.gameId, modelId, requestId, priceCents: 100 })).toEqual({ ok: true });
    const latest = (await buyer.board())!.activity.find(order => order.status === "open" && order.id !== open.id)!;
    expect(await buyer.as.mutation(cancel, { gameId: buyer.gameId, orderId: latest.id })).toEqual({ ok: true });
  }
  const activity = (await buyer.board())!.activity;
  expect(activity).toHaveLength(25);
  expect(activity[0]).toMatchObject({ id: open.id, expiresAt: START + DAY });
  expect(await f.cash(buyer.owner)).toEqual({ balance: 1_200, earned: 1_200 });
  expect(await buyer.as.mutation(cancel, { gameId: buyer.gameId, orderId: open.id })).toEqual({ ok: true });
  expect(await f.cash(buyer.owner)).toEqual({ balance: 2_000, earned: 2_000 });
});

test("NPC work pays an eval-only lab and enforces daily limits across all labs and account resets", async () => {
  const f = fixture();
  const specialist = await f.lab("npc-eval-specialist");
  await f.seed(specialist.owner, 0, 0);
  const offer = (await specialist.board())!;
  expect(offer).toMatchObject({ npcAvailable: true, models: [] });
  const claim = { gameId: specialist.gameId, requestId: "first-npc-eval" };
  expect(await specialist.as.mutation(take, claim)).toEqual({ ok: true });
  expect(await specialist.as.mutation(take, claim)).toEqual({ ok: true });
  expect(await specialist.as.mutation(take, { ...claim, requestId: "another-npc-eval" })).toEqual({
    ok: false, reason: "npc_order_filled",
  });
  await f.advance(15_000);
  expect(await f.cash(specialist.owner)).toEqual({ balance: offer.npcPriceCents, earned: offer.npcPriceCents });
  expect(await specialist.board()).toMatchObject({
    npcAvailable: false, activity: [{ npc: true, status: "completed", side: "evaluator", priceCents: offer.npcPriceCents }],
  });
  expect(await specialist.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const replacement = await f.lab(specialist.owner);
  expect(replacement.gameId).not.toBe(specialist.gameId);
  expect(await replacement.as.mutation(take, { gameId: replacement.gameId, requestId: "npc-after-reset" })).toEqual({
    ok: false, reason: "npc_order_filled",
  });

  for (let index = 1; index < 32; index++) {
    const lab = await f.lab(`npc-slot-${index}`);
    expect(await lab.as.mutation(take, { gameId: lab.gameId, requestId: "fill-npc-pool" })).toEqual({ ok: true });
  }
  const last = await f.lab("no-npc-slots");
  expect((await last.board())!.npcAvailable).toBe(false);
  expect(await last.as.mutation(take, { gameId: last.gameId, requestId: "npc-pool-empty" })).toEqual({
    ok: false, reason: "npc_order_filled",
  });
  await f.advance(DAY);
  expect((await replacement.board())!.npcAvailable).toBe(true);
  expect((await last.board())!.npcAvailable).toBe(true);
  expect(await f.cash(specialist.owner)).toEqual({ balance: offer.npcPriceCents, earned: offer.npcPriceCents });
});
