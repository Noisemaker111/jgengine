/** @jsxImportSource @jgengine/core/ui/jsx */
import { useMemo } from "@jgengine/core/ui/jsx";
import { GameTablet } from "../tablet/components/GameTablet";
import { TabletNavProvider } from "../tablet/components/tabletNav";
import { createTabletPreviewBuild, createTabletPreviewTutorial, createTabletPreviewWorld, usePreviewTabletNav } from "../tablet/tabletPreviewFixtures";
import type { CheckpointManifestView, EquipmentView, ExchangeAdapter, ExchangeAvailability, ExchangeViewModel, FirmComputeView, SpotComputeView } from "./exchange";

const ready: ExchangeAvailability = { kind: "ready" };
const checkpoint: CheckpointManifestView = {
  name: "Lanternwick Mini · Garden QA",
  baseName: "Lanternwick Mini",
  precision: "fp16",
  vramGb: 2,
  benchmark: 57,
  lineage: "Fine-tuned on 500 tokens",
};
const starter: CheckpointManifestView = { ...checkpoint, name: "Lanternwick Starter", benchmark: 52, lineage: "Pinned NPC starter checkpoint" };

export const exchangeFixtureView: ExchangeViewModel = {
  checkpoints: { kind: "ready", data: {
    offers: [
      { id: "player-listing", model: checkpoint, priceCents: 2_750, source: "player", counterparty: "Garden Lab", buy: ready },
      { id: "lanternwick-starter-v1", model: starter, priceCents: 600, source: "npc", buy: ready },
    ],
    npcOrder: {
      id: "starter-fine-tune-v1", name: "Starter fine-tune order", requirement: "Deliver a revealed Lanternwick Mini fine-tune with a simulated score of 50 or better.",
      priceCents: 4_000, availability: ready,
    },
    npcApp: { name: "Commons Help Desk", terms: "Pays for accepted requests served by a compatible deployment. Demand is capped each cycle." },
    models: [
      { id: "lab-model", name: "Lanternwick Mini · Garden Assist", list: ready, sellToNpc: ready },
      { id: "private-deployment", name: "Lanternwick Starter · serving copy", list: { kind: "blocked", reason: { code: "denied", message: "A serving license can’t be listed as your own checkpoint." } } },
    ],
    listings: [
      { id: "my-listing", name: "Lanternwick Mini · Local QA", priceCents: 2_500, status: "open", delist: ready },
      { id: "closed-listing", name: "Lanternwick Mini · Earlier version", priceCents: 1_000, status: "delisted" },
    ],
    licenses: [
      { id: "license", model: starter, priceCents: 600, deployment: { kind: "not-deployed", deploy: ready } },
      { id: "deployed-license", model: checkpoint, priceCents: 2_750, deployment: { kind: "deployed" } },
    ],
    receipts: [
      { id: "serve-receipt", name: "Lanternwick Mini · Garden QA", source: "Commons Help Desk · accepted serving work", state: "paid", amount: { kind: "earned", cents: 125 }, acceptedUnits: { count: 63, label: "requests" } },
      { id: "order-receipt", name: "Starter fine-tune order", source: "NPC model order", state: "paid", amount: { kind: "earned", cents: 4_000 } },
    ],
  } },
  compute: { kind: "ready", data: {
    offers: [
      { id: "cloud-starter", source: "npc", hardware: "Sprout 60", vramGb: 8, priceCents: 500, durationMs: 120_000, availability: ready,
        quotes: { kind: "ready", data: [{ id: "starter", name: "Lanternwick Mini · 1× fine-tune", baseModelId: "lanternwick-mini", overtrainBracket: 1,
          admission: { kind: "ready", etaMs: 47_000, dataTokens: 500, suppliedDataTokens: 500 } }] } },
      { id: "player-compute", source: "player", hardware: "Sprout 60", counterparty: "Garden Lab", vramGb: 8, priceCents: 450,
        durationMs: 120_000, availability: ready,
        quotes: { kind: "ready", data: [{ id: "starter", name: "Lanternwick Mini · 1× fine-tune", baseModelId: "lanternwick-mini", overtrainBracket: 1,
          admission: { kind: "blocked", reason: { code: "no-fit" } } }] } },
    ],
    npcOrder: { id: "warmup", name: "Cloud warmup", terms: "Run an NPC verification batch on an idle slot. A listing alone does not qualify.",
      durationMs: 120_000, payoutCents: 350, availability: ready },
    slots: [
      { rackId: "rack-a", slotIndex: 0, name: "Sprout 60 · Rack A, slot 1", offer: { kind: "ready", durationCode: "short", durationMs: 120_000 }, acceptNpcWork: ready },
      { rackId: "rack-a", slotIndex: 1, name: "Sprout 60 · Rack A, slot 2", offer: { kind: "blocked", reason: { code: "denied", message: "Assigned to serving. Change its job before offering it." } } },
    ],
    listings: [
      { id: "listed-slot", hardware: "Sprout 60 · Rack B, slot 1", priceCents: 400, durationMs: 120_000, status: "open", withdraw: ready },
      { id: "active-slot", hardware: "Sprout 60 · Rack B, slot 2", priceCents: 600, durationMs: 120_000, status: "active", endsAt: 1_800_000_120_000 },
      { id: "expired-slot", hardware: "Sprout 60 · Rack B, slot 3", priceCents: 450, durationMs: 120_000, status: "expired" },
    ],
    receipts: [
      { id: "renter-receipt", name: "Lanternwick Mini · 1× fine-tune", source: "NPC cloud supply · Sprout 60", state: "booked", amount: { kind: "held", cents: 500 }, endsAt: 1_800_000_120_000 },
      { id: "host-receipt", name: "Cloud warmup", source: "NPC GPU verification batch", state: "completed", amount: { kind: "earned", cents: 350 } },
    ],
  } },
};

export const exchangeFixtureAdapter: ExchangeAdapter = { view: exchangeFixtureView, onIntent: async () => ({ ok: true }) };

const startsAt = 1_800_000_024_000;
const endsAt = startsAt + 120_000;
const equipment: EquipmentView = {
  lots: [
    { id: "garden-rig", kind: "rig", name: "Garden Lab’s training rig", counterparty: "Garden Lab", dueAt: endsAt,
      contents: [
        { name: "1× Cairn A1 rack", fit: "2 GPU slots · air cooling", power: "120 W rack draw" },
        { name: "2× Sprout 60", fit: "8 GB VRAM each · fits Cairn A1", power: "165 W per GPU" },
        { name: "1× Airflow 500", fit: "Fits Cairn A1 · air cooler", power: "Removes 0.5 kW of heat · draws 45 W" },
      ],
      nextBidCents: 5_000, maxBidCents: 12_000, bid: ready },
    { id: "own-rack", kind: "rack", name: "Your spare rack", dueAt: endsAt, nextBidCents: 3_000,
      contents: [{ name: "1× Cairn A1", fit: "2 GPU slots", power: "120 W rack draw" }],
      bid: { kind: "blocked", reason: { code: "own-offer" } } },
  ],
  inventory: {
    gpus: [
      { id: "sprout60", name: "Sprout 60", count: 3, vramGb: 8, powerWatts: 165, rackIds: ["cairn-a1"] },
      { id: "canopy90", name: "Canopy 90", count: 1, vramGb: 24, powerWatts: 275, rackIds: ["cairn-b2"] },
    ],
    racks: [{ id: "cairn-a1", name: "Cairn A1", count: 1, slots: 2, coolantTypes: ["air"] }],
    coolers: [{ id: "airflow500", name: "Airflow 500", count: 1, coolantType: "air", capacityKw: 0.5, powerWatts: 45, rackIds: ["cairn-a1"] }],
  },
  list: ready,
  activity: [
    { lotId: "sprout-bid", name: "Sprout 60", state: "held", amount: { kind: "held", cents: 3_000 } },
    { rowId: "sprout-outbid", lotId: "sprout-bid", name: "Sprout 60", state: "outbid", amount: { kind: "returned", cents: 2_800 }, at: startsAt },
    { lotId: "won-gpu", name: "Canopy 90", state: "settled", amount: { kind: "paid", cents: 10_000 }, claim: ready },
    { lotId: "claimed-rack", name: "Cairn A1", state: "claimed", receipt: "Cairn A1 added to inventory." },
    { lotId: "my-rack", name: "Cairn A1 for sale", state: "listed", cancel: ready },
  ],
  durations: [
    { code: "quick", label: "Quick", durationMs: 480_000, antiSnipeWindowMs: 30_000, antiSnipeExtensionMs: 30_000, maxExtensionMs: 90_000 },
    { code: "day", label: "24 hours", durationMs: 86_400_000, antiSnipeWindowMs: 60_000, antiSnipeExtensionMs: 60_000, maxExtensionMs: 180_000 },
  ],
};
const selectedQuote = { id: "lanternwick-mini:2", baseModelId: "lanternwick-mini", name: "Lanternwick Mini · 2× fine-tune", overtrainBracket: 2 };
const firm: FirmComputeView = {
  offers: [{ id: "slot-a", hardware: "Sprout 60 · Rack A, slot 1", vramGb: 8, startsAt, endsAt, priceCents: 900, availability: ready,
    quotes: { kind: "ready", data: [{ ...selectedQuote, admission: { kind: "ready", etaMs: 77_000, dataTokens: 1_200 } }] } },
  { id: "slot-b", hardware: "Sprout 60 · Rack B, slot 1", vramGb: 8, startsAt, endsAt, priceCents: 700, availability: ready,
    quotes: { kind: "ready", data: [{ ...selectedQuote, admission: { kind: "blocked", reason: { code: "no-fit" } } }] } }],
  reservations: [{ id: "reserved-firm", name: selectedQuote.name, startsAt, endsAt, role: "renter", priceCents: 900,
    status: "reserved", heldCents: 900, paidCents: 0, returnedCents: 0 },
  { id: "completed-firm", name: "Earlier reservation", startsAt, endsAt, role: "renter", priceCents: 900,
    status: "completed", heldCents: 0, paidCents: 575, returnedCents: 325 }],
};
const spot: SpotComputeView = {
  offers: [{ id: "slot-a", slot: "Sprout 60 · Rack A, slot 1", vramGb: 8, sliceSeconds: 12, floorCents: 110, leadingBidCents: 130,
    maxBidCents: 500, availability: ready, quotes: { kind: "ready", data: [{ ...selectedQuote, admission: ready }] } }],
  jobs: [
    { bookingId: "paused-spot", name: selectedQuote.name, status: "paused", role: "renter", pauseReason: "firm", workedMs: 24_000,
      progress: 0.25, checkpointAt: startsAt, heldCents: 0, paidCents: 250, returnedCents: 20, bidCents: 125,
      rebid: { floorCents: 110, expectedRevision: 3, availability: ready }, cancel: ready },
    { bookingId: "complete-spot", name: "Earlier run", status: "completed", role: "renter", workedMs: 72_000, progress: 1,
      heldCents: 0, paidCents: 750 },
  ],
};
const phase2Compute = exchangeFixtureView.compute;
if (phase2Compute.kind !== "ready") throw new Error("Phase 2 compute fixture must be ready");
export const phase3ExchangeFixtureView: ExchangeViewModel = {
  ...exchangeFixtureView,
  equipment: { kind: "ready", data: equipment },
  compute: { kind: "ready", data: {
    ...phase2Compute.data,
    firm: { kind: "ready", data: firm },
    spot: { kind: "ready", data: spot },
    workload: { selectedId: selectedQuote.id, select: () => undefined,
      options: [{ id: selectedQuote.id, name: selectedQuote.name }, { id: "lanternwick-mini:1", name: "Lanternwick Mini · 1× fine-tune" }] },
    slots: phase2Compute.data.slots.map((slot) => ({
      ...slot, capacity: slot.slotIndex === 0 ? { kind: "new", list: ready } : { kind: "listed", offerId: "my-capacity", withdraw: ready },
    })),
  } },
};
export const phase3ExchangeFixtureAdapter: ExchangeAdapter = { ...exchangeFixtureAdapter, view: phase3ExchangeFixtureView };

export function ExchangeTabletFixture({ adapter = exchangeFixtureAdapter, initialHome = false, isTouch = false }: {
  adapter?: ExchangeAdapter; initialHome?: boolean; isTouch?: boolean;
}) {
  const { nav } = usePreviewTabletNav({ initialApp: initialHome ? null : "exchange" });
  const world = useMemo(createTabletPreviewWorld, []);
  const build = useMemo(createTabletPreviewBuild, []);
  const tutorial = useMemo(createTabletPreviewTutorial, []);
  return <TabletNavProvider value={nav}>
    <GameTablet world={world} build={build} tutorial={tutorial} isTouch={isTouch} embedded exchange={adapter} />
  </TabletNavProvider>;
}
