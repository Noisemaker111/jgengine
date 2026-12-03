import { defineTable } from "convex/server";
import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";

export const MAX_DATASET_PRICE_CENTS = 100_000_000;
export const MAX_OPEN_DATASET_ORDERS = 3;
export const MAX_RESERVED_DATASET_CENTS = MAX_OPEN_DATASET_ORDERS * MAX_DATASET_PRICE_CENTS;

export const datasetLotValidator = v.union(v.literal(200), v.literal(500));

const participant = v.object({ owner: v.string(), gameId: v.id("games"), requestId: v.string() });

export const datasetMarketTables = {
  datasetOrders: defineTable({
    buyer: v.optional(participant),
    seller: v.optional(participant),
    dataTokens: datasetLotValidator,
    priceCents: v.number(),
    status: v.union(v.literal("open"), v.literal("completed"), v.literal("cancelled")),
    expiresAt: v.optional(v.number()),
    settledAt: v.optional(v.number()),
    expiryWakeId: v.optional(v.id("_scheduled_functions")),
  })
    .index("by_status_expiry", ["status", "expiresAt"])
    .index("by_buyer_settlement", ["buyer.owner", "settledAt"])
    .index("by_buyer_status", ["buyer.owner", "status"])
    .index("by_buyer_game_status", ["buyer.gameId", "status"])
    .index("by_buyer_request", ["buyer.owner", "buyer.requestId"])
    .index("by_seller_settlement", ["seller.owner", "settledAt"])
    .index("by_seller_request", ["seller.owner", "seller.requestId"]),
};

export function openDatasetOrdersForOwner(ctx: QueryCtx, owner: string) {
  return ctx.db.query("datasetOrders").withIndex("by_buyer_status", q =>
    q.eq("buyer.owner", owner).eq("status", "open")).take(MAX_OPEN_DATASET_ORDERS);
}

export async function reservedDatasetCash(ctx: QueryCtx, owner: string) {
  const orders = await openDatasetOrdersForOwner(ctx, owner);
  return orders.reduce((sum, order) => sum + order.priceCents, 0);
}
