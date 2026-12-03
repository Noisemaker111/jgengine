/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@llmville/backend/convex/_generated/api";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";

import { ExchangeApp } from "./ExchangeApp";
import type { CheckpointManifestView, CheckpointsView, ComputeOfferView, ComputeView, ExchangeAvailability, ExchangeFailure, ExchangeIntent, ExchangePageControl, ExchangeReceiptView, ExchangeResult, ExchangeScreen } from "./exchange";

const PAGE_SIZE = 12;
const READY = { kind: "ready" } as const;
const LOADING = { kind: "loading" } as const;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function morePage({ status, loadMore }: { status: string; loadMore: (numItems: number) => void }): ExchangePageControl | undefined {
  return status === "Exhausted" ? undefined : { loading: status === "LoadingMore", load: () => loadMore(PAGE_SIZE) };
}

function exchangeFailure(reason: string): ExchangeFailure {
  switch (reason) {
    case "unauthorized": case "renter_lab_required": return { code: "not-owner" };
    case "self_trade": return { code: "own-offer" };
    case "stale_quote": case "quote_changed": return { code: "price-changed" };
    case "insufficient_funds": return { code: "insufficient-funds" };
    case "invalid_price": return { code: "denied", message: "Enter a price within the Exchange limit." };
    case "ineligible_model": return { code: "denied", message: "This checkpoint doesn't meet the terms for this trade." };
    case "already_licensed": return { code: "denied", message: "You already have this serve-only license." };
    case "npc_sold_out": case "npc_order_filled": case "npc_capacity_exhausted": return { code: "quota-reached" };
    case "lease_too_short": case "gpu_unpowered": case "lease_requires_fine_tune": case "model_does_not_fit": return { code: "no-fit" };
    case "insufficient_data": return { code: "denied", message: "You need more data tokens. The starter allowance is available once per account." };
    case "already_training": case "host_training": case "gpu_leased": case "gpu_not_spare": case "slot_already_offered":
    case "request_conflict": case "already_listed": case "already_sold_to_npc": return { code: "conflict" };
    case "lab_closing": return { code: "denied", message: "This lab is closing. Open your current lab to trade." };
    case "base_model_locked": return { code: "denied", message: "Unlock the base model before renting compute for it." };
    case "wallet_limit": return { code: "denied", message: "The wallet cannot record this amount." };
    case "offer_limit": case "host_capacity_exhausted": return { code: "denied", message: "This lab has reached its active offer or lease limit." };
    default: return { code: "unavailable" };
  }
}

function blocked(reason: string): ExchangeAvailability {
  return { kind: "blocked", reason: exchangeFailure(reason) };
}

function manifestView(model: { name: string; baseModelId: string; precision: string; footprintGb: number; benchmarkScore: number }): CheckpointManifestView {
  return {
    name: model.name,
    baseName: getBaseModelDefinition(model.baseModelId)?.name ?? "Custom",
    precision: model.precision.toUpperCase(),
    vramGb: model.footprintGb,
    benchmark: model.benchmarkScore,
  };
}

type Lease = FunctionReturnType<typeof api.computeExchange.leases>["page"][number];

function leaseReceipt(lease: Lease, role: "host" | "renter"): ExchangeReceiptView[] {
  if (lease.status !== "active" && lease.status !== "settled" && lease.status !== "refunded") return [];
  const active = lease.status === "active";
  const refunded = lease.status === "refunded";
  const cents = refunded ? lease.refundedCents : active ? lease.heldCents : lease.paidCents;
  return [{
    id: `${role}:${lease.offerId}`,
    name: getHardwareDefinition(lease.hardwareId).name,
    source: lease.source === "npc_work" ? "NPC workload" : lease.source === "npc" ? "NPC compute" : "Player GPU lease",
    state: active ? lease.deliveredAt === undefined ? "booked" : "completed" : refunded ? "refunded" : "paid",
    ...(cents === undefined || cents <= 0 ? {} : {
      amount: { kind: refunded ? "returned" : active ? "held" : role === "host" ? "earned" : "paid", cents },
    }),
    ...(lease.endsAt === undefined ? {} : { endsAt: lease.endsAt }),
  }];
}

type GpuOffer = FunctionReturnType<typeof api.computeExchange.offers>["page"][number]
  | NonNullable<FunctionReturnType<typeof api.computeExchange.npcOptions>>["supply"];

function gpuOffer(offer: GpuOffer): ComputeOfferView {
  const starter = getBaseModelDefinition(TUTORIAL_TRAIN_BASE_MODEL_ID)!;
  return {
    id: offer.offerId,
    source: offer.source,
    hardware: getHardwareDefinition(offer.hardwareId).name,
    vramGb: offer.vramGb,
    priceCents: offer.priceCents,
    durationMs: offer.durationMs,
    expiresAt: offer.expiresAt,
    availability: offer.ownOffer ? blocked("self_trade") : READY,
    quotes: {
      kind: "ready", data: [{
        id: `${offer.offerId}:${starter.id}`, baseModelId: starter.id, name: starter.name,
        admission: offer.fit.ok ? {
          kind: "ready", etaMs: offer.fit.etaMs, dataTokens: offer.fit.reservedDataTokens,
          ...(offer.fit.includedDataTokens > 0 ? { suppliedDataTokens: offer.fit.includedDataTokens } : {}),
        } : { kind: "blocked", reason: exchangeFailure(offer.fit.reason) },
      }],
    },
  };
}

export function ConnectedExchange({ gameId, onOpenModels, onOpenGpuJobs }: {
  gameId: Id<"games">;
  onOpenModels: () => void;
  onOpenGpuJobs: () => void;
}) {
  const checkpointBoard = usePaginatedQuery(api.checkpointMarket.exchange, {}, { initialNumItems: PAGE_SIZE });
  const checkpointNpc = useQuery(api.checkpointMarket.npcOptions, {});
  const checkpointMine = useQuery(api.checkpointMarket.receipts, { gameId });
  const checkpointLicenses = usePaginatedQuery(api.checkpointMarket.licenses, { gameId }, { initialNumItems: PAGE_SIZE });
  const checkpointModels = usePaginatedQuery(api.checkpointMarket.modelsForSale, { gameId }, { initialNumItems: PAGE_SIZE });
  const computeBoard = usePaginatedQuery(api.computeExchange.offers, { gameId }, { initialNumItems: PAGE_SIZE });
  const computeNpc = useQuery(api.computeExchange.npcOptions, { gameId });
  const slots = useQuery(api.computeExchange.listableSlots, { gameId });
  const host = usePaginatedQuery(api.computeExchange.leases, { role: "host" }, { initialNumItems: PAGE_SIZE });
  const renter = usePaginatedQuery(api.computeExchange.leases, { role: "renter" }, { initialNumItems: PAGE_SIZE });

  const listCheckpoint = useMutation(api.checkpointMarket.listCheckpoint);
  const delistCheckpoint = useMutation(api.checkpointMarket.delistCheckpoint);
  const buyCheckpoint = useMutation(api.checkpointMarket.buyCheckpoint);
  const deployLicense = useMutation(api.checkpointMarket.deployLicense);
  const sellCheckpoint = useMutation(api.checkpointMarket.sellCheckpointToNpc);
  const offerGpu = useMutation(api.computeExchange.offerGpu);
  const withdrawGpu = useMutation(api.computeExchange.withdrawGpuOffer);
  const rentGpu = useMutation(api.computeExchange.rentAndTrain);
  const acceptNpc = useMutation(api.computeExchange.acceptNpcGpuWork);
  const retries = useRef(new Map<string, string>());

  async function onIntent(intent: ExchangeIntent): Promise<ExchangeResult> {
    const key = JSON.stringify(intent);
    const requestId = retries.current.get(key) ?? crypto.randomUUID();
    retries.current.set(key, requestId);
    type Result = { ok: true } | { ok: false; reason: string };
    async function dispatch(): Promise<Result> {
      switch (intent.kind) {
        case "list-checkpoint": return listCheckpoint({ modelId: intent.modelId as Id<"models">, priceCents: intent.priceCents, requestId });
        case "delist-checkpoint": return delistCheckpoint({ listingId: intent.listingId as Id<"checkpointListings"> });
        case "buy-checkpoint": return buyCheckpoint({
          buyerGameId: gameId, listingId: intent.listingId === "lanternwick-starter-v1" ? intent.listingId : intent.listingId as Id<"checkpointListings">,
          quotedPriceCents: intent.quotedPriceCents, requestId,
        });
        case "deploy-license": return deployLicense({ gameId, licenseId: intent.licenseId as Id<"checkpointLicenses"> });
        case "sell-to-npc": return sellCheckpoint({ modelId: intent.modelId as Id<"models">, orderId: intent.orderId, quotedPriceCents: intent.quotedPriceCents, requestId });
        case "offer-gpu": return offerGpu({ gameId, rackId: intent.rackId, slotIndex: intent.slotIndex, priceCents: intent.priceCents, durationCode: intent.durationCode, requestId });
        case "withdraw-gpu": return withdrawGpu({ offerId: intent.offerId as Id<"gpuLeaseOffers"> });
        case "rent-and-train": return rentGpu({
          gameId, offerId: intent.offerId === "cloud-starter" ? intent.offerId : intent.offerId as Id<"gpuLeaseOffers">,
          quotedPriceCents: intent.quotedPriceCents, baseModelId: intent.baseModelId, requestId,
          ...(intent.overtrainBracket === undefined ? {} : { overtrainBracket: intent.overtrainBracket }),
        });
        case "accept-npc-work": return intent.orderId !== "warmup" ? { ok: false, reason: "offer_unavailable" }
          : acceptNpc({ gameId, rackId: intent.rackId, slotIndex: intent.slotIndex, orderId: intent.orderId, requestId });
      }
    }
    try {
      const result = await dispatch();
      retries.current.delete(key);
      return result.ok ? { ok: true } : { ok: false, reason: exchangeFailure(result.reason) };
    } catch {
      return { ok: false, reason: { code: "connection" } };
    }
  }

  let checkpoints: ExchangeScreen<CheckpointsView> = LOADING;
  if (checkpointMine?.ok === false) checkpoints = { kind: "error", reason: exchangeFailure(checkpointMine.reason) };
  else if (checkpointMine?.ok && checkpointNpc && checkpointBoard.status !== "LoadingFirstPage"
    && checkpointLicenses.status !== "LoadingFirstPage" && checkpointModels.status !== "LoadingFirstPage") {
    const { npcListing, npcOrder, npcApp } = checkpointNpc;
    const licensed = new Set<string>(checkpointLicenses.results.map(({ listingId }) => listingId));
    const names = new Map<string, string>(checkpointMine.listings.map((row) => [row.listingId, row.manifest.name]));
    const offers: CheckpointsView["offers"] = [{
      id: npcListing.listingId, source: "npc", priceCents: npcListing.priceCents, model: manifestView(npcListing.manifest),
      buy: licensed.has(npcListing.listingId) ? blocked("already_licensed") : npcListing.remaining > 0 ? READY : blocked("npc_sold_out"),
    }, ...checkpointBoard.results.map((row) => ({
      id: row.listingId, source: "player" as const, priceCents: row.priceCents, model: manifestView(row.manifest),
      buy: row.ownListing ? blocked("self_trade") : licensed.has(row.listingId) ? blocked("already_licensed") : READY,
      ...(row.ownListing ? { delist: READY } : {}),
    }))];
    checkpoints = {
      kind: "ready",
      more: morePage(checkpointBoard),
      data: {
        offers,
        npcOrder: {
          id: npcOrder.orderId, name: "Starter fine-tune order", priceCents: npcOrder.priceCents,
          requirement: `Benchmark ${npcOrder.minBenchmark}+ · ${npcOrder.precision.toUpperCase()} · ${npcOrder.maxFootprintGb} GB or less`,
          availability: npcOrder.remaining > 0 ? READY : blocked("npc_order_filled"),
        },
        npcApp: {
          name: "NPC app traffic",
          terms: `Pays ${dollars.format(npcApp.centsPerUnit / 100)} per accepted output token. ${checkpointMine.serving.remainingUnits.toLocaleString()} of ${npcApp.unitLimit.toLocaleString()} paid tokens left today.`,
        },
        models: checkpointModels.results.map((row) => ({
          id: row.modelId, name: row.name, list: row.canList ? READY : blocked("ineligible_model"),
          sellToNpc: row.canSellToNpc ? READY : blocked("ineligible_model"),
        })),
        listings: checkpointMine.listings.map((row) => ({
          id: row.listingId, name: row.manifest.name, priceCents: row.priceCents, status: row.status,
          ...(row.status === "open" && !checkpointBoard.results.some(offer => offer.listingId === row.listingId) ? { delist: READY } : {}),
        })),
        licenses: checkpointLicenses.results.flatMap((row) => !row.manifest ? [] : [{
          id: row.licenseId, model: manifestView(row.manifest), priceCents: row.priceCents,
          deployment: row.deploymentModelId === null ? { kind: "not-deployed" as const, deploy: READY } : { kind: "deployed" as const },
        }]),
        moreLicenses: morePage(checkpointLicenses),
        moreModels: morePage(checkpointModels),
        receipts: [
          ...checkpointMine.sales.map((row) => ({ id: `sale:${row.licenseId}`, name: names.get(row.listingId) ?? "Checkpoint license", source: "Player purchase", state: "paid" as const, amount: { kind: "earned" as const, cents: row.priceCents } })),
          ...checkpointMine.npcSales.map((row) => ({ id: `npc:${row.listingId}`, name: "Starter fine-tune order", source: "NPC purchase", state: "paid" as const, amount: { kind: "earned" as const, cents: row.priceCents } })),
          ...checkpointLicenses.results.flatMap((row): ExchangeReceiptView[] => [{
            id: `purchase:${row.licenseId}`, name: row.manifest?.name ?? "Checkpoint license", source: "Serve-only license", state: "purchased",
            amount: { kind: "paid", cents: row.priceCents },
          }, ...(row.servedUnits > 0 ? [{
            id: `serving:${row.licenseId}`, name: row.manifest?.name ?? "Checkpoint license", source: "NPC app traffic today", state: "paid" as const,
            acceptedUnits: { count: row.servedUnits, label: "output tokens" }, amount: { kind: "earned" as const, cents: row.earnedCents },
          }] : [])]),
        ],
      },
    };
  }

  let compute: ExchangeScreen<ComputeView> = LOADING;
  if (checkpointMine?.ok === false || computeNpc === null) compute = { kind: "error", reason: exchangeFailure(checkpointMine?.ok === false ? checkpointMine.reason : "unauthorized") };
  else if (computeNpc && slots && host.status !== "LoadingFirstPage" && renter.status !== "LoadingFirstPage" && computeBoard.status !== "LoadingFirstPage") {
    compute = {
      kind: "ready",
      more: morePage(computeBoard),
      data: {
        offers: [gpuOffer(computeNpc.supply), ...computeBoard.results.map(gpuOffer)],
        npcOrder: {
          id: computeNpc.workload.orderId, name: "GPU warmup batch", terms: "Keep a spare installed GPU reserved until the batch finishes.",
          durationMs: computeNpc.workload.durationMs, payoutCents: computeNpc.workload.priceCents,
          availability: computeNpc.workload.remaining > 0 ? READY : blocked("npc_capacity_exhausted"),
        },
        slots: slots.map((slot) => ({
          rackId: slot.rackId, slotIndex: slot.slotIndex, name: `${getHardwareDefinition(slot.hardwareId).name} · slot ${slot.slotIndex + 1}`,
          offer: slot.canOffer ? { kind: "ready", durationCode: "short", durationMs: computeNpc.workload.durationMs } : {
            kind: "blocked", reason: { code: "denied", message: {
              available: "You’ve reached the limit for open GPU offers.",
              unpowered: "This slot has no spare power.",
              open: "This slot is listed.",
              assigned: "This slot is assigned to a job.",
              leased: "This slot is reserved until its lease settles.",
              host_training: "This lab is running a local fine-tune.",
            }[slot.status] ?? "This slot cannot be listed right now." },
          },
          ...(slot.canAcceptNpcWork ? { acceptNpcWork: READY } : {}),
        })),
        listings: host.results.filter((lease) => lease.source === "player").map((lease) => ({
          id: lease.offerId, hardware: getHardwareDefinition(lease.hardwareId).name, priceCents: lease.priceCents,
          durationMs: lease.durationMs, status: lease.status, ...(lease.endsAt === undefined ? {} : { endsAt: lease.endsAt }),
          ...(lease.status === "open" ? { withdraw: READY } : {}),
        })),
        receipts: [...host.results.flatMap((lease) => leaseReceipt(lease, "host")), ...renter.results.flatMap((lease) => leaseReceipt(lease, "renter"))],
        moreHost: morePage(host),
        moreRenter: morePage(renter),
      },
    };
  }

  return <ExchangeApp adapter={{ view: { checkpoints, compute }, onIntent }} onOpenModels={onOpenModels} onOpenGpuJobs={onOpenGpuJobs} />;
}
