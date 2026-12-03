import { sanitizeGameTimeScale, SECONDS_PER_GAME_DAY } from "@jgengine/core/time/gameClock";
import { ELECTRICITY_RATE_PER_KW } from "@llmville/game/economy/billingRates";
import { getDailyModifier } from "@llmville/game/economy/dailyMarket";
import { getHardwareDefinition, getRackCoolingUnitDefinition } from "@llmville/game/infrastructure/catalog";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { selectRacks, placedObjectsInChunks } from "./worldObjects";

export function computeEnergyAccount(ctx: QueryCtx, ownerId: string) {
  return ctx.db.query("gpuComputeEnergy").withIndex("by_owner", q => q.eq("ownerId", ownerId)).unique();
}

export function meteredSlotKey(gameId: Id<"games">, rackId: string, slot: number) {
  return `${gameId}:${rackId}:${slot}`;
}

async function addComputeEnergyCents(ctx: MutationCtx, ownerId: string, cents: number, slot?: string) {
  if (cents <= 0) return;
  const account = await computeEnergyAccount(ctx, ownerId);
  const meteredSlots = account?.meteredSlots ?? [];
  const patch = { cents: (account?.cents ?? 0) + cents,
    ...(slot && !meteredSlots.includes(slot) ? { meteredSlots: [...meteredSlots, slot] } : {}),
  };
  if (account) await ctx.db.patch(account._id, patch);
  else await ctx.db.insert("gpuComputeEnergy", { ownerId, ...patch });
}

export async function recordComputeEnergy(ctx: MutationCtx, offer: Doc<"gpuCapacityOffers">, startsAt: number, workedMs: number) {
  if (workedMs <= 0) return;
  const [game, objects] = await Promise.all([ctx.db.get(offer.hostGameId), placedObjectsInChunks(ctx, [offer.chunkKey])]);
  if (!game) return;
  const rack = selectRacks(objects).find(rack => rack.instanceId === offer.rackId && rack.ownerUserId === offer.hostOwnerId);
  const coolerKw = rack?.installedCoolerId
    ? getRackCoolingUnitDefinition(rack.installedCoolerId).powerOverheadKw / Math.max(1, rack.installedHardwareModuleIds.filter(Boolean).length)
    : 0;
  const gameDayFraction = workedMs * sanitizeGameTimeScale(game.gameTimeScale) / (1000 * SECONDS_PER_GAME_DAY);
  const tariff = ELECTRICITY_RATE_PER_KW * getDailyModifier(new Date(startsAt)).electricityMult;
  const kw = getHardwareDefinition(offer.hardwareId).tdpWatts / 1000 + coolerKw;
  await addComputeEnergyCents(ctx, game.createdBy, kw * tariff * gameDayFraction * 100, meteredSlotKey(game._id, offer.rackId, offer.slotIndex));
}

export async function carryUnpaidComputeEnergy(ctx: MutationCtx, gameId: Id<"games">, ownerId: string) {
  const bills = await ctx.db.query("bills").withIndex("by_game_open_compute", q =>
    q.eq("gameId", gameId).eq("paidAt", undefined).gt("meteredComputeCents", undefined)).collect();
  await addComputeEnergyCents(ctx, ownerId, bills.reduce((total, bill) => total + (bill.meteredComputeCents ?? 0), 0));
}
