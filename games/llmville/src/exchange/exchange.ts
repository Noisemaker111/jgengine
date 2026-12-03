import type { Id } from "@llmville/backend/convex/_generated/dataModel";

export type ExchangeFailure =
  | { code: "not-owner" | "unavailable" | "own-offer" | "price-changed" | "insufficient-funds" | "no-fit" | "quota-reached" | "conflict" | "connection" }
  | { code: "denied"; message: string };

export type ExchangeAvailability = { kind: "ready" } | { kind: "blocked"; reason: ExchangeFailure };
export type ExchangeResult = { ok: true } | { ok: false; reason: ExchangeFailure };
export type ExchangePageControl = { loading: boolean; load: () => void };

export type ExchangeIntent =
  | { kind: "list-checkpoint"; modelId: string; priceCents: number }
  | { kind: "delist-checkpoint"; listingId: string }
  | { kind: "buy-checkpoint"; listingId: string; quotedPriceCents: number }
  | { kind: "deploy-license"; licenseId: string }
  | { kind: "sell-to-npc"; orderId: string; modelId: string; quotedPriceCents: number }
  | { kind: "offer-gpu"; rackId: string; slotIndex: number; durationCode: "short"; priceCents: number }
  | { kind: "withdraw-gpu"; offerId: string }
  | { kind: "rent-and-train"; offerId: string; quotedPriceCents: number; baseModelId: string; overtrainBracket?: number }
  | { kind: "accept-npc-work"; orderId: string; rackId: string; slotIndex: number }
  | { kind: "list-equipment"; lot: EquipmentLotInput; openingBidCents: number; durationCode: EquipmentDurationCode }
  | { kind: "bid-equipment"; lotId: string; bidCents: number }
  | { kind: "cancel-equipment"; lotId: string }
  | { kind: "claim-equipment"; lotId: string }
  | { kind: "offer-capacity"; rackId: string; slotIndex: number; minBidCents: number; firmPriceCents: number }
  | { kind: "withdraw-capacity"; offerId: string }
  | { kind: "reserve-firm"; offerId: string; startsAt: number; endsAt: number; quotedPriceCents: number; baseModelId: string; overtrainBracket?: number }
  | { kind: "bid-spot"; offerId: string; bidCents: number; baseModelId: string; overtrainBracket?: number }
  | { kind: "rebid-spot"; bookingId: string; bidCents: number; expectedRevision: number }
  | { kind: "reattach-spot"; bookingId: string; offerId: string; bidCents: number }
  | { kind: "cancel-spot"; bookingId: string }
  | { kind: "post-eval"; modelId: Id<"models">; priceCents: number }
  | { kind: "take-eval"; orderId?: Id<"evalOrders"> }
  | { kind: "cancel-eval"; orderId: Id<"evalOrders"> }
  | { kind: "post-data"; dataTokens: DatasetOrderView["dataTokens"]; priceCents: number }
  | { kind: "fulfill-data"; orderId?: DatasetOrderView["id"] }
  | { kind: "cancel-data"; orderId: DatasetOrderView["id"] };

export type ExchangeScreen<T> =
  | { kind: "loading" }
  | { kind: "error"; reason: ExchangeFailure }
  | { kind: "ready"; data: T; more?: ExchangePageControl | undefined };

export interface CheckpointManifestView {
  name: string;
  baseName: string;
  precision: string;
  vramGb: number;
  benchmark?: number;
  lineage?: string;
}

export interface CheckpointOfferView {
  id: string;
  model: CheckpointManifestView;
  source: "player" | "npc";
  counterparty?: string;
  priceCents: number;
  buy: ExchangeAvailability;
  delist?: ExchangeAvailability;
}

export interface NpcCheckpointOrderView {
  id: string;
  name: string;
  requirement: string;
  priceCents: number;
  availability: ExchangeAvailability;
}

export interface CheckpointsView {
  offers: readonly CheckpointOfferView[];
  npcOrder?: NpcCheckpointOrderView;
  npcApp?: { name: string; terms: string };
  models: readonly {
    id: string;
    name: string;
    list: ExchangeAvailability;
    sellToNpc?: ExchangeAvailability;
    earnsPeerCash?: boolean;
  }[];
  listings: readonly {
    id: string;
    name: string;
    priceCents: number;
    status: "open" | "delisted";
    delist?: ExchangeAvailability;
  }[];
  licenses: readonly {
    id: string;
    model: CheckpointManifestView;
    priceCents: number;
    deployment: { kind: "deployed" } | { kind: "not-deployed"; deploy: ExchangeAvailability };
  }[];
  moreLicenses?: ExchangePageControl | undefined;
  moreModels?: ExchangePageControl | undefined;
  receipts: readonly ExchangeReceiptView[];
}

export interface TrainingQuoteView {
  id: string;
  baseModelId: string;
  name: string;
  overtrainBracket?: number;
  admission: { kind: "ready"; etaMs: number; dataTokens?: number; suppliedDataTokens?: number }
    | { kind: "blocked"; reason: ExchangeFailure };
}

export interface ComputeOfferView {
  id: string;
  source: "player" | "npc";
  counterparty?: string;
  hardware: string;
  vramGb: number;
  priceCents: number;
  durationMs: number;
  expiresAt?: number;
  availability: ExchangeAvailability;
  quotes: ExchangeScreen<readonly TrainingQuoteView[]>;
}

export interface NpcComputeOrderView {
  id: string;
  name: string;
  terms: string;
  durationMs: number;
  payoutCents: number;
  availability: ExchangeAvailability;
}

export interface ComputeView {
  offers: readonly ComputeOfferView[];
  npcOrder?: NpcComputeOrderView;
  slots: readonly {
    rackId: string;
    slotIndex: number;
    name: string;
    offer: { kind: "ready"; durationCode: "short"; durationMs: number } | { kind: "blocked"; reason: ExchangeFailure };
    acceptNpcWork?: ExchangeAvailability;
    capacity?: { kind: "new"; list: ExchangeAvailability } | { kind: "retiring" } | { kind: "listed"; offerId: string; withdraw: ExchangeAvailability };
  }[];
  listings: readonly {
    id: string;
    hardware: string;
    priceCents: number;
    durationMs: number;
    status: "open" | "active" | "settled" | "refunded" | "withdrawn" | "expired";
    withdraw?: ExchangeAvailability;
    endsAt?: number;
  }[];
  receipts: readonly ExchangeReceiptView[];
  moreHost?: ExchangePageControl | undefined;
  moreRenter?: ExchangePageControl | undefined;
  firm?: ExchangeScreen<FirmComputeView>;
  spot?: ExchangeScreen<SpotComputeView>;
  workload?: { options: readonly { id: string; name: string }[]; selectedId: string; select: (id: string) => void };
}

export type EquipmentKind = "gpu" | "rack" | "rig";
export type EquipmentDurationCode = "quick" | "day";
export type EquipmentLotInput =
  | { kind: "gpu"; gpuId: string }
  | { kind: "rack"; rackId: string }
  | { kind: "rig"; rackId: string; gpuIds: string[]; coolerId: string };

export interface EquipmentStockView {
  id: string;
  name: string;
  count: number;
}

export interface EquipmentLotView {
  id: string;
  name: string;
  kind: EquipmentKind;
  contents: readonly { name: string; fit: string; power: string }[];
  counterparty?: string;
  dueAt: number;
  nextBidCents: number | null;
  bid: ExchangeAvailability;
  maxBidCents?: number;
}

export interface EquipmentActivityView {
  rowId?: string;
  lotId: string;
  name: string;
  state: "listed" | "held" | "outbid" | "settled" | "claimed" | "unsold" | "returned" | "canceled";
  amount?: { kind: "held" | "returned" | "paid" | "earned"; cents: number };
  claim?: ExchangeAvailability;
  cancel?: ExchangeAvailability;
  receipt?: string;
  at?: number;
  dueAt?: number;
  openingBidCents?: number;
}

export interface EquipmentView {
  earnedCashCents?: number;
  lots: readonly EquipmentLotView[];
  inventory: {
    gpus: readonly (EquipmentStockView & { vramGb: number; powerWatts: number; rackIds: readonly string[] })[];
    racks: readonly (EquipmentStockView & { slots: number; coolantTypes: readonly string[] })[];
    coolers: readonly (EquipmentStockView & { coolantType: string; capacityKw: number; powerWatts: number; rackIds: readonly string[] })[];
  };
  list: ExchangeAvailability;
  activity: readonly EquipmentActivityView[];
  durations: readonly {
    code: EquipmentDurationCode; label: string; durationMs: number;
    antiSnipeWindowMs: number; antiSnipeExtensionMs: number; maxExtensionMs: number;
  }[];
}

export interface FirmOfferView {
  id: string;
  hardware: string;
  vramGb: number;
  startsAt: number;
  endsAt: number;
  priceCents: number;
  availability: ExchangeAvailability;
  quotes: ExchangeScreen<readonly TrainingQuoteView[]>;
}

export interface FirmComputeView {
  offers: readonly FirmOfferView[];
  reservations: readonly {
    id: string;
    name: string;
    startsAt: number;
    endsAt: number;
    priceCents: number;
    heldCents: number;
    paidCents: number;
    returnedCents: number;
    role: "host" | "renter";
    status: "reserved" | "active" | "completed" | "refunded" | "cancelled";
  }[];
}

export interface SpotOfferView {
  id: string;
  slot: string;
  vramGb: number;
  floorCents: number;
  leadingBidCents?: number;
  maxBidCents?: number;
  sliceSeconds: number;
  availability: ExchangeAvailability;
  quotes: ExchangeScreen<readonly (Omit<TrainingQuoteView, "admission"> & { admission: ExchangeAvailability })[]>;
}

export interface SpotComputeView {
  offers: readonly SpotOfferView[];
  jobs: readonly {
    bookingId: string;
    name: string;
    status: "queued" | "running" | "paused" | "detached" | "completed" | "cancelled";
    role: "host" | "renter";
    pauseReason?: "outbid" | "firm" | "insufficient_funds";
    workedMs: number;
    progress?: number;
    checkpointAt?: number;
    heldCents: number;
    paidCents: number;
    bidCents?: number;
    returnedCents?: number;
    rebid?: {
      floorCents: number; expectedRevision: number; availability: ExchangeAvailability; maxBidCents?: number;
    };
    reattach?: readonly {
      offerId: string; hardware: string; vramGb: number; floorCents: number; availability: ExchangeAvailability; maxBidCents?: number;
    }[];
    cancel?: ExchangeAvailability;
  }[];
}

export interface ExchangeReceiptView {
  id: string;
  name: string;
  source: string;
  state: "purchased" | "paid" | "booked" | "refunded" | "completed";
  amount?: { kind: "paid" | "earned" | "held" | "returned"; cents: number };
  acceptedUnits?: { count: number; label: string };
  endsAt?: number;
}

export interface EvalOrderView {
  id: Id<"evalOrders">;
  modelName: string;
  priceCents: number;
  status: "open" | "running" | "completed" | "cancelled";
  side: "buyer" | "evaluator" | "market";
  npc: boolean;
  expiresAt?: number | undefined;
  dueAt?: number | undefined;
  report?: { accuracyPct: number; correct: number; total: number } | undefined;
}

export interface EvalBoardView {
  earnedCashCents: number;
  npcAvailable: boolean;
  npcPriceCents: number;
  models: readonly { id: Id<"models">; name: string }[];
  offers: readonly EvalOrderView[];
  activity: readonly EvalOrderView[];
}

export interface DatasetOrderView {
  id: Id<"datasetOrders">;
  dataTokens: 200 | 500;
  priceCents: number;
  status: "open" | "completed" | "cancelled";
  side: "buyer" | "seller" | "market";
  npc: boolean;
  expiresAt?: number | undefined;
  canCancel?: true;
}

export interface DatasetBoardView {
  earnedCashCents: number;
  dataTokens: number;
  npcAvailable: boolean;
  npcPriceCents: number;
  npcDataTokens: number;
  offers: readonly DatasetOrderView[];
  activity: readonly DatasetOrderView[];
}

export interface ExchangeViewModel {
  checkpoints: ExchangeScreen<CheckpointsView>;
  compute: ExchangeScreen<ComputeView>;
  equipment?: ExchangeScreen<EquipmentView>;
  evals?: ExchangeScreen<EvalBoardView>;
  data?: ExchangeScreen<DatasetBoardView>;
}

export interface ExchangeAdapter {
  view: ExchangeViewModel;
  onIntent: (intent: ExchangeIntent) => Promise<ExchangeResult>;
}

export function exchangeFailureText(reason: ExchangeFailure): string {
  switch (reason.code) {
    case "not-owner": return "Only the lab owner can make this trade.";
    case "unavailable": return "This offer is no longer available.";
    case "own-offer": return "You can't take your own offer.";
    case "price-changed": return "The quote changed. Review the current price before trying again.";
    case "insufficient-funds": return "Your lab can't cover this price.";
    case "no-fit": return "This workload doesn't fit the available GPU or time block.";
    case "quota-reached": return "The NPC limit has been reached.";
    case "conflict": return "Another job or listing is already using this item.";
    case "connection": return "Couldn't confirm the request. Check the exchange before trying again.";
    case "denied": return reason.message;
  }
}

export function parseExchangePrice(input: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (match === null) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
