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
  | { kind: "accept-npc-work"; orderId: string; rackId: string; slotIndex: number };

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

export interface ExchangeViewModel {
  checkpoints: ExchangeScreen<CheckpointsView>;
  compute: ExchangeScreen<ComputeView>;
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
