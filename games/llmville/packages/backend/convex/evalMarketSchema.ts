import { defineTable } from "convex/server";
import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";

export const MAX_EVAL_PRICE_CENTS = 100_000_000;
export const MAX_OPEN_EVAL_ORDERS = 3;
export const MAX_RUNNING_EVAL_JOBS = 2;
export const MAX_RESERVED_EVAL_CENTS = (MAX_OPEN_EVAL_ORDERS + MAX_RUNNING_EVAL_JOBS) * MAX_EVAL_PRICE_CENTS;

export const routingPolicyValidator = v.union(v.literal("baseline"), v.literal("format-shortcut"), v.literal("route-tuned"));

export const evalMarketTables = {
  evalSuites: defineTable({
    version: v.string(),
    seed: v.string(),
  }).index("by_version", ["version"]),
  evalOrders: defineTable({
    snapshot: v.object({ name: v.string(), policy: routingPolicyValidator, seed: v.string() }),
    buyer: v.optional(v.object({
      owner: v.string(),
      gameId: v.id("games"),
      modelId: v.id("models"),
      requestId: v.string(),
    })),
    evaluator: v.optional(v.object({
      owner: v.string(),
      gameId: v.id("games"),
      requestId: v.string(),
    })),
    priceCents: v.number(),
    status: v.union(v.literal("open"), v.literal("running"), v.literal("completed"), v.literal("cancelled")),
    expiresAt: v.optional(v.number()),
    expiryWakeId: v.optional(v.id("_scheduled_functions")),
    dueAt: v.optional(v.number()),
    report: v.optional(v.object({ accuracyPct: v.number(), correct: v.number(), total: v.number() })),
  })
    .index("by_status_expiry", ["status", "expiresAt"])
    .index("by_buyer", ["buyer.owner"])
    .index("by_buyer_status", ["buyer.owner", "status"])
    .index("by_buyer_game_status", ["buyer.gameId", "status"])
    .index("by_buyer_request", ["buyer.owner", "buyer.requestId"])
    .index("by_evaluator", ["evaluator.owner"])
    .index("by_evaluator_status", ["evaluator.owner", "status"])
    .index("by_evaluator_request", ["evaluator.owner", "evaluator.requestId"]),
};

export function openEvalOrdersForOwner(ctx: QueryCtx, owner: string) {
  return ctx.db.query("evalOrders").withIndex("by_buyer_status", q =>
    q.eq("buyer.owner", owner).eq("status", "open")).take(MAX_OPEN_EVAL_ORDERS);
}

export function runningEvalJobsForOwner(ctx: QueryCtx, owner: string) {
  return ctx.db.query("evalOrders").withIndex("by_evaluator_status", q =>
    q.eq("evaluator.owner", owner).eq("status", "running")).take(MAX_RUNNING_EVAL_JOBS);
}

export async function reservedEvalCash(ctx: QueryCtx, owner: string) {
  const [open, running] = await Promise.all([
    openEvalOrdersForOwner(ctx, owner), runningEvalJobsForOwner(ctx, owner),
  ]);
  return [...open, ...running].reduce((sum, order) => sum + order.priceCents, 0);
}
