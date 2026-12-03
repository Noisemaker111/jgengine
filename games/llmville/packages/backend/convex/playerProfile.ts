import { toMinorUnits } from "@jgengine/core/economy/currency";
import { CURRENCIES } from "@llmville/game/economy/currency";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { LLMVILLE_GAME_ID } from "@llmville/game/game/runtime/definition";

export type PlayerState = {
  userId: string;
  inventories: Record<string, { item: string; count: number; slot?: number }[]>;
  economy: Record<string, number>;
  earnedPeerCashCents?: number;
  unlocks: string[];
  starterWalletInitialized?: boolean;
};

export function moneyCents(balance: number) {
  try {
    return toMinorUnits(CURRENCIES.money, balance);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

export function earnedPeerCashCents(state: PlayerState) {
  const earned = state.earnedPeerCashCents ?? 0;
  if (!Number.isSafeInteger(earned) || earned <= 0) return 0;
  return Math.max(0, Math.min(earned, moneyCents(state.economy["money"] ?? 0) ?? 0));
}

export async function playerProfileRow(ctx: QueryCtx, ownerExternalId: string): Promise<Doc<"jgPlayerProfiles"> | null> {
  return ctx.db
    .query("jgPlayerProfiles")
    .withIndex("by_user_and_game", (q) => q.eq("userId", ownerExternalId).eq("gameId", LLMVILLE_GAME_ID))
    .unique();
}

export function playerStateOf(profile: Doc<"jgPlayerProfiles"> | null, ownerExternalId: string): PlayerState {
  const stored = (profile?.playerState ?? {}) as Partial<PlayerState> & Record<string, unknown>;
  const state: PlayerState = {
    ...stored,
    userId: ownerExternalId,
    inventories: stored.inventories ?? {},
    economy: stored.economy ?? {},
    unlocks: stored.unlocks ?? [],
  };
  return { ...state, earnedPeerCashCents: earnedPeerCashCents(state) };
}

export async function readPlayerState(ctx: QueryCtx, ownerExternalId: string): Promise<PlayerState> {
  return playerStateOf(await playerProfileRow(ctx, ownerExternalId), ownerExternalId);
}

export async function patchPlayerState(
  ctx: MutationCtx,
  ownerExternalId: string,
  mutate: (state: PlayerState) => PlayerState,
): Promise<void> {
  const now = Date.now();
  const profile = await playerProfileRow(ctx, ownerExternalId);
  const next = mutate(playerStateOf(profile, ownerExternalId));
  const playerState = { ...next, earnedPeerCashCents: earnedPeerCashCents(next) };
  if (profile === null) {
    await ctx.db.insert("jgPlayerProfiles", { userId: ownerExternalId, gameId: LLMVILLE_GAME_ID, playerState, revision: 0, dirtyAt: now, createdAt: now, updatedAt: now });
    return;
  }
  await ctx.db.patch(profile._id, { playerState, dirtyAt: now, updatedAt: now });
}

export { countsToSlots, slotsToCounts } from "@llmville/game/inventory/stock";
