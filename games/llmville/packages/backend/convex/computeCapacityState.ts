import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export const SPOT_SLICE_MS = 30_000;
export const FIRM_BLOCK_MS = 120_000;
export const MAX_CAPACITY_PRICE_CENTS = 100_000_000;
export const MAX_CAPACITY_OFFERS = 4;
export const MAX_SPOT_BIDS = 6;
export const MAX_RESERVED_CAPACITY_CENTS =
  (MAX_CAPACITY_OFFERS * (MAX_SPOT_BIDS + 1) + 1) * MAX_CAPACITY_PRICE_CENTS;

export function capacityHostOffers(ctx: QueryCtx, owner: string) {
  return ctx.db.query("gpuCapacityOffers").withIndex("by_host_live", q => q.eq("hostOwnerId", owner).eq("live", true))
    .take(MAX_CAPACITY_OFFERS);
}

export function capacitySlotOffer(ctx: QueryCtx, owner: string, rackId: string, slotIndex: number) {
  return ctx.db.query("gpuCapacityOffers").withIndex("by_host_slot_live", q =>
    q.eq("hostOwnerId", owner).eq("rackId", rackId).eq("slotIndex", slotIndex).eq("live", true)).first();
}

export async function capacityHostLocked(ctx: QueryCtx, owner: string) {
  return (await capacityHostOffers(ctx, owner)).length > 0;
}

export function capacityBookings(ctx: QueryCtx, offerId: Id<"gpuCapacityOffers">) {
  return ctx.db.query("gpuCapacityBookings").withIndex("by_offer_live", q => q.eq("offerId", offerId).eq("live", true))
    .take(MAX_SPOT_BIDS + 1);
}

export async function capacityRenter(ctx: QueryCtx, owner: string) {
  const active = await ctx.db.query("gpuCapacityBookings").withIndex("by_renter_live", q =>
    q.eq("renterOwnerId", owner).eq("live", true)).first();
  return active ?? ctx.db.query("gpuCapacityBookings").withIndex("by_renter_live", q =>
    q.eq("renterOwnerId", owner).eq("live", false).eq("status", "detached")).first();
}

export async function reservedCapacityCash(ctx: QueryCtx, owner: string) {
  const [offers, renter] = await Promise.all([capacityHostOffers(ctx, owner), capacityRenter(ctx, owner)]);
  const hostBookings = await Promise.all(offers.map(offer => capacityBookings(ctx, offer._id)));
  return hostBookings.flat().reduce((sum, booking) => sum + booking.heldCents, renter?.heldCents ?? 0);
}

export async function capacityBlockingClose(ctx: QueryCtx, owner: string, gameIds?: ReadonlySet<Id<"games">>) {
  const [offers, renter] = await Promise.all([capacityHostOffers(ctx, owner), capacityRenter(ctx, owner)]);
  const hostBookings = await Promise.all(offers
    .filter(offer => !gameIds || gameIds.has(offer.hostGameId)).map(offer => capacityBookings(ctx, offer._id)));
  const protectedBookings = hostBookings.flat();
  if (renter && (!gameIds || gameIds.has(renter.renterGameId))) protectedBookings.push(renter);
  const now = Date.now();
  const ends = protectedBookings.flatMap(booking => booking.kind === "firm" ? [booking.endsAt ?? 0]
    : booking.runningUntil !== undefined && booking.runningUntil > now ? [booking.runningUntil] : []);
  return ends.length ? Math.max(...ends) : null;
}
