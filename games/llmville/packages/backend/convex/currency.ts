import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  applyCurrencyOperation,
  fromMinorUnits,
  resolveCurrencyDelta,
  sanitizeCurrencyAmount,
  toMinorUnits,
  type CurrencyOperation,
} from "@jgengine/core/economy/currency";
import {
  CURRENCIES,
  type CurrencyId,
} from "@llmville/game/economy/currency";
import { hostLeases, MAX_ACTIVE_HOST_LEASES, renterLease } from "./computeLeaseState";
import { patchPlayerState, readPlayerState } from "./playerProfile";

export type { CurrencyId } from "@llmville/game/economy/currency";

export type AdjustCurrencyResult = { success: true; newBalance: number } | { success: false; reason: string };
const ERRORS = {
  gameNotFound: "Game not found",
} as const;
export const MAX_LEASE_PRICE_CENTS = 100_000_000;
export const LEASE_WALLET_CEILING_CENTS = 2 ** 51;
const MAX_RESERVED_LEASE_CENTS = (MAX_ACTIVE_HOST_LEASES + 1) * MAX_LEASE_PRICE_CENTS;

export function moneyCents(balance: number) {
  try {
    return toMinorUnits(CURRENCIES.money, balance);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

export function isExactCashBalance(cents: number) {
  return Number.isSafeInteger(cents) && moneyCents(fromMinorUnits(CURRENCIES.money, cents)) === cents;
}

async function reservedLeaseCash(ctx: QueryCtx, owner: string) {
  const [hosts, renter] = await Promise.all([hostLeases(ctx, owner, "active"), renterLease(ctx, owner)]);
  return hosts.reduce((total, lease) => total + lease.priceCents, renter?.heldCents ?? 0);
}

export async function canReserveLeaseCash(ctx: QueryCtx, owner: string, balanceAfterCents: number, newReserveCents: number) {
  const balanceWithNewReserve = balanceAfterCents + newReserveCents;
  if (balanceAfterCents < 0 || !Number.isSafeInteger(balanceWithNewReserve) || balanceWithNewReserve > LEASE_WALLET_CEILING_CENTS) return false;
  return balanceWithNewReserve <= LEASE_WALLET_CEILING_CENTS - MAX_RESERVED_LEASE_CENTS ||
    balanceWithNewReserve + await reservedLeaseCash(ctx, owner) <= LEASE_WALLET_CEILING_CENTS;
}

export async function hasCashCreditRoom(ctx: QueryCtx, owner: string, newBalanceCents: number) {
  if (newBalanceCents <= LEASE_WALLET_CEILING_CENTS - MAX_RESERVED_LEASE_CENTS) return true;
  const reserved = await reservedLeaseCash(ctx, owner);
  return reserved === 0 || newBalanceCents + reserved <= LEASE_WALLET_CEILING_CENTS;
}

export async function currencyBalanceForOwner(ctx: QueryCtx, ownerExternalId: string, currency: CurrencyId): Promise<number> {
  return (await readPlayerState(ctx, ownerExternalId)).economy[currency] ?? 0;
}

export async function currencyBalance(ctx: QueryCtx, game: Doc<"games">, currency: CurrencyId): Promise<number> {
  return currencyBalanceForOwner(ctx, game.createdBy, currency);
}

export async function currencyBalances(ctx: QueryCtx, game: Doc<"games">): Promise<Record<CurrencyId, number>> {
  const economy = (await readPlayerState(ctx, game.createdBy)).economy;
  return { money: economy["money"] ?? 0, data: economy["data"] ?? 0 };
}

export async function seedOwnerEconomy(ctx: MutationCtx, ownerExternalId: string, economy: Record<CurrencyId, number>) {
  await patchPlayerState(ctx, ownerExternalId, (state) => ({ ...state, economy }));
}

async function writeBalance(ctx: MutationCtx, ownerExternalId: string, currency: CurrencyId, balance: number) {
  await patchPlayerState(ctx, ownerExternalId, (state) => ({ ...state, economy: { ...state.economy, [currency]: balance } }));
}

export async function adjustCurrency(ctx: MutationCtx, gameId: Id<"games">, currency: CurrencyId, operation: CurrencyOperation, amount: number): Promise<AdjustCurrencyResult> {
  const game = await ctx.db.get(gameId);
  if (!game) return sanitizeCurrencyAmount(amount, CURRENCIES[currency]) === 0 ? { success: true, newBalance: 0 } : { success: false, reason: ERRORS.gameNotFound };
  const current = await currencyBalance(ctx, game, currency);
  if (currency === "money" && operation === "add" && Number.isFinite(current) && Number.isFinite(amount) && amount > 0) {
    const credit = toMinorUnits(CURRENCIES.money, amount);
    if (credit > 0 && !await hasCashCreditRoom(ctx, game.createdBy, toMinorUnits(CURRENCIES.money, current) + credit)) {
      return { success: false, reason: "wallet_limit" };
    }
  }
  const adjustment = applyCurrencyOperation(CURRENCIES[currency], current, operation, amount);
  if (!adjustment.success) return adjustment;
  if (adjustment.appliedDelta !== 0) await writeBalance(ctx, game.createdBy, currency, adjustment.newBalance);
  return { success: true, newBalance: adjustment.newBalance };
}

export function addCurrency(ctx: MutationCtx, gameId: Id<"games">, currency: CurrencyId, amount: number): Promise<AdjustCurrencyResult> {
  return adjustCurrency(ctx, gameId, currency, "add", amount);
}

export function deductCurrency(ctx: MutationCtx, gameId: Id<"games">, currency: CurrencyId, amount: number): Promise<AdjustCurrencyResult> {
  return adjustCurrency(ctx, gameId, currency, "deduct", amount);
}

export async function adjustCurrencyByDelta(ctx: MutationCtx, gameId: Id<"games">, currency: CurrencyId, delta: number): Promise<AdjustCurrencyResult> {
  const game = await ctx.db.get(gameId);
  if (!game) return delta === 0 ? { success: true, newBalance: 0 } : { success: false, reason: ERRORS.gameNotFound };
  const current = await currencyBalance(ctx, game, currency);
  const { operation, amount } = resolveCurrencyDelta(current, delta, CURRENCIES[currency]);
  return amount === 0 ? { success: true, newBalance: current } : adjustCurrency(ctx, gameId, currency, operation, amount);
}
