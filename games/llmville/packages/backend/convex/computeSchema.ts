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
  earnedHold: v.optional(v.literal(true)),
  earnedCentsInCloudHold: v.optional(v.number()),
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

export const gpuCapacityOffers = defineTable({
  live: v.boolean(),
  retiring: v.optional(v.boolean()),
  hostOwnerId: v.string(),
  hostGameId: v.id("games"),
  requestId: v.string(),
  rackId: v.string(),
  slotIndex: v.number(),
  rackPlacedAt: v.number(),
  chunkKey: v.string(),
  hardwareId: v.string(),
  vramGb: v.number(),
  ratedTflops: v.number(),
  minBidCents: v.number(),
  firmPriceCents: v.number(),
  expiresAt: v.number(),
  dueAt: v.optional(v.number()),
  wakeId: v.optional(v.id("_scheduled_functions")),
})
  .index("by_live_expires", ["live", "expiresAt"])
  .index("by_open_rating_expires", ["live", "retiring", "ratedTflops", "expiresAt"])
  .index("by_live_due", ["live", "dueAt"])
  .index("by_host_live", ["hostOwnerId", "live"])
  .index("by_host_slot_live", ["hostOwnerId", "rackId", "slotIndex", "live"])
  .index("by_host_request", ["hostOwnerId", "requestId"]);

export const gpuCapacityBookings = defineTable({
  offerId: v.id("gpuCapacityOffers"),
  hostOwnerId: v.string(),
  renterOwnerId: v.string(),
  renterGameId: v.id("games"),
  hardwareId: v.string(),
  requestId: v.string(),
  live: v.boolean(),
  kind: v.union(v.literal("spot"), v.literal("firm")),
  status: v.union(v.literal("queued"), v.literal("booked"), v.literal("running"), v.literal("paused"), v.literal("detached"),
    v.literal("settled"), v.literal("refunded"), v.literal("cancelled")),
  pauseReason: v.optional(v.union(v.literal("outbid"), v.literal("firm"), v.literal("insufficient_funds"))),
  bidRevision: v.number(),
  quotedPriceCents: v.number(),
  priceCents: v.number(),
  chargeRemainder: v.number(),
  heldCents: v.number(),
  earnedHold: v.optional(v.literal(true)),
  paidCents: v.number(),
  refundedCents: v.number(),
  reservedDataTokens: v.number(),
  baseModelId: v.string(),
  overtrainBracket: v.number(),
  jobId: v.string(),
  etaMs: v.number(),
  workedMs: v.number(),
  resumedFrom: v.optional(v.id("gpuCapacityBookings")),
  initialWorkedMs: v.optional(v.number()),
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
  runningFrom: v.optional(v.number()),
  runningUntil: v.optional(v.number()),
  runningPriceCents: v.optional(v.number()),
  checkpointAt: v.optional(v.number()),
  outputModelId: v.optional(v.id("models")),
})
  .index("by_offer_live", ["offerId", "live"])
  .index("by_renter_live", ["renterOwnerId", "live", "status"])
  .index("by_renter_request", ["renterOwnerId", "requestId"])
  .index("by_renter", ["renterOwnerId"])
  .index("by_host_live", ["hostOwnerId", "live"])
  .index("by_host", ["hostOwnerId"]);

export const gpuComputeEnergy = defineTable({
  ownerId: v.string(),
  cents: v.number(),
  meteredSlots: v.optional(v.array(v.string())),
}).index("by_owner", ["ownerId"]);
