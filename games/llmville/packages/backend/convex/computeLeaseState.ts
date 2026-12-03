import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { capacityBlockingClose } from "./computeCapacityState";

export const MAX_OPEN_OFFERS = 4;
export const MAX_ACTIVE_HOST_LEASES = 4;
export const SLOT_LEASED = "gpu_leased";

export async function labsByLastUse(ctx: QueryCtx, ownerId: string) {
  const labs = await ctx.db.query("games").withIndex("by_created_by", q => q.eq("createdBy", ownerId)).collect();
  return labs.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export async function currentLab(ctx: QueryCtx, ownerId: string) {
  return (await labsByLastUse(ctx, ownerId)).find(lab => lab.closingAt === undefined) ?? null;
}

export function hostLeases(ctx: QueryCtx, ownerId: string, status: "open" | "active") {
  return ctx.db.query("gpuLeaseOffers").withIndex("by_host_status", q => q.eq("hostOwnerId", ownerId).eq("status", status))
    .take(status === "open" ? MAX_OPEN_OFFERS : MAX_ACTIVE_HOST_LEASES);
}

export function slotLease(ctx: QueryCtx, ownerId: string, rackId: string, slotIndex: number, status: "open" | "active") {
  return ctx.db.query("gpuLeaseOffers").withIndex("by_host_slot_status", q => q.eq("hostOwnerId", ownerId)
    .eq("rackId", rackId).eq("slotIndex", slotIndex).eq("status", status)).first();
}

export function renterLease(ctx: QueryCtx, ownerId: string) {
  return ctx.db.query("gpuLeaseOffers").withIndex("by_renter_status", q => q.eq("renterOwnerId", ownerId).eq("status", "active")).first();
}

export async function withdrawOpenGpuOffers(
  ctx: MutationCtx,
  ownerId: string,
  filter: { gameId?: Id<"games">; rackId?: string; slotIndex?: number } = {},
) {
  for (const offer of await hostLeases(ctx, ownerId, "open")) {
    if (filter.gameId !== undefined && offer.hostGameId !== filter.gameId) continue;
    if (filter.rackId !== undefined && offer.rackId !== filter.rackId) continue;
    if (filter.slotIndex !== undefined && offer.slotIndex !== filter.slotIndex) continue;
    await ctx.db.patch(offer._id, { status: "withdrawn", finishedAt: Date.now() });
  }
}

export async function leasesBlockingClose(ctx: QueryCtx, ownerId: string, gameIds?: ReadonlySet<Id<"games">>) {
  const [hosts, renter, capacityEndsAt] = await Promise.all([
    hostLeases(ctx, ownerId, "active"), renterLease(ctx, ownerId), capacityBlockingClose(ctx, ownerId, gameIds),
  ]);
  const blocking: Doc<"gpuLeaseOffers">[] = hosts.filter(lease => !gameIds || (lease.hostGameId && gameIds.has(lease.hostGameId)));
  if (renter && (!gameIds || (renter.renterGameId && gameIds.has(renter.renterGameId)))) blocking.push(renter);
  return blocking.length ? Math.max(capacityEndsAt ?? 0, ...blocking.map(lease => lease.endsAt ?? 0)) : capacityEndsAt;
}
