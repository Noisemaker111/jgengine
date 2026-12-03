import { worldChunkKeyAt } from "@llmville/game/datacenter/worldChunks";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { computeAllRackThermalStatesV3, computePowerThrottle, getRackCoolerOverheadKw, rackThermalInputs } from "@llmville/game/infrastructure/infrastructure";
import { computeUpgradeEffects } from "@llmville/game/user/personalUpgrades";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { slotLease } from "./computeLeaseState";
import { ownedClaimChunkKeys } from "./datacenter";
import { readTrainingStateForOwner } from "./training";
import { placedObjectsInChunks, rackSnapshots, selectRacks } from "./worldObjects";

const MAX_LEASE_SITE_CHUNKS = 24;
const rejected = (reason: string) => ({ ok: false as const, reason });

export function userRow(ctx: QueryCtx, ownerId: string) {
  return ctx.db.query("users").withIndex("by_external_id", q => q.eq("externalId", ownerId)).unique();
}

export async function computeSite(ctx: QueryCtx, game: Doc<"games">) {
  const chunkKeys = await ownedClaimChunkKeys(ctx, game._id);
  if (chunkKeys.length > MAX_LEASE_SITE_CHUNKS) return null;
  const [racks, user, queue] = await Promise.all([
    placedObjectsInChunks(ctx, chunkKeys).then(objects => selectRacks(objects.filter(object => object.ownerUserId === game.createdBy))),
    userRow(ctx, game.createdBy),
    readTrainingStateForOwner(ctx, game.createdBy, Date.now()),
  ]);
  const inputs = rackThermalInputs(rackSnapshots(racks));
  const thermals = new Map(computeAllRackThermalStatesV3(inputs).map(rack => [rack.rackId, rack]));
  const powerDraw = [...thermals.values()].reduce((sum, rack) => sum + rack.rackHeatKw, getRackCoolerOverheadKw(inputs));
  const powerThrottle = computePowerThrottle(powerDraw, computeUpgradeEffects(user).powerCapacityKw);
  return {
    racks,
    rate: (rackId: string, slot: number, tflops: number) =>
      Math.floor(tflops * (thermals.get(rackId)?.cards.find(card => card.slotIndex === slot)?.throttleFactor ?? 0) * powerThrottle),
    localTraining: queue.queue.jobs.some(job => job.spec.leaseOfferId === undefined && job.spec.capacityBookingId === undefined),
  };
}

export async function readHostSlot(
  ctx: QueryCtx, game: Doc<"games">, rackId: string, slotIndex: number,
  readSite = () => computeSite(ctx, game),
) {
  if (game.closingAt !== undefined) return rejected("lab_closing");
  const [hostSite, active] = await Promise.all([
    readSite(), slotLease(ctx, game.createdBy, rackId, slotIndex, "active"),
  ]);
  if (active) return rejected("gpu_leased");
  if (!hostSite) return rejected("site_too_large");
  if (hostSite.localTraining) return rejected("host_training");
  const rack = hostSite.racks.find(rack => rack.instanceId === rackId);
  const hardwareId = rack?.installedHardwareModuleIds[slotIndex];
  if (!rack || !hardwareId || rack.assignments[slotIndex]) return rejected("gpu_not_spare");
  const chunkKey = worldChunkKeyAt(rack.position);
  const hardware = getHardwareDefinition(hardwareId);
  const ratedTflops = hostSite.rate(rackId, slotIndex, hardware.trainingPowerFp16);
  if (ratedTflops < 1) return rejected("gpu_unpowered");
  return { ok: true as const, hardwareId, rackPlacedAt: rack.placedAt, chunkKey, ratedTflops, vramGb: hardware.vramGb };
}

export async function reservedSlotStillInstalled(ctx: QueryCtx, lease: {
  hostGameId?: Id<"games">; hostOwnerId?: string; chunkKey?: string; slotIndex?: number;
  rackId?: string; rackPlacedAt?: number; hardwareId: string;
}) {
  if (!lease.hostGameId || !lease.chunkKey || lease.slotIndex === undefined) return false;
  const game = await ctx.db.get(lease.hostGameId);
  if (!game || game.createdBy !== lease.hostOwnerId || game.closingAt !== undefined) return false;
  const rack = selectRacks(await placedObjectsInChunks(ctx, [lease.chunkKey])).find(rack => rack.instanceId === lease.rackId);
  return rack !== undefined && rack.ownerUserId === game.createdBy && rack.placedAt === lease.rackPlacedAt
    && rack.installedHardwareModuleIds[lease.slotIndex] === lease.hardwareId && !rack.assignments[lease.slotIndex];
}
