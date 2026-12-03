import type { FunctionReturnType } from "convex/server";
import type { api } from "@llmville/backend/convex/_generated/api";
import { getHardwareDefinition, getRackCatalogDefinition, getRackCoolingUnitDefinition } from "@llmville/game/infrastructure/catalog";
import { formatModelStat } from "../models/formatModelStat";
import type { EquipmentActivityView, EquipmentView } from "./exchange";

type EquipmentMarket = NonNullable<FunctionReturnType<typeof api.equipmentAuctions.market>>;
const rowAvailable = { kind: "ready" } as const;
const ownLot = { kind: "blocked", reason: { code: "own-offer" } } as const;
const maxedBid = { kind: "blocked", reason: { code: "denied", message: "This auction has reached the bid limit." } } as const;
const leadingBid = { kind: "blocked", reason: { code: "denied", message: "You already have the leading bid." } } as const;
const lowEarnedCash = { kind: "blocked", reason: { code: "denied", message: "Earn more from inference or qualifying NPC work before bidding." } } as const;

export function equipmentMarketView(market: EquipmentMarket): EquipmentView {
  const power = (watts: number) => watts === 0 ? "No installed load" : `${formatModelStat(watts)} W`;
  const contents = (row: EquipmentMarket["active"][number]) => {
    const { lot } = row;
    if (lot.kind === "gpu") return [{
      name: getHardwareDefinition(lot.gpuId).name,
      fit: `${formatModelStat(row.vramGb)} GB GPU memory`,
      power: power(row.powerWatts),
    }];
    const rack = getRackCatalogDefinition(lot.rackId);
    if (lot.kind === "rack") return [{ name: rack.label, fit: `${rack.slotCapacity} GPU slots`, power: "Unpopulated" }];
    const gpuCounts = new Map<string, number>();
    for (const id of lot.gpuIds) gpuCounts.set(id, (gpuCounts.get(id) ?? 0) + 1);
    const cooler = getRackCoolingUnitDefinition(lot.coolerId);
    const capacityKw = row.coolingCapacityKw ?? rack.passiveCoolingKw;
    const loadKw = row.heatLoadKw ?? 0;
    return [
      {
        name: rack.label,
        fit: `${row.slotsUsed ?? 0} of ${row.slotsTotal ?? rack.slotCapacity} slots · ${formatModelStat(loadKw)} kW heat / ${formatModelStat(capacityKw)} kW cooling${loadKw > capacityKw ? " · may throttle" : ""}`,
        power: `${power(row.powerWatts)} total`,
      },
      ...[...gpuCounts].map(([id, count]) => {
        const gpu = getHardwareDefinition(id);
        return { name: `${count}× ${gpu.name}`, fit: `${formatModelStat(gpu.vramGb)} GB each`, power: `${power(gpu.tdpWatts)} each` };
      }),
      { name: cooler.name, fit: `${formatModelStat(cooler.capacityKw)} kW ${cooler.coolantType} cooling`, power: `${formatModelStat(cooler.powerOverheadKw * 1000)} W` },
    ];
  };
  const rows = [...market.mine, ...market.leading, ...market.claimable];
  const activity = new Map<string, EquipmentActivityView>();
  for (const row of rows) {
    if (activity.has(row.auctionId)) continue;
    const claim = row.claimable ? rowAvailable : undefined;
    const cancel = row.ownAuction && row.status === "open" && row.highBidCents === null ? rowAvailable : undefined;
    const state = row.claimedAt !== null ? "claimed" : row.status === "sold" ? "settled" : row.status === "canceled" ? "canceled"
      : row.status !== "open" ? "unsold" : row.isLeading ? "held" : "listed";
    activity.set(row.auctionId, {
      lotId: row.auctionId, name: row.label, state,
      ...(claim ? { claim } : {}),
      ...(cancel ? { cancel } : {}),
      ...(row.status === "open" ? { dueAt: row.endsAt, ...(row.highBidCents === null ? { openingBidCents: row.startPriceCents } : {}) } : {}),
      ...(row.highBidCents === null ? {} : {
        amount: { kind: row.status === "open" ? "held" : row.ownAuction ? "earned" : "paid", cents: row.highBidCents },
      }),
    });
  }
  for (const row of market.activity) {
    if (row.kind !== "outbid" && activity.has(row.auctionId)) continue;
    const rowId = `${row.auctionId}:${row.kind}:${row.at}`;
    activity.set(rowId, {
      rowId, lotId: row.auctionId, name: row.label, state: row.kind === "paid" ? "settled" : row.kind, at: row.at,
      ...(row.amountCents > 0 ? {
        amount: { kind: row.kind === "outbid" ? "returned" : row.kind === "paid" ? "earned" : "paid", cents: row.amountCents },
      } : {}),
      ...(row.kind === "outbid" ? { receipt: "The previous bid was returned to your wallet." } : {}),
    });
  }
  return {
    earnedCashCents: market.earnedCashCents,
    lots: market.active.map(row => ({
      id: row.auctionId, name: row.label, kind: row.lot.kind, dueAt: row.endsAt,
      nextBidCents: row.minimumBidCents,
      maxBidCents: market.earnedCashCents,
      bid: row.ownAuction ? ownLot : row.isLeading ? leadingBid : row.minimumBidCents === null ? maxedBid
        : row.minimumBidCents > market.earnedCashCents ? lowEarnedCash : rowAvailable,
      contents: contents(row),
    })),
    inventory: {
      gpus: market.stock.gpus.map(row => ({
        id: row.gpuId, name: row.label, count: row.count, rackIds: row.rackIds, vramGb: row.vramGb, powerWatts: row.powerWatts,
      })),
      racks: market.stock.racks.map(row => ({
        id: row.rackId, name: row.label, count: row.count, slots: row.slots, coolantTypes: row.coolantTypes,
      })),
      coolers: market.stock.coolers.map(row => ({
        id: row.coolerId, name: row.label, count: row.count, rackIds: row.rackIds, capacityKw: row.capacityKw,
        powerWatts: row.powerWatts, coolantType: row.coolantType,
      })),
    },
    list: rowAvailable,
    activity: [...activity.values()],
    durations: market.durations.map(term => ({
      ...term, label: term.durationMs >= 3_600_000 ? `${term.durationMs / 3_600_000} hours` : `${term.durationMs / 60_000} minutes`,
    })),
  };
}
