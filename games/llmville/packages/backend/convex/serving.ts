import { forEachOnlinePlayer } from "@jgengine/convex/server";
import { botActorExternalId } from "./botActor";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import {
  canEdit,
  getEditorAccess,
  getReadAccess,
  resolveActor,
} from "./permissions";
import { requireGameId } from "./world";
import { addCurrency, addEarnedCash } from "./currency";
import { checkpointServingEpoch, clearCheckpointServingWindow, licensedCheckpointManifest, settleCheckpointServing } from "./checkpointMarket";
import { getEffectiveFrontierForGame } from "./dailyMarket";
import { loadActiveHostedModels } from "./market";
import { trainingJobsForGame } from "./training";
import { readModelCatalog } from "./unlocks";
import { modelMoneyPerToken } from "@llmville/game/models/baseModels";
import { bestScrapingTokensPerToken } from "@llmville/game/models/scraping";

import { computeRackHardwareStats } from "@llmville/game/infrastructure/infrastructure";
import { computeUpgradeEffects } from "@llmville/game/user/personalUpgrades";
import { servingIncomePerHour } from "@llmville/game/economy/hourlyRates";

import {
  buildServingSnapshotFromRows,
  decideServeModel,
  decideServingIncomeTick,
  hasServingActivity,
  installedGpuCount,
  observeCheckpointGoodput,
  servingTickTimingFromGame,
  shapeServingStats,
} from "@llmville/game/economy/servingAdapter";
import {
  decideScrapingTick,
  scrapeLaneTflops,
  nextServingTickAnchor,
  scrapingTickCanBeSkipped,
  type HostedModelSnapshot,
  type ServingModelSnapshot,
  type ServingSnapshot,
  type ServingTickTiming,
} from "@llmville/game/economy/servingTick";
import { assignmentsOf, gameModelIds, gameRacks, modelIdSet, rackSnapshots, type PlacedRackObject } from "./worldObjects";
import { servingModeValidator } from "./schema";

const NOT_APPLIED_TICK_RESULT = {
  applied: false,
  gain: 0,
  servingGainPerSecond: 0,
};

const ZERO_GAIN_TICK_RESULT = {
  applied: true,
  gain: 0,
  servingGainPerSecond: 0,
};

type ServingDataCtx = MutationCtx | QueryCtx;

type LoadedServingData = {
  game: Doc<"games"> | null;
  racks: PlacedRackObject[];
  models: Doc<"models">[];
  hostedModels: Doc<"hostedModels">[];
  hasRunningTrainingJobs: boolean;
  frontierBenchmark: number;
};

async function modelSnapshots(
  ctx: ServingDataCtx,
  game: Doc<"games">,
  models: Doc<"models">[],
  assignedModelIds: ReadonlySet<string>,
): Promise<ServingModelSnapshot[]> {
  return Promise.all(models.map(async (model) => {
    const manifest = model.checkpointLicenseId && assignedModelIds.has(model._id)
      ? await licensedCheckpointManifest(ctx, game, model) : null;
    const stats = manifest ?? model;
    return {
      modelId: model._id,
      tokensPerSecond: stats.tokensPerSecond,
      moneyPerToken: modelMoneyPerToken(stats),
      tokensPerToken: stats.tokensPerToken,
      paramsB: stats.paramsB,
      precision: stats.precision,
      benchmarkScore: stats.benchmarkScore,
      trainedAt: manifest?.trainedAt ?? model.createdAt,
      baseModelId: stats.baseModelId,
      ...(model.checkpointLicenseId ? { checkpoint: manifest ? "verified" as const : "unverified" as const } : {}),
    };
  }));
}

function hostedModelSnapshots(hostedModels: Doc<"hostedModels">[]): HostedModelSnapshot[] {
  return hostedModels.map((hosted) => ({
    vendorModelId: hosted.vendorModelId,
    revenueShareHost: hosted.revenueShareHost,
  }));
}

function getServingModels(models: Doc<"models">[]) {
  return models.filter(model => model.launchState === "serving");
}

function getServingTickTiming(game: Doc<"games">, now = Date.now()): ServingTickTiming {
  return servingTickTimingFromGame(game, now);
}

async function buildServingSnapshot(
  ctx: ServingDataCtx,
  game: Doc<"games">,
  racks: PlacedRackObject[],
  liveModelIds: ReadonlySet<string>,
  servingModels: Doc<"models">[],
  hostedModels: Doc<"hostedModels">[],
  hasRunningTrainingJobs: boolean,
  ownerUser: Doc<"users"> | null,
  frontierBenchmark: number,
): Promise<ServingSnapshot> {
  const upgradeEffects = computeUpgradeEffects(ownerUser);
  const assignedModelIds = new Set<string>();
  for (const rack of racks) {
    rack.assignments.forEach((assignment, slot) => {
      if (assignment?.lane === "serving" && assignment.targetModelId && rack.installedHardwareModuleIds[slot]) {
        assignedModelIds.add(assignment.targetModelId);
      }
    });
  }
  return buildServingSnapshotFromRows({
    game,
    racks: rackSnapshots(racks),
    computeAssignments: assignmentsOf(racks, liveModelIds),
    servingModels: await modelSnapshots(ctx, game, servingModels, assignedModelIds),
    hostedModels: hostedModelSnapshots(hostedModels),
    hasRunningTrainingJobs,
    servingStabilityBonus: upgradeEffects.servingStabilityBonus,
    frontierBenchmark,
    powerCapacityKw: upgradeEffects.powerCapacityKw,
  });
}

async function loadServingData(
  ctx: ServingDataCtx,
  gameId: Id<"games">,
): Promise<LoadedServingData> {
  const game = await ctx.db.get(gameId);
  const [racks, models, hostedModels, trainingJobs] = await Promise.all([
    game === null ? Promise.resolve([]) : gameRacks(ctx, game),
    ctx.db
      .query("models")
      .withIndex("by_game_id", query => query.eq("gameId", gameId))
      .collect(),
    loadActiveHostedModels(ctx, gameId),
    game === null ? Promise.resolve([]) : trainingJobsForGame(ctx, game, Date.now()),
  ]);
  const frontierBenchmark = await getEffectiveFrontierForGame(ctx, game);

  return { game, racks, models, hostedModels, hasRunningTrainingJobs: trainingJobs.length > 0, frontierBenchmark };
}

async function loadGameOwnerUser(
  ctx: MutationCtx | QueryCtx,
  createdBy?: string | null,
) {
  if (!createdBy) {
    return null;
  }

  return ctx.db
    .query("users")
    .withIndex("by_external_id", query => query.eq("externalId", createdBy))
    .unique();
}

async function persistZeroGainServingTick(
  ctx: MutationCtx,
  game: Doc<"games">,
  timing: ServingTickTiming,
  hasServingModels: boolean,
) {
  if (timing.elapsedSeconds > 0) {
    await ctx.db.patch(game._id, {
      lastServingTickAt: hasServingModels ? nextServingTickAnchor(timing) : timing.now,
    });
  }

  return ZERO_GAIN_TICK_RESULT;
}

async function persistServingIncomeTick(
  ctx: MutationCtx,
  game: Doc<"games">,
  timing: ServingTickTiming,
  servingSnapshot: ServingSnapshot,
) {
  const decision = decideServingIncomeTick({ timing, servingSnapshot });

  if (decision.gain > 0) {
    if (!(await addEarnedCash(ctx, game._id, decision.gain)).success) return NOT_APPLIED_TICK_RESULT;
    await ctx.db.patch(game._id, {
      lastServingTickAt: decision.lastServingTickAt,
      updatedAt: Date.now(),
    });
  }

  return {
    applied: decision.applied,
    gain: decision.gain,
    servingGainPerSecond: decision.servingGainPerSecond,
    effectiveTps: "effectiveTps" in decision ? decision.effectiveTps : undefined,
    capacityTps: "capacityTps" in decision ? decision.capacityTps : undefined,
  };
}

async function applyCheckpointServingTick(
  ctx: MutationCtx,
  game: Doc<"games">,
  racks: PlacedRackObject[],
  models: Doc<"models">[],
  goodputTps: Readonly<Record<string, number>>,
  serverId: string,
  now: number,
) {
  const actorPresence = async (subject: string) => {
    const pose = await ctx.db.query("jgPoses")
      .withIndex("by_server_user_revoked_updated", q =>
        q.eq("serverId", serverId).eq("userId", subject).eq("revokedAt", undefined).gte("updatedAt", now - 60_000))
      .order("desc").first();
    return pose?.homeGameId === game._id ? pose : null;
  };
  let presence = await actorPresence(game.createdBy);
  if (!presence) {
    const bot = await ctx.db.query("bots").withIndex("by_owner_external_id", q => q.eq("ownerExternalId", game.createdBy)).unique();
    if (bot?.gameId === game._id) presence = await actorPresence(botActorExternalId(game.createdBy));
  }
  const activeGoodput = presence ? goodputTps : {};
  const hardware = racks.map(rack => [
    rack.instanceId, rack.placedAt, rack.rackType, rack.installedCoolerId, rack.installedHardwareModuleIds, rack.assignments,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const fingerprint = JSON.stringify([checkpointServingEpoch(now), presence?._id ?? null, hardware, Object.entries(activeGoodput).sort()]);
  const interval = observeCheckpointGoodput(game.checkpointServing, fingerprint, now, activeGoodput);
  if (!interval) return 0;
  const delivered = new Map<Id<"checkpointLicenses">, number>();
  for (const model of models) {
    const units = interval.delivered.get(model._id);
    if (model.checkpointLicenseId && units) delivered.set(model.checkpointLicenseId, units);
  }
  const gain = await settleCheckpointServing(ctx, game, now, delivered);
  await ctx.db.patch(game._id, { checkpointServing: interval.window });
  return gain;
}

async function applyServingIncomeTick(ctx: MutationCtx, gameId: Id<"games">, serverId: string, now: number) {
  const servingData = await loadServingData(ctx, gameId);
  const { game } = servingData;

  if (!game || game.closingAt !== undefined) {
    return NOT_APPLIED_TICK_RESULT;
  }

  const legacyCanRun = now > (game.lastServingTickAt ?? game.lastIncomeTickAt);
  const timing = getServingTickTiming(game, now);
  const servingModels = getServingModels(servingData.models);
  const hasCheckpoint = servingModels.some(model => model.checkpointLicenseId);
  if (!legacyCanRun && !hasCheckpoint) return NOT_APPLIED_TICK_RESULT;
  const servingActive = hasServingActivity(
    servingModels.length,
    servingData.hostedModels.length,
    installedGpuCount(rackSnapshots(servingData.racks)),
  );

  if (!servingActive || (!hasCheckpoint && timing.elapsedSeconds <= 0)) {
    if (hasCheckpoint) await applyCheckpointServingTick(ctx, game, servingData.racks, servingModels, {}, serverId, now);
    return legacyCanRun ? persistZeroGainServingTick(
      ctx,
      game,
      timing,
      servingModels.length > 0 || servingData.hostedModels.length > 0,
    ) : NOT_APPLIED_TICK_RESULT;
  }

  const ownerUser = await loadGameOwnerUser(ctx, game.createdBy);
  const servingSnapshot = await buildServingSnapshot(
    ctx,
    game,
    servingData.racks,
    modelIdSet(servingData.models),
    servingModels,
    servingData.hostedModels,
    servingData.hasRunningTrainingJobs,
    ownerUser,
    servingData.frontierBenchmark,
  );

  const checkpointGain = hasCheckpoint
    ? await applyCheckpointServingTick(ctx, game, servingData.racks, servingModels, servingSnapshot.checkpointGoodputTps, serverId, now)
    : 0;
  const legacy = legacyCanRun ? await persistServingIncomeTick(
    ctx,
    game,
    timing,
    servingSnapshot,
  ) : NOT_APPLIED_TICK_RESULT;
  return checkpointGain > 0 ? { ...legacy, applied: true, gain: legacy.gain + checkpointGain } : legacy;
}

async function applyScrapingTick(
  ctx: MutationCtx,
  game: Doc<"games">,
  now = Date.now(),
): Promise<{ applied: boolean; tokens: number }> {
  if (game.closingAt !== undefined || scrapingTickCanBeSkipped({ lastScrapingTickAt: game.lastScrapingTickAt, now })) {
    return { applied: false, tokens: 0 };
  }
  const racks = await gameRacks(ctx, game);
  const computeAssignments = assignmentsOf(racks, await gameModelIds(ctx, game._id));
  const [modelCatalog, ownedModels] = await Promise.all([
    readModelCatalog(ctx, game),
    ctx.db.query("models").withIndex("by_game_id", (q) => q.eq("gameId", game._id)).collect(),
  ]);
  const decision = decideScrapingTick({
    racks: rackSnapshots(racks),
    computeAssignments,
    activeScrapeTier: game.activeScrapeTier,
    sourceTokensPerToken: bestScrapingTokensPerToken(modelCatalog, ownedModels),
    lastScrapingTickAt: game.lastScrapingTickAt,
    now,
  });

  if (decision.kind === "reset_anchor") {
    await ctx.db.patch(game._id, { lastScrapingTickAt: now });
    return { applied: false, tokens: 0 };
  }
  if (decision.kind === "skip") {
    return { applied: false, tokens: 0 };
  }

  const accrued = await addCurrency(ctx, game._id, "data", decision.tokens);
  if (!accrued.success) {
    return { applied: false, tokens: 0 };
  }
  await ctx.db.patch(game._id, {
    lastScrapingTickAt: decision.nextAnchorAt,
    updatedAt: now,
  });
  return { applied: true, tokens: decision.tokens };
}

export const tickAllScraping = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), nowMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scheduled: number; remaining: boolean }> => forEachOnlinePlayer(ctx, {
    batchSize: 25, groupBy: "homeGameId", handler: internal.serving.tickScrapingBatch, continuation: internal.serving.tickAllScraping, ...args,
  }),
});

export const tickScrapingBatch = internalMutation({
  args: { players: v.array(v.object({ serverId: v.string(), userId: v.string(), homeGameId: v.optional(v.string()) })), nowMs: v.number() },
  handler: async (ctx, args) => {
    let gamesProcessed = 0;
    let totalTokens = 0;
    for (const homeGameId of new Set(args.players.map(player => player.homeGameId))) {
      const gameId = homeGameId ? ctx.db.normalizeId("games", homeGameId) : null;
      if (!gameId) continue;
      const game = await ctx.db.get(gameId);
      if (!game) continue;
      const result = await applyScrapingTick(ctx, game, args.nowMs);
      if (result.applied) {
        gamesProcessed += 1;
        totalTokens += result.tokens;
      }
    }
    return { gamesProcessed, totalTokens };
  },
});

export const tickAllServingIncome = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), nowMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scheduled: number; remaining: boolean }> => forEachOnlinePlayer(ctx, {
    batchSize: 25, groupBy: "homeGameId", handler: internal.serving.tickServingIncomeBatch, continuation: internal.serving.tickAllServingIncome, ...args,
  }),
});

export const tickServingIncomeBatch = internalMutation({
  args: { players: v.array(v.object({ serverId: v.string(), userId: v.string(), homeGameId: v.optional(v.string()) })), nowMs: v.number() },
  handler: async (ctx, args) => {
    let gamesProcessed = 0;
    let totalGain = 0;

    for (const [homeGameId, serverId] of new Map(args.players.map(player => [player.homeGameId, player.serverId]))) {
      const gameId = homeGameId ? ctx.db.normalizeId("games", homeGameId) : null;
      if (!gameId) continue;
      const tickResult = await applyServingIncomeTick(ctx, gameId, serverId, args.nowMs);
      if (!tickResult.applied) {
        continue;
      }

      gamesProcessed += 1;
      totalGain += tickResult.gain;
    }

    return { gamesProcessed, totalGain };
  },
});

/** Gross serving income per hour for a game — the yardstick cozy-event rewards scale against. */
export async function scrapeLaneTflopsForGame(ctx: MutationCtx, game: Doc<"games">): Promise<number> {
  const racks = await gameRacks(ctx, game);
  const computeAssignments = assignmentsOf(racks, await gameModelIds(ctx, game._id));
  return scrapeLaneTflops({
    racks: rackSnapshots(racks),
    computeAssignments,
  });
}

export async function servingIncomePerHourForGame(
  ctx: ServingDataCtx,
  gameId: Id<"games">,
): Promise<number> {
  const servingData = await loadServingData(ctx, gameId);
  if (!servingData.game) return 0;

  const servingModels = getServingModels(servingData.models);
  if (servingModels.length === 0 && servingData.hostedModels.length === 0) return 0;

  const ownerUser = await loadGameOwnerUser(ctx, servingData.game.createdBy);
  const snapshot = await buildServingSnapshot(
    ctx,
    servingData.game,
    servingData.racks,
    modelIdSet(servingData.models),
    servingModels,
    servingData.hostedModels,
    servingData.hasRunningTrainingJobs,
    ownerUser,
    servingData.frontierBenchmark,
  );
  return servingIncomePerHour(snapshot.servingGainPerSecond);
}

export const stats = query({
  args: { gameId: v.id("games") },
  handler: async (ctx, args) => {
    const hasReadAccess = await getReadAccess(ctx, args.gameId, undefined);

    if (!hasReadAccess) {
      return null;
    }

    const servingData = await loadServingData(ctx, args.gameId);

    if (!servingData.game) {
      return null;
    }

    const servingModels = getServingModels(servingData.models);
    const hasHostedModels = servingData.hostedModels.length > 0;
    const ownerUser = await loadGameOwnerUser(ctx, servingData.game.createdBy);

    if (!servingModels.length && !hasHostedModels) {
      const idleSnapshot = await buildServingSnapshot(
        ctx,
        servingData.game,
        servingData.racks,
        modelIdSet(servingData.models),
        [],
        [],
        servingData.hasRunningTrainingJobs,
        ownerUser,
        servingData.frontierBenchmark,
      );
      return shapeServingStats(idleSnapshot);
    }

    const servingSnapshot = await buildServingSnapshot(
      ctx,
      servingData.game,
      servingData.racks,
      modelIdSet(servingData.models),
      servingModels,
      servingData.hostedModels,
      servingData.hasRunningTrainingJobs,
      ownerUser,
      servingData.frontierBenchmark,
    );
    return shapeServingStats(servingSnapshot);
  },
});

export const mode = mutation({
  args: { gameId: v.id("games"), mode: servingModeValidator, externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { game } = await getEditorAccess(ctx, args.gameId, args.externalId);
    const now = Date.now();
    await ctx.db.patch(args.gameId, { servingMode: args.mode, updatedAt: now });
    if (game.checkpointServing && game.servingMode !== args.mode) await clearCheckpointServingWindow(ctx, game._id, now);
    return { updated: true };
  },
});

export const serve = mutation({
  args: { modelId: v.id("models"), externalId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const model = await ctx.db.get(args.modelId);

    if (!model) {
      return { served: false };
    }

    const gameId = requireGameId(model.gameId);
    const game = await ctx.db.get(gameId);
    const actor = await resolveActor(ctx, args.externalId);

    if (!game || !actor || !(await canEdit(ctx, game, actor))) {
      return { served: false };
    }
    if (model.checkpointLicenseId && !(await licensedCheckpointManifest(ctx, game, model))) return { served: false };
    if (model.launchState === "serving") return { served: true };

    const racks = await gameRacks(ctx, game);
    const decision = decideServeModel({
      paramsB: model.paramsB,
      precision: model.precision,
      totalVramGb: computeRackHardwareStats(rackSnapshots(racks)).totalVramGb,
    });
    if (!decision.served) {
      return decision;
    }

    const now = Date.now();
    await ctx.db.patch(model._id, {
      launchState: "serving",
      updatedAt: now,
    });
    if (game.checkpointServing) await clearCheckpointServingWindow(ctx, game._id, now);

    return { served: true };
  },
});
