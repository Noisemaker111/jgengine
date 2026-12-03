/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useRef, useState } from "@jgengine/core/ui/jsx";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@llmville/backend/convex/_generated/api";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import { getHardwareDefinition } from "@llmville/game/infrastructure/catalog";
import { getBaseModelDefinition } from "@llmville/game/models/baseModels";
import { TUTORIAL_TRAIN_BASE_MODEL_ID } from "@llmville/game/tutorial/tutorialProgress";

import { ExchangeApp } from "./ExchangeApp";
import { computeCapacityView } from "./computeCapacityView";
import { equipmentMarketView } from "./equipmentMarketView";
import { exchangeRequest } from "./exchangeRequests";
import { marketWorkloads } from "./marketWorkloads";
import type { CheckpointManifestView, CheckpointsView, ComputeOfferView, ComputeView, ExchangeFailure, ExchangeIntent, ExchangePageControl, ExchangeReceiptView, ExchangeResult, ExchangeScreen } from "./exchange";

const PAGE_SIZE = 12;
const CAPACITY_QUOTE_REFRESH_MS = 10_000;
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
    case "own-auction": return { code: "own-offer" };
    case "stale_quote": case "quote_changed": return { code: "price-changed" };
    case "quote_refreshing": return { code: "denied", message: "This window closed for booking. The next quote is loading." };
    case "stale_revision": case "bid_too_low": return { code: "price-changed" };
    case "insufficient_funds": return { code: "insufficient-funds" };
    case "insufficient_earned_cash": return { code: "denied", message: "Player trades use earned cash. Earn it by selling work or serving a model." };
    case "invalid_price": return { code: "denied", message: "Enter a price within the Exchange limit." };
    case "ineligible_model": return { code: "denied", message: "This checkpoint doesn't meet the terms for this trade." };
    case "already_licensed": return { code: "denied", message: "You already have this serve-only license." };
    case "npc_sold_out": case "npc_order_filled": case "npc_capacity_exhausted": return { code: "quota-reached" };
    case "lease_too_short": case "gpu_unpowered": case "lease_requires_fine_tune": case "model_does_not_fit": case "incompatible_capacity": return { code: "no-fit" };
    case "checkpoint_unavailable": return { code: "denied", message: "This checkpoint has already moved or been discarded." };
    case "insufficient_data": return { code: "denied", message: "Your lab needs more data tokens." };
    case "invalid_data_balance": return { code: "denied", message: "Your lab's data balance could not be verified." };
    case "buyer_data_limit": return { code: "denied", message: "The buyer’s lab cannot receive more data tokens right now." };
    case "already_training": case "host_training": case "gpu_leased": case "gpu_not_spare": case "slot_already_offered":
    case "request_conflict": case "already_listed": case "already_sold_to_npc": return { code: "conflict" };
    case "firm_committed": return { code: "denied", message: "That firm window has already been reserved." };
    case "candidate_limit": return { code: "denied", message: "This slot already has the maximum number of spot bids." };
    case "bid_below_minimum": return { code: "price-changed" };
    case "insufficient_stock": return { code: "denied", message: "Those parts aren't all in Storage anymore." };
    case "listing_finished": return { code: "denied", message: "Your previous listing already ended. Submit again to post a new one." };
    case "already_leading": return { code: "denied", message: "You already have the leading bid." };
    case "bid_limit": return { code: "denied", message: "You have too many leading equipment bids." };
    case "asset_limit": return { code: "denied", message: "Collect equipment from completed auctions before trading more." };
    case "has_bids": return { code: "denied", message: "A leading bid must settle before this lot can be withdrawn." };
    case "invalid_lot": return { code: "no-fit" };
    case "lab_closing": return { code: "denied", message: "This lab is closing. Open your current lab to trade." };
    case "base_model_locked": return { code: "denied", message: "Unlock the base model before renting compute for it." };
    case "wallet_limit": return { code: "denied", message: "The wallet cannot record this amount." };
    case "offer_limit": case "host_capacity_exhausted": return { code: "denied", message: "This lab has reached its active offer or lease limit." };
    case "too_many_open_orders": return { code: "denied", message: "Finish or cancel an existing order before posting another." };
    case "too_many_active_evals": return { code: "denied", message: "Finish some running eval work before taking another order." };
    case "market_full": return { code: "denied", message: "The public board is full. Try again when an order is filled or expires." };
    case "order_unavailable": return { code: "denied", message: "This order is no longer open." };
    case "invalid_request_id": return { code: "denied", message: "The request could not be identified. Reopen Exchange and try again." };
    default: return { code: "unavailable" };
  }
}

function blocked(reason: string) {
  return { kind: "blocked", reason: exchangeFailure(reason) } as const;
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
  const [workloadId, selectWorkload] = useState(`${TUTORIAL_TRAIN_BASE_MODEL_ID}:1`);
  const recipe = marketWorkloads.find(workload => workload.id === workloadId) ?? marketWorkloads[0]!;
  const [clockMs, setClockMs] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setClockMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const refreshBucket = Math.floor(clockMs / CAPACITY_QUOTE_REFRESH_MS);
  const boardArgs = { gameId, baseModelId: recipe.baseModelId, overtrainBracket: recipe.overtrainBracket, refreshBucket };
  const capacityResult = useQuery(api.computeCapacity.board, boardArgs);
  const lastCapacity = useRef<{ gameId: typeof gameId; recipeId: string; result: typeof capacityResult; observedAt: number } | null>(null);
  if (capacityResult !== undefined && (lastCapacity.current?.result !== capacityResult || lastCapacity.current?.recipeId !== recipe.id)) {
    lastCapacity.current = { gameId, recipeId: recipe.id, result: capacityResult, observedAt: Date.now() };
  }
  const observed = lastCapacity.current;
  const capacityBoard = capacityResult === undefined && observed?.gameId === gameId && observed.recipeId === recipe.id ? observed.result : capacityResult;
  const equipmentMarket = useQuery(api.equipmentAuctions.market, {});
  const evalBoard = useQuery(api.evalMarket.board, { gameId });
  const datasetBoard = useQuery(api.datasetMarket.board, { gameId, refreshDay: Math.floor(clockMs / 86_400_000) });

  const listCheckpoint = useMutation(api.checkpointMarket.listCheckpoint);
  const delistCheckpoint = useMutation(api.checkpointMarket.delistCheckpoint);
  const buyCheckpoint = useMutation(api.checkpointMarket.buyCheckpoint);
  const deployLicense = useMutation(api.checkpointMarket.deployLicense);
  const sellCheckpoint = useMutation(api.checkpointMarket.sellCheckpointToNpc);
  const offerGpu = useMutation(api.computeExchange.offerGpu);
  const withdrawGpu = useMutation(api.computeExchange.withdrawGpuOffer);
  const rentGpu = useMutation(api.computeExchange.rentAndTrain);
  const acceptNpc = useMutation(api.computeExchange.acceptNpcGpuWork);
  const postEquipment = useMutation(api.equipmentAuctions.postLot);
  const bidEquipment = useMutation(api.equipmentAuctions.bid);
  const cancelEquipment = useMutation(api.equipmentAuctions.cancel);
  const claimEquipment = useMutation(api.equipmentAuctions.claim);
  const offerCapacity = useMutation(api.computeCapacity.offerSlot);
  const withdrawCapacity = useMutation(api.computeCapacity.withdrawOffer);
  const reserveFirm = useMutation(api.computeCapacity.bookFirm);
  const bidSpot = useMutation(api.computeCapacity.bidSpot);
  const rebidSpot = useMutation(api.computeCapacity.rebidSpot);
  const reattachSpot = useMutation(api.computeCapacity.reattachSpot);
  const cancelSpot = useMutation(api.computeCapacity.cancelSpot);
  const postEval = useMutation(api.evalMarket.post);
  const takeEval = useMutation(api.evalMarket.take);
  const cancelEval = useMutation(api.evalMarket.cancel);
  const postData = useMutation(api.datasetMarket.post);
  const fulfillData = useMutation(api.datasetMarket.fulfill);
  const cancelData = useMutation(api.datasetMarket.cancel);
  async function onIntent(intent: ExchangeIntent): Promise<ExchangeResult> {
    const request = exchangeRequest(gameId, intent);
    const requestId = request.id;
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
        case "list-equipment": {
          const response = await postEquipment({
            gameId, requestId, lot: intent.lot, startPriceCents: intent.openingBidCents, durationCode: intent.durationCode,
          });
          return response.ok && response.alreadyClosed ? { ok: false, reason: "listing_finished" } : response;
        }
        case "bid-equipment": return bidEquipment({
          gameId, requestId, auctionId: intent.lotId as Id<"equipmentAuctions">, amountCents: intent.bidCents,
        });
        case "cancel-equipment": return cancelEquipment({ requestId, auctionId: intent.lotId as Id<"equipmentAuctions"> });
        case "claim-equipment": return claimEquipment({ gameId, requestId, auctionId: intent.lotId as Id<"equipmentAuctions"> });
        case "offer-capacity": return offerCapacity({
          gameId, requestId, rackId: intent.rackId, slotIndex: intent.slotIndex, minBidCents: intent.minBidCents, firmPriceCents: intent.firmPriceCents,
        });
        case "withdraw-capacity": return withdrawCapacity({ offerId: intent.offerId as Id<"gpuCapacityOffers"> });
        case "reserve-firm": return reserveFirm({
          gameId, requestId, offerId: intent.offerId as Id<"gpuCapacityOffers">, startsAt: intent.startsAt, endsAt: intent.endsAt,
          quotedPriceCents: intent.quotedPriceCents, baseModelId: intent.baseModelId,
          ...(intent.overtrainBracket === undefined ? {} : { overtrainBracket: intent.overtrainBracket }),
        });
        case "bid-spot": return bidSpot({
          gameId, requestId, offerId: intent.offerId as Id<"gpuCapacityOffers">, bidCents: intent.bidCents, baseModelId: intent.baseModelId,
          ...(intent.overtrainBracket === undefined ? {} : { overtrainBracket: intent.overtrainBracket }),
        });
        case "rebid-spot": return rebidSpot({
          bookingId: intent.bookingId as Id<"gpuCapacityBookings">, bidCents: intent.bidCents, expectedRevision: intent.expectedRevision,
        });
        case "reattach-spot": return reattachSpot({
          bookingId: intent.bookingId as Id<"gpuCapacityBookings">, offerId: intent.offerId as Id<"gpuCapacityOffers">, bidCents: intent.bidCents, requestId,
        });
        case "cancel-spot": return cancelSpot({ bookingId: intent.bookingId as Id<"gpuCapacityBookings"> });
        case "post-eval": return postEval({ gameId, modelId: intent.modelId, priceCents: intent.priceCents, requestId });
        case "take-eval": return takeEval({ gameId, ...(intent.orderId === undefined ? {} : { orderId: intent.orderId }), requestId });
        case "cancel-eval": return cancelEval({ gameId, orderId: intent.orderId });
        case "post-data": return postData({ gameId, dataTokens: intent.dataTokens, priceCents: intent.priceCents, requestId });
        case "fulfill-data": return fulfillData({ gameId, ...(intent.orderId === undefined ? {} : { orderId: intent.orderId }), requestId });
        case "cancel-data": return cancelData({ gameId, orderId: intent.orderId });
      }
    }
    try {
      const result = await dispatch();
      request.resolve();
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
          sellToNpc: row.canSellToNpc ? READY : blocked("ineligible_model"), earnsPeerCash: row.earnsPeerCash,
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
          ...checkpointMine.npcSales.map((row) => ({ id: `npc:${row.listingId}`, name: "Starter fine-tune order",
            source: row.earnedCash ? "NPC purchase · funds player trades" : "NPC purchase · cash for stores and NPCs",
            state: "paid" as const, amount: { kind: "earned" as const, cents: row.priceCents },
          })),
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
    const capacity = capacityBoard ? computeCapacityView(capacityBoard, recipe, blocked,
      capacityBoard.now + Math.max(0, clockMs - (observed?.observedAt ?? clockMs))) : undefined;
    const capacityError = capacityBoard === null ? { kind: "error" as const, reason: exchangeFailure("unauthorized") } : LOADING;
    const workloadIds = new Set<string>(capacityBoard?.workloads.map(({ baseModelId }) => baseModelId));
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
        slots: slots.map((slot) => {
          const capacityOffer = capacityBoard?.offers.find(offer => offer.offerId === slot.capacityOfferId);
          return {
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
            capacity: capacityOffer?.retiring ? { kind: "retiring" } : slot.capacityOfferId ? {
              kind: "listed", offerId: slot.capacityOfferId,
              withdraw: capacityOffer?.canWithdraw ? READY : {
                kind: "blocked", reason: { code: "denied", message: capacityOffer ? "This slot has an active firm commitment." : "This listing is updating." },
              },
            } : {
              kind: "new", list: slot.canOfferCapacity ? READY : blocked("gpu_not_spare"),
            },
          };
        }),
        listings: host.results.filter((lease) => lease.source === "player").map((lease) => ({
          id: lease.offerId, hardware: getHardwareDefinition(lease.hardwareId).name, priceCents: lease.priceCents,
          durationMs: lease.durationMs, status: lease.status, ...(lease.endsAt === undefined ? {} : { endsAt: lease.endsAt }),
          ...(lease.status === "open" ? { withdraw: READY } : {}),
        })),
        receipts: [...host.results.flatMap((lease) => leaseReceipt(lease, "host")), ...renter.results.flatMap((lease) => leaseReceipt(lease, "renter"))],
        moreHost: morePage(host),
        moreRenter: morePage(renter),
        firm: capacity ? { kind: "ready", data: capacity.firm } : capacityError,
        spot: capacity ? { kind: "ready", data: capacity.spot } : capacityError,
        workload: { options: marketWorkloads.filter(workload => workloadIds.has(workload.baseModelId)), selectedId: recipe.id, select: selectWorkload },
      },
    };
  }

  const equipment = equipmentMarket === undefined ? LOADING : equipmentMarket === null
    ? { kind: "error" as const, reason: exchangeFailure("unauthorized") }
    : { kind: "ready" as const, data: equipmentMarketView(equipmentMarket) };
  const evals = evalBoard === undefined ? LOADING : evalBoard === null
    ? { kind: "error" as const, reason: exchangeFailure("unauthorized") }
    : { kind: "ready" as const, data: evalBoard };
  const data = datasetBoard === undefined ? LOADING : datasetBoard === null
    ? { kind: "error" as const, reason: exchangeFailure("unauthorized") }
    : { kind: "ready" as const, data: datasetBoard };
  return <ExchangeApp adapter={{ view: { checkpoints, compute, equipment, evals, data }, onIntent }} onOpenModels={onOpenModels} onOpenGpuJobs={onOpenGpuJobs} />;
}
