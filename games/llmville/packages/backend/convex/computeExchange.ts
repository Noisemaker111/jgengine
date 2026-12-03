import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { fromMinorUnits, toMinorUnits } from "@jgengine/core/economy/currency";
import { worldChunkKeyAt } from "@llmville/game/datacenter/worldChunks";
import { CURRENCIES } from "@llmville/game/economy/currency";
import { LLMVILLE_GAME_ID } from "@llmville/game/game/runtime/definition";
import { tickTraining } from "@llmville/game/game/runtime/trainingQueue";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { computeAllRackThermalStatesV3, computePowerThrottle, getRackCoolerOverheadKw, rackThermalInputs } from "@llmville/game/infrastructure/infrastructure";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { isBaseModelUnlockedForGame } from "@llmville/game/models/scraping";
import { computeTrainingDurationMs, decideTrainingStart } from "@llmville/game/models/trainingTransition";
import { computeUpgradeEffects } from "@llmville/game/user/personalUpgrades";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import { currentLab, hostLeases, MAX_ACTIVE_HOST_LEASES, MAX_OPEN_OFFERS, renterLease, slotLease } from "./computeLeaseState";
import { canReserveLeaseCash, currencyBalanceForOwner, MAX_LEASE_PRICE_CENTS, moneyCents } from "./currency";
import { ownedClaimChunkKeys } from "./datacenter";
import { startTrainingForGame, writeTrainedModel } from "./models";
import { getOwnerAccess } from "./permissions";
import { patchPlayerState, readPlayerState } from "./playerProfile";
import { helpers } from "./runtime";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "./training";
import { readModelCatalog } from "./unlocks";
import { placedObjectsInChunks, rackSnapshots, selectRacks } from "./worldObjects";

const DURATION_CODE = "short" as const;
const DURATION_MS = 120_000;
const OFFER_WINDOW_MS = 3_600_000;
const LEASE_PAGE_SIZE = 24;
const LEASE_PAGE_READ_LIMITS = { maximumRowsRead: LEASE_PAGE_SIZE, maximumBytesRead: 256 * 1024 };
const MAX_LEASE_SITE_CHUNKS = 24;
const STARTER_MODEL = "llamma_3";
const STARTER_DATA_TOKENS = 500;
const CLOUD_OFFER_ID = "cloud-starter" as const;
const CLOUD_GPU = getHardwareDefinition("gpu_3");
const CLOUD_PRICE_CENTS = 4_000;
const NPC_ORDER_ID = "warmup" as const;
const NPC_WORK_PRICE_CENTS = 6_500;
const NPC_WORK_TFLOP_SECONDS = 500;
const POOL_BUCKET = "pool";
const SUPPLY_LANE = "compute_supply";
const WORK_LANE = "compute_work";
const STARTER_LANE = "compute_starter_data";
const NPC_LIMITS = {
  [SUPPLY_LANE]: { owner: 3, pool: 48 },
  [WORK_LANE]: { owner: 2, pool: 48 },
} as const;
type NpcLane = keyof typeof NPC_LIMITS;
type Lease = Doc<"gpuLeaseOffers">;
type Rating = { ratedTflops: number; vramGb: number };
type Fit = {
  ok: true;
  etaMs: number;
  includedDataTokens: number;
  reservedDataTokens: number;
} | { ok: false; reason: string };
type Result = { ok: true; offerId: Id<"gpuLeaseOffers">; endsAt?: number; etaMs?: number } | { ok: false; reason: string };

const rejected = (reason: string) => ({ ok: false as const, reason });
const validRequest = (id: string) => /^[A-Za-z0-9_-]{1,80}$/.test(id);
const validPrice = (cents: number) => Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_LEASE_PRICE_CENTS;
const validSlot = (slot: number) => Number.isSafeInteger(slot) && slot >= 0;
const shortQuote = { durationCode: DURATION_CODE, durationMs: DURATION_MS };
const cloudRating = { ratedTflops: CLOUD_GPU.trainingPowerFp16, vramGb: CLOUD_GPU.vramGb };
const ownerBucket = (ownerId: string) => `owner:${ownerId}`;
const currentEpoch = (now: number) => Math.floor(now / OFFER_WINDOW_MS);

async function exchangeOwner(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  return identity && !isBotActorExternalId(identity.subject) ? identity.subject : null;
}

async function requireExchangeOwner(ctx: QueryCtx) {
  const owner = await exchangeOwner(ctx);
  if (owner === null) throw new ConvexError("Unauthorized");
  return owner;
}

function accepted(lease: Lease): Result {
  return {
    ok: true, offerId: lease._id,
    ...(lease.endsAt === undefined ? {} : { endsAt: lease.endsAt }),
    ...(lease.etaMs === undefined ? {} : { etaMs: lease.etaMs }),
  };
}

function usage(ctx: QueryCtx, lane: string, epoch: number, bucket: string) {
  return ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q =>
    q.eq("lane", lane).eq("epoch", epoch).eq("bucket", bucket)).unique();
}

async function npcRemaining(ctx: QueryCtx, lane: NpcLane, epoch: number, ownerId: string) {
  const [owner, pool] = await Promise.all([usage(ctx, lane, epoch, ownerBucket(ownerId)), usage(ctx, lane, epoch, POOL_BUCKET)]);
  return Math.max(0, Math.min(NPC_LIMITS[lane].owner - (owner?.units ?? 0), NPC_LIMITS[lane].pool - (pool?.units ?? 0)));
}

async function adjustUsage(ctx: MutationCtx, lane: string, epoch: number, bucket: string, units: number, cents: number) {
  const row = await usage(ctx, lane, epoch, bucket);
  const nextUnits = (row?.units ?? 0) + units;
  const nextCents = (row?.cents ?? 0) + cents;
  if (nextUnits < 0 || !Number.isSafeInteger(nextCents) || nextCents < 0) throw new Error("Invalid compute quota adjustment");
  if (row) await ctx.db.patch(row._id, { units: nextUnits, cents: nextCents });
  else await ctx.db.insert("npcMarketUsage", { lane, epoch, bucket, units: nextUnits, cents: nextCents });
}

async function adjustNpcQuota(ctx: MutationCtx, lane: NpcLane, epoch: number, ownerId: string, units: number, cents = 0) {
  await adjustUsage(ctx, lane, epoch, ownerBucket(ownerId), units, cents);
  await adjustUsage(ctx, lane, epoch, POOL_BUCKET, units, cents);
}

function userRow(ctx: QueryCtx, ownerId: string) {
  return ctx.db.query("users").withIndex("by_external_id", q => q.eq("externalId", ownerId)).unique();
}

async function site(ctx: QueryCtx, game: Doc<"games">) {
  const chunkKeys = await ownedClaimChunkKeys(ctx, game._id);
  if (chunkKeys.length > MAX_LEASE_SITE_CHUNKS) return null;
  const [racks, user, queue] = await Promise.all([
    placedObjectsInChunks(ctx, chunkKeys).then(objects => selectRacks(objects.filter(object => object.ownerUserId === game.createdBy))),
    userRow(ctx, game.createdBy),
    readTrainingStateForOwner(ctx, game.createdBy, Date.now()),
  ]);
  const inputs = rackThermalInputs(rackSnapshots(racks));
  const thermals = new Map(computeAllRackThermalStatesV3(inputs).map(rack => [rack.rackId, rack]));
  const powerDraw = [...thermals.values()].reduce((sum, rack) => sum + rack.rackHeatKw, getRackCoolerOverheadKw(inputs));
  const powerThrottle = computePowerThrottle(powerDraw, computeUpgradeEffects(user).powerCapacityKw);
  return {
    racks,
    rate: (rackId: string, slot: number, tflops: number) =>
      Math.floor(tflops * (thermals.get(rackId)?.cards.find(card => card.slotIndex === slot)?.throttleFactor ?? 0) * powerThrottle),
    localTraining: queue.queue.jobs.some(job => job.spec.leaseOfferId === undefined),
  };
}

async function hostSlot(
  ctx: QueryCtx, game: Doc<"games">, rackId: string, slotIndex: number,
  readSite = () => site(ctx, game),
) {
  if (game.closingAt !== undefined) return rejected("lab_closing");
  const [hostSite, active] = await Promise.all([
    readSite(), slotLease(ctx, game.createdBy, rackId, slotIndex, "active"),
  ]);
  if (active) return rejected("gpu_leased");
  if (!hostSite) return rejected("site_too_large");
  if (hostSite.localTraining) return rejected("host_training");
  const rack = hostSite.racks.find(rack => rack.instanceId === rackId);
  const hardwareId = rack?.installedHardwareModuleIds[slotIndex];
  if (!rack || !hardwareId || rack.assignments[slotIndex]) return rejected("gpu_not_spare");
  const chunkKey = worldChunkKeyAt(rack.position);
  const hardware = getHardwareDefinition(hardwareId);
  const ratedTflops = hostSite.rate(rackId, slotIndex, hardware.trainingPowerFp16);
  if (ratedTflops < 1) return rejected("gpu_unpowered");
  return { ok: true as const, hardwareId, rackPlacedAt: rack.placedAt, chunkKey, ratedTflops, vramGb: hardware.vramGb };
}

async function realOfferSlot(ctx: QueryCtx, lease: Lease, readSite?: typeof site) {
  if (!lease.hostOwnerId || !lease.hostGameId || !lease.rackId || lease.slotIndex === undefined) return rejected("offer_unavailable");
  const game = await currentLab(ctx, lease.hostOwnerId);
  if (!game || game._id !== lease.hostGameId || game.createdBy !== lease.hostOwnerId) return rejected("offer_unavailable");
  const slot = await hostSlot(ctx, game, lease.rackId, lease.slotIndex, () => (readSite ?? site)(ctx, game));
  if (!slot.ok) return slot;
  if (slot.hardwareId !== lease.hardwareId || slot.rackPlacedAt !== lease.rackPlacedAt || slot.chunkKey !== lease.chunkKey) {
    return rejected("offer_unavailable");
  }
  return slot;
}

async function reservedSlotStillInstalled(ctx: QueryCtx, lease: Lease) {
  if (!lease.hostGameId || !lease.chunkKey || lease.slotIndex === undefined) return false;
  const game = await ctx.db.get(lease.hostGameId);
  if (!game || game.createdBy !== lease.hostOwnerId || game.closingAt !== undefined) return false;
  const rack = selectRacks(await placedObjectsInChunks(ctx, [lease.chunkKey])).find(rack => rack.instanceId === lease.rackId);
  return rack !== undefined && rack.ownerUserId === game.createdBy && rack.placedAt === lease.rackPlacedAt
    && rack.installedHardwareModuleIds[lease.slotIndex] === lease.hardwareId && !rack.assignments[lease.slotIndex];
}

async function trainingInputs(ctx: QueryCtx, game: Doc<"games">) {
  const [player, training, user, catalog, starter, active] = await Promise.all([
    readPlayerState(ctx, game.createdBy),
    readTrainingStateForOwner(ctx, game.createdBy, Date.now()),
    userRow(ctx, game.createdBy),
    readModelCatalog(ctx, game),
    usage(ctx, STARTER_LANE, 0, ownerBucket(game.createdBy)),
    renterLease(ctx, game.createdBy),
  ]);
  return {
    data: player.economy["data"] ?? 0,
    moneyCents: moneyCents(player.economy["money"] ?? 0),
    training: training.queue.jobs.length > 0,
    durationMultiplier: computeUpgradeEffects(user).trainingDurationMultiplier,
    starter: (starter?.units ?? 0) === 0,
    alreadyBooked: active !== null,
    catalog,
  };
}

function fitTraining(
  inputs: Awaited<ReturnType<typeof trainingInputs>>,
  rating: Rating,
  baseModelId: string,
  bracket: number,
  durationMs: number,
  now: number,
) {
  if (inputs.alreadyBooked || inputs.training) return rejected("already_training");
  const baseModel = getBaseModelDefinition(baseModelId);
  if (!baseModel) return rejected("unknown_base_model");
  if (baseModel.sourceType !== "open_source" || baseModel.trainingMethod !== "fine_tune" || baseModel.requiredDataTokens <= 0) {
    return rejected("lease_requires_fine_tune");
  }
  if (!isBaseModelUnlockedForGame(inputs.catalog, baseModel)) return rejected("base_model_locked");
  const includedDataTokens = inputs.starter && baseModelId === STARTER_MODEL && bracket === 1
    ? Math.max(0, STARTER_DATA_TOKENS - inputs.data) : 0;
  const decision = decideTrainingStart({
    baseModel, isUnlocked: true, overtrainBracket: bracket, gameDataTokens: inputs.data,
    hasActiveTraining: false, racks: [], computeAssignments: null,
    trainingDurationMultiplier: inputs.durationMultiplier, powerCapacityKw: 0, startedBy: "", now,
    leasedCompute: { ...rating, includedDataTokens },
  });
  if (!decision.started) return rejected(decision.reason);
  const etaMs = computeTrainingDurationMs(decision.spec.workTokens, decision.spec.drainTokensPerSecond, decision.spec.durationMultiplier);
  if (etaMs > durationMs) return rejected("lease_too_short");
  return { ok: true as const, etaMs, includedDataTokens, reservedDataTokens: decision.reserveDataTokens };
}

function preview(
  inputs: Awaited<ReturnType<typeof trainingInputs>> | null,
  rating: Rating,
  priceCents: number,
  durationMs: number,
  now: number,
): Fit {
  if (!inputs) return rejected("renter_lab_required");
  const fit = fitTraining(inputs, rating, STARTER_MODEL, 1, durationMs, now);
  if (!fit.ok) return fit;
  if (inputs.moneyCents === null) return rejected("wallet_limit");
  if (inputs.moneyCents < priceCents) return rejected("insufficient_funds");
  return fit;
}

async function canReserveHostPayout(ctx: QueryCtx, owner: string, priceCents: number) {
  const balance = moneyCents(await currencyBalanceForOwner(ctx, owner, "money"));
  return balance !== null && await canReserveLeaseCash(ctx, owner, balance, priceCents);
}

async function moveMoney(ctx: MutationCtx, ownerId: string, deltaCents: number) {
  await patchPlayerState(ctx, ownerId, (state) => {
    const cents = toMinorUnits(CURRENCIES.money, state.economy["money"] ?? 0) + deltaCents;
    if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("Invalid compute lease wallet adjustment");
    const money = fromMinorUnits(CURRENCIES.money, cents);
    if (toMinorUnits(CURRENCIES.money, money) !== cents) throw new Error("Compute lease wallet exceeds cent precision");
    return { ...state, economy: { ...state.economy, money } };
  });
}

export const offerGpu = mutation({
  args: {
    gameId: v.id("games"), rackId: v.string(), slotIndex: v.number(), durationCode: v.literal(DURATION_CODE),
    priceCents: v.number(), requestId: v.string(),
  },
  handler: async (ctx, args): Promise<Result> => {
    const owner = await requireExchangeOwner(ctx);
    if (!validRequest(args.requestId)) return rejected("invalid_request_id");
    if (!validPrice(args.priceCents)) return rejected("invalid_price");
    if (!validSlot(args.slotIndex)) return rejected("invalid_slot");
    const prior = await ctx.db.query("gpuLeaseOffers").withIndex("by_host_request", q =>
      q.eq("hostOwnerId", owner).eq("hostRequestId", args.requestId)).unique();
    if (prior) return prior.source === "player" && prior.hostGameId === args.gameId && prior.rackId === args.rackId
      && prior.slotIndex === args.slotIndex && prior.priceCents === args.priceCents
      ? accepted(prior) : rejected("request_conflict");
    const { game } = await getOwnerAccess(ctx, args.gameId, undefined);
    if ((await currentLab(ctx, owner))?._id !== game._id || game.closingAt !== undefined) return rejected("lab_closing");
    const now = Date.now();
    const open = await hostLeases(ctx, owner, "open");
    const live = open.filter(offer => offer.expiresAt > now);
    if (live.some(offer => offer.rackId === args.rackId && offer.slotIndex === args.slotIndex)) return rejected("slot_already_offered");
    if (live.length >= MAX_OPEN_OFFERS) return rejected("offer_limit");
    const slot = await hostSlot(ctx, game, args.rackId, args.slotIndex);
    if (!slot.ok) return slot;
    for (const expired of open.filter(offer => offer.expiresAt <= now)) {
      await ctx.db.patch(expired._id, { status: "withdrawn", finishedAt: now });
    }
    const offerId = await ctx.db.insert("gpuLeaseOffers", {
      source: "player", status: "open", hostOwnerId: owner, hostGameId: game._id, hostRequestId: args.requestId,
      rackId: args.rackId, slotIndex: args.slotIndex, chunkKey: slot.chunkKey, rackPlacedAt: slot.rackPlacedAt,
      hardwareId: slot.hardwareId, vramGb: slot.vramGb, priceCents: args.priceCents, ...shortQuote,
      createdAt: now, expiresAt: now + OFFER_WINDOW_MS,
    });
    return { ok: true, offerId };
  },
});

export const withdrawGpuOffer = mutation({
  args: { offerId: v.id("gpuLeaseOffers") },
  handler: async (ctx, args): Promise<Result> => {
    const owner = await exchangeOwner(ctx);
    const offer = await ctx.db.get(args.offerId);
    if (!owner || !offer || offer.source !== "player" || offer.hostOwnerId !== owner) return rejected("offer_unavailable");
    if (offer.status === "withdrawn") return accepted(offer);
    if (offer.status !== "open") return rejected("offer_unavailable");
    await ctx.db.patch(offer._id, { status: "withdrawn", finishedAt: Date.now() });
    return accepted(offer);
  },
});

export const rentAndTrain = mutation({
  args: {
    gameId: v.id("games"), offerId: v.union(v.id("gpuLeaseOffers"), v.literal(CLOUD_OFFER_ID)),
    quotedPriceCents: v.number(), baseModelId: v.string(), overtrainBracket: v.optional(v.number()), requestId: v.string(),
  },
  handler: async (ctx, args): Promise<Result> => {
    const owner = await requireExchangeOwner(ctx);
    const bracket = args.overtrainBracket ?? 1;
    if (!validRequest(args.requestId)) return rejected("invalid_request_id");
    if (!validPrice(args.quotedPriceCents)) return rejected("invalid_price");
    if (!Number.isInteger(bracket) || bracket < 1 || bracket > 4) return rejected("invalid_overtrain_bracket");
    const prior = await ctx.db.query("gpuLeaseOffers").withIndex("by_renter_request", q =>
      q.eq("renterOwnerId", owner).eq("renterRequestId", args.requestId)).unique();
    const cloud = args.offerId === CLOUD_OFFER_ID;
    if (prior) return (cloud ? prior.source === "npc" : prior._id === args.offerId)
      && prior.renterGameId === args.gameId && prior.priceCents === args.quotedPriceCents
      && prior.baseModelId === args.baseModelId && prior.overtrainBracket === bracket
      ? accepted(prior) : rejected("request_conflict");
    const { game } = await getOwnerAccess(ctx, args.gameId, undefined);
    if ((await currentLab(ctx, owner))?._id !== game._id || game.closingAt !== undefined) return rejected("lab_closing");
    const now = Date.now();
    const epoch = currentEpoch(now);
    const offer = args.offerId === CLOUD_OFFER_ID ? null : await ctx.db.get(args.offerId);
    if (!cloud && (!offer || offer.source !== "player" || offer.status !== "open" || offer.expiresAt <= now)) {
      return rejected("offer_unavailable");
    }
    if (offer?.hostOwnerId === owner) return rejected("self_trade");
    const priceCents = offer?.priceCents ?? CLOUD_PRICE_CENTS;
    const durationMs = offer?.durationMs ?? DURATION_MS;
    if (args.quotedPriceCents !== priceCents) return rejected("quote_changed");
    if (cloud && await npcRemaining(ctx, SUPPLY_LANE, epoch, owner) === 0) return rejected("npc_capacity_exhausted");
    if (offer?.hostOwnerId && (await hostLeases(ctx, offer.hostOwnerId, "active")).length >= MAX_ACTIVE_HOST_LEASES) {
      return rejected("host_capacity_exhausted");
    }
    const [rating, inputs] = await Promise.all([
      offer ? realOfferSlot(ctx, offer) : { ok: true as const, ...cloudRating },
      trainingInputs(ctx, game),
    ]);
    if (!rating.ok) return rating;
    if (inputs.moneyCents === null) return rejected("wallet_limit");
    if (inputs.moneyCents < priceCents) return rejected("insufficient_funds");
    const fit = fitTraining(inputs, rating, args.baseModelId, bracket, durationMs, now);
    if (!fit.ok) return fit;
    if (!await canReserveLeaseCash(ctx, owner, inputs.moneyCents - priceCents, priceCents)
      || (offer?.hostOwnerId && !await canReserveHostPayout(ctx, offer.hostOwnerId, priceCents))) {
      return rejected("wallet_limit");
    }

    const server = await helpers.ensureServer(ctx, LLMVILLE_GAME_ID);
    const joined = await helpers.ensureJoined(ctx, { gameId: LLMVILLE_GAME_ID, userId: owner, serverId: server._id });
    if (!joined.ok) throw new Error(joined.reason);
    const endsAt = now + durationMs;
    const activation = {
      status: "active" as const, ratedTflops: rating.ratedTflops, renterOwnerId: owner, renterGameId: game._id,
      renterRequestId: args.requestId, baseModelId: args.baseModelId, overtrainBracket: bracket,
      startsAt: now, endsAt, etaMs: fit.etaMs, heldCents: priceCents,
      reservedDataTokens: fit.reservedDataTokens, includedDataTokens: fit.includedDataTokens,
    };
    const offerId = offer?._id ?? await ctx.db.insert("gpuLeaseOffers", {
      ...activation, source: "npc", hardwareId: CLOUD_GPU.id, vramGb: CLOUD_GPU.vramGb, priceCents, ...shortQuote,
      createdAt: now, expiresAt: (epoch + 1) * OFFER_WINDOW_MS, npcEpoch: epoch,
    });
    const started = await startTrainingForGame(ctx, game, { baseModelId: args.baseModelId, overtrainBracket: bracket }, {
      offerId, ratedTflops: rating.ratedTflops, vramGb: rating.vramGb, durationMs, includedDataTokens: fit.includedDataTokens,
    });
    if (!started.started) throw new Error(started.reason);
    const state = await readTrainingStateForOwner(ctx, owner, now);
    const job = state.queue.jobs.find(job => job.spec.leaseOfferId === offerId);
    if (!job || job.spec.reservedDataTokens !== activation.reservedDataTokens) throw new Error("GPU lease job was not committed");

    await moveMoney(ctx, owner, -priceCents);
    if (cloud) await adjustNpcQuota(ctx, SUPPLY_LANE, epoch, owner, 1);
    if (fit.includedDataTokens > 0) await adjustUsage(ctx, STARTER_LANE, 0, ownerBucket(owner), 1, 0);
    await ctx.db.patch(offerId, { ...activation, jobId: job.id });
    await ctx.scheduler.runAt(now + fit.etaMs, internal.computeExchange.finishLease, { offerId });
    if (fit.etaMs < durationMs) await ctx.scheduler.runAt(endsAt, internal.computeExchange.finishLease, { offerId });
    return { ok: true, offerId, endsAt, etaMs: fit.etaMs };
  },
});

export const acceptNpcGpuWork = mutation({
  args: { gameId: v.id("games"), rackId: v.string(), slotIndex: v.number(), orderId: v.literal(NPC_ORDER_ID), requestId: v.string() },
  handler: async (ctx, args): Promise<Result> => {
    const owner = await requireExchangeOwner(ctx);
    if (!validRequest(args.requestId)) return rejected("invalid_request_id");
    if (!validSlot(args.slotIndex)) return rejected("invalid_slot");
    const prior = await ctx.db.query("gpuLeaseOffers").withIndex("by_host_request", q =>
      q.eq("hostOwnerId", owner).eq("hostRequestId", args.requestId)).unique();
    if (prior) return prior.source === "npc_work" && prior.hostGameId === args.gameId
      && prior.rackId === args.rackId && prior.slotIndex === args.slotIndex
      ? accepted(prior) : rejected("request_conflict");
    const { game } = await getOwnerAccess(ctx, args.gameId, undefined);
    if ((await currentLab(ctx, owner))?._id !== game._id || game.closingAt !== undefined) return rejected("lab_closing");
    const now = Date.now();
    const epoch = currentEpoch(now);
    if (await npcRemaining(ctx, WORK_LANE, epoch, owner) === 0) return rejected("npc_capacity_exhausted");
    if ((await hostLeases(ctx, owner, "active")).length >= MAX_ACTIVE_HOST_LEASES) return rejected("host_capacity_exhausted");
    const slot = await hostSlot(ctx, game, args.rackId, args.slotIndex);
    if (!slot.ok) return slot;
    const etaMs = Math.ceil(NPC_WORK_TFLOP_SECONDS * 1000 / slot.ratedTflops);
    if (etaMs > DURATION_MS) return rejected("lease_too_short");
    if (!await canReserveHostPayout(ctx, owner, NPC_WORK_PRICE_CENTS)) return rejected("wallet_limit");
    const open = await slotLease(ctx, owner, args.rackId, args.slotIndex, "open");
    if (open) await ctx.db.patch(open._id, { status: "withdrawn", finishedAt: now });
    const endsAt = now + DURATION_MS;
    const offerId = await ctx.db.insert("gpuLeaseOffers", {
      source: "npc_work", status: "active", hostOwnerId: owner, hostGameId: game._id, hostRequestId: args.requestId,
      rackId: args.rackId, slotIndex: args.slotIndex, chunkKey: slot.chunkKey, rackPlacedAt: slot.rackPlacedAt,
      hardwareId: slot.hardwareId, ratedTflops: slot.ratedTflops, vramGb: slot.vramGb, priceCents: NPC_WORK_PRICE_CENTS,
      ...shortQuote, createdAt: now, expiresAt: (epoch + 1) * OFFER_WINDOW_MS, startsAt: now, endsAt, etaMs, npcEpoch: epoch,
    });
    await adjustNpcQuota(ctx, WORK_LANE, epoch, owner, 1);
    await ctx.scheduler.runAt(endsAt, internal.computeExchange.finishLease, { offerId });
    return { ok: true, offerId, endsAt, etaMs };
  },
});

export const finishLease = internalMutation({
  args: { offerId: v.id("gpuLeaseOffers") },
  handler: async (ctx, { offerId }) => {
    const lease = await ctx.db.get(offerId);
    if (!lease || lease.status !== "active" || lease.startsAt === undefined || lease.endsAt === undefined || lease.etaMs === undefined) return;
    const now = Date.now();
    const at = Math.min(now, lease.endsAt);
    if (at < lease.startsAt + lease.etaMs) return;
    const hostValid = lease.source === "npc" || await reservedSlotStillInstalled(ctx, lease);
    let delivered = lease.deliveredAt !== undefined;
    if (lease.source === "npc_work") {
      delivered = hostValid && (lease.ratedTflops ?? 0) * (at - lease.startsAt) >= NPC_WORK_TFLOP_SECONDS * 1000;
    } else if (!delivered && lease.renterOwnerId && lease.renterGameId) {
      const owner = lease.renterOwnerId;
      const [game, state] = await Promise.all([
        ctx.db.get(lease.renterGameId), readTrainingStateForOwner(ctx, owner, now),
      ]);
      const job = state.queue.jobs.find(job => job.id === lease.jobId && job.spec.leaseOfferId === offerId
        && job.spec.gameId === lease.renterGameId && job.spec.startedBy === owner);
      const others = state.queue.jobs.filter(entry => entry !== job);
      if (hostValid && game && game.createdBy === owner && game.closingAt === undefined && job) {
        const result = tickTraining({ state: { ...state.queue, jobs: [job] }, dtSeconds: (at - lease.startsAt) / 1000, money: 0 });
        const completed = result.completed[0];
        if (completed && result.moneySpent === 0) {
          const deliveredAt = lease.startsAt + lease.etaMs;
          const outputModelId = await writeTrainedModel(ctx, game, completed, deliveredAt);
          await writeTrainingStateForOwner(ctx, owner, { queue: { ...result.state, jobs: others }, lastTickAtMs: now });
          await ctx.db.patch(offerId, { outputModelId, deliveredAt });
          delivered = true;
        }
      }
      if (!delivered && now >= lease.endsAt) {
        if (job) await writeTrainingStateForOwner(ctx, owner, { ...state, queue: { ...state.queue, jobs: others } });
        if ((lease.reservedDataTokens ?? 0) > 0) await patchPlayerState(ctx, owner, state => ({
          ...state, economy: { ...state.economy, data: (state.economy["data"] ?? 0) + lease.reservedDataTokens! },
        }));
        if ((lease.includedDataTokens ?? 0) > 0) await adjustUsage(ctx, STARTER_LANE, 0, ownerBucket(owner), -1, 0);
      }
    }
    if (now < lease.endsAt) return;

    const paidCents = delivered ? lease.priceCents : 0;
    const refundedCents = delivered ? 0 : lease.heldCents ?? 0;
    if (paidCents && lease.hostOwnerId) await moveMoney(ctx, lease.hostOwnerId, paidCents);
    if (refundedCents && lease.renterOwnerId) await moveMoney(ctx, lease.renterOwnerId, refundedCents);
    const npcOwner = lease.source === "npc_work" ? lease.hostOwnerId : lease.renterOwnerId;
    if (lease.source !== "player" && npcOwner && lease.npcEpoch !== undefined) {
      await adjustNpcQuota(ctx, lease.source === "npc_work" ? WORK_LANE : SUPPLY_LANE, lease.npcEpoch, npcOwner,
        delivered ? 0 : -1, paidCents);
    }
    await ctx.db.patch(offerId, {
      status: delivered ? "settled" : "refunded", finishedAt: now, heldCents: 0, paidCents, refundedCents,
      ...(delivered && lease.source === "npc_work" ? { deliveredAt: lease.startsAt + lease.etaMs } : {}),
    });
  },
});

async function scheduleDueLeasePage(ctx: MutationCtx, cutoff: number, cursor: string | null): Promise<void> {
  const due = await ctx.db.query("gpuLeaseOffers").withIndex("by_status_due", q =>
    q.eq("status", "active").gt("endsAt", undefined).lte("endsAt", cutoff))
    .paginate({ cursor, numItems: LEASE_PAGE_SIZE });
  for (const row of due.page) await ctx.scheduler.runAfter(0, internal.computeExchange.finishLease, { offerId: row._id });
  if (!due.isDone) {
    await ctx.scheduler.runAfter(0, internal.computeExchange.reconcileDueLeasePage, { cursor: due.continueCursor, cutoff });
  }
}

export const reconcileDueLeases = internalMutation({
  args: {},
  handler: ctx => scheduleDueLeasePage(ctx, Date.now(), null),
});

export const reconcileDueLeasePage = internalMutation({
  args: { cursor: v.string(), cutoff: v.number() },
  handler: (ctx, { cutoff, cursor }) => scheduleDueLeasePage(ctx, cutoff, cursor),
});

function publicQuote(lease: Lease) {
  return {
    offerId: lease._id, hardwareId: lease.hardwareId, vramGb: lease.vramGb, priceCents: lease.priceCents,
    durationCode: lease.durationCode, durationMs: lease.durationMs, expiresAt: lease.expiresAt,
  };
}

export const offers = query({
  args: { paginationOpts: paginationOptsValidator, gameId: v.optional(v.id("games")) },
  handler: async (ctx, args) => {
    const owner = await exchangeOwner(ctx);
    if (!owner) return { page: [], isDone: true, continueCursor: "" };
    const now = Date.now();
    const [result, game] = await Promise.all([
      ctx.db.query("gpuLeaseOffers").withIndex("by_status_expires", q => q.eq("status", "open")).order("desc")
        .paginate({ ...args.paginationOpts, numItems: Math.max(1, Math.min(args.paginationOpts.numItems, LEASE_PAGE_SIZE)), ...LEASE_PAGE_READ_LIMITS }),
      args.gameId ? ctx.db.get(args.gameId) : currentLab(ctx, owner),
    ]);
    const inputs = game && game.createdBy === owner && game.closingAt === undefined ? await trainingInputs(ctx, game) : null;
    const hostSites = new Map<Id<"games">, ReturnType<typeof site>>();
    const live = result.page.filter(lease => lease.expiresAt > now);
    const rows = await Promise.all(live.map(async lease => {
      const ownOffer = lease.hostOwnerId === owner;
      const rated = await realOfferSlot(ctx, lease, (ctx, game) => {
        const pending = hostSites.get(game._id) ?? site(ctx, game);
        hostSites.set(game._id, pending);
        return pending;
      });
      return {
        ...publicQuote(lease), source: "player" as const, ownOffer, starterDataTokens: STARTER_DATA_TOKENS,
        fit: ownOffer ? rejected("self_trade") : rated.ok ? preview(inputs, rated, lease.priceCents, lease.durationMs, now) : rated,
      };
    }));
    return { ...result, page: rows, isDone: result.isDone || live.length < result.page.length };
  },
});

export const npcOptions = query({
  args: { gameId: v.optional(v.id("games")) },
  handler: async (ctx, args) => {
    const owner = await exchangeOwner(ctx);
    if (!owner) return null;
    const now = Date.now();
    const epoch = currentEpoch(now);
    const expiresAt = (epoch + 1) * OFFER_WINDOW_MS;
    const [game, supply, workload] = await Promise.all([
      args.gameId ? ctx.db.get(args.gameId) : currentLab(ctx, owner),
      npcRemaining(ctx, SUPPLY_LANE, epoch, owner),
      npcRemaining(ctx, WORK_LANE, epoch, owner),
    ]);
    const inputs = game && game.createdBy === owner && game.closingAt === undefined ? await trainingInputs(ctx, game) : null;
    return {
      supply: {
        offerId: CLOUD_OFFER_ID, source: "npc" as const, hardwareId: CLOUD_GPU.id, vramGb: CLOUD_GPU.vramGb,
        priceCents: CLOUD_PRICE_CENTS, ...shortQuote, expiresAt, ownOffer: false, starterDataTokens: STARTER_DATA_TOKENS,
        remaining: supply, fit: supply ? preview(inputs, cloudRating, CLOUD_PRICE_CENTS, DURATION_MS, now) : rejected("npc_capacity_exhausted"),
      },
      workload: { orderId: NPC_ORDER_ID, priceCents: NPC_WORK_PRICE_CENTS, ...shortQuote, expiresAt, remaining: workload },
    };
  },
});

export const leases = query({
  args: { paginationOpts: paginationOptsValidator, role: v.union(v.literal("host"), v.literal("renter")) },
  handler: async (ctx, args) => {
    const owner = await exchangeOwner(ctx);
    if (!owner) return { page: [], isDone: true, continueCursor: "" };
    const result = await (args.role === "host"
      ? ctx.db.query("gpuLeaseOffers").withIndex("by_host", q => q.eq("hostOwnerId", owner))
      : ctx.db.query("gpuLeaseOffers").withIndex("by_renter", q => q.eq("renterOwnerId", owner)))
      .order("desc").paginate({
        ...args.paginationOpts, numItems: Math.max(1, Math.min(args.paginationOpts.numItems, LEASE_PAGE_SIZE)), ...LEASE_PAGE_READ_LIMITS,
      });
    const now = Date.now();
    return { ...result, page: result.page.map(lease => ({
      ...publicQuote(lease), source: lease.source, ownOffer: lease.hostOwnerId === owner,
      status: lease.status === "open" && now >= lease.expiresAt ? "expired" as const : lease.status,
      rackId: lease.hostOwnerId === owner ? lease.rackId : undefined,
      slotIndex: lease.hostOwnerId === owner ? lease.slotIndex : undefined,
      startsAt: lease.startsAt, endsAt: lease.endsAt, etaMs: lease.etaMs, deliveredAt: lease.deliveredAt,
      heldCents: lease.renterOwnerId === owner ? lease.heldCents : undefined,
      paidCents: lease.paidCents, refundedCents: lease.refundedCents,
      baseModelId: lease.baseModelId, modelId: lease.renterOwnerId === owner ? lease.outputModelId : undefined,
    })) };
  },
});

export const listableSlots = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, { gameId }) => {
    const owner = await exchangeOwner(ctx);
    if (!owner) return [];
    const game = await currentLab(ctx, owner);
    if (!game || game._id !== gameId || game.closingAt !== undefined) return [];
    const now = Date.now();
    const [hostSite, open, active, npcWorkRemaining] = await Promise.all([
      site(ctx, game), hostLeases(ctx, owner, "open"), hostLeases(ctx, owner, "active"),
      npcRemaining(ctx, WORK_LANE, currentEpoch(now), owner),
    ]);
    if (!hostSite) return [];
    const liveOffers = open.filter(lease => lease.expiresAt > now);
    return hostSite.racks.slice(0, 32).flatMap(rack => rack.installedHardwareModuleIds.flatMap((hardwareId, slotIndex) => {
      if (!hardwareId) return [];
      const match = (lease: Lease) => lease.rackId === rack.instanceId && lease.slotIndex === slotIndex;
      const booking = active.find(match);
      const listing = liveOffers.find(match);
      const hardware = getHardwareDefinition(hardwareId);
      const ratedTflops = hostSite.rate(rack.instanceId, slotIndex, hardware.trainingPowerFp16);
      const status = booking ? "leased" : rack.assignments[slotIndex] ? "assigned" : hostSite.localTraining ? "host_training"
        : ratedTflops < 1 ? "unpowered" : listing ? "open" : "available";
      return [{
        rackId: rack.instanceId, slotIndex, hardwareId, vramGb: hardware.vramGb, ratedTflops, status,
        offerId: (booking ?? listing)?._id, endsAt: booking?.endsAt,
        canOffer: status === "available" && liveOffers.length < MAX_OPEN_OFFERS,
        canAcceptNpcWork: (status === "available" || status === "open") && npcWorkRemaining > 0
          && active.length < MAX_ACTIVE_HOST_LEASES && NPC_WORK_TFLOP_SECONDS * 1000 / ratedTflops <= DURATION_MS,
      }];
    })).slice(0, 64);
  },
});
