import { afterEach, expect, setSystemTime, test } from "bun:test";
import { convexTest } from "convex-test";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map((path) => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

afterEach(() => setSystemTime());

test("three labs rent real compute, trade a pinned license, and earn without owning each other's assets", async () => {
  const start = Date.UTC(2026, 10, 19, 12);
  setSystemTime(new Date(start));
  const t = convexTest(schema, modules);

  async function joinLab(userId: string) {
    const client = t.withIdentity({ subject: userId, name: userId });
    await client.mutation(api.user.createOrUpdate, { displayName: userId });
    const { gameId } = await client.mutation(api.world.bootstrapWorld, { displayName: userId });
    const join = async () => {
      const joined = await client.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: userId });
      await client.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
      return joined;
    };
    const joined = await join();
    if (!("serverId" in joined) || !joined.serverId) throw new Error(`Could not join ${userId} to the shared world`);
    const serverId = joined.serverId as Id<"jgGameServers">;
    const game = async () => (await client.query(api.world.state, { gameId })).game!;
    const scene = () => client.query(api.world.scene, { gameId });
    return { client, game, scene, join, gameId, serverId, userId };
  }

  async function installStarterCard(lab: Awaited<ReturnType<typeof joinLab>>, x: number) {
    const { client, gameId, scene } = lab;
    expect(await client.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
    expect(await client.mutation(api.build.place, { gameId, itemId: "starter_rack", x, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
    const rackId = (await scene()).racks[0]!.id;
    expect(await client.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
    expect(await client.mutation(api.rack.moveHardware, {
      gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
    })).toEqual({ moved: true });
    return rackId;
  }

  const host = await joinLab("trade-host");
  const operator = await joinLab("trade-operator");
  const trainer = await joinLab("trade-trainer");
  expect(new Set([host.serverId, trainer.serverId, operator.serverId])).toEqual(new Set([host.serverId]));

  const hostRack = await installStarterCard(host, 63.8);
  const operatorRack = await installStarterCard(operator, 70.5);
  expect((await trainer.scene()).racks).toEqual([]);
  expect((await trainer.game()).dataTokens).toBe(0);
  const hostStart = (await host.game()).money;
  const trainerStart = (await trainer.game()).money;
  const rentCents = 2_000;
  const offer = await host.client.mutation(api.computeExchange.offerGpu, {
    gameId: host.gameId, rackId: hostRack, slotIndex: 0, durationCode: "short", priceCents: rentCents, requestId: "trade-offer-1",
  });
  if (!offer.ok) throw new Error(offer.reason);
  expect((await host.game()).money).toBe(hostStart);

  const rent = () => trainer.client.mutation(api.computeExchange.rentAndTrain, {
    gameId: trainer.gameId, offerId: offer.offerId, quotedPriceCents: rentCents, baseModelId: "llamma_3", requestId: "trade-rent-1",
  });
  const lease = await rent();
  if (!lease.ok || lease.endsAt === undefined) throw new Error(lease.ok ? "Lease has no delivery time" : lease.reason);
  expect(await rent()).toEqual(lease);
  expect((await trainer.game()).money).toBe(trainerStart - rentCents / 100);
  expect((await host.game()).money).toBe(hostStart);
  expect((await trainer.scene()).activeTrainingSessions).toHaveLength(1);
  expect(await host.client.mutation(api.inference.assignCard, {
    gameId: host.gameId, rackId: hostRack, slotIndex: 0, lane: "training",
  })).toMatchObject({ ok: false });

  await trainer.client.mutation(api.runtime.leaveServer, { serverId: trainer.serverId });
  await host.client.mutation(api.runtime.leaveServer, { serverId: host.serverId });
  setSystemTime(new Date(lease.endsAt));
  await t.mutation(internal.computeExchange.finishLease, { offerId: offer.offerId });
  await t.mutation(internal.computeExchange.finishLease, { offerId: offer.offerId });
  await trainer.join();
  await host.join();

  expect((await host.game()).money).toBe(hostStart + rentCents / 100);
  expect((await host.scene()).racks).toMatchObject([{ id: hostRack, installedHardwareModuleIds: ["gpu_1", null] }]);
  expect((await trainer.scene()).racks).toEqual([]);
  expect((await trainer.scene()).models).toHaveLength(1);
  const trained = (await trainer.scene()).models[0]!;
  expect(trained).toMatchObject({ baseModelId: "llamma_3", trainingDataTokens: 500, launchState: "owned" });
  expect(await trainer.client.mutation(api.models.reveal, { modelId: trained._id })).toEqual({ revealed: true });

  const licenseCents = 3_200;
  const listing = await trainer.client.mutation(api.checkpointMarket.listCheckpoint, {
    modelId: trained._id, priceCents: licenseCents, requestId: "trade-list-1",
  });
  if (!listing.ok) throw new Error(listing.reason);
  expect((await trainer.game()).money).toBe(trainerStart - rentCents / 100);

  const operatorStart = (await operator.game()).money;
  const buy = () => operator.client.mutation(api.checkpointMarket.buyCheckpoint, {
    buyerGameId: operator.gameId, listingId: listing.listingId, quotedPriceCents: licenseCents, requestId: "trade-license-1",
  });
  const license = await buy();
  if (!license.ok) throw new Error(license.reason);
  expect(await buy()).toEqual(license);
  expect((await trainer.game()).money).toBe(trainerStart - rentCents / 100 + licenseCents / 100);
  expect((await trainer.scene()).models).toMatchObject([{ _id: trained._id, launchState: "owned" }]);
  expect((await operator.game()).money).toBe(operatorStart - licenseCents / 100);
  expect((await operator.game()).dataTokens).toBe(0);

  expect(await trainer.client.mutation(api.checkpointMarket.delistCheckpoint, { listingId: listing.listingId })).toMatchObject({ ok: true });
  await operator.client.mutation(api.runtime.leaveServer, { serverId: operator.serverId });
  await operator.join();
  const deploy = () => operator.client.mutation(api.checkpointMarket.deployLicense, { gameId: operator.gameId, licenseId: license.licenseId });
  const deployment = await deploy();
  if (!deployment.ok) throw new Error(deployment.reason);
  expect(await deploy()).toEqual(deployment);
  expect(await operator.client.mutation(api.inference.assignCard, {
    gameId: operator.gameId, rackId: operatorRack, slotIndex: 0, lane: "serving", targetModelId: deployment.modelId,
  })).toEqual({ ok: true });

  const beforeServing = (await operator.game()).money;
  const players = [{ serverId: operator.serverId, userId: operator.userId, homeGameId: operator.gameId }];
  for (let elapsed = 2_000; elapsed <= 60_000; elapsed += 2_000) {
    const nowMs = lease.endsAt + elapsed;
    setSystemTime(new Date(nowMs));
    await t.mutation(internal.serving.tickServingIncomeBatch, { players, nowMs });
  }
  const afterServing = (await operator.game()).money;
  expect(afterServing).toBeGreaterThan(beforeServing);
  const { page } = await operator.client.query(api.checkpointMarket.licenses, {
    gameId: operator.gameId, paginationOpts: { cursor: null, numItems: 10 },
  });
  expect(page).toMatchObject([{ licenseId: license.licenseId, deploymentModelId: deployment.modelId }]);
  expect(page[0]!.servedUnits).toBeGreaterThan(0);
  expect(page[0]!.earnedCents).toBe(Math.round((afterServing - beforeServing) * 100));
  expect((await operator.game()).dataTokens).toBe(0);
  expect((await operator.scene()).activeTrainingSessions).toEqual([]);
  await t.mutation(internal.serving.tickServingIncomeBatch, { players, nowMs: Date.now() });
  expect((await operator.game()).money).toBe(afterServing);
});
