import { v } from "@jgengine/cloudflare/server";
import {
  ASSIGN_RACK_CARD_COMMAND,
  UNASSIGN_RACK_CARD_COMMAND,
} from "@llmville/game/game/runtime/rackCommands";
import { shouldResetScrapingAnchor } from "@llmville/game/infrastructure/rackAssignments";
import { isScrapeTierRunnable } from "@llmville/game/models/scrapingTiers";
import { scrapeLaneTflopsForGame } from "./serving";
import { mutation } from "./functions";
import { getEditorAccess, ownerExternalIdForActor } from "./permissions";
import { runWorldCommand } from "./runtime";
import { computeLaneValidator, scrapeTierValidator } from "./schema";
import { slotLease, SLOT_LEASED, withdrawOpenGpuOffers } from "./computeLeaseState";
import { capacitySlotOffer } from "./computeCapacityState";
import { clearCheckpointServingWindow, licensedCheckpointManifest } from "./checkpointMarket";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { placedObjectChunkKeys } from "@llmville/game/datacenter/placedObjects";
import { placedObjectsInChunks, selectRacks } from "./worldObjects";
import { verifiedTrainingSlot, VERIFIED_TRAINING_BUSY } from "./training";

export const assignCard = mutation({
  args: {
    gameId: v.id("games"),
    rackId: v.string(),
    slotIndex: v.number(),
    lane: computeLaneValidator,
    targetModelId: v.optional(v.id("models")),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    const slotIndex = Math.floor(args.slotIndex);
    const booked = await verifiedTrainingSlot(ctx, owned.game.createdBy);
    if (booked?.rackId === args.rackId && booked.slotIndex === slotIndex) return { ok: false, reason: VERIFIED_TRAINING_BUSY };
    if (Number.isSafeInteger(slotIndex) && (await capacitySlotOffer(ctx, owned.game.createdBy, args.rackId, slotIndex)
      || await slotLease(ctx, owned.game.createdBy, args.rackId, slotIndex, "active"))) {
      return { ok: false, reason: SLOT_LEASED };
    }
    const targetModel = args.targetModelId ? await ctx.db.get(args.targetModelId) : null;
    if (args.lane === "serving" && targetModel?.checkpointLicenseId) {
      const manifest = await licensedCheckpointManifest(ctx, owned.game, targetModel);
      if (!manifest) return { ok: false, reason: "License is not available in this lab" };
      const racks = selectRacks(await placedObjectsInChunks(ctx, placedObjectChunkKeys(args.rackId)));
      const card = racks.find(rack => rack.instanceId === args.rackId)?.installedHardwareModuleIds[slotIndex];
      if (!card || !getHardwareDefinition(card).supportedPrecisions.includes(manifest.precision)) {
        return { ok: false, reason: `This GPU does not support ${manifest.precision.toUpperCase()}` };
      }
    }
    const outcome = await runWorldCommand(
      ctx,
      ownerExternalIdForActor(owned.actorExternalId),
      ASSIGN_RACK_CARD_COMMAND,
      {
        rackInstanceId: args.rackId,
        slotIndex: args.slotIndex,
        lane: args.lane,
        targetModelId: args.targetModelId,
        targetModelExists: targetModel !== null && targetModel.gameId === args.gameId,
      },
    );
    if (!outcome.ok) return { ok: false, reason: outcome.reason };
    await withdrawOpenGpuOffers(ctx, owned.game.createdBy, { rackId: args.rackId, slotIndex });

    const now = Date.now();
    if (owned.game.checkpointServing) await clearCheckpointServingWindow(ctx, args.gameId, now);
    await ctx.db.patch(args.gameId, {
      updatedAt: now,
      ...(shouldResetScrapingAnchor(args.lane, owned.game.lastScrapingTickAt !== undefined)
        ? { lastScrapingTickAt: now }
        : {}),
    });
    return { ok: true };
  },
});

export const unassignCard = mutation({
  args: {
    gameId: v.id("games"),
    rackId: v.string(),
    slotIndex: v.number(),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    const slotIndex = Math.floor(args.slotIndex);
    const booked = await verifiedTrainingSlot(ctx, owned.game.createdBy);
    if (booked?.rackId === args.rackId && booked.slotIndex === slotIndex) return { ok: false, reason: VERIFIED_TRAINING_BUSY };
    if (Number.isSafeInteger(slotIndex) && (await capacitySlotOffer(ctx, owned.game.createdBy, args.rackId, slotIndex)
      || await slotLease(ctx, owned.game.createdBy, args.rackId, slotIndex, "active"))) {
      return { ok: false, reason: SLOT_LEASED };
    }
    const outcome = await runWorldCommand(
      ctx,
      ownerExternalIdForActor(owned.actorExternalId),
      UNASSIGN_RACK_CARD_COMMAND,
      { rackInstanceId: args.rackId, slotIndex: args.slotIndex },
    );
    if (!outcome.ok) return { ok: false, reason: outcome.reason };
    if (owned.game.checkpointServing) await clearCheckpointServingWindow(ctx, args.gameId);
    await ctx.db.patch(owned.game._id, { updatedAt: Date.now() });
    return { ok: true };
  },
});

export const setScrapeTier = mutation({
  args: {
    gameId: v.id("games"),
    tier: scrapeTierValidator,
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    if (!isScrapeTierRunnable(args.tier, await scrapeLaneTflopsForGame(ctx, owned.game))) {
      return { ok: false, reason: "tier_locked" } as const;
    }
    await ctx.db.patch(args.gameId, {
      activeScrapeTier: args.tier,
      lastScrapingTickAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});
