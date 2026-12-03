import { defineTable } from "convex/server";
import { v } from "convex/values";

export const equipmentLotValidator = v.union(
  v.object({ kind: v.literal("gpu"), gpuId: v.string() }),
  v.object({ kind: v.literal("rack"), rackId: v.string() }),
  v.object({ kind: v.literal("rig"), rackId: v.string(), gpuIds: v.array(v.string()), coolerId: v.string() }),
);

export const equipmentDurationValidator = v.union(v.literal("quick"), v.literal("day"));

export const equipmentAuctionTables = {
  equipmentAuctions: defineTable({
    sellerOwner: v.string(),
    lot: equipmentLotValidator,
    display: v.object({
      label: v.string(),
      slotsUsed: v.union(v.number(), v.null()),
      slotsTotal: v.union(v.number(), v.null()),
      vramGb: v.number(),
      powerWatts: v.number(),
      coolingCapacityKw: v.union(v.number(), v.null()),
      heatLoadKw: v.union(v.number(), v.null()),
    }),
    durationCode: equipmentDurationValidator,
    status: v.union(v.literal("open"), v.literal("sold"), v.literal("returned"), v.literal("canceled")),
    startPriceCents: v.number(),
    minIncrementCents: v.number(),
    postedAt: v.number(),
    endsAt: v.number(),
    finishWakeId: v.optional(v.id("_scheduled_functions")),
    highBid: v.optional(v.object({
      owner: v.string(),
      amountCents: v.number(),
      at: v.number(),
      requestId: v.string(),
      earnedHold: v.optional(v.literal(true)),
    })),
    settledAt: v.optional(v.number()),
    assetRecipient: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
  })
    .index("by_status_end", ["status", "endsAt"])
    .index("by_seller_status", ["sellerOwner", "status"])
    .index("by_leader_status", ["highBid.owner", "status"])
    .index("by_recipient", ["assetRecipient"])
    .index("by_buyer_settled", ["highBid.owner", "settledAt"])
    .index("by_seller_settled", ["sellerOwner", "settledAt"]),
  equipmentAuctionRequests: defineTable({
    owner: v.string(),
    requestId: v.string(),
    intent: v.string(),
    result: v.object({
      auctionId: v.id("equipmentAuctions"),
      endsAt: v.optional(v.number()),
      amountCents: v.optional(v.number()),
      settledAt: v.optional(v.number()),
      claimedAt: v.optional(v.number()),
    }),
    refundedAt: v.optional(v.number()),
    refundLabel: v.optional(v.string()),
  })
    .index("by_owner_request", ["owner", "requestId"])
    .index("by_owner_refunded", ["owner", "refundedAt"]),
};
