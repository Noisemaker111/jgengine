import { paginationOptsValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import { fromMinorUnits } from "@jgengine/core/economy/currency";
import { CURRENCIES } from "@llmville/game/economy/currency";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { computeModelVramFootprintGb } from "@llmville/game/models/quantization";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import {
  NPC_CHECKPOINT_ID,
  checkpointListingIdValidator,
  type checkpointManifestValidator,
} from "./checkpointMarketSchema";
import { currencyBalanceForOwner, earnedPeerCashCents, hasCashCreditRoom, isExactCashBalance, moneyCents, settleReservedCash } from "./currency";
import { resolveActor } from "./permissions";
import { readPlayerState } from "./playerProfile";

type CheckpointManifest = Infer<typeof checkpointManifestValidator>;
const GRANT_KIND = "serve_only_v1" as const;
const NPC_ORDER_ID = "starter-fine-tune-v1";
const NPC_APP_ID = "local-app-inference-v1";
const NPC_SUPPLY_LANE = "checkpoint-supply";
const NPC_BUYER_LANE = "checkpoint-buyer";
const NPC_APP_LANE = "checkpoint-app";
const NPC_APP_LICENSE_LANE = "checkpoint-app-license";
const GLOBAL_BUCKET = "global";
const DAY_MS = 86_400_000;
const HISTORY_LIMIT = 24;
const HISTORY_READ_LIMITS = { maximumRowsRead: HISTORY_LIMIT, maximumBytesRead: 256 * 1024 };
const PRICE_CENTS = 4_000;
const NPC_SUPPLY_CAP = 64;
const NPC_ORDER_PRICE_CENTS = 25_000;
const NPC_ORDER_LIMIT = 1;
const NPC_ORDER_POOL = 32;
const NPC_APP_CENTS_PER_UNIT = 5;
const NPC_APP_UNIT_LIMIT = 18_000;
const MIN_ORDER_BENCHMARK = 60;
const MAX_ORDER_FOOTPRINT_GB = 6;
const NPC_MANIFEST: CheckpointManifest = {
  name: "Lanternwick Mini · Co-op Checkpoint",
  baseModelId: "llamma_3",
  qualityTier: "common",
  paramsB: 2,
  precision: "fp16",
  footprintGb: computeModelVramFootprintGb(2, "fp16"),
  benchmarkScore: 63,
  moneyPerToken: 0.06,
  tokensPerSecond: 6,
  tokensPerToken: 0.012,
  trainingType: "post_train",
  trainingDataTokens: 500,
  trainedAt: Date.UTC(2026, 10, 19),
};

function fail<T extends string>(reason: T) {
  return { ok: false, reason } as const;
}

async function ownerActor(ctx: QueryCtx) {
  const actor = await resolveActor(ctx, undefined);
  return actor && !isBotActorExternalId(actor) ? actor : null;
}

const epochOf = (now: number) => Math.floor(now / DAY_MS);
const accountBucket = (owner: string) => `owner:${owner}`;
const validRequestId = (requestId: string) => /^[A-Za-z0-9_-]{8,96}$/.test(requestId);
const validPrice = (cents: number) => cents > 0 && isExactCashBalance(cents);

async function walletCents(ctx: QueryCtx, owner: string) {
  return moneyCents(await currencyBalanceForOwner(ctx, owner, "money"));
}

async function canCreditWallet(ctx: QueryCtx, owner: string, cents: number) {
  return isExactCashBalance(cents) && await hasCashCreditRoom(ctx, owner, cents);
}

async function usage(ctx: QueryCtx, lane: string, epoch: number, bucket: string) {
  return ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q =>
    q.eq("lane", lane).eq("epoch", epoch).eq("bucket", bucket)).unique();
}

async function recordUsage(
  ctx: MutationCtx, lane: string, epoch: number, bucket: string,
  previous: Doc<"npcMarketUsage"> | null, units: number, cents: number,
) {
  if (previous) {
    await ctx.db.patch(previous._id, { units: previous.units + units, cents: previous.cents + cents });
  } else {
    await ctx.db.insert("npcMarketUsage", { lane, epoch, bucket, units, cents });
  }
}

function manifestFor(model: Doc<"models">): CheckpointManifest | null {
  const base = model.baseModelId && getBaseModelDefinition(model.baseModelId);
  const { paramsB, benchmarkScore, trainingDataTokens, tflopsUsed } = model;
  if (!base || !base.allowsCheckpointServing || base.sourceType !== "open_source" ||
    model.isRevealed !== true || model.isLicensedBaseServe || model.checkpointLicenseId ||
    model.trainingType !== "post_train" ||
    (model.launchState !== "owned" && model.launchState !== "serving") ||
    paramsB === undefined || !Number.isFinite(paramsB) || paramsB <= 0 ||
    benchmarkScore === undefined || !Number.isFinite(benchmarkScore) || benchmarkScore < 1 || benchmarkScore > 100 ||
    trainingDataTokens === undefined || !Number.isSafeInteger(trainingDataTokens) ||
    trainingDataTokens <= 0 || trainingDataTokens < base.requiredDataTokens ||
    tflopsUsed === undefined || !Number.isFinite(tflopsUsed) || tflopsUsed <= 0 ||
    !Number.isFinite(model.tokensPerSecond) || model.tokensPerSecond <= 0 ||
    !Number.isFinite(model.moneyPerToken) || model.moneyPerToken <= 0 ||
    !Number.isFinite(model.tokensPerToken) || model.tokensPerToken < 0) return null;

  const precision = model.precision ?? "fp16";
  return {
    name: model.name,
    baseModelId: base.id,
    qualityTier: model.qualityTier,
    paramsB,
    precision,
    footprintGb: computeModelVramFootprintGb(paramsB, precision),
    benchmarkScore,
    moneyPerToken: model.moneyPerToken,
    tokensPerSecond: model.tokensPerSecond,
    tokensPerToken: model.tokensPerToken,
    trainingType: model.trainingType,
    trainingDataTokens,
    trainedAt: model.createdAt,
  };
}

function fitsNpcOrder(manifest: CheckpointManifest) {
  return manifest.benchmarkScore >= MIN_ORDER_BENCHMARK &&
    manifest.footprintGb <= MAX_ORDER_FOOTPRINT_GB && manifest.precision === "fp16";
}

export function checkpointForSource(ctx: QueryCtx, modelId: Id<"models">) {
  return ctx.db.query("checkpointListings").withIndex("by_source", q => q.eq("sourceModelId", modelId)).unique();
}

async function requestForOwner(ctx: QueryCtx, owner: string, requestId: string) {
  const [publication, npcSale, purchase] = await Promise.all([
    ctx.db.query("checkpointListings").withIndex("by_seller_publication_request", q =>
      q.eq("sellerOwner", owner).eq("publication.requestId", requestId)).unique(),
    ctx.db.query("checkpointListings").withIndex("by_seller_npc_request", q =>
      q.eq("sellerOwner", owner).eq("npcSale.requestId", requestId)).unique(),
    ctx.db.query("checkpointLicenses").withIndex("by_buyer_request", q =>
      q.eq("buyerOwner", owner).eq("requestId", requestId)).unique(),
  ]);
  if (publication) return { kind: "list", row: publication } as const;
  if (npcSale) return { kind: "npc-sale", row: npcSale } as const;
  if (purchase) return { kind: "buy", row: purchase } as const;
  return null;
}

function publicationResult(listingId: Id<"checkpointListings">, publication: NonNullable<Doc<"checkpointListings">["publication"]>) {
  return { ok: true, listingId, priceCents: publication.priceCents, publishedAt: publication.publishedAt } as const;
}

function npcSaleResult(listingId: Id<"checkpointListings">, sale: NonNullable<Doc<"checkpointListings">["npcSale"]>) {
  return { ok: true, listingId, priceCents: sale.priceCents, soldAt: sale.soldAt } as const;
}

function purchaseResult(licenseId: Id<"checkpointLicenses">, license: Pick<Doc<"checkpointLicenses">, "listingId" | "priceCents" | "purchasedAt">) {
  return { ok: true, licenseId, listingId: license.listingId, priceCents: license.priceCents, purchasedAt: license.purchasedAt, grantKind: GRANT_KIND } as const;
}

async function liveSellerLab(ctx: QueryCtx, listing: Doc<"checkpointListings">) {
  const [game, model] = await Promise.all([ctx.db.get(listing.sourceGameId), ctx.db.get(listing.sourceModelId)]);
  return game?.createdBy === listing.sellerOwner && game.closingAt === undefined && model?.gameId === game._id
    ? game : null;
}

export const listCheckpoint = mutation({
  args: { modelId: v.id("models"), priceCents: v.number(), requestId: v.string() },
  handler: async (ctx, args) => {
    const owner = await ownerActor(ctx);
    if (!owner) return fail("unauthorized");
    if (!validRequestId(args.requestId)) return fail("invalid_request_id");
    if (!validPrice(args.priceCents)) return fail("invalid_price");
    const prior = await requestForOwner(ctx, owner, args.requestId);
    if (prior) {
      return prior.kind === "list" && prior.row.sourceModelId === args.modelId && prior.row.publication?.priceCents === args.priceCents
        ? publicationResult(prior.row._id, prior.row.publication) : fail("request_conflict");
    }
    const model = await ctx.db.get(args.modelId);
    const game = model && await ctx.db.get(model.gameId);
    if (!model || !game || game.createdBy !== owner) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    const checkpoint = await checkpointForSource(ctx, args.modelId);
    if (checkpoint?.publication) return fail("already_listed");
    const manifest = checkpoint?.manifest ?? manifestFor(model);
    if (!manifest) return fail("ineligible_model");

    const publication = { requestId: args.requestId, priceCents: args.priceCents, publishedAt: Date.now() };
    if (checkpoint) {
      await ctx.db.patch(checkpoint._id, { status: "open", publication });
      return publicationResult(checkpoint._id, publication);
    }
    const listingId = await ctx.db.insert("checkpointListings", {
      sourceModelId: model._id, sourceGameId: game._id, sellerOwner: owner, manifest, status: "open", publication,
    });
    return publicationResult(listingId, publication);
  },
});

export const delistCheckpoint = mutation({
  args: { listingId: v.id("checkpointListings") },
  handler: async (ctx, { listingId }) => {
    const listing = await ctx.db.get(listingId);
    const owner = await ownerActor(ctx);
    if (!owner || !listing || listing.sellerOwner !== owner) return fail("unauthorized");
    if (!listing.publication) return fail("listing_unavailable");
    if (listing.status === "open") await ctx.db.patch(listingId, { status: "delisted" });
    return { ok: true, listingId } as const;
  },
});

export const buyCheckpoint = mutation({
  args: { buyerGameId: v.id("games"), listingId: checkpointListingIdValidator, quotedPriceCents: v.number(), requestId: v.string() },
  handler: async (ctx, args) => {
    const owner = await ownerActor(ctx);
    if (!owner) return fail("unauthorized");
    if (!validRequestId(args.requestId)) return fail("invalid_request_id");
    if (!validPrice(args.quotedPriceCents)) return fail("invalid_price");
    const prior = await requestForOwner(ctx, owner, args.requestId);
    if (prior) {
      return prior.kind === "buy" && prior.row.listingId === args.listingId &&
        prior.row.purchaseGameId === args.buyerGameId && prior.row.priceCents === args.quotedPriceCents
        ? purchaseResult(prior.row._id, prior.row) : fail("request_conflict");
    }

    const game = await ctx.db.get(args.buyerGameId);
    if (!game || game.createdBy !== owner) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    const existing = await ctx.db.query("checkpointLicenses")
      .withIndex("by_buyer_listing", q => q.eq("buyerOwner", owner).eq("listingId", args.listingId)).unique();
    if (existing) return fail("already_licensed");

    const now = Date.now();
    const epoch = epochOf(now);
    const { listingId } = args;
    const npc = listingId === NPC_CHECKPOINT_ID;
    let priceCents = PRICE_CENTS;
    let seller: Doc<"games"> | null = null;
    let stock: Doc<"npcMarketUsage"> | null = null;
    if (npc) {
      stock = await usage(ctx, NPC_SUPPLY_LANE, epoch, GLOBAL_BUCKET);
      if ((stock?.units ?? 0) >= NPC_SUPPLY_CAP) return fail("npc_sold_out");
    } else {
      const listing = await ctx.db.get(listingId);
      if (!listing || listing.status !== "open" || !listing.publication) return fail("listing_unavailable");
      if (listing.sellerOwner === owner) return fail("self_trade");
      seller = await liveSellerLab(ctx, listing);
      if (!seller) return fail("listing_unavailable");
      priceCents = listing.publication.priceCents;
    }
    if (args.quotedPriceCents !== priceCents) return fail("stale_quote");

    const buyer = await readPlayerState(ctx, owner);
    const buyerBalance = moneyCents(buyer.economy["money"] ?? 0);
    const sellerBalance = seller && await walletCents(ctx, seller.createdBy);
    if (buyerBalance === null || (seller && (sellerBalance === null || !await canCreditWallet(ctx, seller.createdBy, sellerBalance + priceCents)))) {
      return fail("wallet_limit");
    }
    if (buyerBalance < priceCents) return fail("insufficient_funds");
    if (seller && earnedPeerCashCents(buyer) < priceCents) return fail("insufficient_earned_cash");
    if (!isExactCashBalance(buyerBalance - priceCents)) return fail("wallet_limit");
    await settleReservedCash(ctx, owner, -priceCents, seller ? "earned" : "regular");
    if (seller) await settleReservedCash(ctx, seller.createdBy, priceCents, "earned");
    if (npc) await recordUsage(ctx, NPC_SUPPLY_LANE, epoch, GLOBAL_BUCKET, stock, 1, priceCents);
    const license = {
      listingId: args.listingId,
      buyerOwner: owner,
      ...(seller ? { sellerOwner: seller.createdBy } : { npcManifest: NPC_MANIFEST }),
      purchaseGameId: game._id,
      requestId: args.requestId,
      grantKind: GRANT_KIND,
      priceCents,
      purchasedAt: now,
    };
    return purchaseResult(await ctx.db.insert("checkpointLicenses", license), license);
  },
});

async function manifestForLicense(ctx: QueryCtx, license: Doc<"checkpointLicenses">) {
  if (license.listingId === NPC_CHECKPOINT_ID) return license.npcManifest ?? null;
  return (await ctx.db.get(license.listingId))?.manifest ?? null;
}

async function deploymentFor(ctx: QueryCtx, gameId: Id<"games">, licenseId: Id<"checkpointLicenses">) {
  return ctx.db.query("models").withIndex("by_game_and_checkpoint_license", q =>
    q.eq("gameId", gameId).eq("checkpointLicenseId", licenseId)).unique();
}

export const deployLicense = mutation({
  args: { gameId: v.id("games"), licenseId: v.id("checkpointLicenses") },
  handler: async (ctx, { gameId, licenseId }) => {
    const owner = await ownerActor(ctx);
    const [game, license] = await Promise.all([ctx.db.get(gameId), ctx.db.get(licenseId)]);
    if (!owner || !game || game.createdBy !== owner || license?.buyerOwner !== owner) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    const existing = await deploymentFor(ctx, gameId, licenseId);
    if (existing) return { ok: true, licenseId, modelId: existing._id } as const;
    const manifest = await manifestForLicense(ctx, license);
    if (!manifest) return fail("license_unavailable");
    const { footprintGb: _footprint, trainingType: _trainingType, trainingDataTokens: _work, trainedAt, ...stats } = manifest;
    const modelId = await ctx.db.insert("models", {
      ...stats, gameId, checkpointLicenseId: licenseId,
      isRevealed: true, launchState: "serving", createdAt: trainedAt, updatedAt: Date.now(),
    });
    await clearCheckpointServingWindow(ctx, gameId);
    return { ok: true, licenseId, modelId } as const;
  },
});

export async function clearCheckpointServingWindow(ctx: MutationCtx, gameId: Id<"games">, now = Date.now()) {
  await ctx.db.patch(gameId, { checkpointServing: { fingerprint: "", startedAt: now, observedAt: now } });
}

export async function licensedCheckpointManifest(ctx: QueryCtx, game: Doc<"games">, model: Doc<"models">) {
  if (game.closingAt !== undefined || model.gameId !== game._id || !model.checkpointLicenseId) return null;
  const license = await ctx.db.get(model.checkpointLicenseId);
  if (license?.buyerOwner !== game.createdBy || license.grantKind !== GRANT_KIND) return null;
  if ((await deploymentFor(ctx, game._id, license._id))?._id !== model._id) return null;
  return manifestForLicense(ctx, license);
}

export const sellCheckpointToNpc = mutation({
  args: { modelId: v.id("models"), orderId: v.string(), quotedPriceCents: v.number(), requestId: v.string() },
  handler: async (ctx, args) => {
    const owner = await ownerActor(ctx);
    if (!owner) return fail("unauthorized");
    if (!validRequestId(args.requestId)) return fail("invalid_request_id");
    if (!validPrice(args.quotedPriceCents)) return fail("invalid_price");
    const prior = await requestForOwner(ctx, owner, args.requestId);
    if (prior) {
      return prior.kind === "npc-sale" && prior.row.sourceModelId === args.modelId &&
        prior.row.npcSale?.orderId === args.orderId && prior.row.npcSale.priceCents === args.quotedPriceCents
        ? npcSaleResult(prior.row._id, prior.row.npcSale) : fail("request_conflict");
    }
    if (args.orderId !== NPC_ORDER_ID || args.quotedPriceCents !== NPC_ORDER_PRICE_CENTS) return fail("stale_quote");
    const model = await ctx.db.get(args.modelId);
    const game = model && await ctx.db.get(model.gameId);
    if (!model || !game || game.createdBy !== owner) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");

    const checkpoint = await checkpointForSource(ctx, args.modelId);
    if (checkpoint?.npcSale) return fail("already_sold_to_npc");
    const manifest = checkpoint?.manifest ?? manifestFor(model);
    if (!manifest || !fitsNpcOrder(manifest)) return fail("ineligible_model");

    const now = Date.now();
    const epoch = epochOf(now);
    const bucket = accountBucket(owner);
    const [ownerUsage, pool] = await Promise.all([
      usage(ctx, NPC_BUYER_LANE, epoch, bucket),
      usage(ctx, NPC_BUYER_LANE, epoch, GLOBAL_BUCKET),
    ]);
    if ((ownerUsage?.units ?? 0) >= NPC_ORDER_LIMIT || (pool?.units ?? 0) >= NPC_ORDER_POOL) return fail("npc_order_filled");
    const balance = await walletCents(ctx, owner);
    if (balance === null || !await canCreditWallet(ctx, owner, balance + NPC_ORDER_PRICE_CENTS)) return fail("wallet_limit");

    const earnedCash = model.trainedWithLabData === true;
    await settleReservedCash(ctx, owner, NPC_ORDER_PRICE_CENTS, earnedCash ? "earned" : "regular");
    await recordUsage(ctx, NPC_BUYER_LANE, epoch, bucket, ownerUsage, 1, NPC_ORDER_PRICE_CENTS);
    await recordUsage(ctx, NPC_BUYER_LANE, epoch, GLOBAL_BUCKET, pool, 1, NPC_ORDER_PRICE_CENTS);
    const npcSale = { requestId: args.requestId, orderId: args.orderId, priceCents: NPC_ORDER_PRICE_CENTS, soldAt: now,
      ...(earnedCash ? { earnedCash: true as const } : {}),
    };
    if (checkpoint) {
      await ctx.db.patch(checkpoint._id, { npcSale });
      return npcSaleResult(checkpoint._id, npcSale);
    }
    const listingId = await ctx.db.insert("checkpointListings", {
      sourceModelId: model._id, sourceGameId: game._id, sellerOwner: owner, manifest, status: "unlisted", npcSale,
    });
    return npcSaleResult(listingId, npcSale);
  },
});

export function checkpointServingEpoch(now: number) {
  return epochOf(now);
}

export async function settleCheckpointServing(
  ctx: MutationCtx, game: Doc<"games">, now: number, delivered: ReadonlyMap<Id<"checkpointLicenses">, number>,
) {
  if (!delivered.size) return 0;
  const epoch = epochOf(now);
  const bucket = accountBucket(game.createdBy);
  const existing = await usage(ctx, NPC_APP_LANE, epoch, bucket);
  let remaining = Math.max(0, NPC_APP_UNIT_LIMIT - (existing?.units ?? 0));
  if (!remaining) return 0;
  const balance = await walletCents(ctx, game.createdBy);
  if (balance === null) return 0;
  const accepted = new Map<Id<"checkpointLicenses">, number>();
  for (const [licenseId, units] of delivered) {
    const acceptedUnits = Math.min(remaining, units);
    if (acceptedUnits <= 0) continue;
    accepted.set(licenseId, acceptedUnits);
    remaining -= acceptedUnits;
  }
  const totalUnits = NPC_APP_UNIT_LIMIT - remaining - (existing?.units ?? 0);
  const totalCents = totalUnits * NPC_APP_CENTS_PER_UNIT;
  if (totalCents <= 0 || !await canCreditWallet(ctx, game.createdBy, balance + totalCents)) return 0;
  await settleReservedCash(ctx, game.createdBy, totalCents, "earned");
  await recordUsage(ctx, NPC_APP_LANE, epoch, bucket, existing, totalUnits, totalCents);
  for (const [licenseId, units] of accepted) {
    const previous = await usage(ctx, NPC_APP_LICENSE_LANE, epoch, licenseId);
    await recordUsage(ctx, NPC_APP_LICENSE_LANE, epoch, licenseId, previous, units, units * NPC_APP_CENTS_PER_UNIT);
  }
  return fromMinorUnits(CURRENCIES.money, totalCents);
}

export const exchange = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const owner = await ownerActor(ctx);
    const records = await ctx.db.query("checkpointListings").withIndex("by_status", q => q.eq("status", "open"))
      .order("desc").paginate({
        ...paginationOpts, numItems: Math.max(1, Math.min(HISTORY_LIMIT, paginationOpts.numItems)), ...HISTORY_READ_LIMITS,
      });
    const listings = await Promise.all(records.page.map(async (row) => row.publication && await liveSellerLab(ctx, row)
      ? {
        listingId: row._id, kind: "peer" as const, manifest: row.manifest, grantKind: GRANT_KIND,
        priceCents: row.publication.priceCents, publishedAt: row.publication.publishedAt,
        ownListing: row.sellerOwner === owner,
      } : null));
    return { ...records, page: listings.filter(row => row !== null) };
  },
});

export const npcOptions = query({
  args: {},
  handler: async (ctx) => {
    const owner = await ownerActor(ctx);
    const epoch = epochOf(Date.now());
    const [stock, npcOrders, ownerOrders] = await Promise.all([
      usage(ctx, NPC_SUPPLY_LANE, epoch, GLOBAL_BUCKET),
      usage(ctx, NPC_BUYER_LANE, epoch, GLOBAL_BUCKET),
      owner ? usage(ctx, NPC_BUYER_LANE, epoch, accountBucket(owner)) : null,
    ]);
    return {
      npcListing: {
        listingId: NPC_CHECKPOINT_ID, kind: "npc" as const, manifest: NPC_MANIFEST, grantKind: GRANT_KIND,
        priceCents: PRICE_CENTS, remaining: Math.max(0, NPC_SUPPLY_CAP - (stock?.units ?? 0)),
      },
      npcOrder: {
        orderId: NPC_ORDER_ID, priceCents: NPC_ORDER_PRICE_CENTS, minBenchmark: MIN_ORDER_BENCHMARK,
        maxFootprintGb: MAX_ORDER_FOOTPRINT_GB, precision: "fp16" as const,
        remaining: Math.max(0, Math.min(NPC_ORDER_POOL - (npcOrders?.units ?? 0), NPC_ORDER_LIMIT - (ownerOrders?.units ?? 0))),
      },
      npcApp: { appId: NPC_APP_ID, centsPerUnit: NPC_APP_CENTS_PER_UNIT, unitLimit: NPC_APP_UNIT_LIMIT, resetsAt: (epoch + 1) * DAY_MS },
    };
  },
});

export const licenses = query({
  args: { gameId: v.id("games"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { gameId, paginationOpts }) => {
    const game = await ctx.db.get(gameId);
    const owner = await ownerActor(ctx);
    if (!owner || game?.createdBy !== owner || game.closingAt !== undefined) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const epoch = epochOf(Date.now());
    const result = await ctx.db.query("checkpointLicenses").withIndex("by_buyer", q => q.eq("buyerOwner", owner))
      .order("desc").paginate({
        ...paginationOpts, numItems: Math.max(1, Math.min(HISTORY_LIMIT, paginationOpts.numItems)), ...HISTORY_READ_LIMITS,
      });
    const page = await Promise.all(result.page.map(async (row) => {
      const [manifest, deployment, served] = await Promise.all([
        manifestForLicense(ctx, row), deploymentFor(ctx, gameId, row._id), usage(ctx, NPC_APP_LICENSE_LANE, epoch, row._id),
      ]);
      return {
        ...purchaseResult(row._id, row), manifest, deploymentModelId: deployment?._id ?? null,
        servedUnits: served?.units ?? 0, earnedCents: served?.cents ?? 0,
      };
    }));
    return { ...result, page };
  },
});

export const modelsForSale = query({
  args: { gameId: v.id("games"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { gameId, paginationOpts }) => {
    const game = await ctx.db.get(gameId);
    const owner = await ownerActor(ctx);
    if (!owner || game?.createdBy !== owner || game.closingAt !== undefined) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db.query("models").withIndex("by_game_training_reveal", q =>
      q.eq("gameId", gameId).eq("trainingType", "post_train").eq("isRevealed", true),
    ).order("desc").paginate({
      ...paginationOpts, numItems: Math.max(1, Math.min(HISTORY_LIMIT, paginationOpts.numItems)), ...HISTORY_READ_LIMITS,
    });
    const models = await Promise.all(result.page.map(async (model) => {
      const manifest = manifestFor(model);
      if (!manifest) return null;
      const checkpoint = await checkpointForSource(ctx, model._id);
      const pinned = checkpoint?.manifest ?? manifest;
      return {
        modelId: model._id, name: model.name,
        canList: !checkpoint?.publication,
        canSellToNpc: !checkpoint?.npcSale && fitsNpcOrder(pinned),
        earnsPeerCash: model.trainedWithLabData === true,
      };
    }));
    return { ...result, page: models.filter(model => model !== null) };
  },
});

export const receipts = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(gameId);
    const owner = await ownerActor(ctx);
    if (!owner || game?.createdBy !== owner) return fail("unauthorized");
    if (game.closingAt !== undefined) return fail("lab_closing");
    const epoch = epochOf(Date.now());
    const [listings, sales, appUsage] = await Promise.all([
      ctx.db.query("checkpointListings").withIndex("by_seller", q => q.eq("sellerOwner", owner)).order("desc").take(HISTORY_LIMIT),
      ctx.db.query("checkpointLicenses").withIndex("by_seller", q => q.eq("sellerOwner", owner)).order("desc").take(HISTORY_LIMIT),
      usage(ctx, NPC_APP_LANE, epoch, accountBucket(owner)),
    ]);
    return {
      ok: true as const,
      listings: (await Promise.all(listings.map(async (row) => {
        if (!row.publication) return null;
        return {
          listingId: row._id, sourceModelId: row.sourceModelId, manifest: row.manifest,
          priceCents: row.publication.priceCents, publishedAt: row.publication.publishedAt,
          status: row.status === "open" && await liveSellerLab(ctx, row) ? "open" as const : "delisted" as const,
        };
      }))).filter(row => row !== null),
      sales: sales.map((row) => ({
        licenseId: row._id, listingId: row.listingId, priceCents: row.priceCents, purchasedAt: row.purchasedAt,
      })),
      npcSales: listings.flatMap((row) => row.npcSale ? [{
        listingId: row._id, sourceModelId: row.sourceModelId, priceCents: row.npcSale.priceCents, soldAt: row.npcSale.soldAt,
        earnedCash: row.npcSale.earnedCash === true,
      }] : []),
      serving: {
        appId: NPC_APP_ID, epoch, servedUnits: appUsage?.units ?? 0, earnedCents: appUsage?.cents ?? 0,
        remainingUnits: Math.max(0, NPC_APP_UNIT_LIMIT - (appUsage?.units ?? 0)),
      },
    };
  },
});
