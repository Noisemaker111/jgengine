import { createAuctionBook } from "@jgengine/core/economy/auctionBook";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isBotActorExternalId } from "./botActor";
import { canReserveLeaseCash, currencyBalanceForOwner, earnedPeerCashCents, moneyCents, settleReservedCash } from "./currency";
import { boundedLot, canonicalLot, equipmentStock, lotDisplay, moveEquipmentLot } from "./equipmentAuctionLots";
import { equipmentDurationValidator, equipmentLotValidator } from "./equipmentAuctionSchema";
import {
  equipmentObligations,
  MAX_EQUIPMENT_ASSET_OBLIGATIONS,
  MAX_EQUIPMENT_AUCTION_PRICE_CENTS,
  MAX_LEADING_EQUIPMENT_BIDS,
  MAX_OPEN_EQUIPMENT_AUCTIONS,
} from "./equipmentAuctionState";
import { resolveActor } from "./permissions";
import { readPlayerState } from "./playerProfile";

const DURATIONS = {
  quick: { durationMs: 480_000, antiSnipeWindowMs: 30_000, antiSnipeExtensionMs: 30_000, maxExtensionMs: 120_000 },
  day: { durationMs: 86_400_000, antiSnipeWindowMs: 120_000, antiSnipeExtensionMs: 120_000, maxExtensionMs: 600_000 },
} as const;
const MIN_INCREMENT_CENTS = 100;
const PUBLIC_LIMIT = 40;
const ACTIVITY_LIMIT = 12;
const RECONCILE_LIMIT = 32;

type Row = Doc<"equipmentAuctions">;
type Receipt = Doc<"equipmentAuctionRequests">["result"];
type Response = ({ ok: true; alreadyClosed?: true } & Receipt) | { ok: false; reason: string };
type Request = { ready: true; owner: string } | { ready: false; result: Response };

const fail = (reason: string) => ({ ok: false, reason } as const);
const success = (receipt: Receipt) => ({ ok: true, ...receipt } as const);
const validPrice = (cents: number) => Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_EQUIPMENT_AUCTION_PRICE_CENTS;
const seconds = (ms: number) => ms / 1000;
const milliseconds = (s: number) => Math.round(s * 1000);

async function marketOwner(ctx: QueryCtx) {
  const actor = await resolveActor(ctx, undefined);
  return actor && !isBotActorExternalId(actor) ? actor : null;
}

function requestFor(ctx: QueryCtx, owner: string, requestId: string) {
  return ctx.db.query("equipmentAuctionRequests").withIndex("by_owner_request", q =>
    q.eq("owner", owner).eq("requestId", requestId)).unique();
}

async function beginRequest(ctx: QueryCtx, requestId: string, intent: string): Promise<Request> {
  const owner = await marketOwner(ctx);
  if (!owner) return { ready: false, result: fail("unauthorized") };
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(requestId)) return { ready: false, result: fail("invalid_request_id") };
  const prior = await requestFor(ctx, owner, requestId);
  if (prior) return { ready: false, result: prior.intent === intent ? success(prior.result) : fail("request_conflict") };
  return { ready: true, owner };
}

async function recordRequest(ctx: MutationCtx, owner: string, requestId: string, intent: string, result: Receipt) {
  await ctx.db.insert("equipmentAuctionRequests", { owner, requestId, intent, result });
  return success(result);
}

async function liveLabFailure(ctx: QueryCtx, owner: string, gameId: Id<"games">) {
  const game = await ctx.db.get(gameId);
  if (!game || game.createdBy !== owner) return fail("unauthorized");
  return game.closingAt !== undefined ? fail("lab_closing") : null;
}

function bookFor(durationCode: Row["durationCode"], row?: Row, now = Date.now()) {
  const duration = DURATIONS[durationCode];
  const extensionMs = row
    ? Math.max(0, Math.min(duration.antiSnipeExtensionMs, row.postedAt + duration.durationMs + duration.maxExtensionMs - now))
    : duration.antiSnipeExtensionMs;
  return createAuctionBook({
    maxAuctionsPerSeller: MAX_OPEN_EQUIPMENT_AUCTIONS,
    durationSeconds: seconds(duration.durationMs),
    cutRate: 0,
    antiSnipeWindowSeconds: seconds(duration.antiSnipeWindowMs),
    antiSnipeExtensionSeconds: seconds(extensionMs),
  }, row ? [{
    id: row._id, sellerId: row.sellerOwner, itemId: row._id, count: 1, currency: "money",
    startPrice: row.startPriceCents, minIncrement: row.minIncrementCents, buyoutPrice: null,
    listedAt: seconds(row.postedAt), endsAt: seconds(row.endsAt),
    highBid: row.highBid
      ? { bidderId: row.highBid.owner, amount: row.highBid.amountCents, at: seconds(row.highBid.at) }
      : null,
  }] : []);
}

function scheduleFinish(ctx: MutationCtx, auctionId: Id<"equipmentAuctions">, expectedEndsAt: number) {
  return ctx.scheduler.runAt(expectedEndsAt, internal.equipmentAuctions.finishAuction, { auctionId, expectedEndsAt });
}

export const postLot = mutation({
  args: {
    gameId: v.id("games"), requestId: v.string(), lot: equipmentLotValidator, startPriceCents: v.number(),
    durationCode: v.optional(equipmentDurationValidator),
  },
  handler: async (ctx, { gameId, requestId, lot, startPriceCents, durationCode = "day" }): Promise<Response> => {
    if (!boundedLot(lot)) return fail("invalid_lot");
    if (!validPrice(startPriceCents)) return fail("invalid_price");
    const items = lot.kind === "gpu" ? [lot.gpuId] : lot.kind === "rack" ? [lot.rackId] :
      [lot.rackId, lot.coolerId, ...lot.gpuIds.slice().sort()];
    const intent = JSON.stringify(["post", lot.kind, ...items, startPriceCents, durationCode]);
    const request = await beginRequest(ctx, requestId, intent);
    if (!request.ready) {
      if (!request.result.ok) return request.result;
      const existing = await ctx.db.get(request.result.auctionId);
      return existing?.status === "open" && existing.endsAt > Date.now() ? request.result : { ...request.result, alreadyClosed: true };
    }
    const { owner } = request;
    const labFailure = await liveLabFailure(ctx, owner, gameId);
    if (labFailure) return labFailure;
    const asset = canonicalLot(lot);
    if (!asset) return fail("invalid_lot");
    const { mine, leading, claimable } = await equipmentObligations(ctx, owner);
    if (mine.length >= MAX_OPEN_EQUIPMENT_AUCTIONS) return fail("listing_limit");
    if (mine.length + leading.length + claimable.length >= MAX_EQUIPMENT_ASSET_OBLIGATIONS) return fail("asset_limit");

    const now = Date.now();
    const posted = bookFor(durationCode).post({
      sellerId: owner, itemId: asset.kind, count: 1, currency: "money",
      startPrice: startPriceCents, minIncrement: MIN_INCREMENT_CENTS, now: seconds(now),
    });
    if (posted.status !== "ok") return fail(posted.reason);
    if (!await moveEquipmentLot(ctx, owner, asset, -1)) return fail("insufficient_stock");
    const endsAt = milliseconds(posted.auction.endsAt);
    const auctionId = await ctx.db.insert("equipmentAuctions", {
      sellerOwner: owner, lot: asset, display: lotDisplay(asset), durationCode, status: "open",
      startPriceCents, minIncrementCents: posted.auction.minIncrement, postedAt: now, endsAt,
    });
    await ctx.db.patch(auctionId, { finishWakeId: await scheduleFinish(ctx, auctionId, endsAt) });
    return recordRequest(ctx, owner, requestId, intent, { auctionId, endsAt });
  },
});

export const bid = mutation({
  args: { gameId: v.id("games"), requestId: v.string(), auctionId: v.id("equipmentAuctions"), amountCents: v.number() },
  handler: async (ctx, { gameId, requestId, auctionId, amountCents }): Promise<Response> => {
    if (!validPrice(amountCents)) return fail("invalid_price");
    const intent = JSON.stringify(["bid", auctionId, amountCents]);
    const request = await beginRequest(ctx, requestId, intent);
    if (!request.ready) return request.result;
    const { owner } = request;
    const labFailure = await liveLabFailure(ctx, owner, gameId);
    if (labFailure) return labFailure;
    const row = await ctx.db.get(auctionId);
    if (!row || row.status !== "open") return fail("auction_unavailable");
    const now = Date.now();
    const book = bookFor(row.durationCode, row, now);
    const result = book.bid(auctionId, owner, amountCents, seconds(now));
    if (result.status !== "ok") return fail(result.reason === "own-auction" ? "self_trade" : result.reason.replaceAll("-", "_"));
    const { mine, leading, claimable } = await equipmentObligations(ctx, owner);
    if (leading.length >= MAX_LEADING_EQUIPMENT_BIDS) return fail("bid_limit");
    if (mine.length + leading.length + claimable.length >= MAX_EQUIPMENT_ASSET_OBLIGATIONS) return fail("asset_limit");
    const [buyer, sellerBalance] = await Promise.all([
      readPlayerState(ctx, owner),
      currencyBalanceForOwner(ctx, row.sellerOwner, "money").then(moneyCents),
    ]);
    const buyerBalance = moneyCents(buyer.economy["money"] ?? 0);
    if (buyerBalance === null) return fail("wallet_limit");
    if (buyerBalance < result.escrowed) return fail("insufficient_funds");
    if (earnedPeerCashCents(buyer) < result.escrowed) return fail("insufficient_earned_cash");
    const [canHold, canPay] = await Promise.all([
      canReserveLeaseCash(ctx, owner, buyerBalance - result.escrowed, result.escrowed),
      sellerBalance !== null && canReserveLeaseCash(ctx, row.sellerOwner, sellerBalance, result.escrowed, row.highBid?.amountCents),
    ]);
    if (!canHold || !canPay) return fail("wallet_limit");

    const endsAt = milliseconds(result.auction.endsAt);
    await ctx.db.patch(auctionId, { endsAt, highBid: { owner, amountCents: result.escrowed, at: now, requestId, earnedHold: true } });
    await settleReservedCash(ctx, owner, -result.escrowed, "earned");
    if (row.highBid) {
      const previous = row.highBid;
      const prior = await requestFor(ctx, previous.owner, previous.requestId);
      const refundCents = book.claimCurrency(previous.owner)["money"];
      if (!prior || prior.result.auctionId !== auctionId || prior.refundedAt !== undefined ||
        prior.result.amountCents !== refundCents || refundCents !== previous.amountCents) {
        throw new Error("Equipment auction refund does not match its outstanding bid");
      }
      await settleReservedCash(ctx, previous.owner, refundCents, previous.earnedHold ? "earned" : "regular");
      await ctx.db.patch(prior._id, { refundedAt: now, refundLabel: row.display.label });
    }
    if (endsAt !== row.endsAt) {
      if (row.finishWakeId) await ctx.scheduler.cancel(row.finishWakeId);
      await ctx.db.patch(auctionId, { finishWakeId: await scheduleFinish(ctx, auctionId, endsAt) });
    }
    return recordRequest(ctx, owner, requestId, intent, { auctionId, amountCents: result.escrowed, endsAt });
  },
});

export const cancel = mutation({
  args: { requestId: v.string(), auctionId: v.id("equipmentAuctions") },
  handler: async (ctx, { requestId, auctionId }): Promise<Response> => {
    const intent = JSON.stringify(["cancel", auctionId]);
    const request = await beginRequest(ctx, requestId, intent);
    if (!request.ready) return request.result;
    const { owner } = request;
    const row = await ctx.db.get(auctionId);
    if (!row || row.sellerOwner !== owner) return fail("unauthorized");
    if (row.status !== "open") return fail("auction_unavailable");
    const now = Date.now();
    if (now >= row.endsAt) return fail("ended");
    const result = bookFor(row.durationCode, row, now).cancel(auctionId, owner);
    if (result.status !== "ok") return fail(result.reason.replaceAll("-", "_"));
    if (row.finishWakeId) await ctx.scheduler.cancel(row.finishWakeId);
    await ctx.db.patch(auctionId, { status: "canceled", settledAt: now, assetRecipient: owner, finishWakeId: undefined });
    return recordRequest(ctx, owner, requestId, intent, { auctionId, settledAt: now });
  },
});

export const claim = mutation({
  args: { gameId: v.id("games"), requestId: v.string(), auctionId: v.id("equipmentAuctions") },
  handler: async (ctx, { gameId, requestId, auctionId }): Promise<Response> => {
    const intent = JSON.stringify(["claim", auctionId]);
    const request = await beginRequest(ctx, requestId, intent);
    if (!request.ready) return request.result;
    const { owner } = request;
    const labFailure = await liveLabFailure(ctx, owner, gameId);
    if (labFailure) return labFailure;
    const row = await ctx.db.get(auctionId);
    if (!row || row.status === "open" || row.assetRecipient !== owner) return fail("not_claimable");
    if (!await moveEquipmentLot(ctx, owner, row.lot, 1)) return fail("storage_limit");
    const claimedAt = Date.now();
    await ctx.db.patch(auctionId, { assetRecipient: undefined, claimedAt });
    return recordRequest(ctx, owner, requestId, intent, { auctionId, claimedAt });
  },
});

export const finishAuction = internalMutation({
  args: { auctionId: v.id("equipmentAuctions"), expectedEndsAt: v.number() },
  handler: async (ctx, { auctionId, expectedEndsAt }) => {
    const now = Date.now();
    const row = await ctx.db.get(auctionId);
    if (!row || row.status !== "open" || row.endsAt !== expectedEndsAt || row.endsAt > now) return;
    const outcome = bookFor(row.durationCode, row, now).settleExpired(seconds(now))[0];
    if (!outcome) throw new Error("Due equipment auction did not settle");
    await ctx.db.patch(auctionId, {
      status: outcome.status,
      settledAt: row.endsAt,
      assetRecipient: outcome.status === "sold" ? outcome.winnerId : row.sellerOwner,
      finishWakeId: undefined,
    });
    if (outcome.status === "sold") {
      await settleReservedCash(ctx, row.sellerOwner, outcome.sellerProceeds, row.highBid?.earnedHold ? "earned" : "regular");
    }
  },
});

async function scheduleDuePage(ctx: MutationCtx, cutoff: number, cursor: string | null): Promise<void> {
  const due = await ctx.db.query("equipmentAuctions").withIndex("by_status_end", q =>
    q.eq("status", "open").lte("endsAt", cutoff)).paginate({ cursor, numItems: RECONCILE_LIMIT });
  for (const row of due.page) await scheduleFinish(ctx, row._id, row.endsAt);
  if (!due.isDone) {
    await ctx.scheduler.runAfter(0, internal.equipmentAuctions.reconcileDuePage, { cursor: due.continueCursor, cutoff });
  }
}

export const reconcileDueAuctions = internalMutation({
  args: {},
  handler: ctx => scheduleDuePage(ctx, Date.now(), null),
});

export const reconcileDuePage = internalMutation({
  args: { cursor: v.string(), cutoff: v.number() },
  handler: (ctx, { cursor, cutoff }) => scheduleDuePage(ctx, cutoff, cursor),
});

function publicRow(row: Row, owner: string | null, now: number) {
  const minimumBidCents = row.highBid ? row.highBid.amountCents + row.minIncrementCents : row.startPriceCents;
  return {
    auctionId: row._id, lot: row.lot, ...row.display,
    status: row.status, durationCode: row.durationCode,
    startPriceCents: row.startPriceCents, minIncrementCents: row.minIncrementCents,
    minimumBidCents: row.status === "open" && row.endsAt > now && validPrice(minimumBidCents) ? minimumBidCents : null,
    highBidCents: row.highBid?.amountCents ?? null,
    postedAt: row.postedAt, endsAt: row.endsAt,
    settledAt: row.settledAt ?? null, claimedAt: row.claimedAt ?? null,
    ownAuction: row.sellerOwner === owner, isLeading: row.status === "open" && row.highBid?.owner === owner,
    claimable: row.assetRecipient === owner,
  };
}

async function ownerActivity(ctx: QueryCtx, owner: string) {
  const [soldOrReturned, bought, outbid] = await Promise.all([
    ctx.db.query("equipmentAuctions").withIndex("by_seller_settled", q =>
      q.eq("sellerOwner", owner).gt("settledAt", undefined)).order("desc").take(ACTIVITY_LIMIT),
    ctx.db.query("equipmentAuctions").withIndex("by_buyer_settled", q =>
      q.eq("highBid.owner", owner).gt("settledAt", undefined)).order("desc").take(ACTIVITY_LIMIT),
    ctx.db.query("equipmentAuctionRequests").withIndex("by_owner_refunded", q =>
      q.eq("owner", owner).gt("refundedAt", undefined)).order("desc").take(ACTIVITY_LIMIT),
  ]);
  return [
    ...soldOrReturned.flatMap(row => row.settledAt === undefined || row.status === "open" ? [] : [{
      auctionId: row._id, label: row.display.label, kind: row.status === "sold" ? "paid" as const : row.status,
      amountCents: row.highBid?.amountCents ?? 0, at: row.settledAt,
    }]),
    ...bought.flatMap(row => row.status !== "sold" || row.claimedAt === undefined || row.highBid === undefined ? [] : [{
      auctionId: row._id, label: row.display.label, kind: "claimed" as const,
      amountCents: row.highBid.amountCents, at: row.claimedAt,
    }]),
    ...outbid.flatMap(row => row.refundedAt === undefined || row.refundLabel === undefined || row.result.amountCents === undefined ? [] : [{
      auctionId: row.result.auctionId, label: row.refundLabel, kind: "outbid" as const,
      amountCents: row.result.amountCents, at: row.refundedAt,
    }]),
  ].sort((a, b) => b.at - a.at).slice(0, ACTIVITY_LIMIT);
}

export const market = query({
  args: {},
  handler: async ctx => {
    const now = Date.now();
    const owner = await marketOwner(ctx);
    const [active, obligations, stock, activity, player] = await Promise.all([
      ctx.db.query("equipmentAuctions").withIndex("by_status_end", q =>
        q.eq("status", "open").gt("endsAt", now)).take(PUBLIC_LIMIT),
      owner ? equipmentObligations(ctx, owner) : { mine: [], leading: [], claimable: [] },
      equipmentStock(ctx, owner),
      owner ? ownerActivity(ctx, owner) : [],
      owner ? readPlayerState(ctx, owner) : null,
    ]);
    const view = (row: Row) => publicRow(row, owner, now);
    return {
      active: active.map(view), mine: obligations.mine.map(view), leading: obligations.leading.map(view),
      claimable: obligations.claimable.map(view), stock, activity,
      earnedCashCents: player ? earnedPeerCashCents(player) : 0,
      durations: (["quick", "day"] as const).map(code => ({ code, ...DURATIONS[code] })),
    };
  },
});
