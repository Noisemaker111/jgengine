import type { Infer } from "convex/values";
import {
  coolerFitsRack,
  getHardwareDefinition,
  getRackCatalogDefinition,
  getRackCoolingUnitDefinition,
  HARDWARE_CATALOG,
  isRackCatalogId,
  isRackCoolingUnitId,
  parseHardwareModelId,
  RACK_CATALOG,
  RACK_COOLING_CATALOG,
  type HardwareModuleDefinition,
} from "@llmville/game/infrastructure/catalog";
import { computeRackHardwareStats, computeRackThermalStateV3 } from "@llmville/game/infrastructure/infrastructure";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { equipmentLotValidator } from "./equipmentAuctionSchema";
import { STOCK_ID, writeStock, type StockId } from "./inventory";
import { readPlayerState, slotsToCounts } from "./playerProfile";

export type EquipmentLot = Infer<typeof equipmentLotValidator>;
const MAX_RACK_SLOTS = Math.max(...RACK_CATALOG.map(rack => rack.slotCapacity));

function isLooseGpu(gpu: HardwareModuleDefinition) {
  return gpu.category !== "appliance" && gpu.category !== "rack_scale";
}

function gpuFor(id: string) {
  if (parseHardwareModelId(id) !== id) return null;
  const gpu = getHardwareDefinition(id);
  return isLooseGpu(gpu) ? gpu : null;
}

export function canonicalLot(lot: EquipmentLot): EquipmentLot | null {
  if (lot.kind === "gpu") return gpuFor(lot.gpuId) ? lot : null;
  if (!isRackCatalogId(lot.rackId)) return null;
  if (lot.kind === "rack") return lot;
  const rack = getRackCatalogDefinition(lot.rackId);
  if (lot.gpuIds.length === 0 || lot.gpuIds.length > rack.slotCapacity || !lot.gpuIds.every(gpuFor)) return null;
  if (!isRackCoolingUnitId(lot.coolerId) ||
    !coolerFitsRack(getRackCoolingUnitDefinition(lot.coolerId).coolantType, rack.allowedCoolantTypes)) return null;
  return { ...lot, gpuIds: lot.gpuIds.slice().sort() };
}

export function boundedLot(lot: EquipmentLot) {
  if (lot.kind === "gpu") return lot.gpuId.length <= 64;
  if (lot.kind === "rack") return lot.rackId.length <= 64;
  return lot.rackId.length <= 64 && lot.coolerId.length <= 64 &&
    lot.gpuIds.length <= MAX_RACK_SLOTS && lot.gpuIds.every(id => id.length <= 64);
}

export function lotDisplay(lot: EquipmentLot): Doc<"equipmentAuctions">["display"] {
  if (lot.kind === "gpu") {
    const gpu = getHardwareDefinition(lot.gpuId);
    return { label: gpu.name, slotsUsed: 1, slotsTotal: null, vramGb: gpu.vramGb,
      powerWatts: gpu.tdpWatts, coolingCapacityKw: null, heatLoadKw: null };
  }
  const rack = getRackCatalogDefinition(lot.rackId);
  if (lot.kind === "rack") {
    return { label: rack.label, slotsUsed: 0, slotsTotal: rack.slotCapacity, vramGb: 0,
      powerWatts: 0, coolingCapacityKw: rack.passiveCoolingKw, heatLoadKw: 0 };
  }
  const inputs = { id: lot.rackId, rackType: lot.rackId, installedHardwareModuleIds: lot.gpuIds, installedCoolerId: lot.coolerId };
  const stats = computeRackHardwareStats([inputs]);
  const thermal = computeRackThermalStateV3(inputs);
  const cooler = getRackCoolingUnitDefinition(lot.coolerId);
  return {
    label: `${rack.label} rig`,
    slotsUsed: lot.gpuIds.length, slotsTotal: rack.slotCapacity,
    vramGb: stats.totalVramGb, powerWatts: stats.totalPowerDrawWatts + Math.round(cooler.powerOverheadKw * 1000),
    coolingCapacityKw: thermal.rackCapacityKw, heatLoadKw: thermal.rackHeatKw,
  };
}

async function ownerStock(ctx: QueryCtx, owner: string) {
  const { inventories } = await readPlayerState(ctx, owner);
  return {
    hardware: slotsToCounts(inventories[STOCK_ID.hardware]),
    build: slotsToCounts(inventories[STOCK_ID.build]),
    cooling: slotsToCounts(inventories[STOCK_ID.cooling]),
  };
}

function ownedCount(counts: Record<string, number>, id: string) {
  const count = counts[id] ?? 0;
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export async function equipmentStock(ctx: QueryCtx, owner: string | null) {
  if (!owner) return { gpus: [], racks: [], coolers: [] };
  const stock = await ownerStock(ctx, owner);
  const rackIds = RACK_CATALOG.map(rack => rack.id);
  return {
    gpus: HARDWARE_CATALOG.flatMap((gpu) => {
      const count = ownedCount(stock.hardware, gpu.id);
      return count && isLooseGpu(gpu) ? [{
        gpuId: gpu.id, label: gpu.name, count, vramGb: gpu.vramGb, powerWatts: gpu.tdpWatts, rackIds,
      }] : [];
    }),
    racks: RACK_CATALOG.flatMap((rack) => {
      const count = ownedCount(stock.build, rack.id);
      return count ? [{ rackId: rack.id, label: rack.label, count, slots: rack.slotCapacity,
        coolantTypes: [...rack.allowedCoolantTypes] }] : [];
    }),
    coolers: RACK_COOLING_CATALOG.flatMap((cooler) => {
      const count = ownedCount(stock.cooling, cooler.id);
      return count ? [{ coolerId: cooler.id, label: cooler.name, count, coolantType: cooler.coolantType,
        capacityKw: cooler.capacityKw, powerWatts: Math.round(cooler.powerOverheadKw * 1000),
        rackIds: RACK_CATALOG.filter(rack => coolerFitsRack(cooler.coolantType, rack.allowedCoolantTypes)).map(rack => rack.id),
      }] : [];
    }),
  };
}

export async function moveEquipmentLot(ctx: MutationCtx, owner: string, lot: EquipmentLot, direction: -1 | 1) {
  const stock = await ownerStock(ctx, owner);
  const moves: [StockId, string[]][] = lot.kind === "gpu" ? [[STOCK_ID.hardware, [lot.gpuId]]] :
    lot.kind === "rack" ? [[STOCK_ID.build, [lot.rackId]]] :
    [[STOCK_ID.build, [lot.rackId]], [STOCK_ID.hardware, lot.gpuIds], [STOCK_ID.cooling, [lot.coolerId]]];
  for (const [storage, ids] of moves) {
    for (const id of ids) {
      const before = stock[storage][id] ?? 0;
      if (!Number.isSafeInteger(before) || before < 0) return false;
      const count = before + direction;
      if (!Number.isSafeInteger(count) || count < 0) return false;
      stock[storage][id] = count;
    }
  }
  for (const [storage] of moves) await writeStock(ctx, owner, storage, stock[storage]);
  return true;
}
