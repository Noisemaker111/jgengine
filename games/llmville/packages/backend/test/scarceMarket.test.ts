import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { patchPlayerState, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

afterEach(() => setSystemTime());

test("a contested GPU auction funds spot and firm work on the exact purchased slot", async () => {
  const start = Date.UTC(2026, 11, 3, 12);
  setSystemTime(start);
  const t = convexTest(schema, modules);
  async function lab(userId: string) {
    const client = t.withIdentity({ subject: userId, name: userId });
    const { gameId } = await client.mutation(api.world.bootstrapWorld, { displayName: userId });
    if (!gameId) throw new Error("Expected a lab");
    const join = () => client.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: userId });
    const session = await join();
    const serverId = ("serverId" in session ? session.serverId : undefined) as Id<"jgGameServers"> | undefined;
    if (!serverId) throw new Error("Expected a shared world session");
    await client.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
    const balance = async () => Math.round((await client.query(api.world.state, { gameId })).game!.money * 100);
    const scene = () => client.query(api.world.scene, { gameId });
    const exchange = () => client.query(api.equipmentAuctions.market, {});
    return { client, userId, gameId, serverId, scene, balance, exchange, join };
  }
  async function runDue(fire: () => Promise<unknown>) {
    await fire();
    for (let i = 0; i < 16; i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
      await t.finishInProgressScheduledFunctions();
    }
  }
  async function rackFor(owner: Awaited<ReturnType<typeof lab>>, x: number) {
    const { client, gameId } = owner;
    expect(await client.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await client.mutation(api.build.place, { gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
    return (await owner.scene()).racks[0]!.id;
  }
  async function install(owner: Awaited<ReturnType<typeof lab>>, rackId: string) {
    expect(await owner.client.mutation(api.rack.moveHardware, {
      gameId: owner.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
    })).toEqual({ moved: true });
  }

  const host = await lab("scarce-host");
  const renter = await lab("scarce-renter");
  const seller = await lab("scarce-seller");
  const bidder = await lab("scarce-bidder");
  const hostRack = await rackFor(host, 63.8);
  const renterRack = await rackFor(renter, 70.5);
  expect(await renter.client.mutation(api.store.buy, { gameId: renter.gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  await install(renter, renterRack);
  expect(await renter.client.mutation(api.inference.assignCard, { gameId: renter.gameId, rackId: renterRack, slotIndex: 0, lane: "scraping" })).toMatchObject({ ok: true });
  expect(await renter.client.mutation(api.inference.setScrapeTier, { gameId: renter.gameId, tier: "books" })).toMatchObject({ ok: true });
  expect(await seller.client.mutation(api.store.buy, { gameId: seller.gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  for (const actor of [host, bidder, renter]) {
    await t.run(ctx => patchPlayerState(ctx, actor.userId, state => ({ ...state, earnedPeerCashCents: 50_000 })));
  }
  const sellerCash = await seller.balance();
  const hostCash = await host.balance();
  const bidderCash = await bidder.balance();
  const listed = await seller.client.mutation(api.equipmentAuctions.postLot, {
    gameId: seller.gameId, requestId: "peer-equipment-listing", lot: { kind: "gpu", gpuId: "gpu_1" },
    startPriceCents: 20_000, durationCode: "quick",
  });
  if (!listed.ok) throw new Error(listed.reason);
  const { auctionId } = listed;
  expect((await seller.exchange())!.stock.gpus).toEqual([]);
  expect(await bidder.client.mutation(api.equipmentAuctions.bid, {
    gameId: bidder.gameId, auctionId, requestId: "peer-opening-bid", amountCents: 20_000,
  })).toMatchObject({ ok: true });
  expect(await bidder.balance()).toBe(bidderCash - 20_000);
  const win = () => host.client.mutation(api.equipmentAuctions.bid, {
    gameId: host.gameId, auctionId, requestId: "peer-winning-bid", amountCents: 24_000,
  });
  const accepted = await win();
  expect(accepted).toMatchObject({ ok: true });
  expect(await win()).toEqual(accepted);
  expect(await host.balance()).toBe(hostCash - 24_000);
  expect(await bidder.balance()).toBe(bidderCash);
  expect(await seller.balance()).toBe(sellerCash);

  setSystemTime(start + 100_000);
  expect(await renter.client.mutation(api.presence.sync, { serverId: renter.serverId })).toBeDefined();
  await t.mutation(internal.serving.tickScrapingBatch, {
    players: [{ serverId: renter.serverId, userId: renter.userId, homeGameId: renter.gameId }], nowMs: Date.now(),
  });
  const auction = (await host.exchange())!.active.find(row => row.auctionId === auctionId);
  if (!auction) throw new Error("Expected the winning bid on the live board");
  await seller.client.mutation(api.runtime.leaveServer, { serverId: seller.serverId });
  await host.client.mutation(api.runtime.leaveServer, { serverId: host.serverId });
  setSystemTime(auction.endsAt + 1);
  await runDue(() => t.mutation(internal.equipmentAuctions.reconcileDueAuctions, {}));
  expect(await seller.balance()).toBe(sellerCash + 24_000);
  await host.join();
  const claim = () => host.client.mutation(api.equipmentAuctions.claim, { gameId: host.gameId, auctionId, requestId: "claim-winning-gpu" });
  expect(await claim()).toMatchObject({ ok: true });
  expect(await claim()).toMatchObject({ ok: true });
  expect((await host.exchange())!.stock.gpus).toMatchObject([{ gpuId: "gpu_1", count: 1 }]);
  await install(host, hostRack);
  expect((await host.exchange())!.stock.gpus).toEqual([]);
  expect((await host.scene()).racks).toMatchObject([{ installedHardwareModuleIds: ["gpu_1", null] }]);

  const listedCapacity = await host.client.mutation(api.computeCapacity.offerSlot, {
    gameId: host.gameId, rackId: hostRack, slotIndex: 0, minBidCents: 250, firmPriceCents: 4_000, requestId: "won-gpu-offer",
  });
  if (!listedCapacity.ok) throw new Error(listedCapacity.reason);
  const { offerId } = listedCapacity;
  const board = (actor: typeof renter) => actor.client.query(api.computeCapacity.board, {
    gameId: actor.gameId, baseModelId: "llamma_3", overtrainBracket: 1,
  });
  const runAt = async (now: number) => {
    setSystemTime(now);
    await runDue(() => t.mutation(internal.computeCapacity.reconcileDueCapacity, {}));
  };
  const data = (actor: typeof renter) => t.run(async ctx => (await readPlayerState(ctx, actor.userId)).economy["data"] ?? 0);
  for (const actor of [bidder, seller]) {
    await t.run(ctx => patchPlayerState(ctx, actor.userId, state => ({ ...state, economy: { ...state.economy, data: 2000 } })));
  }
  const bid = (actor: typeof renter, bidCents: number) => actor.client.mutation(api.computeCapacity.bidSpot, {
    gameId: actor.gameId, offerId, requestId: "spot-on-won-gpu", bidCents, baseModelId: "llamma_3", overtrainBracket: 4,
  });
  const cycle = Math.ceil(Date.now() / 30_000) * 30_000;
  setSystemTime(cycle + 2000);
  const first = await bid(bidder, 300);
  if (!first.ok) throw new Error(first.reason);
  const jobId = (await board(bidder))?.receipts.find(row => row.bookingId === first.bookingId)?.jobId;
  expect(jobId).toBeDefined();
  expect(await data(bidder)).toBe(0);
  setSystemTime(cycle + 10_000);
  const second = await bid(seller, 450);
  if (!second.ok) throw new Error(second.reason);
  const quote = (await board(renter))?.offers.find(row => row.offerId === offerId)?.firm;
  if (!quote?.fit.ok) throw new Error(`Expected the purchased GPU to fit the recipe: ${JSON.stringify(quote)}`);
  const renterCash = await renter.balance();
  const schedule = () => renter.client.mutation(api.computeCapacity.bookFirm, {
    gameId: renter.gameId, offerId, startsAt: quote.startsAt, endsAt: quote.endsAt,
    quotedPriceCents: quote.priceCents, baseModelId: "llamma_3", requestId: "book-claimed-slot",
  });
  const booking = await schedule();
  expect(booking).toMatchObject({ ok: true });
  expect(await schedule()).toEqual(booking);
  expect(await renter.balance()).toBe(renterCash - quote.priceCents);
  expect(await host.client.mutation(api.inference.assignCard, {
    gameId: host.gameId, rackId: hostRack, slotIndex: 0, lane: "training",
  })).toMatchObject({ ok: false });
  await runAt(cycle + 32_000);
  expect((await board(bidder))?.receipts).toContainEqual(expect.objectContaining({
    bookingId: first.bookingId, jobId, checkpointAt: cycle + 32_000, status: "paused", pauseReason: "outbid", workedMs: 30_000, paidCents: 300,
  }));
  await runAt(quote.startsAt);
  expect((await board(seller))?.receipts).toContainEqual(expect.objectContaining({
    bookingId: second.bookingId, status: "paused", pauseReason: "firm", workedMs: 28_000,
  }));
  expect(await bidder.client.mutation(api.computeCapacity.rebidSpot, {
    bookingId: first.bookingId, bidCents: 600, expectedRevision: 0,
  })).toEqual(first);
  const resumesAt = quote.endsAt + 5;
  await runAt(resumesAt);
  expect((await renter.scene()).models).toMatchObject([{ launchState: "owned", trainingDataTokens: 500 }]);
  const resumed = (await board(bidder))?.receipts.find(row => row.bookingId === first.bookingId);
  expect(resumed).toMatchObject({ jobId, status: "running", workedMs: 30_000 });
  if (!resumed?.endsAt) throw new Error("Expected the outbid spot job to resume");
  await runAt(resumed.endsAt);
  const next = (await board(seller))?.receipts.find(row => row.bookingId === second.bookingId);
  if (!next?.endsAt) throw new Error("Expected the firm-preempted job to resume");
  await runAt(next.endsAt);
  await runAt(next.endsAt + 1);
  expect((await bidder.scene()).models).toMatchObject([{ launchState: "owned", trainingDataTokens: 2000 }]);
  expect((await seller.scene()).models).toMatchObject([{ launchState: "owned", trainingDataTokens: 2000 }]);
  expect((await renter.scene()).models).toHaveLength(1);
  expect(await data(bidder)).toBe(0);
  expect(await data(seller)).toBe(0);
  expect(await bidder.balance()).toBe(bidderCash - 306);
  expect(await seller.balance()).toBe(sellerCash + 24_000 - 454);
  expect(await renter.balance()).toBe(renterCash - 252);
  expect(await host.balance()).toBe(hostCash - 24_000 + 306 + 454 + 252);
});
