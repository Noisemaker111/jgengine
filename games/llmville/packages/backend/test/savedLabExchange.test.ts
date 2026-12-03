import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { currencyBalanceForOwner } from "../convex/currency";
import { patchPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const { claimChunkKey } = await import("../convex/datacenter");
const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const START = Date.UTC(2026, 11, 3, 6);
const PRICE = 2_500;
const PAGINATION = { cursor: null, numItems: 1 };

afterEach(() => setSystemTime());

function fixture() {
  setSystemTime(START);
  const t = convexTest(schema, modules);
  const model = async (gameId: Id<"games">) => t.run(ctx => ctx.db.insert("models", {
    gameId, name: "Saved fine-tune", baseModelId: "llamma_3", qualityTier: "uncommon",
    paramsB: 2, precision: "fp16", benchmarkScore: 65,
    moneyPerToken: 0.05, tokensPerSecond: 6, tokensPerToken: 0.015,
    launchState: "owned", isRevealed: true, trainingType: "post_train", trainingDataTokens: 500,
    tflopsUsed: 11, createdAt: Date.now(), updatedAt: Date.now(),
  }));
  async function lab(owner: string) {
    const as = t.withIdentity({ subject: owner, name: owner });
    const { gameId } = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!gameId) throw new Error("Expected a starting lab");
    const publish = async (requestId: string) => {
      const modelId = await model(gameId);
      const listing = await as.mutation(api.checkpointMarket.listCheckpoint, { modelId, requestId, priceCents: PRICE });
      if (!listing.ok) throw new Error(listing.reason);
      return listing.listingId;
    };
    const fundPurchase = () => t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, earnedPeerCashCents: PRICE })));
    return { as, gameId, owner, publish, fundPurchase };
  }
  async function drainScheduledCleanup() {
    for (let round = 0; round < 40; round++) {
      await new Promise(resolve => setTimeout(resolve, 0));
      await t.finishInProgressScheduledFunctions();
      const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
      expect(jobs.filter(job => job.state.kind === "failed")).toEqual([]);
      if (jobs.every(job => job.state.kind !== "pending" && job.state.kind !== "inProgress")) return jobs;
    }
    throw new Error("Scheduled lab cleanup did not finish");
  }
  return { t, lab, model, drainScheduledCleanup, balance: (owner: string) =>
    t.run(ctx => currencyBalanceForOwner(ctx, owner, "money")) };
}

test("the last used lab survives retirement even if its legacy claim and purchase point to a newer lab", async () => {
  const { t, lab, model, balance, drainScheduledCleanup } = fixture();
  const live = await lab("returning-owner");
  const seller = await lab("checkpoint-owner");
  const listingId = await seller.publish("checkpoint");
  setSystemTime(START + 1_000);
  const staleGameId = await t.run(async ctx => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(live.gameId))!;
    return ctx.db.insert("games", { ...row, name: "Newer unused lab", createdAt: Date.now(), updatedAt: Date.now() });
  });
  const staleListing = await live.as.mutation(api.checkpointMarket.listCheckpoint, {
    modelId: await model(staleGameId), priceCents: PRICE, requestId: "stale-lab-listing",
  });
  if (!staleListing.ok) throw new Error(staleListing.reason);
  await live.fundPurchase();
  const license = await live.as.mutation(api.checkpointMarket.buyCheckpoint, {
    buyerGameId: staleGameId, listingId, quotedPriceCents: PRICE, requestId: "legacy-purchase",
  });
  if (!license.ok) throw new Error(license.reason);

  setSystemTime(START + 2_000);
  await live.as.mutation(api.runtime.joinServer, { gameId: "llmville" });
  expect(await live.as.mutation(api.store.buy, { gameId: live.gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await live.as.mutation(api.build.place, {
    gameId: live.gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0,
  })).toEqual({ placed: true });
  const rackId = (await live.as.query(api.world.scene, { gameId: live.gameId })).racks[0]!.id;
  expect(await live.as.mutation(api.store.buy, { gameId: live.gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await live.as.mutation(api.rack.moveHardware, {
    gameId: live.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  const legacyCell = { cx: 84, cz: 17 };
  const legacyClaim = await t.run(async ctx => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(live.gameId))!;
    await ctx.db.insert("games", { ...row, updatedAt: START + 3_000, closingAt: START + 3_000 });
    return ctx.db.insert("datacenterClaims", {
      ...legacyCell, gameId: staleGameId, chunkKey: claimChunkKey(legacyCell),
      ownerExternalId: live.owner, ownerName: live.owner, costPaid: 4, claimedAt: START,
    });
  });
  const walletBefore = await balance(live.owner);

  expect(await live.as.query(api.world.getUserWorld, {})).toMatchObject({ _id: live.gameId });
  expect(await live.as.query(api.computeExchange.listableSlots, { gameId: live.gameId })).toMatchObject([{ rackId, slotIndex: 0 }]);
  expect(await live.as.query(api.computeExchange.listableSlots, { gameId: staleGameId })).toEqual([]);
  expect(await live.as.mutation(api.world.bootstrapWorld, { displayName: live.owner })).toEqual({
    gameId: live.gameId, created: false,
  });
  await drainScheduledCleanup();

  expect(await t.run(ctx => ctx.db.get(staleGameId))).toBeNull();
  expect(await t.run(ctx => ctx.db.get(staleListing.listingId))).toMatchObject({ status: "delisted" });
  expect((await live.as.query(api.world.scene, { gameId: live.gameId })).racks).toMatchObject([{ id: rackId }]);
  expect(await t.run(ctx => ctx.db.get(legacyClaim))).toMatchObject({ gameId: live.gameId, costPaid: 4 });
  expect(await live.as.query(api.datacenter.myClaims, { gameId: live.gameId })).toContainEqual({
    ...legacyCell, costPaid: 4, claimedAt: START,
  });
  expect(await balance(live.owner)).toBe(walletBefore);
  expect(await t.run(ctx => ctx.db.get(license.licenseId))).toMatchObject({ purchaseGameId: staleGameId });
  expect(await live.as.mutation(api.checkpointMarket.deployLicense, {
    gameId: live.gameId, licenseId: license.licenseId,
  })).toMatchObject({ ok: true });
});

test("deleting a seller delists more than one page without changing a purchased checkpoint", async () => {
  const { t, lab, model, drainScheduledCleanup } = fixture();
  const buyer = await lab("buyer");
  const seller = await lab("retiring-seller");
  const liveListing = await buyer.publish("still-listed");
  const purchasedListing = await seller.publish("bought-before-delete");
  await buyer.fundPurchase();
  const purchase = await buyer.as.mutation(api.checkpointMarket.buyCheckpoint, {
    buyerGameId: buyer.gameId, listingId: purchasedListing, quotedPriceCents: PRICE, requestId: "purchase",
  });
  if (!purchase.ok) throw new Error(purchase.reason);

  const original = (await t.run(ctx => ctx.db.get(purchasedListing)))!;
  const grant = await t.run(ctx => ctx.db.get(purchase.licenseId));
  const more = await Promise.all(Array.from({ length: 64 }, () => model(seller.gameId)));
  await t.run(async ctx => {
    for (const [i, sourceModelId] of more.entries()) {
      await ctx.db.insert("checkpointListings", {
        sourceModelId, sourceGameId: seller.gameId, sellerOwner: seller.owner,
        manifest: original.manifest, status: "open",
        publication: { publishedAt: Date.now(), priceCents: PRICE, requestId: `listing-${i}` },
      });
    }
  });
  expect(await seller.as.mutation(api.world.deleteWorld, {})).toEqual({ deletedCount: 1 });
  const jobs = await drainScheduledCleanup();
  expect(jobs.filter(job => job.name === "world:delistClosingLabCheckpoints").length).toBeGreaterThanOrEqual(2);
  const listings = await t.run(ctx => ctx.db.query("checkpointListings")
    .withIndex("by_source_game_status", q => q.eq("sourceGameId", seller.gameId).eq("status", "delisted")).collect());
  expect(listings).toHaveLength(65);
  expect(await t.run(ctx => ctx.db.get(purchasedListing))).toEqual({ ...original, status: "delisted" });
  expect(await t.run(ctx => ctx.db.get(purchase.licenseId))).toEqual(grant);
  expect(await t.run(ctx => ctx.db.get(original.sourceModelId))).toBeNull();
  expect(await buyer.as.query(api.checkpointMarket.exchange, { paginationOpts: PAGINATION })).toMatchObject({
    page: [{ listingId: liveListing }], isDone: true,
  });
  expect(await buyer.as.mutation(api.checkpointMarket.deployLicense, {
    gameId: buyer.gameId, licenseId: purchase.licenseId,
  })).toMatchObject({ ok: true, licenseId: purchase.licenseId });
});

test.each(["start over", "wipe", "legacy orphan"] as const)("%s also delists the old lab's checkpoint", async (path) => {
  const { t, lab, drainScheduledCleanup } = fixture();
  const seller = await lab("retiring-owner");
  const listingId = await seller.publish("before-retirement");

  if (path === "start over") {
    expect(await seller.as.mutation(api.world.startOverWorld, { displayName: seller.owner })).toMatchObject({ pending: true });
  } else if (path === "wipe") {
    expect(await t.mutation(internal.world.wipeAllGameplayData, {})).toEqual({ gamesDeleted: 1 });
  } else {
    await t.run(ctx => ctx.db.delete(seller.gameId));
    await t.mutation(internal.world.deleteWorldGraphChunk, {
      gameId: seller.gameId, externalId: seller.owner, tableIndex: 0, queuedGameIds: [],
    });
  }
  await drainScheduledCleanup();
  expect(await t.run(ctx => ctx.db.get(seller.gameId))).toBeNull();
  expect(await t.run(ctx => ctx.db.get(listingId))).toMatchObject({ status: "delisted", sourceGameId: seller.gameId });
});
