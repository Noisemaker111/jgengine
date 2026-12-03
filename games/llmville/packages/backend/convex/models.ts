import { forEachOnlinePlayer } from "@jgengine/convex/server";
import { v } from "convex/values";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { isBaseModelUnlockedForGame } from "@llmville/game/models/scraping";
import {
  DEFAULT_MODEL_PARAMS_B,
  computeModelVramFootprintGb,
} from "@llmville/game/models/quantization";
import {
  decideRenameModel,
  decideUnlockBaseModel,
} from "@llmville/game/models/modelsTransition";
import {
  computeModelSalePrice,
  decideLaunchLicensedBaseServe,
  rollTrainedModel,
} from "@llmville/game/models/trainingTransition";
import { START_TRAINING_COMMAND, type StartTrainingCommandInput } from "@llmville/game/game/runtime/trainingCommands";
import {
  tickTraining,
  trainingRngUnits,
  trainingTickSeconds,
  type TrainingJob,
} from "@llmville/game/game/runtime/trainingQueue";
import { computeEffectiveFrontierBenchmark } from "@llmville/game/economy/frontier";
import { modelPrecisionValidator } from "./schema";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation, mutation } from "./_generated/server";
import { canEdit, getEditorAccess, resolveActor } from "./permissions";
import { requireGameId } from "./world";
import { runWorldCommand } from "./runtime";
import { loadGlobalFrontierOffset } from "./dailyMarket";
import { adjustCurrencyByDelta, currencyBalance, deductCurrency } from "./currency";
import { ownedClaimChunkKeys } from "./datacenter";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "./training";
import { grantUnlock, modelUnlockId, readModelCatalog } from "./unlocks";
import { gameModelIds, gameRacks, rackSnapshots } from "./worldObjects";
import { computeRackHardwareStats, installedSupportsPrecision } from "@llmville/game/infrastructure/infrastructure";
import { computeUpgradeEffects } from "@llmville/game/user/personalUpgrades";
import { checkpointForSource, clearCheckpointServingWindow } from "./checkpointMarket";
import { capacityRenter } from "./computeCapacityState";
import { completeVerifiedTraining } from "./verifiedTraining";

const ERRORS = {
  unauthorized: "Unauthorized",
  gameNotFound: "Game not found",
  modelNotFound: "Model not found",
} as const;

export async function readTrainingQuality(ctx: QueryCtx, game: Doc<"games">, owner: string, now: number) {
  const [events, user, frontierOffset] = await Promise.all([
    ctx.db.query("events").withIndex("by_game_id", (queryBuilder) => queryBuilder.eq("gameId", game._id)).collect(),
    ctx.db.query("users").withIndex("by_external_id", (queryBuilder) => queryBuilder.eq("externalId", owner)).unique(),
    loadGlobalFrontierOffset(ctx),
  ]);
  const upgradeEffects = computeUpgradeEffects(user);
  return {
    unresolvedEventCount: events.filter(event => !event.resolvedAt).length,
    trainingEfficiencyBoost: upgradeEffects.trainingEfficiencyBoost,
    unresolvedEventPenaltyReduction: upgradeEffects.unresolvedEventPenaltyReduction,
    frontierBenchmark: computeEffectiveFrontierBenchmark({
      nowMs: now, gameCreatedAtMs: game.createdAt, frontierOffset, gameOverride: game.frontierBenchmark,
    }),
  };
}

/**
 * The queue lives in the runtime snapshot but a trained model is a `models` row, so the roll is
 * written here — in the same Convex transaction that persists the job leaving the queue.
 */
export async function writeTrainedModel(ctx: MutationCtx, game: Doc<"games">, job: TrainingJob, now: number) {
  const seed = `${job.id}:${job.spec.startedBy}:${job.spec.startedAt}`;
  const quality = job.spec.committedQuality ?? await readTrainingQuality(ctx, game, job.spec.startedBy, now);
  const roll = rollTrainedModel({
    seed,
    baseModelId: job.spec.baseModelId,
    trainingType: job.spec.trainingType,
    tflopsUsed: job.spec.tflopsUsed,
    trainingWorkTokens: job.spec.workTokens,
    ...quality,
    overtrainBracket: job.spec.overtrainBracket,
    rngUnits: trainingRngUnits(seed),
    now,
  });

  const trainedWithLabData = job.spec.workTokens > 0 && job.spec.reservedDataTokens === job.spec.workTokens;
  const modelId = await ctx.db.insert("models", {
    gameId: game._id, ...roll.model, ...(trainedWithLabData ? { trainedWithLabData: true as const } : {}),
  });

  if (roll.reputationGain > 0) {
    await ctx.db.patch(game._id, {
      reputation: (game.reputation ?? 0) + roll.reputationGain,
      updatedAt: Math.max(game.updatedAt, now),
    });
  }
  return modelId;
}

async function advanceTrainingQueue(ctx: MutationCtx, game: Doc<"games">, now: number) {
  const state = await readTrainingStateForOwner(ctx, game.createdBy, now);
  if (game.closingAt !== undefined || state.queue.jobs.length === 0 || now <= state.lastTickAtMs
    || state.queue.jobs.some((job) => job.spec.leaseOfferId !== undefined || job.spec.capacityBookingId !== undefined
      || (job.spec.gameId !== undefined && job.spec.gameId !== game._id))) return;
  const verified = state.queue.jobs[0]?.spec.verification;
  if (verified) {
    const runId = ctx.db.normalizeId("verifiedTrainingRuns", verified.runId);
    if (runId) await completeVerifiedTraining(ctx, runId, now);
    return;
  }

  const result = tickTraining({
    state: state.queue,
    dtSeconds: trainingTickSeconds(state.lastTickAtMs, now),
    money: await currencyBalance(ctx, game, "money"),
  });

  if (result.moneySpent > 0) {
    const paid = await deductCurrency(ctx, game._id, "money", result.moneySpent);
    if (!paid.success) return;
  }

  await writeTrainingStateForOwner(ctx, game.createdBy, {
    queue: result.state,
    lastTickAtMs: now,
  });

  for (const job of result.completed) {
    await writeTrainedModel(ctx, game, job, now);
  }
}

export async function unlockBaseModelInternal(
  ctx: MutationCtx,
  args: { gameId: Id<"games">; externalId?: string | undefined; baseModelId: string },
) {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    const decision = decideUnlockBaseModel({
      baseModelId: args.baseModelId,
      modelCatalog: await readModelCatalog(ctx, owned.game),
      money: await currencyBalance(ctx, owned.game, "money"),
      dataTokens: await currencyBalance(ctx, owned.game, "data"),
    });
    if (!decision.unlocked) return decision;
    if (decision.alreadyUnlocked) return decision;

    if (decision.payment === "data_tokens") {
      const payment = await deductCurrency(ctx, owned.game._id, "data", decision.amount);
      if (!payment.success) return { unlocked: false, reason: payment.reason };
    } else if (decision.payment === "money") {
      const payment = await deductCurrency(ctx, owned.game._id, "money", decision.amount);
      if (!payment.success) return { unlocked: false, reason: payment.reason };
    }

    await grantUnlock(ctx, owned.game.createdBy, modelUnlockId(args.baseModelId));
    await ctx.db.patch(owned.game._id, { updatedAt: Date.now() });
    return { unlocked: true, alreadyUnlocked: false };
}

export const tickTrainingQueues = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), nowMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scheduled: number; remaining: boolean }> => forEachOnlinePlayer(ctx, {
    batchSize: 25, groupBy: "homeGameId", handler: internal.models.tickTrainingQueuesBatch, continuation: internal.models.tickTrainingQueues, ...args,
  }),
});

export const tickTrainingQueuesBatch = internalMutation({
  args: { players: v.array(v.object({ serverId: v.string(), userId: v.string(), homeGameId: v.optional(v.string()) })), nowMs: v.number() },
  handler: async (ctx, args) => {
    const now = args.nowMs;
    for (const homeGameId of new Set(args.players.map(player => player.homeGameId))) {
      const gameId = homeGameId ? ctx.db.normalizeId("games", homeGameId) : null;
      if (!gameId) continue;
      const game = await ctx.db.get(gameId);
      if (!game) continue;
      await advanceTrainingQueue(ctx, game, now);
    }
  },
});

export async function startTrainingForGame(
  ctx: MutationCtx,
  game: Doc<"games">,
  args: { baseModelId: string; overtrainBracket?: number },
  lease?: StartTrainingCommandInput["lease"],
): Promise<{ started: true } | { started: false; reason: string }> {
  if (game.closingAt !== undefined) return { started: false, reason: "lab_closing" };
  if (await capacityRenter(ctx, game.createdBy)) return { started: false, reason: "already_training" };
    const baseModel = getBaseModelDefinition(args.baseModelId);
    if (baseModel === undefined) return { started: false, reason: "Unknown base model" };
    const [liveModelIds, modelCatalog, chunkKeys, ownerUser] = await Promise.all([
      lease ? [] : gameModelIds(ctx, game._id),
      readModelCatalog(ctx, game),
      lease ? [] : ownedClaimChunkKeys(ctx, game._id),
      ctx.db
        .query("users")
        .withIndex("by_external_id", (q) => q.eq("externalId", game.createdBy))
        .unique(),
    ]);

    const upgradeEffects = computeUpgradeEffects(ownerUser);
    const outcome = await runWorldCommand(
      ctx,
      game.createdBy,
      START_TRAINING_COMMAND,
      {
        gameId: game._id,
        baseModelId: args.baseModelId,
        overtrainBracket: args.overtrainBracket ?? null,
        isUnlocked: isBaseModelUnlockedForGame(modelCatalog, baseModel),
        trainingDurationMultiplier: upgradeEffects.trainingDurationMultiplier,
        powerCapacityKw: upgradeEffects.powerCapacityKw,
        liveModelIds: [...liveModelIds],
        chunkKeys,
        ...(lease ? { lease } : {}),
      } satisfies StartTrainingCommandInput,
    );
    if (!outcome.ok) return { started: false, reason: outcome.reason };

    await ctx.db.patch(game._id, { updatedAt: Date.now() });
    return { started: true };
}

export const train = mutation({
  args: {
    gameId: v.id("games"),
    baseModelId: v.string(),
    overtrainBracket: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { game } = await getEditorAccess(ctx, args.gameId, undefined);
    return startTrainingForGame(ctx, game, args);
  },
});

export async function sellModelInternal(
  ctx: MutationCtx,
  args: { modelId: Id<"models">; externalId?: string | undefined },
) {
    const model = await ctx.db.get(args.modelId);
    if (!model) return { sold: false, reason: ERRORS.modelNotFound };

    const game = await ctx.db.get(requireGameId(model.gameId));
    const actor = await resolveActor(ctx, args.externalId);
    if (!game || !actor || !(await canEdit(ctx, game, actor))) return { sold: false, reason: !game ? ERRORS.gameNotFound : ERRORS.unauthorized };
    if (game.closingAt !== undefined) return { sold: false, reason: "Lab is closing" };
    if (model.isLicensedBaseServe === true) return { sold: false, reason: "Licensed base deployments cannot be sold" };
    if (model.checkpointLicenseId) return { sold: false, reason: "Licensed checkpoints cannot be sold" };
    if (await checkpointForSource(ctx, model._id)) return { sold: false, reason: "This checkpoint is pinned to the Exchange" };
    const pending = await ctx.db.query("verifiedTrainingRuns").withIndex("by_parent", q => q.eq("parentModelId", model._id)).take(2);
    if (pending.some(run => !run.result)) return { sold: false, reason: "A verifier run is using this checkpoint" };

    const salePrice = computeModelSalePrice(model);
    const payment = await adjustCurrencyByDelta(ctx, game._id, "money", salePrice);
    if (!payment.success) return { sold: false, reason: payment.reason };

    await ctx.db.delete(args.modelId);
    if (game.checkpointServing && model.launchState === "serving") await clearCheckpointServingWindow(ctx, game._id);
    return { sold: true, salePrice, newBalance: payment.newBalance };
}

export const rename = mutation({
  args: { modelId: v.id("models"), newName: v.string(), externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const model = await ctx.db.get(args.modelId);
    if (!model) return { renamed: false, reason: ERRORS.modelNotFound };

    const game = await ctx.db.get(requireGameId(model.gameId));
    const actor = await resolveActor(ctx, args.externalId);
    if (!game || !actor || !(await canEdit(ctx, game, actor))) return { renamed: false, reason: ERRORS.unauthorized };
    if (model.checkpointLicenseId) return { renamed: false, reason: "Licensed checkpoints keep their published name" };

    const decision = decideRenameModel(args.newName);
    if (!decision.renamed) return decision;

    await ctx.db.patch(model._id, {
      name: decision.name,
      ...(model.isLicensedBaseServe === true ? { hasCustomName: true } : {}),
      updatedAt: Date.now(),
    });
    return decision;
  },
});

export const quantize = mutation({
  args: { modelId: v.id("models"), precision: modelPrecisionValidator, externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const model = await ctx.db.get(args.modelId);
    if (!model) return { quantized: false, reason: ERRORS.modelNotFound };

    const game = await ctx.db.get(requireGameId(model.gameId));
    const actor = await resolveActor(ctx, args.externalId);
    if (!game || !actor || !(await canEdit(ctx, game, actor))) return { quantized: false, reason: ERRORS.unauthorized };
    if (model.checkpointLicenseId) return { quantized: false, reason: "Licensed checkpoints keep their published precision" };

    // Low-precision formats only run on capable silicon (e.g. FP4 needs Cairn C-series/Ember E350-class parts).
    if (args.precision !== "fp16") {
      const racks = await gameRacks(ctx, game);
      if (!installedSupportsPrecision(rackSnapshots(racks), args.precision)) {
        return { quantized: false, reason: `No installed hardware supports ${args.precision.toUpperCase()}` };
      }
    }

    await ctx.db.patch(model._id, { precision: args.precision, updatedAt: Date.now() });
    if (game.checkpointServing && model.launchState === "serving" && model.precision !== args.precision) {
      await clearCheckpointServingWindow(ctx, game._id);
    }
    return {
      quantized: true,
      precision: args.precision,
      footprintGb: computeModelVramFootprintGb(model.paramsB ?? DEFAULT_MODEL_PARAMS_B, args.precision),
    };
  },
});

export const reveal = mutation({
  args: { modelId: v.id("models"), externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const model = await ctx.db.get(args.modelId);
    if (!model || model.isRevealed) return { revealed: !!model?.isRevealed };

    const game = await ctx.db.get(requireGameId(model.gameId));
    const actor = await resolveActor(ctx, args.externalId);
    if (!game || !actor || !(await canEdit(ctx, game, actor))) return { revealed: false };

    await ctx.db.patch(model._id, { isRevealed: true, updatedAt: Date.now() });
    return { revealed: true };
  },
});

export const launch = mutation({
  args: { gameId: v.id("games"), baseModelId: v.string(), externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);

    const existing = await ctx.db
      .query("models")
      .withIndex("by_game_id", (q) => q.eq("gameId", args.gameId))
      .filter((q) =>
        q.and(
          q.eq(q.field("baseModelId"), args.baseModelId),
          q.eq(q.field("isLicensedBaseServe"), true),
          q.eq(q.field("launchState"), "serving")
        )
      )
      .first();
    if (existing) {
      return { launched: true, alreadyServing: true, modelId: existing._id };
    }

    const racks = await gameRacks(ctx, owned.game);
    const decision = decideLaunchLicensedBaseServe({
      baseModelId: args.baseModelId,
      modelCatalog: await readModelCatalog(ctx, owned.game),
      totalVramGb: computeRackHardwareStats(rackSnapshots(racks)).totalVramGb,
      now: Date.now(),
    });
    if (!decision.launched) return { launched: false, reason: decision.reason };

    const modelId = await ctx.db.insert("models", { gameId: args.gameId, ...decision.model });
    return { launched: true, modelId };
  },
});
