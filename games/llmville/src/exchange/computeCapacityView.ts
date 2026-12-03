import type { FunctionReturnType } from "convex/server";
import type { api } from "@llmville/backend/convex/_generated/api";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import type { ExchangeAvailability, FirmComputeView, SpotComputeView } from "./exchange";
import { marketWorkloads } from "./marketWorkloads";

type Board = NonNullable<FunctionReturnType<typeof api.computeCapacity.board>>;
type Workload = typeof marketWorkloads[number];
const ready = { kind: "ready" } as const;

export function computeCapacityView(
  board: Board,
  workload: Workload,
  blocked: (reason: string) => ExchangeAvailability & { kind: "blocked" },
  now: number,
): { firm: FirmComputeView; spot: SpotComputeView } {
  const reservations: FirmComputeView["reservations"][number][] = [];
  const jobs: SpotComputeView["jobs"][number][] = [];
  for (const row of board.receipts) {
    const hardware = getHardwareDefinition(row.hardwareId).name;
    const name = (row.baseModelId && getBaseModelDefinition(row.baseModelId)?.name) || hardware;
    if (row.kind === "firm") {
      if (row.startsAt === undefined || row.endsAt === undefined) continue;
      const status = row.status === "settled" ? "completed"
        : row.status === "running" ? "active"
        : row.status === "refunded" || row.status === "cancelled" ? row.status : "reserved";
      reservations.push({
        id: row.bookingId, name: `${name} · ${hardware}`, role: row.role, status,
        startsAt: row.startsAt, endsAt: row.endsAt, priceCents: row.priceCents,
        heldCents: row.heldCents, paidCents: row.paidCents, returnedCents: row.refundedCents,
      });
      continue;
    }
    const status = row.status === "settled" ? "completed"
      : row.status === "running" ? "running" : row.status === "paused" ? "paused"
      : row.status === "detached" ? "detached"
      : row.status === "cancelled" || row.status === "refunded" ? "cancelled" : "queued";
    const terms = board.spotRebid;
    const rebid = row.role === "renter" && terms?.bookingId === row.bookingId && (status === "paused" || status === "queued")
      ? { floorCents: terms.minBidCents, availability: ready, expectedRevision: terms.bidRevision } : undefined;
    const reattach = row.role === "renter" && status === "detached" ? (board.spotReattach?.bookingId === row.bookingId
      ? board.spotReattach.offers.filter(offer => offer.expiresAt > now).map(offer => ({
        offerId: offer.offerId, hardware: getHardwareDefinition(offer.hardwareId).name, vramGb: offer.vramGb, floorCents: offer.minBidCents,
        availability: offer.fit.ok ? ready : blocked(offer.fit.reason),
      })) : []) : undefined;
    jobs.push({
      bookingId: row.bookingId, name, status, role: row.role,
      workedMs: row.workedMs, paidCents: row.paidCents, heldCents: row.heldCents, returnedCents: row.refundedCents,
      ...(row.progress === undefined ? {} : { progress: row.progress }),
      ...(row.checkpointAt === undefined ? {} : { checkpointAt: row.checkpointAt }),
      ...(row.pauseReason === undefined ? {} : { pauseReason: row.pauseReason }),
      ...(row.bidCents === undefined ? {} : { bidCents: row.bidCents }),
      ...(rebid ? { rebid } : {}),
      ...(reattach ? { reattach } : {}),
      ...(row.role === "renter" && (status === "queued" || status === "paused" || status === "running" || status === "detached") ? { cancel: ready } : {}),
    });
  }
  const quote = { id: workload.id, name: workload.name, baseModelId: workload.baseModelId, overtrainBracket: workload.overtrainBracket };
  return {
    firm: {
      reservations,
      offers: board.offers.flatMap(row => row.firm ? [{
        id: row.offerId, hardware: getHardwareDefinition(row.hardwareId).name, vramGb: row.vramGb,
        startsAt: row.firm.startsAt, endsAt: row.firm.endsAt, priceCents: row.firm.priceCents,
        availability: row.ownOffer ? blocked("self_trade") : now > row.firm.quoteExpiresAt ? blocked("quote_refreshing") : ready,
        quotes: { kind: "ready" as const, data: [{
          ...quote,
          admission: row.firm.fit.ok
            ? { kind: "ready" as const, etaMs: row.firm.fit.etaMs, dataTokens: row.firm.fit.reservedDataTokens }
            : blocked(row.firm.fit.reason),
        }] },
      }] : []),
    },
    spot: {
      jobs,
      offers: board.offers.filter(row => !row.retiring).map(row => ({
        id: row.offerId, slot: getHardwareDefinition(row.hardwareId).name, vramGb: row.vramGb,
        floorCents: row.spot.minBidCents, sliceSeconds: board.sliceMs / 1000,
        ...(row.spot.leadingBidCents === undefined ? {} : { leadingBidCents: row.spot.leadingBidCents }),
        availability: row.ownOffer ? blocked("self_trade") : ready,
        quotes: { kind: "ready", data: [{ ...quote, admission: row.spot.fit.ok ? ready : blocked(row.spot.fit.reason) }] },
      })),
    },
  };
}
