import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";
import { SERVER_ONLY_COMMAND_REASON } from "@jgengine/core/commands/commandRunner";
import { MOVE_RACK_HARDWARE_COMMAND } from "@llmville/game/game/runtime/rackCommands";
import { getDailyModifier } from "@llmville/game/economy/dailyMarket";
import { buildModelName, rollTrainedModel } from "@llmville/game/models/trainingTransition";
import { trainingRngUnits } from "@llmville/game/game/runtime/trainingQueue";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { patchPlayerState, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "../convex/training";
import { grantUnlock, modelUnlockId } from "../convex/unlocks";
import { reservedCapacityCash } from "../convex/computeCapacityState";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const START = Date.UTC(2026, 11, 3, 6);
const BASE = "llamma_3";
const PRICE = 12_345;
const PAGINATION = { cursor: null, numItems: 10 };

afterEach(() => setSystemTime());

function fixture() {
  setSystemTime(START);
  const t = convexTest(schema, modules);
  const wallet = (owner: string) => t.run(async ctx => (await readPlayerState(ctx, owner)).economy);
  const setWallet = (owner: string, values: Record<string, number>) =>
    t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, economy: { ...state.economy, ...values } })));
  const fundCapacity = (owner: string, values: Record<string, number>) => t.run(ctx => patchPlayerState(ctx, owner, state => ({
    ...state, economy: { ...state.economy, ...values }, earnedPeerCashCents: Math.round((values["money"] ?? state.economy["money"] ?? 0) * 100),
  })));
  const settle = (offerId: Id<"gpuLeaseOffers">) => t.mutation(internal.computeExchange.finishLease, { offerId });
  const models = (gameId: Id<"games">) => t.run(ctx =>
    ctx.db.query("models").withIndex("by_game_id", q => q.eq("gameId", gameId)).collect());
  const jobs = async (owner: string) => (await t.run(ctx => readTrainingStateForOwner(ctx, owner, Date.now()))).queue.jobs;
  async function player(owner: string) {
    const as = t.withIdentity({ subject: owner, name: owner });
    const result = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!result.gameId) throw new Error("Fixture failed to start lab");
    return { as, gameId: result.gameId, owner };
  }
  async function host(twoSlots = false, owner = "host", x = 63.8) {
    const p = await player(owner);
    const { serverId } = await p.as.mutation(api.runtime.joinServer, { gameId: "llmville" }) as { serverId: Id<"jgGameServers"> };
    expect(await p.as.mutation(api.store.buy, { gameId: p.gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await p.as.mutation(api.build.place, {
      gameId: p.gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0,
    })).toEqual({ placed: true });
    const rackId = (await p.as.query(api.world.scene, { gameId: p.gameId })).racks[0]!.id;
    expect(await p.as.mutation(api.store.buy, {
      gameId: p.gameId, itemId: "gpu_1", quantity: twoSlots ? 2 : 1,
    })).toMatchObject({ ok: true });
    for (let slot = 0; slot < (twoSlots ? 2 : 1); slot++) {
      expect(await p.as.mutation(api.rack.moveHardware, {
        gameId: p.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot },
      })).toEqual({ moved: true });
    }
    const offer = async (requestId = "host-offer", slotIndex = 0, priceCents = PRICE) => {
      const result = await p.as.mutation(api.computeExchange.offerGpu, {
        gameId: p.gameId, rackId, slotIndex, priceCents, durationCode: "short", requestId,
      });
      if (!result.ok) throw new Error(result.reason);
      return result.offerId;
    };
    const assign = (slotIndex = 0, lane: "training" | "scraping" = "training") =>
      p.as.mutation(api.inference.assignCard, { gameId: p.gameId, rackId, slotIndex, lane });
    const move = (from: number, to?: number) => p.as.mutation(api.rack.moveHardware, {
      gameId: p.gameId, rackId, from: { kind: "slot", slot: from }, to: to === undefined ? { kind: "stock" } : { kind: "slot", slot: to },
    });
    return { ...p, rackId, serverId, offer, assign, move };
  }
  function rent(p: Awaited<ReturnType<typeof player>>, offerId: Id<"gpuLeaseOffers"> | "cloud-starter", requestId: string, quotedPriceCents = PRICE) {
    return p.as.mutation(api.computeExchange.rentAndTrain, { gameId: p.gameId, offerId, requestId, quotedPriceCents, baseModelId: BASE });
  }
  return { t, player, host, rent, settle, wallet, setWallet, fundCapacity, jobs, models };
}

test("two spot bids checkpoint at the slice and firm boundary, then resume the same paid jobs without catch-up", async () => {
  const { t, host, player, rent, jobs, models, fundCapacity: setWallet, wallet } = fixture();
  const h = await host();
  const a = await player("spot-a");
  const b = await player("spot-b");
  const f = await player("firm");
  const beforeHost = (await wallet(h.owner)).money!;
  await Promise.all([setWallet(a.owner, { data: 2000 }), setWallet(b.owner, { data: 2000 }), setWallet(f.owner, { data: 500 })]);
  const hostArgs = { gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "capacity-host" };
  const offer = await h.as.mutation(api.computeCapacity.offerSlot, hostArgs);
  if (!offer.ok) throw new Error(offer.reason);
  const { offerId } = offer;
  const bid = (p: typeof a, bidCents: number) => p.as.mutation(api.computeCapacity.bidSpot, {
    gameId: p.gameId, offerId, requestId: "spot", bidCents, baseModelId: BASE, overtrainBracket: 4,
  });
  const board = (p: typeof a) => p.as.query(api.computeCapacity.board, { gameId: p.gameId });
  const advance = async (now: number) => {
    setSystemTime(now);
    const dueAt = (await t.run(ctx => ctx.db.get(offerId)))?.dueAt;
    if (dueAt === undefined) throw new Error("Expected a capacity deadline");
    await Promise.all([
      t.mutation(internal.computeCapacity.advanceCapacity, { offerId, dueAt }),
      t.mutation(internal.computeCapacity.advanceCapacity, { offerId, dueAt }),
    ]);
  };

  expect(await h.as.mutation(api.computeCapacity.offerSlot, hostArgs)).toEqual(offer);
  expect(await h.as.mutation(api.computeExchange.offerGpu, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, durationCode: "short", priceCents: PRICE, requestId: "same-physical-slot",
  })).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await bid(h, 2000)).toEqual({ ok: false, reason: "self_trade" });
  expect((await board(a))?.offers).toMatchObject([{
    offerId, ownOffer: false, hardwareId: "gpu_1", vramGb: 6, ratedTflops: 11,
    spot: { minBidCents: 1000, fit: { ok: true, reservedDataTokens: 500 } },
  }]);
  setSystemTime(START + 2000);
  const first = await bid(a, 2000);
  if (!first.ok) throw new Error(first.reason);
  expect(await bid(a, 2000)).toEqual(first);
  expect(await rent(a, "cloud-starter", "other-training", 4000)).toEqual({ ok: false, reason: "already_training" });
  const aJob = (await jobs(a.owner))[0]!;
  expect(aJob.spec).toMatchObject({ workTokens: 2000, tflopsUsed: 11, capacityBookingId: first.bookingId });

  setSystemTime(START + 10_000);
  const second = await bid(b, 3000);
  if (!second.ok) throw new Error(second.reason);
  expect((await board(a))?.receipts[0]).toMatchObject({ status: "running", workedMs: 8000, paidCents: 0 });
  expect((await board(b))?.receipts[0]).toMatchObject({ status: "queued", workedMs: 0, heldCents: 3000 });
  const firm = (await board(f))!.offers[0]!.firm!;
  expect(firm).toMatchObject({ startsAt: START + 60_000, endsAt: START + 180_000, priceCents: 12_000, fit: { ok: true } });
  const firmArgs = { gameId: f.gameId, offerId, startsAt: firm.startsAt, endsAt: firm.endsAt, quotedPriceCents: firm.priceCents,
    baseModelId: BASE, requestId: "firm" };
  const booked = await f.as.mutation(api.computeCapacity.bookFirm, firmArgs);
  if (!booked.ok) throw new Error(booked.reason);
  expect(await f.as.mutation(api.computeCapacity.bookFirm, firmArgs)).toEqual(booked);
  const collision = await player("other-firm");
  expect(await collision.as.mutation(api.computeCapacity.bookFirm, { ...firmArgs, gameId: collision.gameId }))
    .toEqual({ ok: false, reason: "firm_committed" });
  expect(await t.run(ctx => reservedCapacityCash(ctx, h.owner))).toBe(17_000);
  expect(await t.run(ctx => reservedCapacityCash(ctx, f.owner))).toBe(12_000);
  expect(await h.as.mutation(api.computeCapacity.withdrawOffer, { offerId })).toEqual({ ok: false, reason: "firm_committed" });
  expect(await h.assign()).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await h.move(0)).toEqual({ moved: false, reason: "gpu_leased" });
  await expect(h.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active");
  await expect(f.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active");

  await advance(START + 32_000);
  expect((await board(a))?.receipts[0]).toMatchObject({
    jobId: aJob.id, status: "paused", pauseReason: "outbid", checkpointAt: START + 32_000, workedMs: 30_000, paidCents: 2000,
  });
  expect((await jobs(a.owner))[0]).toMatchObject({ id: aJob.id, elapsed: 30, status: "paused" });
  expect((await board(b))?.receipts[0]).toMatchObject({ status: "running", endsAt: firm.startsAt });

  await advance(firm.startsAt);
  const bJob = (await jobs(b.owner))[0]!;
  expect(bJob).toMatchObject({ elapsed: 28, status: "paused" });
  expect((await board(b))?.receipts[0]).toMatchObject({ status: "paused", pauseReason: "firm", workedMs: 28_000, paidCents: 2800 });
  expect((await board(f))?.receipts[0]).toMatchObject({ status: "running", workedMs: 0 });
  expect(await models(a.gameId)).toHaveLength(0);
  expect(await models(b.gameId)).toHaveLength(0);
  const rebid = { bookingId: first.bookingId, bidCents: 4000, expectedRevision: 0 };
  expect(await a.as.mutation(api.computeCapacity.rebidSpot, rebid)).toEqual(first);
  expect(await a.as.mutation(api.computeCapacity.rebidSpot, rebid)).toEqual(first);
  expect((await board(a))?.receipts[0]).toMatchObject({ status: "paused", bidCents: 4000, bidRevision: 1, overtrainBracket: 4 });
  expect((await jobs(a.owner))[0]).toMatchObject({ id: aJob.id, elapsed: 30, spec: aJob.spec });
  expect(await wallet(a.owner)).toMatchObject({ money: 1480, data: 0 });

  const late = firm.endsAt + 10_000;
  await advance(late);
  expect(await models(f.gameId)).toMatchObject([{ gameId: f.gameId, createdAt: firm.startsAt + 7575 }]);
  expect(await models(a.gameId)).toHaveLength(0);
  expect(await models(b.gameId)).toHaveLength(0);
  expect((await board(a))?.receipts[0]).toMatchObject({ status: "running", workedMs: 30_000, endsAt: late + 303, jobId: aJob.id });
  expect((await board(f))?.receipts[0]).toMatchObject({ status: "settled", priceCents: 12_000, paidCents: 757, refundedCents: 11_243 });
  await advance(late + 303);
  expect(await models(a.gameId)).toMatchObject([{ gameId: a.gameId, createdAt: late + 303, trainingDataTokens: 2000 }]);
  expect((await board(b))?.receipts[0]).toMatchObject({ status: "running", workedMs: 28_000, endsAt: late + 2606, jobId: bJob.id });
  await advance(late + 2606);
  expect(await models(b.gameId)).toMatchObject([{ gameId: b.gameId, createdAt: late + 2606, trainingDataTokens: 2000 }]);
  expect(await models(h.gameId)).toEqual([]);
  expect(await wallet(a.owner)).toMatchObject({ money: 1479.60, data: 0 });
  expect(await wallet(b.owner)).toMatchObject({ money: 1469.70, data: 0 });
  expect(await wallet(f.owner)).toMatchObject({ money: 1492.43, data: 0 });
  expect(await wallet(h.owner)).toMatchObject({ money: beforeHost + 58.27 });
  expect(await t.run(ctx => reservedCapacityCash(ctx, h.owner))).toBe(0);
  expect(await t.run(ctx => reservedCapacityCash(ctx, a.owner))).toBe(0);
  expect(await t.run(ctx => ctx.db.query("jgPoses").collect())).toEqual([]);
  const { trySpawnDailyBills } = await import("../convex/bills");
  await t.run(ctx => trySpawnDailyBills(ctx, h.gameId, START + 3_600_001));
  await t.run(ctx => trySpawnDailyBills(ctx, a.gameId, START + 3_600_001));
  const electricity = (gameId: Id<"games">) => t.run(async ctx => (await ctx.db.query("bills")
    .withIndex("by_game_id", q => q.eq("gameId", gameId)).collect()).filter(bill => bill.billType === "electricity"));
  const tariff = getDailyModifier(new Date(START)).electricityMult;
  const metered = Math.floor((60_606 + 7575) / 3_600_000 * 0.12 * 500 * tariff * 100) / 100;
  expect(await electricity(h.gameId)).toMatchObject([{ amount: metered, description: "Electricity: metered GPU exchange work" }]);
  expect(await electricity(a.gameId)).toEqual([]);
});

test("an unfunded spot checkpoint waits for explicit rebid and never replays missed work", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet, jobs, models } = fixture();
  const h = await host();
  const r = await player("refill");
  await setWallet(r.owner, { money: 20, data: 2000 });
  const offer = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "slot",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const result = await r.as.mutation(api.computeCapacity.bidSpot, {
    gameId: r.gameId, offerId: offer.offerId, requestId: "spot", bidCents: 2000, baseModelId: BASE, overtrainBracket: 4,
  });
  if (!result.ok) throw new Error(result.reason);
  const board = () => r.as.query(api.computeCapacity.board, { gameId: r.gameId });
  const receipt = async () => (await board())!.receipts[0];
  const advance = async (at: number) => {
    setSystemTime(at);
    const dueAt = (await t.run(ctx => ctx.db.get(offer.offerId)))!.dueAt!;
    await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: offer.offerId, dueAt });
  };
  await advance(START + 30_000);
  const checkpoint = (await jobs(r.owner))[0]!;
  expect(checkpoint).toMatchObject({ elapsed: 30, status: "paused" });
  await t.run(async ctx => {
    const { _id: _offerId, _creationTime: _offeredAt, wakeId: _wake, ...terms } = (await ctx.db.get(offer.offerId))!;
    const { _id: _bookingId, _creationTime: _bookedAt, ...booking } = (await ctx.db.get(result.bookingId))!;
    for (let i = 0; i < 24; i++) {
      await ctx.db.insert("gpuCapacityOffers", { ...terms, hostOwnerId: `other-${i}`, expiresAt: terms.expiresAt + i + 1 });
      await ctx.db.insert("gpuCapacityBookings", {
        ...booking, requestId: `past-${i}`, status: "refunded", live: false,
      });
    }
  });
  const privateBoard = (await board())!;
  expect(privateBoard.offers).toHaveLength(24);
  expect(privateBoard.offers.some(row => row.offerId === offer.offerId)).toBe(false);
  expect(privateBoard.spotRebid).toEqual({ bookingId: result.bookingId, offerId: offer.offerId, minBidCents: 1000, bidRevision: 0 });
  expect((await h.as.query(api.computeCapacity.board, { gameId: h.gameId }))!.receipts[0]?.bookingId).toBe(result.bookingId);
  expect(privateBoard.receipts[0]?.bookingId).toBe(result.bookingId);
  expect(await receipt()).toMatchObject({ status: "paused", pauseReason: "insufficient_funds", workedMs: 30_000, heldCents: 0 });
  await setWallet(r.owner, { money: 20 });
  await advance(START + 90_000);
  expect(await models(r.gameId)).toEqual([]);
  expect((await jobs(r.owner))[0]).toEqual(checkpoint);
  const rebid = { bookingId: result.bookingId, bidCents: 2000, expectedRevision: 0 };
  expect(await r.as.mutation(api.computeCapacity.rebidSpot, rebid)).toEqual(result);
  expect(await r.as.mutation(api.computeCapacity.rebidSpot, rebid)).toEqual(result);
  await advance(START + 90_303);
  expect(await models(r.gameId)).toMatchObject([{ createdAt: START + 90_303, trainingDataTokens: 2000 }]);
  expect(await wallet(r.owner)).toMatchObject({ money: 19.8, data: 0 });
});

test("cancelled spot cash and data settle once, with no data refund after partial work", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet, jobs, models } = fixture();
  const h = await host();
  const a = await player("cancel-running");
  const b = await player("cancel-waiting");
  await Promise.all([setWallet(a.owner, { data: 2000 }), setWallet(b.owner, { data: 500 })]);
  const offer = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "slot",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const bid = (actor: typeof a, overtrainBracket: number) => actor.as.mutation(api.computeCapacity.bidSpot, {
    gameId: actor.gameId, offerId: offer.offerId, requestId: "spot", bidCents: 3000, baseModelId: BASE, overtrainBracket,
  });
  const first = await bid(a, 4);
  const second = await bid(b, 1);
  if (!first.ok || !second.ok) throw new Error("Could not commit spot bids");
  setSystemTime(START + 8000);
  const cancel = (actor: typeof a, bookingId: typeof first.bookingId) => actor.as.mutation(api.computeCapacity.cancelSpot, { bookingId });
  expect(await cancel(b, first.bookingId)).toEqual({ ok: false, reason: "booking_unavailable" });
  expect(await cancel(b, second.bookingId)).toEqual(second);
  expect(await cancel(b, second.bookingId)).toEqual(second);
  expect(await wallet(b.owner)).toMatchObject({ money: 1500, data: 500 });
  await expect(a.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active");
  expect(await cancel(a, first.bookingId)).toEqual(first);
  expect(await a.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await cancel(a, first.bookingId)).toEqual(first);
  expect(await wallet(a.owner)).toMatchObject({ money: 1492, data: 0 });
  expect(await jobs(a.owner)).toEqual([]);
  expect(await models(a.gameId)).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(first.bookingId))).toMatchObject({ status: "cancelled", workedMs: 8000, paidCents: 800, refundedCents: 2200 });
  expect(await h.as.mutation(api.computeCapacity.withdrawOffer, { offerId: offer.offerId })).toEqual(offer);
  expect(await h.assign()).toEqual({ ok: true });
});

test("withdrawal drains a funded slice and renters can carry or explicitly discard their checkpoints", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet, jobs, models } = fixture();
  const h = await host();
  const nextHost = await host(false, "replacement", 70.5);
  const r = await player("draining");
  const waiter = await player("withdraw-waiter");
  const beforeOldHost = (await wallet(h.owner)).money!;
  const beforeNewHost = (await wallet(nextHost.owner)).money!;
  await Promise.all([setWallet(r.owner, { data: 2000 }), setWallet(waiter.owner, { data: 500 })]);
  const offer = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "slot",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const bid = (actor: typeof r, overtrainBracket: number) => actor.as.mutation(api.computeCapacity.bidSpot, {
    gameId: actor.gameId, offerId: offer.offerId, requestId: "spot", bidCents: 2000, baseModelId: BASE, overtrainBracket,
  });
  const running = await bid(r, 4);
  const waiting = await bid(waiter, 1);
  if (!running.ok || !waiting.ok) throw new Error("Could not commit spot bids");
  const original = (await jobs(r.owner))[0]!;
  setSystemTime(START + 13_000);
  expect(await h.as.mutation(api.computeCapacity.withdrawOffer, { offerId: offer.offerId })).toEqual(offer);
  expect(await h.as.query(api.computeCapacity.board, { gameId: h.gameId, refreshBucket: 1 })).toMatchObject({
    offers: [{ offerId: offer.offerId, retiring: true, canWithdraw: false, firm: null }],
  });
  expect(await r.as.query(api.computeCapacity.board, { gameId: r.gameId })).toMatchObject({ offers: [] });
  expect(await wallet(waiter.owner)).toMatchObject({ money: 1500, data: 0 });
  expect(await t.run(ctx => ctx.db.get(waiting.bookingId))).toMatchObject({ status: "detached", paidCents: 0, refundedCents: 2000 });
  expect((await t.run(ctx => ctx.db.get(running.bookingId)))?.runningUntil).toBe(START + 30_000);
  expect(await h.move(0)).toEqual({ moved: false, reason: "gpu_leased" });
  await expect(h.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active");

  setSystemTime(START + 30_000);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: offer.offerId, dueAt: START + 30_000 });
  expect(await t.run(ctx => ctx.db.get(running.bookingId))).toMatchObject({
    live: false, status: "detached", workedMs: 30_000, paidCents: 2000, heldCents: 0, refundedCents: 0,
  });
  expect(await jobs(r.owner)).toEqual([{ ...original, elapsed: 30, status: "paused" }]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1480, data: 0 });
  expect(await wallet(h.owner)).toMatchObject({ money: beforeOldHost + 20 });
  expect(await t.run(ctx => reservedCapacityCash(ctx, h.owner))).toBe(0);
  expect(await h.move(0)).toEqual({ moved: true });
  expect(await h.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  await t.run(ctx => ctx.db.delete(offer.offerId));
  const cancel = () => waiter.as.mutation(api.computeCapacity.cancelSpot, { bookingId: waiting.bookingId });
  expect(await cancel()).toEqual(waiting);
  expect(await cancel()).toEqual(waiting);
  expect(await wallet(waiter.owner)).toMatchObject({ money: 1500, data: 500 });
  expect(await jobs(waiter.owner)).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(waiting.bookingId))).toMatchObject({ status: "cancelled", paidCents: 0, refundedCents: 2000 });

  setSystemTime(START + 90_000);
  const replacement = await nextHost.as.mutation(api.computeCapacity.offerSlot, {
    gameId: nextHost.gameId, rackId: nextHost.rackId, slotIndex: 0, minBidCents: 3000, firmPriceCents: 12_000, requestId: "replacement",
  });
  if (!replacement.ok) throw new Error(replacement.reason);
  const transfer = { bookingId: running.bookingId, offerId: replacement.offerId, bidCents: 3000, requestId: "carry-checkpoint" };
  const board = () => r.as.query(api.computeCapacity.board, { gameId: r.gameId });
  const hostBoard = () => nextHost.as.query(api.computeCapacity.board, { gameId: nextHost.gameId });
  await t.run(async ctx => {
    const { _id, _creationTime, wakeId: _wake, ...terms } = (await ctx.db.get(replacement.offerId))!;
    for (let i = 0; i < 24; i++) {
      await ctx.db.insert("gpuCapacityOffers", {
        ...terms, hostOwnerId: `incompatible-${i}`, ratedTflops: terms.ratedTflops + 1, expiresAt: terms.expiresAt + i + 1,
      });
    }
  });
  const detached = (await board())!;
  expect(detached.receipts[0]).toMatchObject({ bookingId: running.bookingId, jobId: original.id, status: "detached", workedMs: 30_000 });
  expect(detached.offers.some(row => row.offerId === replacement.offerId)).toBe(false);
  expect(detached.spotReattach).toMatchObject({
    bookingId: running.bookingId, offers: [{ offerId: replacement.offerId, fit: { ok: true, etaMs: 303, reservedDataTokens: 0 } }],
  });
  expect((await hostBoard())?.spotReattach).toBeNull();
  expect((await hostBoard())?.receipts).toEqual([]);
  expect(await waiter.as.mutation(api.computeCapacity.reattachSpot, transfer)).toEqual({ ok: false, reason: "booking_unavailable" });
  expect(await r.as.mutation(api.computeCapacity.reattachSpot, { ...transfer, offerId: detached.offers[0]!.offerId }))
    .toEqual({ ok: false, reason: "incompatible_capacity" });
  const [resumed, competing] = await Promise.all([
    r.as.mutation(api.computeCapacity.reattachSpot, transfer),
    r.as.mutation(api.computeCapacity.reattachSpot, { ...transfer, requestId: "competing-carry" }),
  ]);
  expect([resumed.ok, competing.ok].filter(Boolean)).toHaveLength(1);
  const won = resumed.ok ? resumed : competing;
  if (!won.ok) throw new Error("No reattachment succeeded");
  expect(await r.as.mutation(api.computeCapacity.reattachSpot, resumed.ok ? transfer : { ...transfer, requestId: "competing-carry" }))
    .toEqual(won);
  expect(await jobs(r.owner)).toMatchObject([{
    id: original.id, elapsed: 30, spec: { ...original.spec, capacityBookingId: won.bookingId },
  }]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1450, data: 0 });
  expect((await hostBoard())?.receipts[0]).toMatchObject({ bookingId: won.bookingId, workedMs: 0, heldCents: 3000, paidCents: 0 });
  const dueAt = START + 90_303;
  setSystemTime(dueAt);
  for (let i = 0; i < 2; i++) {
    await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: won.offerId, dueAt });
  }
  expect(await models(r.gameId)).toMatchObject([{
    createdAt: dueAt, name: buildModelName(`${original.id}:${r.owner}:${original.spec.startedAt}`), trainingDataTokens: 2000,
  }]);
  expect(await jobs(r.owner)).toEqual([]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1479.70, data: 0 });
  expect(await wallet(h.owner)).toMatchObject({ money: beforeOldHost + 20 });
  expect(await wallet(nextHost.owner)).toMatchObject({ money: beforeNewHost + 0.30 });
  expect((await hostBoard())?.receipts[0]).toMatchObject({
    role: "host", status: "settled", workedMs: 303, heldCents: 0, paidCents: 30, refundedCents: 2970,
  });
  expect((await board())?.receipts).toMatchObject([
    { bookingId: won.bookingId, role: "renter", status: "settled", workedMs: 30_303, paidCents: 30, refundedCents: 2970 },
    { bookingId: running.bookingId, role: "renter", status: "refunded", workedMs: 30_000, paidCents: 2000, refundedCents: 0 },
  ]);
});

test("expiry settles only funded work and a new host can finish the same checkpoint", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet, jobs, models } = fixture();
  const h = await host();
  const nextHost = await host(false, "replacement", 70.5);
  const r = await player("expiring");
  const beforeOldHost = (await wallet(h.owner)).money!;
  const beforeNewHost = (await wallet(nextHost.owner)).money!;
  await setWallet(r.owner, { data: 2000 });
  const list = (actor: typeof h) => actor.as.mutation(api.computeCapacity.offerSlot, {
    gameId: actor.gameId, rackId: actor.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "slot",
  });
  const old = await list(h);
  if (!old.ok) throw new Error(old.reason);
  const expiresAt = START + 3_600_000;
  setSystemTime(expiresAt - 40_000);
  const first = await r.as.mutation(api.computeCapacity.bidSpot, {
    gameId: r.gameId, offerId: old.offerId, requestId: "original", bidCents: 4321, baseModelId: BASE, overtrainBracket: 4,
  });
  if (!first.ok) throw new Error(first.reason);
  const original = (await jobs(r.owner))[0]!;
  setSystemTime(expiresAt - 124);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: old.offerId, dueAt: expiresAt - 10_000 });
  expect(await wallet(r.owner)).toMatchObject({ money: 1413.58, data: 0 });
  setSystemTime(expiresAt + 10_000);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: old.offerId, dueAt: expiresAt });
  expect(await t.run(ctx => ctx.db.get(old.offerId))).toMatchObject({ live: false });
  expect(await t.run(ctx => ctx.db.get(first.bookingId))).toMatchObject({
    live: false, status: "detached", paidCents: 4338, refundedCents: 4304, heldCents: 0,
    workedMs: 30_124, checkpointAt: expiresAt,
  });
  expect(await jobs(r.owner)).toMatchObject([{ id: original.id, status: "paused", elapsed: 30.124, spec: original.spec }]);
  expect(await models(r.gameId)).toEqual([]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1456.62, data: 0 });
  expect(await wallet(h.owner)).toMatchObject({ money: beforeOldHost + 43.38 });
  expect(await h.move(0)).toEqual({ moved: true });

  const next = await list(nextHost);
  if (!next.ok) throw new Error(next.reason);
  const resume = await r.as.mutation(api.computeCapacity.reattachSpot, {
    bookingId: first.bookingId, offerId: next.offerId, bidCents: 5001, requestId: "replacement",
  });
  if (!resume.ok) throw new Error(resume.reason);
  const completesAt = expiresAt + 10_179;
  setSystemTime(completesAt + 5000);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: old.offerId, dueAt: expiresAt });
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: next.offerId, dueAt: completesAt });
  expect(await t.run(ctx => ctx.db.get(resume.bookingId))).toMatchObject({
    status: "settled", paidCents: 29, refundedCents: 4972, heldCents: 0, workedMs: 30_303, checkpointAt: completesAt,
  });
  expect(await models(r.gameId)).toMatchObject([{
    createdAt: completesAt, name: buildModelName(`${original.id}:${r.owner}:${original.spec.startedAt}`), trainingDataTokens: 2000,
  }]);
  expect(await jobs(r.owner)).toEqual([]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1456.33, data: 0 });
  expect(await wallet(h.owner)).toMatchObject({ money: beforeOldHost + 43.38 });
  expect(await wallet(nextHost.owner)).toMatchObject({ money: beforeNewHost + 0.29 });
  expect(await t.run(ctx => reservedCapacityCash(ctx, h.owner))).toBe(0);
  expect(await t.run(ctx => reservedCapacityCash(ctx, nextHost.owner))).toBe(0);
});

test("a renter reset clears a detached checkpoint without reopening its old booking", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet, jobs, models } = fixture();
  const h = await host();
  const r = await player("reset-portable");
  await setWallet(r.owner, { data: 2000 });
  const offer = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "old",
  });
  if (!offer.ok) throw new Error(offer.reason);
  const bid = await r.as.mutation(api.computeCapacity.bidSpot, {
    gameId: r.gameId, offerId: offer.offerId, bidCents: 2000, requestId: "reset", baseModelId: BASE, overtrainBracket: 4,
  });
  if (!bid.ok) throw new Error(bid.reason);
  await h.as.mutation(api.computeCapacity.withdrawOffer, { offerId: offer.offerId });
  setSystemTime(START + 30_000);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId: offer.offerId, dueAt: Date.now() });
  expect(await t.run(ctx => ctx.db.get(bid.bookingId))).toMatchObject({ status: "detached" });
  expect(await r.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const newOffer = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "new",
  });
  if (!newOffer.ok) throw new Error(newOffer.reason);
  expect(await r.as.mutation(api.computeCapacity.reattachSpot, {
    bookingId: bid.bookingId, offerId: newOffer.offerId, bidCents: 1000, requestId: "stale-reset",
  })).toEqual({ ok: false, reason: "checkpoint_unavailable" });
  expect(await jobs(r.owner)).toEqual([]);
  expect(await models(r.gameId)).toEqual([]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1480, data: 0 });
  expect(await t.run(ctx => ctx.db.get(bid.bookingId))).toMatchObject({ status: "cancelled", paidCents: 2000, heldCents: 0 });
});

test("firm quotes have a refresh margin and reject a new commitment after their published cutoff", async () => {
  const { t, host, player, fundCapacity: setWallet, wallet } = fixture();
  const h = await host(true);
  const r = await player("firm-before-cutoff");
  const late = await player("firm-after-cutoff");
  await Promise.all([setWallet(r.owner, { data: 500 }), setWallet(late.owner, { data: 500 })]);
  const list = (slotIndex: number) => h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex, minBidCents: 1000, firmPriceCents: 12_000, requestId: `slot-${slotIndex}`,
  });
  const [offer, other] = [await list(0), await list(1)];
  if (!offer.ok || !other.ok) throw new Error("Could not list firm slots");
  setSystemTime(START + 29_900);
  const board = (actor: typeof r) => actor.as.query(api.computeCapacity.board, { gameId: actor.gameId });
  const quote = (await board(r))!.offers.find(row => row.offerId === offer.offerId)!.firm!;
  expect(quote).toMatchObject({ startsAt: START + 90_000, quoteExpiresAt: START + 60_000 });
  const args = {
    gameId: r.gameId, offerId: offer.offerId, baseModelId: BASE, requestId: "firm",
    startsAt: quote.startsAt, endsAt: quote.endsAt, quotedPriceCents: quote.priceCents,
  };
  setSystemTime(quote.quoteExpiresAt);
  const committed = await r.as.mutation(api.computeCapacity.bookFirm, args);
  expect(committed).toMatchObject({ ok: true });
  setSystemTime(quote.quoteExpiresAt + 1);
  expect(await r.as.mutation(api.computeCapacity.bookFirm, args)).toEqual(committed);
  expect(await late.as.mutation(api.computeCapacity.bookFirm, { ...args, gameId: late.gameId, offerId: other.offerId }))
    .toEqual({ ok: false, reason: "quote_changed" });
  expect(await wallet(late.owner)).toMatchObject({ money: 1500, data: 500 });
  const fresh = (await board(late))!.offers.find(row => row.offerId === other.offerId)!.firm!;
  expect(fresh.quoteExpiresAt).toBeGreaterThan(quote.quoteExpiresAt + 15_000);
  expect(await t.run(ctx => reservedCapacityCash(ctx, h.owner))).toBe(12_000);
});

test("only earned cash buys spot or firm work; a late completion keeps its booked quality and meters the cooler", async () => {
  const { t, host, player, setWallet, fundCapacity, wallet, jobs, models } = fixture();
  const h = await host(true);
  const r = await player("starter-then-earned");
  expect(await h.as.mutation(api.store.buy, { gameId: h.gameId, itemId: "rusty_case_fan" })).toMatchObject({ ok: true });
  expect(await h.as.mutation(api.rack.cool, { gameId: h.gameId, rackId: h.rackId, coolingUnitId: "rusty_case_fan" }))
    .toEqual({ installed: true });
  const listing = await h.as.mutation(api.computeCapacity.offerSlot, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, minBidCents: 1000, firmPriceCents: 12_000, requestId: "funded-host",
  });
  if (!listing.ok) throw new Error(listing.reason);
  await setWallet(r.owner, { data: 500 });
  const { offerId } = listing;
  const quote = (await r.as.query(api.computeCapacity.board, { gameId: r.gameId }))!.offers[0]!.firm!;
  expect(quote.fit).toEqual({ ok: false, reason: "insufficient_earned_cash" });
  const firm = { gameId: r.gameId, offerId, baseModelId: BASE, requestId: "funded-firm", startsAt: quote.startsAt,
    endsAt: quote.endsAt, quotedPriceCents: quote.priceCents };
  expect(await r.as.mutation(api.computeCapacity.bookFirm, firm)).toEqual({ ok: false, reason: "insufficient_earned_cash" });
  expect(await r.as.mutation(api.computeCapacity.bidSpot, {
    gameId: r.gameId, offerId, baseModelId: BASE, requestId: "grant-funded-bid", bidCents: 1000,
  })).toEqual({ ok: false, reason: "insufficient_earned_cash" });
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 500 });

  await fundCapacity(r.owner, {});
  expect(await r.as.mutation(api.computeCapacity.bookFirm, firm)).toMatchObject({ ok: true });
  const job = (await jobs(r.owner))[0]!;
  const quality = job.spec.committedQuality!;
  expect(quality.trainingEfficiencyBoost).toBe(1);
  const completedAt = quote.startsAt + job.duration * 1000;
  setSystemTime(completedAt + 1000);
  expect(await r.as.mutation(api.upgrades.buyPersonalUpgrade, {
    gameId: r.gameId, upgradeId: "development_workstation",
  })).toEqual({ purchased: true });
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId, dueAt: quote.startsAt });
  const seed = `${job.id}:${job.spec.startedBy}:${job.spec.startedAt}`;
  const pinned = rollTrainedModel({
    seed, ...quality, baseModelId: job.spec.baseModelId, trainingType: job.spec.trainingType,
    tflopsUsed: job.spec.tflopsUsed, trainingWorkTokens: job.spec.workTokens, overtrainBracket: job.spec.overtrainBracket,
    rngUnits: trainingRngUnits(seed), now: completedAt,
  }).model;
  expect(await models(r.gameId)).toMatchObject([{ tokensPerSecond: pinned.tokensPerSecond, benchmarkScore: pinned.benchmarkScore, createdAt: completedAt }]);
  const modelCost = Math.floor(job.duration * 1000 * quote.priceCents / 120_000);
  expect(await t.run(async ctx => (await readPlayerState(ctx, h.owner)).earnedPeerCashCents)).toBe(modelCost);
  const expectedEnergyCents = 0.145 * 500 * job.duration / 3600 * getDailyModifier(new Date(quote.startsAt)).electricityMult * 100;
  const { computeEnergyAccount } = await import("../convex/computeEnergy");
  const energy = async () => (await t.run(ctx => computeEnergyAccount(ctx, h.owner)))!.cents;
  expect(await energy()).toBeCloseTo(expectedEnergyCents, 6);

  setSystemTime(quote.endsAt);
  await t.mutation(internal.computeCapacity.advanceCapacity, { offerId, dueAt: quote.endsAt });
  setSystemTime(START + 3_600_001);
  await setWallet(h.owner, { data: 500 });
  expect(await h.assign(1)).toEqual({ ok: true });
  expect(await h.as.mutation(api.models.train, { gameId: h.gameId, baseModelId: BASE })).toEqual({ started: true });
  const electricity = async () => (await h.as.query(api.bills.overview, { gameId: h.gameId }))?.forecast.bills
    .find(row => row.billType === "electricity");
  const beforeWithdrawal = await electricity();
  expect(beforeWithdrawal?.description).toContain("0.145 kW");
  expect(await h.as.mutation(api.computeCapacity.withdrawOffer, { offerId })).toEqual(listing);
  expect(await electricity()).toEqual(beforeWithdrawal);
  await setWallet(h.owner, { money: 0 });
  const { trySpawnDailyBills } = await import("../convex/bills");
  await t.run(ctx => trySpawnDailyBills(ctx, h.gameId, Date.now()));
  const billed = Math.floor(expectedEnergyCents);
  expect(await energy()).toBeCloseTo(expectedEnergyCents - billed, 6);
  expect(await t.run(ctx => ctx.db.query("bills").withIndex("by_game_open_compute", q =>
    q.eq("gameId", h.gameId).eq("paidAt", undefined).gt("meteredComputeCents", undefined)).unique()))
    .toMatchObject({ meteredComputeCents: billed });
  expect(await h.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  expect(await energy()).toBeCloseTo(expectedEnergyCents, 6);
});

test("offer pages keep their cursor as time advances and stop before expired rows", async () => {
  const { host, player } = fixture();
  const h = await host(true);
  const r = await player("paging-renter");
  const old = await h.offer("older", 0);
  setSystemTime(START + 60_000);
  const fresh = await h.offer("newer", 1);
  const page = (cursor: string | null, endCursor?: string) => r.as.query(api.computeExchange.offers, {
    gameId: r.gameId, paginationOpts: { cursor, numItems: 1, ...(endCursor === undefined ? {} : { endCursor }) },
  });
  const initial = await page(null);
  expect(initial).toMatchObject({ page: [{ offerId: fresh }], isDone: false });
  setSystemTime(START + 120_000);
  expect(await page(null, initial.continueCursor)).toMatchObject({ page: [{ offerId: fresh }] });
  expect(await page(initial.continueCursor)).toMatchObject({ page: [{ offerId: old }] });
  setSystemTime(START + 3_600_001);
  expect(await page(initial.continueCursor)).toMatchObject({ page: [], isDone: true });
  expect(await page(null)).toMatchObject({ page: [{ offerId: fresh }] });
});

function seedPeerEarnings(t: ReturnType<typeof fixture>["t"], owner: string, earnedPeerCashCents = PRICE) {
  return t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, earnedPeerCashCents })));
}

function earnedBalance(t: ReturnType<typeof fixture>["t"], owner: string) {
  return t.query(async ctx => (await readPlayerState(ctx, owner)).earnedPeerCashCents);
}

test("a peer slot funds only delivered work, with a no-rack offline renter and a single acceptance winner", async () => {
  const { t, host, player, rent, settle, wallet, jobs, models, setWallet } = fixture();
  const h = await host(true);
  const a = await player("renter-a");
  const b = await player("renter-b");
  const beforeHost = (await wallet(h.owner)).money!;
  const offerId = await h.offer();
  expect(await h.offer()).toBe(offerId);
  expect(await wallet(h.owner)).toMatchObject({ money: beforeHost });
  expect(await h.as.query(api.computeExchange.listableSlots, { gameId: h.gameId })).toMatchObject([
    { slotIndex: 0, status: "open", canOffer: false }, { slotIndex: 1, status: "available", canOffer: true },
  ]);
  expect((await a.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: a.gameId })).page).toMatchObject([
    { offerId, ownOffer: false, fit: { ok: false, reason: "insufficient_earned_cash" } },
  ]);
  await Promise.all([seedPeerEarnings(t, a.owner), seedPeerEarnings(t, b.owner)]);
  expect((await a.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: a.gameId })).page).toMatchObject([
    { offerId, ownOffer: false, fit: { ok: true, etaMs: expect.any(Number) } },
  ]);
  expect(await rent(h, offerId, "self")).toEqual({ ok: false, reason: "self_trade" });
  expect(await rent(b, offerId, "stale-price", PRICE + 1)).toEqual({ ok: false, reason: "quote_changed" });
  const bids = await Promise.all([rent(a, offerId, "book"), rent(b, offerId, "book")]);
  expect(bids.filter(result => result.ok)).toHaveLength(1);
  const winner = bids[0]?.ok ? a : b;
  const loser = winner === a ? b : a;
  const booking = bids.find(result => result.ok);
  if (!booking?.endsAt || !booking.etaMs) throw new Error("No booked window");
  expect(await rent(winner, offerId, "book")).toEqual(booking);
  expect(await rent(winner, offerId, "book", PRICE + 1)).toEqual({ ok: false, reason: "request_conflict" });
  expect(await wallet(winner.owner)).toMatchObject({ money: 1376.55, data: 0 });
  expect(await wallet(loser.owner)).toMatchObject({ money: 1500, data: 0 });
  const record = await t.run(ctx => ctx.db.get(offerId));
  expect(record).toMatchObject({ status: "active", heldCents: PRICE, includedDataTokens: 500, reservedDataTokens: 0, ratedTflops: 11 });
  expect(await jobs(winner.owner)).toMatchObject([{ id: record?.jobId, spec: { leaseOfferId: offerId, workTokens: 500, tflopsUsed: 11 } }]);
  expect((await winner.as.query(api.world.scene, { gameId: winner.gameId })).racks).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("jgPoses").collect())).toEqual([]);
  expect((await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "computeExchange:finishLease")).toHaveLength(2);

  await settle(offerId);
  expect(await models(winner.gameId)).toEqual([]);
  expect(await h.assign(0, "scraping")).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.inference.assignCard, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0.9, lane: "training",
  })).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await h.move(0)).toEqual({ moved: false, reason: "gpu_leased" });
  expect(await h.move(1, 0)).toEqual({ moved: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.rack.cool, {
    gameId: h.gameId, rackId: h.rackId, coolingUnitId: "rusty_case_fan",
  })).toEqual({ installed: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.rack.uncool, { gameId: h.gameId, rackId: h.rackId })).toEqual({ uninstalled: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.build.pickup, {
    gameId: h.gameId, itemId: "starter_rack", playerX: 63.8, playerZ: 10.5,
  })).toEqual({ pickedUp: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.runtime.runCommand, {
    serverId: h.serverId, command: MOVE_RACK_HARDWARE_COMMAND,
    input: { rackInstanceId: h.rackId, from: { kind: "slot", slot: 0 }, to: { kind: "stock" } },
  })).toEqual({ ok: false, reason: SERVER_ONLY_COMMAND_REASON });
  await expect(h.as.mutation(api.world.startOverWorld, { displayName: "host" })).rejects.toThrow("GPU leases are active until");
  await expect(winner.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active until");
  await expect(t.mutation(internal.world.wipeAllGameplayData, {})).rejects.toThrow("active GPU leases");

  await setWallet(winner.owner, { data: 1000 });
  expect(await winner.as.mutation(api.models.train, { gameId: winner.gameId, baseModelId: BASE })).toEqual({
    started: false, reason: "Already training",
  });
  expect(await h.assign(1)).toEqual({ ok: true });
  await setWallet(h.owner, { data: 500 });
  expect(await h.as.mutation(api.models.train, { gameId: h.gameId, baseModelId: BASE })).toEqual({ started: true });
  expect((await jobs(h.owner))[0]?.spec.tflopsUsed).toBe(11);

  setSystemTime(START + booking.etaMs);
  await t.mutation(internal.models.tickTrainingQueuesBatch, {
    players: [{ homeGameId: winner.gameId, serverId: h.serverId, userId: winner.owner }], nowMs: Date.now(),
  });
  expect(await models(winner.gameId)).toEqual([]);
  await Promise.all([settle(offerId), settle(offerId)]);
  expect(await models(winner.gameId)).toMatchObject([{ baseModelId: BASE, trainingDataTokens: 500, tflopsUsed: 11 }]);
  expect(await jobs(winner.owner)).toEqual([]);
  expect(await wallet(h.owner)).toMatchObject({ money: beforeHost });
  expect(await h.assign()).toEqual({ ok: false, reason: "gpu_leased" });

  setSystemTime(booking.endsAt + 9_000);
  await Promise.all([settle(offerId), settle(offerId)]);
  const receipt = (await winner.as.query(api.computeExchange.leases, { paginationOpts: PAGINATION, role: "renter" })).page;
  const output = (await models(winner.gameId))[0]!;
  expect(receipt).toMatchObject([{ offerId, status: "settled", heldCents: 0, paidCents: PRICE, refundedCents: 0, modelId: output._id }]);
  expect(await winner.as.mutation(api.models.reveal, { modelId: output._id })).toEqual({ revealed: true });
  expect((await loser.as.query(api.computeExchange.leases, { paginationOpts: PAGINATION, role: "renter" })).page).toEqual([]);
  expect(Math.round(((await wallet(h.owner)).money! - beforeHost) * 100)).toBe(PRICE);
  expect(await earnedBalance(t, h.owner)).toBe(PRICE);
  expect(await earnedBalance(t, winner.owner)).toBe(0);
  expect(await earnedBalance(t, loser.owner)).toBe(PRICE);
  expect(await models(winner.gameId)).toHaveLength(1);
  expect((await h.as.query(api.world.scene, { gameId: h.gameId })).racks).toMatchObject([{
    ownerUserId: h.owner, installedHardwareModuleIds: ["gpu_1", "gpu_1"],
  }]);
  expect(await h.assign()).toEqual({ ok: true });
});

test("move, assignment and reset races cannot leave an active offer without the exact spare slot", async () => {
  for (const edit of ["move", "assign", "reset"] as const) {
    const { t, host, player, rent } = fixture();
    const h = await host();
    const r = await player("renter");
    await seedPeerEarnings(t, r.owner);
    const offerId = await h.offer();
    const edited = edit === "move" ? h.move(0) : edit === "assign" ? h.assign() :
      h.as.mutation(api.world.startOverWorld, { displayName: h.owner });
    const [editResult, booking] = await Promise.allSettled([edited, rent(r, offerId, `race-${edit}`)]);
    expect(booking.status).toBe("fulfilled");
    const row = await t.run(ctx => ctx.db.get(offerId));
    if (booking.status === "fulfilled" && booking.value.ok) {
      expect(row?.status).toBe("active");
      if (editResult.status === "fulfilled") {
        expect(editResult.value).toMatchObject(edit === "move" ? { moved: false } : { ok: false });
      } else {
        expect(String(editResult.reason)).toContain("GPU leases are active");
      }
    } else {
      expect(row?.status).toBe("withdrawn");
      expect(editResult.status).toBe("fulfilled");
    }
  }
});

test("rejects invalid terms, low funds, bad fit and a pinned host-local job before holding cash", async () => {
  const { t, host, player, rent, wallet, setWallet } = fixture();
  const h = await host(true);
  const r = await player("renter");
  const offerId = await h.offer();
  expect(await h.as.mutation(api.computeExchange.offerGpu, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, requestId: "fraction", priceCents: 20.25, durationCode: "short",
  })).toEqual({ ok: false, reason: "invalid_price" });
  await expect(r.as.mutation(api.computeExchange.offerGpu, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 1, requestId: "foreign", priceCents: PRICE, durationCode: "short",
  })).rejects.toThrow("Unauthorized");
  await setWallet(r.owner, { money: 20 });
  expect(await rent(r, offerId, "no-funds")).toEqual({ ok: false, reason: "insufficient_funds" });
  await setWallet(r.owner, { money: 1500, data: 8_000 });
  await t.run(ctx => grantUnlock(ctx, r.owner, modelUnlockId("qwither_2")));
  expect(await r.as.mutation(api.computeExchange.rentAndTrain, {
    gameId: r.gameId, offerId, requestId: "fit", quotedPriceCents: PRICE, baseModelId: "qwither_2",
  })).toEqual({ ok: false, reason: "model_does_not_fit" });
  expect(await h.assign(1)).toEqual({ ok: true });
  await setWallet(h.owner, { data: 500 });
  expect(await h.as.mutation(api.models.train, { gameId: h.gameId, baseModelId: BASE })).toEqual({ started: true });
  expect(await rent(r, offerId, "not-spare")).toEqual({ ok: false, reason: "host_training" });
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 8000 });
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "open" });
});

test("a post-queue failure rolls back data, job, offer and schedule", async () => {
  const { t, player, rent, wallet, jobs, setWallet } = fixture();
  const r = await player("renter");
  await setWallet(r.owner, { money: 1500, data: 500 });
  await t.run(ctx => ctx.db.insert("npcMarketUsage", { lane: "compute_supply", epoch: Math.floor(START / 3_600_000), bucket: "pool", units: 0, cents: -1 }));
  await expect(rent(r, "cloud-starter", "bad-quota-accounting", 4_000)).rejects.toThrow("Invalid compute quota adjustment");
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 500 });
  expect(await jobs(r.owner)).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("gpuLeaseOffers").collect())).toEqual([]);
  expect((await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "computeExchange:finishLease")).toEqual([]);
});

test("a missing leased job returns the exact money and reserved data only once", async () => {
  const { t, host, player, rent, settle, wallet, setWallet, models } = fixture();
  const h = await host();
  const r = await player("renter");
  const beforeHost = await wallet(h.owner);
  await setWallet(r.owner, { data: 300 });
  await seedPeerEarnings(t, r.owner);
  const offerId = await h.offer();
  const booking = await rent(r, offerId, "book");
  if (!booking.ok || !booking.endsAt) throw new Error("No booked window");
  expect(await wallet(r.owner)).toMatchObject({ money: 1376.55, data: 0 });
  expect(await earnedBalance(t, r.owner)).toBe(0);
  await t.run(async ctx => {
    const state = await readTrainingStateForOwner(ctx, r.owner, Date.now());
    await writeTrainingStateForOwner(ctx, r.owner, { ...state, queue: { ...state.queue, jobs: [] } });
  });
  setSystemTime(booking.endsAt + 15_000);
  await t.mutation(internal.computeExchange.reconcileDueLeases, {});
  await Promise.all([settle(offerId), settle(offerId)]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 300 });
  expect(await earnedBalance(t, r.owner)).toBe(PRICE);
  expect(await wallet(h.owner)).toEqual(beforeHost);
  expect(await models(r.gameId)).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "refunded", refundedCents: PRICE, paidCents: 0, heldCents: 0 });
  expect(await h.assign()).toEqual({ ok: true });
  expect((await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))?.supply.fit.ok).toBe(true);
});

test("NPC rental refunds and old player lease holds settle total cash without creating earned cash", async () => {
  for (const kind of ["npc-refund", "legacy-refund", "legacy-payout"] as const) {
    const { t, host, player, rent, settle, wallet } = fixture();
    const h = await host();
    const r = await player("renter");
    const beforeHost = (await wallet(h.owner)).money!;
    const npc = kind === "npc-refund";
    if (!npc) await seedPeerEarnings(t, r.owner);
    const cost = npc ? 4_000 : PRICE;
    const booking = await rent(r, npc ? "cloud-starter" : await h.offer(), "migration-book", cost);
    if (!booking.ok || booking.endsAt === undefined) throw new Error("Expected committed work");
    await t.run(async ctx => {
      if (!npc) await ctx.db.patch(booking.offerId, { earnedHold: undefined });
      if (kind !== "legacy-payout") {
        const state = await readTrainingStateForOwner(ctx, r.owner, Date.now());
        await writeTrainingStateForOwner(ctx, r.owner, { ...state, queue: { ...state.queue, jobs: [] } });
      }
    });
    setSystemTime(booking.endsAt);
    await Promise.all([settle(booking.offerId), settle(booking.offerId)]);
    expect(await earnedBalance(t, h.owner)).toBe(0);
    expect(await earnedBalance(t, r.owner)).toBe(0);
    if (kind === "legacy-payout") {
      expect((await wallet(r.owner)).money).toBe(1500 - cost / 100);
      expect((await wallet(h.owner)).money).toBe(beforeHost + cost / 100);
      expect(await t.run(ctx => ctx.db.get(booking.offerId))).toMatchObject({ status: "settled", paidCents: cost });
    } else {
      expect((await wallet(r.owner)).money).toBe(1500);
      expect((await wallet(h.owner)).money).toBe(beforeHost);
      expect(await t.run(ctx => ctx.db.get(booking.offerId))).toMatchObject({ status: "refunded", refundedCents: cost });
    }
  }
});

test.each([[40, 4000], [60, 5000]])("a failed cloud rental restores the exact earned share of a $%i wallet", async (money, earned) => {
  const { t, player, rent, settle, setWallet, wallet } = fixture();
  const renter = await player("mixed-cloud-hold");
  await setWallet(renter.owner, { money });
  await seedPeerEarnings(t, renter.owner, earned);
  const result = await rent(renter, "cloud-starter", "failed-cloud-work", 4000);
  if (!result.ok || result.endsAt === undefined) throw new Error("Expected a cloud hold");
  expect(await earnedBalance(t, renter.owner)).toBe((money - 40) * 100);
  await t.run(async ctx => {
    const state = await readTrainingStateForOwner(ctx, renter.owner, Date.now());
    await writeTrainingStateForOwner(ctx, renter.owner, { ...state, queue: { ...state.queue, jobs: [] } });
  });
  setSystemTime(result.endsAt);
  await Promise.all([settle(result.offerId), settle(result.offerId)]);
  expect((await wallet(renter.owner)).money).toBe(money);
  expect(await earnedBalance(t, renter.owner)).toBe(earned);
});

test("NPC supply and work have bounded quotes, real completions, and quotas that survive reset", async () => {
  const { t, host, player, rent, settle, wallet, setWallet, models } = fixture();
  const h = await host();
  const r = await player("renter");
  const hostStart = (await wallet(h.owner)).money!;
  const cloudQuote = (await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))!.supply;
  await seedPeerEarnings(t, r.owner);
  const idleOffer = await h.offer();
  const peerEta = (await r.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: r.gameId })).page[0]?.fit;
  expect(peerEta?.ok && cloudQuote.fit.ok && peerEta.etaMs > cloudQuote.fit.etaMs).toBe(true);
  const work = (requestId: string) => h.as.mutation(api.computeExchange.acceptNpcGpuWork, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, orderId: "warmup", requestId,
  });
  const firstWork = await work("first-work");
  if (!firstWork.ok || !firstWork.endsAt) throw new Error("Missing NPC work booking");
  expect(await work("first-work")).toEqual(firstWork);
  expect(await t.run(ctx => ctx.db.get(idleOffer))).toMatchObject({ status: "withdrawn" });
  expect(await wallet(h.owner)).toMatchObject({ money: hostStart });
  expect(await h.assign()).toEqual({ ok: false, reason: "gpu_leased" });
  for (let index = 0; index < 3; index++) {
    if (index > 0) await setWallet(r.owner, { data: 500 });
    const booking = await rent(r, cloudQuote.offerId, `cloud-${index}`, cloudQuote.priceCents);
    if (!booking.ok || !booking.endsAt) throw new Error("Missing NPC supply booking");
    setSystemTime(booking.endsAt + 10_000);
    await settle(booking.offerId);
  }
  expect(await models(r.gameId)).toHaveLength(3);
  expect(await wallet(r.owner)).toMatchObject({ money: 1380, data: 0 });
  expect(await rent(r, cloudQuote.offerId, "cloud-cap", cloudQuote.priceCents)).toEqual({ ok: false, reason: "npc_capacity_exhausted" });
  await settle(firstWork.offerId);
  const secondWork = await work("second-work");
  if (!secondWork.ok || !secondWork.endsAt) throw new Error("Missing second NPC work booking");
  setSystemTime(secondWork.endsAt + 1);
  await Promise.all([settle(secondWork.offerId), settle(secondWork.offerId)]);
  expect(Math.round(((await wallet(h.owner)).money! - hostStart) * 100)).toBe(13_000);
  expect(await earnedBalance(t, h.owner)).toBe(13_000);
  expect(await work("work-cap")).toEqual({ ok: false, reason: "npc_capacity_exhausted" });

  expect(await r.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const newLab = await r.as.mutation(api.world.bootstrapWorld, { displayName: r.owner });
  expect(newLab.gameId).not.toBe(r.gameId);
  expect(await wallet(r.owner)).toMatchObject({ money: 1380, data: 0 });
  expect((await r.as.query(api.computeExchange.npcOptions, { gameId: newLab.gameId! }))?.supply.remaining).toBe(0);
  expect((await r.as.query(api.computeExchange.leases, { role: "renter", paginationOpts: PAGINATION })).page).toHaveLength(3);
  expect((await rent(r, cloudQuote.offerId, "cloud-0", cloudQuote.priceCents)).ok).toBe(true);
});

test("retiring a stale lab preserves the live owner's racks, wallet and current lab", async () => {
  const { t, host, wallet } = fixture();
  const h = await host();
  const offerId = await h.offer();
  const before = await wallet(h.owner);
  setSystemTime(START + 2_000);
  const latest = await t.run(async ctx => {
    const old = await ctx.db.get(h.gameId);
    if (!old) throw new Error("Expected an existing lab");
    const { _id, _creationTime, ...lab } = old;
    return ctx.db.insert("games", { ...lab, name: "Latest lab", createdAt: Date.now(), updatedAt: Date.now() });
  });
  expect(await h.as.mutation(api.world.bootstrapWorld, { displayName: h.owner })).toMatchObject({ gameId: latest, created: false });
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "withdrawn" });
  for (let round = 0; round < 12; round++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await t.finishInProgressScheduledFunctions();
  }
  expect(await t.run(ctx => ctx.db.get(h.gameId))).toBeNull();
  expect((await h.as.query(api.world.scene, { gameId: latest })).racks).toMatchObject([{ id: h.rackId }]);
  expect(await wallet(h.owner)).toEqual(before);
});

test("first and repeat fit quotes distinguish included data from the renter's own reserved inputs", async () => {
  const { t, host, player, rent, settle, setWallet } = fixture();
  const h = await host();
  const r = await player("renter");
  await seedPeerEarnings(t, r.owner);
  await h.offer();
  await setWallet(r.owner, { data: 300 });
  const cloud = async () => (await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))!.supply;
  const peer = async () => (await r.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: r.gameId })).page[0]!;
  const first = await cloud();
  const partialCover = { ok: true, includedDataTokens: 200, reservedDataTokens: 300 };
  expect(first.fit).toMatchObject(partialCover);
  expect((await peer()).fit).toMatchObject(partialCover);
  const booking = await rent(r, first.offerId, "first", first.priceCents);
  if (!booking.ok || !booking.endsAt) throw new Error("Missing starter booking");
  setSystemTime(booking.endsAt + 1);
  await settle(booking.offerId);
  expect((await cloud()).fit).toEqual({ ok: false, reason: "insufficient_data" });
  expect((await peer()).fit).toEqual({ ok: false, reason: "insufficient_data" });
  await setWallet(r.owner, { data: 500 });
  const fullyReserved = { ok: true, includedDataTokens: 0, reservedDataTokens: 500 };
  expect((await cloud()).fit).toMatchObject(fullyReserved);
  expect((await peer()).fit).toMatchObject(fullyReserved);
});
