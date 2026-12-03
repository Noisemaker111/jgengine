import { preparePlacementTerritory } from "./datacenter";
import { getPlacementBounds } from "@llmville/game/build/build";
import { cellsForBounds } from "@llmville/game/datacenter/grid";
import { v } from "@jgengine/cloudflare/server";
import { isBuildItemId, isInfrastructureBuildItem } from "@llmville/game/build/catalog";
import { BUILD_ERRORS } from "@llmville/game/build/buildTransition";
import {
  PICKUP_BUILD_ITEM_COMMAND,
  PLACE_BUILD_ITEM_COMMAND,
} from "@llmville/game/game/runtime/buildCommands";
import { mutation } from "./functions";
import { getEditorAccess, ownerExternalIdForActor } from "./permissions";
import { runWorldCommand } from "./runtime";
import { hostLeases, SLOT_LEASED, withdrawOpenGpuOffers } from "./computeLeaseState";
import { capacityHostLocked } from "./computeCapacityState";
import { clearCheckpointServingWindow } from "./checkpointMarket";

export const place = mutation({
  args: {
    gameId: v.id("games"),
    itemId: v.string(),
    x: v.number(),
    y: v.number(),
    z: v.number(),
    direction: v.union(v.literal(0), v.literal(1), v.literal(2), v.literal(3)),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    if (!isBuildItemId(args.itemId)) return { placed: false, reason: BUILD_ERRORS.unknownItem } as const;

    await preparePlacementTerritory(ctx, owned.game.createdBy, cellsForBounds(getPlacementBounds(args.itemId, { x: args.x, z: args.z }, args.direction)));
    const outcome = await runWorldCommand(
      ctx,
      ownerExternalIdForActor(owned.actorExternalId),
      PLACE_BUILD_ITEM_COMMAND,
      {
        itemId: args.itemId,
        position: { x: args.x, y: args.y, z: args.z },
        direction: args.direction,
        now: Date.now(),
      },
    );
    if (!outcome.ok) {
      return { placed: false, reason: outcome.reason } as const;
    }
    if (owned.game.checkpointServing && isInfrastructureBuildItem(args.itemId)) await clearCheckpointServingWindow(ctx, args.gameId);
    await ctx.db.patch(owned.game._id, { updatedAt: Date.now() });
    return { placed: true } as const;
  },
});

export const pickup = mutation({
  args: {
    gameId: v.id("games"),
    itemId: v.string(),
    playerX: v.number(),
    playerZ: v.number(),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owned = await getEditorAccess(ctx, args.gameId, args.externalId);
    const picksUpRack = isBuildItemId(args.itemId) && isInfrastructureBuildItem(args.itemId);
    if (picksUpRack && (await capacityHostLocked(ctx, owned.game.createdBy) || (await hostLeases(ctx, owned.game.createdBy, "active")).length)) {
      return { pickedUp: false, reason: SLOT_LEASED } as const;
    }
    const outcome = await runWorldCommand(
      ctx,
      ownerExternalIdForActor(owned.actorExternalId),
      PICKUP_BUILD_ITEM_COMMAND,
      { itemId: args.itemId, player: { x: args.playerX, z: args.playerZ } },
    );
    if (!outcome.ok) return { pickedUp: false, reason: outcome.reason } as const;
    if (picksUpRack) await withdrawOpenGpuOffers(ctx, owned.game.createdBy);
    if (picksUpRack && owned.game.checkpointServing) await clearCheckpointServingWindow(ctx, args.gameId);
    await ctx.db.patch(owned.game._id, { updatedAt: Date.now() });
    return { pickedUp: true } as const;
  },
});
