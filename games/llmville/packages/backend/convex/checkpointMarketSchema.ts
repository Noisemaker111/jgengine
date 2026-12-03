import { defineTable } from "convex/server";
import { v } from "convex/values";
import { COMPUTE_PRECISION_VALUES } from "@llmville/game/infrastructure/catalog";
import { MODEL_QUALITY_TIER_VALUES } from "@llmville/game/models/modelQuality";

export const NPC_CHECKPOINT_ID = "lanternwick-starter-v1";
export const checkpointListingIdValidator = v.union(v.id("checkpointListings"), v.literal(NPC_CHECKPOINT_ID));

export const checkpointManifestValidator = v.object({
  name: v.string(),
  baseModelId: v.string(),
  qualityTier: v.union(...MODEL_QUALITY_TIER_VALUES.map(tier => v.literal(tier))),
  paramsB: v.number(),
  precision: v.union(...COMPUTE_PRECISION_VALUES.map(precision => v.literal(precision))),
  footprintGb: v.number(),
  benchmarkScore: v.number(),
  moneyPerToken: v.number(),
  tokensPerSecond: v.number(),
  tokensPerToken: v.number(),
  trainingType: v.literal("post_train"),
  trainingDataTokens: v.number(),
  trainedAt: v.number(),
});

export const checkpointServingWindowValidator = v.object({
  fingerprint: v.string(),
  startedAt: v.number(),
  observedAt: v.number(),
});

export const checkpointMarketTables = {
  checkpointListings: defineTable({
    sourceModelId: v.id("models"),
    sourceGameId: v.id("games"),
    sellerOwner: v.string(),
    manifest: checkpointManifestValidator,
    status: v.union(v.literal("unlisted"), v.literal("open"), v.literal("delisted")),
    publication: v.optional(v.object({
      requestId: v.string(),
      priceCents: v.number(),
      publishedAt: v.number(),
    })),
    npcSale: v.optional(v.object({
      requestId: v.string(),
      orderId: v.string(),
      priceCents: v.number(),
      soldAt: v.number(),
      earnedCash: v.optional(v.literal(true)),
    })),
  })
    .index("by_source", ["sourceModelId"])
    .index("by_status", ["status"])
    .index("by_source_game_status", ["sourceGameId", "status"])
    .index("by_seller", ["sellerOwner"])
    .index("by_seller_publication_request", ["sellerOwner", "publication.requestId"])
    .index("by_seller_npc_request", ["sellerOwner", "npcSale.requestId"]),
  checkpointLicenses: defineTable({
    listingId: checkpointListingIdValidator,
    buyerOwner: v.string(),
    sellerOwner: v.optional(v.string()),
    purchaseGameId: v.id("games"),
    requestId: v.string(),
    grantKind: v.literal("serve_only_v1"),
    npcManifest: v.optional(checkpointManifestValidator),
    priceCents: v.number(),
    purchasedAt: v.number(),
  })
    .index("by_buyer", ["buyerOwner"])
    .index("by_seller", ["sellerOwner"])
    .index("by_buyer_listing", ["buyerOwner", "listingId"])
    .index("by_buyer_request", ["buyerOwner", "requestId"]),
};

export const npcMarketUsageTable = defineTable({
  lane: v.string(),
  epoch: v.number(),
  bucket: v.string(),
  units: v.number(),
  cents: v.number(),
}).index("by_lane_epoch_bucket", ["lane", "epoch", "bucket"]);
