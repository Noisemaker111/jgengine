import { v } from "convex/values";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { computeModelVramFootprintGb } from "@llmville/game/models/quantization";
import { enqueueTraining } from "@llmville/game/game/runtime/trainingQueue";
import { evaluateRouting, runVerification } from "@llmville/game/models/verification";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifierIdValidator } from "./verifiedTrainingSchema";
import { adjustCurrencyByDelta, currencyBalance, deductCurrency } from "./currency";
import { capacityHostOffers, capacityRenter } from "./computeCapacityState";
import { hostLeases, renterLease } from "./computeLeaseState";
import { computeSite } from "./computeSlot";
import { resolveActor } from "./permissions";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "./training";
import { placedObjectChunkKeys } from "@llmville/game/datacenter/placedObjects";
import { placedObjectsInChunks, selectRacks } from "./worldObjects";

const rejected = <T extends string>(reason: T) => ({ ok: false, reason }) as const;
const accepted = { ok: true } as const;

async function labModel(ctx: QueryCtx, gameId: Id<"games">, modelId: Id<"models">) {
  const [actor, game, parent] = await Promise.all([resolveActor(ctx, undefined), ctx.db.get(gameId), ctx.db.get(modelId)]);
  if (!game || actor !== game.createdBy) return rejected("unauthorized");
  if (game.closingAt !== undefined) return rejected("lab_closing");
  const base = parent?.baseModelId ? getBaseModelDefinition(parent.baseModelId) : undefined;
  if (!parent || parent.gameId !== gameId || parent.isRevealed !== true || parent.isLicensedBaseServe ||
    parent.checkpointLicenseId || parent.trainingType !== "post_train" || !base?.allowsCheckpointServing ||
    base.sourceType !== "open_source" || base.trainingMethod !== "fine_tune" ||
    !parent.trainingDataTokens || !parent.tflopsUsed || !parent.paramsB || parent.benchmarkScore === undefined) {
    return rejected("ineligible_model");
  }
  return { ok: true as const, game, parent, base, paramsB: parent.paramsB, benchmark: parent.benchmarkScore };
}

function attempts(ctx: QueryCtx, modelId: Id<"models">) {
  return ctx.db.query("verifiedTrainingRuns").withIndex("by_parent", q => q.eq("parentModelId", modelId)).order("desc").take(2);
}

async function quote(ctx: QueryCtx, lab: Extract<Awaited<ReturnType<typeof labModel>>, { ok: true }>, now: number) {
  const { game, base, paramsB } = lab;
  const owner = game.createdBy;
  const dataTokens = Math.max(1, Math.ceil(base.requiredDataTokens * 0.4));
  const [training, lease, capacity, data] = await Promise.all([
    readTrainingStateForOwner(ctx, owner, now), renterLease(ctx, owner), capacityRenter(ctx, owner),
    currencyBalance(ctx, game, "data"),
  ]);
  if (lease || capacity || training.queue.jobs.length) return { dataTokens, ...rejected("already_training") };
  if (data < dataTokens) return { dataTokens, ...rejected("insufficient_data") };
  const [site, hosted, offered] = await Promise.all([
    computeSite(ctx, game), hostLeases(ctx, owner, "active"), capacityHostOffers(ctx, owner),
  ]);
  if (!site) return { dataTokens, ...rejected("site_too_large") };
  const requiredVram = computeModelVramFootprintGb(paramsB, "fp16");
  const busySlots = new Set([...hosted, ...offered].map(slot => `${slot.rackId}:${slot.slotIndex}`));
  let foundTrainingSlot = false;
  let slot: { rackId: string; slotIndex: number; hardwareId: string; rackPlacedAt: number; tflops: number } | undefined;
  for (const rack of site.racks) {
    for (const [slotIndex, hardwareId] of rack.installedHardwareModuleIds.entries()) {
      if (!hardwareId || rack.assignments[slotIndex]?.lane !== "training" || busySlots.has(`${rack.instanceId}:${slotIndex}`)) continue;
      foundTrainingSlot = true;
      const hardware = getHardwareDefinition(hardwareId);
      const tflops = site.rate(rack.instanceId, slotIndex, hardware.trainingPowerFp16);
      if (hardware.vramGb >= requiredVram && tflops >= 1 && (!slot || tflops > slot.tflops)) {
        slot = { rackId: rack.instanceId, slotIndex, hardwareId, rackPlacedAt: rack.placedAt, tflops };
      }
    }
  }
  if (!slot) return { dataTokens, ...rejected(foundTrainingSlot ? "model_does_not_fit" : "training_slot_required") };
  const durationMs = Math.min(90_000, 12_000 + Math.ceil(dataTokens * 300 / slot.tflops));
  return { ok: true as const, dataTokens, durationMs, slot, training };
}

export const state = query({
  args: { gameId: v.id("games"), modelId: v.id("models"), verifier: v.optional(verifierIdValidator) },
  handler: async (ctx, args) => {
    const lab = await labModel(ctx, args.gameId, args.modelId);
    if (!lab.ok) return null;
    const [runs, offer] = await Promise.all([attempts(ctx, args.modelId), quote(ctx, lab, Date.now())]);
    const active = runs.find(run => !run.result);
    const result = runs.find(run => run.result && (args.verifier === undefined || run.verifier === args.verifier));
    return {
      dataTokens: offer.dataTokens,
      durationMs: active ? active.dueAt - active._creationTime : offer.ok ? offer.durationMs : 0,
      ...(active ? { dueAt: active.dueAt, runningVerifier: active.verifier } : {}),
      running: active !== undefined,
      completedVerifiers: runs.filter(run => run.result).map(run => run.verifier),
      ...(!offer.ok ? { blockingReason: offer.reason } : {}),
      ...(result?.result ? { result: { verifier: result.verifier, ...result.result } } : {}),
    };
  },
});

export const start = mutation({
  args: { gameId: v.id("games"), modelId: v.id("models"), verifier: verifierIdValidator },
  handler: async (ctx, args) => {
    const lab = await labModel(ctx, args.gameId, args.modelId);
    if (!lab.ok) return lab;
    if ((await attempts(ctx, args.modelId)).some(run => run.verifier === args.verifier)) return accepted;
    const now = Date.now();
    const offer = await quote(ctx, lab, now);
    if (!offer.ok) return rejected(offer.reason);
    const { game, parent, base } = lab;
    const { dataTokens, durationMs, slot, training } = offer;
    const dueAt = now + durationMs;
    const debited = await deductCurrency(ctx, game._id, "data", dataTokens);
    if (!debited.success) return rejected("insufficient_data");
    const runId = await ctx.db.insert("verifiedTrainingRuns", {
      gameId: game._id,
      parentModelId: parent._id,
      familyModelId: parent.verificationFamilyId ?? parent._id,
      benchmarkAnchor: parent.verificationBenchmarkAnchor ?? lab.benchmark,
      parentName: parent.name,
      parentPolicy: parent.routingPolicy ?? "baseline",
      verifier: args.verifier,
      hardwareId: slot.hardwareId,
      rackPlacedAt: slot.rackPlacedAt,
      dueAt,
    });
    const queued = enqueueTraining(training.queue, {
      gameId: game._id,
      startedBy: game.createdBy,
      startedAt: now,
      baseModelId: base.id,
      trainingType: "post_train",
      progressKind: "data_drain",
      overtrainBracket: 1,
      workTokens: dataTokens,
      drainTokensPerSecond: dataTokens * 1000 / durationMs,
      reservedDataTokens: dataTokens,
      vendorHourlyUsd: 0,
      tflopsUsed: slot.tflops,
      verification: { runId, rackId: slot.rackId, slotIndex: slot.slotIndex, durationMs },
    });
    if (!queued.ok) throw new Error("Could not reserve verified training time");
    await writeTrainingStateForOwner(ctx, game.createdBy, { queue: queued.state, lastTickAtMs: now });
    await ctx.scheduler.runAt(dueAt, internal.verifiedTraining.finish, { runId });
    await ctx.db.patch(game._id, { updatedAt: now });
    return accepted;
  },
});

export async function cancelVerifiedTrainingForLab(ctx: MutationCtx, game: Doc<"games">) {
  const training = await readTrainingStateForOwner(ctx, game.createdBy, Date.now());
  const active = training.queue.jobs.find(job => job.spec.gameId === game._id && job.spec.verification);
  if (!active?.spec.verification) return;
  const refund = await adjustCurrencyByDelta(ctx, game._id, "data", active.spec.reservedDataTokens);
  if (!refund.success) throw new Error("Could not return verified training data");
  await writeTrainingStateForOwner(ctx, game.createdBy, {
    ...training, queue: { ...training.queue, jobs: training.queue.jobs.filter(job => job.id !== active.id) },
  });
  const runId = ctx.db.normalizeId("verifiedTrainingRuns", active.spec.verification.runId);
  if (runId) await ctx.db.delete(runId);
}

export async function completeVerifiedTraining(ctx: MutationCtx, runId: Id<"verifiedTrainingRuns">, now: number) {
  const run = await ctx.db.get(runId);
  if (!run || run.result || now < run.dueAt) return;
  const game = await ctx.db.get(run.gameId);
  if (!game || game.closingAt !== undefined) return;
  const training = await readTrainingStateForOwner(ctx, game.createdBy, now);
  const job = training.queue.jobs.find(job => job.spec.verification?.runId === runId && job.spec.gameId === game._id);
  const slot = job?.spec.verification;
  if (!slot || !job) return;
  const [parent, racks] = await Promise.all([
    ctx.db.get(run.parentModelId),
    placedObjectsInChunks(ctx, placedObjectChunkKeys(slot.rackId)).then(selectRacks),
  ]);
  const rack = racks.find(rack => rack.instanceId === slot.rackId && rack.ownerUserId === game.createdBy);
  if (!parent || parent.gameId !== game._id || rack?.placedAt !== run.rackPlacedAt ||
    rack.installedHardwareModuleIds[slot.slotIndex] !== run.hardwareId || rack.assignments[slot.slotIndex]?.lane !== "training") {
    await cancelVerifiedTrainingForLab(ctx, game);
    return;
  }
  const seed = `routing-lineage-v1:${run.familyModelId}`;
  const { child, ...report } = runVerification({ seed, parent: run.parentPolicy, verifier: run.verifier });
  let childModelId: Id<"models"> | undefined;
  if (child !== run.parentPolicy) {
    const baseline = evaluateRouting({ seed, policy: "baseline" }).accuracyPct;
    const benchmarkScore = Math.max(1, Math.min(100, Math.round(run.benchmarkAnchor + (report.childAccuracyPct - baseline) * 0.4)));
    childModelId = await ctx.db.insert("models", {
      gameId: game._id,
      name: `${run.parentName.slice(0, 28)} · ${run.verifier === "format-v1" ? "Format RL" : "Route RL"}`,
      qualityTier: parent.qualityTier,
      moneyPerToken: parent.moneyPerToken,
      tokensPerSecond: parent.tokensPerSecond,
      tokensPerToken: parent.tokensPerToken,
      ...(parent.paramsB === undefined ? {} : { paramsB: parent.paramsB }),
      precision: "fp16",
      benchmarkScore,
      launchState: "owned",
      baseModelId: job.spec.baseModelId,
      trainingDataTokens: (parent.trainingDataTokens ?? 0) + job.spec.workTokens,
      tflopsUsed: job.spec.tflopsUsed,
      trainingType: "post_train",
      isRevealed: true,
      ...(parent.trainedWithLabData ? { trainedWithLabData: true as const } : {}),
      routingPolicy: child,
      verificationParentId: run.parentModelId,
      verificationFamilyId: run.familyModelId,
      verificationBenchmarkAnchor: run.benchmarkAnchor,
      createdAt: now,
      updatedAt: now,
    });
  }
  await ctx.db.patch(runId, { result: { ...report, ...(childModelId === undefined ? {} : { childModelId }) } });
  await writeTrainingStateForOwner(ctx, game.createdBy, {
    queue: { ...training.queue, jobs: training.queue.jobs.filter(entry => entry.id !== job.id) },
    lastTickAtMs: now,
  });
  await ctx.db.patch(game._id, { updatedAt: Math.max(game.updatedAt, now) });
}

export const finish = internalMutation({
  args: { runId: v.id("verifiedTrainingRuns") },
  handler: (ctx, { runId }) => completeVerifiedTraining(ctx, runId, Date.now()),
});
