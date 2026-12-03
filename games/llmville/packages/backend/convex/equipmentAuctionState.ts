import type { QueryCtx } from "./_generated/server";

export const MAX_EQUIPMENT_AUCTION_PRICE_CENTS = 10_000_000_000;
export const MAX_OPEN_EQUIPMENT_AUCTIONS = 4;
export const MAX_LEADING_EQUIPMENT_BIDS = 4;
export const MAX_EQUIPMENT_ASSET_OBLIGATIONS = 12;
export const MAX_RESERVED_EQUIPMENT_CENTS =
  (MAX_OPEN_EQUIPMENT_AUCTIONS + MAX_LEADING_EQUIPMENT_BIDS) * MAX_EQUIPMENT_AUCTION_PRICE_CENTS;

export function openEquipmentAuctions(ctx: QueryCtx, owner: string) {
  return ctx.db.query("equipmentAuctions").withIndex("by_seller_status", q =>
    q.eq("sellerOwner", owner).eq("status", "open")).take(MAX_OPEN_EQUIPMENT_AUCTIONS);
}

export function leadingEquipmentBids(ctx: QueryCtx, owner: string) {
  return ctx.db.query("equipmentAuctions").withIndex("by_leader_status", q =>
    q.eq("highBid.owner", owner).eq("status", "open")).take(MAX_LEADING_EQUIPMENT_BIDS);
}

export function claimableEquipmentLots(ctx: QueryCtx, owner: string) {
  return ctx.db.query("equipmentAuctions").withIndex("by_recipient", q =>
    q.eq("assetRecipient", owner)).take(MAX_EQUIPMENT_ASSET_OBLIGATIONS);
}

export async function equipmentObligations(ctx: QueryCtx, owner: string) {
  const [mine, leading, claimable] = await Promise.all([
    openEquipmentAuctions(ctx, owner), leadingEquipmentBids(ctx, owner), claimableEquipmentLots(ctx, owner),
  ]);
  return { mine, leading, claimable };
}

export async function reservedEquipmentCash(ctx: QueryCtx, owner: string) {
  const [mine, leading] = await Promise.all([openEquipmentAuctions(ctx, owner), leadingEquipmentBids(ctx, owner)]);
  return [...mine, ...leading].reduce((total, auction) => total + (auction.highBid?.amountCents ?? 0), 0);
}
