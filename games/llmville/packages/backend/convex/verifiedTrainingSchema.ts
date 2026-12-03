import { defineTable } from "convex/server";
import { v } from "convex/values";
import { routingPolicyValidator } from "./evalMarketSchema";

export const verifierIdValidator = v.union(v.literal("format-v1"), v.literal("route-v1"));

export const verifiedTrainingRuns = defineTable({
  gameId: v.id("games"),
  parentModelId: v.id("models"),
  familyModelId: v.id("models"),
  benchmarkAnchor: v.number(),
  parentPolicy: routingPolicyValidator,
  parentName: v.string(),
  verifier: verifierIdValidator,
  hardwareId: v.string(),
  rackPlacedAt: v.number(),
  dueAt: v.number(),
  result: v.optional(v.object({
    childModelId: v.optional(v.id("models")),
    parentRewardPct: v.number(),
    childRewardPct: v.number(),
    parentAccuracyPct: v.number(),
    childAccuracyPct: v.number(),
    example: v.object({
      prompt: v.string(),
      expected: v.string(),
      parentAnswer: v.string(),
      childAnswer: v.string(),
      childRewarded: v.boolean(),
    }),
  })),
})
  .index("by_game_id", ["gameId"])
  .index("by_parent", ["parentModelId"]);
