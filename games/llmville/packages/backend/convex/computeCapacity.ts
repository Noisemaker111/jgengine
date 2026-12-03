import { v } from "convex/values";
import { enqueueTraining, pauseTraining, type TrainingJob } from "@llmville/game/game/runtime/trainingQueue";
import { BASE_MODELS, getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { computeModelVramFootprintGb } from "@llmville/game/models/quantization";
import { isBaseModelUnlockedForGame } from "@llmville/game/models/scraping";
import { computeTrainingDurationMs, decideTrainingStart } from "@llmville/game/models/trainingTransition";
import { computeUpgradeEffects } from "@llmville/game/user/personalUpgrades";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import { bookingJob, finishBooking, reconcileCapacity } from "./computeCapacityDispatch";
import {
  capacityBookings, capacityHostOffers, capacityRenter, FIRM_BLOCK_MS, MAX_CAPACITY_OFFERS,
  MAX_CAPACITY_PRICE_CENTS, MAX_SPOT_BIDS, SPOT_SLICE_MS,
} from "./computeCapacityState";
import { currentLab, renterLease, slotLease } from "./computeLeaseState";
import { readHostSlot, reservedSlotStillInstalled, userRow } from "./computeSlot";
import { canReserveLeaseCash, currencyBalanceForOwner, deductCurrency, moneyCents, settleReservedCash } from "./currency";
import { earnedPeerCashCents, readPlayerState } from "./playerProfile";
import { readTrainingQuality } from "./models";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "./training";
import { readModelCatalog } from "./unlocks";

const OFFER_TTL_MS = 3_600_000;
const FIRM_QUOTE_BUFFER_MS = 15_000;
const MAX_FIRM_LEAD_MS = 2 * SPOT_SLICE_MS + FIRM_QUOTE_BUFFER_MS;
const BOARD_LIMIT = 24;
type Offer = Doc<"gpuCapacityOffers">;
type Booking = Doc<"gpuCapacityBookings">;
type Rejected = { ok: false; reason: string };
type OfferResult = Rejected | { ok: true; offerId: Id<"gpuCapacityOffers"> };
type BookingResult = Rejected | { ok: true; offerId: Id<"gpuCapacityOffers">; bookingId: Id<"gpuCapacityBookings"> };

const rejected = (reason: string): Rejected => ({ ok: false, reason });
const accepted = (booking: Booking): BookingResult => ({ ok: true, offerId: booking.offerId, bookingId: booking._id });
const validPrice = (price: number) => Number.isSafeInteger(price) && price > 0 && price <= MAX_CAPACITY_PRICE_CENTS;
const validRequest = (id: string) => /^[A-Za-z0-9_-]{1,80}$/.test(id);
const validBracket = (bracket: number) => Number.isInteger(bracket) && bracket >= 1 && bracket <= 4;

async function viewer(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  return identity && !isBotActorExternalId(identity.subject) ? identity.subject : null;
}

async function trainingInputs(ctx: QueryCtx, game: Doc<"games">, now: number) {
  const owner = game.createdBy;
  const [state, player, user, catalog, lease, booking] = await Promise.all([
    readTrainingStateForOwner(ctx, owner, now), readPlayerState(ctx, owner), userRow(ctx, owner),
    readModelCatalog(ctx, game), renterLease(ctx, owner), capacityRenter(ctx, owner),
  ]);
  return {
    state, data: player.economy["data"] ?? 0, wallet: moneyCents(player.economy["money"] ?? 0), earnedCash: earnedPeerCashCents(player), catalog, booking,
    alreadyTraining: state.queue.jobs.length > 0 || lease !== null || booking !== null,
    durationMultiplier: computeUpgradeEffects(user).trainingDurationMultiplier,
  };
}

function workload(
  inputs: Awaited<ReturnType<typeof trainingInputs>>, offer: Offer, baseModelId: string, overtrainBracket: number,
  owner: string, now: number, maxMs: number, priceCents: number,
) {
  if (!validBracket(overtrainBracket)) return rejected("invalid_overtrain_bracket");
  if (inputs.alreadyTraining) return rejected("already_training");
  if (inputs.wallet === null) return rejected("wallet_limit");
  if (inputs.wallet < priceCents) return rejected("insufficient_funds");
  if (inputs.earnedCash < priceCents) return rejected("insufficient_earned_cash");
  const baseModel = getBaseModelDefinition(baseModelId);
  if (!baseModel) return rejected("unknown_base_model");
  if (!isBaseModelUnlockedForGame(inputs.catalog, baseModel)) return rejected("base_model_locked");
  const decision = decideTrainingStart({
    baseModel, isUnlocked: true, overtrainBracket, gameDataTokens: inputs.data, hasActiveTraining: false,
    racks: [], computeAssignments: null, powerCapacityKw: 0, trainingDurationMultiplier: inputs.durationMultiplier,
    startedBy: owner, now, leasedCompute: { ratedTflops: offer.ratedTflops, vramGb: offer.vramGb, includedDataTokens: 0 },
  });
  if (!decision.started) return rejected(decision.reason);
  const { spec, reserveDataTokens } = decision;
  const etaMs = computeTrainingDurationMs(spec.workTokens, spec.drainTokensPerSecond, spec.durationMultiplier);
  return etaMs <= maxMs ? { ok: true as const, etaMs, reservedDataTokens: reserveDataTokens, spec } : rejected("lease_too_short");
}

function fitQuote(fit: ReturnType<typeof workload>) {
  return fit.ok ? { ok: true as const, etaMs: fit.etaMs, reservedDataTokens: fit.reservedDataTokens } : fit;
}

function firmWindow(now: number) {
  const startsAt = Math.ceil((now + SPOT_SLICE_MS + FIRM_QUOTE_BUFFER_MS) / SPOT_SLICE_MS) * SPOT_SLICE_MS;
  return { startsAt, endsAt: startsAt + FIRM_BLOCK_MS, quoteExpiresAt: startsAt - SPOT_SLICE_MS };
}

export const offerSlot = mutation({
  args: {
    gameId: v.id("games"), rackId: v.string(), slotIndex: v.number(),
    minBidCents: v.number(), firmPriceCents: v.number(), requestId: v.string(),
  },
  handler: async (ctx, { gameId, rackId, slotIndex, minBidCents, firmPriceCents, requestId }): Promise<OfferResult> => {
    const owner = await viewer(ctx);
    if (!owner) return rejected("unauthorized");
    if (!validRequest(requestId)) return rejected("invalid_request_id");
    if (!validPrice(minBidCents) || !validPrice(firmPriceCents)) return rejected("invalid_price");
    if (!Number.isSafeInteger(slotIndex) || slotIndex < 0) return rejected("invalid_slot");
    const prior = await ctx.db.query("gpuCapacityOffers").withIndex("by_host_request", q =>
      q.eq("hostOwnerId", owner).eq("requestId", requestId)).unique();
    if (prior) return prior.hostGameId === gameId && prior.rackId === rackId && prior.slotIndex === slotIndex
      && prior.minBidCents === minBidCents && prior.firmPriceCents === firmPriceCents
      ? { ok: true, offerId: prior._id } : rejected("request_conflict");
    const game = await currentLab(ctx, owner);
    if (!game || game._id !== gameId) return rejected("lab_closing");
    const now = Date.now();
    const offers = await capacityHostOffers(ctx, owner);
    if (offers.some(offer => offer.rackId === rackId && offer.slotIndex === slotIndex)) return rejected("slot_already_offered");
    if (offers.length >= MAX_CAPACITY_OFFERS) return rejected("offer_limit");
    const legacy = await slotLease(ctx, owner, rackId, slotIndex, "open");
    if (legacy && legacy.expiresAt > now) return rejected("slot_already_offered");
    const slot = await readHostSlot(ctx, game, rackId, slotIndex);
    if (!slot.ok) return slot;
    const { hardwareId, vramGb, ratedTflops, rackPlacedAt, chunkKey } = slot;
    const expiresAt = now + OFFER_TTL_MS;
    const offerId = await ctx.db.insert("gpuCapacityOffers", {
      live: true, hostOwnerId: owner, hostGameId: gameId, requestId, rackId, slotIndex, rackPlacedAt,
      chunkKey, hardwareId, vramGb, ratedTflops, minBidCents, firmPriceCents, expiresAt, dueAt: expiresAt,
    });
    const wakeId = await ctx.scheduler.runAt(expiresAt, internal.computeCapacity.advanceCapacity, { offerId, dueAt: expiresAt });
    await ctx.db.patch(offerId, { wakeId });
    return { ok: true, offerId };
  },
});

export const withdrawOffer = mutation({
  args: { offerId: v.id("gpuCapacityOffers") },
  handler: async (ctx, { offerId }): Promise<OfferResult> => {
    const [owner, offer] = await Promise.all([viewer(ctx), ctx.db.get(offerId)]);
    if (!offer || offer.hostOwnerId !== owner) return rejected("offer_unavailable");
    if (!offer.live || offer.retiring) return { ok: true, offerId };
    if ((await capacityBookings(ctx, offerId)).some(row => row.kind === "firm")) return rejected("firm_committed");
    await ctx.db.patch(offerId, { retiring: true });
    await reconcileCapacity(ctx, { ...offer, retiring: true }, Date.now());
    return { ok: true, offerId };
  },
});

const bookingArgs = {
  gameId: v.id("games"), offerId: v.id("gpuCapacityOffers"), baseModelId: v.string(),
  overtrainBracket: v.optional(v.number()), requestId: v.string(),
};
type BookingInput = {
  gameId: Id<"games">; offerId: Id<"gpuCapacityOffers">; baseModelId: string; overtrainBracket?: number;
  requestId: string; price: number; kind: "spot" | "firm"; startsAt?: number; endsAt?: number;
};

async function commitBooking(ctx: MutationCtx, args: BookingInput): Promise<BookingResult> {
  const owner = await viewer(ctx);
  if (!owner) return rejected("unauthorized");
  if (!validRequest(args.requestId)) return rejected("invalid_request_id");
  if (!validPrice(args.price)) return rejected("invalid_price");
  const bracket = args.overtrainBracket ?? 1;
  if (!validBracket(bracket)) return rejected("invalid_overtrain_bracket");
  const prior = await ctx.db.query("gpuCapacityBookings").withIndex("by_renter_request", q =>
    q.eq("renterOwnerId", owner).eq("requestId", args.requestId)).unique();
  if (prior) return !prior.resumedFrom && prior.renterGameId === args.gameId && prior.offerId === args.offerId && prior.kind === args.kind
    && prior.baseModelId === args.baseModelId && prior.overtrainBracket === bracket && prior.quotedPriceCents === args.price
    && (args.kind === "spot" || (prior.startsAt === args.startsAt && prior.endsAt === args.endsAt))
    ? accepted(prior) : rejected("request_conflict");
  const [game, offer] = await Promise.all([currentLab(ctx, owner), ctx.db.get(args.offerId)]);
  const now = Date.now();
  if (!game || game._id !== args.gameId) return rejected("lab_closing");
  if (!offer?.live || offer.retiring || offer.expiresAt <= now) return rejected("offer_unavailable");
  if (offer.hostOwnerId === owner) return rejected("self_trade");
  const rows = await capacityBookings(ctx, offer._id);
  if (args.kind === "spot") {
    if (args.price < offer.minBidCents) return rejected("bid_below_minimum");
    if (rows.filter(row => row.kind === "spot").length >= MAX_SPOT_BIDS) return rejected("candidate_limit");
  } else {
    if (args.price !== offer.firmPriceCents || args.startsAt === undefined || args.endsAt === undefined
      || !Number.isSafeInteger(args.startsAt) || args.startsAt % SPOT_SLICE_MS !== 0
      || args.startsAt < now + SPOT_SLICE_MS || args.startsAt > now + MAX_FIRM_LEAD_MS
      || args.endsAt !== args.startsAt + FIRM_BLOCK_MS || args.endsAt > offer.expiresAt) return rejected("quote_changed");
    if (rows.some(row => row.kind === "firm")) return rejected("firm_committed");
  }
  if (!await reservedSlotStillInstalled(ctx, offer)) return rejected("offer_unavailable");
  const inputs = await trainingInputs(ctx, game, now);
  const fit = workload(inputs, offer, args.baseModelId, bracket, owner, now,
    args.kind === "firm" ? FIRM_BLOCK_MS : offer.expiresAt - now, args.price);
  if (!fit.ok) return fit;
  const hostBalance = moneyCents(await currencyBalanceForOwner(ctx, offer.hostOwnerId, "money"));
  if (inputs.wallet === null || hostBalance === null ||
      !await canReserveLeaseCash(ctx, owner, inputs.wallet - args.price, args.price) ||
      !await canReserveLeaseCash(ctx, offer.hostOwnerId, hostBalance, args.price)) return rejected("wallet_limit");

  const jobId = `job-${inputs.state.queue.nextId}`;
  const bookingId = await ctx.db.insert("gpuCapacityBookings", {
    offerId: offer._id, hostOwnerId: offer.hostOwnerId, renterOwnerId: owner, renterGameId: game._id,
    hardwareId: offer.hardwareId, requestId: args.requestId, live: true, kind: args.kind,
    status: args.kind === "firm" ? "booked" : "queued", bidRevision: 0,
    quotedPriceCents: args.price, priceCents: args.price, chargeRemainder: 0, heldCents: args.price, earnedHold: true, paidCents: 0, refundedCents: 0,
    reservedDataTokens: fit.reservedDataTokens, baseModelId: args.baseModelId, overtrainBracket: bracket,
    jobId, etaMs: fit.etaMs, workedMs: 0,
    ...(args.startsAt === undefined ? {} : { startsAt: args.startsAt, endsAt: args.endsAt }),
  });
  const committedQuality = await readTrainingQuality(ctx, game, owner, now);
  const enqueued = enqueueTraining(inputs.state.queue, { ...fit.spec, gameId: game._id, capacityBookingId: bookingId, committedQuality });
  if (!enqueued.ok || enqueued.job.id !== jobId) throw new Error("Capacity booking failed to commit training spec");
  const data = await deductCurrency(ctx, game._id, "data", fit.reservedDataTokens);
  if (!data.success) throw new Error(data.reason);
  await settleReservedCash(ctx, owner, -args.price, "earned");
  await writeTrainingStateForOwner(ctx, owner, { queue: pauseTraining(enqueued.state, jobId), lastTickAtMs: now });
  await reconcileCapacity(ctx, offer, now);
  return { ok: true, bookingId, offerId: offer._id };
}

export const bidSpot = mutation({
  args: { ...bookingArgs, bidCents: v.number() },
  handler: (ctx, args): Promise<BookingResult> => commitBooking(ctx, { ...args, kind: "spot", price: args.bidCents }),
});

export const bookFirm = mutation({
  args: { ...bookingArgs, startsAt: v.number(), endsAt: v.number(), quotedPriceCents: v.number() },
  handler: (ctx, args): Promise<BookingResult> => commitBooking(ctx, { ...args, kind: "firm", price: args.quotedPriceCents }),
});

export const rebidSpot = mutation({
  args: { bookingId: v.id("gpuCapacityBookings"), bidCents: v.number(), expectedRevision: v.number() },
  handler: async (ctx, { bookingId, bidCents, expectedRevision }): Promise<BookingResult> => {
    const [owner, booking] = await Promise.all([viewer(ctx), ctx.db.get(bookingId)]);
    if (!booking || booking.renterOwnerId !== owner || booking.kind !== "spot") return rejected("booking_unavailable");
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return rejected("quote_changed");
    if (booking.bidRevision === expectedRevision + 1 && booking.priceCents === bidCents) return accepted(booking);
    if (!booking.live || booking.bidRevision !== expectedRevision) return rejected("quote_changed");
    const offer = await ctx.db.get(booking.offerId);
    const now = Date.now();
    if (!offer?.live || offer.retiring || offer.expiresAt <= now) return rejected("offer_unavailable");
    if (!validPrice(bidCents) || bidCents < offer.minBidCents) return rejected("invalid_price");
    const refund = booking.runningFrom === undefined ? Math.max(0, booking.heldCents - bidCents) : 0;
    if (refund > 0) await settleReservedCash(ctx, booking.renterOwnerId, refund, booking.earnedHold ? "earned" : "regular");
    await ctx.db.patch(bookingId, {
      priceCents: bidCents, bidRevision: booking.bidRevision + 1,
      heldCents: booking.heldCents - refund, refundedCents: booking.refundedCents + refund,
      ...(booking.pauseReason === "insufficient_funds" ? { pauseReason: "outbid" as const } : {}),
    });
    await reconcileCapacity(ctx, offer, now);
    return accepted(booking);
  },
});

function reattachFit(
  offer: Offer, booking: Booking, job: TrainingJob, rows: Booking[], wallet: number | null, earnedCash: number, now: number, bidCents: number,
) {
  if (offer.hostOwnerId === booking.renterOwnerId) return rejected("self_trade");
  if (bidCents < offer.minBidCents) return rejected("bid_below_minimum");
  if (rows.filter(row => row.kind === "spot").length >= MAX_SPOT_BIDS) return rejected("candidate_limit");
  const base = getBaseModelDefinition(job.spec.baseModelId);
  if (offer.ratedTflops !== job.spec.tflopsUsed || !base || offer.vramGb < computeModelVramFootprintGb(base.paramsB, "fp16")) {
    return rejected("incompatible_capacity");
  }
  const etaMs = booking.etaMs - booking.workedMs;
  if (etaMs > offer.expiresAt - now) return rejected("lease_too_short");
  if (wallet === null) return rejected("wallet_limit");
  if (wallet < bidCents) return rejected("insufficient_funds");
  if (earnedCash < bidCents) return rejected("insufficient_earned_cash");
  return { ok: true as const, etaMs, reservedDataTokens: 0 };
}

export const reattachSpot = mutation({
  args: { bookingId: v.id("gpuCapacityBookings"), offerId: v.id("gpuCapacityOffers"), bidCents: v.number(), requestId: v.string() },
  handler: async (ctx, { bookingId, offerId, bidCents, requestId }): Promise<BookingResult> => {
    const [owner, booking] = await Promise.all([viewer(ctx), ctx.db.get(bookingId)]);
    if (!owner || !booking || booking.renterOwnerId !== owner || booking.kind !== "spot") return rejected("booking_unavailable");
    if (!validRequest(requestId)) return rejected("invalid_request_id");
    if (!validPrice(bidCents)) return rejected("invalid_price");
    const prior = await ctx.db.query("gpuCapacityBookings").withIndex("by_renter_request", q =>
      q.eq("renterOwnerId", owner).eq("requestId", requestId)).unique();
    if (prior) return prior.resumedFrom === bookingId && prior.offerId === offerId && prior.quotedPriceCents === bidCents
      ? accepted(prior) : rejected("request_conflict");
    if (booking.status !== "detached") return rejected("checkpoint_unavailable");

    const now = Date.now();
    const [game, offer, state, player] = await Promise.all([
      currentLab(ctx, owner), ctx.db.get(offerId), readTrainingStateForOwner(ctx, owner, now),
      readPlayerState(ctx, owner),
    ]);
    if (!game || game._id !== booking.renterGameId) return rejected("lab_closing");
    const job = state.queue.jobs.find(job => bookingJob(booking, job));
    if (!job || job.status !== "paused") return rejected("checkpoint_unavailable");
    if (!offer?.live || offer.retiring || offer.expiresAt <= now || offer._id === booking.offerId) return rejected("offer_unavailable");
    const wallet = moneyCents(player.economy["money"] ?? 0);
    const fit = reattachFit(offer, booking, job, await capacityBookings(ctx, offerId), wallet, earnedPeerCashCents(player), now, bidCents);
    if (!fit.ok) return fit;
    if (!await reservedSlotStillInstalled(ctx, offer)) return rejected("offer_unavailable");
    const hostBalance = moneyCents(await currencyBalanceForOwner(ctx, offer.hostOwnerId, "money"));
    if (wallet === null || hostBalance === null ||
        !await canReserveLeaseCash(ctx, owner, wallet - bidCents, bidCents) ||
        !await canReserveLeaseCash(ctx, offer.hostOwnerId, hostBalance, bidCents)) return rejected("wallet_limit");

    const newId = await ctx.db.insert("gpuCapacityBookings", {
      offerId, hostOwnerId: offer.hostOwnerId, renterOwnerId: owner, renterGameId: game._id,
      hardwareId: offer.hardwareId, requestId, live: true, kind: "spot", status: "queued", bidRevision: 0,
      quotedPriceCents: bidCents, priceCents: bidCents, chargeRemainder: 0, heldCents: bidCents, earnedHold: true, paidCents: 0, refundedCents: 0,
      reservedDataTokens: booking.reservedDataTokens, baseModelId: booking.baseModelId, overtrainBracket: booking.overtrainBracket,
      jobId: booking.jobId, etaMs: booking.etaMs, workedMs: booking.workedMs,
      ...(booking.checkpointAt === undefined ? {} : { checkpointAt: booking.checkpointAt }),
      resumedFrom: bookingId, initialWorkedMs: booking.workedMs,
    });
    await ctx.db.patch(bookingId, { status: "refunded" });
    await settleReservedCash(ctx, owner, -bidCents, "earned");
    await writeTrainingStateForOwner(ctx, owner, {
      ...state, queue: { ...state.queue, jobs: state.queue.jobs.map(entry => entry === job
        ? { ...job, spec: { ...job.spec, capacityBookingId: newId } } : entry) },
    });
    await reconcileCapacity(ctx, offer, now);
    return { ok: true, bookingId: newId, offerId };
  },
});

async function cancelSpotBooking(ctx: MutationCtx, booking: Booking, now: number) {
  const offer = booking.live ? await ctx.db.get(booking.offerId) : null;
  if (offer?.live) await reconcileCapacity(ctx, offer, now, { cancelId: booking._id });
  else if (booking.live || booking.status === "detached") await finishBooking(ctx, booking, "cancelled", now);
}

export const cancelSpot = mutation({
  args: { bookingId: v.id("gpuCapacityBookings") },
  handler: async (ctx, { bookingId }): Promise<BookingResult> => {
    const [owner, booking] = await Promise.all([viewer(ctx), ctx.db.get(bookingId)]);
    if (!booking || booking.renterOwnerId !== owner || booking.kind !== "spot") return rejected("booking_unavailable");
    await cancelSpotBooking(ctx, booking, Date.now());
    return accepted(booking);
  },
});

export async function releaseCapacityForLab(ctx: MutationCtx, game: Doc<"games">) {
  const [offers, renter] = await Promise.all([
    capacityHostOffers(ctx, game.createdBy), capacityRenter(ctx, game.createdBy),
  ]);
  const now = Date.now();
  for (const offer of offers) {
    if (offer.hostGameId !== game._id) continue;
    if ((await capacityBookings(ctx, offer._id)).some(row => row.kind === "firm")) throw new Error("Firm reservation blocks lab closure");
    await reconcileCapacity(ctx, offer, now, { close: true });
  }
  if (renter?.renterGameId === game._id) {
    if (renter.kind === "firm") throw new Error("Firm reservation blocks lab closure");
    await cancelSpotBooking(ctx, renter, now);
  }
}

export const advanceCapacity = internalMutation({
  args: { offerId: v.id("gpuCapacityOffers"), dueAt: v.number() },
  handler: async (ctx, { offerId, dueAt }): Promise<void> => {
    const offer = await ctx.db.get(offerId);
    const now = Date.now();
    if (offer?.dueAt === dueAt && now >= dueAt) await reconcileCapacity(ctx, offer, now);
  },
});

async function reconcilePage(ctx: MutationCtx, cutoff: number, cursor: string | null) {
  const due = await ctx.db.query("gpuCapacityOffers").withIndex("by_live_due", q =>
    q.eq("live", true).gt("dueAt", undefined).lte("dueAt", cutoff)).paginate({ cursor, numItems: BOARD_LIMIT });
  for (const offer of due.page) {
    if (offer.dueAt !== undefined) {
      await ctx.scheduler.runAfter(0, internal.computeCapacity.advanceCapacity, { offerId: offer._id, dueAt: offer.dueAt });
    }
  }
  if (!due.isDone) {
    await ctx.scheduler.runAfter(0, internal.computeCapacity.reconcileCapacityPage, { cutoff, cursor: due.continueCursor });
  }
}

export const reconcileDueCapacity = internalMutation({
  args: {},
  handler: (ctx): Promise<void> => reconcilePage(ctx, Date.now(), null),
});

export const reconcileCapacityPage = internalMutation({
  args: { cutoff: v.number(), cursor: v.string() },
  handler: (ctx, { cutoff, cursor }): Promise<void> => reconcilePage(ctx, cutoff, cursor),
});

function receipt(row: Booking, owner: string, now: number) {
  const role = row.renterOwnerId === owner ? "renter" as const : "host" as const;
  const liveWork = row.kind === "firm" && row.status === "running" && row.startsAt !== undefined
    ? Math.max(0, Math.min(row.etaMs, now - row.startsAt))
    : row.runningFrom === undefined || row.runningUntil === undefined ? 0
      : Math.max(0, Math.min(now, row.runningUntil) - row.runningFrom);
  const initialWorkedMs = role === "host" ? row.initialWorkedMs ?? 0 : 0;
  const workedMs = row.workedMs + liveWork - initialWorkedMs;
  const status = role === "host" && row.status === "detached" ? "refunded" : row.status;
  return {
    bookingId: row._id, offerId: row.offerId, role, kind: row.kind, status, pauseReason: row.pauseReason,
    hardwareId: row.hardwareId, baseModelId: row.baseModelId, overtrainBracket: row.overtrainBracket,
    jobId: role === "renter" ? row.jobId : undefined, startsAt: row.startsAt, endsAt: row.endsAt ?? row.runningUntil,
    heldCents: row.heldCents, paidCents: row.paidCents, refundedCents: row.refundedCents, workedMs,
    progress: Math.min(1, workedMs / (row.etaMs - initialWorkedMs)), modelId: role === "renter" ? row.outputModelId : undefined,
    checkpointAt: role === "host" && row.workedMs === initialWorkedMs ? undefined : row.checkpointAt, priceCents: row.priceCents,
    bidCents: row.kind === "spot" ? row.priceCents : undefined, bidRevision: row.kind === "spot" ? row.bidRevision : undefined,
  };
}

async function spotTerms(ctx: QueryCtx, inputs: Awaited<ReturnType<typeof trainingInputs>>, now: number) {
  const booking = inputs.booking;
  if (!booking || booking.kind !== "spot") return { spotRebid: null, spotReattach: null };
  if (booking.live) {
    const offer = await ctx.db.get(booking.offerId);
    const spotRebid = offer?.live && !offer.retiring && offer.expiresAt > now
      ? { bookingId: booking._id, offerId: offer._id, minBidCents: offer.minBidCents, bidRevision: booking.bidRevision } : null;
    return { spotRebid, spotReattach: null };
  }
  const job = inputs.state.queue.jobs.find(job => bookingJob(booking, job));
  if (!job || job.status !== "paused") return { spotRebid: null, spotReattach: null };
  const candidates = await ctx.db.query("gpuCapacityOffers").withIndex("by_open_rating_expires", q =>
    q.eq("live", true).eq("retiring", undefined).eq("ratedTflops", job.spec.tflopsUsed).gt("expiresAt", now))
    .order("desc").take(BOARD_LIMIT + MAX_CAPACITY_OFFERS);
  const offers = await Promise.all(candidates.filter(offer => offer.hostOwnerId !== booking.renterOwnerId)
    .slice(0, BOARD_LIMIT).map(async offer => ({
      offerId: offer._id, hardwareId: offer.hardwareId, vramGb: offer.vramGb, ratedTflops: offer.ratedTflops,
      minBidCents: offer.minBidCents, expiresAt: offer.expiresAt,
      fit: reattachFit(offer, booking, job, await capacityBookings(ctx, offer._id), inputs.wallet, inputs.earnedCash, now, offer.minBidCents),
    })));
  return {
    spotRebid: null,
    spotReattach: { bookingId: booking._id, offers: offers.filter(offer => offer.fit.ok || offer.fit.reason !== "incompatible_capacity") },
  };
}

export const board = query({
  args: { gameId: v.id("games"), baseModelId: v.optional(v.string()), overtrainBracket: v.optional(v.number()), refreshBucket: v.optional(v.number()) },
  handler: async (ctx, { gameId, baseModelId = "llamma_3", overtrainBracket = 1 }) => {
    const owner = await viewer(ctx);
    if (!owner) return null;
    const game = await currentLab(ctx, owner);
    if (game?._id !== gameId) return null;
    const now = Date.now();
    const [publicOffers, ownOffers, inputs, liveHost, asHost, asRenter] = await Promise.all([
      ctx.db.query("gpuCapacityOffers").withIndex("by_live_expires", q => q.eq("live", true).gt("expiresAt", now))
        .order("desc").take(BOARD_LIMIT),
      capacityHostOffers(ctx, owner),
      trainingInputs(ctx, game, now),
      ctx.db.query("gpuCapacityBookings").withIndex("by_host_live", q => q.eq("hostOwnerId", owner).eq("live", true))
        .take(MAX_CAPACITY_OFFERS * (MAX_SPOT_BIDS + 1)),
      ctx.db.query("gpuCapacityBookings").withIndex("by_host", q => q.eq("hostOwnerId", owner)).order("desc").take(BOARD_LIMIT),
      ctx.db.query("gpuCapacityBookings").withIndex("by_renter", q => q.eq("renterOwnerId", owner)).order("desc").take(BOARD_LIMIT),
    ]);
    const available = [...new Map([...ownOffers, ...publicOffers].map(offer => [offer._id, offer])).values()]
      .filter(offer => offer.expiresAt > now && (!offer.retiring || offer.hostOwnerId === owner)).slice(0, BOARD_LIMIT);
    const window = firmWindow(now);
    const [terms, offers] = await Promise.all([spotTerms(ctx, inputs, now), Promise.all(available.map(async offer => {
      const rows = await capacityBookings(ctx, offer._id);
      const ownOffer = offer.hostOwnerId === owner;
      const spotRows = rows.filter(row => row.kind === "spot" && row.pauseReason !== "insufficient_funds");
      const hasFirm = rows.some(row => row.kind === "firm");
      const fit = (time: number, cents: number) => ownOffer ? rejected("self_trade")
        : fitQuote(workload(inputs, offer, baseModelId, overtrainBracket, owner, now, time, cents));
      return {
        offerId: offer._id, hardwareId: offer.hardwareId, vramGb: offer.vramGb, ratedTflops: offer.ratedTflops, expiresAt: offer.expiresAt,
        ownOffer, canWithdraw: ownOffer && !hasFirm && !offer.retiring, retiring: offer.retiring ?? false,
        rackId: ownOffer ? offer.rackId : undefined, slotIndex: ownOffer ? offer.slotIndex : undefined,
        spot: {
          minBidCents: offer.minBidCents,
          leadingBidCents: spotRows.length ? Math.max(...spotRows.map(row => row.priceCents)) : undefined,
          fit: rows.filter(row => row.kind === "spot").length >= MAX_SPOT_BIDS ? rejected("candidate_limit")
            : fit(offer.expiresAt - now, offer.minBidCents),
        },
        firm: hasFirm || offer.retiring || window.endsAt > offer.expiresAt ? null
          : { ...window, priceCents: offer.firmPriceCents, fit: fit(FIRM_BLOCK_MS, offer.firmPriceCents) },
      };
    }))]);
    const active = [...(inputs.booking ? [inputs.booking] : []), ...liveHost];
    const activeIds = new Set(active.map(row => row._id));
    const history = [...asHost, ...asRenter].filter(row => !activeIds.has(row._id)).sort((a, b) => b._creationTime - a._creationTime);
    const receipts = [...active, ...history.slice(0, Math.max(0, BOARD_LIMIT - active.length))].map(row => receipt(row, owner, now));
    const workloads = BASE_MODELS.filter(model => model.sourceType === "open_source" && model.trainingMethod === "fine_tune"
      && model.requiredDataTokens > 0 && isBaseModelUnlockedForGame(inputs.catalog, model))
      .map(model => ({ baseModelId: model.id, name: model.name }));
    return { now, sliceMs: SPOT_SLICE_MS, offers, receipts, workloads, ...terms };
  },
});
