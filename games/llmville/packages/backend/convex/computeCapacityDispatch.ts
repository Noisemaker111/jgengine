import { pauseTraining, resumeTraining, tickTraining, type TrainingJob } from "@llmville/game/game/runtime/trainingQueue";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { capacityBookings, FIRM_BLOCK_MS, SPOT_SLICE_MS } from "./computeCapacityState";
import { recordComputeEnergy } from "./computeEnergy";
import { reservedSlotStillInstalled } from "./computeSlot";
import { canReserveLeaseCash, currencyBalanceForOwner, moneyCents, settleReservedCash } from "./currency";
import { writeTrainedModel } from "./models";
import { earnedPeerCashCents, patchPlayerState, readPlayerState } from "./playerProfile";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "./training";

type Offer = Doc<"gpuCapacityOffers">;
type Booking = Doc<"gpuCapacityBookings">;
type BookingPatch = { [K in keyof Booking]?: undefined extends Booking[K] ? Booking[K] | undefined : Booking[K] };
type Terminal = "settled" | "refunded" | "cancelled";
const clearGrant = { runningFrom: undefined, runningUntil: undefined, runningPriceCents: undefined };

async function updateBooking(ctx: MutationCtx, row: Booking, patch: BookingPatch): Promise<Booking> {
  await ctx.db.patch(row._id, patch);
  return (await ctx.db.get(row._id))!;
}

export function bookingJob(booking: Booking, job: TrainingJob) {
  return job.id === booking.jobId && job.spec.capacityBookingId === booking._id
    && job.spec.startedBy === booking.renterOwnerId && job.spec.gameId === booking.renterGameId;
}

async function releaseHold(ctx: MutationCtx, booking: Booking, status: Terminal | "detached", live = false) {
  if (booking.heldCents > 0) await settleReservedCash(ctx, booking.renterOwnerId, booking.heldCents, booking.earnedHold ? "earned" : "regular");
  return updateBooking(ctx, booking, {
    live, status, heldCents: 0, refundedCents: booking.refundedCents + booking.heldCents,
    pauseReason: undefined, ...clearGrant,
  });
}

export async function finishBooking(ctx: MutationCtx, booking: Booking, status: Terminal, now: number, live = false) {
  if (!booking.outputModelId) {
    const state = await readTrainingStateForOwner(ctx, booking.renterOwnerId, now);
    const jobs = state.queue.jobs.filter(job => !bookingJob(booking, job));
    if (jobs.length !== state.queue.jobs.length) {
      await writeTrainingStateForOwner(ctx, booking.renterOwnerId, { ...state, queue: { ...state.queue, jobs } });
    }
    if (booking.reservedDataTokens > 0 && (booking.kind === "firm" || booking.workedMs === 0)) {
      await patchPlayerState(ctx, booking.renterOwnerId, state => ({
        ...state, economy: { ...state.economy, data: (state.economy["data"] ?? 0) + booking.reservedDataTokens },
      }));
    }
  }
  return releaseHold(ctx, booking, status, live);
}

async function detachSpot(ctx: MutationCtx, booking: Booking, now: number) {
  const state = await readTrainingStateForOwner(ctx, booking.renterOwnerId, now);
  const job = state.queue.jobs.find(job => bookingJob(booking, job));
  if (!job) return finishBooking(ctx, booking, "refunded", now);
  if (job.status !== "paused") {
    await writeTrainingStateForOwner(ctx, booking.renterOwnerId, { ...state, queue: pauseTraining(state.queue, booking.jobId) });
  }
  return releaseHold(ctx, booking, "detached");
}

async function checkpoint(
  ctx: MutationCtx, offer: Offer, booking: Booking, from: number, until: number, price: number,
  reason: Booking["pauseReason"],
) {
  const [renter, state] = await Promise.all([
    ctx.db.get(booking.renterGameId), readTrainingStateForOwner(ctx, booking.renterOwnerId, until),
  ]);
  const job = state.queue.jobs.find(job => bookingJob(booking, job));
  if (!renter || renter.createdBy !== booking.renterOwnerId || renter.closingAt !== undefined || !job) {
    return finishBooking(ctx, booking, "refunded", until);
  }
  const worked = Math.min(booking.etaMs - booking.workedMs, Math.max(0, until - from));
  const total = booking.workedMs + worked;
  const completes = total === booking.etaMs;
  const result = tickTraining({ state: state.queue, dtSeconds: worked / 1000 + (completes ? 1e-9 : 0), money: 0 });
  const completed = result.completed.find(job => bookingJob(booking, job));
  if (completes !== Boolean(completed) || result.moneySpent !== 0) throw new Error("Capacity checkpoint did not match committed work");
  const at = from + worked;
  const numerator = booking.chargeRemainder + worked * price;
  const denominator = booking.kind === "firm" ? FIRM_BLOCK_MS : SPOT_SLICE_MS;
  const paid = Math.floor(numerator / denominator);
  if (paid > booking.heldCents) throw new Error("Capacity work exceeded its funded grant");
  if (paid > 0) await settleReservedCash(ctx, offer.hostOwnerId, paid, booking.earnedHold ? "earned" : "regular");
  await recordComputeEnergy(ctx, offer, from, worked);
  const outputModelId = completed ? await writeTrainedModel(ctx, renter, completed, at) : undefined;
  await writeTrainingStateForOwner(ctx, booking.renterOwnerId, {
    queue: completed ? result.state : pauseTraining(result.state, booking.jobId), lastTickAtMs: at,
  });
  const next = await updateBooking(ctx, booking, {
    workedMs: total, checkpointAt: worked > 0 ? at : booking.checkpointAt, heldCents: booking.heldCents - paid,
    paidCents: booking.paidCents + paid,
    chargeRemainder: numerator % denominator, outputModelId,
    status: "paused", pauseReason: reason, ...clearGrant,
  });
  return completed ? finishBooking(ctx, next, "settled", at, booking.kind === "firm") : next;
}

async function grantSpot(ctx: MutationCtx, offer: Offer, booking: Booking, now: number, end: number) {
  const state = await readTrainingStateForOwner(ctx, booking.renterOwnerId, now);
  if (!state.queue.jobs.some(job => bookingJob(booking, job))) return finishBooking(ctx, booking, "refunded", now);
  const refill = booking.priceCents - booking.heldCents;
  if (refill > 0) {
    const [renter, hostBalance] = await Promise.all([
      readPlayerState(ctx, booking.renterOwnerId),
      currencyBalanceForOwner(ctx, offer.hostOwnerId, "money").then(moneyCents),
    ]);
    const renterBalance = moneyCents(renter.economy["money"] ?? 0);
    if (renterBalance === null || hostBalance === null ||
        (booking.earnedHold && earnedPeerCashCents(renter) < refill) ||
        !await canReserveLeaseCash(ctx, booking.renterOwnerId, renterBalance - refill, refill) ||
        !await canReserveLeaseCash(ctx, offer.hostOwnerId, hostBalance, refill)) {
      return updateBooking(ctx, booking, { status: "paused", pauseReason: "insufficient_funds" });
    }
  }
  if (refill !== 0) await settleReservedCash(ctx, booking.renterOwnerId, -refill, booking.earnedHold ? "earned" : "regular");
  await writeTrainingStateForOwner(ctx, booking.renterOwnerId, {
    queue: resumeTraining(state.queue, booking.jobId), lastTickAtMs: now,
  });
  return updateBooking(ctx, booking, {
    status: "running", pauseReason: undefined, startsAt: booking.startsAt ?? now, heldCents: booking.priceCents,
    refundedCents: booking.refundedCents + Math.max(0, -refill),
    runningFrom: now, runningUntil: Math.min(end, now + SPOT_SLICE_MS, now + booking.etaMs - booking.workedMs),
    runningPriceCents: booking.priceCents,
  });
}

async function setWake(ctx: MutationCtx, offer: Offer, now: number, dueAt: number | undefined) {
  if (offer.dueAt === dueAt) return;
  if (offer.wakeId && offer.dueAt !== undefined && offer.dueAt > now) await ctx.scheduler.cancel(offer.wakeId);
  const wakeId = dueAt === undefined ? undefined
    : await ctx.scheduler.runAt(dueAt, internal.computeCapacity.advanceCapacity, { offerId: offer._id, dueAt });
  await ctx.db.patch(offer._id, { live: dueAt !== undefined, dueAt, wakeId });
}

export async function reconcileCapacity(
  ctx: MutationCtx, offer: Offer, now: number, options: { close?: boolean; cancelId?: Id<"gpuCapacityBookings"> } = {},
) {
  if (!offer.live) return;
  const rows = await capacityBookings(ctx, offer._id);
  const installed = rows.length === 0 || await reservedSlotStillInstalled(ctx, offer);
  if (!installed) {
    for (const booking of rows) {
      if (booking._id === options.cancelId) await finishBooking(ctx, booking, "cancelled", now);
      else if (booking.kind === "spot") await detachSpot(ctx, booking, now);
      else await finishBooking(ctx, booking, booking.outputModelId ? "settled" : "refunded", now);
    }
    await setWake(ctx, offer, now, undefined);
    return;
  }
  let firm = rows.find(row => row.kind === "firm");
  const start = firm?.startsAt ?? Infinity;
  const end = firm?.endsAt ?? Infinity;
  const closing = options.close || offer.retiring || now >= offer.expiresAt;
  const spots = rows.filter(row => row.kind === "spot").sort((a, b) =>
    b.priceCents - a.priceCents || a._creationTime - b._creationTime || (a._id < b._id ? -1 : 1));
  let active: Booking | undefined;
  for (let index = 0; index < spots.length; index++) {
    let spot = spots[index]!;
    const drainGrantedSlice = offer.retiring && !options.close && spot.runningUntil !== undefined && now < spot.runningUntil;
    const cancel = spot._id === options.cancelId;
    const detach = closing && !drainGrantedSlice;
    if (spot.runningFrom !== undefined && spot.runningUntil !== undefined && spot.runningPriceCents !== undefined) {
      const limit = Math.min(spot.runningUntil, offer.expiresAt, start > spot.runningFrom ? start : Infinity);
      if (cancel || detach || now >= limit) {
        spot = await checkpoint(ctx, offer, spot, spot.runningFrom, Math.min(now, limit), spot.runningPriceCents,
          limit === start ? "firm" : "outbid");
      } else {
        if (spot.runningUntil !== limit) spot = await updateBooking(ctx, spot, { runningUntil: limit });
        active = spot;
      }
    }
    if (spot.live) {
      if (cancel) spot = await finishBooking(ctx, spot, "cancelled", now);
      else if (detach) spot = await detachSpot(ctx, spot, now);
    }
    spots[index] = spot;
  }

  if (firm && now >= start) {
    if (!firm.outputModelId && now >= start + firm.etaMs) {
      firm = await checkpoint(ctx, offer, firm, start, Math.min(end, start + firm.etaMs), firm.priceCents, undefined);
    } else if (firm.status === "booked") {
      firm = await updateBooking(ctx, firm, { status: "running" });
    }
    if (firm.live && now >= end) firm = firm.outputModelId
      ? await updateBooking(ctx, firm, { live: false })
      : await finishBooking(ctx, firm, "refunded", now);
  }

  if (!closing && !active && (!firm?.live || now < start)) {
    for (const spot of spots) {
      if (!spot.live || spot.pauseReason === "insufficient_funds") continue;
      const granted = await grantSpot(ctx, offer, spot, now, Math.min(offer.expiresAt, firm?.live ? start : Infinity));
      if (granted.runningUntil !== undefined) {
        active = granted;
        break;
      }
    }
  }

  if (closing && !active && !firm?.live) {
    await setWake(ctx, offer, now, undefined);
    return;
  }
  const firmWake = !firm?.live ? Infinity : now < start ? start : firm.outputModelId ? end : start + firm.etaMs;
  await setWake(ctx, offer, now, Math.min(closing ? Infinity : offer.expiresAt, active?.runningUntil ?? Infinity, firmWake));
}
