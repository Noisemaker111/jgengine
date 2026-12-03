import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";
import { SERVER_ONLY_COMMAND_REASON } from "@jgengine/core/commands/commandRunner";
import { MOVE_RACK_HARDWARE_COMMAND } from "@llmville/game/game/runtime/rackCommands";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { patchPlayerState, readPlayerState } from "../convex/playerProfile";
import schema from "../convex/schema";
import { readTrainingStateForOwner, writeTrainingStateForOwner } from "../convex/training";
import { grantUnlock, modelUnlockId } from "../convex/unlocks";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .filter(path => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);
const START = Date.UTC(2026, 11, 3, 6);
const BASE = "llamma_3";
const PRICE = 12_345;
const PAGINATION = { cursor: null, numItems: 10 };

afterEach(() => setSystemTime());

function fixture() {
  setSystemTime(START);
  const t = convexTest(schema, modules);
  const wallet = (owner: string) => t.run(async ctx => (await readPlayerState(ctx, owner)).economy);
  const setWallet = (owner: string, values: Record<string, number>) =>
    t.run(ctx => patchPlayerState(ctx, owner, state => ({ ...state, economy: { ...state.economy, ...values } })));
  const settle = (offerId: Id<"gpuLeaseOffers">) => t.mutation(internal.computeExchange.finishLease, { offerId });
  const models = (gameId: Id<"games">) => t.run(ctx =>
    ctx.db.query("models").withIndex("by_game_id", q => q.eq("gameId", gameId)).collect());
  const jobs = async (owner: string) => (await t.run(ctx => readTrainingStateForOwner(ctx, owner, Date.now()))).queue.jobs;
  async function player(owner: string) {
    const as = t.withIdentity({ subject: owner, name: owner });
    const result = await as.mutation(api.world.bootstrapWorld, { displayName: owner });
    if (!result.gameId) throw new Error("Fixture failed to start lab");
    return { as, gameId: result.gameId, owner };
  }
  async function host(twoSlots = false) {
    const p = await player("host");
    const { serverId } = await p.as.mutation(api.runtime.joinServer, { gameId: "llmville" }) as { serverId: Id<"jgGameServers"> };
    expect(await p.as.mutation(api.store.buy, { gameId: p.gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await p.as.mutation(api.build.place, {
      gameId: p.gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0,
    })).toEqual({ placed: true });
    const rackId = (await p.as.query(api.world.scene, { gameId: p.gameId })).racks[0]!.id;
    expect(await p.as.mutation(api.store.buy, {
      gameId: p.gameId, itemId: "gpu_1", quantity: twoSlots ? 2 : 1,
    })).toMatchObject({ ok: true });
    for (let slot = 0; slot < (twoSlots ? 2 : 1); slot++) {
      expect(await p.as.mutation(api.rack.moveHardware, {
        gameId: p.gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot },
      })).toEqual({ moved: true });
    }
    const offer = async (requestId = "host-offer", slotIndex = 0, priceCents = PRICE) => {
      const result = await p.as.mutation(api.computeExchange.offerGpu, {
        gameId: p.gameId, rackId, slotIndex, priceCents, durationCode: "short", requestId,
      });
      if (!result.ok) throw new Error(result.reason);
      return result.offerId;
    };
    const assign = (slotIndex = 0, lane: "training" | "scraping" = "training") =>
      p.as.mutation(api.inference.assignCard, { gameId: p.gameId, rackId, slotIndex, lane });
    const move = (from: number, to?: number) => p.as.mutation(api.rack.moveHardware, {
      gameId: p.gameId, rackId, from: { kind: "slot", slot: from }, to: to === undefined ? { kind: "stock" } : { kind: "slot", slot: to },
    });
    return { ...p, rackId, serverId, offer, assign, move };
  }
  function rent(p: Awaited<ReturnType<typeof player>>, offerId: Id<"gpuLeaseOffers"> | "cloud-starter", requestId: string, quotedPriceCents = PRICE) {
    return p.as.mutation(api.computeExchange.rentAndTrain, { gameId: p.gameId, offerId, requestId, quotedPriceCents, baseModelId: BASE });
  }
  return { t, player, host, rent, settle, wallet, setWallet, jobs, models };
}

test("offer pages keep their cursor as time advances and stop before expired rows", async () => {
  const { host, player } = fixture();
  const h = await host(true);
  const r = await player("paging-renter");
  const old = await h.offer("older", 0);
  setSystemTime(START + 60_000);
  const fresh = await h.offer("newer", 1);
  const page = (cursor: string | null, endCursor?: string) => r.as.query(api.computeExchange.offers, {
    gameId: r.gameId, paginationOpts: { cursor, numItems: 1, ...(endCursor === undefined ? {} : { endCursor }) },
  });
  const initial = await page(null);
  expect(initial).toMatchObject({ page: [{ offerId: fresh }], isDone: false });
  setSystemTime(START + 120_000);
  expect(await page(null, initial.continueCursor)).toMatchObject({ page: [{ offerId: fresh }] });
  expect(await page(initial.continueCursor)).toMatchObject({ page: [{ offerId: old }] });
  setSystemTime(START + 3_600_001);
  expect(await page(initial.continueCursor)).toMatchObject({ page: [], isDone: true });
  expect(await page(null)).toMatchObject({ page: [{ offerId: fresh }] });
});

test("a peer slot funds only delivered work, with a no-rack offline renter and a single acceptance winner", async () => {
  const { t, host, player, rent, settle, wallet, jobs, models, setWallet } = fixture();
  const h = await host(true);
  const a = await player("renter-a");
  const b = await player("renter-b");
  const beforeHost = (await wallet(h.owner)).money!;
  const offerId = await h.offer();
  expect(await h.offer()).toBe(offerId);
  expect(await wallet(h.owner)).toMatchObject({ money: beforeHost });
  expect(await h.as.query(api.computeExchange.listableSlots, { gameId: h.gameId })).toMatchObject([
    { slotIndex: 0, status: "open", canOffer: false }, { slotIndex: 1, status: "available", canOffer: true },
  ]);
  expect((await a.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: a.gameId })).page).toMatchObject([
    { offerId, ownOffer: false, fit: { ok: true, etaMs: expect.any(Number) } },
  ]);
  expect(await rent(h, offerId, "self")).toEqual({ ok: false, reason: "self_trade" });
  expect(await rent(b, offerId, "stale-price", PRICE + 1)).toEqual({ ok: false, reason: "quote_changed" });
  const bids = await Promise.all([rent(a, offerId, "book"), rent(b, offerId, "book")]);
  expect(bids.filter(result => result.ok)).toHaveLength(1);
  const winner = bids[0]?.ok ? a : b;
  const loser = winner === a ? b : a;
  const booking = bids.find(result => result.ok);
  if (!booking?.endsAt || !booking.etaMs) throw new Error("No booked window");
  expect(await rent(winner, offerId, "book")).toEqual(booking);
  expect(await rent(winner, offerId, "book", PRICE + 1)).toEqual({ ok: false, reason: "request_conflict" });
  expect(await wallet(winner.owner)).toMatchObject({ money: 1376.55, data: 0 });
  expect(await wallet(loser.owner)).toMatchObject({ money: 1500, data: 0 });
  const record = await t.run(ctx => ctx.db.get(offerId));
  expect(record).toMatchObject({ status: "active", heldCents: PRICE, includedDataTokens: 500, reservedDataTokens: 0, ratedTflops: 11 });
  expect(await jobs(winner.owner)).toMatchObject([{ id: record?.jobId, spec: { leaseOfferId: offerId, workTokens: 500, tflopsUsed: 11 } }]);
  expect((await winner.as.query(api.world.scene, { gameId: winner.gameId })).racks).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("jgPoses").collect())).toEqual([]);
  expect((await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "computeExchange:finishLease")).toHaveLength(2);

  await settle(offerId);
  expect(await models(winner.gameId)).toEqual([]);
  expect(await h.assign(0, "scraping")).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.inference.assignCard, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0.9, lane: "training",
  })).toEqual({ ok: false, reason: "gpu_leased" });
  expect(await h.move(0)).toEqual({ moved: false, reason: "gpu_leased" });
  expect(await h.move(1, 0)).toEqual({ moved: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.rack.cool, {
    gameId: h.gameId, rackId: h.rackId, coolingUnitId: "rusty_case_fan",
  })).toEqual({ installed: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.rack.uncool, { gameId: h.gameId, rackId: h.rackId })).toEqual({ uninstalled: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.build.pickup, {
    gameId: h.gameId, itemId: "starter_rack", playerX: 63.8, playerZ: 10.5,
  })).toEqual({ pickedUp: false, reason: "gpu_leased" });
  expect(await h.as.mutation(api.runtime.runCommand, {
    serverId: h.serverId, command: MOVE_RACK_HARDWARE_COMMAND,
    input: { rackInstanceId: h.rackId, from: { kind: "slot", slot: 0 }, to: { kind: "stock" } },
  })).toEqual({ ok: false, reason: SERVER_ONLY_COMMAND_REASON });
  await expect(h.as.mutation(api.world.startOverWorld, { displayName: "host" })).rejects.toThrow("GPU leases are active until");
  await expect(winner.as.mutation(api.world.deleteWorld, {})).rejects.toThrow("GPU leases are active until");
  await expect(t.mutation(internal.world.wipeAllGameplayData, {})).rejects.toThrow("active GPU leases");

  await setWallet(winner.owner, { data: 1000 });
  expect(await winner.as.mutation(api.models.train, { gameId: winner.gameId, baseModelId: BASE })).toEqual({
    started: false, reason: "Already training",
  });
  expect(await h.assign(1)).toEqual({ ok: true });
  await setWallet(h.owner, { data: 500 });
  expect(await h.as.mutation(api.models.train, { gameId: h.gameId, baseModelId: BASE })).toEqual({ started: true });
  expect((await jobs(h.owner))[0]?.spec.tflopsUsed).toBe(11);

  setSystemTime(START + booking.etaMs);
  await t.mutation(internal.models.tickTrainingQueuesBatch, {
    players: [{ homeGameId: winner.gameId, serverId: h.serverId, userId: winner.owner }], nowMs: Date.now(),
  });
  expect(await models(winner.gameId)).toEqual([]);
  await Promise.all([settle(offerId), settle(offerId)]);
  expect(await models(winner.gameId)).toMatchObject([{ baseModelId: BASE, trainingDataTokens: 500, tflopsUsed: 11 }]);
  expect(await jobs(winner.owner)).toEqual([]);
  expect(await wallet(h.owner)).toMatchObject({ money: beforeHost });
  expect(await h.assign()).toEqual({ ok: false, reason: "gpu_leased" });

  setSystemTime(booking.endsAt + 9_000);
  await Promise.all([settle(offerId), settle(offerId)]);
  const receipt = (await winner.as.query(api.computeExchange.leases, { paginationOpts: PAGINATION, role: "renter" })).page;
  const output = (await models(winner.gameId))[0]!;
  expect(receipt).toMatchObject([{ offerId, status: "settled", heldCents: 0, paidCents: PRICE, refundedCents: 0, modelId: output._id }]);
  expect(await winner.as.mutation(api.models.reveal, { modelId: output._id })).toEqual({ revealed: true });
  expect((await loser.as.query(api.computeExchange.leases, { paginationOpts: PAGINATION, role: "renter" })).page).toEqual([]);
  expect(Math.round(((await wallet(h.owner)).money! - beforeHost) * 100)).toBe(PRICE);
  expect(await models(winner.gameId)).toHaveLength(1);
  expect((await h.as.query(api.world.scene, { gameId: h.gameId })).racks).toMatchObject([{
    ownerUserId: h.owner, installedHardwareModuleIds: ["gpu_1", "gpu_1"],
  }]);
  expect(await h.assign()).toEqual({ ok: true });
});

test("move, assignment and reset races cannot leave an active offer without the exact spare slot", async () => {
  for (const edit of ["move", "assign", "reset"] as const) {
    const { t, host, player, rent } = fixture();
    const h = await host();
    const r = await player("renter");
    const offerId = await h.offer();
    const edited = edit === "move" ? h.move(0) : edit === "assign" ? h.assign() :
      h.as.mutation(api.world.startOverWorld, { displayName: h.owner });
    const [editResult, booking] = await Promise.allSettled([edited, rent(r, offerId, `race-${edit}`)]);
    expect(booking.status).toBe("fulfilled");
    const row = await t.run(ctx => ctx.db.get(offerId));
    if (booking.status === "fulfilled" && booking.value.ok) {
      expect(row?.status).toBe("active");
      if (editResult.status === "fulfilled") {
        expect(editResult.value).toMatchObject(edit === "move" ? { moved: false } : { ok: false });
      } else {
        expect(String(editResult.reason)).toContain("GPU leases are active");
      }
    } else {
      expect(row?.status).toBe("withdrawn");
      expect(editResult.status).toBe("fulfilled");
    }
  }
});

test("rejects invalid terms, low funds, bad fit and a pinned host-local job before holding cash", async () => {
  const { t, host, player, rent, wallet, setWallet } = fixture();
  const h = await host(true);
  const r = await player("renter");
  const offerId = await h.offer();
  expect(await h.as.mutation(api.computeExchange.offerGpu, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, requestId: "fraction", priceCents: 20.25, durationCode: "short",
  })).toEqual({ ok: false, reason: "invalid_price" });
  await expect(r.as.mutation(api.computeExchange.offerGpu, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 1, requestId: "foreign", priceCents: PRICE, durationCode: "short",
  })).rejects.toThrow("Unauthorized");
  await setWallet(r.owner, { money: 20 });
  expect(await rent(r, offerId, "no-funds")).toEqual({ ok: false, reason: "insufficient_funds" });
  await setWallet(r.owner, { money: 1500, data: 8_000 });
  await t.run(ctx => grantUnlock(ctx, r.owner, modelUnlockId("qwither_2")));
  expect(await r.as.mutation(api.computeExchange.rentAndTrain, {
    gameId: r.gameId, offerId, requestId: "fit", quotedPriceCents: PRICE, baseModelId: "qwither_2",
  })).toEqual({ ok: false, reason: "model_does_not_fit" });
  expect(await h.assign(1)).toEqual({ ok: true });
  await setWallet(h.owner, { data: 500 });
  expect(await h.as.mutation(api.models.train, { gameId: h.gameId, baseModelId: BASE })).toEqual({ started: true });
  expect(await rent(r, offerId, "not-spare")).toEqual({ ok: false, reason: "host_training" });
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 8000 });
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "open" });
});

test("a post-queue failure rolls back data, job, offer and schedule", async () => {
  const { t, player, rent, wallet, jobs, setWallet } = fixture();
  const r = await player("renter");
  await setWallet(r.owner, { money: 1500, data: 500 });
  await t.run(ctx => ctx.db.insert("npcMarketUsage", { lane: "compute_supply", epoch: Math.floor(START / 3_600_000), bucket: "pool", units: 0, cents: -1 }));
  await expect(rent(r, "cloud-starter", "bad-quota-accounting", 4_000)).rejects.toThrow("Invalid compute quota adjustment");
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 500 });
  expect(await jobs(r.owner)).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("gpuLeaseOffers").collect())).toEqual([]);
  expect((await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect()))
    .filter(row => row.name === "computeExchange:finishLease")).toEqual([]);
});

test("a missing leased job returns the exact money and reserved data only once", async () => {
  const { t, host, player, rent, settle, wallet, setWallet, models } = fixture();
  const h = await host();
  const r = await player("renter");
  const beforeHost = await wallet(h.owner);
  await setWallet(r.owner, { data: 300 });
  const offerId = await h.offer();
  const booking = await rent(r, offerId, "book");
  if (!booking.ok || !booking.endsAt) throw new Error("No booked window");
  expect(await wallet(r.owner)).toMatchObject({ money: 1376.55, data: 0 });
  await t.run(async ctx => {
    const state = await readTrainingStateForOwner(ctx, r.owner, Date.now());
    await writeTrainingStateForOwner(ctx, r.owner, { ...state, queue: { ...state.queue, jobs: [] } });
  });
  setSystemTime(booking.endsAt + 15_000);
  await t.mutation(internal.computeExchange.reconcileDueLeases, {});
  await Promise.all([settle(offerId), settle(offerId)]);
  expect(await wallet(r.owner)).toMatchObject({ money: 1500, data: 300 });
  expect(await wallet(h.owner)).toEqual(beforeHost);
  expect(await models(r.gameId)).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "refunded", refundedCents: PRICE, paidCents: 0, heldCents: 0 });
  expect(await h.assign()).toEqual({ ok: true });
  expect((await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))?.supply.fit.ok).toBe(true);
});

test("NPC supply and work have bounded quotes, real completions, and quotas that survive reset", async () => {
  const { t, host, player, rent, settle, wallet, setWallet, models } = fixture();
  const h = await host();
  const r = await player("renter");
  const hostStart = (await wallet(h.owner)).money!;
  const cloudQuote = (await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))!.supply;
  const idleOffer = await h.offer();
  const peerEta = (await r.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: r.gameId })).page[0]?.fit;
  expect(peerEta?.ok && cloudQuote.fit.ok && peerEta.etaMs > cloudQuote.fit.etaMs).toBe(true);
  const work = (requestId: string) => h.as.mutation(api.computeExchange.acceptNpcGpuWork, {
    gameId: h.gameId, rackId: h.rackId, slotIndex: 0, orderId: "warmup", requestId,
  });
  const firstWork = await work("first-work");
  if (!firstWork.ok || !firstWork.endsAt) throw new Error("Missing NPC work booking");
  expect(await work("first-work")).toEqual(firstWork);
  expect(await t.run(ctx => ctx.db.get(idleOffer))).toMatchObject({ status: "withdrawn" });
  expect(await wallet(h.owner)).toMatchObject({ money: hostStart });
  expect(await h.assign()).toEqual({ ok: false, reason: "gpu_leased" });
  for (let index = 0; index < 3; index++) {
    if (index > 0) await setWallet(r.owner, { data: 500 });
    const booking = await rent(r, cloudQuote.offerId, `cloud-${index}`, cloudQuote.priceCents);
    if (!booking.ok || !booking.endsAt) throw new Error("Missing NPC supply booking");
    setSystemTime(booking.endsAt + 10_000);
    await settle(booking.offerId);
  }
  expect(await models(r.gameId)).toHaveLength(3);
  expect(await wallet(r.owner)).toMatchObject({ money: 1380, data: 0 });
  expect(await rent(r, cloudQuote.offerId, "cloud-cap", cloudQuote.priceCents)).toEqual({ ok: false, reason: "npc_capacity_exhausted" });
  await settle(firstWork.offerId);
  const secondWork = await work("second-work");
  if (!secondWork.ok || !secondWork.endsAt) throw new Error("Missing second NPC work booking");
  setSystemTime(secondWork.endsAt + 1);
  await Promise.all([settle(secondWork.offerId), settle(secondWork.offerId)]);
  expect(Math.round(((await wallet(h.owner)).money! - hostStart) * 100)).toBe(13_000);
  expect(await work("work-cap")).toEqual({ ok: false, reason: "npc_capacity_exhausted" });

  expect(await r.as.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 1 });
  const newLab = await r.as.mutation(api.world.bootstrapWorld, { displayName: r.owner });
  expect(newLab.gameId).not.toBe(r.gameId);
  expect(await wallet(r.owner)).toMatchObject({ money: 1380, data: 0 });
  expect((await r.as.query(api.computeExchange.npcOptions, { gameId: newLab.gameId! }))?.supply.remaining).toBe(0);
  expect((await r.as.query(api.computeExchange.leases, { role: "renter", paginationOpts: PAGINATION })).page).toHaveLength(3);
  expect((await rent(r, cloudQuote.offerId, "cloud-0", cloudQuote.priceCents)).ok).toBe(true);
});

test("retiring a stale lab preserves the live owner's racks, wallet and current lab", async () => {
  const { t, host, wallet } = fixture();
  const h = await host();
  const offerId = await h.offer();
  const before = await wallet(h.owner);
  setSystemTime(START + 2_000);
  const latest = await t.run(async ctx => {
    const old = await ctx.db.get(h.gameId);
    if (!old) throw new Error("Expected an existing lab");
    const { _id, _creationTime, ...lab } = old;
    return ctx.db.insert("games", { ...lab, name: "Latest lab", createdAt: Date.now(), updatedAt: Date.now() });
  });
  expect(await h.as.mutation(api.world.bootstrapWorld, { displayName: h.owner })).toMatchObject({ gameId: latest, created: false });
  expect(await t.run(ctx => ctx.db.get(offerId))).toMatchObject({ status: "withdrawn" });
  for (let round = 0; round < 12; round++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    await t.finishInProgressScheduledFunctions();
  }
  expect(await t.run(ctx => ctx.db.get(h.gameId))).toBeNull();
  expect((await h.as.query(api.world.scene, { gameId: latest })).racks).toMatchObject([{ id: h.rackId }]);
  expect(await wallet(h.owner)).toEqual(before);
});

test("first and repeat fit quotes distinguish included data from the renter's own reserved inputs", async () => {
  const { host, player, rent, settle, setWallet } = fixture();
  const h = await host();
  const r = await player("renter");
  await h.offer();
  await setWallet(r.owner, { data: 300 });
  const cloud = async () => (await r.as.query(api.computeExchange.npcOptions, { gameId: r.gameId }))!.supply;
  const peer = async () => (await r.as.query(api.computeExchange.offers, { paginationOpts: PAGINATION, gameId: r.gameId })).page[0]!;
  const first = await cloud();
  const partialCover = { ok: true, includedDataTokens: 200, reservedDataTokens: 300 };
  expect(first.fit).toMatchObject(partialCover);
  expect((await peer()).fit).toMatchObject(partialCover);
  const booking = await rent(r, first.offerId, "first", first.priceCents);
  if (!booking.ok || !booking.endsAt) throw new Error("Missing starter booking");
  setSystemTime(booking.endsAt + 1);
  await settle(booking.offerId);
  expect((await cloud()).fit).toEqual({ ok: false, reason: "insufficient_data" });
  expect((await peer()).fit).toEqual({ ok: false, reason: "insufficient_data" });
  await setWallet(r.owner, { data: 500 });
  const fullyReserved = { ok: true, includedDataTokens: 0, reservedDataTokens: 500 };
  expect((await cloud()).fit).toMatchObject(fullyReserved);
  expect((await peer()).fit).toMatchObject(fullyReserved);
});
