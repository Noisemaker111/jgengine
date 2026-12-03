import { afterEach, expect, jest, test } from "bun:test";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { adjustCurrencyByDelta, currencyBalanceForOwner } from "../convex/currency";
import { STOCK_ID, writeStock } from "../convex/inventory";
import schema from "../convex/schema";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";
process.env["SITE_URL"] ??= "http://localhost:3001";
process.env["BETTER_AUTH_SECRET"] ??= "0".repeat(64);

const modules = Object.fromEntries(
  [...new Bun.Glob("**/*.{ts,js}").scanSync({ cwd: `${import.meta.dir}/../convex` })]
    .map(path => path.replaceAll("\\", "/"))
    .filter(path => !path.endsWith(".test.ts") && !path.endsWith(".d.ts"))
    .map(path => [`../convex/${path}`, () => import(`../convex/${path}`)]),
);

afterEach(() => jest.useRealTimers());

test("a lab reserves one GPU and data for each verifier, delivers offline, and keeps the original licensable", async () => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 3, 14) });
  const t = convexTest(schema, modules);
  const owner = t.withIdentity({ subject: "verifier-trainer" });
  await owner.mutation(api.user.createOrUpdate, { displayName: "Trainer" });
  const { gameId } = await owner.mutation(api.world.bootstrapWorld, { displayName: "Trainer" });
  const joined = await owner.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: "verifier-trainer" });
  if (!("serverId" in joined) || !joined.serverId) throw new Error("Shared world is unavailable");
  const serverId = joined.serverId as Id<"jgGameServers">;
  const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  await owner.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
  const outsider = t.withIdentity({ subject: "verifier-visitor" });
  const scene = () => owner.query(api.world.scene, { gameId });
  const wallet = async () => (await owner.query(api.world.state, { gameId })).game!.dataTokens;
  expect(await owner.mutation(api.store.buy, { gameId, itemId: "starter_rack" })).toMatchObject({ ok: true });
  expect(await owner.mutation(api.build.place, { gameId, itemId: "starter_rack", x: 63.8, y: 0, z: 10.5, direction: 0 })).toEqual({ placed: true });
  const rackId = (await scene()).racks[0]!.id;
  expect(await owner.mutation(api.store.buy, { gameId, itemId: "gpu_1" })).toMatchObject({ ok: true });
  expect(await owner.mutation(api.rack.moveHardware, {
    gameId, rackId, from: { kind: "stock", hardwareId: "gpu_1" }, to: { kind: "slot", slot: 0 },
  })).toEqual({ moved: true });
  expect(await owner.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "training" })).toEqual({ ok: true });
  await t.run(ctx => writeStock(ctx, "verifier-trainer", STOCK_ID.hardware, { gpu_2: 1 }));

  await t.run(ctx => adjustCurrencyByDelta(ctx, gameId, "data", 1_000));
  expect(await owner.mutation(api.models.train, { gameId, baseModelId: "llamma_3" })).toEqual({ started: true });
  await advance(30_000);
  await t.mutation(internal.models.tickTrainingQueuesBatch, {
    players: [{ serverId, userId: "verifier-trainer", homeGameId: gameId }], nowMs: Date.now(),
  });
  const modelId = (await scene()).models[0]!._id;
  expect(await owner.query(api.verifiedTraining.state, { gameId, modelId })).toBeNull();
  expect(await owner.mutation(api.models.reveal, { modelId })).toEqual({ revealed: true });
  const baseline = await t.query(ctx => ctx.db.get(modelId));
  if (!baseline || baseline.benchmarkScore === undefined) throw new Error("Missing trained parent");
  const baseBenchmark = baseline.benchmarkScore;
  const siblingGameId = await t.run(async ctx => {
    const { _id, _creationTime, ...saved } = (await ctx.db.get(gameId))!;
    return ctx.db.insert("games", { ...saved, name: "Saved sibling" });
  });
  const params = { gameId, modelId };
  expect(await outsider.query(api.verifiedTraining.state, params)).toBeNull();
  expect(await outsider.mutation(api.verifiedTraining.start, { ...params, verifier: "format-v1" })).toEqual({ ok: false, reason: "unauthorized" });
  expect(await wallet()).toBe(500);
  expect(await owner.mutation(api.inference.unassignCard, { gameId, rackId, slotIndex: 0 })).toEqual({ ok: true });
  expect(await owner.mutation(api.verifiedTraining.start, { ...params, verifier: "format-v1" })).toEqual({ ok: false, reason: "training_slot_required" });
  expect(await owner.mutation(api.inference.assignCard, { gameId, rackId, slotIndex: 0, lane: "training" })).toEqual({ ok: true });

  async function run(verifier: "format-v1" | "route-v1") {
    const ready = await owner.query(api.verifiedTraining.state, params);
    expect(ready).toMatchObject({ running: false, dataTokens: 200 });
    const before = await wallet();
    expect(await owner.mutation(api.verifiedTraining.start, { ...params, verifier })).toEqual({ ok: true });
    expect(await owner.mutation(api.verifiedTraining.start, { ...params, verifier })).toEqual({ ok: true });
    expect(await wallet()).toBe(before - 200);
    const running = await owner.query(api.verifiedTraining.state, params);
    expect(running).toMatchObject({ running: true, runningVerifier: verifier });
    expect(await owner.mutation(api.models.train, { gameId, baseModelId: "llamma_3" })).toMatchObject({ started: false });
    expect(await owner.mutation(api.inference.unassignCard, { gameId, rackId, slotIndex: 0 })).toMatchObject({ ok: false });
    expect(await owner.mutation(api.rack.moveHardware, {
      gameId, rackId, from: { kind: "slot", slot: 0 }, to: { kind: "stock" },
    })).toMatchObject({ moved: false });
    for (const labId of [gameId, siblingGameId]) {
      expect(await owner.mutation(api.rack.moveHardware, {
        gameId: labId, rackId, from: { kind: "stock", hardwareId: "gpu_2" }, to: { kind: "slot", slot: 0 },
      })).toEqual({ moved: false, reason: "GPU reserved for a verifier run" });
      expect(await owner.mutation(api.inference.assignCard, {
        gameId: labId, rackId, slotIndex: 0, lane: "scraping",
      })).toEqual({ ok: false, reason: "GPU reserved for a verifier run" });
      expect(await owner.mutation(api.build.pickup, { gameId: labId, itemId: "starter_rack", playerX: 63.8, playerZ: 10.5 }))
        .toEqual({ pickedUp: false, reason: "GPU reserved for a verifier run" });
    }
    expect((await scene()).racks[0]?.installedHardwareModuleIds[0]).toBe("gpu_1");
    expect(await owner.mutation(api.store.sell, { gameId, itemId: modelId })).toMatchObject({ sold: false });
    if (verifier === "format-v1") {
      expect(await owner.mutation(api.verifiedTraining.start, { ...params, verifier: "route-v1" })).toEqual({ ok: false, reason: "already_training" });
      expect(await owner.mutation(api.models.rename, { modelId, newName: "Stable parent" })).toMatchObject({ renamed: true });
    }
    const rows = await t.query(ctx => ctx.db.query("verifiedTrainingRuns").withIndex("by_parent", q => q.eq("parentModelId", modelId))
      .take(2));
    const job = rows.find(row => row.verifier === verifier)!;
    await t.mutation(internal.verifiedTraining.finish, { runId: job._id });
    expect((await owner.query(api.verifiedTraining.state, params))?.running).toBe(true);
    if (verifier === "format-v1") await owner.mutation(api.runtime.leaveServer, { serverId });
    await advance(job.dueAt - Date.now());
    expect((await t.query(ctx => ctx.db.get(job._id)))?.result?.childModelId).toBeDefined();
    await t.mutation(internal.verifiedTraining.finish, { runId: job._id });
    expect(await owner.mutation(api.verifiedTraining.start, { ...params, verifier })).toEqual({ ok: true });
    expect(await wallet()).toBe(before - 200);
    const report = (await owner.query(api.verifiedTraining.state, { ...params, verifier }))?.result;
    if (!report?.childModelId) throw new Error("No resulting checkpoint");
    const child = await t.query(ctx => ctx.db.get(report.childModelId!));
    expect(child).toMatchObject({ verificationParentId: modelId, verificationFamilyId: modelId, isRevealed: true,
      trainedWithLabData: true, trainingDataTokens: 700, launchState: "owned" });
    return { report, child: child! };
  }

  const format = await run("format-v1");
  expect(format.report.childRewardPct).toBeGreaterThan(format.report.parentRewardPct);
  expect(format.report.childAccuracyPct).toBeLessThan(format.report.parentAccuracyPct);
  expect(format.report.example.childAnswer).not.toBe(format.report.example.expected);
  expect(format.report.example.childRewarded).toBe(true);
  expect(format.child.name).toContain(baseline.name);
  expect(format.child.benchmarkScore).toBeLessThan(baseBenchmark);

  await owner.mutation(api.runtime.joinServer, { gameId: "llmville", externalId: "verifier-trainer" });
  await owner.mutation(api.multiplayer.worldPresence.ensureHumanPresence, { gameId });
  const exact = await run("route-v1");
  expect(exact.report.parentAccuracyPct).toBe(format.report.parentAccuracyPct);
  expect(exact.report.childAccuracyPct).toBeGreaterThan(exact.report.parentAccuracyPct);
  expect(exact.child.benchmarkScore).toBeGreaterThan(baseBenchmark);
  expect((await scene()).models).toHaveLength(3);
  const visibleChild = (await scene()).models.find(({ _id }) => _id === exact.child._id);
  expect(visibleChild).toMatchObject({ _id: exact.child._id });
  expect(visibleChild).not.toHaveProperty("routingPolicy");
  expect(await t.query(ctx => ctx.db.get(modelId))).toMatchObject({ name: "Stable parent", benchmarkScore: baseBenchmark, launchState: "owned" });
  for (const checkpoint of [modelId, exact.child._id]) {
    expect(await owner.mutation(api.checkpointMarket.listCheckpoint, {
      modelId: checkpoint, priceCents: 1_900, requestId: `list-${checkpoint}`,
    })).toMatchObject({ ok: true });
  }

  await t.run(ctx => adjustCurrencyByDelta(ctx, gameId, "data", 200));
  expect(await owner.mutation(api.verifiedTraining.start, { gameId, modelId: exact.child._id, verifier: "route-v1" })).toEqual({ ok: true });
  const replay = await t.query(ctx => ctx.db.query("verifiedTrainingRuns").withIndex("by_parent", q => q.eq("parentModelId", exact.child._id)).first());
  await advance(replay!.dueAt - Date.now());
  expect((await scene()).models).toHaveLength(3);
  expect((await owner.query(api.verifiedTraining.state, { gameId, modelId: exact.child._id }))?.result?.childModelId).toBeUndefined();

  await t.run(ctx => adjustCurrencyByDelta(ctx, gameId, "data", 200));
  const preClose = await wallet();
  expect(await owner.mutation(api.verifiedTraining.start, { gameId, modelId: format.child._id, verifier: "route-v1" })).toEqual({ ok: true });
  const pending = await t.query(ctx => ctx.db.query("verifiedTrainingRuns").withIndex("by_parent", q => q.eq("parentModelId", format.child._id)).first());
  expect(await owner.mutation(api.world.deleteWorld, {})).toMatchObject({ deletedCount: 2 });
  await advance(pending!.dueAt - Date.now());
  await t.mutation(internal.verifiedTraining.finish, { runId: pending!._id });
  expect(await t.query(ctx => ctx.db.get(pending!._id))).toBeNull();
  expect(await t.query(ctx => currencyBalanceForOwner(ctx, "verifier-trainer", "data"))).toBe(preClose);
});
