import { defineTable } from "convex/server";
import { v } from "convex/values";

export const gpuLeaseOffers = defineTable({
  source: v.union(v.literal("player"), v.literal("npc"), v.literal("npc_work")),
  status: v.union(v.literal("open"), v.literal("active"), v.literal("settled"), v.literal("refunded"), v.literal("withdrawn")),
  hostOwnerId: v.optional(v.string()),
  hostGameId: v.optional(v.id("games")),
  hostRequestId: v.optional(v.string()),
  rackId: v.optional(v.string()),
  chunkKey: v.optional(v.string()),
  rackPlacedAt: v.optional(v.number()),
  slotIndex: v.optional(v.number()),
  hardwareId: v.string(),
  vramGb: v.number(),
  priceCents: v.number(),
  durationCode: v.literal("short"),
  durationMs: v.number(),
  createdAt: v.number(),
  expiresAt: v.number(),
  renterOwnerId: v.optional(v.string()),
  renterGameId: v.optional(v.id("games")),
  renterRequestId: v.optional(v.string()),
  baseModelId: v.optional(v.string()),
  overtrainBracket: v.optional(v.number()),
  jobId: v.optional(v.string()),
  ratedTflops: v.optional(v.number()),
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
  etaMs: v.optional(v.number()),
  heldCents: v.optional(v.number()),
  reservedDataTokens: v.optional(v.number()),
  includedDataTokens: v.optional(v.number()),
  npcEpoch: v.optional(v.number()),
  outputModelId: v.optional(v.id("models")),
  deliveredAt: v.optional(v.number()),
  finishedAt: v.optional(v.number()),
  paidCents: v.optional(v.number()),
  refundedCents: v.optional(v.number()),
})
  .index("by_status_expires", ["status", "expiresAt"])
  .index("by_status_due", ["status", "endsAt"])
  .index("by_host_status", ["hostOwnerId", "status"])
  .index("by_host_slot_status", ["hostOwnerId", "rackId", "slotIndex", "status"])
  .index("by_renter_status", ["renterOwnerId", "status"])
  .index("by_host_request", ["hostOwnerId", "hostRequestId"])
  .index("by_renter_request", ["renterOwnerId", "renterRequestId"])
  .index("by_host", ["hostOwnerId"])
  .index("by_renter", ["renterOwnerId"]);
