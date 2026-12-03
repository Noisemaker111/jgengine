import { afterEach, expect, setSystemTime, test } from "bun:test";
import { anyApi, type ApiFromModules } from "convex/server";
import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type * as market from "../convex/checkpointMarket";
import { currencyBalanceForOwner, earnedPeerCashForOwner } from "../convex/currency";
import { patchPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const { clearCheckpointServingWindow, checkpointServingEpoch } = await import("../convex/checkpointMarket");
const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const checkout = anyApi.checkpointMarket as ApiFromModules<{ checkpointMarket: typeof market }>["checkpointMarket"];
const START = Date.UTC(2026, 10, 19, 12);
const cents = (dollars: number) => Math.round(dollars * 100);

afterEach(() => setSystemTime());

function fixture() {
  let now = START;
  setSystemTime(new Date(now));
  const t = convexTest(schema, modules);
  const at = (value: number) => {
    now = value;
    setSystemTime(new Date(now));
  };
  const lab = async (subject: string) => {
    const as = t.withIdentity({ subject, name: subject });
    const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: subject });
    if (!gameId) throw new Error("Expected a live starting lab");
    const { serverId } = (await as.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: subject })) as { serverId: string };
    await as.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
    return { as, gameId, subject, player: { serverId, userId: subject, homeGameId: gameId } };
  };
  const balance = (subject: string) => t.run(async ctx => cents(await currencyBalanceForOwner(ctx, subject, "money")));
  const serveTick = async (player: { serverId: string; userId: string; homeGameId: Id<"games"> }, ms: number, sync = true) => {
    at(now + ms);
    if (sync) await t.withIdentity({ subject: player.userId }).mutation(api.presence.sync, { serverId: player.serverId });
    return t.mutation(internal.serving.tickServingIncomeBatch, { players: [player], nowMs: now });
  };
  const seedEarned = (subject: string, earnedPeerCashCents: number) =>
    t.run(ctx => patchPlayerState(ctx, subject, state => ({ ...state, earnedPeerCashCents })));
  const earned = (subject: string) => t.query(ctx => earnedPeerCashForOwner(ctx, subject));
  return { t, lab, at, balance, earned, seedEarned, serveTick, now: () => now };
}

type Lab = Awaited<ReturnType<ReturnType<typeof fixture>["lab"]>>;

async function buyStarterCard(lab: Lab, x: number) {
  const { as, gameId } = lab;
  expect(await as.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.build.place, { gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const scene = await as.query(api.world.scene, { gameId });
  const rackId = scene.racks[0]!.id;
  expect(await as.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await as.mutation(api.rack.moveHardware, {
    gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  return rackId;
}

async function trainStarter(f: ReturnType<typeof fixture>, trainer: Lab, rackId: string) {
  const { as, gameId, player } = trainer;
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "scraping" })).toEqual({ ok: true });
  expect(await as.mutation(api.inference.setScrapeTier, { gameId, tier: "books" })).toEqual({ ok: true });
  f.at(f.now() + 100_000);
  await f.t.mutation(internal.serving.tickScrapingBatch, { players: [player], nowMs: f.now() });
  expect(await as.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "training" })).toEqual({ ok: true });
  expect(await as.mutation(api.models.train, { gameId, baseModelId: "llamma_3" })).toEqual({ started: true });
  f.at(f.now() + 30_000);
  await f.t.mutation(internal.models.tickTrainingQueuesBatch, { players: [player], nowMs: f.now() });
  const scene = await as.query(api.world.scene, { gameId });
  expect(scene.activeTrainingSessions).toEqual([]);
  expect(scene.models).toMatchObject([{
    baseModelId: "llamma_3", launchState: "owned", isRevealed: false, trainingDataTokens: 500,
  }]);
  return scene.models[0]!._id;
}

async function persistedOutput(f: ReturnType<typeof fixture>, gameId: Id<"games">, overrides: Partial<Doc<"models">> = {}) {
  return f.t.run(ctx => ctx.db.insert("models", {
    gameId, name: "Saved fine-tune", baseModelId: "llamma_3", qualityTier: "uncommon",
    paramsB: 2, precision: "fp16", benchmarkScore: 65,
    moneyPerToken: 0.05, tokensPerSecond: 6, tokensPerToken: 0.015,
    launchState: "owned", isRevealed: true, trainingType: "post_train", trainingDataTokens: 500,
    tflopsUsed: 11, createdAt: f.now(), updatedAt: f.now(), ...overrides,
  }));
}

test("a completed fine-tune trades once per buyer, pins its stats, and pays compatible local inference", async () => {
  const f = fixture();
  const trainer = await f.lab("checkpoint-trainer");
  const server = await f.lab("checkpoint-operator");
  const other = await f.lab("checkpoint-other-buyer");
  const rackId = await buyStarterCard(trainer, 63.8);
  const modelId = await trainStarter(f, trainer, rackId);
  const publish = { modelId, priceCents: 2537, requestId: "publish-finetune" };
  const paginationOpts = { cursor: null, numItems: 10 };

  expect(await trainer.as.mutation(checkout.listCheckpoint, publish)).toEqual({ ok: false, reason: "ineligible_model" });
  expect(await trainer.as.query(checkout.modelsForSale, { gameId: trainer.gameId, paginationOpts })).toMatchObject({ page: [] });
  expect(await server.as.mutation(checkout.listCheckpoint, publish)).toEqual({ ok: false, reason: "unauthorized" });
  expect(await f.t.mutation(checkout.listCheckpoint, publish)).toEqual({ ok: false, reason: "unauthorized" });
  expect(await trainer.as.mutation(api.models.reveal, { modelId })).toEqual({ revealed: true });
  expect(await trainer.as.query(checkout.modelsForSale, { gameId: trainer.gameId, paginationOpts })).toMatchObject({
    page: [{ modelId, canList: true, canSellToNpc: true }],
  });
  expect(await trainer.as.mutation(checkout.listCheckpoint, { ...publish, priceCents: 25.37 })).toEqual({ ok: false, reason: "invalid_price" });
  expect(await trainer.as.mutation(checkout.listCheckpoint, { ...publish, requestId: " " })).toEqual({ ok: false, reason: "invalid_request_id" });
  const original = (await f.t.run(ctx => ctx.db.get(modelId)))!;
  const trainerBefore = await f.balance(trainer.subject);
  const serverBefore = await f.balance(server.subject);
  const otherBefore = await f.balance(other.subject);
  const listing = await trainer.as.mutation(checkout.listCheckpoint, publish);
  if (!listing.ok) throw new Error(listing.reason);
  expect(await f.balance(trainer.subject)).toBe(trainerBefore);
  expect(await trainer.as.mutation(checkout.listCheckpoint, publish)).toEqual(listing);
  expect(await trainer.as.mutation(checkout.listCheckpoint, { ...publish, priceCents: 2538 })).toEqual({ ok: false, reason: "request_conflict" });

  const { listingId } = listing;
  const manifest = {
    name: original.name, baseModelId: original.baseModelId, precision: "fp16", paramsB: original.paramsB,
    benchmarkScore: original.benchmarkScore, footprintGb: 4.8, tokensPerSecond: original.tokensPerSecond,
    moneyPerToken: original.moneyPerToken, trainedAt: original.createdAt, trainingDataTokens: 500,
  };
  expect(await trainer.as.mutation(api.models.rename, { modelId, newName: "Changed Source Name" })).toMatchObject({ renamed: true });
  await f.t.run(ctx => ctx.db.patch(modelId, { precision: "fp8", tokensPerSecond: 99 }));
  expect(await server.as.query(checkout.exchange, { paginationOpts: { cursor: null, numItems: 12 } })).toMatchObject({
    page: [{ listingId, manifest, ownListing: false, priceCents: 2537 }],
  });
  const buy = { buyerGameId: server.gameId, listingId, quotedPriceCents: 2537, requestId: publish.requestId };
  expect(await trainer.as.mutation(checkout.buyCheckpoint, { ...buy, requestId: "self-purchase", buyerGameId: trainer.gameId }))
    .toEqual({ ok: false, reason: "self_trade" });
  expect(await server.as.mutation(checkout.buyCheckpoint, { ...buy, buyerGameId: other.gameId })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await server.as.mutation(checkout.buyCheckpoint, { ...buy, quotedPriceCents: 2536 })).toEqual({ ok: false, reason: "stale_quote" });
  await f.seedEarned(server.subject, 2537);
  await f.seedEarned(other.subject, 2537);

  const [purchase, replay, independentRequests, competing] = await Promise.all([
    server.as.mutation(checkout.buyCheckpoint, buy),
    server.as.mutation(checkout.buyCheckpoint, buy),
    Promise.all([
      other.as.mutation(checkout.buyCheckpoint, { ...buy, buyerGameId: other.gameId }),
      other.as.mutation(checkout.buyCheckpoint, { ...buy, buyerGameId: other.gameId, requestId: "parallel-other-buy" }),
    ]),
    server.as.mutation(api.store.buy, { gameId: server.gameId, itemId: "starter_rack" }),
  ]);
  const independent = independentRequests.find(receipt => receipt.ok);
  if (!purchase.ok || !independent) throw new Error("Distinct buyers should both receive a grant");
  expect(replay).toEqual(purchase);
  expect(independentRequests.filter(receipt => !receipt.ok)).toEqual([{ ok: false, reason: "already_licensed" }]);
  expect(independent.licenseId).not.toBe(purchase.licenseId);
  expect(competing).toMatchObject({ ok: true });
  expect(await f.balance(trainer.subject)).toBe(trainerBefore + 5074);
  expect(await f.balance(server.subject)).toBe(serverBefore - 2537 - 20_000);
  expect(await f.balance(other.subject)).toBe(otherBefore - 2537);
  expect(await server.as.query(api.world.state, { gameId: server.gameId })).toMatchObject({ game: { buildInventory: { starter_rack: 1 } } });
  expect(await server.as.mutation(checkout.buyCheckpoint, { ...buy, requestId: "another-purchase" })).toEqual({ ok: false, reason: "already_licensed" });
  expect(await server.as.query(checkout.receipts, { gameId: other.gameId })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await trainer.as.query(checkout.receipts, { gameId: trainer.gameId })).toMatchObject({
    sales: [{ priceCents: 2537, licenseId: expect.any(String) }, { priceCents: 2537, licenseId: expect.any(String) }],
  });

  const { licenseId } = purchase;
  expect(await other.as.mutation(checkout.deployLicense, { gameId: other.gameId, licenseId })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await other.as.mutation(checkout.delistCheckpoint, { listingId })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await trainer.as.mutation(checkout.delistCheckpoint, { listingId })).toEqual({ ok: true, listingId });
  expect(await trainer.as.mutation(checkout.listCheckpoint, { ...publish, requestId: "publish-again" })).toEqual({ ok: false, reason: "already_listed" });
  expect(await trainer.as.mutation(api.store.sell, { gameId: trainer.gameId, itemId: modelId }))
    .toEqual({ sold: false, reason: "This checkpoint is pinned to the Exchange" });
  expect(await trainer.as.mutation(api.world.deleteWorld, {})).toEqual({ deletedCount: 1 });
  await f.t.run(ctx => ctx.db.delete(modelId));
  const reconnected = f.t.withIdentity({ subject: server.subject, name: "Reconnect" });
  expect(await reconnected.mutation(checkout.buyCheckpoint, buy)).toEqual(purchase);
  const [deployment, duplicate] = await Promise.all([
    reconnected.mutation(checkout.deployLicense, { gameId: server.gameId, licenseId }),
    reconnected.mutation(checkout.deployLicense, { gameId: server.gameId, licenseId }),
  ]);
  if (!deployment.ok) throw new Error(deployment.reason);
  expect(duplicate).toEqual(deployment);
  const servedModelId = deployment.modelId;
  expect(await server.as.query(checkout.licenses, { gameId: server.gameId, paginationOpts: { cursor: null, numItems: 10 } })).toMatchObject({
    page: [{ licenseId, manifest, deploymentModelId: servedModelId }],
  });
  expect(await server.as.query(checkout.modelsForSale, { gameId: server.gameId, paginationOpts })).toMatchObject({
    page: [],
  });
  expect(await reconnected.mutation(api.store.sell, { gameId: server.gameId, itemId: servedModelId })).toMatchObject({ sold: false });
  expect(await reconnected.mutation(api.models.rename, { modelId: servedModelId, newName: "Not the pinned name" })).toMatchObject({ renamed: false });
  expect(await reconnected.mutation(api.models.quantize, { modelId: servedModelId, precision: "fp16" })).toMatchObject({ quantized: false });
  expect(await f.t.run(ctx => ctx.db.get(servedModelId))).toMatchObject({
    name: original.name, precision: "fp16", launchState: "serving", createdAt: original.createdAt, checkpointLicenseId: licenseId,
  });
  expect(await reconnected.mutation(checkout.listCheckpoint, { ...publish, modelId: servedModelId, requestId: "resell-license" }))
    .toEqual({ ok: false, reason: "ineligible_model" });
  const awaitingHardware = await f.balance(server.subject);
  await f.serveTick(server.player, 60_000);
  expect(await f.balance(server.subject)).toBe(awaitingHardware);
  expect(await reconnected.mutation(api.build.place, {
    gameId: server.gameId, itemId: "starter_rack", x: 70.5, y: 0, z: 10.5, direction: 0,
  })).toEqual({ placed: true });
  const serverRack = (await reconnected.query(api.world.scene, { gameId: server.gameId })).racks[0]!.id;
  expect(await reconnected.mutation(api.store.buy, { gameId: server.gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await reconnected.mutation(api.rack.moveHardware, {
    gameId: server.gameId, rackId: serverRack, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  expect(await reconnected.mutation(api.inference.assignCard, {
    gameId: server.gameId, rackId: serverRack, slotIndex: 0, lane: "serving", targetModelId: servedModelId,
  })).toEqual({ ok: true });
  const beforeServing = await f.balance(server.subject);
  expect((await f.serveTick(server.player, 2_000)).totalGain).toBe(0);
  const result = await f.serveTick(server.player, 5_000);
  expect(result.totalGain).toBeGreaterThan(0);
  const paid = await f.balance(server.subject) - beforeServing;
  expect(cents(result.totalGain)).toBe(paid);
  expect(await server.as.query(checkout.receipts, { gameId: server.gameId })).toMatchObject({
    serving: { earnedCents: paid, servedUnits: paid / 5 },
  });
  expect(await server.as.query(checkout.licenses, { gameId: server.gameId, paginationOpts: { cursor: null, numItems: 10 } })).toMatchObject({
    page: [{ licenseId, earnedCents: paid, servedUnits: paid / 5 }],
  });
  expect((await f.t.mutation(internal.serving.tickServingIncomeBatch, { players: [server.player], nowMs: f.now() })).totalGain).toBe(0);
  expect(await reconnected.mutation(api.inference.unassignCard, { gameId: server.gameId, rackId: serverRack, slotIndex: 0 })).toEqual({ ok: true });
  f.at(f.now() + 4_000);
  expect(await reconnected.mutation(api.inference.assignCard, {
    gameId: server.gameId, rackId: serverRack, slotIndex: 0, lane: "serving", targetModelId: servedModelId,
  })).toEqual({ ok: true });
  expect((await f.serveTick(server.player, 2_000)).totalGain).toBe(0);
  expect((await f.serveTick(server.player, 60_000)).totalGain).toBe(0);
  await reconnected.mutation(api.presence.leave, { serverId: server.player.serverId });
  const visiting = { ...other.player, homeGameId: server.gameId };
  expect((await f.serveTick(visiting, 2_000, false)).totalGain).toBe(0);
  expect((await f.serveTick(visiting, 5_000, false)).totalGain).toBe(0);
  await reconnected.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId: server.gameId });
  expect((await f.serveTick(server.player, 2_000)).totalGain).toBe(0);
  expect(await reconnected.query(api.world.scene, { gameId: server.gameId })).toMatchObject({ activeTrainingSessions: [] });
});

test("a closing source cannot sell, and explicit replacement preserves account grants but not their lab deployments", async () => {
  const f = fixture();
  const seller = await f.lab("closing-seller");
  const buyer = await f.lab("closing-buyer");
  const visitor = await f.lab("closing-visitor");
  const modelId = await persistedOutput(f, seller.gameId);
  const listing = await seller.as.mutation(checkout.listCheckpoint, { modelId, priceCents: 501, requestId: "closing-offer" });
  if (!listing.ok) throw new Error(listing.reason);
  const { listingId } = listing;
  await f.t.run(ctx => patchPlayerState(ctx, visitor.subject, state => ({ ...state, economy: { ...state.economy, money: 5 } })));
  const buyerRequest = { buyerGameId: buyer.gameId, listingId, quotedPriceCents: 501, requestId: "closing-purchase" };
  const visitorRequest = { ...buyerRequest, buyerGameId: visitor.gameId };
  expect(await visitor.as.mutation(checkout.buyCheckpoint, visitorRequest)).toEqual({ ok: false, reason: "insufficient_funds" });
  await f.seedEarned(buyer.subject, 600);
  const bought = await buyer.as.mutation(checkout.buyCheckpoint, buyerRequest);
  if (!bought.ok) throw new Error(bought.reason);
  const { licenseId } = bought;
  const deployed = await buyer.as.mutation(checkout.deployLicense, { gameId: buyer.gameId, licenseId });
  if (!deployed.ok) throw new Error(deployed.reason);

  await f.t.run(ctx => ctx.db.patch(seller.gameId, { closingAt: f.now() }));
  f.at(f.now() + 5_000);
  expect(await f.t.mutation(internal.serving.tickServingIncomeBatch, { players: [seller.player], nowMs: f.now() }))
    .toEqual({ gamesProcessed: 0, totalGain: 0 });
  expect(await f.t.mutation(internal.serving.tickScrapingBatch, { players: [seller.player], nowMs: f.now() }))
    .toEqual({ gamesProcessed: 0, totalTokens: 0 });
  const closingLab = await f.t.run(ctx => ctx.db.get(seller.gameId));
  expect(closingLab?.lastServingTickAt).toBe(START);
  expect(closingLab?.lastScrapingTickAt).toBeUndefined();
  expect(await visitor.as.mutation(checkout.buyCheckpoint, visitorRequest)).toEqual({ ok: false, reason: "listing_unavailable" });
  expect(await visitor.as.query(checkout.exchange, { paginationOpts: { cursor: null, numItems: 4 } })).toMatchObject({ page: [] });
  expect(await buyer.as.mutation(api.world.deleteWorld, {})).toEqual({ deletedCount: 1 });
  const replacement = await f.lab(buyer.subject);
  expect(replacement.gameId).not.toBe(buyer.gameId);
  expect(await f.earned(replacement.subject)).toBe(99);
  expect(await replacement.as.mutation(checkout.buyCheckpoint, buyerRequest)).toEqual(bought);
  expect(await replacement.as.query(checkout.licenses, { gameId: replacement.gameId, paginationOpts: { cursor: null, numItems: 10 } })).toMatchObject({
    page: [{ licenseId, deploymentModelId: null }],
  });
  const restored = await replacement.as.mutation(checkout.deployLicense, { gameId: replacement.gameId, licenseId });
  if (!restored.ok) throw new Error(restored.reason);
  expect(restored.modelId).not.toBe(deployed.modelId);
});

test("older account licenses remain discoverable and deployable after the first page", async () => {
  const f = fixture();
  const seller = await f.lab("paging-seller");
  const buyer = await f.lab("paging-buyer");
  await f.seedEarned(buyer.subject, 100_000);
  const ids = [];
  for (let i = 0; i < 13; i++) {
    f.at(f.now() + 1);
    const modelId = await persistedOutput(f, seller.gameId);
    const listing = await seller.as.mutation(checkout.listCheckpoint, { modelId, priceCents: 100, requestId: `publish-page-${i}` });
    if (!listing.ok) throw new Error(listing.reason);
    const purchase = await buyer.as.mutation(checkout.buyCheckpoint, {
      buyerGameId: buyer.gameId, listingId: listing.listingId, quotedPriceCents: 100, requestId: `purchase-page-${i}`,
    });
    if (!purchase.ok) throw new Error(purchase.reason);
    ids.push(purchase.licenseId);
  }
  const licenses = (cursor: string | null) => buyer.as.query(checkout.licenses, {
    gameId: buyer.gameId, paginationOpts: { cursor, numItems: 12 },
  });
  const first = await licenses(null);
  expect(first.isDone).toBe(false);
  expect(first.page.map(row => row.licenseId)).toEqual(ids.slice(1).reverse());
  const second = await licenses(first.continueCursor);
  expect(second).toMatchObject({ isDone: true, page: [{ licenseId: ids[0] }] });
  expect(await buyer.as.mutation(checkout.deployLicense, { gameId: buyer.gameId, licenseId: second.page[0]!.licenseId })).toMatchObject({ ok: true });
  expect(await seller.as.query(checkout.licenses, {
    gameId: buyer.gameId, paginationOpts: { cursor: null, numItems: 12 },
  })).toMatchObject({ page: [] });
});

test("no-peer Train and Serve use bounded NPC orders and app traffic without catch-up, double mint, or quota resets", async () => {
  const f = fixture();
  const trainer = await f.lab("solo-trainer");
  expect(await f.balance(trainer.subject)).toBe(150_000);
  const rackId = await buyStarterCard(trainer, 63.8);
  const trained = await trainStarter(f, trainer, rackId);
  await trainer.as.mutation(api.models.reveal, { modelId: trained });
  const board = await trainer.as.query(checkout.npcOptions, {});
  expect(await trainer.as.query(checkout.exchange, { paginationOpts: { cursor: null, numItems: 12 } })).toMatchObject({ page: [] });
  const { orderId, priceCents } = board.npcOrder;
  const order = { modelId: trained, orderId, quotedPriceCents: priceCents, requestId: "fulfil-train-order" };
  const beforeSale = await f.balance(trainer.subject);
  const [sale, replay] = await Promise.all([
    trainer.as.mutation(checkout.sellCheckpointToNpc, order),
    trainer.as.mutation(checkout.sellCheckpointToNpc, order),
  ]);
  expect(sale).toMatchObject({ ok: true, priceCents });
  expect(replay).toEqual(sale);
  expect(await f.balance(trainer.subject)).toBe(beforeSale + priceCents);
  expect(await f.earned(trainer.subject)).toBe(priceCents);
  expect(await trainer.as.query(checkout.receipts, { gameId: trainer.gameId })).toMatchObject({
    npcSales: [{ sourceModelId: trained, priceCents, earnedCash: true }],
  });
  const supplier = await f.lab("train-only-equipment-supplier");
  expect(await supplier.as.mutation(api.store.buy, { gameId: supplier.gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  const item = await supplier.as.mutation(api.equipmentAuctions.postLot, {
    gameId: supplier.gameId, lot: { kind: "gpu", gpuId: "gpu_1" }, requestId: "train-only-auction", startPriceCents: 3200,
  });
  if (!item.ok) throw new Error(item.reason);
  expect(await trainer.as.mutation(api.equipmentAuctions.bid, {
    gameId: trainer.gameId, auctionId: item.auctionId, requestId: "trained-and-bid", amountCents: 3200,
  })).toMatchObject({ ok: true, amountCents: 3200 });
  expect(await f.earned(trainer.subject)).toBe(priceCents - 3200);
  const otherFineTune = await persistedOutput(f, trainer.gameId);
  expect(await trainer.as.mutation(checkout.sellCheckpointToNpc, {
    ...order, modelId: otherFineTune, requestId: "next-train-order",
  })).toEqual({ ok: false, reason: "npc_order_filled" });
  await trainer.as.mutation(api.world.deleteWorld, {});
  const replacementTrainer = await f.lab(trainer.subject);
  const replacementFineTune = await persistedOutput(f, replacementTrainer.gameId);
  expect(await replacementTrainer.as.mutation(checkout.sellCheckpointToNpc, {
    ...order, modelId: replacementFineTune, requestId: "next-train-order",
  })).toEqual({ ok: false, reason: "npc_order_filled" });

  const server = await f.lab("solo-server");
  expect(await f.balance(server.subject)).toBe(150_000);
  const npc = board.npcListing;
  const purchased = await server.as.mutation(checkout.buyCheckpoint, {
    buyerGameId: server.gameId, listingId: npc.listingId, quotedPriceCents: npc.priceCents, requestId: "solo-server-buy",
  });
  if (!purchased.ok) throw new Error(purchased.reason);
  expect(await server.as.query(checkout.npcOptions, {})).toMatchObject({ npcListing: { remaining: npc.remaining - 1 } });
  const deployed = await server.as.mutation(checkout.deployLicense, { gameId: server.gameId, licenseId: purchased.licenseId });
  if (!deployed.ok) throw new Error(deployed.reason);
  const serverRack = await buyStarterCard(server, 72.5);
  const assignment = { gameId: server.gameId, rackId: serverRack, slotIndex: 0, lane: "serving" as const, targetModelId: deployed.modelId };
  expect(await server.as.mutation(api.inference.assignCard, assignment)).toEqual({ ok: true });
  const baseline = await f.balance(server.subject);
  expect(baseline).toBeGreaterThan(0);

  await f.serveTick(server.player, 2_000);
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBeGreaterThan(0);
  expect(await f.earned(server.subject)).toBe(await f.balance(server.subject) - baseline);
  expect(await server.as.query(api.world.scene, { gameId: server.gameId })).toMatchObject({ activeTrainingSessions: [] });
  await server.as.mutation(api.inference.unassignCard, { gameId: server.gameId, rackId: serverRack, slotIndex: 0 });
  await f.t.run(ctx => clearCheckpointServingWindow(ctx, server.gameId, f.now()));
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBe(0);
  await server.as.mutation(api.inference.assignCard, assignment);
  await f.t.run(ctx => clearCheckpointServingWindow(ctx, server.gameId, f.now()));
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBe(0);
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBeGreaterThan(0);
  await server.as.mutation(api.inference.unassignCard, { gameId: server.gameId, rackId: serverRack, slotIndex: 0 });
  await server.as.mutation(api.inference.assignCard, assignment);
  await f.t.run(ctx => clearCheckpointServingWindow(ctx, server.gameId, f.now()));
  expect((await f.serveTick(server.player, 2_000)).totalGain).toBe(0);
  await server.as.mutation(api.serving.mode, { gameId: server.gameId, mode: "batch" });
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBe(0);

  await f.t.run(async ctx => {
    const epoch = checkpointServingEpoch(f.now());
    const usage = (await ctx.db.query("npcMarketUsage").withIndex("by_lane_epoch_bucket", q =>
      q.eq("lane", "checkpoint-app").eq("epoch", epoch).eq("bucket", `owner:${server.subject}`)).unique())!;
    await ctx.db.patch(usage._id, {
      units: board.npcApp.unitLimit - 1, cents: (board.npcApp.unitLimit - 1) * board.npcApp.centsPerUnit,
    });
  });
  const beforeCap = await f.balance(server.subject);
  expect(cents((await f.serveTick(server.player, 5_000)).totalGain)).toBe(board.npcApp.centsPerUnit);
  expect((await f.serveTick(server.player, 5_000)).totalGain).toBe(0);
  expect(await f.balance(server.subject)).toBe(beforeCap + board.npcApp.centsPerUnit);
  await server.as.mutation(api.world.deleteWorld, {});
  const replacementServer = await f.lab(server.subject);
  expect(await replacementServer.as.query(checkout.receipts, { gameId: replacementServer.gameId })).toMatchObject({
    serving: { remainingUnits: 0, servedUnits: board.npcApp.unitLimit },
  });
  expect(await replacementServer.as.query(checkout.licenses, {
    gameId: replacementServer.gameId, paginationOpts: { cursor: null, numItems: 10 },
  })).toMatchObject({
    page: [{ licenseId: purchased.licenseId, deploymentModelId: null }],
  });
});

test("an NPC model order from the complimentary cloud dataset remains shop cash", async () => {
  const f = fixture();
  const trainer = await f.lab("starter-cloud-order");
  const booked = await trainer.as.mutation(api.computeExchange.rentAndTrain, {
    gameId: trainer.gameId, offerId: "cloud-starter", requestId: "cloud-for-npc-order", baseModelId: "llamma_3", quotedPriceCents: 4000,
  });
  if (!booked.ok || booked.etaMs === undefined) throw new Error(booked.ok ? "No ETA" : booked.reason);
  f.at(f.now() + booked.etaMs);
  await f.t.mutation(internal.computeExchange.finishLease, { offerId: booked.offerId });
  const { models } = await trainer.as.query(api.world.scene, { gameId: trainer.gameId });
  const model = models[0]!;
  expect((await f.t.run(ctx => ctx.db.get(model._id)))?.trainedWithLabData).toBeUndefined();
  await trainer.as.mutation(api.models.reveal, { modelId: model._id });
  const { orderId, priceCents } = (await trainer.as.query(checkout.npcOptions, {})).npcOrder;
  expect(await trainer.as.mutation(checkout.sellCheckpointToNpc, {
    modelId: model._id, orderId, quotedPriceCents: priceCents, requestId: "cloud-shop-cash",
  })).toMatchObject({ ok: true, priceCents });
  expect(await f.earned(trainer.subject)).toBe(0);
  expect(await f.balance(trainer.subject)).toBe(150_000 - 4000 + priceCents);
});

test("licensed precision and grants cannot fall back to legacy payments", async () => {
  const f = fixture();
  const owner = await f.lab("fit-owner");
  const seller = await f.lab("fit-seller");
  const rackId = await buyStarterCard(owner, 63.8);
  const modelId = await persistedOutput(f, seller.gameId, { precision: "fp8" });
  const listing = await seller.as.mutation(checkout.listCheckpoint, { modelId, priceCents: 999, requestId: "fp8-checkpoint" });
  if (!listing.ok) throw new Error(listing.reason);
  await f.seedEarned(owner.subject, 999);
  const purchased = await owner.as.mutation(checkout.buyCheckpoint, {
    buyerGameId: owner.gameId, listingId: listing.listingId, quotedPriceCents: 999, requestId: "buy-fp8-license",
  });
  if (!purchased.ok) throw new Error(purchased.reason);
  const deployed = await owner.as.mutation(checkout.deployLicense, { gameId: owner.gameId, licenseId: purchased.licenseId });
  if (!deployed.ok) throw new Error(deployed.reason);
  expect(await owner.as.mutation(api.inference.assignCard, {
    gameId: owner.gameId, rackId, slotIndex: 0, lane: "serving", targetModelId: deployed.modelId,
  })).toEqual({ ok: false, reason: "This GPU does not support FP8" });
  const balance = await f.balance(owner.subject);
  await f.serveTick(owner.player, 2_000);
  expect((await f.serveTick(owner.player, 5_000)).totalGain).toBe(0);
  expect(await f.balance(owner.subject)).toBe(balance);
  await f.t.run(async ctx => {
    await ctx.db.delete(purchased.licenseId);
    await ctx.db.patch(deployed.modelId, { precision: "fp16" });
  });
  expect(await owner.as.mutation(api.serving.serve, { modelId: deployed.modelId })).toEqual({ served: false });
  expect((await f.serveTick(owner.player, 5_000)).totalGain).toBe(0);
  expect(await f.balance(owner.subject)).toBe(balance);
});
